"""Copy Files To… / Move Files To… on a collection: which files go, and, after
a move, the records following them to where they went.

The files themselves are copied and moved by the desktop main process
(electron/fileTransfer.js): a shoot of RAWs takes minutes, and the resident
sidecar must keep answering the gallery meanwhile. This side only reads the
list and rewrites paths, both quick.
"""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

from .collection_scope import subtree_ids
from .maintenance import relink_asset


def _file(asset_id: object, path: object) -> dict:
    return {"asset_id": str(asset_id), "path": str(path), "exists": os.path.exists(str(path))}


def collection_files(connection: sqlite3.Connection, collection_id: str) -> list[dict]:
    """The files of the photos in a collection and in the collections under
    it, one entry per photo: {asset_id, path, exists, raw}. `raw` is the RAW
    paired with the photo ({asset_id, path, exists}) or None. A pair is one
    photo, so its RAW goes where its photo goes, and a RAW that is also in
    the collection on its own is listed once, with its photo. Ordered by path."""
    ids = subtree_ids(connection, collection_id)
    marks = ", ".join("?" for _ in ids)
    rows = connection.execute(
        f"""
        SELECT assets.asset_id, assets.asset_type, assets.canonical_path,
               raw.asset_id AS raw_id, raw.canonical_path AS raw_path
        FROM assets
        LEFT JOIN raw_pairs ON raw_pairs.image_asset_id = assets.asset_id AND raw_pairs.state = 'paired'
        LEFT JOIN assets AS raw ON raw.asset_id = raw_pairs.raw_asset_id
        WHERE assets.asset_id IN (SELECT asset_id FROM collection_items WHERE collection_id IN ({marks}))
        ORDER BY assets.canonical_path
        """,
        ids,
    ).fetchall()
    with_photo = {str(row["raw_id"]) for row in rows if row["raw_id"] is not None}
    out: list[dict] = []
    for row in rows:
        if str(row["asset_id"]) in with_photo:
            continue
        entry = _file(row["asset_id"], row["canonical_path"])
        entry["raw"] = _file(row["raw_id"], row["raw_path"]) if row["raw_id"] is not None else None
        out.append(entry)
    return out


def relink_moved(connection: sqlite3.Connection, moves: list[dict]) -> dict:
    """Point each record at the file a Move Files To… put somewhere else
    ({asset_id, new_path} each), keeping its id and so its rating, tags,
    collections and versions. One transaction. Returns {relinked, failed},
    `failed` listing {asset_id, new_path, status|error} for each that wasn't."""
    relinked = 0
    failed: list[dict] = []
    for move in moves:
        asset_id = str(move.get("asset_id") or "")
        new_path = str(move.get("new_path") or "")
        try:
            outcome = relink_asset(connection, asset_id, Path(new_path), commit=False)
        except ValueError as error:
            failed.append({"asset_id": asset_id, "new_path": new_path, "error": str(error)})
            continue
        if outcome["status"] == "relinked":
            relinked += 1
        else:
            failed.append({"asset_id": asset_id, "new_path": new_path, "status": outcome["status"]})
    connection.commit()
    return {"relinked": relinked, "failed": failed}
