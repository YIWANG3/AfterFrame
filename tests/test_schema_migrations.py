from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from media_workspace.db import SCHEMA_VERSION, init_db
from media_workspace.db.migrations import MIGRATIONS, MIN_SUPPORTED_SCHEMA_VERSION, SchemaMigrationError
from media_workspace.discover import set_reverse_geocoder_for_tests


def create_v5_catalog() -> sqlite3.Connection:
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.executescript(
        """
        CREATE TABLE catalog_info (
            catalog_id INTEGER PRIMARY KEY CHECK (catalog_id = 1),
            catalog_path TEXT NOT NULL,
            schema_version INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO catalog_info (catalog_id, catalog_path, schema_version)
        VALUES (1, '/legacy/demo.afcatalog', 5);

        CREATE TABLE catalog_roots (
            root_id TEXT PRIMARY KEY,
            root_type TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO catalog_roots (root_id, root_type, path)
        VALUES ('root_legacy', 'export', '/legacy/images');

        CREATE TABLE assets (
            asset_id TEXT PRIMARY KEY,
            asset_type TEXT NOT NULL,
            canonical_path TEXT NOT NULL,
            stem TEXT NOT NULL,
            normalized_stem TEXT NOT NULL,
            stem_key TEXT NOT NULL,
            extension TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            modified_time TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            exists_on_disk INTEGER NOT NULL DEFAULT 1,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            app_rating INTEGER,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO assets (
            asset_id, asset_type, canonical_path, stem, normalized_stem,
            stem_key, extension, fingerprint, file_size, modified_time,
            metadata_json, app_rating
        ) VALUES (
            'export_legacy', 'export', '/legacy/images/sample.jpg', 'sample',
            'sample', 'sample', '.jpg', 'fingerprint', 123, '2026-01-01',
            '{"camera_model":"Legacy Cam"}', 4
        );

        CREATE TABLE export_lookup_registry (
            export_path TEXT PRIMARY KEY,
            export_asset_id TEXT NOT NULL,
            raw_asset_id TEXT,
            match_status TEXT NOT NULL,
            score REAL NOT NULL DEFAULT 0,
            resolver_version TEXT NOT NULL,
            feature_vector_json TEXT NOT NULL DEFAULT '{}',
            candidate_json TEXT NOT NULL DEFAULT '[]',
            confirmed_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(export_asset_id) REFERENCES assets(asset_id),
            FOREIGN KEY(raw_asset_id) REFERENCES assets(asset_id)
        );
        INSERT INTO export_lookup_registry (
            export_path, export_asset_id, match_status, score,
            resolver_version, feature_vector_json, candidate_json
        ) VALUES (
            '/legacy/images/sample.jpg', 'export_legacy', 'unmatched', 0.25,
            'legacy_resolver', '{"source":"fixture"}', '["raw_candidate"]'
        );

        CREATE TABLE jobs (
            job_id TEXT PRIMARY KEY,
            job_type TEXT NOT NULL,
            status TEXT NOT NULL,
            payload_json TEXT NOT NULL DEFAULT '{}',
            progress REAL NOT NULL DEFAULT 0,
            error_text TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        """
    )
    connection.commit()
    return connection


TEST_GAZETTEER = {
    "countries": [
        {"q": "Q17", "en": "Japan", "zh": "日本", "iso": "JP", "lat": 36.0, "lon": 138.0},
        {"q": "Q30", "en": "United States", "zh": "美國", "iso": "US", "lat": 39.8, "lon": -98.6},
    ],
    "admin1": [],
    "localities": [
        {"q": "Q1490", "en": "Tokyo", "zh": "東京都", "lat": 35.6895, "lon": 139.6917, "country": "Q17", "links": 300},
        {"q": "Q60", "en": "New York City", "zh": "紐約", "lat": 40.7128, "lon": -74.006, "country": "Q30", "links": 300},
    ],
}


