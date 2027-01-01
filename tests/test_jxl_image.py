"""JPEG XL through Pillow (media_workspace/jxl_image.py), decoded by macOS 14
and later and by FFmpeg on Windows; anywhere else an import leaves the files out."""
from __future__ import annotations

import io
import os
import struct
import tempfile
import time
import unittest
from pathlib import Path
from typing import BinaryIO
from unittest.mock import patch

from PIL import Image, ImageCms, UnidentifiedImageError
from PIL.PngImagePlugin import PngInfo

from media_workspace import ffmpeg_video, formats, jxl_image
from media_workspace.color_profiles import adobe_rgb_icc
from media_workspace.imaging import decode_export_png
from media_workspace.platform_tools import IS_WINDOWS, macos_version
from media_workspace.preview_service import PreviewService, render_pillow_preview
from media_workspace.reverse_lookup import iter_image_files, new_skip_counts

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "formats"
TURNED = FIXTURES / "turned.jxl"
CLEAR = FIXTURES / "clear.jxl"
MOVING = FIXTURES / "moving.jxl"
HDR = FIXTURES / "hdr.jxl"
RED, GREEN, BLUE, YELLOW = (200, 40, 40), (40, 170, 60), (40, 70, 210), (210, 190, 50)
DECODED_HERE = macos_version() >= 14 or (IS_WINDOWS and ffmpeg_video.find_tools() is not None)


def in_srgb(image: Image.Image) -> Image.Image:
    """`image` by the profile it has; without one it is sRGB."""
    if "icc_profile" not in image.info:
        return image.convert("RGB")
    profile = ImageCms.ImageCmsProfile(io.BytesIO(image.info["icc_profile"]))
    return ImageCms.profileToProfile(image, profile, ImageCms.createProfile("sRGB"), outputMode="RGB")


