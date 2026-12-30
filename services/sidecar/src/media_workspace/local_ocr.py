"""On-demand, device-only text recognition. Only the job process opens files.
Neither the text nor image pixels pass through an annotation provider.
"""
from __future__ import annotations

import io
import json
import sqlite3
import subprocess
import sys
from collections.abc import Callable
from functools import cache
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from .db.analysis import list_assets_for_text
from .db.browse import browse_collection
from .file_types import is_raw_file
from .local_image_job import run_local_image_job
from .metadata import iso_mtime, quick_fingerprint
from .processes import no_window
from .visual import helper_path_from_env

Reader = Callable[[Image.Image], tuple[str, str]]


def _vision(image: Image.Image) -> tuple[str, str]:
    helper = helper_path_from_env()
    if helper is None:
        raise RuntimeError("Missing image-features helper")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    response = subprocess.run([str(helper), "--ocr"], input=buffer.getvalue(), capture_output=True, check=True, timeout=90, **no_window())
    result = json.loads(response.stdout)
    return "\n".join(result["lines"]), f"Vision {result['revision']}"


def _rapid_reader() -> Reader:
    from rapidocr_onnxruntime import RapidOCR

    # Load the three bundled models once per batch, on the CPU.
    ocr = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)

    def read(image: Image.Image) -> tuple[str, str]:
        lines, _ = ocr(image)
        return "\n".join(line[1] for line in lines or []), "RapidOCR 1.4.4 / PP-OCRv4"

    return read


def _reader() -> Reader:
    if sys.platform == "darwin" and helper_path_from_env():
        return _vision
    if sys.platform == "win32":
        return _rapid_reader()
    raise RuntimeError("Local text recognition unavailable")


def _one(connection: sqlite3.Connection, asset_id: str, get_reader: Callable[[], Reader], force: bool) -> str:
    row = connection.execute("""
        SELECT a.canonical_path, a.fingerprint, a.file_size, a.modified_time,
               EXISTS (SELECT 1 FROM asset_local_text t WHERE t.asset_id = a.asset_id
                   AND t.fingerprint = a.fingerprint AND t.file_size = a.file_size
                   AND t.modified_time = a.modified_time) AS current
        FROM assets a WHERE a.asset_id = ? AND a.asset_type = 'image'
    """, (asset_id,)).fetchone()
    if not row:
        return "skipped"
    if row["current"] and not force:
        return "cached"
    path = Path(row["canonical_path"])
    try:
        if is_raw_file(path):
            return "skipped"
        before = path.stat()
        if before.st_size != row["file_size"]:
            return "changed"
        # Moving a library to another disk sometimes changes timestamps.
        if iso_mtime(path, before) != row["modified_time"] and not any(
            quick_fingerprint(path, stat_result=before, mode=mode) == row["fingerprint"] for mode in ("head-tail", "head-only")
        ):
            return "changed"
        with Image.open(path) as source:
            source.thumbnail((2400, 2400))
            upright = ImageOps.exif_transpose(source)
            if upright.has_transparency_data:
                # Dropping alpha from black letters on transparent black
                # produces a solid black rectangle. Read them on paper.
                rgba = upright.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            else:
                image = upright.convert("RGB")
    except (FileNotFoundError, PermissionError, NotADirectoryError):
        return "unavailable"
    except Exception:
        return "failed"

    # A missing engine is a job failure, not a bad photo. Only load it
    # after finding the first uncached, readable image in this batch.
    read = get_reader()
    try:
        text, engine = read(image)
        after = path.stat()
    except (FileNotFoundError, PermissionError, NotADirectoryError):
        return "unavailable"
    except Exception:
        # Both native backends have their own exception types.
        # Isolate a bad image, but never swallow a database write failure.
        return "failed"
    if (before.st_size, before.st_mtime_ns, before.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
        return "changed"

    # No transaction across decoding or inference. A refresh, deletion or
    # relink while Vision was busy cannot attach old text to a new photo.
    text = text.replace("\0", "").strip()
    with connection:
        saved = connection.execute("""
            INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time)
            SELECT asset_id, ?, ?, 'zh-Hans,en', fingerprint, file_size, modified_time FROM assets
            WHERE asset_id = ? AND canonical_path = ? AND fingerprint = ? AND file_size = ? AND modified_time = ?
            ON CONFLICT(asset_id) DO UPDATE SET text=excluded.text, engine=excluded.engine,
                languages=excluded.languages, fingerprint=excluded.fingerprint,
                file_size=excluded.file_size, modified_time=excluded.modified_time, recognized_at=CURRENT_TIMESTAMP
        """, (text, engine, asset_id, row["canonical_path"], row["fingerprint"], row["file_size"], row["modified_time"]))
    if not saved.rowcount:
        return "changed"
    return "recognized" if text else "empty"


def _targets(connection: sqlite3.Connection, payload: dict) -> list[str]:
    if "asset_ids" not in payload and (payload.get("library") or payload.get("import_job_ids")):
        return list_assets_for_text(connection, force=bool(payload.get("force")), import_job_ids=payload.get("import_job_ids"))
    if payload.get("collection_id"):
        rows = browse_collection(connection, payload["collection_id"], limit=-1, ids_only=True,
                                 include_descendants=bool(payload.get("include_descendants")))
        return [r["asset_id"] for r in rows]
    return list(dict.fromkeys(payload.get("asset_ids") or []))


def run_local_ocr_job(connection: sqlite3.Connection, job_id: str) -> dict[str, Any]:
    """A selection, a collection, the photos some imports added, or the whole
    library (Settings ▸ Photo Analysis): see _targets."""
    get_reader = cache(_reader)
    return run_local_image_job(connection, job_id, "local_ocr", _targets,
                               lambda asset_id, force: _one(connection, asset_id, get_reader, force))
