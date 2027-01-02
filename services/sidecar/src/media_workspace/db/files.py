"""What the catalog knows about the file at a path: which asset it is, what it
was like when it was last read, and whether the user took it out of the
library (deleted_files). An import asks for every file it walks, so do the
watched folders and the app's own saves.

Nothing here opens, commits or rolls back a transaction: that is the caller's."""
from __future__ import annotations

import sqlite3

# What tells a file the catalog holds as it is on disk from one to read again
# (reverse_lookup.unchanged_asset_id). `in_library`: whether it is a photo of
# the library, not only a file of a RAW source (image_lookup_registry).
_STATE_COLUMNS = """\
assets.asset_id, assets.file_size, assets.modified_time, assets.exists_on_disk,
               json_extract(assets.metadata_json, '$.sidecar_modified_time') AS sidecar_modified_time,
               EXISTS (SELECT 1 FROM image_lookup_registry AS registry
                       WHERE registry.image_path = asset_files.path AND registry.image_asset_id = assets.asset_id) AS in_library"""


def asset_id_at(connection: sqlite3.Connection, path: str) -> str | None:
    row = connection.execute("SELECT asset_id FROM asset_files WHERE path = ?", (path,)).fetchone()
    return None if row is None else row[0]


def is_known_path(connection: sqlite3.Connection, path: str) -> bool:
    return connection.execute("SELECT 1 FROM asset_files WHERE path = ?", (path,)).fetchone() is not None


def is_in_library(connection: sqlite3.Connection, path: str) -> bool:
    """Whether the file is a photo of the library. One the catalog only reads
    as part of a RAW source is not."""
    return connection.execute("SELECT 1 FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone() is not None


def is_photo(connection: sqlite3.Connection, asset_id: str) -> bool:
    """Whether a photo of the library goes by this record."""
    return connection.execute("SELECT 1 FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,)).fetchone() is not None


def is_only_a_sources(connection: sqlite3.Connection, asset_id: str) -> bool:
    """Whether a RAW source's scan made this record, and it never was a photo
    of the library as far as that shows: one that was can have been left
    behind, with what the user wrote on it (up to 0.6.3, where the RAW it was
    matched to was removed)."""
    return connection.execute(
        "SELECT 1 FROM raw_metadata_cache AS cache JOIN assets ON assets.asset_id = cache.raw_asset_id "
        "WHERE cache.raw_asset_id = ? AND assets.asset_type = 'raw' "
        "AND assets.asset_id NOT IN (SELECT image_asset_id FROM image_lookup_registry) "
        "AND NOT EXISTS (SELECT 1 FROM people_asset_index WHERE asset_id = assets.asset_id)", (asset_id,),
    ).fetchone() is not None


def asset_exists(connection: sqlite3.Connection, asset_id: str) -> bool:
    return connection.execute("SELECT 1 FROM assets WHERE asset_id = ?", (asset_id,)).fetchone() is not None


def canonical_path_of(connection: sqlite3.Connection, asset_id: str) -> str | None:
    row = connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()
    return None if row is None else row[0]


def signature_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    """The fingerprint, size and modified time the file had when it was last
    read, and whether that was as a photo of the library."""
    return connection.execute(
        """
        SELECT assets.fingerprint, assets.file_size, assets.modified_time,
               EXISTS (SELECT 1 FROM image_lookup_registry AS registry WHERE registry.image_path = asset_files.path) AS in_library
        FROM asset_files
        JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        LIMIT 1
        """,
        (path,),
    ).fetchone()


def size_and_time_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT assets.file_size, assets.modified_time
        FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        """,
        (path,),
    ).fetchone()


def state_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    return connection.execute(
        f"""
        SELECT {_STATE_COLUMNS}
        FROM asset_files
        JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        LIMIT 1
        """,
        (path,),
    ).fetchone()


def present_states(connection: sqlite3.Connection) -> dict[str, sqlite3.Row]:
    """state_at for every file the catalog has as on disk, by path."""
    return {
        str(row["path"]): row
        for row in connection.execute(
            f"""
            SELECT asset_files.path, {_STATE_COLUMNS}
            FROM asset_files
            JOIN assets ON assets.asset_id = asset_files.asset_id
            WHERE assets.exists_on_disk = 1
            """
        )
    }


def record_at(connection: sqlite3.Connection, path: str) -> sqlite3.Row:
    """What an overwrite of a file the catalog holds has to keep of its record."""
    return connection.execute(
        """
        SELECT assets.asset_id, assets.asset_type, assets.app_rating, assets.metadata_json, assets.file_size
        FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        """,
        (path,),
    ).fetchone()


def put_back_rating(connection: sqlite3.Connection, asset_id: str, rating: int | None) -> None:
    connection.execute("UPDATE assets SET app_rating = ? WHERE asset_id = ?", (rating, asset_id))


def stored_read(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    """What the last read of the asset's file found."""
    return connection.execute(
        "SELECT asset_type, fingerprint, file_size, modified_time, metadata_json FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()


def library_paths(connection: sqlite3.Connection) -> set[str]:
    """Every file that is a photo of the library (is_in_library)."""
    return {row["image_path"] for row in connection.execute("SELECT image_path FROM image_lookup_registry")}


def has_raw_sources(connection: sqlite3.Connection) -> bool:
    return connection.execute("SELECT 1 FROM raw_metadata_cache LIMIT 1").fetchone() is not None


def has_raw_assets(connection: sqlite3.Connection) -> bool:
    return connection.execute("SELECT 1 FROM assets WHERE asset_type = 'raw' LIMIT 1").fetchone() is not None


# ── files the user took out of the library ──────────────────────────────────

def removed_paths(connection: sqlite3.Connection) -> set[str]:
    return {row["path"] for row in connection.execute("SELECT path FROM deleted_files")}


def removed_files(connection: sqlite3.Connection) -> dict[str, tuple[int, float]]:
    """Each one's size and mtime when it was removed, by path."""
    return {
        str(row["path"]): (int(row["file_size"]), float(row["mtime"]))
        for row in connection.execute("SELECT path, file_size, mtime FROM deleted_files")
    }


def removed_file(connection: sqlite3.Connection, path: str) -> sqlite3.Row | None:
    return connection.execute("SELECT file_size, mtime FROM deleted_files WHERE path = ?", (path,)).fetchone()


def was_removed(connection: sqlite3.Connection, path: str) -> bool:
    return connection.execute("SELECT 1 FROM deleted_files WHERE path = ?", (path,)).fetchone() is not None


def forget_removal(connection: sqlite3.Connection, path: str) -> None:
    connection.execute("DELETE FROM deleted_files WHERE path = ?", (path,))