@unittest.skipUnless(DECODED_HERE, "nothing decodes JPEG XL here")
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
            # Its profile is Display P3's: these are its colours in sRGB.
            self.assertCorners(in_srgb(image), (29, 71, 218), (218, 0, 26), (214, 189, 0), (0, 173, 36))
            exif = image.getexif()
            self.assertEqual((exif[0x010F], exif[0x0110]), ("AfterFrame", "Test camera"))
            self.assertEqual(exif.get_ifd(0x8769)[0x9003], "2026:12:20 08:30:00")
            # Not turned a second time, and nothing of how the TIFF was laid out.
            # (FFmpeg puts the size of the picture in.)
            self.assertFalse({0x0112, 0x0111, 0x0117, 0x8773, *([] if IS_WINDOWS else [0x0100])} & set(exif))

    @unittest.skipUnless(IS_WINDOWS, "FFmpeg hands the EXIF over as it is")
    def test_an_artist_in_any_script(self) -> None:
        artist = "林晓".encode() + b"\0"
        tiff = struct.pack("<2sHI", b"II", 42, 8) + struct.pack("<HHHIII", 1, 0x013B, 2, len(artist), 26, 0) + artist
        whole = TURNED.read_bytes()
        at = whole.index(b"Exif") - 4
        size = struct.unpack(">I", whole[at : at + 4])[0]
        box = struct.pack(">I4sI", 12 + len(tiff), b"Exif", 0) + tiff
        with Image.open(io.BytesIO(whole[:at] + box + whole[at + size :])) as image:
            self.assertIn(artist, image.info["exif"])

    def test_a_name_that_looks_like_a_numbered_series(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "林 %03d.jxl"
            source.write_bytes(TURNED.read_bytes())
            with Image.open(source) as image:
                self.assertCorners(image, BLUE, RED, YELLOW, GREEN)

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
        # sips makes an empty picture of the one and gives an error for the
        # other; FFmpeg waits for the rest unless it is told not to.
        started = time.monotonic()
        for whole in (CLEAR.read_bytes(), TURNED.read_bytes()):
            with self.assertRaises(UnidentifiedImageError):
                Image.open(io.BytesIO(whole[:1200]))
        self.assertLess(time.monotonic() - started, jxl_image._TIMEOUT_SECONDS / 2)

    def test_an_animation_gives_its_first_picture(self) -> None:
        with Image.open(MOVING) as image:  # a red one, then blue ones
            self.assertEqual(image.size, (120, 80))
            self.assertCorners(image, *[(253, 1, 3)] * 4)

    @unittest.skipUnless(IS_WINDOWS, "macOS hands it over as HDR")
    def test_an_hdr_one_keeps_its_middle_tones(self) -> None:
        # PQ in BT.2020, four bands: 18 % grey, a red, white at 203 cd/m², and 1000.
        with Image.open(HDR) as image:
            self.assertNotIn("icc_profile", image.info)
            for x, expected in ((15, (118, 118, 118)), (45, (197, 39, 39)), (75, (223, 223, 223)), (105, (249, 249, 249))):
                found = image.getpixel((x, 40))
                self.assertTrue(all(abs(a - b) <= 6 for a, b in zip(found, expected, strict=True)), f"{x}: {found}, not {expected}")

    def test_a_file_cut_short_gets_no_preview_rather_than_a_blank_one(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source, target = Path(temp_dir) / "cut.jxl", Path(temp_dir) / "preview.jpg"
            source.write_bytes(CLEAR.read_bytes()[:1200])
            with self.assertRaises(UnidentifiedImageError):
                PreviewService(Path(temp_dir))._render_image(source, target, 300)
            self.assertFalse(target.exists())


def _png(mode: str, colour: int | tuple[int, ...], coded: tuple[int, int] | None, icc_profile: bytes | None = None) -> bytes:
    """A PNG as FFmpeg writes one: its colour space as a cICP chunk (H.273's
    primaries and transfer) and a cHRM one, here Display P3's."""
    chunks = PngInfo()
    if coded:
        chunks.add(b"cICP", bytes([*coded, 0, 1]))
        chunks.add(b"cHRM", struct.pack(">8I", *(round(value * 100000) for value in (0.3127, 0.3290, 0.680, 0.320, 0.265, 0.690, 0.150, 0.060))))
    out = io.BytesIO()
    Image.new(mode, (4, 4), colour).save(out, "PNG", pnginfo=chunks, icc_profile=icc_profile)
    return out.getvalue()


class ThroughFfmpegTest(unittest.TestCase):
    """What becomes of the PNG FFmpeg hands over, on any system."""

    def opened(self, *pngs: bytes) -> tuple[Image.Image, list[str]]:
        with patch.object(jxl_image, "IS_WINDOWS", True), \
                patch.object(ffmpeg_video, "still_png", side_effect=pngs) as still_png:
            with Image.open(TURNED) as image:
                image.load()
        return image, [call.args[2] for call in still_png.call_args_list]

    def test_a_colour_space_it_only_names_becomes_a_profile(self) -> None:
        image, _chains = self.opened(_png("RGB", RED, (12, 13)))
        found = in_srgb(image).getpixel((0, 0))
        self.assertTrue(all(abs(a - b) <= 2 for a, b in zip(found, (218, 0, 26), strict=True)), found)

    def test_the_profile_of_the_file_goes_before_a_name(self) -> None:
        image, _chains = self.opened(_png("RGB", RED, (12, 13), adobe_rgb_icc()))
        self.assertEqual(image.info["icc_profile"], adobe_rgb_icc())

    def test_it_gets_the_file_itself_and_a_copy_only_from_memory(self) -> None:
        # A copy of a photo would stay behind when the sidecar is killed.
        whole, seen = TURNED.read_bytes(), []

        def still_png(file: BinaryIO, *_args: object) -> bytes:
            os.lseek(file.fileno(), 0, os.SEEK_SET)
            seen.append((file.name, os.read(file.fileno(), len(whole) + 1)))
            return _png("RGB", RED, None)

        with patch.object(jxl_image, "IS_WINDOWS", True), patch.object(ffmpeg_video, "still_png", side_effect=still_png):
            for source in (TURNED, io.BytesIO(whole)):
                with Image.open(source) as image:
                    self.assertEqual(image.getpixel((0, 0)), RED)
        self.assertEqual([content for _name, content in seen], [whole] * 2)
        self.assertEqual(seen[0][0], str(TURNED))

    def test_srgb_and_grey_get_no_profile(self) -> None:
        for png in (_png("RGB", RED, None), _png("RGBA", (*RED, 90), None), _png("L", 90, (2, 13)), _png("LA", (90, 20), (2, 13))):
            image, chains = self.opened(png)
            self.assertNotIn("icc_profile", image.info)
            with Image.open(io.BytesIO(png)) as handed_over:
                self.assertEqual(image.mode, handed_over.mode)
            self.assertEqual(len(chains), 1)

    def test_a_grey_one_goes_by_its_curve(self) -> None:
        for png, expected in ((_png("L", 128, (2, 5)), 106), (_png("LA", (128, 77), (2, 5)), (106, 77))):
            image, _chains = self.opened(png)
            self.assertEqual(image.getpixel((0, 0)), expected)

    def test_hdr_is_tone_mapped_and_linear_light_gets_a_curve(self) -> None:
        for coded, tone_mapped in (((9, 16), True), ((9, 18), True), ((9, 8), False)):
            image, chains = self.opened(_png("RGB", RED, coded), _png("RGB", BLUE, None))
            self.assertEqual(image.getpixel((0, 0)), BLUE)
            self.assertEqual(["tonemap" in chain for chain in chains], [False, tone_mapped])


class WithoutADecoderTest(unittest.TestCase):
    def test_pillow_says_it_cannot_read_the_file(self) -> None:
        for windows in (True, False):
            with patch.object(jxl_image, "IS_WINDOWS", windows), patch.object(jxl_image, "has_image_io", return_value=False), \
                    patch.object(ffmpeg_video, "find_tools", return_value=None) as find_tools, \
                    self.assertRaises(UnidentifiedImageError):
                Image.open(TURNED)
            self.assertEqual(find_tools.called, windows)  # an FFmpeg on a Mac is not asked

    def test_an_import_counts_it_as_a_type_it_does_not_take(self) -> None:
        skipped = new_skip_counts()
        taken = formats.IMPORTABLE_EXTENSIONS - {".jxl"}
        with patch("media_workspace.reverse_lookup.MEDIA_EXTENSIONS", taken):
            self.assertEqual(list(iter_image_files([TURNED], skipped)), [])
        self.assertEqual(skipped["unsupported"], {".jxl": 1})


if __name__ == "__main__":
    unittest.main()
