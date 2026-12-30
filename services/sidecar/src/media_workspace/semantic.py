"""The photos' vectors: what each one shows, as the picture model puts it.

Optional (picture_model.py). An indexing job makes one vector per photo; a
search compares its text with all of them (find.py).
"""
from __future__ import annotations

import os
import sqlite3
from functools import cache
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from .catalog import CatalogPaths
from .db.browse import _status_clause
from .file_types import is_raw_file
from .formats import RAW_EXTENSIONS
from .local_image_job import run_local_image_job
from .metadata import iso_mtime, quick_fingerprint
from .picture_model import FILES, MODEL, REVISION, PhotoEncoder, available, directory, installed

_VISIBLE = f"""
    FROM image_lookup_registry AS registry
    JOIN assets ON assets.asset_id=registry.image_asset_id
    LEFT JOIN asset_semantic s ON s.asset_id=assets.asset_id AND s.model=?
        AND s.fingerprint=assets.fingerprint AND s.file_size=assets.file_size AND s.modified_time=assets.modified_time
    WHERE {_status_clause("all")}
"""
_RAW_READY = """(s.asset_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM preview_entries p WHERE p.asset_id=assets.asset_id AND p.kind='preview'
        AND p.status='ready' AND p.relative_path!=''
))"""
_SCOPE = _VISIBLE + f""" AND (
        (assets.asset_type='image' AND lower(assets.extension) NOT IN ({','.join('?' for _ in RAW_EXTENSIONS)}))
        OR (assets.asset_type='raw' AND {_RAW_READY})
    )
"""
_PARAMS = (MODEL, *sorted(RAW_EXTENSIONS))


def status(connection: sqlite3.Connection, counts: bool, probe: bool = False, changes: bool = False) -> dict[str, Any]:
    usable = available()
    if probe:
        # Packaged smoke test only. find_spec cannot detect missing DLLs.
        import onnxruntime
        from tokenizers import Tokenizer

        usable = bool(Tokenizer and "CPUExecutionProvider" in onnxruntime.get_available_providers())
    info = {"available": usable, "installed": installed(), "present": os.path.lexists(directory()),
            "revision": REVISION, "files": FILES}
    if changes:
        # A durable, cheap trigger. Never send a whole import payload or
        # rescan the catalog on every job exit, including our own.
        # A watched scan only discovers files. Its subsequent import is the
        # change. The preview job rebuilds JPEG/HD tiers, not RAW thumbnails.
        source = connection.execute(
            "SELECT job_id, status FROM jobs WHERE job_type='import' ORDER BY created_at DESC, rowid DESC LIMIT 1"
        ).fetchone()
        info["sources"] = [list(source) if source else None]
    if counts:
        info["waitingForPreview"] = connection.execute(
            "SELECT count(*) " + _VISIBLE + f" AND assets.asset_type='raw' AND NOT {_RAW_READY}", (MODEL,)
        ).fetchone()[0]
        row = connection.execute("SELECT count(*) AS total, count(s.asset_id) AS indexed " + _SCOPE, _PARAMS).fetchone()
        info.update(dict(row))
        info["stored"] = connection.execute("SELECT count(*) FROM asset_semantic").fetchone()[0]
    return info


def clear(connection: sqlite3.Connection) -> dict:
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute("SELECT 1 FROM jobs WHERE job_type='semantic' AND status IN ('queued','running','paused')").fetchone():
            raise RuntimeError("Index in use")
        return {"deleted": connection.execute("DELETE FROM asset_semantic").rowcount}


def _targets(connection: sqlite3.Connection, payload: dict) -> list[str]:
    if "asset_ids" in payload:  # Resume the original snapshot.
        return payload["asset_ids"]
    return [row[0] for row in connection.execute("SELECT assets.asset_id " + _SCOPE + " AND s.asset_id IS NULL", _PARAMS)]


def _raw_thumbnail(connection: sqlite3.Connection, catalog: CatalogPaths, asset_id: str) -> Path | None:
    entry = connection.execute("""
        SELECT relative_path FROM preview_entries
        WHERE asset_id=? AND kind='preview' AND status='ready'
    """, (asset_id,)).fetchone()
    if not entry or not entry[0]:
        return None
    # A catalog can come from another machine. Do not follow a crafted entry
    # or a symlink to an image outside this catalog's thumbnail directory.
    relative = Path(entry[0])
    if not relative.parts or relative.parts[0] != catalog.previews_dir.name or ".." in relative.parts:
        return None
    root = catalog.root.resolve() / catalog.previews_dir.name
    path = (catalog.root / relative).resolve()
    return path if path.is_relative_to(root) else None


def _index(connection, asset_id, encoder, catalog):
    row = connection.execute("""SELECT canonical_path, fingerprint, file_size, modified_time, asset_type
        FROM assets WHERE asset_id=? AND asset_type IN ('image','raw')""", (asset_id,)).fetchone()
    if row is None:
        return "skipped"
    raw = row["asset_type"] == "raw"
    try:
        # The existing 512px preview is enough for the 224px encoder input.
        # Never probe an offline RAW original or trigger full development.
        path = _raw_thumbnail(connection, catalog, asset_id) if raw else Path(row["canonical_path"])
        if path is None:
            return "unavailable"
        before = path.stat()
        if not raw:
            if is_raw_file(path):
                return "skipped"
            if before.st_size != row["file_size"] or (iso_mtime(path, before) != row["modified_time"] and not any(
                quick_fingerprint(path, stat_result=before, mode=mode) == row["fingerprint"] for mode in ("head-tail", "head-only")
            )):
                return "changed"
        with Image.open(path) as source:
            source.draft("RGB", (1024, 1024))
            image = ImageOps.exif_transpose(source).convert("RGB")
    except (FileNotFoundError, PermissionError, NotADirectoryError):
        return "unavailable"
    except Exception:
        return "failed"
    # Runtime failures must fail the job, not be counted as unreadable photos.
    vector = encoder()(image)
    try:
        if raw and _raw_thumbnail(connection, catalog, asset_id) != path:
            return "changed"
        after = path.stat()
    except (OSError, ValueError, RuntimeError):
        return "unavailable"
    if (before.st_size, before.st_mtime_ns, before.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
        return "changed"
    with connection:
        # A new row, never a changed one: a search keeps the vectors it has
        # read by their vector_id.
        saved = connection.execute("""
            INSERT OR REPLACE INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
            SELECT asset_id, ?, ?, fingerprint, file_size, modified_time FROM assets
            WHERE asset_id=? AND canonical_path=? AND fingerprint=? AND file_size=? AND modified_time=?
        """, (MODEL, vector, asset_id, row["canonical_path"], row["fingerprint"], row["file_size"], row["modified_time"]))
    return "indexed" if saved.rowcount else "changed"


def run_job(connection: sqlite3.Connection, job_id: str, catalog: CatalogPaths) -> dict:
    encoder = cache(PhotoEncoder)
    return run_local_image_job(connection, job_id, "semantic", _targets,
                               lambda asset_id, _: _index(connection, asset_id, encoder, catalog))
