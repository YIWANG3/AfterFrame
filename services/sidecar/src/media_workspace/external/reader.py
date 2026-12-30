"""A whole source read into one Snapshot, by the reader of its kind."""
from __future__ import annotations

import hashlib
from pathlib import Path

from .capture_one import capture_one, database
from .lightroom import lightroom
from .snapshot import Snapshot, snapshot
from .trackcrate import trackcrate


def read(path: Path, expected: str | None = None) -> Snapshot:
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
