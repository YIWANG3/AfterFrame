"""What the app asks about a watched folder.

The folder watcher and the startup catch-up report files; before importing
anything the app asks which of them are new to the catalog (scan_new_media,
which the catch-up runs as a job: job_runner.run_watched_scan_job),
which reported changes an import would act on (changed_media), and has the
ones a user re-exported in place re-read (refresh_paths). None of this reads
EXIF or matches RAWs: a normal start over an unchanged library does nothing
visible. refresh_overwritten is the app's own overwrite of a photo, taken in
before the folder reports it.
"""
from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from .catalog import CatalogPaths
from .db import STALE_PREVIEW, list_assets_for_preview, mark_previews_stale, store_edit_recipe, upsert_image_asset
from .file_types import is_ignored_path
from .metadata import extract_image_candidate, read_metadata
from .preview_service import PreviewService
from .reverse_lookup import iter_image_files, resolve_image_batch, unchanged_asset_id
from .source_readiness import validate_source_ready, validate_source_unchanged


def scan_new_media(
    connection: sqlite3.Connection,
    directories: list[Path],
    progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Which media files under these folders are not yet in the catalog (and
    not user-deleted). A directory walk plus indexed lookups; the caller
    imports only `new_files`.

    A folder at a time: `progress` is told after each one, {processed: the
    folders done, total, files: the files listed so far}. A folder that isn't
    there, its drive not connected, is passed over and named in
    `unreachable`."""
    known = {row["path"] for row in connection.execute("SELECT path FROM asset_files")}
    tombstoned = {row["path"] for row in connection.execute("SELECT path FROM deleted_files")}
    new_files: list[str] = []
    unreachable: list[str] = []
    seen: set[str] = set()  # nested watched dirs (a dir inside another) yield dupes
    scanned = known_hit = tombstoned_hit = 0
    for index, directory in enumerate(directories, start=1):
        if not os.path.exists(directory):
            unreachable.append(str(directory))
        else:
            for path in iter_image_files([directory]):
                scanned += 1
                key = str(path)
                if key in tombstoned:
                    tombstoned_hit += 1
                elif key in known:
                    known_hit += 1
                elif key not in seen:
                    seen.add(key)
                    new_files.append(key)
        if progress is not None:
            progress({"processed": index, "total": len(directories), "files": scanned})
    return {
        "new_files": new_files,
        "scanned": scanned,
        "known": known_hit,
        "tombstoned": tombstoned_hit,
        "unreachable": unreachable,
    }


def changed_media(connection: sqlite3.Connection, paths: list[str]) -> dict[str, Any]:
    """Which of these files, reported by a watched folder, would an import
    change? The folder reports more than new and rewritten files: AirDrop, a
    Finder tag or opening the photo in another app only writes its extended
    attributes. Dropped: a file the catalog holds as it is on disk (present,
    same size and mtime: what the importer itself compares), one the user
    removed that hasn't been rewritten since (the auto import skips it the
    same way), and one no import takes (is_ignored_path): a preview, say, that
    another catalog in the folder writes. A photo as it was whose XMP sidecar
    appeared, changed or went (Lightroom re-rating a RAW writes only the
    sidecar) has changed too. The rest, unreadable paths included, are the
    import's to decide.

    `present_asset_ids` are the dropped files the catalog holds. Browsing
    stats files live and leaves exists_on_disk alone, so a photo moved out
    and put back unchanged reads here as never gone, while a card browsed in
    between still shows it missing: the app re-checks those."""
    changed: list[str] = []
    unchanged = 0
    present_asset_ids: list[str] = []
    for given in paths:
        try:
            path = Path(given).resolve()
            if is_ignored_path(path):
                unchanged += 1
                continue
            stat = path.stat()
        except OSError:
            changed.append(given)
            continue
        asset_id = unchanged_asset_id(connection, path)
        if asset_id is not None:
            unchanged += 1
            present_asset_ids.append(asset_id)
            continue
        known = connection.execute("SELECT 1 FROM asset_files WHERE path = ? LIMIT 1", (str(path),)).fetchone()
        removed = connection.execute("SELECT file_size, mtime FROM deleted_files WHERE path = ?", (str(path),)).fetchone()
        if known is None and removed is not None and (
            int(stat.st_size) == int(removed["file_size"]) and abs(stat.st_mtime - float(removed["mtime"])) < 2
        ):
            unchanged += 1
        else:
            changed.append(given)
    return {"changed": changed, "unchanged": unchanged, "present_asset_ids": present_asset_ids}


_NO_PREVIEWS = {"generated": 0, "skipped": 0, "failed": 0, "deferred": 0, "total": 0}


def _remake_previews(
    connection: sqlite3.Connection, catalog: CatalogPaths, paths: list[Path]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """The thumbnails, with the colours and the look-alike hash read off them,
    and the HD previews there are."""
    service = PreviewService(catalog)
    preview_result = service.generate_batch(connection, kind="preview", force=True, paths=paths)
    hd_paths = [
        Path(row["canonical_path"])
        for row in list_assets_for_preview(connection, kind="preview-hd", paths=paths)
        if row["existing_relative_path"] and row["existing_status"] in ("ready", STALE_PREVIEW)
    ]
    if not hd_paths:
        return preview_result, dict(_NO_PREVIEWS)
    return preview_result, service.generate_batch(connection, kind="preview-hd", force=True, paths=hd_paths)


def refresh_paths(connection: sqlite3.Connection, catalog: CatalogPaths, paths: list[Path]) -> dict[str, Any]:
    """Re-read these files (rewritten in place by an editor): resolve them
    again and remake their thumbnails. HD previews are remade only where one
    exists — a disk refresh must not create HD previews for a library that
    has HD generation off."""
    paths = list(dict.fromkeys(path.resolve() for path in paths))
    resolve_result = resolve_image_batch(connection, paths, refresh=True, validate_sources=True, persist_roots=False)
    unreadable = int(resolve_result.get("unreadable", {}).get("count", 0))
    preview_result, preview_hd_result = _remake_previews(connection, catalog, paths)
    return {
        "requested": len(paths),
        "refreshed": int(resolve_result.get("processed", 0)) - int(resolve_result.get("deferred_files", 0)) - unreadable,
        "deferred": max(
            int(resolve_result.get("deferred_files", 0)),
            int(preview_result.get("deferred", 0)),
            int(preview_hd_result.get("deferred", 0)),
        ),
        "failed": int(preview_result.get("failed", 0)) + int(preview_hd_result.get("failed", 0)) + unreadable,
        "preview": preview_result,
        "preview_hd": preview_hd_result,
    }


# What an edit doesn't change about a photo. The overwritten file may no longer
# say it: a canvas save keeps the main EXIF fields, not the body's serial
# number or the fraction of the second that tell one shot from another. The
# catalog's word for it, then, unless the file said something else by the time
# it was overwritten.
_SHOT_FIELDS = (
    "capture_time", "capture_ids", "camera_make", "camera_model", "lens_make", "lens_model", "lens_specification",
    "software", "iso", "aperture", "shutter_speed", "focal_length", "flash", "white_balance",
    "gps_latitude", "gps_longitude",
)


def _catalogued_path(connection: sqlite3.Connection, path: Path) -> Path | None:
    """The name the catalog has this file under: the one given, also where a
    folder of it is a link by now, or the real one."""
    for name in dict.fromkeys((path, path.resolve())):
        if connection.execute("SELECT 1 FROM asset_files WHERE path = ?", (str(name),)).fetchone():
            return name
    return None


def _shot_of(stored: dict[str, Any], file_size: int | None, as_was: Path | None) -> dict[str, Any]:
    """What to keep saying about the shot: the record's word when it was read
    off the file as it was, or when that is gone, else that file's own."""
    if as_was is None:
        return stored
    try:
        stat = as_was.stat()
        read_at = datetime.fromisoformat(str(stored.get("modified_time")))
    except (OSError, ValueError):
        return stored
    # The copy keeps the file's time, to the precision of what copied it.
    if stat.st_size == file_size and abs(stat.st_mtime - read_at.timestamp()) < 0.002:
        return stored
    return read_metadata(as_was)


