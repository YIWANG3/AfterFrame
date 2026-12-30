"""A photo's AI annotation (asset_ai_annotations, one row a photo, the latest
only), the tags it gave the photo, and where its location guess stands.

Nothing here opens, commits or rolls back a transaction: that is the caller's."""
from __future__ import annotations

import sqlite3


def metadata_json(connection: sqlite3.Connection, asset_id: str) -> str | None:
    row = connection.execute("SELECT metadata_json FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()
    return None if row is None else row[0]


def annotation_row(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT asset_id, provider, model, schema_version, caption, tags_json,
               location_json, detected_text, created_at, updated_at,
               (SELECT metadata_json FROM assets WHERE assets.asset_id = asset_ai_annotations.asset_id) AS metadata_json
        FROM asset_ai_annotations
        WHERE asset_id = ?
        """,
        (asset_id,),
    ).fetchone()


def put_annotation(
    connection: sqlite3.Connection,
    asset_id: str,
    *,
    provider: str,
    model: str,
    schema_version: int,
    caption: str,
    tags_json: str,
    location_json: str | None,
    detected_text: str | None,
    raw_response: str,
    now: str,
) -> None:
    connection.execute(
        """
        INSERT INTO asset_ai_annotations
            (asset_id, provider, model, schema_version, caption, tags_json,
             location_json, detected_text, raw_response, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(asset_id) DO UPDATE SET
            provider = excluded.provider,
            model = excluded.model,
            schema_version = excluded.schema_version,
            caption = excluded.caption,
            tags_json = excluded.tags_json,
            location_json = excluded.location_json,
            detected_text = excluded.detected_text,
            raw_response = excluded.raw_response,
            updated_at = excluded.updated_at
        """,
        (asset_id, provider, model, schema_version, caption, tags_json, location_json, detected_text, raw_response, now, now),
    )


def replace_ai_tags(connection: sqlite3.Connection, asset_id: str, tags: list[str], now: str) -> None:
    """These are the photo's AI tags now. The user's own stay, and one that a
    connected catalog gives the photo as well becomes that catalog's."""
    connection.execute(
        """UPDATE asset_tags SET source='catalog' WHERE asset_id=? AND source='ai'
           AND tag IN (SELECT tag FROM catalog_source_tags WHERE asset_id=?)""", (asset_id, asset_id),
    )
    connection.execute("DELETE FROM asset_tags WHERE asset_id = ? AND source = 'ai'", (asset_id,))
    for tag in tags:
        connection.execute(
            "INSERT OR IGNORE INTO asset_tags (asset_id, tag, source, created_at) VALUES (?, ?, 'ai', ?)",
            (asset_id, tag, now),
        )


def fillable_groups(connection: sqlite3.Connection) -> set[str]:
    """The tag groups the model may put a new tag into."""
    return {row[0] for row in connection.execute("SELECT group_id FROM tag_groups WHERE ai_fill = 1")}


def location_source(connection: sqlite3.Connection, asset_id: str) -> str | None:
    """Who placed the photo on the map (manual, exif, ai); None for no one."""
    row = connection.execute("SELECT source FROM asset_locations WHERE asset_id = ?", (asset_id,)).fetchone()
    return None if row is None else str(row["source"])


def forget_location_guess(connection: sqlite3.Connection, asset_id: str) -> None:
    connection.execute(
        "UPDATE asset_ai_annotations SET location_json = NULL, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
        (asset_id,),
    )
