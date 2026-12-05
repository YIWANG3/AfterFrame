"""Removing photos from the catalog finds their rows by index (#505).

Every photo removed looks its rows up by asset id in each table that points
at it, and the foreign-key check on DELETE FROM assets does the same. An
unindexed one made each photo read that table whole, so removing a folder
cost the size of the whole catalog: a folder of 5,000 from a catalog of
50,000 took a minute."""

from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, delete_image_asset_from_catalog, init_db, upsert_image_asset, upsert_registry
from media_workspace.models import ImageCandidate, MatchDecision
from media_workspace.schema import SCHEMA_VERSION

DELETE_INDEXES = ("idx_asset_files_asset", "idx_registry_raw_asset", "idx_resource_sets_raw")


def _image(asset_id: str) -> ImageCandidate:
    path = Path(f"/photos/{asset_id}.jpg")
    return ImageCandidate(
        asset_id=asset_id, path=path, stem=path.stem, normalized_stem=path.stem, stem_key=path.stem,
        extension=".jpg", fingerprint=f"fp-{asset_id}", file_size=1234, modified_time="2026-12-01T00:00:00",
        capture_time="2026-12-01T10:00:00", rating=None, camera_make=None, camera_model="X100VI", lens_model=None,
        software=None, iso=200, aperture=2.0, shutter_speed=0.004, focal_length=23.0, flash=None,
        white_balance=None, color_space=None, lens_specification=None, gps_latitude=None, gps_longitude=None,
        width=6240, height=4160,
    )


class RemoveFromCatalogTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.catalog = ensure_catalog(Path(directory.name) / "demo.afcatalog")
        self.db = self.catalog.root / "catalog.sqlite3"
        self.connection = connect(self.db)
        self.addCleanup(lambda: self.connection.close())
        init_db(self.connection)

    def _add_photo(self, asset_id: str) -> str:
        upsert_image_asset(self.connection, _image(asset_id), commit=False)
        upsert_registry(
            self.connection,
            MatchDecision(image_asset_id=asset_id, image_path=Path(f"/photos/{asset_id}.jpg"), status="unmatched", score=0.0, raw_asset_id=None, feature_vector={}),
            commit=False,
        )
        self.connection.commit()
        return asset_id

    def _indexes(self) -> set[str]:
        return {row["name"] for row in self.connection.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}

    def test_every_column_that_points_at_a_photo_is_indexed(self) -> None:
        # The foreign-key check on DELETE FROM assets looks up each of these.
        unindexed = []
        for (table,) in self.connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
            leading = set()
            for index in self.connection.execute(f"PRAGMA index_list('{table}')").fetchall():
                first = self.connection.execute(f"PRAGMA index_info('{index['name']}')").fetchone()
                if first is not None:
                    leading.add(first["name"])
            for key in self.connection.execute(f"PRAGMA foreign_key_list('{table}')").fetchall():
                if key["table"] == "assets" and key["from"] not in leading:
                    unindexed.append(f"{table}.{key['from']}")
        self.assertEqual(unindexed, [])

    def test_removing_a_photo_reads_no_table_whole(self) -> None:
        removed = self._add_photo("photo_removed")
        self._add_photo("photo_kept")
        statements: list[str] = []
        self.connection.set_trace_callback(statements.append)
        delete_image_asset_from_catalog(self.connection, self.catalog.root, removed, commit=False)
        self.connection.set_trace_callback(None)
        whole_table_reads = []
        for sql in statements:
            if not re.match(r"\s*(SELECT|DELETE|UPDATE|INSERT)\b", sql, re.IGNORECASE):
                continue
            plan = self.connection.execute(f"EXPLAIN QUERY PLAN {sql}", (None,) * sql.count("?")).fetchall()
            whole_table_reads += [
                f"{row['detail']}: {' '.join(sql.split())[:90]}"
                for row in plan
                if row["detail"].startswith("SCAN") and "VIRTUAL TABLE" not in row["detail"]
            ]
        self.connection.rollback()
        self.assertTrue(statements)
        self.assertEqual(whole_table_reads, [])

    def test_a_catalog_from_before_gets_the_indexes_when_it_opens(self) -> None:
        for name in DELETE_INDEXES:
            self.connection.execute(f"DROP INDEX {name}")
        self.connection.execute("PRAGMA user_version = 1")  # the stamp of a build without them
        self.connection.commit()
        self.connection.close()
        self.connection = connect(self.db)
        init_db(self.connection)
        self.assertLessEqual(set(DELETE_INDEXES), self._indexes())
        # Same schema version: no upgrade, no backup, and an older app still opens it.
        version = self.connection.execute("SELECT schema_version FROM catalog_info WHERE catalog_id = 1").fetchone()[0]
        self.assertEqual(version, SCHEMA_VERSION)
        self.assertEqual(list(self.db.parent.glob("*.bak")), [])


if __name__ == "__main__":
    unittest.main()
