"""Download the published recording and verify it before serving it."""
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen

SOURCE = "https://github.com/russlimzr/555-magma-meeting-notebook/releases/download/meeting-audio/meeting.mp3"
SHA256 = "cae2216c5d8fbc89513ea2288f5991cb7c605b00d33497fb764ba4d108b11723"
TARGET = Path(__file__).resolve().parent / "public" / "assets" / "meeting.mp3"

def download(source, expected_hash, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    request = Request(source, headers={"User-Agent": "555-meeting-notebook"})
    digest = hashlib.sha256()
    with NamedTemporaryFile(dir=target.parent, delete=False) as out:
        temporary = Path(out.name)
        try:
            with urlopen(request, timeout=90) as media:
                while chunk := media.read(1024 * 1024):
                    out.write(chunk)
                    digest.update(chunk)
            if digest.hexdigest() != expected_hash:
                raise ValueError("Recording checksum mismatch")
            out.flush()
            temporary.chmod(0o644)
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)

if __name__ == "__main__":
    download(SOURCE, SHA256, TARGET)
    download(SOURCE.replace("meeting.mp3", "all-infographics.zip"), "b237e7bf69c49466fce73a6591903c7b70d2de70f26764321c15311197b3be4c", TARGET.with_name("all-infographics.zip"))