def refresh_overwritten(
    connection: sqlite3.Connection,
    catalog: CatalogPaths,
    path: Path,
    as_was: Path | None = None,
    edit_recipe_file: Path | None = None,
) -> dict[str, Any]:
    """Take in a photo the editor wrote back over its own file: the record's
    size, dimensions, fingerprint and time, and its previews. Unlike a
    re-import, nothing is matched, linked or paired again and the rating
    stays where the new file lost it: it is the same photo, edited. A file
    the catalog doesn't hold (removed meanwhile) is not added. `as_was`: a
    copy of the file before it was overwritten, its size and time too.
    `edit_recipe_file`: what it was saved from this time, where it was edited
    again from its original; `edit_recipe` then says whether that was stored
    (store_edit_recipe). Without one the recipe it has stays as it is, of the
    file it was: so does the old one where the new one can't be stored."""
    catalogued = _catalogued_path(connection, path)
    if catalogued is None:
        return {"status": "not_in_catalog", "asset_id": None}
    path = catalogued
    row = connection.execute(
        """
        SELECT assets.asset_id, assets.asset_type, assets.app_rating, assets.metadata_json, assets.file_size
        FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        """,
        (str(path),),
    ).fetchone()
    if row["asset_type"] != "image":
        raise ValueError(f"not a photo: {path}")

    marker = validate_source_ready(path)
    candidate = extract_image_candidate(path)
    validate_source_unchanged(path, marker)
    candidate.path = path
    shot = _shot_of(json.loads(row["metadata_json"] or "{}"), row["file_size"], as_was)
    for field in _SHOT_FIELDS:
        if shot.get(field) is not None:
            setattr(candidate, field, shot[field])
    upsert_image_asset(connection, candidate, commit=False)
    if candidate.rating is None:
        connection.execute("UPDATE assets SET app_rating = ? WHERE asset_id = ?", (row["app_rating"], row["asset_id"]))
    mark_previews_stale(connection, row["asset_id"])
    connection.commit()
    edit_recipe = store_edit_recipe(
        connection, row["asset_id"], path, edit_recipe_file, keep_old=True,
    ) if edit_recipe_file else None

    preview_result, preview_hd_result = _remake_previews(connection, catalog, [path])
    return {
        "status": "refreshed",
        "asset_id": row["asset_id"],
        "width": candidate.width,
        "height": candidate.height,
        "file_size": candidate.file_size,
        "preview": preview_result,
        "preview_hd": preview_hd_result,
        **({"edit_recipe": edit_recipe} if edit_recipe else {}),
    }
