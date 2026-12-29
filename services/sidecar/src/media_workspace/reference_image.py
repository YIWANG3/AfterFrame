"""Search with a transient image. The original, preview and features stay in
memory. Only a small display thumbnail and ranked catalog IDs leave the worker.
"""
from __future__ import annotations

import base64
import json
import sqlite3
import subprocess
from contextlib import closing
from io import BytesIO
from pathlib import Path
from typing import BinaryIO
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageOps

from .db.visual import has_reference_prints, rank_by_features
from .imaging import register_heif
from .preview_service import KIND_SIZES, render_pillow_preview
from .processes import no_window
from .visual import decode_helper_vector, hash_pixels, helper_path_from_env, pack_embedding

MAX_BYTES = 32 * 1024 * 1024
MAX_PIXELS = 64_000_000
_FORMATS = ("JPEG", "PNG", "WEBP", "GIF", "TIFF", "BMP", "AVIF", "HEIF", "JXL")


def _print(preview: bytes) -> tuple[bytes | None, str | None]:
    """A missing or unavailable Mac feature print leaves the portable hash."""
    helper = helper_path_from_env()
    if helper is not None:
        try:
            reply = subprocess.run([str(helper), "--reference"], input=preview, capture_output=True,
                                   check=True, timeout=30, **no_window())
            data = json.loads(reply.stdout)
            if data.get("ok"):
                vector = decode_helper_vector(data["b64"])
                if len(vector) == data["dim"]:
                    return pack_embedding(vector), data["model"]
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            pass
    return None, None


def search_catalog_reference(db_path: Path, source: BinaryIO) -> dict:
    if not db_path.is_file():
        return {"error": "noIndex"}
    # Use an empty URI authority even for a Windows network share. Keep
    # normal SQLite locking so recently indexed rows in the WAL are visible.
    path = quote(db_path.as_posix(), safe="/:")
    if not path.startswith("/"):
        path = "/" + path
    with closing(sqlite3.connect(f"file://{path}?mode=ro", uri=True)) as connection:
        connection.row_factory = sqlite3.Row
        return search_reference(connection, source)


def search_reference(connection: sqlite3.Connection, source: BinaryIO) -> dict:
    raw = source.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        return {"error": "tooLarge"}
    register_heif()
    preview = BytesIO()
    try:
        with Image.open(BytesIO(raw), formats=list(_FORMATS)) as header:
            if header.width * header.height > MAX_PIXELS:
                return {"error": "tooLarge"}
        # Use exactly the gallery's colour handling, EXIF tag, size and JPEG
        # quality. The visual index measures the stored preview pixels.
        render_pillow_preview(BytesIO(raw), preview, KIND_SIZES["preview"])
        with Image.open(preview) as photo:
            pixels = np.asarray(photo.convert("L"))
            hashes = [hash_pixels(np.rot90(pixels, turns)) for turns in range(4)]
            upright = ImageOps.exif_transpose(photo)
            if photo.getexif().get(274) in (2, 4, 5, 7):
                hashes.append(hash_pixels(np.asarray(upright.convert("L"))))
            upright.thumbnail((120, 120))
            thumbnail = BytesIO()
            upright.save(thumbnail, "JPEG", quality=85)
    except Image.DecompressionBombError:
        return {"error": "tooLarge"}
    except Exception:
        # Decoders can reject malformed images with format-specific errors.
        return {"error": "invalid"}

    embedding, model = _print(preview.getvalue()) if has_reference_prints(connection) else (None, None)
    matches = rank_by_features(connection, None, hashes, embedding, model)
    if not matches:
        return {"error": "noIndex"}
    return {
        "ids": [match["asset_id"] for match in matches],
        "vision": any(match["distance"] is not None for match in matches),
        "thumbnail": base64.b64encode(thumbnail.getvalue()).decode("ascii"),
    }
