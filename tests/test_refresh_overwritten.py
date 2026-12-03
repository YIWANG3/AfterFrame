"""A photo the editor wrote back over its own file (watched.refresh_overwritten):
the record and the previews follow the new file, and everything else the
catalog holds about the photo stays."""
from __future__ import annotations

import contextlib
import dataclasses
import io
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_asset_tags,
    add_collection_items,
    connect,
    create_collection,
    get_registry,
    init_db,
    set_asset_rating,
    set_catalog_path,
    upsert_raw_asset,
)
from media_workspace.derived import register_image_file
from media_workspace.metadata import normalize_stem, stable_asset_id, stem_key
from media_workspace.models import RawMetadata
from media_workspace.preview_service import PreviewService
from media_workspace.reverse_lookup import resolve_image_batch
from media_workspace.source_readiness import SourceNotReadyError
from media_workspace.watched import changed_media, refresh_overwritten

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw"
RED, BLUE = (200, 20, 20), (20, 20, 200)
# The tables that are read off the file: these are meant to change.
READ_OFF_THE_FILE = {"assets", "asset_colors", "asset_visual", "preview_entries"}


def xmp_rating(stars: int) -> str:
    return (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        f'<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="{stars}"/>'
        "</rdf:RDF></x:xmpmeta>"
    )


class RefreshOverwrittenTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name).resolve()
        self.shoot = self.root / "Shoot"
        self.shoot.mkdir()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)

    # ── helpers ──
    def photo(self, name: str = "a.jpg", color=RED, size=(60, 40)) -> Path:
        path = self.shoot / name
        Image.new("RGB", size, color).save(path)
        os.utime(path, (1_700_000_000, 1_700_000_000))  # a tick of the clock before the overwrite
        return path

    def imported(self, *paths: Path) -> None:
        resolve_image_batch(self.connection, list(paths))
        PreviewService(self.catalog).generate_batch(self.connection, kind="preview", paths=list(paths))

    def overwrite(self, path: Path, color=BLUE, size=(30, 50)) -> dict:
        Image.new("RGB", size, color).save(path)
        return refresh_overwritten(self.connection, self.catalog, path)

    def asset(self, path: Path) -> dict:
        [row] = self.connection.execute("SELECT * FROM assets WHERE canonical_path = ?", (str(path),)).fetchall()
        return dict(row)

    def metadata(self, path: Path) -> dict:
        return json.loads(self.asset(path)["metadata_json"])

    def set_metadata(self, path: Path, **fields) -> None:
        stored = {**self.metadata(path), **fields}
        self.connection.execute(
            "UPDATE assets SET metadata_json = ? WHERE canonical_path = ?", (json.dumps(stored), str(path))
        )
        self.connection.commit()

    def raw_source(self, path: Path) -> str:
        """What Add RAW Sources records for a RAW that says nothing of itself."""
        fields = {field.name: None for field in dataclasses.fields(RawMetadata)}
        metadata = RawMetadata(**{
            **fields, "asset_id": stable_asset_id("raw", str(path)), "path": path, "stem": path.stem,
            "normalized_stem": normalize_stem(path.stem), "stem_key": stem_key(path.stem), "extension": ".cr3",
            "fingerprint": "raw", "file_size": 1, "modified_time": "2026-11-20T12:00:00", "width": 6000, "height": 4000,
            "metadata_level": "full", "fingerprint_level": "head", "enrichment_status": "complete",
        })
        upsert_raw_asset(self.connection, metadata, register_source=True)
        return metadata.asset_id

    def previews(self, path: Path, kind: str) -> list[Path]:
        rows = self.connection.execute(
            "SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = ? AND status = 'ready'",
            (self.asset(path)["asset_id"], kind),
        ).fetchall()
        return [self.catalog.root / row["relative_path"] for row in rows]

    def preview_color(self, path: Path, kind: str = "preview") -> tuple[int, ...]:
        [preview] = self.previews(path, kind)
        with Image.open(preview) as image:
            return image.convert("RGB").resize((1, 1)).getpixel((0, 0))

    def tables(self) -> dict[str, list[tuple]]:
        """Every row of every table that isn't read off the file."""
        names = [
            row["name"]
            for row in self.connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
            if row["name"] not in READ_OFF_THE_FILE and not row["name"].startswith("asset_location_rtree")
        ]
        return {name: [tuple(row) for row in self.connection.execute(f"SELECT * FROM {name}")] for name in names}

    # ── the record and the previews follow the file ──
    def test_the_same_photo_with_the_new_file_s_size_and_time(self) -> None:
        path = self.photo()
        self.imported(path)
        before = self.asset(path)

        result = self.overwrite(path)

        after = self.asset(path)
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0], 1)
        self.assertEqual(after["asset_id"], before["asset_id"])
        self.assertEqual(after["file_size"], path.stat().st_size)
        self.assertNotEqual(after["fingerprint"], before["fingerprint"])
        self.assertNotEqual(after["modified_time"], before["modified_time"])
        self.assertEqual((self.metadata(path)["width"], self.metadata(path)["height"]), (30, 50))
        self.assertNotEqual(after["display_shape"], before["display_shape"])
        self.assertEqual(
            (result["status"], result["asset_id"], result["width"], result["height"]),
            ("refreshed", before["asset_id"], 30, 50),
        )

    def test_the_preview_and_the_colours_are_made_again(self) -> None:
        path = self.photo()
        self.imported(path)
        self.assertGreater(self.preview_color(path)[0], 150)
        colors = "SELECT * FROM asset_colors ORDER BY 1, 2"
        before = [tuple(row) for row in self.connection.execute(colors)]
        self.assertTrue(before)

        self.overwrite(path)

        self.assertGreater(self.preview_color(path)[2], 150)
        self.assertNotEqual([tuple(row) for row in self.connection.execute(colors)], before)

    def test_an_hd_preview_is_made_again_only_where_there_is_one(self) -> None:
        without, with_hd = self.photo("a.jpg"), self.photo("b.jpg")
        self.imported(without, with_hd)
        PreviewService(self.catalog).generate_batch(self.connection, kind="preview-hd", paths=[with_hd])

        self.overwrite(without)
        self.overwrite(with_hd)

        self.assertEqual(self.previews(without, "preview-hd"), [])
        self.assertGreater(self.preview_color(with_hd, "preview-hd")[2], 150)

    def test_a_png_and_a_webp_too(self) -> None:
        for name in ("a.png", "b.webp"):
            with self.subTest(name):
                path = self.photo(name)
                self.imported(path)
                self.assertEqual(self.overwrite(path)["status"], "refreshed")
                self.assertGreater(self.preview_color(path)[2], 150)

    def test_a_watched_folder_finds_nothing_to_import(self) -> None:
        path = self.photo()
        self.imported(path)
        self.overwrite(path)
        self.assertEqual(
            changed_media(self.connection, [str(path)]),
            {"changed": [], "unchanged": 1, "present_asset_ids": [self.asset(path)["asset_id"]]},
        )

    def test_a_folder_that_is_a_link_by_now_is_the_same_photo(self) -> None:
        path = self.photo()
        self.imported(path)
        before = self.asset(path)
        moved = self.root / "Elsewhere"
        self.shoot.rename(moved)
        try:
            self.shoot.symlink_to(moved, target_is_directory=True)
        except OSError:
            self.skipTest("this account may not create links")

        self.assertEqual(self.overwrite(path)["status"], "refreshed")

        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0], 1)
        after = self.asset(path)
        self.assertEqual(after["asset_id"], before["asset_id"])
        self.assertEqual((self.metadata(path)["width"], self.metadata(path)["height"]), (30, 50))
        self.assertGreater(self.preview_color(path)[2], 150)

    def test_a_photo_under_its_real_path_is_found_by_a_link_to_it(self) -> None:
        path = self.photo()
        self.imported(path)
        link = self.root / "Link"
        try:
            link.symlink_to(self.shoot, target_is_directory=True)
        except OSError:
            self.skipTest("this account may not create links")
        Image.new("RGB", (30, 50), BLUE).save(path)
        result = refresh_overwritten(self.connection, self.catalog, link / path.name)
        self.assertEqual((result["status"], result["asset_id"]), ("refreshed", self.asset(path)["asset_id"]))
        self.assertGreater(self.preview_color(path)[2], 150)

    # ── the rest stays ──
    def test_a_version_keeps_its_place_tags_and_collections(self) -> None:
        original, version = self.photo("a.jpg"), self.photo("a_edited.jpg", size=(50, 40))
        self.imported(original)
        register_image_file(self.connection, self.catalog, version, origin_path=original, version_kind="edited")
        asset_id = self.asset(version)["asset_id"]
        collection = create_collection(self.connection, "Trip", "manual")
        add_collection_items(self.connection, collection["collection_id"], [asset_id])
        self.connection.execute("UPDATE assets SET app_flag = 1, app_rating = 3, user_description = 'mine'")
        add_asset_tags(self.connection, [asset_id], ["harbour"])
        self.connection.commit()
        kept = self.tables()
        for table in ("asset_tags", "collection_items", "resource_set_items", "image_lookup_registry"):
            self.assertTrue(kept[table], table)

        for path in (version, original):
            self.overwrite(path)
            self.assertEqual(self.tables(), kept)
            row = self.asset(path)
            self.assertEqual((row["app_flag"], row["app_rating"], row["user_description"]), (1, 3, "mine"))

    def test_the_rating_stays_where_the_new_file_lost_it(self) -> None:
        path = self.photo()
        self.imported(path)
        # As imported from a file with four stars: the app's follow the file's.
        self.set_metadata(path, rating=4)
        set_asset_rating(self.connection, [self.asset(path)["asset_id"]], 4)
        self.overwrite(path)
        self.assertEqual(self.asset(path)["app_rating"], 4)
        self.assertIsNone(self.metadata(path)["rating"])
        # And through a later re-import.
        resolve_image_batch(self.connection, [path], refresh=True)
        self.assertEqual(self.asset(path)["app_rating"], 4)

    def test_a_rating_cleared_in_the_app_stays_cleared(self) -> None:
        path = self.photo()
        path.with_suffix(".xmp").write_text(xmp_rating(4), encoding="utf-8")
        self.imported(path)
        self.assertEqual(self.asset(path)["app_rating"], 4)
        set_asset_rating(self.connection, [self.asset(path)["asset_id"]], None)
        self.overwrite(path)
        self.assertIsNone(self.asset(path)["app_rating"])

    def test_a_rating_another_program_gave_meanwhile_is_taken(self) -> None:
        path = self.photo()
        sidecar = path.with_suffix(".xmp")
        sidecar.write_text(xmp_rating(4), encoding="utf-8")
        self.imported(path)
        sidecar.write_text(xmp_rating(2), encoding="utf-8")
        self.overwrite(path)
        self.assertEqual((self.asset(path)["app_rating"], self.metadata(path)["rating"]), (2, 2))

    def copy_before(self, path: Path) -> Path:
        """The editor's own copy of a file it is about to overwrite: its time too."""
        copy = self.root / "held" / path.name
        copy.parent.mkdir(exist_ok=True)
        shutil.copy2(path, copy)
        return copy

    def exif_photo(self, path: Path, make: str) -> None:
        exif = Image.Exif()
        exif[0x010F] = make
        Image.new("RGB", (60, 40), RED).save(path, exif=exif)

    def test_what_another_program_wrote_before_the_overwrite_is_kept(self) -> None:
        path = self.photo()
        self.exif_photo(path, "Canon")
        os.utime(path, (1_700_000_000, 1_700_000_000))
        self.imported(path)
        # Corrected outside, opened in the editor before anything read it again.
        self.exif_photo(path, "Leica Camera AG")
        copy = self.copy_before(path)
        Image.new("RGB", (30, 50), BLUE).save(path)
        refresh_overwritten(self.connection, self.catalog, path, as_was=copy)
        self.assertEqual(self.metadata(path)["camera_make"], "Leica Camera AG")

    def test_the_record_says_what_the_shot_was_when_it_had_read_that_file(self) -> None:
        # More than the copy says: kept through an earlier overwrite.
        path = self.photo()
        self.imported(path)
        shot = {"capture_time": "2026-05-01T10:20:30.12", "capture_ids": {"serial": "0123"}, "camera_make": "Canon"}
        self.set_metadata(path, **shot)
        copy = self.copy_before(path)
        Image.new("RGB", (30, 50), BLUE).save(path)
        refresh_overwritten(self.connection, self.catalog, path, as_was=copy)
        stored = self.metadata(path)
        self.assertEqual({field: stored[field] for field in shot}, shot)

    def test_a_copy_that_is_gone_is_done_without(self) -> None:
        path = self.photo()
        self.imported(path)
        self.set_metadata(path, camera_make="Canon")
        Image.new("RGB", (30, 50), BLUE).save(path)
        refresh_overwritten(self.connection, self.catalog, path, as_was=self.root / "gone.jpg")
        self.assertEqual(self.metadata(path)["camera_make"], "Canon")

    def test_what_the_shot_was_stays_where_the_new_file_lost_it(self) -> None:
        path = self.photo()
        self.imported(path)
        shot = {
            "capture_time": "2026-05-01T10:20:30.12", "capture_ids": {"serial": "0123"}, "camera_make": "Canon",
            "camera_model": "EOS R5", "lens_model": "RF50mm", "iso": 100, "aperture": 1.8, "shutter_speed": 0.004,
            "gps_latitude": 37.33, "gps_longitude": -121.89,
        }
        self.set_metadata(path, **shot)
        self.overwrite(path)
        stored = self.metadata(path)
        self.assertEqual({field: stored[field] for field in shot}, shot)
        self.assertEqual((stored["width"], stored["height"]), (30, 50))

    def test_the_raw_pair_stays(self) -> None:
        raw, jpg = self.shoot / "DSC_0001.dng", self.shoot / "DSC_0001.JPG"
        shutil.copyfile(FIXTURES / "luna-morning.dng", raw)
        shutil.copyfile(FIXTURES / "luna-morning.jpg", jpg)
        self.assertEqual(resolve_image_batch(self.connection, [self.shoot])["raw_pairs_made"], 1)
        kept = self.tables()
        self.assertTrue(kept["raw_pairs"])
        # Another shape and no EXIF: nothing a match could go by but the name.
        self.overwrite(jpg, size=(40, 40))
        self.assertEqual(self.tables(), kept)

    def test_the_raw_source_stays_through_the_next_import(self) -> None:
        path = self.photo("IMG_0001.jpg")
        raw_id = self.raw_source(self.root / "RAW" / "IMG_0001.CR3")
        self.imported(path)
        registry = get_registry(self.connection, path)
        self.assertEqual((registry["raw_asset_id"], registry["match_status"]), (raw_id, "auto_bound"))
        kept = self.tables()
        self.assertTrue(kept["asset_links"])
        self.overwrite(path)
        self.assertEqual(self.tables(), kept)
        resolve_image_batch(self.connection, [path], refresh=True, skip_unchanged=True)
        self.assertEqual(get_registry(self.connection, path)["raw_asset_id"], raw_id)

    # ── what is not taken in ──
    def test_a_photo_removed_from_the_catalog_is_not_added(self) -> None:
        path = self.photo()
        kept = self.tables()
        self.assertEqual(self.overwrite(path), {"status": "not_in_catalog", "asset_id": None})
        self.assertEqual(self.tables(), kept)
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0], 0)

    def test_a_file_that_is_not_whole_leaves_the_record(self) -> None:
        path = self.photo()
        self.imported(path)
        before = self.asset(path)
        path.write_bytes(path.read_bytes()[:-40])
        with self.assertRaises(SourceNotReadyError):
            refresh_overwritten(self.connection, self.catalog, path)
        self.assertEqual(self.asset(path), before)

    def test_a_raw_is_refused(self) -> None:
        raw = self.shoot / "DSC_0001.dng"
        shutil.copyfile(FIXTURES / "luna-morning.dng", raw)
        resolve_image_batch(self.connection, [raw])
        with self.assertRaises(ValueError):
            refresh_overwritten(self.connection, self.catalog, raw)

    def test_the_command_takes_one_path(self) -> None:
        path = self.photo()
        self.imported(path)
        Image.new("RGB", (30, 50), BLUE).save(path)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["--catalog", str(self.catalog.root), "refresh-overwritten", "--path", str(path)])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out.getvalue())["asset_id"], self.asset(path)["asset_id"])

    def test_the_command_takes_the_file_as_it_was_and_waits_when_told_to(self) -> None:
        path = self.photo()
        self.imported(path)
        self.exif_photo(path, "Leica Camera AG")
        copy = self.copy_before(path)
        Image.new("RGB", (30, 50), BLUE).save(path)
        waits: list[int] = []

        def refresh(connection, *args, **kwargs):
            waits.append(connection.execute("PRAGMA busy_timeout").fetchone()[0])
            return refresh_overwritten(connection, *args, **kwargs)

        command = ["--catalog", str(self.catalog.root), "refresh-overwritten", "--path", str(path)]
        with mock.patch.object(cli, "refresh_overwritten", refresh), contextlib.redirect_stdout(io.StringIO()):
            cli.main([*command, "--as-was", str(copy)])
            cli.main([*command, "--as-was", str(copy), "--patient"])
        self.assertEqual(self.metadata(path)["camera_make"], "Leica Camera AG")
        # The resident sidecar answers everyone else after this: it doesn't wait.
        self.assertLess(waits[0], 10_000)
        self.assertEqual(waits[1], cli.JOB_BUSY_TIMEOUT_MS)


if __name__ == "__main__":
    unittest.main()
