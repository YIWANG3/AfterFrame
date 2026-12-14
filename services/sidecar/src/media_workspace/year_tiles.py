"""Disposable, per-catalog RGB tiles. Generated on demand from local previews."""
from __future__ import annotations

import base64
import io
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from PIL import Image, ImageOps

from .catalog import CatalogPaths

EDGE = 16
BATCH = 128
CACHE_NAME = "timeline-v1.sqlite3"


@contextmanager
def _cache(catalog: CatalogPaths):
    # Separate from catalog.sqlite3: disposable, no schema migration, and a
    # cache write never needs the catalog's write lock.
    path = catalog.previews_dir / CACHE_NAME
    connection = None
    try:
        if not path.is_symlink() and not catalog.previews_dir.is_symlink():
            connection = sqlite3.connect(path.as_uri(), uri=True, timeout=0.1)
            connection.execute("""CREATE TABLE IF NOT EXISTS tiles (
                asset TEXT PRIMARY KEY, stamp TEXT NOT NULL, rgb BLOB NOT NULL
            ) WITHOUT ROWID""")
    except (OSError, sqlite3.Error):
        if connection is not None:
            connection.close()
        connection = None
    try:
        yield connection
    finally:
        if connection is not None:
            connection.close()


def _previews(db: sqlite3.Connection, ids: list[str]) -> list:
    return db.execute(
        f"""SELECT asset_id, relative_path, updated_at FROM preview_entries
            WHERE kind='preview' AND status='ready' AND asset_id IN ({','.join('?' * len(ids))})""",
        ids,
    ).fetchall()


def _tile(path: Path, root: Path, size: int) -> Image.Image | None:
    try:
        if not path.resolve().is_relative_to(root):
            return None
        with Image.open(path) as source:
            source.draft("RGB", (size, size))
            frame = ImageOps.exif_transpose(source)
            return ImageOps.fit(frame, (size, size), method=Image.Resampling.BILINEAR).convert("RGB")
    except (OSError, ValueError, RuntimeError, Image.DecompressionBombError):
        return None


def _tiles(catalog: CatalogPaths, entries: list, cache: sqlite3.Connection | None, *,
           size: int = EDGE, cached_only: bool = False) -> dict[str, bytes]:
    saved = {}
    if cache is not None and entries:
        try:
            saved = {asset: (stamp, rgb) for asset, stamp, rgb in cache.execute(
                f"SELECT asset, stamp, rgb FROM tiles WHERE asset IN ({','.join('?' * len(entries))})",
                [row[0] for row in entries],
            )}
        except sqlite3.Error:
            cache = None
    preview_dir = catalog.previews_dir
    root = preview_dir.resolve()
    result = {}
    decoded: dict[Path, bytes | None] = {}
    writes = []
    for asset, relative, updated in entries:
        # Check the stored relative path before touching the filesystem.
        # Avoid constructing absolute Path objects for tens of thousands
        # of hits. The resolved-path check before opening a file stays in _tile.
        parts = Path(relative).parts if relative else ()
        if not parts or parts[0] != preview_dir.name or ".." in parts:
            continue
        try:
            stat = os.stat(os.path.join(catalog.root, relative), follow_symlinks=False)
        except (OSError, ValueError):
            continue
        # Preview replacement is atomic and may happen twice in a single
        # second (the precision of preview_entries.updated_at).
        stamp = f"{updated}:{stat.st_mtime_ns}:{stat.st_size}:{relative}"
        hit = saved.get(asset)
        if hit and hit[0] == stamp and isinstance(hit[1], bytes) and len(hit[1]) == EDGE * EDGE * 3:
            result[asset] = hit[1]
        elif not cached_only:
            path = catalog.root / relative
            if path not in decoded:
                image = _tile(path, root, size)
                decoded[path] = image.tobytes() if image is not None else None
            raw = decoded[path]
            if raw is not None:
                result[asset] = raw
                if cache is not None:
                    writes.append((asset, stamp, raw))
    if writes and cache is not None:
        try:
            with cache:
                cache.executemany("INSERT OR REPLACE INTO tiles VALUES (?,?,?)", writes)
        except sqlite3.Error:
            pass  # A read-only or full volume must not block viewing.
    return result


def _sheet(ids: list[str], tiles: dict[str, bytes], edge: int, size: int) -> dict:
    sheet = Image.new("RGB", (16 * edge, ((len(ids) + 15) // 16) * edge))
    missing = []
    for index, asset in enumerate(ids):
        raw = tiles.get(asset)
        if raw is None:
            missing.append(index)
        else:
            image = Image.frombytes("RGB", (edge, edge), raw)
            sheet.paste(image, (index % 16 * edge, index // 16 * edge))
    if size != edge:
        sheet = sheet.resize((sheet.width * size // edge, sheet.height * size // edge), Image.Resampling.BOX)
    buffer = io.BytesIO()
    sheet.save(buffer, "JPEG", quality=86, subsampling=0)
    return {"jpeg": base64.b64encode(buffer.getvalue()).decode("ascii"), "missing": missing}


def cached_sheets(db: sqlite3.Connection, catalog: CatalogPaths, ids: list[str], size: int) -> list:
    """Read up to four visible sheets before spending time decoding any cache misses."""
    if not isinstance(ids, list) or not 0 < len(ids) <= 4 * BATCH or size not in (8, EDGE):
        raise ValueError("Invalid cached sheet dimensions")
    with _cache(catalog) as cache:
        tiles = _tiles(catalog, _previews(db, ids), cache, cached_only=True)
    sheets = []
    for start in range(0, len(ids), BATCH):
        part = ids[start:start + BATCH]
        sheets.append(_sheet(part, tiles, EDGE, size) if any(asset in tiles for asset in part) else None)
    return sheets


def thumbnail_sheet(db: sqlite3.Connection, catalog: CatalogPaths, ids: list[str], size: int) -> dict:
    """Fill a visible sheet. An absent disk cache still gives a working preview."""
    if not isinstance(ids, list) or not 0 < len(ids) <= BATCH or size not in (8, 16, 32, 64, 128):
        raise ValueError("Invalid thumbnail sheet dimensions")
    entries = _previews(db, ids)
    if size <= EDGE:
        with _cache(catalog) as cache:
            tiles = _tiles(catalog, entries, cache)
        return _sheet(ids, tiles, EDGE, size)
    return _sheet(ids, _tiles(catalog, entries, None, size=size), size, size)
