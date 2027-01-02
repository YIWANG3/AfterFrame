"""The tones a RAW gets on Windows, as bright as the JPEG its camera embedded (raw_tone.py)."""

from __future__ import annotations

import io
import itertools
import tempfile
import unittest
import warnings
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

from media_workspace import raw_decode, raw_tone
from test_raw_decode import build_dng


def scene(width: int = 480, height: int = 320) -> np.ndarray:
    """Linear light with the levels of a photo: soft patches of colour, mostly dark."""
    noise = np.random.default_rng(7)
    patches = (noise.random((6, 9, 3)) * 255).astype(np.uint8)
    smooth = np.asarray(Image.fromarray(patches).resize((width, height), Image.Resampling.BICUBIC)) / 255
    fine = noise.random((height, width, 1)) * 0.1
    return np.clip(smooth**2.2 * 0.6 + fine * smooth, 0, 1)


def sixteen(light: np.ndarray) -> np.ndarray:
    return (light * 65535 + 0.5).astype(np.uint16)


def levels(light: np.ndarray) -> np.ndarray:
    return raw_tone._encoded(light)


def jpeg(picture: np.ndarray, size: tuple[int, int] | None = None, quality: int = 95, subsampling: int = 0, **options) -> bytes:
    out = io.BytesIO()
    image = Image.fromarray((np.clip(picture, 0, 1) * 255 + 0.5).astype(np.uint8))
    image.resize(size or image.size, Image.Resampling.LANCZOS).save(
        out, "JPEG", quality=quality, subsampling=subsampling, **options
    )
    return out.getvalue()