def create_v8_catalog(path: Path) -> sqlite3.Connection:
    """A schema 8 catalog file: locations carry coordinates, no canonical city."""
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    init_db(connection)
    connection.execute("DROP INDEX idx_asset_locations_city")
    for column in ("city_key", "city_en", "city_zh"):
        connection.execute(f"ALTER TABLE asset_locations DROP COLUMN {column}")
    for asset_id in ("gps", "ai-city", "ai-country", "ocean"):
        connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, "
            "extension, fingerprint, file_size, modified_time) "
            "VALUES (?, 'export', ?, ?, ?, ?, '.jpg', ?, 1, '2026-01-01T00:00:00')",
            (asset_id, f"/photos/{asset_id}.jpg", asset_id, asset_id, asset_id, asset_id),
        )
    rows = [
        ("gps", 35.68, 139.76, "exif", "exact", None),
        ("ai-city", 40.71, -74.0, "ai", "locality", "US"),
        ("ai-country", 36.0, 138.0, "ai", "country", "JP"),
        ("ocean", -48.0, -123.0, "exif", "exact", None),
    ]
    for asset_id, lat, lon, source, precision, country in rows:
        connection.execute(
            "INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, "
            "min_longitude, max_longitude, source, precision_level, country_code) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (asset_id, lat, lon, lat, lat, lon, lon, source, precision, country),
        )
    connection.execute("UPDATE catalog_info SET schema_version = 8, place_data_version = NULL")
    connection.commit()
    return connection


class CountryCityMigrationTest(unittest.TestCase):
    def setUp(self) -> None:
        set_reverse_geocoder_for_tests(TEST_GAZETTEER)
        self.addCleanup(set_reverse_geocoder_for_tests, None)
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "catalog.sqlite3"

    def test_v8_locations_get_their_country_and_city_from_their_coordinates(self) -> None:
        connection = create_v8_catalog(self.path)
        self.addCleanup(connection.close)

        init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)
        places = {
            row["asset_id"]: (row["country_code"], row["city_en"], row["city_zh"], row["city_key"])
            for row in connection.execute("SELECT * FROM asset_locations").fetchall()
        }
        # A GPS fix never named a place before; the Chinese name is Simplified.
        self.assertEqual(places["gps"], ("JP", "Tokyo", "东京都", "Q1490"))
        self.assertEqual(places["ai-city"], ("US", "New York City", "纽约", "Q60"))
        # A point at a country's centroid says nothing about a city.
        self.assertEqual(places["ai-country"], ("JP", None, None, None))
        self.assertEqual(places["ocean"], (None, None, None, None))

    def test_the_catalog_is_copied_aside_before_it_is_upgraded(self) -> None:
        connection = create_v8_catalog(self.path)
        self.addCleanup(connection.close)

        init_db(connection)
        init_db(connection)  # an up-to-date catalog is not backed up again

        backups = sorted(p.name for p in self.path.parent.glob("*.bak"))
        self.assertEqual(backups, ["catalog.sqlite3.schema8.bak"])
        backup = sqlite3.connect(self.path.with_name(backups[0]))
        self.addCleanup(backup.close)
        self.assertEqual(backup.execute("SELECT schema_version FROM catalog_info").fetchone()[0], 8)
        self.assertEqual(backup.execute("SELECT COUNT(*) FROM asset_locations").fetchone()[0], 4)

    def _old_backups(self, *versions: int) -> None:
        for version in versions:
            self.path.with_name(f"catalog.sqlite3.schema{version}.bak").write_bytes(b"old")

    def test_an_upgrade_keeps_the_two_most_recent_backups(self) -> None:
        # Review 2026-11-27: one full copy per upgrade, never deleted, was
        # seven copies (365 MB) beside one library.
        connection = create_v8_catalog(self.path)
        self.addCleanup(connection.close)
        self._old_backups(5, 6, 7)
        self.path.with_name("catalog.sqlite3.schema6.bak-wal").write_bytes(b"")
        self.path.with_name("catalog.sqlite3.schema6.bak-shm").write_bytes(b"")
        self.path.with_name("catalog.sqlite3.before-repair.bak").write_bytes(b"mine")
        self.path.with_name("other.sqlite3.schema3.bak").write_bytes(b"not this catalog's")

        init_db(connection)

        self.assertEqual(
            sorted(p.name for p in self.path.parent.iterdir() if ".bak" in p.name),
            [
                "catalog.sqlite3.before-repair.bak",
                "catalog.sqlite3.schema7.bak",
                "catalog.sqlite3.schema8.bak",
                "other.sqlite3.schema3.bak",
            ],
        )
        backup = sqlite3.connect(self.path.with_name("catalog.sqlite3.schema8.bak"))
        self.addCleanup(backup.close)
        self.assertEqual(backup.execute("SELECT schema_version FROM catalog_info").fetchone()[0], 8)

    def test_an_up_to_date_catalog_trims_old_backups_when_opened(self) -> None:
        # A library upgraded before the trim: its next open tidies up.
        connection = sqlite3.connect(self.path)
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        init_db(connection)
        self._old_backups(8, 9, 10, 12)

        init_db(connection)

        self.assertEqual(
            sorted(p.name for p in self.path.parent.glob("*.bak")),
            ["catalog.sqlite3.schema10.bak", "catalog.sqlite3.schema12.bak"],
        )

    def test_a_failed_upgrade_keeps_every_backup(self) -> None:
        connection = create_v8_catalog(self.path)
        self.addCleanup(connection.close)
        self._old_backups(5, 6, 7)

        with patch("media_workspace.db.core.migrate", side_effect=SchemaMigrationError("boom")):
            with self.assertRaises(SchemaMigrationError):
                init_db(connection)

        self.assertEqual(
            sorted(p.name for p in self.path.parent.glob("*.bak")),
            [f"catalog.sqlite3.schema{v}.bak" for v in (5, 6, 7, 8)],
        )

    def test_a_new_catalog_is_not_backed_up(self) -> None:
        connection = sqlite3.connect(self.path)
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row

        init_db(connection)

        self.assertEqual(list(self.path.parent.glob("*.bak")), [])


