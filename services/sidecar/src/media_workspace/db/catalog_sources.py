"""The Lightroom and Capture One catalogs the library is connected to: which
there are (catalog_sources), what was last taken from each
(catalog_source_items), and the tags, folders, stars and flags a photo has
from one. Those are kept apart from the user's own, so that a sync takes back
only what it gave (external/projection.py has the rules).

Nothing here opens, commits or rolls back a transaction: that is the caller's."""
from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Iterator
from typing import Any

# ── the catalogs ────────────────────────────────────────────────────────────

def source_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    return connection.execute("SELECT * FROM catalog_sources WHERE path=?", (path,)).fetchone()


def path_of_identity(connection: sqlite3.Connection, kind: str, identity: str) -> str | None:
    row = connection.execute("SELECT path FROM catalog_sources WHERE kind=? AND identity=?", (kind, identity)).fetchone()
    return None if row is None else row[0]


def is_known_signature(connection: sqlite3.Connection, kind: str, signature: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM catalog_sources WHERE kind=? AND signature=?", (kind, signature)
    ).fetchone() is not None


def revision_at(connection: sqlite3.Connection, path: str) -> str:
    """Changes with every sync of the catalog; empty before the first."""
    row = connection.execute("SELECT revision FROM catalog_sources WHERE path=?", (path,)).fetchone()
    return "" if row is None else row[0]


def linked_sources(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    return [dict(row) for row in connection.execute(
        "SELECT source_id AS id,kind,path,updated_at AS updated FROM catalog_sources WHERE linked=1 ORDER BY updated_at DESC"
    )]


def linked_source_path(connection: sqlite3.Connection, source_id: str) -> str | None:
    row = connection.execute("SELECT path FROM catalog_sources WHERE source_id=? AND linked=1", (source_id,)).fetchone()
    return None if row is None else row[0]


def unlink_source(connection: sqlite3.Connection, source_id: str, revision: str) -> None:
    connection.execute("UPDATE catalog_sources SET linked=0, revision=? WHERE source_id=?", (revision, source_id))


def save_source(
    connection: sqlite3.Connection,
    source_id: str,
    *,
    kind: str,
    path: str,
    identity: str,
    linked: bool,
    revision: str,
    signature: str,
    albums_json: str,
) -> None:
    connection.execute(
        """INSERT INTO catalog_sources(source_id,kind,path,identity,linked,revision,signature,albums_json)
               VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET linked=excluded.linked,
               revision=excluded.revision, signature=excluded.signature, albums_json=excluded.albums_json, updated_at=CURRENT_TIMESTAMP""",
        (source_id, kind, path, identity, linked, revision, signature, albums_json),
    )


def source_items(connection: sqlite3.Connection, source_id: str) -> Iterator[sqlite3.Row]:
    """Each photo of the catalog as it was last taken in: file_key, data_json.
    Read one at a time, a catalog can have a hundred thousand."""
    return connection.execute(
        "SELECT file_key, data_json FROM catalog_source_items WHERE source_id=?", (source_id,)
    )


def save_source_items(connection: sqlite3.Connection, source_id: str, items: Iterable[tuple[str, str, str]]) -> None:
    """`items`: file_key, asset_id, data_json."""
    connection.executemany(
        """INSERT INTO catalog_source_items(source_id,file_key,asset_id,data_json) VALUES(?,?,?,?)
               ON CONFLICT(source_id,file_key) DO UPDATE SET asset_id=excluded.asset_id,data_json=excluded.data_json""",
        ((source_id, *item) for item in items),
    )


# ── what a photo has from one ───────────────────────────────────────────────

def photo_of_paired_raw(connection: sqlite3.Connection) -> dict[str, str]:
    return {raw: jpg for jpg, raw in connection.execute("SELECT image_asset_id,raw_asset_id FROM raw_pairs WHERE state='paired'")}


def rating_and_flag(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row:
    """The photo's stars and flag, and the catalog each came from."""
    return connection.execute(
        "SELECT app_rating,app_flag,rating_origin,flag_origin FROM assets WHERE asset_id=?", (asset_id,)
    ).fetchone()


def give_rating_or_flag(connection: sqlite3.Connection, source_id: str, asset_id: str, field: str, value: int) -> None:
    """`field`: rating or flag."""
    connection.execute(
        f"UPDATE assets SET app_{field}=?, {field}_origin=?, updated_at=CURRENT_TIMESTAMP WHERE asset_id=?",
        (value, source_id, asset_id),
    )


def given_tags(connection: sqlite3.Connection, source_id: str, asset_id: str) -> set[str]:
    return {row[0] for row in connection.execute(
        "SELECT tag FROM catalog_source_tags WHERE asset_id=? AND source_id=?", (asset_id, source_id)
    )}


def give_tag(connection: sqlite3.Connection, source_id: str, asset_id: str, tag: str) -> None:
    connection.execute("INSERT INTO catalog_source_tags(source_id,asset_id,tag) VALUES(?,?,?)", (source_id, asset_id, tag))
    connection.execute("INSERT OR IGNORE INTO asset_tags(asset_id,tag,source) VALUES(?,?,'catalog')", (asset_id, tag))


def take_back_tag(connection: sqlite3.Connection, source_id: str, asset_id: str, tag: str) -> None:
    """The photo keeps the tag while another catalog gives it too."""
    connection.execute("DELETE FROM catalog_source_tags WHERE asset_id=? AND tag=? AND source_id=?", (asset_id, tag, source_id))
    connection.execute(
        """DELETE FROM asset_tags WHERE asset_id=? AND tag=? AND source='catalog'
               AND NOT EXISTS (SELECT 1 FROM catalog_source_tags WHERE asset_id=? AND tag=?)""",
        (asset_id, tag, asset_id, tag),
    )


def put_in_folder(connection: sqlite3.Connection, source_id: str, asset_id: str, collection_id: str) -> None:
    connection.execute(
        "INSERT OR IGNORE INTO collection_items(collection_id,asset_id,catalog_source) VALUES(?,?,?)",
        (collection_id, asset_id, source_id),
    )


def take_out_of_folder(connection: sqlite3.Connection, source_id: str, asset_id: str, collection_id: str) -> None:
    connection.execute(
        "DELETE FROM collection_items WHERE collection_id=? AND asset_id=? AND catalog_source=?",
        (collection_id, asset_id, source_id),
    )


def folder_name_and_parent(connection: sqlite3.Connection, collection_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT name, parent_collection_id FROM collections WHERE collection_id = ? AND kind = 'manual'", (collection_id,)
    ).fetchone()


def set_folder_parent(connection: sqlite3.Connection, collection_id: str, parent_id: str | None) -> None:
    """Only that: collections.move_collection also gives it a new place among its siblings."""
    connection.execute("UPDATE collections SET parent_collection_id = ? WHERE collection_id = ?", (parent_id, collection_id))
