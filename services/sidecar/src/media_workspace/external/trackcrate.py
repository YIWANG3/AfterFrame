"""TrackCrate music catalogs. The package holds only the database, songs stay in their own folder."""
from __future__ import annotations

import json
from pathlib import Path

from .snapshot import Photo, Snapshot, SourceError, Tables, Version


def trackcrate(t: Tables, data: Snapshot) -> None:
    info = dict(t.rows("tc_info", "key value"))
    if info.get("format_version") != "1" or not info.get("catalog_uuid"):
        raise SourceError("schema")
    data.identity = info["catalog_uuid"]
    tags: dict[str, list[str]] = {}
    for asset, tag in t.rows("asset_tags", "asset_id tag"):
        tags.setdefault(asset, []).append(tag)
    for key, kind, location, metadata in t.rows("assets", "asset_id asset_type canonical_path metadata_json"):
        if kind != "audio":
            continue
        path = Path(location)
        title = json.loads(metadata).get("title") or path.stem
        # The import takes only resolved paths, and a folder may have become a link since the last scan.
        data.photos[key] = Photo(key, path.resolve() if path.is_absolute() else None,
                                 versions=[Version(key, 0, title, tags=tags.get(key, []))])