class ColorsMigrationTest(unittest.TestCase):
    def test_v9_catalog_gets_the_colours_table(self) -> None:
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        init_db(connection)
        connection.execute("DROP TABLE asset_colors")
        connection.execute("UPDATE catalog_info SET schema_version = 9")
        connection.commit()

        init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM asset_colors").fetchone()[0], 0)


    def test_v12_catalog_keeps_its_folders_and_gets_the_parent_index(self) -> None:
        # Nested folders (v13): the parent column is indexed, a parent that
        # points nowhere is cleared, and the folders and memberships of a v12
        # catalog come through untouched.
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=OFF")
        init_db(connection)
        connection.execute("DROP INDEX idx_collections_parent")
        connection.execute("INSERT INTO collections (collection_id, name, kind) VALUES ('col_trips', 'Trips', 'manual')")
        connection.execute("INSERT INTO collections (collection_id, name, kind, parent_collection_id) VALUES ('col_japan', 'Japan', 'manual', 'col_trips')")
        connection.execute("INSERT INTO collections (collection_id, name, kind, parent_collection_id) VALUES ('col_lost', 'Lost', 'manual', 'col_gone')")
        connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time) "
            "VALUES ('image_a', 'image', '/p/a.jpg', 'a', 'a', 'a', '.jpg', 'fp', 1, '2026-01-01')"
        )
        connection.execute("INSERT INTO collection_items (collection_id, asset_id) VALUES ('col_japan', 'image_a')")
        connection.execute("UPDATE catalog_info SET schema_version = 12")
        connection.execute("PRAGMA user_version = 0")
        connection.commit()
        connection.execute("PRAGMA foreign_keys=ON")

        init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)
        self.assertIsNotNone(connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_collections_parent'"
        ).fetchone())
        parents = dict(connection.execute("SELECT collection_id, parent_collection_id FROM collections").fetchall())
        self.assertEqual(parents, {"col_trips": None, "col_japan": "col_trips", "col_lost": None})
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM collection_items").fetchone()[0], 1)


