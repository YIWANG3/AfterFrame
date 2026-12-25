"""Best-effort tags for a standalone track. Playback reads the original."""
from __future__ import annotations

import base64
import binascii
import math
import re
import wave
from pathlib import Path
from typing import Any

from . import exiftool, ffmpeg_video

# ExifTool reports binary lengths in its normal JSON. Check the total before
# requesting the payloads, including any back cover or booklet pages.
_MAX_ARTWORK_BYTES = 12 * 1024 * 1024


def _picture_keys(tags: dict[str, Any]) -> list[str]:
    return [key for key in tags if key.rsplit(":", 1)[-1] in ("Picture", "CoverArt")]


def _has_cover(tags: dict[str, Any]) -> bool:
    total = 0
    for key in _picture_keys(tags):
        match = re.match(r"\(Binary data (\d+) bytes", str(tags[key]))
        if match:
            total += int(match.group(1))
    return 0 < total <= _MAX_ARTWORK_BYTES


def cover_bytes(path: Path) -> bytes | None:
    """Prefer the front cover (ID3/FLAC type 3). Never follow artwork URLs."""
    pool = exiftool.shared()
    tags = pool.read(path, artwork=True) if pool else {}
    keys = _picture_keys(tags)
    if not keys:
        return ffmpeg_video.attached_picture(path, _MAX_ARTWORK_BYTES)
    keys.sort(key=lambda key: tags.get(key + "Type") != 3)
    for key in keys:
        value = tags[key]
        if not isinstance(value, str) or not value.startswith("base64:"):
            continue
        if len(value) > 7 + _MAX_ARTWORK_BYTES * 4 // 3:
            continue
        try:
            return base64.b64decode(value[7:], validate=True)
        except binascii.Error:
            continue
    return None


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


def _opus_seconds(path: Path) -> float | None:
    """The last Ogg page counts the samples so far, at 48 kHz whatever the
    recording's own rate, with the encoder's padding at the start (RFC 7845)."""
    try:
        with path.open("rb") as track:
            head = track.read(64)
            track.seek(max(0, path.stat().st_size - 65536))  # a page is never larger
            tail = track.read()
    except OSError:
        return None
    start, page = head.find(b"OpusHead"), tail.rfind(b"OggS\0")
    if start < 0 or page < 0:
        return None
    padding = int.from_bytes(head[start + 10:start + 12], "little")
    samples = int.from_bytes(tail[page + 6:page + 14], "little", signed=True) - padding
    return samples / 48000 if samples > 0 else None


def probe(path: Path) -> dict[str, Any]:
    try:
        tags = exiftool.read(path) or {}
    except exiftool.ExifToolError:
        tags = {}

    # ExifTool groups vary by container (RIFF, ID3v2_3, Vorbis, ...).
    metadata: dict[str, Any] = {}
    if _has_cover(tags):
        metadata["has_cover"] = True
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
        seconds_from_stream, attached = ffmpeg_video.audio_info(path)
        if attached and not _picture_keys(tags):
            metadata["has_cover"] = True
        if seconds_from_stream and seconds_from_stream > 0:
            metadata["duration"] = seconds_from_stream
    # ExifTool reads an Opus file's tags and cover but not its length.
    if path.suffix.lower() == ".opus" and "duration" not in metadata:
        if length := _opus_seconds(path):
            metadata["duration"] = length
    return metadata
