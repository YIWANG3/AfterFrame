"""Regression tests for large-catalog SQLite query optimizations.

Catalogs with 100k+ indexed RAW sources grow `assets` and `raw_metadata_cache`
to hundreds of megabytes. These tests verify:
- summary() uses covering indexes on assets(asset_type, exists_on_disk) and
  raw_metadata_cache(metadata_level, enrichment_status) in single-pass queries
  without joining asset_files or scanning table pages;
- list_image_assets() and browse_collection() defer RAW/resource-set/preview
  hydration until after ORDER BY ... LIMIT/OFFSET, and compute set_item_count
  via primary-key lookup instead of grouping all resource_set_items;
- get_facet_values() collapses facets sharing the same scope into a single
  table scan and handles mixed SQLite storage types in range facets.
"""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    attach_asset_to_resource_set,
    browse_collection,
    connect,
    create_collection,
    get_facet_values,
    get_image_asset_detail,
    init_db,
    list_image_assets,
    summary,
    upsert_image_asset,
    upsert_preview_entry,
    upsert_raw_asset,
    upsert_registry,
)
from media_workspace.models import ImageCandidate, MatchDecision, RawMetadata
from media_workspace.schema import SCHEMA_VERSION

SUMMARY_INDEXES = ("idx_assets_type_exists", "idx_raw_cache_enrichment")


def _image(
    asset_id: str,
    *,
    stem: str | None = None,
    ext: str = ".jpg",
    camera: str | None = "Canon EOS R6m2",
    lens: str | None = "RF24-70mm F2.8 L IS USM",
    iso: int | None = 400,
    aperture: float | None = 2.8,
    focal: float | None = 50.0,
    shutter: float | None = 0.004,
    capture_time: str | None = "2026-06-01T10:00:00",
    rating: int | None = None,
) -> ImageCandidate:
    name = stem or asset_id
    path = Path(f"/photos/{name}{ext}")
    return ImageCandidate(
        asset_id=asset_id,
        path=path,
        stem=name,
        normalized_stem=name.lower(),
        stem_key=name.lower(),
        extension=ext,
        fingerprint=f"fp-{asset_id}",
        file_size=4096,
        modified_time="2026-06-01T10:00:00",
        capture_time=capture_time,
        rating=rating,
        camera_make="Canon",
        camera_model=camera,
        lens_model=lens,
        software=None,
        iso=iso,
        aperture=aperture,
        shutter_speed=shutter,
        focal_length=focal,
        flash=None,
        white_balance=None,
        color_space=None,
        lens_specification=None,
        gps_latitude=None,
        gps_longitude=None,
        width=6000,
        height=4000,
    )


def _raw(
    asset_id: str,
    *,
    metadata_level: str = "full",
    enrichment_status: str = "done",
) -> RawMetadata:
    path = Path(f"/raw/{asset_id}.cr3")
    return RawMetadata(
        asset_id=asset_id,
        path=path,
        stem=asset_id,
        normalized_stem=asset_id.lower(),
        stem_key=asset_id.lower(),
        extension=".cr3",
        fingerprint=f"fp-{asset_id}",
        file_size=30_000_000,
        modified_time="2026-06-01T10:00:00",
        capture_time="2026-06-01T10:00:00",
        rating=None,
        camera_make="Canon",
        camera_model="Canon EOS R6m2",
        lens_model="RF24-70mm F2.8 L IS USM",
        software=None,
        iso=400,
        aperture=2.8,
        shutter_speed=0.004,
        focal_length=50.0,
        flash=None,
        white_balance=None,
        color_space=None,
        lens_specification=None,
        gps_latitude=None,
        gps_longitude=None,
        width=6000,
        height=4000,
        metadata_level=metadata_level,
        fingerprint_level="head-tail",
        enrichment_status=enrichment_status,
    )


class LargeCatalogQueriesTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.catalog = ensure_catalog(Path(directory.name) / "demo.afcatalog")
        self.db = self.catalog.root / "catalog.sqlite3"
        self.connection = connect(self.db)
        self.addCleanup(lambda: self.connection.close())
        init_db(self.connection)

    def _add_photo(
        self,
        asset_id: str,
        *,
        raw_asset_id: str | None = None,
        match_status: str = "unmatched",
        **kwargs,
    ) -> str:
        img = _image(asset_id, **kwargs)
        upsert_image_asset(self.connection, img, commit=False)
        upsert_registry(
            self.connection,
            MatchDecision(
                image_asset_id=asset_id,
                image_path=img.path,
                status=match_status,
                score=0.95 if raw_asset_id else 0.0,
                raw_asset_id=raw_asset_id,
                feature_vector={},
            ),
            commit=False,
        )
        self.connection.commit()
        return asset_id

    def test_summary_covering_indexes_added_on_existing_catalog_without_backup(self) -> None:
        for name in SUMMARY_INDEXES:
            self.connection.execute(f"DROP INDEX {name}")
        self.connection.execute("PRAGMA user_version = 1")
        self.connection.commit()
        self.connection.close()

        self.connection = connect(self.db)
        init_db(self.connection)
        names = {row["name"] for row in self.connection.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
        self.assertLessEqual(set(SUMMARY_INDEXES), names)
        version = self.connection.execute("SELECT schema_version FROM catalog_info WHERE catalog_id = 1").fetchone()[0]
        self.assertEqual(version, SCHEMA_VERSION)
        self.assertEqual(list(self.db.parent.glob("*.bak")), [])

    def test_summary_uses_covering_indexes_and_matches_exact_counts(self) -> None:
        upsert_raw_asset(self.connection, _raw("raw_full", metadata_level="full", enrichment_status="done"), commit=False)
        upsert_raw_asset(self.connection, _raw("raw_fast", metadata_level="fast", enrichment_status="pending"), commit=False)
        self._add_photo("img_bound", raw_asset_id="raw_full", match_status="auto_bound", rating=5)
        self._add_photo("img_missing", match_status="unmatched", rating=None)
        self.connection.execute("UPDATE assets SET exists_on_disk = 0 WHERE asset_id = 'img_missing'")
        upsert_preview_entry(self.connection, "img_bound", "preview", "previews/img_bound.jpg", 512, 341, "ready", commit=False)
        upsert_preview_entry(self.connection, "img_bound", "preview-hd", "previews/img_bound_hd.jpg", 1600, 1067, "ready", commit=False)
        self.connection.commit()

        statements: list[str] = []
        self.connection.set_trace_callback(statements.append)
        counts = summary(self.connection)
        self.connection.set_trace_callback(None)

        self.assertEqual(counts["assets"], 3)  # raw_full + raw_fast + img_bound (img_missing exists_on_disk=0)
        self.assertEqual(counts["raw_assets"], 2)
        self.assertEqual(counts["image_assets"], 1)
        self.assertEqual(counts["browse_assets"], 2)
        self.assertEqual(counts["confirmed_matches"], 1)
        self.assertEqual(counts["unmatched_images"], 1)
        self.assertEqual(counts["pending_matches"], 0)
        self.assertEqual(counts["raw_enriched"], 1)
        self.assertEqual(counts["raw_fast_only"], 1)
        self.assertEqual(counts["preview_ready"], 1)
        self.assertEqual(counts["preview_hd_ready"], 1)
        self.assertEqual(counts["rated_count"], 1)
        self.assertEqual(counts["recently_added_count"], 2)

        # Single-pass summary executes 6 queries (down from 15) and never joins asset_files.
        self.assertLessEqual(len(statements), 6)
        self.assertFalse(any("asset_files" in sql for sql in statements))

        assets_plan = [
            row["detail"]
            for row in self.connection.execute(
                "EXPLAIN QUERY PLAN SELECT asset_type, COUNT(*) FROM assets WHERE exists_on_disk = 1 GROUP BY asset_type"
            ).fetchall()
        ]
        self.assertTrue(any("COVERING INDEX idx_assets_type_exists" in line for line in assets_plan), assets_plan)

        raw_plan = [
            row["detail"]
            for row in self.connection.execute(
                "EXPLAIN QUERY PLAN SELECT COALESCE(SUM(CASE WHEN metadata_level != 'full' OR enrichment_status != 'done' THEN 1 ELSE 0 END), 0) "
                "FROM raw_metadata_cache"
            ).fetchall()
        ]
        self.assertTrue(any("COVERING INDEX idx_raw_cache_enrichment" in line for line in raw_plan), raw_plan)

    def test_deferred_join_browse_and_collection_preserve_order_and_hydration(self) -> None:
        upsert_raw_asset(self.connection, _raw("raw_a"), commit=False)
        self._add_photo("img_c", stem="C_photo", capture_time="2026-06-03T10:00:00", rating=3)
        self._add_photo("img_a", stem="A_photo", raw_asset_id="raw_a", match_status="auto_bound", capture_time="2026-06-01T10:00:00", rating=5)
        self._add_photo("img_b", stem="B_photo", capture_time="2026-06-02T10:00:00", rating=None)
        # Put img_a and img_b in one version stack (size 2); leave img_c outside any stack (NULL).
        attach_asset_to_resource_set(self.connection, "img_a", origin_asset_id=None, version_kind="original", commit=False)
        attach_asset_to_resource_set(self.connection, "img_b", origin_asset_id="img_a", version_kind="edited", commit=False)
        upsert_preview_entry(self.connection, "img_a", "preview", "previews/a.jpg", 512, 341, "ready", commit=False)
        self.connection.commit()

        # Check all sort orders and pagination offset.
        by_name = list_image_assets(self.connection, "all", sort="name-asc")
        self.assertEqual([r["asset_id"] for r in by_name], ["img_a", "img_b", "img_c"])
        self.assertEqual(by_name[0]["raw_path"], str(Path("/raw/raw_a.cr3")))
        self.assertEqual(by_name[0]["preview_relative_path"], "previews/a.jpg")
        self.assertEqual(by_name[0]["set_item_count"], 2)
        self.assertEqual(by_name[1]["set_item_count"], 2)
        self.assertIsNone(by_name[2]["set_item_count"])

        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", sort="name-desc")], ["img_c", "img_b", "img_a"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", sort="captured-desc")], ["img_c", "img_b", "img_a"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", sort="captured-asc")], ["img_a", "img_b", "img_c"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", sort="rating-desc")], ["img_a", "img_c", "img_b"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", limit=1, offset=1, sort="captured-desc")], ["img_b"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.connection, "all", sort="captured-desc", ids_only=True)], ["img_c", "img_b", "img_a"])

        # Collection browse with added order + toolbar sort.
        col_id = create_collection(self.connection, "Trip")["collection_id"]
        add_collection_items(self.connection, col_id, ["img_c", "img_a"])
        self.connection.execute("UPDATE collection_items SET added_at = '2026-06-01T00:00:00' WHERE asset_id = 'img_c'")
        self.connection.execute("UPDATE collection_items SET added_at = '2026-06-02T00:00:00' WHERE asset_id = 'img_a'")
        self.connection.commit()

        col_added = browse_collection(self.connection, col_id, sort="added-desc")
        self.assertEqual([r["asset_id"] for r in col_added], ["img_a", "img_c"])
        self.assertEqual(col_added[0]["set_item_count"], 2)
        self.assertIsNone(col_added[1]["set_item_count"])
        self.assertEqual([r["asset_id"] for r in browse_collection(self.connection, col_id, sort="added-asc")], ["img_c", "img_a"])
        self.assertEqual([r["asset_id"] for r in browse_collection(self.connection, col_id, sort="name-desc")], ["img_c", "img_a"])

        # Detail query also computes set_item_count cleanly without grouping all resource_set_items.
        detail_a = get_image_asset_detail(self.connection, "img_a")
        detail_c = get_image_asset_detail(self.connection, "img_c")
        self.assertEqual(detail_a["set_item_count"], 2)
        self.assertIsNone(detail_c["set_item_count"])

        # Verify query plans never build a full-table GROUP BY on resource_set_items.
        traced: list[str] = []
        self.connection.set_trace_callback(traced.append)
        list_image_assets(self.connection, "all", limit=10, offset=0, sort="captured-desc")
        get_image_asset_detail(self.connection, "img_a")
        self.connection.set_trace_callback(None)
        for sql in traced:
            self.assertNotIn("GROUP BY set_id", sql)

    def test_get_facet_values_single_pass_and_mixed_types(self) -> None:
        upsert_raw_asset(self.connection, _raw("raw_1"), commit=False)
        self._add_photo(
            "img_1", ext=".jpg", camera="Canon EOS R6m2", lens="RF24-70mm",
            iso=200, aperture=2.8, focal=35.0, shutter=0.002, capture_time="2026-05-01T10:00:00",
            raw_asset_id="raw_1", match_status="auto_bound",
        )
        self._add_photo(
            "img_2", ext=".png", camera="Sony A7M4", lens="FE 50mm F1.4 GM",
            iso=800, aperture=1.4, focal=50.0, shutter=0.01, capture_time="2026-06-15T12:00:00",
        )
        # Simulate malformed EXIF where ISO is a non-numeric string in metadata_json.
        self._add_photo("img_mixed", ext=".jpeg", camera="Sony A7M4", lens=None, iso=None, capture_time="2026-06-20T12:00:00")
        row_meta = json.loads(self.connection.execute("SELECT metadata_json FROM assets WHERE asset_id = 'img_mixed'").fetchone()[0])
        row_meta["iso"] = "Auto"
        self.connection.execute("UPDATE assets SET metadata_json = ? WHERE asset_id = 'img_mixed'", (json.dumps(row_meta),))
        self.connection.commit()

        traced: list[str] = []
        self.connection.set_trace_callback(traced.append)
        facets = get_facet_values(self.connection)
        self.connection.set_trace_callback(None)

        # Unfiltered call scans image_lookup_registry ONCE for all row-level facets.
        registry_scans = [sql for sql in traced if "FROM image_lookup_registry" in sql]
        self.assertEqual(len(registry_scans), 1, registry_scans)

        self.assertEqual(facets["cameras"], [{"value": "Sony A7M4", "count": 2}, {"value": "Canon EOS R6m2", "count": 1}])
        self.assertEqual(facets["lenses"], [{"value": "FE 50mm F1.4 GM", "count": 1}, {"value": "RF24-70mm", "count": 1}])
        self.assertEqual(
            facets["extensions"],
            [{"value": "jpeg", "count": 2, "label": "JPEG"}, {"value": "png", "count": 1, "label": "PNG"}],
        )
        self.assertEqual(facets["has_raw"], [{"value": "true", "count": 1}, {"value": "false", "count": 2}])
        self.assertEqual(facets["location_sources"], [{"value": "none", "count": 3}])
        # Mixed numeric (200, 800) + text ("Auto") follows SQLite storage order (numeric < text).
        self.assertEqual(facets["iso"], {"min": 200, "max": "Auto"})
        self.assertEqual(facets["aperture"], {"min": 1.4, "max": 2.8})
        self.assertEqual(facets["focal"], {"min": 35.0, "max": 50.0})
        self.assertEqual(facets["shutter"], {"min": 0.002, "max": 0.01})
        self.assertEqual(facets["capture_time"], {"min": "2026-05-01T10:00:00", "max": "2026-06-20T12:00:00"})

        # Active camera filter keeps camera options unfiltered while narrowing lenses/extensions.
        filtered = get_facet_values(self.connection, filters={"camera": "Canon EOS R6m2"})
        self.assertEqual(filtered["cameras"], [{"value": "Sony A7M4", "count": 2}, {"value": "Canon EOS R6m2", "count": 1}])
        self.assertEqual(filtered["lenses"], [{"value": "RF24-70mm", "count": 1}])
        self.assertEqual(filtered["extensions"], [{"value": "jpeg", "count": 1, "label": "JPEG"}])
        self.assertEqual(filtered["iso"], {"min": 200, "max": 200})


if __name__ == "__main__":
    unittest.main()