class RawToneTest(unittest.TestCase):
    def setUp(self) -> None:
        self.light = scene()
        self.average = self.by_average(self.light)

    def by_average(self, light: np.ndarray) -> np.ndarray:
        return np.interp(levels(light), raw_tone._STEPS, raw_tone.AVERAGE)

    def toned(self, embedded: bytes | None, light: np.ndarray | None = None) -> np.ndarray:
        pixels = sixteen(self.light if light is None else light)
        return raw_tone.toned(pixels, raw_tone.curve_like(pixels, embedded)) / 255

    def mean(self, picture: np.ndarray) -> float:
        """In levels of 255, as a JPEG has grey."""
        return float((picture @ raw_tone._GREY).mean()) * 255

    def off(self, picture: np.ndarray, expected: np.ndarray) -> float:
        """The mean difference, in levels of 255."""
        return float(np.abs(picture - expected).mean()) * 255

    def test_the_photo_is_as_bright_as_the_cameras_jpeg(self) -> None:
        # Brighter and darker than the average, harder and softer.
        cameras = {
            "brighter": self.by_average(self.light * 1.5),
            "darker": self.by_average(self.light / 1.5),
            "harder": np.interp(levels(self.light), [0, 0.1, 0.25, 0.5, 0.75, 1], [0, 0.07, 0.3, 0.72, 0.93, 1]),
            "softer": levels(4 * self.light / (1 + 3 * self.light)),
        }
        for name, seen in cameras.items():
            for size in ((480, 320), (160, 107)):
                with self.subTest(name, size=size):
                    toned = self.toned(jpeg(seen, size, quality=80, subsampling=2))
                    self.assertLess(abs(self.mean(toned) - self.mean(seen)), 1)
                    self.assertLess(self.off(toned, seen), 10)  # highlights are held back
                    self.assertLess(self.off(toned, seen), self.off(levels(self.light), seen) * 0.7)

    def test_a_photo_darker_than_the_average_isnt_grey(self) -> None:
        # Its JPEG is about as bright as the RAW is without a curve, and has more contrast.
        seen = raw_tone._brighter(self.average, -0.8)
        measured = levels(self.light)
        self.assertLess(abs(self.mean(seen) - self.mean(measured)), 15)
        self.assertLess(measured.std(), seen.std() * 0.85)
        toned = self.toned(jpeg(seen))
        self.assertAlmostEqual(toned.std() / seen.std(), 1, delta=0.03)
        self.assertLess(self.off(toned, seen), 2)

    def test_black_bars_dont_count(self) -> None:
        # A small 4:3 one of a 3:2 picture, as cameras embed it, and one of an upright photo.
        for turned in (False, True):
            light = self.light.swapaxes(0, 1) if turned else self.light
            seen = self.by_average(light)
            small = np.asarray(Image.open(io.BytesIO(jpeg(seen, (80, 120) if turned else (160, 107))))) / 255
            with_bars = np.zeros((120, 160, 3))
            left, top = (160 - small.shape[1]) // 2, (120 - small.shape[0]) // 2
            with_bars[top : top + small.shape[0], left : left + small.shape[1]] = small
            with self.subTest(turned=turned):
                self.assertGreater(self.mean(seen) - self.mean(with_bars), 8)
                self.assertLess(self.off(self.toned(jpeg(with_bars), light), seen), 2)
        # What is beside the middle of a JPEG of another shape and isn't black does count.
        wide = np.concatenate([np.ones((320, 80, 3)) * 0.9, self.average, np.ones((320, 80, 3)) * 0.9], 1)
        self.assertGreater(self.mean(self.toned(jpeg(wide))) - self.mean(self.average), 8)

    def test_what_a_filter_does_to_colour_and_contrast_stays_in_the_jpeg(self) -> None:
        grey = np.repeat((self.average @ raw_tone._GREY)[..., None], 3, -1)
        filters = {
            "black and white": grey,
            "sepia": np.clip(grey * [1.12, 0.95, 0.72], 0, 1),
            "hard": np.clip((grey - 0.5) * 3 + 0.5, 0, 1),
            "faded": 0.15 + 0.7 * self.average,
        }
        light = self.light.copy()
        light[100:200, 200:300] = np.linspace(0.05, 0.4, 100)[None, :, None]
        for name, picture in filters.items():
            with self.subTest(name):
                toned = self.toned(jpeg(picture), light)
                self.assertEqual(np.ptp(toned[100:200, 200:300], 2).max(), 0)
                self.assertGreater(toned.std(), self.by_average(light).std() * 0.85)
                self.assertLess(self.off(toned, self.by_average(light)), 30)

    def test_a_jpeg_of_something_else_changes_little(self) -> None:
        noise = np.random.default_rng(5).random((320, 480, 3)) * 0.02
        night, lit = np.full((320, 480, 3), 0.001), (slice(100, 110), slice(200, 210))
        night[lit] = 0.3
        for name, light in (("photo", self.light), ("night", night), ("high key", 0.5 + self.light / 2)):
            least, most = (raw_tone._brighter(self.by_average(light), times) for times in (-1, 1))
            darkest = min(self.mean(levels(light)), self.mean(self.by_average(light)))
            for picture in (noise, 1 - noise, self.average[::-1], noise[:1, :2]):
                with self.subTest(name, mean=picture.mean()):
                    toned = self.toned(jpeg(picture), light)
                    self.assertGreater((toned - least).min() * 255, -1)
                    self.assertLess((toned - most).max() * 255, 1)
                    # Not darker than it was without a curve, if that isn't what the average does.
                    self.assertGreater(self.mean(toned), darkest - 1.5)

    def test_a_dark_jpeg_makes_no_photo_darker_than_it_was(self) -> None:
        black = jpeg(np.random.default_rng(5).random((320, 480, 3)) * 0.02)
        dim, night = 0.03 + self.light * 0.05, self.light * 0.01
        self.assertLess(self.mean(raw_tone._brighter(self.by_average(dim), -1)), self.mean(levels(dim)) - 10)
        self.assertAlmostEqual(self.mean(self.toned(black, dim)), self.mean(levels(dim)), delta=1)
        # But for a night, which cameras show darker.
        self.assertLess(self.mean(self.by_average(night)), self.mean(levels(night)) - 3)
        self.assertAlmostEqual(self.mean(self.toned(black, night)), self.mean(self.by_average(night)), delta=1)

    def test_without_a_picture_to_go_by_the_curve_is_the_average(self) -> None:
        black = np.zeros((32, 48, 3))
        for embedded in (None, b"", b"not a picture", jpeg(self.average)[:400], jpeg(black), jpeg(black + 1), jpeg(black[:1, :1] + 0.6)):
            np.testing.assert_array_equal(raw_tone.curve_like(sixteen(self.light), embedded), raw_tone.AVERAGE)

    def test_photos_taken_one_after_the_other_look_alike(self) -> None:
        # From a night to a day, a tenth of a stop at a time; the camera shows each brighter than the average.
        before = None
        for stops in np.arange(-7, 1, 0.1):
            light = self.light * 2**stops
            curve = raw_tone.curve_like(sixteen(light), jpeg(self.by_average(light * 1.4), (160, 107)))
            if before is not None:
                self.assertLess(np.abs(curve - before).max() * 255, 12)
            before = curve

    def test_a_pattern_as_fine_as_the_pixels_is_counted_as_it_is(self) -> None:
        for period in (2, 8, 24):
            x = np.arange(12288)
            light = np.broadcast_to(np.where(x % period < period / 2, 0.5, 0.002)[None, :, None], (256, 12288, 3))
            seen = raw_tone._brighter(self.by_average(light), -0.5)
            with self.subTest(period=period):
                self.assertLess(self.off(self.toned(jpeg(seen), light), seen), 2)

    def test_black_and_white_stay_and_nothing_turns_back(self) -> None:
        average = np.linspace(0.1, 0.99, 90)
        for times in np.linspace(-raw_tone._MOST, raw_tone._MOST, 41):
            curve = raw_tone._brighter(raw_tone.AVERAGE, times)
            self.assertGreater(np.diff(curve).min(), 0)
            # But for what is nearly black, every part keeps four tenths of the contrast
            # it has with the average curve.
            self.assertGreater((np.diff(raw_tone._brighter(average, times)) / np.diff(average)).min(), 0.4)
            self.assertLess(curve[0], 0.001)
            self.assertGreater(curve[-1], 0.999)
            self.assertLess(curve[-2], 0.9999)

    def test_pictures_of_any_size_can_be_compared(self) -> None:
        for (width, height), (wide, high) in itertools.product(((1, 1), (3, 200), (64, 48), (4000, 3)), ((2, 1), (160, 120), (2, 900))):
            pixels = np.random.default_rng(1).integers(0, 65535, (height, width, 3), np.uint16)
            with self.subTest(raw=(width, height), jpeg=(wide, high)):
                with warnings.catch_warnings():
                    warnings.simplefilter("error")  # the mean of nothing
                    curve = raw_tone._curve(pixels, jpeg(np.random.default_rng(2).random((high, wide, 3))))
                self.assertGreater(np.diff(curve).min(), 0)
                self.assertGreaterEqual(curve[16], raw_tone._brighter(raw_tone.AVERAGE, -raw_tone._MOST)[16])

    def test_a_jpeg_too_narrow_to_have_bars_makes_no_photo_darker_than_it_was(self) -> None:
        light = np.broadcast_to(np.linspace(0.024, 0.046, 480)[None, :, None], (320, 480, 3))
        toned = self.toned(jpeg(np.array([0.4, 0.6])[:, None, None] * np.ones(3)), light)
        self.assertGreater(self.mean(toned), self.mean(levels(light)))


