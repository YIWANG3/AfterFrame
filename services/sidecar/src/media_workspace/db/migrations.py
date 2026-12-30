"""Ordered, transactional catalog schema migrations.

The DDL inside each `_migrate_to_N` is the shape the schema had at version N,
spelled out in full on purpose. It must not be replaced by imports from
schema.py / core.py: those describe the *current* shape, and a migration
that borrowed them would, after the next schema change, build a new-shape
table in a catalog whose version number still says N — the chain of later
migrations then runs against columns they did not expect. The same goes for
`_FACET_COLUMNS` below, which deliberately duplicates `core._FACET_COLUMNS`.
`tests/test_schema_migrations.py` upgrades real catalogs through the whole
chain to keep this honest. Duplication here is a feature; do not "deduplicate"
it.
"""
from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Callable
from pathlib import PurePosixPath, PureWindowsPath

MIN_SUPPORTED_SCHEMA_VERSION = 2


class SchemaMigrationError(RuntimeError):
    """Raised when a catalog cannot be migrated without risking data loss."""


def _table_exists(connection: sqlite3.Connection, table_name: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone() is not None


def ensure_column(
    connection: sqlite3.Connection,
    table_name: str,
    column_name: str,
    column_spec: str,
) -> None:
    columns = {
        row["name"]
        for row in connection.execute(f"PRAGMA table_xinfo({table_name})").fetchall()
    }
    if column_name not in columns:
        connection.execute(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_spec}")


def _migrate_to_3(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS app_settings (
            setting_key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )


def _migrate_to_4(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS resource_sets (
            set_id TEXT PRIMARY KEY,
            primary_asset_id TEXT NOT NULL,
            raw_asset_id TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(primary_asset_id) REFERENCES assets(asset_id),
            FOREIGN KEY(raw_asset_id) REFERENCES assets(asset_id)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS resource_set_items (
            set_id TEXT NOT NULL,
            asset_id TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('primary', 'raw', 'version')),
            version_kind TEXT,
            parent_asset_id TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (set_id, asset_id),
            FOREIGN KEY(set_id) REFERENCES resource_sets(set_id) ON DELETE CASCADE,
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id),
            FOREIGN KEY(parent_asset_id) REFERENCES assets(asset_id)
        )
        """
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_resource_sets_primary ON resource_sets(primary_asset_id)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_resource_set_items_asset ON resource_set_items(asset_id)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_resource_set_items_parent ON resource_set_items(parent_asset_id)")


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


def _migrate_to_5(connection: sqlite3.Connection) -> None:
    for name, sql_type, json_path in _FACET_COLUMNS:
        ensure_column(
            connection,
            "assets",
            name,
            f"{sql_type} GENERATED ALWAYS AS (json_extract(metadata_json, '{json_path}')) VIRTUAL",
        )
    for name, column in (
        ("idx_assets_meta_camera", "meta_camera_model"),
        ("idx_assets_meta_lens", "meta_lens_model"),
        ("idx_assets_meta_iso", "meta_iso"),
        ("idx_assets_meta_aperture", "meta_aperture"),
        ("idx_assets_meta_focal", "meta_focal"),
        ("idx_assets_meta_capture_time", "meta_capture_time"),
    ):
        connection.execute(f"CREATE INDEX IF NOT EXISTS {name} ON assets({column})")


def _migrate_to_6(connection: sqlite3.Connection) -> None:
    has_export_registry = _table_exists(connection, "export_lookup_registry")
    has_image_registry = _table_exists(connection, "image_lookup_registry")
    if not has_export_registry and not has_image_registry:
        raise SchemaMigrationError("schema v5 catalog is missing export_lookup_registry")

    if has_export_registry and not has_image_registry:
        connection.execute("ALTER TABLE export_lookup_registry RENAME TO image_lookup_registry")
        connection.execute("ALTER TABLE image_lookup_registry RENAME COLUMN export_path TO image_path")
        connection.execute("ALTER TABLE image_lookup_registry RENAME COLUMN export_asset_id TO image_asset_id")
    elif has_export_registry:
        conflict = connection.execute(
            """
            SELECT 1
            FROM export_lookup_registry AS legacy
            JOIN image_lookup_registry AS current
              ON current.image_path = legacy.export_path
            WHERE current.image_asset_id IS NOT legacy.export_asset_id
               OR current.raw_asset_id IS NOT legacy.raw_asset_id
               OR current.match_status IS NOT legacy.match_status
               OR current.score IS NOT legacy.score
               OR current.resolver_version IS NOT legacy.resolver_version
               OR current.feature_vector_json IS NOT legacy.feature_vector_json
               OR current.candidate_json IS NOT legacy.candidate_json
            LIMIT 1
            """
        ).fetchone()
        if conflict is not None:
            raise SchemaMigrationError(
                "legacy and current lookup registries contain conflicting rows"
            )
        connection.execute(
            """
            INSERT OR IGNORE INTO image_lookup_registry (
                image_path, image_asset_id, raw_asset_id, match_status, score,
                resolver_version, feature_vector_json, candidate_json,
                confirmed_at, created_at, updated_at
            )
            SELECT
                export_path, export_asset_id, raw_asset_id, match_status, score,
                resolver_version, feature_vector_json, candidate_json,
                confirmed_at, created_at, updated_at
            FROM export_lookup_registry
            """
        )
        connection.execute("DROP TABLE export_lookup_registry")

    connection.execute("UPDATE assets SET asset_type = 'image' WHERE asset_type = 'export'")
    connection.execute("UPDATE catalog_roots SET root_type = 'image' WHERE root_type = 'export'")
    connection.execute("DROP INDEX IF EXISTS idx_registry_export_asset")
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_registry_image_asset ON image_lookup_registry(image_asset_id)"
    )


def _migrate_to_7(connection: sqlite3.Connection) -> None:
    for statement in (
        """
        CREATE TABLE IF NOT EXISTS face_models (
            model_id TEXT NOT NULL,
            model_version TEXT NOT NULL,
            kind TEXT NOT NULL,
            manifest_hash TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ready',
            installed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (model_id, model_version)
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS people_asset_index (
            asset_id TEXT NOT NULL,
            model_id TEXT NOT NULL,
            model_version TEXT NOT NULL,
            input_hash TEXT,
            status TEXT NOT NULL,
            face_count INTEGER NOT NULL DEFAULT 0,
            error_text TEXT,
            file_size INTEGER,
            file_mtime REAL,
            indexed_at TEXT,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (asset_id, model_id, model_version),
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,
            FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS asset_faces (
            face_id TEXT PRIMARY KEY,
            asset_id TEXT NOT NULL,
            model_id TEXT NOT NULL,
            model_version TEXT NOT NULL,
            bbox_json TEXT NOT NULL,
            landmarks_json TEXT NOT NULL,
            quality TEXT NOT NULL,
            detection_confidence REAL NOT NULL,
            embedding_blob BLOB NOT NULL,
            thumbnail_key TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,
            FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS person_groups (
            group_id TEXT PRIMARY KEY,
            model_id TEXT NOT NULL,
            model_version TEXT NOT NULL,
            name TEXT,
            state TEXT NOT NULL DEFAULT 'candidate' CHECK (state IN ('candidate', 'confirmed', 'ignored')),
            cover_face_id TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE,
            FOREIGN KEY(cover_face_id) REFERENCES asset_faces(face_id) ON DELETE SET NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS person_group_faces (
            group_id TEXT NOT NULL,
            face_id TEXT NOT NULL UNIQUE,
            membership_state TEXT NOT NULL DEFAULT 'automatic' CHECK (membership_state IN ('automatic', 'confirmed', 'rejected')),
            source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'user_confirmed', 'user_split', 'user_merged')),
            reviewed_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (group_id, face_id),
            FOREIGN KEY(group_id) REFERENCES person_groups(group_id) ON DELETE CASCADE,
            FOREIGN KEY(face_id) REFERENCES asset_faces(face_id) ON DELETE CASCADE
        )
        """,
    ):
        connection.execute(statement)

    for column_name, column_spec in (
        ("priority", "INTEGER NOT NULL DEFAULT 50"),
        ("pause_requested", "INTEGER NOT NULL DEFAULT 0"),
        ("resume_cursor_json", "TEXT NOT NULL DEFAULT '{}'"),
        ("attempt_count", "INTEGER NOT NULL DEFAULT 0"),
    ):
        ensure_column(connection, "jobs", column_name, column_spec)

    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_people_asset_index_model_status "
        "ON people_asset_index(model_id, model_version, status)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_asset_faces_asset_model "
        "ON asset_faces(asset_id, model_id, model_version)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_person_groups_model_state "
        "ON person_groups(model_id, model_version, state)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_person_group_faces_face ON person_group_faces(face_id)"
    )


def _migrate_to_8(connection: sqlite3.Connection) -> None:
    """Normalized asset locations + R*Tree for the map, backfilled from the
    EXIF GPS already stored in assets.metadata_json. Idempotent: re-running
    skips rows that already exist in either table."""
    for statement in (
        """
        CREATE TABLE IF NOT EXISTS asset_locations (
            location_id INTEGER PRIMARY KEY AUTOINCREMENT,
            asset_id TEXT NOT NULL UNIQUE,
            latitude REAL NOT NULL CHECK(latitude BETWEEN -90 AND 90),
            longitude REAL NOT NULL CHECK(longitude BETWEEN -180 AND 180),
            min_latitude REAL NOT NULL,
            max_latitude REAL NOT NULL,
            min_longitude REAL NOT NULL,
            max_longitude REAL NOT NULL,
            source TEXT NOT NULL CHECK(source IN ('manual', 'exif', 'ai')),
            accuracy_m REAL,
            precision_level TEXT CHECK(precision_level IN ('exact', 'locality', 'admin1', 'country')),
            confidence REAL,
            place_id TEXT,
            country_code TEXT,
            admin1 TEXT,
            locality TEXT,
            landmark TEXT,
            resolver_version TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_asset_locations_place ON asset_locations(place_id)",
        "CREATE INDEX IF NOT EXISTS idx_asset_locations_source ON asset_locations(source)",
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS asset_location_rtree USING rtree(
            location_id,
            min_longitude,
            max_longitude,
            min_latitude,
            max_latitude
        )
        """,
    ):
        connection.execute(statement)

    # Backfill: every asset whose metadata carries a plausible EXIF GPS fix.
    # (0, 0) is the classic junk value cameras write for "no fix" — skip it.
    connection.execute(
        """
        INSERT INTO asset_locations (
            asset_id, latitude, longitude,
            min_latitude, max_latitude, min_longitude, max_longitude,
            source, precision_level
        )
        SELECT asset_id, lat, lon, lat, lat, lon, lon, 'exif', 'exact'
        FROM (
            SELECT asset_id,
                   CAST(json_extract(metadata_json, '$.gps_latitude') AS REAL) AS lat,
                   CAST(json_extract(metadata_json, '$.gps_longitude') AS REAL) AS lon
            FROM assets
            WHERE json_type(metadata_json, '$.gps_latitude') IN ('integer', 'real')
              AND json_type(metadata_json, '$.gps_longitude') IN ('integer', 'real')
        )
        WHERE lat BETWEEN -90 AND 90
          AND lon BETWEEN -180 AND 180
          AND NOT (lat = 0 AND lon = 0)
        ON CONFLICT(asset_id) DO NOTHING
        """
    )
    connection.execute(
        """
        INSERT INTO asset_location_rtree (
            location_id, min_longitude, max_longitude, min_latitude, max_latitude
        )
        SELECT location_id, min_longitude, max_longitude, min_latitude, max_latitude
        FROM asset_locations
        WHERE location_id NOT IN (SELECT location_id FROM asset_location_rtree)
        """
    )


def _migrate_to_9(connection: sqlite3.Connection) -> None:
    """Canonical country + city on every location, for the Country and City
    filters. The columns only: init_db fills them right after, from the
    current place data (refresh_place_fields), as it does whenever that
    data changes. Idempotent."""
    existing = {row[1] for row in connection.execute("PRAGMA table_info(asset_locations)").fetchall()}
    for column in ("city_key", "city_en", "city_zh"):
        if column not in existing:
            connection.execute(f"ALTER TABLE asset_locations ADD COLUMN {column} TEXT")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_asset_locations_country ON asset_locations(country_code)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_asset_locations_city ON asset_locations(city_key)")


def _migrate_to_10(connection: sqlite3.Connection) -> None:
    """Dominant colours per photo, for the colour filter. The table only:
    the colours job fills it from the previews already on disk."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS asset_colors (
            asset_id TEXT NOT NULL,
            rank INTEGER NOT NULL,
            hex TEXT NOT NULL,
            share REAL NOT NULL,
            l REAL NOT NULL,
            a REAL NOT NULL,
            b REAL NOT NULL,
            PRIMARY KEY (asset_id, rank),
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
        )
        """
    )


def _migrate_to_11(connection: sqlite3.Connection) -> None:
    """Photo and RAW capture times were EXIF's clock time labelled UTC
    (+00:00), and viewers shifted them by their own offset. Drop the label:
    they are the camera's clock time. Videos' creation dates are real
    instants and stay as they are."""
    connection.execute(
        """
        UPDATE assets
        SET metadata_json = json_set(
                metadata_json, '$.capture_time',
                substr(json_extract(metadata_json, '$.capture_time'), 1,
                       length(json_extract(metadata_json, '$.capture_time')) - 6))
        WHERE asset_type != 'video'
          AND json_valid(metadata_json)
          AND json_extract(metadata_json, '$.capture_time') LIKE '%+00:00'
        """
    )
    # meta_capture_time is generated from metadata_json and follows it.
    if _table_exists(connection, "raw_metadata_cache"):
        connection.execute(
            """
            UPDATE raw_metadata_cache SET capture_time = substr(capture_time, 1, length(capture_time) - 6)
            WHERE capture_time LIKE '%+00:00'
            """
        )


def _migrate_to_12(connection: sqlite3.Connection) -> None:
    """What each photo looks like (hash, feature print, duplicate group).
    The table only: the visual job fills it from the previews on disk."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS asset_visual (
            asset_id TEXT PRIMARY KEY,
            phash INTEGER,
            hash_version TEXT,
            embedding BLOB,
            embedding_model TEXT,
            dup_group TEXT,
            analyzed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
        )
        """
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_asset_visual_group ON asset_visual(dup_group)")


def _migrate_to_13(connection: sqlite3.Connection) -> None:
    """Nested folders. The collections table has carried parent_collection_id
    since it was created, unused; this makes sure of the column on every
    catalog, indexes it (children are looked up by parent) and clears a
    parent that no longer exists, so every folder has a place in the tree.
    A catalog from before collections existed has no table yet: init_db
    creates it, in its current shape, right after the chain."""
    if not _table_exists(connection, "collections"):
        return
    ensure_column(
        connection, "collections", "parent_collection_id",
        "TEXT REFERENCES collections(collection_id) ON DELETE SET NULL",
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_collections_parent ON collections(parent_collection_id)")
    connection.execute(
        """
        UPDATE collections SET parent_collection_id = NULL
        WHERE parent_collection_id IS NOT NULL
          AND (parent_collection_id = collection_id
               OR parent_collection_id NOT IN (SELECT collection_id FROM collections WHERE kind = 'manual'))
        """
    )


def _migrate_to_14(connection: sqlite3.Connection) -> None:
    """Tags become entities with groups and aliases (db/tags.py). The
    built-in groups are created; every tag a photo carries gets its row; the
    vocabulary gives the tags it knows their group and their other-language
    spelling as an alias; a concept the library has under both spellings is
    merged into the more-used one (the other spelling stays an alias, so
    search still finds it and the app shows it in its own language)."""
    from . import tags as tag_entities

    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS tag_groups (
            group_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('builtin', 'custom')),
            sort_order INTEGER NOT NULL DEFAULT 0,
            ai_fill INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS tag_groups_deleted (
            group_id TEXT PRIMARY KEY
        );
        CREATE TABLE IF NOT EXISTS tags (
            tag TEXT PRIMARY KEY,
            group_id TEXT REFERENCES tag_groups(group_id) ON DELETE SET NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_tags_group ON tags(group_id);
        CREATE TABLE IF NOT EXISTS tag_aliases (
            alias TEXT PRIMARY KEY,
            tag TEXT NOT NULL REFERENCES tags(tag) ON UPDATE CASCADE ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_tag_aliases_tag ON tag_aliases(tag);
        """
    )
    tag_entities.ensure_builtin_groups(connection)
    if _table_exists(connection, "asset_tags"):
        tag_entities.ensure_tag_rows(connection)
        tag_entities.merge_vocabulary_pairs(connection)
        tag_entities.regroup_by_vocabulary(connection, only_ungrouped=True, commit=False)


def _migrate_to_15(connection: sqlite3.Connection) -> None:
    """Same-shot RAW+JPG pairs (db/raw_pairs.py). The photos already in the
    library are paired now. A library that has pairs keeps showing them as
    two photos, as it did: merging is offered, not done (a new library
    merges from its first import)."""
    from . import raw_pairs

    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS raw_pairs (
            image_asset_id TEXT PRIMARY KEY REFERENCES assets(asset_id) ON DELETE CASCADE,
            raw_asset_id TEXT NOT NULL UNIQUE REFERENCES assets(asset_id) ON DELETE CASCADE,
            state TEXT NOT NULL DEFAULT 'paired' CHECK (state IN ('paired', 'split')),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        """
    )
    if not (_table_exists(connection, "assets") and _table_exists(connection, "image_lookup_registry")
            and _table_exists(connection, "app_settings")):
        return
    # Separate first, so pairing does not merge what it finds.
    connection.execute(
        "INSERT OR REPLACE INTO app_settings (setting_key, value_json) VALUES (?, ?)",
        (raw_pairs.SETTING_KEY, '{"mode": "separate", "noticed": false}'),
    )
    if not raw_pairs.pair_all(connection):
        connection.execute("DELETE FROM app_settings WHERE setting_key = ?", (raw_pairs.SETTING_KEY,))



def _migrate_to_16(connection: sqlite3.Connection) -> None:
    """Pets (docs/pet-recognition-design.md): a face row and a person group
    can now be a cat or a dog, found by a pet model beside the face model.
    Every row already there is a person."""
    for table_name in ("asset_faces", "person_groups"):
        if _table_exists(connection, table_name):
            ensure_column(connection, table_name, "subject", "TEXT NOT NULL DEFAULT 'person'")

def _disown_copied_pair_ratings(connection: sqlite3.Connection) -> None:
    """Pairing gives both halves one rating: the JPG's stars, its file's, or
    the RAW's where the JPG has none. Nobody gave them to the half they were
    copied to, and as the user's they would win over newer stars of the JPG's
    file when a pair is merged again (raw_pairs.reconcile), and keep a linked
    catalog's away from both.

    So where one half's rating is not the user's, neither is the other's when
    it is the same. Nor is another one while pairs are merged: a rating given
    then reached both, so this one is what the file said before.
    Left alone is what pairing can't have copied: no stars where the half's
    own file has some (somebody cleared them), and on a JPG whose file has
    some, any others (its own win over the RAW's)."""
    if not (_table_exists(connection, "raw_pairs") and _table_exists(connection, "app_settings")):
        return
    from . import raw_pairs

    connection.execute(
        """
        UPDATE assets SET rating_origin = NULL
        WHERE rating_origin = 'user' AND asset_id IN (
            SELECT half.asset_id FROM raw_pairs AS pair
            JOIN assets AS half ON half.asset_id IN (pair.image_asset_id, pair.raw_asset_id)
            JOIN assets AS other ON other.asset_id IN (pair.image_asset_id, pair.raw_asset_id) AND other.asset_id != half.asset_id
            WHERE pair.state = 'paired' AND half.rating_origin = 'user' AND other.rating_origin IS NULL
              AND (? OR half.app_rating IS other.app_rating)
              AND (COALESCE(json_extract(CASE WHEN json_valid(half.metadata_json) THEN half.metadata_json END, '$.rating'), 0) = 0
                   OR (half.asset_id = pair.raw_asset_id AND COALESCE(half.app_rating, 0) != 0))
        )
        """,
        (raw_pairs.is_merged(connection),),
    )


def _migrate_to_17(connection: sqlite3.Connection) -> None:
    """Keep existing local overrides, including explicit clears.

    A flag is always the user's: no file carries one."""
    if _table_exists(connection, "assets"):
        ensure_column(connection, "assets", "rating_origin", "TEXT")
        ensure_column(connection, "assets", "flag_origin", "TEXT")
        columns = {row[1] for row in connection.execute("PRAGMA table_info(assets)")}
        if {"app_rating", "metadata_json"} <= columns:
            connection.execute(
                """UPDATE assets SET rating_origin = 'user' WHERE rating_origin IS NULL
                   AND app_rating IS NOT json_extract(CASE WHEN json_valid(metadata_json) THEN metadata_json END, '$.rating')"""
            )
            _disown_copied_pair_ratings(connection)
        if "app_flag" in columns:
            connection.execute("UPDATE assets SET flag_origin = 'user' WHERE flag_origin IS NULL AND app_flag IS NOT NULL")
    if _table_exists(connection, "collection_items"):
        ensure_column(connection, "collection_items", "catalog_source", "TEXT")


def _migrate_to_18(connection: sqlite3.Connection) -> None:
    """The text index of the search box (db/search_index.py): its tables and
    triggers. They are installed with the latest schema, once every column the
    triggers name exists, with every photo noted. The rows are built after the
    catalog has opened."""


def _migrate_to_19(connection: sqlite3.Connection) -> None:
    """One search. The picture model is another, so the old one's vectors go
    and are made again from the photos once it is installed. A smart
    collection's search is words like the box's, no longer one of three ways of
    matching text, so its rules don't say which. Several words that had to
    stand side by side, as before search_mode, are in quotation marks now.
    Which photos that finds can change a little (tests/test_search_index.py):
    it was any run of letters, and is words. The backup has the old rules.

    A photo relinked by hand to a file of another name kept the old one, and
    was found by that: it is called what its file is."""
    connection.execute("DROP TABLE IF EXISTS asset_semantic")
    if _table_exists(connection, "assets"):
        _name_after_files(connection)
    if not _table_exists(connection, "collections"):
        return
    for collection_id, stored in connection.execute(
            "SELECT collection_id, rules_json FROM collections WHERE kind = 'smart' AND json_valid(rules_json) AND rules_json LIKE '%\"search\"%'").fetchall():
        rules = layer = json.loads(stored)
        while layer:
            search = str(layer.get("search") or "")
            if layer.pop("search_mode", None) != "terms" and len(search.split()) > 1:
                layer["search"] = '"' + " ".join(re.sub('["“”]', " ", search).split()) + '"'
            layer["version"] = 1
            layer = layer.get("base")
        connection.execute("UPDATE collections SET rules_json = ? WHERE collection_id = ?", (json.dumps(rules, ensure_ascii=False), collection_id))


def _name_after_files(connection: sqlite3.Connection) -> None:
    from ..metadata import normalize_stem, stem_key

    for asset_id, path, stem, extension in connection.execute("SELECT asset_id, canonical_path, stem, extension FROM assets").fetchall():
        file = (PureWindowsPath if re.match(r"[A-Za-z]:[\\/]|\\\\", path) else PurePosixPath)(path)
        if not file.name or (stem, extension) == (file.stem, file.suffix.lower()):
            continue
        names = (file.stem, normalize_stem(file.stem), stem_key(file.stem))
        connection.execute(
            "UPDATE assets SET stem = ?, normalized_stem = ?, stem_key = ?, extension = ? WHERE asset_id = ?",
            (*names, file.suffix.lower(), asset_id),
        )
        connection.execute(
            "UPDATE raw_metadata_cache SET stem = ?, normalized_stem = ?, stem_key = ? WHERE raw_asset_id = ? AND path = ?",
            (*names, asset_id, path),
        )


MIGRATIONS: dict[int, Callable[[sqlite3.Connection], None]] = {
    3: _migrate_to_3,
    4: _migrate_to_4,
    5: _migrate_to_5,
    6: _migrate_to_6,
    7: _migrate_to_7,
    8: _migrate_to_8,
    9: _migrate_to_9,
    10: _migrate_to_10,
    11: _migrate_to_11,
    12: _migrate_to_12,
    13: _migrate_to_13,
    14: _migrate_to_14,
    15: _migrate_to_15,
    16: _migrate_to_16,
    17: _migrate_to_17,
    18: _migrate_to_18,
    19: _migrate_to_19,
}


def migrate(connection: sqlite3.Connection, current_version: int, target_version: int) -> None:
    if current_version < MIN_SUPPORTED_SCHEMA_VERSION:
        raise SchemaMigrationError(
            f"catalog schema v{current_version} is older than the supported v{MIN_SUPPORTED_SCHEMA_VERSION}"
        )
    if current_version > target_version:
        raise SchemaMigrationError(
            f"catalog schema v{current_version} is newer than this app's v{target_version}"
        )

    for version in range(current_version + 1, target_version + 1):
        migration = MIGRATIONS.get(version)
        if migration is None:
            raise SchemaMigrationError(f"missing migration for schema v{version}")
        migration(connection)
        connection.execute(
            "UPDATE catalog_info SET schema_version = ?, updated_at = CURRENT_TIMESTAMP WHERE catalog_id = 1",
            (version,),
        )
