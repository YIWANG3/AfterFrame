from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, init_db, set_catalog_path
from media_workspace.derived import (
    _crop_box,
    create_derived_crop,
    default_fonts,
    export_assets_to_dir,
    parse_ratio,
    register_image_file,
    render_text_overlay,
)


class ParseRatioTest(unittest.TestCase):
    def test_common_ratios(self) -> None:
        self.assertEqual(parse_ratio("4:3"), (4.0, 3.0))
        self.assertEqual(parse_ratio("16:9"), (16.0, 9.0))
        self.assertEqual(parse_ratio("1:1"), (1.0, 1.0))
        self.assertEqual(parse_ratio("3x4"), (3.0, 4.0))  # 'x' separator tolerated

    def test_rejects_junk(self) -> None:
        for bad in ("", "4", "4:3:2", "0:3", "-1:1", "a:b"):
            with self.assertRaises(ValueError):
                parse_ratio(bad)


class DefaultFontsTest(unittest.TestCase):
    """add_text with no --font-path: every platform needs a font it has."""

    def test_windows_looks_in_its_fonts_folder_chinese_first(self) -> None:
        fonts = default_fonts("win32", {"WINDIR": "D:\\Win"})
        self.assertEqual(fonts[0], "D:\\Win\\Fonts\\msyh.ttc")
        self.assertTrue(all(font.startswith("D:\\Win\\Fonts\\") for font in fonts))
        self.assertTrue(default_fonts("win32", {})[0].startswith("C:\\Windows\\Fonts\\"))

    def test_macos_keeps_its_chain(self) -> None:
        self.assertEqual(default_fonts("darwin")[0], "/System/Library/Fonts/PingFang.ttc")

    def test_text_renders_with_this_systems_default_font(self) -> None:
        if not any(Path(font).exists() for font in default_fonts()):
            self.skipTest("none of this platform's default fonts is installed")
        with tempfile.TemporaryDirectory() as tmp:
            src, dest = Path(tmp) / "in.jpg", Path(tmp) / "out.jpg"
            Image.new("RGB", (400, 300), "gray").save(src)
            info = render_text_overlay(src, dest, text="AfterFrame 后帧")
            self.assertTrue(dest.exists())
            left, top, right, bottom = info["text_box"]
            self.assertGreater(right - left, 0)
            self.assertGreater(bottom - top, 0)


class CropBoxTest(unittest.TestCase):
    def test_landscape_to_16_9_center(self) -> None:
        # 800x600 → 16:9 keeps full width, crops height to 450, centered
        box = _crop_box(800, 600, 16, 9, "center")
        self.assertEqual(box, (0, 75, 800, 525))

    def test_landscape_to_16_9_top(self) -> None:
        box = _crop_box(800, 600, 16, 9, "top")
        self.assertEqual(box, (0, 0, 800, 450))

    def test_portrait_to_square_gravity_left(self) -> None:
        # 600x800 → 1:1 keeps width (narrower side), so left/right gravity
        # is a no-op on x; box is full-width 600x600
        box = _crop_box(600, 800, 1, 1, "left")
        self.assertEqual(box, (0, 100, 600, 700))

    def test_exact_ratio_is_noop(self) -> None:
        self.assertEqual(_crop_box(1600, 900, 16, 9, "center"), (0, 0, 1600, 900))

    def test_wide_to_square_right(self) -> None:
        box = _crop_box(1000, 500, 1, 1, "right")
        self.assertEqual(box, (500, 0, 1000, 500))


def _write_jpeg(path: Path, width: int = 640, height: int = 480) -> None:
    Image.new("RGB", (width, height), (120, 90, 200)).save(path, quality=90)