class DecodeTest(unittest.TestCase):
    """decode() with a DNG that embeds no preview."""

    def decoded(self, windows: bool) -> np.ndarray:
        with tempfile.TemporaryDirectory() as folder, patch.object(raw_decode, "IS_WINDOWS", windows):
            source, target = Path(folder) / "a.dng", Path(folder) / "a.jpg"
            source.write_bytes(build_dng(64, 48, orientation=6, crop=(8, 4, 48, 40)))
            with patch.object(raw_tone, "curve_like", wraps=raw_tone.curve_like) as curve_like:
                raw_decode.decode(source, target, 65535, full=True)
            if windows:  # what a crop leaves out isn't in the JPEG
                self.assertEqual(curve_like.call_args.args[0].shape, (40, 48, 3))
            else:
                curve_like.assert_not_called()
            with Image.open(target) as image:
                self.assertEqual(image.size, (48, 40))
                self.assertEqual(image.getexif()[0x0112], 6)
                return np.asarray(image.convert("RGB")).astype(int)

    def test_windows_gets_the_tones_and_the_others_what_they_had(self) -> None:
        as_measured, toned = self.decoded(False), self.decoded(True)
        for place in ((8, 8), (8, 40), (32, 8), (32, 40)):  # the top half is red, the bottom blue
            expected = np.interp(as_measured[place] / 255, raw_tone._STEPS, raw_tone.AVERAGE) * 255
            np.testing.assert_allclose(toned[place], expected, atol=6)
        self.assertGreater(toned.mean() - as_measured.mean(), 2)

    def test_the_cameras_picture_reaches_the_curve(self) -> None:
        shown = raw_decode.EmbeddedPreview(jpeg(scene(96, 64)), 96, 64, 1)
        with tempfile.TemporaryDirectory() as folder, patch.object(raw_decode, "IS_WINDOWS", True), \
                patch.object(raw_decode, "embedded_preview", return_value=shown), \
                patch.object(raw_tone, "curve_like", wraps=raw_tone.curve_like) as curve_like:
            source = Path(folder) / "a.dng"
            source.write_bytes(build_dng(64, 48))
            raw_decode.decode(source, source.with_suffix(".jpg"), 65535, full=True)
        self.assertEqual(curve_like.call_args.args[1:], (shown.data,))

    def test_a_preview_that_cant_be_read_leaves_the_decode_as_it_is_without_one(self) -> None:
        without = self.decoded(True)
        with patch.object(raw_decode, "embedded_preview", side_effect=TypeError("Cannot handle this data type: (1, 1, 1), |u1")):
            np.testing.assert_array_equal(self.decoded(True), without)


if __name__ == "__main__":
    unittest.main()
