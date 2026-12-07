# 555 × Magma meeting notebook

[Open the public meeting notebook](https://555-meeting-notes-production.up.railway.app/)

An English listening guide to the 7 December 2026 partnership discussion. The full original-language meeting is available as a streaming MP3, alongside 22 timestamped English chapters, a calendar timeline, the action plan and downloadable infographics.

Each chapter can be opened directly with a time in seconds (for example, [the valuation discussion at 1:02:44](https://555-meeting-notes-production.up.railway.app/?t=3764)). Anyone can listen and edit shared speaker labels. A label identifies the contributor or group associated with a chapter.

[Download the original-language audio (MP3)](https://github.com/russlimzr/555-magma-meeting-notebook/releases/download/meeting-audio/meeting.mp3)

## Run locally

Use Python 3.12 and start the server from the repository root.

```sh
python3 fetch_audio.py
python3 server.py
```

Open http://localhost:8080. The server uses the Python standard library. Local labels are stored in `data/`. Railway uses the Dockerfile and persists shared names in a volume mounted at `/data`.

The chapter text is in `public/assets/chapters.json`. Amounts and listing dates in the notes are attributed to the discussion and include hypothetical examples.