class VersionedUpgradeTest(unittest.TestCase):
    def test_migrations_cover_exactly_the_supported_versions(self) -> None:
        self.assertEqual(set(MIGRATIONS), set(range(MIN_SUPPORTED_SCHEMA_VERSION + 1, SCHEMA_VERSION + 1)))

    def test_old_catalogs_keep_their_data(self) -> None:
        # Earlier versions have individual tests. From v16 on, each bump
        # needs an old catalog and assertions about its data after init_db.
        cases = {
            16: (self._prepare_v15_faces_and_groups, self._check_people),
            17: (self._prepare_v16_ratings, self._check_ratings),
        }
        self.assertEqual(set(cases), set(range(16, SCHEMA_VERSION + 1)),
                         "Register an old-catalog upgrade case for each new schema version")
        for target, (prepare, check) in cases.items():
            with self.subTest(upgrade_to=target):
                connection = sqlite3.connect(":memory:")
                self.addCleanup(connection.close)
                connection.row_factory = sqlite3.Row
                init_db(connection)
                prepare(connection)
                connection.execute("UPDATE catalog_info SET schema_version = ?", (target - 1,))
                connection.execute("PRAGMA user_version = 0")
                connection.commit()

                init_db(connection)

                version = connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0]
                self.assertEqual(version, SCHEMA_VERSION)
                check(connection)

    def _prepare_v16_ratings(self, connection: sqlite3.Connection) -> None:
        connection.execute("ALTER TABLE assets DROP COLUMN rating_origin")
        connection.execute("ALTER TABLE assets DROP COLUMN flag_origin")
        connection.execute("ALTER TABLE collection_items DROP COLUMN catalog_source")
        for table in ("catalog_source_tags", "catalog_source_items", "catalog_sources"):
            connection.execute(f"DROP TABLE {table}")
        connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, "
            "fingerprint, file_size, modified_time, app_rating, app_flag) "
            "VALUES ('image_b', 'image', '/p/b.jpg', 'b', 'b', 'b', '.jpg', 'fp', 1, '2026-01-01', 4, 0)"
        )

    def _check_ratings(self, connection: sqlite3.Connection) -> None:
        row = connection.execute("SELECT app_rating, app_flag, rating_origin, flag_origin FROM assets").fetchone()
        self.assertEqual(tuple(row), (4, 0, "user", "user"))
        self.assertEqual(connection.execute("SELECT count(*) FROM catalog_sources").fetchone()[0], 0)

    def _prepare_v15_faces_and_groups(self, connection: sqlite3.Connection) -> None:
        # Pets (v16) added a subject to face rows and groups. All existing
        # rows are people and their memberships must survive the upgrade.
        connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time) "
            "VALUES ('image_a', 'image', '/p/a.jpg', 'a', 'a', 'a', '.jpg', 'fp', 1, '2026-01-01')"
        )
        connection.execute("INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('arcface', '1', 'arcface', 'h')")
        connection.execute(
            "INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, embedding_blob) "
            "VALUES ('face_1', 'image_a', 'arcface', '1', '[0,0,1,1]', '[]', 'standard', 0.9, x'00')"
        )
        connection.execute("INSERT INTO person_groups (group_id, model_id, model_version, name, state) VALUES ('person_1', 'arcface', '1', 'Ann', 'confirmed')")
        connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES ('person_1', 'face_1')")
        connection.execute("ALTER TABLE asset_faces DROP COLUMN subject")
        connection.execute("ALTER TABLE person_groups DROP COLUMN subject")

    def _check_people(self, connection: sqlite3.Connection) -> None:
        self.assertEqual(connection.execute("SELECT face_id, subject FROM asset_faces").fetchall()[0][:], ("face_1", "person"))
        self.assertEqual(connection.execute("SELECT name, subject FROM person_groups").fetchall()[0][:], ("Ann", "person"))
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM person_group_faces").fetchone()[0], 1)


