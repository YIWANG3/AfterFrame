"""Connection, schema migration, shared helpers.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import glob
import json
import os
import re
import sqlite3
import time
import zlib
from collections.abc import Callable
from contextlib import closing, suppress
from hashlib import sha1
from pathlib import Path

from ..schema import SCHEMA_STATEMENTS, SCHEMA_VERSION
from . import capture_time, file_names, search_index
from .colors import mark_colors_current
from .locations import PLACE_DATA_VERSION, refresh_place_fields
from .migrations import SchemaMigrationError, ensure_column, migrate

RESOLVER_VERSION = "reverse_lookup_v3_embedded_metadata"

def connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(db_path, timeout=5.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout=5000")
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    # Sorts and groupings that outgrow the page cache stay in memory instead
    # of temp files on disk: a grid page wrote about 8 MB of them, and the
    # folder tree 2 MB, each time it was asked, for no gain in time
    # (docs/review/2026-12-05-前后台资源争用梳理.md, C1).
    connection.execute("PRAGMA temp_store=MEMORY")
    file_names.register(connection)
    capture_time.register(connection)
    return connection


# Searchable facet columns derived from assets.metadata_json. VIRTUAL generated
# columns compute on read (no storage, auto-synced with metadata_json) and can
# be indexed — giving fast facet filters without denormalizing or backfilling.
_FACET_COLUMNS = [
    ("meta_capture_time", "TEXT", "$.capture_time"),
    ("meta_camera_model", "TEXT", "$.camera_model"),
    ("meta_lens_model", "TEXT", "$.lens_model"),
    ("meta_iso", "INTEGER", "$.iso"),
    ("meta_aperture", "REAL", "$.aperture"),
    ("meta_shutter", "REAL", "$.shutter_speed"),
    ("meta_focal", "REAL", "$.focal_length"),
    ("meta_width", "INTEGER", "$.width"),
    ("meta_height", "INTEGER", "$.height"),
]
_FACET_INDEXES = [
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_camera ON assets(meta_camera_model)",
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_lens ON assets(meta_lens_model)",
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_iso ON assets(meta_iso)",
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_aperture ON assets(meta_aperture)",
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_focal ON assets(meta_focal)",
    "CREATE INDEX IF NOT EXISTS idx_assets_meta_capture_time ON assets(meta_capture_time)",
]


# Columns added to a table after its CREATE: catalogs from before them get
# them when opened.
_LATEST_COLUMNS = [
    ("catalog_info", "place_data_version", "TEXT"),
    ("catalog_info", "colors_version", "TEXT"),
    ("assets", "app_rating", "INTEGER"),
    # Pick / reject flag, Lightroom's: 1 picked, -1 rejected, NULL or 0 none.
    ("assets", "app_flag", "INTEGER"),
    ("assets", "rating_origin", "TEXT"),
    ("assets", "flag_origin", "TEXT"),
    ("collection_items", "catalog_source", "TEXT"),
    # How the photo shows: portrait / landscape / square, read off its
    # thumbnail (pixels and EXIF orientation, as the browser draws it). The
    # file's own width/height are as stored, so a camera's upright shot
    # (landscape pixels, "rotate 90°" tag) reads as landscape from them.
    # '' = the thumbnail couldn't be read; NULL = not looked at yet.
    ("assets", "display_shape", "TEXT"),
    # The description the user wrote: it wins over the AI's caption
    # (asset_ai_annotations.caption), which a run never writes here. NULL:
    # they never did (the AI's shows); '' : they cleared it (nothing shows).
    ("assets", "user_description", "TEXT"),
    ("raw_metadata_cache", "metadata_level", "TEXT NOT NULL DEFAULT 'full'"),
    ("raw_metadata_cache", "fingerprint_level", "TEXT NOT NULL DEFAULT 'head-tail'"),
    ("raw_metadata_cache", "enrichment_status", "TEXT NOT NULL DEFAULT 'done'"),
    ("jobs", "result_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("jobs", "cancel_requested", "INTEGER NOT NULL DEFAULT 0"),
    ("jobs", "priority", "INTEGER NOT NULL DEFAULT 50"),
    ("jobs", "pause_requested", "INTEGER NOT NULL DEFAULT 0"),
    ("jobs", "resume_cursor_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("jobs", "attempt_count", "INTEGER NOT NULL DEFAULT 0"),
    ("people_asset_index", "file_size", "INTEGER"),
    ("people_asset_index", "file_mtime", "REAL"),
]

# Everything init_db brings a catalog up to, as one number: the schema version,
# what _apply_latest_schema runs, and the SQLite that ran it. A full init stores
# it in the database header (PRAGMA user_version); a catalog carrying it needs
# no init again.
# One-time data fixes _apply_latest_schema makes; naming a new one here brings
# every catalog through a full init once more, so it runs.
_DATA_FIXES = ("asset-files-backfill", "hand-tag-stand-ins", "metadata-nul-padding")


def _init_stamp(sqlite_version: str) -> int:
    """The stamp for this code and the SQLite library `sqlite_version`.

    The SQLite is in it because the facet indexes hold what json_extract
    returned when each row was written, and SQLites don't all return the same:
    up to 3.44 it cut a string at a NUL (JSON's \\u0000), since 3.45 it keeps
    the NUL. An index one of them filled, the other can't find its rows in:
    integrity_check says "row N missing from index idx_assets_meta_lens", and
    on 3.50 the UPDATE that cuts the padding failed "database disk image is
    malformed", so the catalog didn't open (e2e 121 on macOS 14, whose sqlite3
    is 3.43.2, against the sidecar's 3.50.4; 2026-12-14). A catalog last
    brought up by another SQLite gets a full init, and that rebuilds those
    indexes before anything writes (_reindex_computed_indexes)."""
    return zlib.crc32(
        repr(
            (SCHEMA_VERSION, SCHEMA_STATEMENTS, _LATEST_COLUMNS, _FACET_COLUMNS, _FACET_INDEXES, _DATA_FIXES,
             search_index.DEFINITION, sqlite_version)
        ).encode()
    ) & 0x7FFFFFFF


INIT_STAMP = _init_stamp(sqlite3.sqlite_version)


def _is_current(connection: sqlite3.Connection) -> bool:
    """Whether init_db has nothing to do, found with plain reads. Every
    sidecar command runs init_db, and a full init takes the write lock: while
    an import held it for a preview batch, every other command (the sidebar's
    summary, browse, job polls) waited 5 s and failed "database is locked"."""
    if connection.execute("PRAGMA user_version").fetchone()[0] != INIT_STAMP:
        return False
    try:
        row = connection.execute(
            "SELECT schema_version, place_data_version, colors_version FROM catalog_info WHERE catalog_id = 1"
        ).fetchone()
    except sqlite3.OperationalError:
        return False
    if row is None or row[0] != SCHEMA_VERSION or row[1] != PLACE_DATA_VERSION:
        return False
    if connection.execute("SELECT 1 FROM asset_colors LIMIT 1").fetchone() is None:
        from ..colors import COLORS_VERSION

        return row[2] == COLORS_VERSION  # otherwise init marks the colours current
    return True


def _backup_before_migration(connection: sqlite3.Connection) -> Path | None:
    """Copy the catalog database next to itself before a schema upgrade.

    A migration is one transaction and rolls back if it fails, so this is not
    for that. It is for afterwards: migrate() refuses a catalog NEWER than the
    app, so once upgraded the catalog no longer opens in the version that was
    fine an hour ago. The copy is the way back. One per old version, never
    overwritten, the two most recent kept (_prune_schema_backups); in-memory
    and brand-new catalogs have nothing to keep.

    It is written under another name and renamed once it is complete. A copy
    stopped half way (a full disk, the app quit, the process killed) was taken
    for the whole one by the next command, which then upgraded. Without a
    complete copy this raises and nothing is upgraded.

    The caller holds the catalog's write lock: one process at a time copies
    and upgrades, so what is under the other name is always a stopped try's.
    """
    row = connection.execute("PRAGMA database_list").fetchone()
    db_file = row[2] if row is not None else ""
    if not db_file:
        return None
    try:
        version = connection.execute("SELECT schema_version FROM catalog_info WHERE catalog_id = 1").fetchone()
    except sqlite3.OperationalError:
        return None  # no catalog_info yet: a new catalog
    if version is None or int(version[0]) >= SCHEMA_VERSION:
        return None
    source = Path(db_file)
    target = source.with_name(f"{source.name}.schema{int(version[0])}.bak")
    if not target.exists():
        _copy_database(source, target)
    return target


BACKUP_WAIT = 30.0  # seconds


def _give_up_after(seconds: float) -> Callable[[int, int, int], None]:
    """A copy waits for as long as another has the database locked: not for ever."""
    until = time.monotonic() + seconds

    def progress(status: int, _left: int, _total: int) -> None:
        if status in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) and time.monotonic() > until:
            raise TimeoutError("the catalog is locked")

    return progress


def _copy_database(source: Path, target: Path) -> None:
    partial = target.with_name(f"{target.name}.partial")
    _remove_database(partial)
    try:
        # The backup API copies a consistent snapshot, WAL included; a file copy
        # would not. It can't copy from a connection that holds the write lock,
        # so a second one reads. Both are closed before the rename: Windows
        # does not rename a file that is open.
        with closing(sqlite3.connect(source, timeout=5.0)) as reader, closing(sqlite3.connect(partial)) as destination:
            reader.backup(destination, progress=_give_up_after(BACKUP_WAIT))
        os.replace(partial, target)
    finally:
        _remove_database(partial)


def hold(connection: sqlite3.Connection) -> None:
    """Nobody else writes from here to this connection's next commit: what is
    read now still holds when it is written."""
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")


def _repair_backup(connection: sqlite3.Connection) -> Path:
    source = Path(connection.execute("PRAGMA database_list").fetchone()[2])
    return source.with_name(f"{source.name}.before-raw-source-repair.bak")


def backup_before_repair(connection: sqlite3.Connection) -> None:
    """Copy the catalog as it was before the changes `connection` is about to
    commit (source_twins) next to the database. The latest copy is kept until
    the next schema upgrade has made its own, and has held (init_db)."""
    _copy_database(Path(connection.execute("PRAGMA database_list").fetchone()[2]), _repair_backup(connection))


def _remove_database(path: Path) -> None:
    """Delete a database file and what SQLite left beside it, where it can."""
    for suffix in ("-journal", "-wal", "-shm", ""):
        with suppress(OSError):
            path.with_name(f"{path.name}{suffix}").unlink(missing_ok=True)


# Schema backups kept beside a catalog: the two most recent. The newest is the
# way back to the version the catalog was last upgraded from; an older one
# lacks everything done since and only takes room. Kept forever, they were
# seven full copies, 365 MB, beside one library (review 2026-11-27).
SCHEMA_BACKUPS_KEPT = 2


def _prune_schema_backups(connection: sqlite3.Connection) -> list[Path]:
    """Delete this catalog's schema backups past the SCHEMA_BACKUPS_KEPT most
    recent (by the version in the name), and the -wal / -shm a backup opened
    with sqlite3 leaves. Any other copy next to it is not ours to delete.
    Returns the backups deleted."""
    row = connection.execute("PRAGMA database_list").fetchone()
    db_file = row[2] if row is not None else ""
    if not db_file:
        return []
    source = Path(db_file)
    name = re.compile(re.escape(source.name) + r"\.schema(\d+)\.bak")
    backups: list[tuple[int, Path]] = []
    for path in source.parent.glob(f"{glob.escape(source.name)}.schema*.bak"):
        match = name.fullmatch(path.name)
        if match:
            backups.append((int(match.group(1)), path))
    backups.sort(reverse=True)
    deleted: list[Path] = []
    for _version, path in backups[SCHEMA_BACKUPS_KEPT:]:
        try:
            for file in (path, path.with_name(f"{path.name}-wal"), path.with_name(f"{path.name}-shm")):
                file.unlink(missing_ok=True)
        except OSError:
            continue  # in use or read-only: try again next time
        deleted.append(path)
    return deleted


def init_db(connection: sqlite3.Connection) -> None:
    if connection.in_transaction:
        raise SchemaMigrationError("init_db requires a connection with no active transaction")
    if _is_current(connection):
        _prune_schema_backups(connection)
        return

    connection.execute("BEGIN IMMEDIATE")
    try:
        upgrade = _backup_before_migration(connection)
        tables = {
            row["name"]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        is_new = "catalog_info" not in tables
        if is_new and tables:
            raise SchemaMigrationError("catalog has tables but no catalog_info version record")

        if is_new:
            _apply_latest_schema(connection)
            connection.execute(
                "INSERT INTO catalog_info (catalog_id, catalog_path, schema_version) VALUES (1, '', ?)",
                (SCHEMA_VERSION,),
            )
        else:
            row = connection.execute(
                "SELECT schema_version FROM catalog_info WHERE catalog_id = 1"
            ).fetchone()
            if row is None:
                raise SchemaMigrationError("catalog_info is missing its catalog row")
            # Before any migration or data fix writes a row (see _init_stamp).
            _reindex_computed_indexes(connection)
            migrate(connection, int(row["schema_version"]), SCHEMA_VERSION)
            _apply_latest_schema(connection)
        refresh_place_fields(connection)
        # No colours yet means nothing from an older extraction to redo: say
        # so, or the first colours written by a preview pass would look stale
        # and the catch-up job would redo them all.
        if is_new or connection.execute("SELECT 1 FROM asset_colors LIMIT 1").fetchone() is None:
            mark_colors_current(connection)
        connection.execute(f"PRAGMA user_version = {INIT_STAMP}")

        connection.commit()
    except Exception:
        connection.rollback()
        raise
    # Only once the upgrade has held: a failed one keeps every way back.
    _prune_schema_backups(connection)
    if upgrade is not None:
        with suppress(OSError):
            _repair_backup(connection).unlink(missing_ok=True)


def _reindex_computed_indexes(connection: sqlite3.Connection) -> list[str]:
    """Rebuild every index over a VIRTUAL generated column or an expression:
    what it holds was computed by whichever SQLite wrote each row (_init_stamp).
    REINDEX builds from the table and never reads the old entries, so it
    mends an index another SQLite filled. Returns the indexes rebuilt."""

    def quoted(name: str) -> str:
        return '"' + name.replace('"', '""') + '"'

    rebuilt: list[str] = []
    tables = connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()
    for (table,) in tables:
        # table_xinfo's last field is 2 for a VIRTUAL generated column, computed
        # on read. (A STORED one, 3, keeps its value in the row: its index can't
        # disagree with it.)
        generated = {row[1] for row in connection.execute(f"PRAGMA table_xinfo({quoted(table)})") if row[6] == 2}
        for index in connection.execute(f"PRAGMA index_list({quoted(table)})").fetchall():
            name = index[1]
            # index_xinfo: (seqno, cid, name, desc, coll, key); cid -2 is an expression.
            keys = [row for row in connection.execute(f"PRAGMA index_xinfo({quoted(name)})") if row[5]]
            if any(row[1] == -2 or row[2] in generated for row in keys):
                connection.execute(f"REINDEX {quoted(name)}")
                rebuilt.append(name)
    return rebuilt


def _apply_latest_schema(connection: sqlite3.Connection) -> None:
    for statement in SCHEMA_STATEMENTS:
        connection.execute(statement)
    for table_name, column_name, column_spec in _LATEST_COLUMNS:
        _ensure_column(connection, table_name, column_name, column_spec)
    _backfill_asset_files(connection)
    _drop_hand_tag_stand_ins(connection)
    _drop_nul_padding(connection)
    # Tags as entities (db/tags.py): the built-in groups, and a row for every
    # tag a photo carries, however it got there.
    from .tags import ensure_builtin_groups, ensure_tag_rows

    ensure_builtin_groups(connection)
    ensure_tag_rows(connection)
    for name, sql_type, json_path in _FACET_COLUMNS:
        _ensure_column(
            connection,
            "assets",
            name,
            f"{sql_type} GENERATED ALWAYS AS (json_extract(metadata_json, '{json_path}')) VIRTUAL",
        )
    for index_sql in _FACET_INDEXES:
        connection.execute(index_sql)
    search_index.install(connection)


def _drop_hand_tag_stand_ins(connection: sqlite3.Connection) -> None:
    """Tags live in asset_tags alone now (annotation.py): the Inspector, search
    and the filter all read it. Two things from before are put right once:

    - a tag added by hand made a stand-in annotation row (provider 'user',
      model 'manual', nothing else in it) when the photo had none, which made
      it count as AI-annotated — "annotate missing" skipped it, the "AI
      annotated" filter counted it. The stand-ins go;
    - any tag an annotation's own list (tags_json) has that asset_tags lacks
      is copied there, so no tag the Inspector used to show goes missing."""
    rows = connection.execute(
        "SELECT asset_id, provider, model, caption, detected_text, location_json, tags_json FROM asset_ai_annotations"
    ).fetchall()
    for row in rows:
        asset_id, provider, model, caption, detected_text, location_json, tags_json = row
        stand_in = provider == "user" and model == "manual" and not caption and detected_text is None and location_json is None
        try:
            tags = json.loads(tags_json or "[]")
        except ValueError:
            tags = []
        for tag in tags if isinstance(tags, list) else []:
            if isinstance(tag, str) and tag.strip():
                connection.execute(
                    "INSERT OR IGNORE INTO asset_tags (asset_id, tag, source, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)",
                    (asset_id, tag.strip(), "user" if stand_in else "ai"),
                )
        if stand_in:
            connection.execute("DELETE FROM asset_ai_annotations WHERE asset_id = ?", (asset_id,))


def _drop_nul_padding(connection: sqlite3.Connection) -> None:
    """A photo read while ExifTool couldn't run (metadata._from_pillow) kept
    the NULs that pad an EXIF string, until metadata._text cut them: its
    Nikon lens name was another lens on the statistics page and in the lens
    filter, beside the same name from every other photo (#417). Each text
    value is cut at its first NUL, as a read now does. json.dumps writes a
    NUL as the six characters \\u0000, so instr() finds the rows to look at."""
    rows = connection.execute(
        "SELECT asset_id, metadata_json FROM assets WHERE instr(metadata_json, ?) > 0", ("\\u0000",)
    ).fetchall()
    for asset_id, metadata_json in rows:
        try:
            metadata = json.loads(metadata_json)
        except ValueError:
            continue
        if not isinstance(metadata, dict):
            continue
        changed = False
        for key, value in metadata.items():
            if isinstance(value, str) and "\x00" in value:
                metadata[key] = value.split("\x00", 1)[0].strip() or None
                changed = True
        if changed:
            connection.execute("UPDATE assets SET metadata_json = ? WHERE asset_id = ?", (_json(metadata), asset_id))


def _backfill_asset_files(connection: sqlite3.Connection) -> None:
    """Catalogs written before asset_files existed get the table created
    empty by SCHEMA_STATEMENTS and never a row per asset — summary() then
    counts 0 and the sidebar says "No indexed assets yet" over a populated
    gallery (e2e 38-legacy-catalog, 2026-09-17). One primary file per asset,
    keyed exactly as upsert_*_asset does; a no-op once the rows exist."""
    missing = connection.execute(
        "SELECT asset_id, canonical_path FROM assets "
        "WHERE asset_id NOT IN (SELECT asset_id FROM asset_files)"
    ).fetchall()
    for asset_id, canonical_path in missing:
        connection.execute(
            "INSERT OR IGNORE INTO asset_files (file_id, asset_id, path, role) VALUES (?, ?, ?, 'primary')",
            (_file_id(asset_id, canonical_path), asset_id, canonical_path),
        )


def _ensure_column(connection: sqlite3.Connection, table_name: str, column_name: str, column_spec: str) -> None:
    ensure_column(connection, table_name, column_name, column_spec)


def set_catalog_path(connection: sqlite3.Connection, catalog_path: Path) -> None:
    connection.execute(
        """
        UPDATE catalog_info
        SET catalog_path = ?, updated_at = CURRENT_TIMESTAMP
        WHERE catalog_id = 1
        """,
        (str(catalog_path.resolve()),),
    )
    connection.commit()


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=True, sort_keys=True)


def _file_id(asset_id: str, path: str) -> str:
    digest = sha1(path.encode("utf-8")).hexdigest()[:16]
    return f"file_{asset_id}_{digest}"


def set_record_of(connection: sqlite3.Connection, path: str, asset_id: str) -> None:
    """The file at `path` is this record's from now on, also as a file RAWs
    are matched from. The row's id is made of the two. A record that was
    relinked kept the id of the file it had first: given that one back, its
    row for the other makes room, with an id that is nobody else's."""
    file_id = _file_id(asset_id, path)
    connection.execute("UPDATE asset_files SET file_id = 'file_' || lower(hex(randomblob(16))) WHERE file_id = ? AND path != ?", (file_id, path))
    connection.execute(
        """
        INSERT INTO asset_files (file_id, asset_id, path, role)
        VALUES (?, ?, ?, 'primary')
        ON CONFLICT(path) DO UPDATE SET
            file_id = excluded.file_id,
            asset_id = excluded.asset_id,
            role = excluded.role
        """,
        (file_id, asset_id, path),
    )
    if connection.execute("SELECT 1 FROM raw_metadata_cache WHERE path = ? AND raw_asset_id != ?", (path, asset_id)).fetchone() is not None:
        connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (asset_id,))
        connection.execute("UPDATE raw_metadata_cache SET raw_asset_id = ? WHERE path = ?", (asset_id, path))


def _preview_cache_key(asset_id: str, kind: str) -> str:
    # One row per (asset, kind): the browse query joins preview_entries once
    # per kind, so a second row shows the photo twice (four times, both kinds).
    return f"preview_{sha1(f'{asset_id}:{kind}'.encode()).hexdigest()[:20]}"
