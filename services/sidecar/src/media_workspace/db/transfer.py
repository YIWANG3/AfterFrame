"""Copy Files To… / Move Files To… on a collection or on the photos selected
in the gallery: which files go, and, after a move, the records following them
to where they went.

The files themselves are copied and moved by the desktop main process
(electron/fileTransfer.js): a shoot of RAWs takes minutes, and the resident
sidecar must keep answering the gallery meanwhile. This side only reads the
list and rewrites paths, both quick.
"""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

from .browse import list_image_assets
from .collection_scope import subtree_ids
from .maintenance import relink_asset
from .smart_rules import parse_rules


def _file(asset_id: object, path: object) -> dict:
    return {"asset_id": str(asset_id), "path": str(path), "exists": os.path.exists(str(path))}


# One row per photo with its paired RAW, if any; {where} picks the photos.
_FILES_SQL = """
    SELECT assets.asset_id, assets.canonical_path, assets.asset_type,
           raw.asset_id AS raw_id, raw.canonical_path AS raw_path
    FROM assets
    LEFT JOIN raw_pairs ON raw_pairs.image_asset_id = assets.asset_id AND raw_pairs.state = 'paired'
    LEFT JOIN assets AS raw ON raw.asset_id = raw_pairs.raw_asset_id
    WHERE {where}
"""

# Ids per query, well under SQLite's bound-parameter limit.
_CHUNK = 500


def _photos(rows: list[sqlite3.Row]) -> list[sqlite3.Row]:
    """The rows as entries, ordered by path: a pair is one photo, so its RAW
    goes where its photo goes, and a RAW that is among the photos on its own
    too is listed once, with its photo."""
    rows = sorted(rows, key=lambda row: str(row["canonical_path"]))
    with_photo = {str(row["raw_id"]) for row in rows if row["raw_id"] is not None}
    return [row for row in rows if str(row["asset_id"]) not in with_photo]


def _entries(rows: list[sqlite3.Row]) -> list[dict]:
    out: list[dict] = []
    for row in _photos(rows):
        entry = _file(row["asset_id"], row["canonical_path"])
        entry["raw"] = _file(row["raw_id"], row["raw_path"]) if row["raw_id"] is not None else None
        out.append(entry)
    return out


def collection_files(connection: sqlite3.Connection, collection_id: str) -> list[dict]:
    """The files of the photos in a collection and in the collections under
    it, one entry per photo: {asset_id, path, exists, raw}. `raw` is the RAW
    paired with the photo ({asset_id, path, exists}) or None. Ordered by path."""
    ids = subtree_ids(connection, collection_id)
    marks = ", ".join("?" for _ in ids)
    where = f"assets.asset_id IN (SELECT asset_id FROM collection_items WHERE collection_id IN ({marks}))"
    return _entries(connection.execute(_FILES_SQL.format(where=where), ids).fetchall())


def asset_files(connection: sqlite3.Connection, asset_ids: list[str]) -> list[dict]:
    """The files of these photos (a selection in the gallery), as
    collection_files lists them. Ids not in the library are left out."""
    return _entries(_asset_rows(connection, asset_ids))


def _asset_rows(connection: sqlite3.Connection, asset_ids: list[str]) -> list[sqlite3.Row]:
    ids = list(dict.fromkeys(str(asset_id) for asset_id in asset_ids if asset_id))
    rows: list[sqlite3.Row] = []
    for i in range(0, len(ids), _CHUNK):
        chunk = ids[i:i + _CHUNK]
        where = f"assets.asset_id IN ({', '.join('?' for _ in chunk)})"
        rows.extend(connection.execute(_FILES_SQL.format(where=where), chunk).fetchall())
    return rows


def collection_tree(connection: sqlite3.Connection, collection_id: str) -> list[dict]:
    """One node per folder, including empty ones. Keep direct membership in
    each branch. Leave probing possibly offline paths to the desktop."""
    nodes = []
    for key in subtree_ids(connection, collection_id):
        folder = connection.execute("SELECT * FROM collections WHERE collection_id = ?", (key,)).fetchone()
        if not folder:
            return []
        if folder["kind"] == "smart":
            rules = parse_rules(folder["rules_json"])
            if not rules:
                return []
            matches = list_image_assets(connection, "all", limit=-1, base=rules, ids_only=True)
            rows = _asset_rows(connection, [r["asset_id"] for r in matches])
        else:
            where = "assets.asset_id IN (SELECT asset_id FROM collection_items WHERE collection_id = ?)"
            rows = connection.execute(_FILES_SQL.format(where=where), (key,)).fetchall()
        nodes.append({
            "id": key,
            "parent": None if key == collection_id else folder["parent_collection_id"],
            "name": folder["name"],
            "photos": [
                {"path": row["canonical_path"], "type": row["asset_type"], "raw": row["raw_path"]}
                for row in _photos(rows)
            ],
        })
    return nodes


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