class CaptureTimeMigrationTest(unittest.TestCase):
    def test_photo_capture_times_lose_their_false_utc_label(self) -> None:
        # EXIF's clock time was stored as +00:00 and shown shifted by the
        # viewer's offset. Photos and RAWs drop the label; a video's creation
        # date is a real instant and keeps it.
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        init_db(connection)
        rows = [("img_1", "image", "2024-07-13T18:05:00+00:00"), ("raw_1", "raw", "2024-07-13T18:06:00+00:00"),
                ("vid_1", "video", "2024-07-13T10:07:00+00:00"), ("img_2", "image", "2024-07-13T18:08:00")]
        for asset_id, asset_type, captured in rows:
            connection.execute(
                "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,"
                " fingerprint, file_size, modified_time, metadata_json) VALUES (?, ?, ?, ?, ?, ?, '.jpg', 'f', 1, 'm', ?)",
                (asset_id, asset_type, f"/p/{asset_id}", asset_id, asset_id, asset_id, json.dumps({"capture_time": captured})),
            )
        connection.execute(
            "INSERT INTO raw_metadata_cache (raw_asset_id, path, stem, normalized_stem, stem_key, capture_time, file_size,"
            " modified_time, fingerprint) VALUES ('raw_1', '/p/raw_1', 'r', 'r', 'r', '2024-07-13T18:06:00+00:00', 1, 'm', 'f')"
        )
        connection.execute("UPDATE catalog_info SET schema_version = 10")
        connection.commit()

        init_db(connection)

        captured = dict(connection.execute("SELECT asset_id, meta_capture_time FROM assets").fetchall())
        self.assertEqual(captured, {
            "img_1": "2024-07-13T18:05:00", "raw_1": "2024-07-13T18:06:00",
            "vid_1": "2024-07-13T10:07:00+00:00", "img_2": "2024-07-13T18:08:00",
        })
        self.assertEqual(connection.execute("SELECT capture_time FROM raw_metadata_cache").fetchone()[0], "2024-07-13T18:06:00")


class TagGroupsMigrationTest(unittest.TestCase):
    def test_v12_tags_get_groups_aliases_and_one_spelling_per_concept(self) -> None:
        # A library with both spellings of a vocabulary concept, one lone
        # spelling of another, and a tag the vocabulary does not know.
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        init_db(connection)
        connection.executescript("DROP TABLE tag_aliases; DROP TABLE tags; DROP TABLE tag_groups_deleted; DROP TABLE tag_groups;")
        for asset_id in ("p1", "p2", "p3"):
            connection.execute(
                "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,"
                " fingerprint, file_size, modified_time) VALUES (?, 'image', ?, ?, ?, ?, '.jpg', 'f', 1, 'm')",
                (asset_id, f"/p/{asset_id}", asset_id, asset_id, asset_id),
            )
        rows = [("p1", "sunset", "ai"), ("p2", "sunset", "ai"), ("p2", "日落", "user"), ("p3", "日落", "ai"),
                ("p1", "海滩", "ai"), ("p3", "Grandma", "user")]
        for asset_id, tag, source in rows:
            connection.execute("INSERT INTO asset_tags (asset_id, tag, source) VALUES (?, ?, ?)", (asset_id, tag, source))
        connection.execute(
            "INSERT INTO collections (collection_id, name, kind, rules_json) VALUES ('smart1', 'Dusk', 'smart', ?)",
            (json.dumps({"version": 1, "status": "all", "search": "", "filters": {"tag": ["日落", "海滩"]}}),),
        )
        connection.execute("UPDATE catalog_info SET schema_version = 12")
        connection.commit()

        init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)
        groups = {row["tag"]: row["group_id"] for row in connection.execute("SELECT tag, group_id FROM tags")}
        # 日落 (2 photos) merged into sunset (2 photos, the English spelling breaks the tie) and stays an alias.
        self.assertEqual(groups, {"sunset": "time", "海滩": "place", "Grandma": None})
        tags = {asset: set() for asset in ("p1", "p2", "p3")}
        sources = {}
        for row in connection.execute("SELECT asset_id, tag, source FROM asset_tags"):
            tags[row["asset_id"]].add(row["tag"])
            sources[(row["asset_id"], row["tag"])] = row["source"]
        self.assertEqual(tags, {"p1": {"sunset", "海滩"}, "p2": {"sunset"}, "p3": {"sunset", "Grandma"}})
        self.assertEqual(sources[("p2", "sunset")], "user")  # the user's claim on 日落 carries over
        aliases = {row["alias"]: row["tag"] for row in connection.execute("SELECT alias, tag FROM tag_aliases")}
        self.assertEqual(aliases, {"日落": "sunset", "beach": "海滩"})
        rules = json.loads(connection.execute("SELECT rules_json FROM collections WHERE collection_id = 'smart1'").fetchone()[0])
        self.assertEqual(rules["filters"]["tag"], ["sunset", "海滩"])
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM tag_groups WHERE kind = 'builtin'").fetchone()[0], 13)


