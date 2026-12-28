"""JPEG XL through Pillow (media_workspace/jxl_image.py), decoded by macOS 14
and later; anywhere else an import leaves the files out."""
from __future__ import annotations

import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, UnidentifiedImageError

from media_workspace import formats, jxl_image
from media_workspace.imaging import decode_export_png
from media_workspace.platform_tools import macos_version
from media_workspace.preview_service import PreviewService, render_pillow_preview
from media_workspace.reverse_lookup import iter_image_files, new_skip_counts

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "formats"
TURNED = FIXTURES / "turned.jxl"
CLEAR = FIXTURES / "clear.jxl"
RED, GREEN, BLUE, YELLOW = (200, 40, 40), (40, 170, 60), (40, 70, 210), (210, 190, 50)


@unittest.skipUnless(macos_version() >= 14, "macOS decodes JPEG XL from version 14 on")
class JpegXlTest(unittest.TestCase):
    def assertCorners(self, image: Image.Image, *corners: tuple[int, int, int]) -> None:
        width, height = image.size
        points = [(x, y) for y in (height // 12, height * 11 // 12) for x in (width // 12, width * 11 // 12)]
        for point, expected in zip(points, corners, strict=True):
            found = image.convert("RGB").getpixel(point)
            self.assertTrue(all(abs(a - b) <= 6 for a, b in zip(found, expected, strict=True)), f"{point}: {found}, not {expected}")

    def test_the_picture_comes_upright_with_its_profile_and_exif(self) -> None:
        with Image.open(TURNED) as image:
            self.assertEqual((image.format, image.size, image.mode), ("JXL", (600, 900), "RGB"))
            self.assertCorners(image, BLUE, RED, YELLOW, GREEN)
            self.assertIn(b"D\0i\0s\0p\0l\0a\0y\0 \0P\0003", image.info["icc_profile"])
            exif = image.getexif()
            self.assertEqual((exif[0x010F], exif[0x0110]), ("AfterFrame", "Test camera"))
            self.assertEqual(exif.get_ifd(0x8769)[0x9003], "2026:12:20 08:30:00")
            # Not turned a second time, and nothing of how the TIFF was laid out.
            self.assertFalse({0x0112, 0x0100, 0x0111, 0x0117, 0x8773} & set(exif))

    def test_from_memory(self) -> None:
        with Image.open(io.BytesIO(TURNED.read_bytes())) as image:
            self.assertCorners(image, BLUE, RED, YELLOW, GREEN)

    def test_a_preview_puts_a_transparent_one_on_white(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            target = Path(temp_dir) / "preview.jpg"
            render_pillow_preview(CLEAR, target, 300)
            with Image.open(target) as preview:
                self.assertEqual(preview.size, (300, 200))
                self.assertGreater(min(preview.getpixel((150, 2))), 245)
                self.assertLess(max(preview.getpixel((150, 197))), 110)

    def test_an_export_gets_its_pixels_whole(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            target = Path(temp_dir) / "pixels.png"
            self.assertTrue(decode_export_png(TURNED, target))
            with Image.open(target) as png:
                self.assertEqual(png.size, (600, 900))
                self.assertCorners(png, BLUE, RED, YELLOW, GREEN)

    def test_a_file_cut_short_is_one_pillow_cannot_read(self) -> None:
        # sips makes an empty picture of the one and gives an error for the other.
        for whole in (CLEAR.read_bytes(), TURNED.read_bytes()):
            with self.assertRaises(UnidentifiedImageError):
                Image.open(io.BytesIO(whole[:1200]))

    def test_a_file_cut_short_gets_no_preview_rather_than_a_blank_one(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source, target = Path(temp_dir) / "cut.jxl", Path(temp_dir) / "preview.jpg"
            source.write_bytes(CLEAR.read_bytes()[:1200])
            with self.assertRaises(UnidentifiedImageError):
                PreviewService(Path(temp_dir))._render_image(source, target, 300)
            self.assertFalse(target.exists())


class WithoutADecoderTest(unittest.TestCase):
    def test_pillow_says_it_cannot_read_the_file(self) -> None:
        with patch.object(jxl_image, "has_image_io", return_value=False), self.assertRaises(UnidentifiedImageError):
            Image.open(TURNED)

    def test_an_import_counts_it_as_a_type_it_does_not_take(self) -> None:
        skipped = new_skip_counts()
        taken = formats.IMPORTABLE_EXTENSIONS - {".jxl"}
        with patch("media_workspace.reverse_lookup.MEDIA_EXTENSIONS", taken):
            self.assertEqual(list(iter_image_files([TURNED], skipped)), [])
        self.assertEqual(skipped["unsupported"], {".jxl": 1})


if __name__ == "__main__":
    unittest.main()
