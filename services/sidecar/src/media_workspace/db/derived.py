"""What registering a file the app wrote itself looks up and changes: the photo
and the RAW it was made from, a collage's photos, and what the catalog has of
the picture the file was before (../derived.py).

Nothing here opens, commits or rolls back a transaction: that is the caller's."""
from __future__ import annotations

import json
import sqlite3
from uuid import uuid4

from .assets import STALE_PREVIEW


def origin_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT asset_files.asset_id, assets.asset_type
        FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        """,
        (path,),
    ).fetchone()


def raw_link_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    """The RAW the photo at this path is linked to, and how surely."""
    return connection.execute(
        """
        SELECT registry.raw_asset_id, registry.score
        FROM asset_files
        JOIN image_lookup_registry AS registry ON registry.image_asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
          AND registry.raw_asset_id IS NOT NULL
        """,
        (path,),
    ).fetchone()


def preview_source(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    """The asset as PreviewService.generate_for_row takes it."""
    return connection.execute(
        """
        SELECT asset_id, asset_type, canonical_path, extension,
               json_extract(metadata_json, '$.width') AS width,
               json_extract(metadata_json, '$.height') AS height
        FROM assets WHERE asset_id = ?
        """,
        (asset_id,),
    ).fetchone()


def has_stale_previews(connection: sqlite3.Connection, asset_id: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM preview_entries WHERE asset_id = ? AND status = ?", (asset_id, STALE_PREVIEW)
    ).fetchone() is not None


def drop_look_alike_measures(connection: sqlite3.Connection, asset_id: str) -> None:
    connection.execute("DELETE FROM asset_visual WHERE asset_id = ?", (asset_id,))


def drop_collage_sources(connection: sqlite3.Connection, collage_id: str) -> None:
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND relation_type = 'collage_source'",
        (collage_id,),
    )


def add_collage_sources(connection: sqlite3.Connection, collage_id: str, source_ids: list[str]) -> None:
    for idx, source_id in enumerate(source_ids):
        connection.execute(
            """
            INSERT INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json, confidence)
            VALUES (?, ?, ?, 'collage_source', ?, 1.0)
            ON CONFLICT(parent_asset_id, child_asset_id, relation_type) DO NOTHING
            """,
            (str(uuid4()), collage_id, source_id, json.dumps({"sort_order": idx})),
        )


def count_others_in_set(connection: sqlite3.Connection, set_id: str, asset_id: str) -> int:
    return connection.execute(
        "SELECT COUNT(*) AS n FROM resource_set_items WHERE set_id = ? AND asset_id != ?",
        (set_id, asset_id),
    ).fetchone()["n"]


def stem_and_path(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT stem, canonical_path FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
