"""Year zoom uses the gallery scope and cached previews, even offline."""
from __future__ import annotations

import base64
import io
import json
import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from media_workspace.catalog import ensure_catalog
from media_workspace.cli import _browse_payload
from media_workspace.db import add_collection_items, connect, create_collection, init_db
from media_workspace.db.browse import browse_collection, list_image_assets
from media_workspace.year_tiles import CACHE_NAME, cached_sheets, thumbnail_sheet


class GalleryZoomTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.catalog = ensure_catalog(Path(temp.name) / "demo.afcatalog")
        self.db = connect(self.catalog.db_path)
        self.addCleanup(self.db.close)
        init_db(self.db)
        for name, kind, date, stars in [
            ("B", "image", "2024-12-31T23:59:59-08:00", 4),
            ("A", "raw", "2024-12-31T23:59:59-08:00", 0),
            ("C", "video", "2025-01-01T00:01:00+08:00", 5),
            ("D", "image", "2025-02-29", 1),
            ("E", "image", None, 0),
            ("F", "audio", "2026-04-12", 0),
        ]:
            self.db.execute(
                """INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key,
                   extension, fingerprint, file_size, modified_time, metadata_json, app_rating, exists_on_disk)
                   VALUES (?,?,?, ?,?,?, '.jpg',?, 1,'2026-01-01',?,?,0)""",
                (name, kind, name, name, name, name, name, json.dumps({"capture_time": date}), stars),
            )
            self.db.execute(
                """INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version)
                   VALUES (?,?,'unmatched','test')""", (name, name),
            )

    @unittest.skipUnless(hasattr(time, "tzset"), "needs tzset")
    def test_utc_video_and_camera_clock_sort_in_the_same_local_year(self) -> None:
        with patch.dict(os.environ, {"TZ": "Asia/Shanghai"}):
            time.tzset()
            self.addCleanup(time.tzset)
            self.db.execute("""UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time',
                             CASE asset_id WHEN 'A' THEN '2025-01-02T12:00:00'
                                           WHEN 'B' THEN '2024-12-31T20:00:00'
                                           WHEN 'C' THEN '2024-12-31T16:30:00Z' END)""")
            for compact in (True, False):
                rows = list_image_assets(self.db, "all", sort="captured-desc", gallery_index=compact)
                self.assertEqual([row["asset_id"] for row in rows[:3]], ["A", "C", "B"])

    def test_bad_calendar_dates_and_fractional_video_seconds(self) -> None:
        for asset, stamp in [("A", "2025-03-12T02:00:00Z"), ("B", "2025-03-12T02:00:00.500Z"),
                             ("C", "2025-01-01"), ("D", "2025-02-29"), ("E", None), ("F", "2024-02-29")]:
            self.db.execute("UPDATE assets SET metadata_json=? WHERE asset_id=?",
                            (json.dumps({"capture_time": stamp}), asset))
        for compact in (True, False):
            for order, expected in [("desc", "BACFDE"), ("asc", "DEFCAB")]:
                with self.subTest(compact=compact, order=order):
                    rows = list_image_assets(self.db, "all", sort=f"captured-{order}", gallery_index=compact)
                    self.assertEqual("".join(r["asset_id"] for r in rows), expected)

    def test_index_retains_drive_and_audio_identity_and_full_refresh_window(self) -> None:
        self.db.execute("UPDATE image_lookup_registry SET image_path='/Volumes/nas/B.jpg' WHERE image_asset_id='B'")
        self.db.execute("UPDATE assets SET exists_on_disk=1")
        self._preview("A", "red")

        def browse(**page):
            return list_image_assets(self.db, "all", sort="name-asc", **page)

        args = SimpleNamespace(ids=None, gallery_index=True, full_window=None, limit=180, offset=0)
        compact = _browse_payload(browse, self.catalog, args)
        args.packed_index = True
        packed = _browse_payload(browse, self.catalog, args)
        for values, expected in zip(packed["rows"], compact, strict=True):
            item = dict(zip(packed["fields"], values, strict=True))
            item["image_metadata"] = {"width": item.pop("width"), "height": item.pop("height"),
                                      "capture_time": item.pop("meta_capture_time")}
            item["indexed"] = True
            self.assertEqual(item, expected)
        args.packed_index = False
        self.assertFalse(compact[1]["source_local"])
        self.assertIsNone(compact[1]["preview_path"])
        args.gallery_index = False
        full = _browse_payload(browse, self.catalog, args)
        self.assertEqual(compact[0]["preview_path"], full[0]["preview_path"])
        self.assertEqual(compact[-1]["modified_time"], full[-1]["modified_time"])
        args.gallery_index = True
        args.full_window = (1, 2)
        refreshed = _browse_payload(browse, self.catalog, args)
        self.assertEqual(refreshed[1:3], full[1:3])
        self.assertEqual(refreshed[:1] + refreshed[3:], compact[:1] + compact[3:])

    def test_order_matches_browse_including_ties_missing_dates_and_nested_folders(self) -> None:
        parent = create_collection(self.db, "Trip")["collection_id"]
        child = create_collection(self.db, "Night", parent_id=parent)["collection_id"]
        add_collection_items(self.db, parent, ["B", "A", "D", "E"])
        add_collection_items(self.db, child, ["A", "C", "F"])
        self.db.execute("UPDATE assets SET created_at='2021-10-12 14:00:00' WHERE asset_id IN ('A','E')")
        self.db.execute("UPDATE collection_items SET added_at='2022-11-03 14:00:00' WHERE collection_id=?", (parent,))
        self.db.execute("UPDATE collection_items SET added_at='2023-05-04 14:00:00' WHERE collection_id=?", (child,))
        sorts = ["imported-desc", "imported-asc", "captured-desc", "captured-asc", "rating-desc", "name-asc", "name-desc"]
        for sort in sorts:
            with self.subTest(sort=sort):
                rows = list_image_assets(self.db, "all", sort=sort, gallery_index=True)
                expected = list_image_assets(self.db, "all", sort=sort)
                self.assertEqual([r["asset_id"] for r in rows], [r["asset_id"] for r in expected])
                if sort.startswith("imported"):
                    self.assertEqual(next(r["imported_at"] for r in rows if r["asset_id"] == "A")[:7], "2021-10")
        for sort in [*sorts, "added-asc", "added-desc"]:
            with self.subTest(folder_sort=sort):
                rows = browse_collection(self.db, parent, sort=sort, include_descendants=True, gallery_index=True)
                expected = browse_collection(self.db, parent, sort=sort, include_descendants=True)
                self.assertEqual([r["asset_id"] for r in rows], [r["asset_id"] for r in expected])
                if sort.startswith("added"):
                    self.assertEqual(next(r["added_at"] for r in rows if r["asset_id"] == "A")[:7], "2023-05")

    def test_collection_dates_survive_card_and_window_reads(self) -> None:
        parent = create_collection(self.db, "Trip")["collection_id"]
        child = create_collection(self.db, "Night", parent_id=parent)["collection_id"]
        add_collection_items(self.db, parent, ["B", "A", "D", "E"])
        add_collection_items(self.db, child, ["A", "C", "F"])
        for folder, stamp in [(parent, "2022-11-03"), (child, "2023-05-04")]:
            self.db.execute("UPDATE collection_items SET added_at=? WHERE collection_id=?", (stamp, folder))

        def browse(**page):
            return browse_collection(self.db, parent, sort=order, include_descendants=True, **page)

        for order in ("added-asc", "added-desc"):
            with self.subTest(order=order):
                args = SimpleNamespace(ids=None, gallery_index=True, full_window=None, limit=-1, offset=0)
                index = _browse_payload(browse, self.catalog, args)
                expected = {r["asset_id"]: r["added_at"] for r in index}
                self.assertEqual(expected["A"], "2023-05-04")
                args.gallery_index = False
                cards = _browse_payload(browse, self.catalog, args)
                self.assertEqual({r["asset_id"]: r.get("added_at") for r in cards}, expected)
                args.full_window = (1, 3)
                refreshed = _browse_payload(browse, self.catalog, args)
                self.assertEqual(refreshed[1:4], cards[1:4])
                self.assertTrue(refreshed[0]["id_only"])

    def test_compact_fill_obeys_ids_and_scope(self) -> None:
        folder = create_collection(self.db, "Trip")["collection_id"]
        add_collection_items(self.db, folder, ["A", "B", "C"])

        def library(**page):
            return list_image_assets(self.db, "all", sort="name-asc", **page)

        def scoped(**page):
            return browse_collection(self.db, folder, sort="name-asc", **page)

        args = SimpleNamespace(ids='["B","F"]', gallery_index=True, full_window=None, limit=2, offset=0)
        for browse, expected in [(library, ["B", "F"]), (scoped, ["B"])]:
            rows = _browse_payload(browse, self.catalog, args)
            self.assertEqual([row["asset_id"] for row in rows], expected)
            self.assertTrue(all(row["indexed"] for row in rows))
        args.ids = "[]"
        self.assertEqual(_browse_payload(library, self.catalog, args), [])

    def test_sheet_applies_preview_orientation_before_cropping(self) -> None:
        image = Image.new("RGB", (128, 64), "red")
        image.paste("blue", (64, 0, 128, 64))
        exif = Image.Exif()
        exif[274] = 6
        image.save(self.catalog.previews_dir / "rotated.jpg", exif=exif)
        self.db.execute("""INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, status)
                           VALUES ('rotated', 'A', 'preview', 'previews/rotated.jpg', 'ready')""")
        result = thumbnail_sheet(self.db, self.catalog, ["A"], 16)
        with Image.open(io.BytesIO(base64.b64decode(result["jpeg"]))) as sheet:
            self.assertGreater(sheet.getpixel((8, 3))[0], 200)
            self.assertGreater(sheet.getpixel((8, 12))[2], 200)

    def _preview(self, asset: str, color: str) -> Path:
        path = self.catalog.previews_dir / f"{asset}.jpg"
        Image.new("RGB", (64, 48), color).save(path)
        self.db.execute("""INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, status)
                           VALUES (?, ?, 'preview', ?, 'ready')""", (asset, asset, f"previews/{path.name}"))
        self.db.commit()
        return path

    def test_warm_cache_survives_reopen_reorders_and_splits_short_final_sheets(self) -> None:
        self._preview("A", "red")
        self._preview("B", "blue")
        self.assertEqual(cached_sheets(self.db, self.catalog, ["A", "B"], 8), [None])
        thumbnail_sheet(self.db, self.catalog, ["A", "B"], 16)
        with closing(connect(self.catalog.db_path)) as reopened, patch.object(Image, "open", side_effect=AssertionError("decoded twice")):
            sheets = cached_sheets(reopened, self.catalog, ["B", "A", "C"] + ["A"] * 126, 8)
            self.assertEqual([part["missing"] for part in sheets], [[2], []])
        with Image.open(io.BytesIO(base64.b64decode(sheets[0]["jpeg"]))) as sheet:
            self.assertGreater(sheet.getpixel((4, 4))[2], 180)
            self.assertGreater(sheet.getpixel((12, 4))[0], 180)
        with self.assertRaises(ValueError):
            cached_sheets(self.db, self.catalog, ["A"] * 513, 8)

    def test_replaced_and_removed_previews_never_show_old_pixels(self) -> None:
        path = self._preview("A", "red")
        thumbnail_sheet(self.db, self.catalog, ["A"], 8)
        self.assertIsNotNone(cached_sheets(self.db, self.catalog, ["A"], 16)[0])
        Image.new("RGB", (192, 128), "blue").save(path)
        self.assertEqual(cached_sheets(self.db, self.catalog, ["A"], 16), [None])
        result = thumbnail_sheet(self.db, self.catalog, ["A"], 16)
        with Image.open(io.BytesIO(base64.b64decode(result["jpeg"]))) as sheet:
            self.assertGreater(sheet.getpixel((8, 8))[2], 200)
        path.unlink()
        self.assertEqual(cached_sheets(self.db, self.catalog, ["A"], 16), [None])
        self.db.execute("DELETE FROM preview_entries WHERE asset_id='A'")
        self.db.commit()
        self.assertEqual(cached_sheets(self.db, self.catalog, ["A"], 16), [None])

    def test_locked_cache_does_not_block_normal_previews(self) -> None:
        self._preview("A", "red")
        cached_sheets(self.db, self.catalog, ["A"], 8)
        with closing(sqlite3.connect(self.catalog.previews_dir / CACHE_NAME)) as cache:
            cache.execute("BEGIN IMMEDIATE")
            self.assertEqual(thumbnail_sheet(self.db, self.catalog, ["A"], 8)["missing"], [])

    def test_bad_cache_does_not_block_normal_previews(self) -> None:
        self._preview("A", "red")
        (self.catalog.previews_dir / CACHE_NAME).write_bytes(b"corrupted" * 100)
        self.assertEqual(cached_sheets(self.db, self.catalog, ["A"], 16), [None])
        self.assertEqual(thumbnail_sheet(self.db, self.catalog, ["A"], 8)["missing"], [])

    def test_sheet_keeps_slots_for_absent_or_broken_previews_and_limits_batch_size(self) -> None:
        Image.new("RGB", (64, 40), "red").save(self.catalog.previews_dir / "ready.jpg")
        (self.catalog.previews_dir / "broken.jpg").write_bytes(b"bad")
        self.db.executemany(
            """INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, status)
               VALUES (?, ?, 'preview', ?, 'ready')""",
            [("1", "B", "previews/ready.jpg"), ("2", "C", "previews/broken.jpg"), ("3", "D", "../other.jpg")],
        )
        result = thumbnail_sheet(self.db, self.catalog, ["A", "B", "C", "D"], 16)
        self.assertEqual(result["missing"], [0, 2, 3])
        with Image.open(io.BytesIO(base64.b64decode(result["jpeg"]))) as sheet:
            self.assertEqual(sheet.size, (256, 16))
            self.assertGreater(sheet.getpixel((24, 8))[0], 220)
        with self.assertRaises(ValueError):
            thumbnail_sheet(self.db, self.catalog, ["A"] * 129, 16)