class SchemaMigrationTest(unittest.TestCase):
    def test_all_supported_pre_rename_versions_follow_the_ordered_chain(self) -> None:
        for version in range(2, 6):
            with self.subTest(version=version):
                connection = create_v5_catalog()
                connection.execute("UPDATE catalog_info SET schema_version = ?", (version,))
                connection.commit()
                try:
                    init_db(connection)
                    self.assertEqual(
                        connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0],
                        SCHEMA_VERSION,
                    )
                    self.assertEqual(
                        connection.execute("SELECT COUNT(*) FROM image_lookup_registry").fetchone()[0],
                        1,
                    )
                finally:
                    connection.close()

    def test_v5_catalog_upgrades_without_losing_registry_data(self) -> None:
        connection = create_v5_catalog()
        self.addCleanup(connection.close)

        init_db(connection)

        info = connection.execute(
            "SELECT catalog_path, schema_version FROM catalog_info WHERE catalog_id = 1"
        ).fetchone()
        self.assertEqual(info["schema_version"], SCHEMA_VERSION)
        self.assertEqual(info["catalog_path"], "/legacy/demo.afcatalog")
        asset = connection.execute(
            "SELECT asset_id, asset_type, app_rating, meta_camera_model FROM assets"
        ).fetchone()
        self.assertEqual(dict(asset), {
            "asset_id": "export_legacy",
            "asset_type": "image",
            "app_rating": 4,
            "meta_camera_model": "Legacy Cam",
        })
        registry = connection.execute(
            "SELECT image_path, image_asset_id, candidate_json FROM image_lookup_registry"
        ).fetchone()
        self.assertEqual(registry["image_path"], "/legacy/images/sample.jpg")
        self.assertEqual(registry["image_asset_id"], "export_legacy")
        self.assertEqual(registry["candidate_json"], '["raw_candidate"]')
        self.assertIsNone(connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='export_lookup_registry'"
        ).fetchone())
        root_type = connection.execute("SELECT root_type FROM catalog_roots").fetchone()[0]
        self.assertEqual(root_type, "image")
        self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")


    def test_v5_catalog_gets_asset_files_backfilled(self) -> None:
        # asset_files did not exist before the current schema; summary() and
        # the sidebar count through it, so a migrated catalog with none reads
        # as empty. One primary row per legacy asset, keyed like upserts.
        connection = create_v5_catalog()
        init_db(connection)
        rows = connection.execute(
            "SELECT asset_id, path, role FROM asset_files ORDER BY asset_id"
        ).fetchall()
        self.assertEqual([tuple(row) for row in rows], [("export_legacy", "/legacy/images/sample.jpg", "primary")])
        init_db(connection)  # idempotent: a second open adds nothing
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM asset_files").fetchone()[0], 1)
    def test_repeated_init_is_idempotent(self) -> None:
        connection = create_v5_catalog()
        self.addCleanup(connection.close)

        init_db(connection)
        first_tables = connection.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()
        init_db(connection)
        second_tables = connection.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()

        self.assertEqual([tuple(row) for row in second_tables], [tuple(row) for row in first_tables])
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM image_lookup_registry").fetchone()[0], 1)
        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)

    def test_failed_migration_rolls_back_schema_and_version(self) -> None:
        connection = create_v5_catalog()
        self.addCleanup(connection.close)

        def fail_after_schema_change(target: sqlite3.Connection) -> None:
            target.execute("CREATE TABLE migration_probe (id INTEGER PRIMARY KEY)")
            raise RuntimeError("simulated interruption")

        with patch.dict(MIGRATIONS, {6: fail_after_schema_change}):
            with self.assertRaisesRegex(RuntimeError, "simulated interruption"):
                init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], 5)
        self.assertIsNotNone(connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='export_lookup_registry'"
        ).fetchone())
        self.assertIsNone(connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='migration_probe'"
        ).fetchone())

    def test_newer_catalog_is_rejected_without_downgrading(self) -> None:
        connection = create_v5_catalog()
        self.addCleanup(connection.close)
        connection.execute("UPDATE catalog_info SET schema_version = 99")
        connection.commit()

        with self.assertRaisesRegex(SchemaMigrationError, "newer than this app"):
            init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], 99)


if __name__ == "__main__":
    unittest.main()
