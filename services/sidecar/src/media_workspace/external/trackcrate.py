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
    # Its playlists hold the files of their downloaded songs here. The order of the songs is TrackCrate's own.
    lists = sorted(t.rows("collections", "collection_id name kind sort_order"), key=lambda row: row["sort_order"])
    data.albums = {row["collection_id"]: (row["name"], "") for row in lists if row["kind"] == "manual"}
    playlists: dict[str, list[str]] = {}
    for playlist, asset in t.rows("collection_items", "collection_id asset_id"):
        if playlist in data.albums:
            playlists.setdefault(asset, []).append(playlist)
    for key, kind, location, metadata in t.rows("assets", "asset_id asset_type canonical_path metadata_json"):
        if kind != "audio":
            continue
        path = Path(location)
        title = json.loads(metadata).get("title") or path.stem
        # The import takes only resolved paths, and a folder may have become a link since the last scan.
        data.photos[key] = Photo(key, path.resolve() if path.is_absolute() else None,
                                 versions=[Version(key, 0, title, tags=tags.get(key, []), albums=playlists.get(key, []))])
