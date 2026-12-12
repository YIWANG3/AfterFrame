"""Best-effort tags for a standalone track. Playback reads the original."""
from __future__ import annotations

import math
import wave
from pathlib import Path
from typing import Any

from . import exiftool, ffmpeg_video


def _riff_text(value: str) -> str:
    # FFmpeg writes UTF-8 into WAV INFO without a code page. ExifTool defaults
    # to Windows-1252, returning its five undefined bytes as control characters.
    # Undo only a reversible misreading and leave real Latin text alone.
    if value.isascii():
        return value
    try:
        raw = bytes(ord(ch) if ord(ch) < 256 else ch.encode("cp1252")[0] for ch in value)
        return raw.decode("utf-8")
    except UnicodeError:
        return value


def probe(path: Path) -> dict[str, Any]:
    try:
        tags = exiftool.read(path) or {}
    except exiftool.ExifToolError:
        tags = {}

    # ExifTool groups vary by container (RIFF, ID3v2_3, Vorbis, ...).
    metadata: dict[str, Any] = {}
    for key, value in tags.items():
        name = key.rsplit(":", 1)[-1].lower()
        if name in ("title", "artist") and isinstance(value, str) and value.strip():
            if key.startswith("RIFF:"):
                value = _riff_text(value)
            metadata.setdefault(name, value.strip())
        if name == "duration":
            try:
                seconds = float(value)
            except (TypeError, ValueError):
                continue
            if math.isfinite(seconds) and seconds > 0:
                metadata.setdefault("duration", seconds)

    if path.suffix.lower() == ".wav" and "duration" not in metadata:
        try:
            with wave.open(str(path), "rb") as track:
                if track.getframerate() and track.getnframes():
                    metadata["duration"] = track.getnframes() / track.getframerate()
        except (OSError, EOFError, wave.Error):
            pass
    # ExifTool estimates MP3 length from bitrate, which can be off for VBR.
    # FFprobe ships on Windows. Without it, keep any tag estimate and let
    # the player use the recording's own timeline when it opens.
    if path.suffix.lower() == ".mp3" or "duration" not in metadata:
        seconds_from_stream = ffmpeg_video.audio_duration(path)
        if seconds_from_stream and seconds_from_stream > 0:
            metadata["duration"] = seconds_from_stream
    return metadata
