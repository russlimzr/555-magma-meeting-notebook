"""Serve the meeting player and its shared speaker labels."""

import json
import mimetypes
import os
import re
import sqlite3
import unicodedata
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


PUBLIC_DIR = Path(__file__).resolve().parent / "public"
DATA_DIR = Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parent / "data"))
DEFAULT_NAMES = {
    "555": "555 founder",
    "magma": "Magma team",
    "russell": "Russell",
    "discussion": "Several speakers",
}


def connect():
    return sqlite3.connect(DATA_DIR / "meeting.sqlite3", timeout=8)


def prepare_database():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db, db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS speakers (id TEXT PRIMARY KEY, name TEXT NOT NULL)")
        db.executemany(
            "INSERT OR IGNORE INTO speakers (id, name) VALUES (?, ?)",
            DEFAULT_NAMES.items(),
        )


def speaker_names(db):
    return {"speakers": dict(db.execute("SELECT id, name FROM speakers"))}


def byte_range(value, length):
    """Return the inclusive first and last byte for a single HTTP range."""
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", value.strip(), re.IGNORECASE)
    if not match or not any(match.groups()) or not length:
        raise ValueError("Invalid range")
    first, last = match.groups()
    if first:
        start = int(first)
        end = min(int(last), length - 1) if last else length - 1
    else:
        start = max(0, length - int(last))
        end = length - 1
    if start > end or start >= length:
        raise ValueError("Range outside file")
    return start, end


class MeetingHandler(BaseHTTPRequestHandler):
    server_version = "MeetingPlayer"

    def send_json(self, status, body):
        content = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            path = unquote(urlsplit(self.path).path, errors="strict")
        except ValueError:
            self.send_json(400, {"error": "Invalid URL"})
            return
        if path == "/api/health":
            self.send_json(200, {"status": "ok"})
        elif path == "/api/speakers":
            try:
                with closing(connect()) as db:
                    result = speaker_names(db)
            except sqlite3.Error:
                self.send_json(503, {"error": "Speaker labels are temporarily unavailable"})
                return
            self.send_json(200, result)
        else:
            self.serve_file(path)

    def serve_file(self, path):
        if path == "/":
            path = "/index.html"
        if not path.startswith("/") or "\x00" in path or "\\" in path or ".." in path.split("/"):
            self.send_json(404, {"error": "File not found"})
            return
        file_path = (PUBLIC_DIR / path.lstrip("/")).resolve()
        if not file_path.is_relative_to(PUBLIC_DIR) or not file_path.is_file():
            self.send_json(404, {"error": "File not found"})
            return
        try:
            stream = file_path.open("rb")
        except OSError:
            self.send_json(404, {"error": "File not found"})
            return
        with stream:
            length = os.fstat(stream.fileno()).st_size
            start, end = 0, length - 1
            requested = self.headers.get("Range")
            if requested is not None:
                try:
                    start, end = byte_range(requested, length)
                except ValueError:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{length}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            self.send_response(206 if requested is not None else 200)
            self.send_header("Content-Type", mimetypes.guess_type(file_path.name)[0] or "application/octet-stream")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("X-Content-Type-Options", "nosniff")
            if requested is not None:
                self.send_header("Content-Range", f"bytes {start}-{end}/{length}")
            self.end_headers()
            if self.command == "HEAD":
                return
            remaining = end - start + 1
            stream.seek(start)
            try:
                while remaining:
                    chunk = stream.read(min(remaining, 128 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass  # A seek or navigation cancels the browser's previous request.

    def do_PATCH(self):
        if self.path.partition("?")[0] != "/api/speakers":
            self.send_json(404, {"error": "Unknown API route"})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "Use application/json"})
            return
        try:
            size = int(self.headers.get("Content-Length", ""))
            if not 1 <= size <= 2048:
                raise ValueError
            body = json.loads(self.rfile.read(size).decode("utf-8"))
        except (ValueError, RecursionError):
            self.send_json(400, {"error": "Supply a small JSON object with id and name"})
            return
        if not isinstance(body, dict) or not isinstance(body.get("id"), str) or body["id"] not in DEFAULT_NAMES:
            self.send_json(400, {"error": "Unknown speaker ID"})
            return
        name = body.get("name")
        if isinstance(name, str):
            name = name.strip()
        if not isinstance(name, str) or not 1 <= len(name) <= 80 or any(
            unicodedata.category(ch) in {"Cc", "Cs"} for ch in name
        ):
            self.send_json(400, {"error": "Use a speaker name between 1 and 80 characters, without control characters"})
            return
        try:
            with closing(connect()) as db, db:
                db.execute("UPDATE speakers SET name = ? WHERE id = ?", (name, body["id"]))
                result = speaker_names(db)
        except sqlite3.Error:
            self.send_json(503, {"error": "Could not save speaker name. Try again."})
            return
        self.send_json(200, result)


if __name__ == "__main__":
    prepare_database()
    port = int(os.environ.get("PORT", "8080"))
    with ThreadingHTTPServer(("0.0.0.0", port), MeetingHandler) as server:
        server.serve_forever()
