from __future__ import annotations

import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageCms
from PIL.JpegImagePlugin import JpegImageFile

from media_workspace import cli, video
from media_workspace.catalog import ensure_catalog
from media_workspace.imaging import register_heif
from media_workspace.preview_service import (
    PreviewService,
    SourceNotReadyError,
    render_pillow_preview,
    transcode_to_jpeg,
)

GENERIC_CMYK = Path("/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc")
HEIC_FIXTURE = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "heic" / "iphone-style.heic"


class PreviewServiceTest(unittest.TestCase):
    def test_output_path_shards_into_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            output = service.output_path("raw_abcdef123456", "preview")
            self.assertEqual(output.parent, catalog.previews_dir / "ra")
            self.assertEqual(output.name, "raw_abcdef123456.jpg")

    @patch("media_workspace.preview_service.subprocess.run")
    def test_quicklook_render_moves_result_into_catalog(self, run_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "sample.CR3"
            source.write_bytes(b"raw")
            output = service.output_path("raw_abcdef123456", "preview")

            def side_effect(cmd, check, capture_output, text, timeout=None, creationflags=0):
                if cmd[0] == "qlmanage":
                    temp_dir_arg = Path(cmd[5])
                    Image.new("RGB", (64, 48), (120, 90, 60)).save(temp_dir_arg / f"{source.name}.png")
                elif cmd[0] == "sips":
                    Path(cmd[-2]).write_bytes(b"jpg")
                return None

            run_mock.side_effect = side_effect
            rendered = service._render_with_quicklook(source, output, 512)
            self.assertTrue(rendered.exists())
            self.assertEqual(rendered, output)

    # Concurrent renders of the same asset (editor quick-register + watched-import
    # batch, separate processes) must not corrupt the preview: each writes a temp
    # then atomically replaces the final path.
    @patch("media_workspace.preview_service.subprocess.run")
    def test_sips_render_writes_temp_then_atomically_replaces(self, run_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "src.jpg"
            source.write_bytes(b"jpg")
            output = service.output_path("img_abcdef123456", "preview")
            seen = {}

            def side_effect(cmd, check, capture_output, text, timeout=None, creationflags=0):
                out = Path(cmd[cmd.index("--out") + 1])
                seen["cmd"] = cmd
                seen["out"] = out
                Image.new("RGB", (800, 600), (200, 30, 30)).save(out, "JPEG")
                return None

            run_mock.side_effect = side_effect
            rendered = service._render_with_sips(source, output, 512)

            # sips renders at full size (no -Z: black for float TIFFs) to a
            # temp file, which Pillow scales into the catalog, so the final
            # preview is the same kind of file as every other.
            self.assertNotIn("-Z", seen["cmd"])
            self.assertNotEqual(seen["out"], output)
            self.assertFalse(seen["out"].exists())
            self.assertEqual(rendered, output)
            with Image.open(output) as preview:
                self.assertEqual(preview.size, (512, 384))
                self.assertEqual(preview.mode, "RGB")
            # No leftover temp files after the atomic replace.
            self.assertEqual([p.name for p in output.parent.iterdir()], [output.name])

    @patch("media_workspace.preview_service.subprocess.run")
    def test_failed_render_leaves_no_temp_and_no_output(self, run_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "src.jpg"
            source.write_bytes(b"jpg")
            output = service.output_path("img_abcdef123456", "preview")
            run_mock.side_effect = subprocess.CalledProcessError(1, "sips")

            with self.assertRaises(subprocess.CalledProcessError):
                service._render_with_sips(source, output, 512)
            # A failed render must not create the final file nor leak a temp.
            self.assertFalse(output.exists())
            self.assertEqual(list(output.parent.iterdir()), [])

    # Self-heal: a "ready" preview whose file went missing/empty must be treated
    # as needing a re-render (not trusted from the stale DB status).
    def test_preview_on_disk_flags_missing_or_empty(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            self.assertFalse(service._preview_on_disk("img_x0", "preview"))  # missing
            out = service.output_path("img_x0", "preview")
            out.write_bytes(b"")
            self.assertFalse(service._preview_on_disk("img_x0", "preview"))  # empty
            out.write_bytes(b"data")
            self.assertTrue(service._preview_on_disk("img_x0", "preview"))

    @patch("media_workspace.preview_service.subprocess.run")
    def test_incomplete_jpeg_never_replaces_existing_preview(self, run_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "lightroom-export.jpg"
            source.write_bytes(b"\xff\xd8partial-jpeg-without-eoi")
            output = service.output_path("img_abcdef123456", "preview")
            output.write_bytes(b"last-known-good")
            row = {
                "asset_id": "img_abcdef123456",
                "canonical_path": str(source),
                "width": 100,
                "height": 100,
            }

            with self.assertRaises(SourceNotReadyError):
                service.generate_for_row(row, "preview", force=True)

            run_mock.assert_not_called()
            self.assertEqual(output.read_bytes(), b"last-known-good")

    @patch("media_workspace.preview_service.render_pillow_preview")
    def test_source_change_during_render_discards_temp_preview(self, render_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "lightroom-export.jpg"
            source.write_bytes(b"\xff\xd8first-complete\xff\xd9")
            output = service.output_path("img_abcdef123456", "preview")
            output.write_bytes(b"last-known-good")
            row = {
                "asset_id": "img_abcdef123456",
                "canonical_path": str(source),
                "width": 100,
                "height": 100,
            }

            def side_effect(source_path, target, size):
                Path(target).write_bytes(b"new-preview")
                source.write_bytes(b"\xff\xd8second-complete-and-larger\xff\xd9")

            render_mock.side_effect = side_effect
            with self.assertRaises(SourceNotReadyError):
                service.generate_for_row(row, "preview", force=True)

            self.assertEqual(output.read_bytes(), b"last-known-good")
            self.assertEqual([p.name for p in output.parent.iterdir()], [output.name])


class PillowPreviewTest(unittest.TestCase):
    """Processed images render with Pillow on every platform (Windows has no
    sips), matching what sips -Z produced on macOS."""

    def render(self, source: Path, size: int = 512) -> Image.Image:
        target = source.with_name(f"preview-{source.stem}.jpg")
        render_pillow_preview(source, target, size)
        # A copy (info and EXIF included) so the file is closed before the
        # temp dir goes: Windows can't delete an open file.
        with Image.open(target) as image:
            return image.copy()

    def test_orientation_tag_and_icc_profile_carry_over_like_sips(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "portrait.jpg"
            exif = Image.Exif()
            exif[0x0112] = 6  # stored landscape, shown rotated 90 degrees
            icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
            Image.new("RGB", (1200, 800), (40, 90, 200)).save(source, exif=exif.tobytes(), icc_profile=icc)

            preview = self.render(source)
            self.assertEqual(preview.size, (512, 341), "pixels stay as stored; viewers rotate")
            self.assertEqual(preview.getexif().get(0x0112), 6)
            self.assertEqual(preview.info.get("icc_profile"), icc)

    def test_a_jpeg_is_decoded_at_the_smallest_scale_that_covers_the_preview(self) -> None:
        """By its long edge. By the short one, a 12 MP photo was decoded whole
        for its 2000 px preview, twice the work."""
        decoded = []
        draft = JpegImageFile.draft

        def watched(image, mode, size):
            result = draft(image, mode, size)
            decoded.append(image.size)
            return result

        cases = (  # the photo, what is decoded of it, the preview
            ((1100, 733), (550, 367), (512, 342)),
            ((733, 1100), (367, 550), (342, 512)),
            ((2200, 1467), (550, 367), (512, 342)),
            ((1024, 683), (512, 342), (512, 342)),
            ((1023, 1023), (1023, 1023), (512, 512)),  # half of it, rounded down, is a pixel short
            ((5000, 9), (625, 2), (512, 2)),
            ((512, 300), (512, 300), (512, 300)),
            ((300, 200), (300, 200), (300, 200)),
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "photo.jpg"
            for size, reduced, preview in cases:
                with self.subTest(size=size):
                    Image.new("RGB", size, (40, 90, 200)).save(source)
                    decoded.clear()
                    with patch.object(JpegImageFile, "draft", watched):
                        self.assertEqual(self.render(source).size, preview)
                    self.assertEqual(decoded, [reduced])

    def test_cmyk_never_keeps_a_cmyk_profile_on_an_rgb_preview(self) -> None:
        """A print export: the preview is RGB, so a CMYK profile can't ride along."""
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "print.jpg"
            Image.new("CMYK", (400, 300), (0, 255, 255, 0)).save(source, icc_profile=b"not a usable profile")
            preview = self.render(source)
            self.assertEqual(preview.mode, "RGB")
            self.assertIsNone(preview.info.get("icc_profile"))

    @unittest.skipUnless(GENERIC_CMYK.exists(), "needs macOS's Generic CMYK profile")
    def test_cmyk_is_colour_managed_like_colorsync(self) -> None:
        """C0 M100 Y100 K0 under Generic CMYK is (216, 35, 42) in sRGB through
        ColorSync (what sips and Preview show); a plain convert gives 254, 0, 0."""
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "print.jpg"
            Image.new("CMYK", (400, 300), (0, 255, 255, 0)).save(source, icc_profile=GENERIC_CMYK.read_bytes())
            preview = self.render(source)
            self.assertIsNone(preview.info.get("icc_profile"))
            for got, want in zip(preview.getpixel((200, 150)), (216, 35, 42), strict=True):
                self.assertAlmostEqual(got, want, delta=6)

    def test_transparency_flattens_onto_white_and_small_images_are_not_enlarged(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "logo.png"
            image = Image.new("RGBA", (300, 200), (0, 128, 0, 0))
            image.paste((255, 0, 0, 255), (100, 50, 200, 150))
            image.save(source)

            preview = self.render(source)
            self.assertEqual(preview.size, (300, 200))
            self.assertEqual(preview.mode, "RGB")
            corner = preview.getpixel((0, 0))
            centre = preview.getpixel((150, 100))
            self.assertTrue(all(c > 245 for c in corner), corner)
            self.assertGreater(centre[0], 200)
            self.assertLess(centre[1], 60)

    def test_float_and_thirty_two_bit_grey_stretch_to_a_visible_picture(self) -> None:
        """A 32-bit float TIFF (an HDR merge, a depth map) came out black and a
        32-bit integer one white: both were divided as 16-bit. Their own range
        maps to black..white (imagecodecs-samples gray_f4 / gray_u4, 2026-11-02)."""
        with tempfile.TemporaryDirectory() as temp_dir:
            ramp = [[x / 299 for x in range(300)] for _ in range(200)]
            for name, mode, scale in (("hdr.tif", "F", 1.0), ("depth.tif", "I", 2**31 - 1), ("counts.tif", "I", 40_000)):
                image = Image.new(mode, (300, 200))
                image.putdata([int(v * scale) if mode == "I" else v * scale for row in ramp for v in row])
                image.save(Path(temp_dir) / name)
                preview = self.render(Path(temp_dir) / name)
                self.assertEqual(preview.mode, "RGB", name)
                left, right = preview.getpixel((2, 100))[0], preview.getpixel((297, 100))[0]
                self.assertLess(left, 10, name)
                self.assertGreater(right, 245, name)
                self.assertTrue(110 < preview.getpixel((150, 100))[0] < 145, (name, preview.getpixel((150, 100))))

    def test_a_flat_float_image_is_mid_grey_not_black(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "flat.tif"
            Image.new("F", (40, 30), 0.25).save(source)
            preview = self.render(source)
            self.assertEqual(preview.getpixel((20, 15)), (128, 128, 128))

    def test_heic_decodes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            target = Path(temp_dir) / "heic-preview.jpg"
            render_pillow_preview(HEIC_FIXTURE, target, 256)
            # Closed before the temp dir goes: Windows can't delete an open file.
            with Image.open(target) as preview:
                self.assertEqual(max(preview.size), 256)
                self.assertEqual(preview.format, "JPEG")

    def test_heic_transcodes_to_a_full_size_jpeg(self) -> None:
        """What media:// serves in place of a HEIC original where there is no sips."""
        register_heif()
        with Image.open(HEIC_FIXTURE) as original:
            full_size = original.size
        with tempfile.TemporaryDirectory() as temp_dir:
            target = Path(temp_dir) / "original.jpg"
            transcode_to_jpeg(HEIC_FIXTURE, target)
            with Image.open(target) as jpeg:
                self.assertEqual(jpeg.format, "JPEG")
                self.assertEqual(jpeg.size, full_size)
                # Near-lossless (quality 95 scales the standard luminance table to
                # 2; the previews' 90 gives 3), the colour profile kept.
                self.assertLessEqual(jpeg.quantization[0][0], 2)
                self.assertTrue(jpeg.info.get("icc_profile"))
            self.assertEqual(sorted(p.name for p in Path(temp_dir).iterdir()), ["original.jpg"])

    def test_a_sixteen_bit_tiff_transcodes_to_an_rgb_jpeg_of_its_size(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "scan.tif"
            Image.new("I;16", (320, 200), 40_000).save(source)
            target = Path(temp_dir) / "scan.jpg"
            transcode_to_jpeg(source, target)
            with Image.open(target) as jpeg:
                self.assertEqual((jpeg.format, jpeg.mode, jpeg.size), ("JPEG", "RGB", (320, 200)))
                self.assertAlmostEqual(jpeg.getpixel((10, 10))[0], 40_000 // 257, delta=2)

    def test_transcode_image_needs_no_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = Path(temp_dir) / "never.afcatalog"
            target = Path(temp_dir) / "original.jpg"
            out = io.StringIO()
            with redirect_stdout(out):
                code = cli.main(["transcode-image", "--catalog", str(catalog), "--source", str(HEIC_FIXTURE), "--output", str(target)])
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out.getvalue()), {"output": str(target)})
            self.assertTrue(target.is_file())
            self.assertFalse(catalog.exists())

    def test_export_transcode_keeps_pixels_metadata_and_rejects_multiple_frames(self) -> None:
        register_heif()
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "pixels.png"

            def decode(source: Path) -> dict:
                out = io.StringIO()
                with redirect_stdout(out):
                    code = cli.main(["transcode-image", "--source", str(source), "--output", str(target),
                                     "--catalog", str(Path(folder) / "unused.afcatalog"), "--export-png"])
                self.assertEqual(code, 0)
                return json.loads(out.getvalue())

            multi = Path(folder) / "pages.tiff"
            Image.new("RGB", (4, 3)).save(multi, save_all=True, append_images=[Image.new("RGB", (4, 3), "red")])
            self.assertEqual(decode(multi), {"problem": "multiple"})
            self.assertFalse(target.exists())
            self.assertEqual(decode(HEIC_FIXTURE), {"output": str(target)})
            with Image.open(HEIC_FIXTURE) as source, Image.open(target) as image:
                self.assertEqual(image.format, "PNG")
                self.assertEqual(image.size, source.size)
                self.assertEqual(image.tobytes(), source.tobytes())
                self.assertEqual(image.getexif()[272], source.getexif()[272])
                self.assertEqual(image.info["icc_profile"], source.info["icc_profile"])

    def test_a_failed_transcode_leaves_nothing_behind(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "broken.heic"
            source.write_bytes(b"not an image")
            target = Path(temp_dir) / "out" / "original.jpg"
            target.parent.mkdir()
            with self.assertRaises(OSError):
                transcode_to_jpeg(source, target)
            self.assertEqual(list(target.parent.iterdir()), [])

    def test_sixteen_bit_greyscale_is_scaled_not_clipped(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "scan.png"
            Image.new("I;16", (64, 64), 32768).save(source)
            preview = self.render(source)
            self.assertAlmostEqual(preview.getpixel((10, 10))[0], 127, delta=2)

    @patch("media_workspace.preview_service.subprocess.run")
    def test_jpeg_previews_need_no_external_tool(self, run_mock) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "photo.jpg"
            Image.new("RGB", (3000, 2000), (200, 120, 40)).save(source)
            row = {"asset_id": "img_0123456789ab", "canonical_path": str(source), "width": 3000, "height": 2000}

            result = service.generate_for_row(row, "preview-hd", force=True)

            run_mock.assert_not_called()
            with Image.open(catalog.root / result.relative_path) as preview:
                self.assertEqual(preview.size, (2000, 1333))

    @patch("media_workspace.preview_service.has_image_io", return_value=True)
    @patch("media_workspace.preview_service.subprocess.run")
    def test_a_file_pillow_cannot_read_falls_back_to_sips_where_it_exists(self, run_mock, _which) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "layered.tif"
            source.write_bytes(b"not something Pillow can open")
            output = service.output_path("img_0123456789ab", "preview")

            def sips(cmd, check, capture_output, text, timeout=None, creationflags=0):
                Image.new("RGB", (64, 48), (10, 200, 10)).save(Path(cmd[cmd.index("--out") + 1]), "JPEG")

            run_mock.side_effect = sips
            rendered = service._render_image(source, output, 512)
            with Image.open(rendered) as preview:
                self.assertEqual(preview.size, (64, 48))
                self.assertGreater(preview.getpixel((32, 24))[1], 180)
            self.assertEqual(run_mock.call_args.args[0][0], "sips")

    @patch("media_workspace.preview_service.has_image_io", return_value=False)
    def test_without_sips_an_unreadable_file_fails_without_leftovers(self, _which) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            service = PreviewService(catalog)
            source = Path(temp_dir) / "layered.tif"
            source.write_bytes(b"not something Pillow can open")
            output = service.output_path("img_0123456789ab", "preview")
            with self.assertRaises(OSError):  # PIL.UnidentifiedImageError
                service._render_image(source, output, 512)
            self.assertEqual(list(output.parent.iterdir()), [])



class VideoPosterFallbackTest(unittest.TestCase):
    """A Mac's Quick Look is asked only for a video macOS can read: on any
    other `qlmanage -t` never returns. The helper and the commands are mocked."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.clip = self.root / "clip.mkv"
        self.clip.write_bytes(b"video")
        self.commands: list[str] = []

    def _thumbnail(self, exit_code: int) -> Path:
        """The thumbnail when video-tool's poster ends with `exit_code`."""

        def run(cmd, **_options):
            self.commands.append(cmd[0])
            if cmd[0] == "video-tool":
                return subprocess.CompletedProcess(cmd, exit_code, "", "failed to load tracks: Cannot Open\n")
            if cmd[0] == "qlmanage":
                Image.new("RGB", (64, 48), (120, 90, 60)).save(Path(cmd[5]) / f"{self.clip.name}.png")
            else:
                Image.new("RGB", (64, 48), (120, 90, 60)).save(cmd[cmd.index("--out") + 1], "JPEG")
            return subprocess.CompletedProcess(cmd, 0, "", "")

        catalog = ensure_catalog(self.root / "demo.afcatalog")
        row = {"asset_id": "vid_abcdef123456", "canonical_path": str(self.clip), "width": 640, "height": 480}
        with (
            patch("media_workspace.preview_service.has_image_io", return_value=True),
            patch.object(video, "tool_path", return_value="video-tool"),
            patch("subprocess.run", side_effect=run),
        ):
            return catalog.root / PreviewService(catalog).generate_for_row(row, "preview", force=True).relative_path

    def test_a_video_macos_cannot_read_fails_without_quick_look(self) -> None:
        with self.assertRaisesRegex(video.UnreadableVideoError, "clip.mkv: failed to load tracks"):
            self._thumbnail(65)
        self.assertEqual(self.commands, ["video-tool"])

    def test_a_frame_that_did_not_come_out_is_asked_of_quick_look(self) -> None:
        # An AV1 mp4 on macOS 26: it decodes, but the helper gets no frame.
        self.assertTrue(self._thumbnail(74).exists())
        self.assertEqual(self.commands, ["video-tool", "qlmanage", "sips"])

    def test_a_helper_that_hangs_or_will_not_start_is_no_verdict_on_the_video(self) -> None:
        for error in (subprocess.TimeoutExpired("video-tool", 60), OSError("won't start")):
            with (
                self.subTest(error=error),
                patch.object(video, "tool_path", return_value="video-tool"),
                patch("subprocess.run", side_effect=error),
            ):
                self.assertFalse(video.poster(self.clip, self.root / "poster.jpg"))


if __name__ == "__main__":
    unittest.main()
