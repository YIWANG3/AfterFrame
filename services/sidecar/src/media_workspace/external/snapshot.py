"""Read a stable, private snapshot without opening SQLite on the user's source."""
from __future__ import annotations

import hashlib
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


class SourceError(Exception):
    """A stable error code translated at the UI boundary."""


@dataclass
class Version:
    key: str
    rank: int
    name: str = ""
    rating: int | None = None
    flag: int | None = None
    color: str | None = None
    tags: list[str] | None = None
    albums: list[str] | None = None
    rating_empty: bool = False
    flag_empty: bool = False


@dataclass
class Photo:
    key: str
    path: Path | None
    managed: bool = False
    versions: list[Version] = field(default_factory=list)


@dataclass
class Snapshot:
    kind: str
    path: Path
    token: str
    identity: str = ""
    discarded: int = 0
    signature: str = ""
    photos: dict[str, Photo] = field(default_factory=dict)
    albums: dict[str, tuple[str, str]] = field(default_factory=dict)


def original(root: str, folder: str, name: str, *, managed: bool = False) -> Path | None:
    if not root or not Path(root).is_absolute() or not name or name in (".", "..") or any(c in name for c in "/\\:\0"):
        return None
    parts = Path(folder.replace("\\", "/"))
    if parts.anchor or ".." in parts.parts or "\0" in folder:
        return None
    try:
        base = Path(root).resolve()
        path = (base / parts / name).resolve()
        if not path.is_relative_to(base):
            return None
        if managed:
            originals = base / "Originals"
            if not path.is_relative_to(originals) or originals.is_symlink():
                return None
        elif any(p.suffix.lower() in (".afcatalog", ".cocatalog") for p in path.parents):
            return None
        return path
    except (OSError, RuntimeError, ValueError):
        return None


def number(value: Any, low: int, high: int) -> int | None:
    if value in (None, ""):
        return None
    try:
        result = int(value)
        return result if low <= result <= high else None
    except (TypeError, ValueError, OverflowError):
        return None


class Tables:
    """Column names come exclusively from fixed adapter declarations."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db
        self.columns = {
            row["name"]: {c["name"] for c in db.execute("SELECT name FROM pragma_table_info(?)", (row["name"],))}
            for row in db.execute("PRAGMA table_list")
            if row["type"] == "table" and row["schema"] == "main"
        }

    def has(self, table: str, fields: str) -> bool:
        return set(fields.split()) <= self.columns.get(table, set())

    def rows(self, table: str, fields: str, optional: str = "") -> sqlite3.Cursor:
        if not self.has(table, fields):
            raise SourceError("schema")
        cols = [*fields.split(), *(c for c in optional.split() if self.has(table, c))]
        names = ", ".join(f'"{c}"' for c in cols)
        return self.db.execute(f'SELECT {names} FROM "{table}"')


def _stamp(path: Path) -> tuple[int, int, int, int]:
    for marker in [path.parent / "writelock", path.parent / ".writelock", *(Path(str(path) + s) for s in (".lock", "-journal", "-wal"))]:
        if marker.exists() and (not marker.name.endswith("-wal") or marker.stat().st_size):
            raise SourceError("busy")
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


@contextmanager
def snapshot(path: Path, expected: str | None = None) -> Iterator[tuple[Tables, str]]:
    if not path.is_file():
        raise SourceError("unavailable")
    before = _stamp(path)
    with tempfile.TemporaryDirectory(prefix="afterframe-source-") as folder:
        copy = Path(folder) / "catalog.sqlite"
        digest = hashlib.sha256()
        with path.open("rb") as source, copy.open("xb") as target:
            if source.read(16) != b"SQLite format 3\0":
                raise SourceError("schema")
            source.seek(0)
            while chunk := source.read(1024 * 1024):
                target.write(chunk)
                digest.update(chunk)
        token = digest.hexdigest()
        if before != _stamp(path) or (expected and token != expected):
            raise SourceError("changed")
        with closing(sqlite3.connect(copy.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA query_only=ON")
            db.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
            yield Tables(db), token
        if before != _stamp(path):
            raise SourceError("changed")


def read(path: Path, expected: str | None = None) -> Snapshot:
    from .capture_one import capture_one, database
    from .lightroom import lightroom
    from .trackcrate import trackcrate

    path = path.resolve()
    kind = {".lrcat": "lightroom", ".tccatalog": "trackcrate"}.get(path.suffix.lower(), "captureOne")
    if kind == "captureOne":
        path = database(path)
    # A TrackCrate source is stored as its package, whose name is the one the user gave it.
    with snapshot(path / "catalog.sqlite3" if kind == "trackcrate" else path, expected) as (tables, token):
        data = Snapshot(kind, path, token)
        if kind == "lightroom":
            lightroom(tables, data)
        elif kind == "trackcrate":
            trackcrate(tables, data)
        else:
            capture_one(tables, data)
        if data.photos and all(not key.startswith("local:") for key in data.photos):
            data.signature = hashlib.sha256("\0".join(sorted(data.photos)).encode()).hexdigest()
        for photo in data.photos.values():
            photo.versions.sort(key=lambda v: (v.rank, v.key))
            for version in photo.versions:
                for items in (version.tags, version.albums):
                    if items is not None:
                        items.sort()
        return data