class RegisterAndCropTest(unittest.TestCase):
    def test_register_then_derive_crop_joins_resource_set(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            source = root / "shot.jpg"
            _write_jpeg(source, 800, 600)

            registered = register_image_file(connection, catalog, source)
            self.assertTrue(registered["asset_id"])
            self.assertEqual(registered["match_status"], "unmatched")

            derived = create_derived_crop(connection, catalog, registered["asset_id"], "1:1")
            self.assertEqual((derived["width"], derived["height"]), (600, 600))
            self.assertTrue(Path(derived["image_path"]).exists())
            self.assertEqual(derived["source_asset_id"], registered["asset_id"])

            # Both assets share one resource set; the crop is a derived version
            rows = connection.execute(
                """
                SELECT rsi.asset_id, rsi.version_kind, rsi.set_id
                FROM resource_set_items rsi
                WHERE rsi.asset_id IN (?, ?)
                ORDER BY rsi.version_kind
                """,
                (registered["asset_id"], derived["asset_id"]),
            ).fetchall()
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["set_id"], rows[1]["set_id"])
            self.assertEqual(
                sorted(r["version_kind"] for r in rows), ["derived", "main"]
            )

            # Previews were generated for the derived asset. Rendering shells
            # out to macOS `sips` — on Linux CI there is no preview to assert,
            # so only the macOS runner covers this part.
            if shutil.which("sips"):
                preview = connection.execute(
                    "SELECT status FROM preview_entries WHERE asset_id = ? AND kind = 'preview'",
                    (derived["asset_id"],),
                ).fetchone()
                self.assertIsNotNone(preview)
            connection.close()

    def test_register_with_version_kind_override(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            source = root / "base.jpg"
            _write_jpeg(source)
            base = register_image_file(connection, catalog, source)

            repaint = root / "base_ai-repaint.jpg"
            _write_jpeg(repaint)
            payload = register_image_file(
                connection, catalog, repaint, origin_path=source, version_kind="ai_repaint"
            )
            row = connection.execute(
                "SELECT version_kind FROM resource_set_items WHERE asset_id = ?",
                (payload["asset_id"],),
            ).fetchone()
            self.assertEqual(row["version_kind"], "ai_repaint")
            self.assertEqual(base["asset_id"], base["asset_id"])
            connection.close()


class ExportAssetsTest(unittest.TestCase):
    def test_export_resize_and_transcode(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            source = root / "big.jpg"
            _write_jpeg(source, 2000, 1000)
            registered = register_image_file(connection, catalog, source)

            dest = root / "out"
            results = export_assets_to_dir(
                connection, [registered["asset_id"]], dest, max_edge=512, fmt="webp"
            )
            self.assertEqual(len(results), 1)
            self.assertNotIn("error", results[0])
            out = Path(results[0]["path"])
            self.assertEqual(out.suffix, ".webp")
            with Image.open(out) as im:
                self.assertEqual(max(im.size), 512)

            # Unknown asset id reports a per-item error instead of raising
            bad = export_assets_to_dir(connection, ["nope"], dest)
            self.assertIn("error", bad[0])
            connection.close()


if __name__ == "__main__":
    unittest.main()


RAW_FIXTURE = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"


class RawOriginTest(unittest.TestCase):
    """An export made from a RAW in the editor (or a split, or an AI repaint) is
    registered with the RAW as its origin. It used to come out unlinked: the
    RAW went into the export's resource set, the launch-time repair took it
    out again, and the registry never named it."""

    def setUp(self) -> None:
        from media_workspace.reverse_lookup import index_raw_file

        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.raw = self.root / "luna-morning.dng"
        shutil.copyfile(RAW_FIXTURE, self.raw)
        # Imported as a photo, the way a folder of RAWs lands in the gallery.
        self.raw_id = index_raw_file(self.connection, self.raw).image_asset_id
        self.export = self.root / "luna-morning_edited.jpg"
        _write_jpeg(self.export, 1024, 576)

    def test_the_raw_is_the_exports_source_and_stays_so(self) -> None:
        from media_workspace.config import Thresholds
        from media_workspace.db import get_image_asset_detail, get_resource_set_for_asset, remove_raw_from_resource_sets
        from media_workspace.reverse_lookup import resolve_image

        registered = register_image_file(self.connection, self.catalog, self.export, origin_path=self.raw)
        self.assertEqual(registered["raw_asset_id"], self.raw_id)
        self.assertEqual(registered["match_status"], "manual_confirmed")

        # What every launch runs: RAWs leave resource sets. The export still
        # heads a set of its own, and the RAW link lives on.
        remove_raw_from_resource_sets(self.connection)
        own_set = get_resource_set_for_asset(self.connection, registered["asset_id"])
        self.assertEqual(own_set["primary_asset_id"], registered["asset_id"])

        # A later import or watch re-resolves every file it sees.
        decision = resolve_image(self.connection, self.export, thresholds=Thresholds(), refresh=True)
        self.assertEqual((decision.status, decision.raw_asset_id), ("manual_confirmed", self.raw_id))

        detail = get_image_asset_detail(self.connection, registered["asset_id"])
        self.assertEqual(detail["raw_path"], str(self.raw.resolve()))

    def test_a_jpeg_origin_still_makes_a_version(self) -> None:
        from media_workspace.db import get_resource_set_for_asset

        origin = self.root / "shot.jpg"
        _write_jpeg(origin, 800, 600)
        first = register_image_file(self.connection, self.catalog, origin)
        edited = self.root / "shot_edited.jpg"
        _write_jpeg(edited, 600, 600)
        second = register_image_file(self.connection, self.catalog, edited, origin_path=origin)
        self.assertEqual(
            get_resource_set_for_asset(self.connection, second["asset_id"])["set_id"],
            get_resource_set_for_asset(self.connection, first["asset_id"])["set_id"],
        )


class RewrittenFileTest(unittest.TestCase):
    """An export can write over a file the catalog has (Split's or a batch
    collage's Replace): registering it again shows the new picture, not the
    previews of the old one, and puts it with the photo it is a version of."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.origin = self.root / "pano.jpg"
        _write_solid(self.origin, (40, 120, 200), 160, 40)
        self.origin_id = register_image_file(self.connection, self.catalog, self.origin)["asset_id"]
        self.panel = self.root / "pano_split_01.jpg"

    def _preview_colour(self, asset_id: str, kind: str = "preview") -> tuple[int, ...]:
        row = self.connection.execute(
            "SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = ?", (asset_id, kind)
        ).fetchone()
        with Image.open(self.catalog.root / row["relative_path"]) as preview:
            return preview.convert("RGB").resize((1, 1)).getpixel((0, 0))

    def _set_of(self, asset_id: str):
        from media_workspace.db import get_resource_set_for_asset

        return get_resource_set_for_asset(self.connection, asset_id)

    def _rewrite(self, path: Path, colour: tuple[int, int, int], width: int, height: int) -> None:
        before = path.stat().st_mtime_ns
        _write_solid(path, colour, width, height)
        # The same second on a coarse clock: a write is a later time.
        os.utime(path, ns=(before + 1_000_000_000, before + 1_000_000_000))

    def test_a_file_written_over_gets_previews_of_its_new_picture(self) -> None:
        _write_solid(self.panel, (255, 0, 255), 30, 10)
        first = register_image_file(self.connection, self.catalog, self.panel)
        self.assertGreater(self._preview_colour(first["asset_id"])[0], 200)
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        again = register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        self.assertEqual(again["asset_id"], first["asset_id"])
        for kind in ("preview", "preview-hd"):
            red, green, blue = self._preview_colour(again["asset_id"], kind)
            self.assertLess(red, 30, kind)
            self.assertGreater(green, 170, kind)

    def test_a_file_registered_again_unchanged_keeps_its_previews(self) -> None:
        _write_solid(self.panel, (255, 0, 255), 30, 10)
        first = register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        row = self.connection.execute(
            "SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = 'preview'", (first["asset_id"],)
        ).fetchone()
        preview = self.catalog.root / row["relative_path"]
        os.utime(preview, ns=(1_000_000_000, 1_000_000_000))
        register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        self.assertEqual(preview.stat().st_mtime_ns, 1_000_000_000)

    def test_an_unrelated_file_written_over_joins_the_photo_it_is_a_version_of(self) -> None:
        _write_solid(self.panel, (255, 0, 255), 30, 10)
        unrelated = register_image_file(self.connection, self.catalog, self.panel)["asset_id"]
        self.assertNotEqual(self._set_of(unrelated)["set_id"], self._set_of(self.origin_id)["set_id"])
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        moved = self._set_of(unrelated)
        self.assertEqual(moved["set_id"], self._set_of(self.origin_id)["set_id"])
        self.assertEqual((moved["role"], moved["version_kind"]), ("version", "derived"))
        # Its old set, of it alone, is gone.
        self.assertEqual(
            self.connection.execute(
                "SELECT COUNT(*) AS n FROM resource_sets WHERE primary_asset_id = ?", (unrelated,)
            ).fetchone()["n"],
            0,
        )

    def test_the_main_photo_of_other_versions_stays_with_them(self) -> None:
        _write_solid(self.panel, (255, 0, 255), 30, 10)
        main = register_image_file(self.connection, self.catalog, self.panel)["asset_id"]
        edited = self.root / "pano_split_01_edited.jpg"
        _write_solid(edited, (255, 0, 0), 30, 10)
        version = register_image_file(self.connection, self.catalog, edited, origin_path=self.panel)["asset_id"]
        own = self._set_of(main)["set_id"]
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        self.assertEqual(self._set_of(main)["set_id"], own)
        self.assertEqual(self._set_of(version)["set_id"], own)
        self.assertGreater(self._preview_colour(main)[1], 170)

    def test_a_collage_page_written_over_is_made_of_its_new_photos(self) -> None:
        others = []
        for i in range(3):
            photo = self.root / f"p{i}.jpg"
            _write_solid(photo, (10 * i, 10, 10), 20, 20)
            others.append(register_image_file(self.connection, self.catalog, photo)["asset_id"])
        page = self.root / "collage_01.jpg"
        _write_solid(page, (255, 0, 255), 30, 30)
        first = register_image_file(self.connection, self.catalog, page, collage_source_ids=[self.origin_id, others[0]])
        self._rewrite(page, (0, 200, 0), 40, 40)
        register_image_file(self.connection, self.catalog, page, collage_source_ids=[others[1], others[2]])
        sources = [
            row["child_asset_id"]
            for row in self.connection.execute(
                "SELECT child_asset_id FROM asset_links WHERE parent_asset_id = ? AND relation_type = 'collage_source' "
                "ORDER BY json_extract(recipe_json, '$.sort_order')",
                (first["asset_id"],),
            )
        ]
        self.assertEqual(sources, [others[1], others[2]])

    def _colours(self, asset_id: str) -> list[str]:
        return [
            row["hex"]
            for row in self.connection.execute("SELECT hex FROM asset_colors WHERE asset_id = ? ORDER BY rank", (asset_id,))
        ]

    def test_a_file_written_over_has_the_colours_of_its_new_picture(self) -> None:
        from media_workspace.preview_service import PreviewService

        _write_solid(self.panel, (255, 0, 255), 30, 10)
        unrelated = register_image_file(self.connection, self.catalog, self.panel)["asset_id"]
        # The colours pass, as after an import: it fills in only a photo without colours.
        PreviewService(self.catalog).generate_batch(self.connection, kind="preview", paths=[self.panel])
        before = self._colours(unrelated)
        self.assertTrue(before)
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        after = self._colours(unrelated)
        self.assertTrue(after)
        self.assertNotEqual(after, before)
        red, green, blue = (int(after[0][i : i + 2], 16) for i in (1, 3, 5))
        self.assertGreater(green, 150)
        self.assertLess(max(red, blue), 60)

    def test_a_file_written_over_is_left_for_the_look_alike_pass_to_measure_again(self) -> None:
        """Its hash and feature print are of the old picture. They are dropped,
        not measured here: that loads the look-alike index of the whole
        library, for each file of a set written over, on the lane the app's
        own requests wait on."""
        from unittest import mock

        from media_workspace.db.visual import VisualAnalyzer, list_assets_missing_visual
        from media_workspace.preview_service import PreviewService

        _write_solid(self.panel, (255, 0, 255), 30, 10)
        unrelated = register_image_file(self.connection, self.catalog, self.panel)["asset_id"]
        # The look-alike pass, as after an import: it measures a photo without measures.
        PreviewService(self.catalog).generate_batch(self.connection, kind="preview", paths=[self.panel])
        measured = "SELECT COUNT(*) AS n FROM asset_visual WHERE asset_id = ?"
        self.assertEqual(self.connection.execute(measured, (unrelated,)).fetchone()["n"], 1)
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        with mock.patch("media_workspace.preview_service.VisualAnalyzer", wraps=VisualAnalyzer) as analyzer:
            register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        analyzer.assert_not_called()
        self.assertEqual(self.connection.execute(measured, (unrelated,)).fetchone()["n"], 0)
        self.assertIn(unrelated, [row["asset_id"] for row in list_assets_missing_visual(self.connection, embedding_model=None)])
        # Its previews and colours are of the new picture all the same.
        self.assertGreater(self._preview_colour(unrelated)[1], 170)
        self.assertTrue(self._colours(unrelated))

    def test_a_file_an_auto_sync_folder_read_again_first_still_joins_the_photo(self) -> None:
        """An auto-sync folder's watcher hands a changed file to an auto
        import once it has been quiet for a while, which re-reads it and
        forces its previews (job_runner's force_paths). That can come before
        the export registers it, and the catalog has its new size and time by
        then. watched.refresh_paths, which does the same to the catalog,
        stands in for the import here."""
        from media_workspace.watched import refresh_paths

        _write_solid(self.panel, (255, 0, 255), 30, 10)
        unrelated = register_image_file(self.connection, self.catalog, self.panel)["asset_id"]
        self._rewrite(self.panel, (0, 200, 0), 40, 40)
        refresh_paths(self.connection, self.catalog, [self.panel])
        self.assertGreater(self._preview_colour(unrelated)[1], 170)
        register_image_file(self.connection, self.catalog, self.panel, origin_path=self.origin)
        self.assertEqual(self._set_of(unrelated)["set_id"], self._set_of(self.origin_id)["set_id"])
        self.assertGreater(self._preview_colour(unrelated)[1], 170)

        page = self.root / "collage_01.jpg"
        _write_solid(page, (255, 0, 255), 30, 30)
        first = register_image_file(self.connection, self.catalog, page, collage_source_ids=[self.origin_id])["asset_id"]
        self._rewrite(page, (0, 200, 0), 40, 40)
        refresh_paths(self.connection, self.catalog, [page])
        register_image_file(self.connection, self.catalog, page, collage_source_ids=[unrelated])
        sources = [
            row["child_asset_id"]
            for row in self.connection.execute(
                "SELECT child_asset_id FROM asset_links WHERE parent_asset_id = ? AND relation_type = 'collage_source'",
                (first,),
            )
        ]
        self.assertEqual(sources, [unrelated])


def _write_solid(path: Path, colour: tuple[int, int, int], width: int, height: int) -> None:
    Image.new("RGB", (width, height), colour).save(path, quality=95)
