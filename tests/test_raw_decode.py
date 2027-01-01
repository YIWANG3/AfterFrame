from __future__ import annotations

import json
import struct
import subprocess
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import rawpy
from PIL import Image, ImageCms

from media_workspace import raw_decode
from media_workspace.catalog import ensure_catalog
from media_workspace.color_profiles import adobe_rgb_icc
from media_workspace.db import connect, init_db
from media_workspace.preview_service import BlackRenderError, PreviewService, _image_io_opens, _reject_black
from media_workspace.reverse_lookup import index_raw_file

# A DNG whose raw data is JPEG XL, which LibRaw can't decode without Adobe's
# DNG SDK; the preview the camera embedded is plain JPEG.
JXL_DNG = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"

_TYPE_SIZES = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8}


def _encode(kind: int, values) -> bytes:
    if kind == 2:
        return values.encode() + b"\x00"
    if kind == 1:
        return bytes(values)
    if kind == 3:
        return b"".join(struct.pack("<H", value) for value in values)
    if kind == 4:
        return b"".join(struct.pack("<I", value) for value in values)
    return b"".join(struct.pack("<ii" if kind == 10 else "<II", *value) for value in values)


def build_dng(width: int = 64, height: int = 48, orientation: int = 1, crop: tuple[int, int, int, int] | None = None) -> bytes:
    """A minimal uncompressed 16-bit RGGB DNG that LibRaw decodes: red in the
    top half, blue in the bottom. `crop` is DefaultCropOrigin + DefaultCropSize
    as (x, y, width, height)."""
    pixels = bytearray()
    for y in range(height):
        top = y < height // 2
        for x in range(width):
            site = (y % 2) * 2 + (x % 2)  # R, G, G, B
            pixels += struct.pack("<H", (52000 if top else 4000, 9000, 9000, 4000 if top else 52000)[site])
    tags: dict[int, tuple[int, object]] = {
        0x00FE: (4, [0]),  # NewSubfileType: the main image
        0x0100: (4, [width]),
        0x0101: (4, [height]),
        0x0102: (3, [16]),
        0x0103: (3, [1]),  # uncompressed
        0x0106: (3, [32803]),  # CFA
        0x010F: (2, "AfterFrame"),
        0x0110: (2, "Test DNG"),
        0x0111: (4, [0]),  # StripOffsets, filled in below
        0x0112: (3, [orientation]),
        0x0115: (3, [1]),
        0x0116: (4, [height]),
        0x0117: (4, [len(pixels)]),
        0x011C: (3, [1]),
        0x828D: (3, [2, 2]),  # CFARepeatPatternDim
        0x828E: (1, [0, 1, 1, 2]),  # CFAPattern: RGGB
        0xC612: (1, [1, 4, 0, 0]),  # DNGVersion
        0xC614: (2, "AfterFrame Test DNG"),
        0xC61D: (4, [65535]),  # WhiteLevel
        0xC621: (10, [(1, 1), (0, 1), (0, 1), (0, 1), (1, 1), (0, 1), (0, 1), (0, 1), (1, 1)]),  # ColorMatrix1
        0xC628: (5, [(1, 1), (1, 1), (1, 1)]),  # AsShotNeutral
    }
    if crop:
        tags[0xC61F] = (5, [(crop[0], 1), (crop[1], 1)])
        tags[0xC620] = (5, [(crop[2], 1), (crop[3], 1)])
    entries = sorted(tags.items())
    data_at = 8 + 2 + 12 * len(entries) + 4
    extra = bytearray()
    offsets = {}
    for tag, (kind, values) in entries:
        payload = _encode(kind, values)
        if len(payload) > 4:
            offsets[tag] = data_at + len(extra)
            extra += payload + b"\x00" * (len(payload) % 2)
    pixels_at = data_at + len(extra)
    out = bytearray(b"II*\x00" + struct.pack("<IH", 8, len(entries)))
    for tag, (kind, values) in entries:
        payload = struct.pack("<I", pixels_at) if tag == 0x0111 else _encode(kind, values)
        count = len(payload) if kind in (1, 2) else len(payload) // _TYPE_SIZES[kind]
        field = payload.ljust(4, b"\x00") if len(payload) <= 4 else struct.pack("<I", offsets[tag])
        out += struct.pack("<HHI", tag, kind, count) + field
    return bytes(out + struct.pack("<I", 0) + extra + pixels)


def _jpeg(size: tuple[int, int], colour: tuple[int, int, int]) -> bytes:
    out = BytesIO()
    Image.new("RGB", size, colour).save(out, "JPEG")
    return out.getvalue()


def build_unknown_arw(order: str = "<", orientation: int = 6, raw_data: bytes = b"\x5a" * 4096, raw_compression: int = 32766) -> tuple[bytes, bytes]:
    """A RAW laid out like the ARW of a Sony too new for LibRaw (the A7 V):
    IFD0 points at a 160×120 JPEG thumbnail (JPEGInterchangeFormat) and a
    SubIFD holding the raw data; the next IFD holds a 640×480 JPEG preview as
    its one strip. Returns the file and that preview."""
    preview = _jpeg((640, 480), (200, 60, 30))
    blobs = {"make": b"SONY\x00", "model": b"ILCE-7M5\x00", "thumb": _jpeg((160, 120), (200, 200, 200)), "preview": preview, "raw": raw_data}
    # (tag, kind, value): an int, ("at", blob) for its offset, ("len", blob).
    ifds: list[list[tuple[int, int, object]]] = [
        [(0x00FE, 4, 1), (0x0103, 3, 6), (0x010F, 2, "make"), (0x0110, 2, "model"), (0x0112, 3, orientation),
         (0x014A, 4, ("ifd", 2)), (0x0201, 4, ("at", "thumb")), (0x0202, 4, ("len", "thumb"))],
        [(0x00FE, 4, 1), (0x0100, 3, 640), (0x0101, 3, 480), (0x0103, 3, 7), (0x0111, 4, ("at", "preview")), (0x0117, 4, ("len", "preview"))],
        [(0x00FE, 4, 0), (0x0100, 3, 7040), (0x0101, 3, 4688), (0x0103, 3, raw_compression), (0x0111, 4, ("at", "raw")), (0x0117, 4, ("len", "raw"))],
    ]
    ifd_at = [8]
    for entries in ifds[:-1]:
        ifd_at.append(ifd_at[-1] + 2 + 12 * len(entries) + 4)
    blob_at, cursor = {}, ifd_at[-1] + 2 + 12 * len(ifds[-1]) + 4
    for name, blob in blobs.items():
        blob_at[name] = cursor
        cursor += len(blob) + len(blob) % 2
    out = bytearray(b"II*\x00" if order == "<" else b"MM\x00*") + struct.pack(order + "I", 8)
    for index, entries in enumerate(ifds):
        out += struct.pack(order + "H", len(entries))
        for tag, kind, value in entries:
            if kind == 2:
                field = struct.pack(order + "HHII", tag, kind, len(blobs[value]), blob_at[value])
            else:
                if isinstance(value, tuple):
                    value = {"at": lambda name: blob_at[name], "len": lambda name: len(blobs[name]), "ifd": lambda i: ifd_at[i]}[value[0]](value[1])
                inline = struct.pack(order + "H", value).ljust(4, b"\x00") if kind == 3 else struct.pack(order + "I", value)
                field = struct.pack(order + "HHI", tag, kind, 1) + inline
            out += field
        out += struct.pack(order + "I", ifd_at[1] if index == 0 else 0)
    for blob in blobs.values():
        out += blob + b"\x00" * (len(blob) % 2)
    return bytes(out), preview


class _FakeRaw:
    """rawpy.imread's result, for previews no fixture here carries."""

    def __init__(self, thumb, width: int = 1440, height: int = 1080, flip: int = 0) -> None:
        self.sizes = SimpleNamespace(crop_width=0, crop_height=0, width=width, height=height, flip=flip)
        self._thumb = thumb

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def extract_thumb(self):
        return self._thumb()


class LibRawTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)

    def _dng(self, name: str = "IMG_0001.dng", **options) -> Path:
        path = self.root / name
        path.write_bytes(build_dng(**options))
        return path

    def test_size_and_orientation_come_from_the_raw(self) -> None:
        info = raw_decode.raw_info(self._dng(orientation=6, crop=(2, 2, 60, 44)))
        self.assertEqual(info, raw_decode.RawInfo(60, 44, 6))
        self.assertEqual(raw_decode.raw_info(self._dng("uncropped.dng", orientation=8)), raw_decode.RawInfo(64, 48, 8))
        self.assertIsNone(raw_decode.raw_info(self.root / "missing.dng"))

    def test_a_decode_is_cropped_unrotated_and_tagged_with_the_orientation(self) -> None:
        target = self.root / "decoded.jpg"
        raw_decode.decode_in_child(self._dng(orientation=6, crop=(2, 2, 60, 44)), target, 8000)
        with Image.open(target) as image:
            self.assertEqual(image.size, (60, 44))
            self.assertEqual(image.getexif().get(0x0112), 6)
            top, bottom = image.convert("RGB").getpixel((30, 5)), image.convert("RGB").getpixel((30, 40))
        self.assertGreater(top[0], top[2])
        self.assertGreater(bottom[2], bottom[0])

    def test_a_crop_wider_than_the_picture_keeps_the_size_the_catalog_has(self) -> None:
        # A Sony A700's RAWs say 4272 pixels, and have 4256.
        raw = _FakeRaw(lambda: SimpleNamespace(format=None), 92, 72)
        raw.sizes = SimpleNamespace(**vars(raw.sizes), **dict.fromkeys(("crop_left_margin", "left_margin", "crop_top_margin", "top_margin"), 0))
        raw.sizes.crop_width, raw.sizes.crop_height = 96, 76
        raw.postprocess = lambda output_bps, **_: np.full((72, 92, 3), 2 ** (output_bps - 2), np.uint16 if output_bps == 16 else np.uint8)
        for windows in (True, False):
            with patch("rawpy.imread", return_value=raw), patch.object(raw_decode, "IS_WINDOWS", windows):
                self.assertEqual(raw_decode.raw_info(self.root / "a.dng"), raw_decode.RawInfo(96, 76, 1))
                raw_decode.decode(self.root / "a.dng", self.root / "a.jpg", 512, full=True)
            with Image.open(self.root / "a.jpg") as image:
                self.assertEqual(image.size, (96, 76))

    def test_a_decode_that_fails_or_hangs_costs_only_that_preview(self) -> None:
        not_raw = self.root / "notes.dng"
        not_raw.write_bytes(b"not a raw file")
        with self.assertRaises(subprocess.CalledProcessError):
            raw_decode.decode_in_child(not_raw, self.root / "out.jpg", 512)
        with self.assertRaises(subprocess.TimeoutExpired):
            raw_decode.decode_in_child(self._dng(), self.root / "out.jpg", 512, timeout=0.001)

    def test_the_embedded_preview_of_a_raw_libraw_cannot_decode(self) -> None:
        found = raw_decode.embedded_preview(JXL_DNG)
        assert found is not None
        self.assertEqual((found.width, found.height, found.orientation), (256, 144, 1))
        self.assertEqual(found.data[:2], b"\xff\xd8")

    def test_a_camera_libraw_does_not_know_yet_gives_its_largest_embedded_jpeg(self) -> None:
        for order in ("<", ">"):
            data, preview = build_unknown_arw(order, orientation=8)
            path = self.root / f"DSC0001{order == '>'}.ARW"
            path.write_bytes(data)
            with self.assertRaises(rawpy.LibRawFileUnsupportedError):
                rawpy.imread(str(path))
            found = raw_decode.embedded_preview(path)
            assert found is not None
            self.assertEqual((found.width, found.height, found.orientation), (640, 480, 8))
            self.assertEqual(found.data, preview)

    def test_the_raw_data_is_never_taken_for_the_preview(self) -> None:
        # Lossless-JPEG raw data starts like a JPEG, and is the biggest blob.
        raw_jpeg = _jpeg((2000, 1500), (0, 0, 0)) + b"\x00" * 200_000
        path = self.root / "DSC0002.ARW"
        path.write_bytes(build_unknown_arw(raw_data=raw_jpeg, raw_compression=7)[0])
        found = raw_decode.embedded_preview(path)
        assert found is not None
        self.assertEqual((found.width, found.height), (640, 480))

    def test_a_file_that_is_not_a_tiff_or_is_cut_short_has_no_preview(self) -> None:
        data = build_unknown_arw()[0]
        for name, content in (("notes.ARW", b"not a raw file"), ("cut.ARW", data[:60]), ("empty.ARW", b"")):
            path = self.root / name
            path.write_bytes(content)
            self.assertIsNone(raw_decode.embedded_preview(path), name)
        # An IFD chain that loops back on itself ends.
        looped = bytearray(data)
        looped[8 + 2 + 12 * 8 : 8 + 2 + 12 * 8 + 4] = struct.pack("<I", 8)
        path = self.root / "loop.ARW"
        path.write_bytes(bytes(looped))
        found = raw_decode.embedded_preview(path)
        assert found is not None
        self.assertEqual((found.width, found.height), (160, 120))  # IFD1 is unreachable now

    def test_a_16_bit_rgb_preview_becomes_an_8_bit_image(self) -> None:
        bitmap = np.full((1080, 1440, 3), 50000, dtype=np.uint16)  # Hasselblad FFF
        thumb = SimpleNamespace(format=rawpy.ThumbFormat.BITMAP, data=bitmap)
        with patch.object(rawpy, "imread", return_value=_FakeRaw(lambda: thumb, flip=5)):
            found = raw_decode.embedded_preview(self.root / "B0000206.fff")
        assert found is not None
        self.assertEqual(found.orientation, 8)
        with Image.open(BytesIO(found.data)) as image:
            self.assertEqual((image.size, image.getpixel((0, 0))), ((1440, 1080), (195, 195, 195)))

    def test_no_embedded_preview_is_none(self) -> None:
        def heif_cr3():
            raise rawpy.LibRawNoThumbnailError("HEIF")

        with patch.object(rawpy, "imread", return_value=_FakeRaw(heif_cr3)):
            self.assertIsNone(raw_decode.embedded_preview(self.root / "0Y1A0001.CR3"))
        self.assertIsNone(raw_decode.embedded_preview(self.root / "missing.CR3"))

    def test_indexing_records_the_size_libraw_reads(self) -> None:
        catalog = ensure_catalog(self.root / "demo.afcatalog")
        connection = connect(catalog.db_path)
        self.addCleanup(connection.close)
        init_db(connection)
        index_raw_file(connection, self._dng("DJI_0001.dng", orientation=6, crop=(2, 2, 60, 44)))
        metadata = json.loads(connection.execute("SELECT metadata_json FROM assets").fetchone()[0])
        self.assertEqual((metadata["width"], metadata["height"]), (60, 44))


class RawPreviewOrderTest(unittest.TestCase):
    """The camera's embedded preview when it's big enough for the tier; then,
    on macOS, Image I/O; then a LibRaw decode; then the embedded preview
    whatever its size."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.raw = self.root / "IMG_0001.CR3"
        self.raw.write_bytes(b"raw")
        self.calls: list[str] = []

    def _render(
        self,
        kind: str,
        embedded_size: tuple[int, int] | None,
        sips: bool,
        image_io_errors: dict[str, Exception] | None = None,
        decode_fails: bool = False,
        metadata: dict | None = None,
        opens: bool = True,
    ) -> Image.Image:
        service = PreviewService(self.catalog)
        embedded = None
        if embedded_size:
            embedded = raw_decode.EmbeddedPreview(_jpeg(embedded_size, (90, 160, 90)), *embedded_size, 6)

        def image_io(tool):
            def render(source, output, size=None, validate=None):
                self.calls.append(f"{tool}:{size}" if size else tool)
                if tool in (image_io_errors or {}):
                    raise (image_io_errors or {})[tool]
                Image.new("RGB", (64, 48), (10, 120, 200)).save(output, "JPEG")
                return output

            return render

        def decode(source, target, long_edge, timeout=None):
            self.calls.append(f"libraw:{long_edge}")
            if decode_fails:
                raise subprocess.CalledProcessError(1, "decode-raw")
            Image.new("RGB", (64, 48), (200, 20, 20)).save(target, "JPEG")

        row = {
            "asset_id": "raw_abcdef123456",
            "canonical_path": str(self.raw),
            "width": 6000,
            "height": 4000,
            "metadata_json": json.dumps(metadata or {}),
        }
        with (
            patch.object(raw_decode, "embedded_preview", return_value=embedded),
            patch.object(raw_decode, "decode_in_child", side_effect=decode),
            patch.object(raw_decode, "available", return_value=True),
            patch("media_workspace.preview_service.has_image_io", return_value=sips),
            patch("media_workspace.preview_service._image_io_opens", return_value=opens),
            patch.object(service, "_render_with_quicklook", side_effect=image_io("quicklook")),
            patch.object(service, "_render_raw_fullres", side_effect=image_io("sips")),
        ):
            result = service.generate_for_row(row, kind, force=True)
        with Image.open(self.catalog.root / result.relative_path) as image:
            image.load()
            return image

    def test_a_big_enough_embedded_preview_is_all_it_takes(self) -> None:
        for sips in (True, False):
            image = self._render("preview", (1620, 1080), sips=sips)
            self.assertEqual((image.size, image.getexif().get(0x0112)), ((512, 341), 6))
        image = self._render("preview-hd", (6000, 4000), sips=True)
        self.assertEqual(image.size, (6000, 4000))
        self.assertEqual(self.calls, [])

    def test_macos_tries_image_io_before_libraw(self) -> None:
        self._render("preview", (160, 120), sips=True)
        self.assertEqual(self.calls, ["quicklook:512"])
        self.calls.clear()
        image = self._render("preview", (160, 120), sips=True, image_io_errors={"quicklook": subprocess.TimeoutExpired("qlmanage", 90)})
        self.assertEqual(self.calls, ["quicklook:512", "libraw:512"])
        self.assertGreater(image.getpixel((5, 5))[0], 150)  # LibRaw's

    def test_macos_never_asks_quick_look_for_a_raw_image_io_cannot_open(self) -> None:
        # Quick Look would hang on it for the whole timeout.
        image = self._render("preview", (160, 120), sips=True, opens=False)
        self.assertEqual(self.calls, ["libraw:512"])
        self.assertGreater(image.getpixel((5, 5))[0], 150)  # LibRaw's
        self.calls.clear()
        # LibRaw can't decode it either (JPEG XL): the small embedded preview.
        image = self._render("preview", (256, 144), sips=True, opens=False, decode_fails=True)
        self.assertEqual(self.calls, ["libraw:512"])
        self.assertEqual(image.size, (256, 144))

    def test_macos_hd_tries_quick_look_only_for_what_sips_turned_black(self) -> None:
        self._render("preview-hd", (1620, 1080), sips=True)
        self.assertEqual(self.calls, ["sips"])
        self.calls.clear()
        # A Lightroom Enhanced-NR DNG: sips renders it black, Quick Look doesn't.
        self._render("preview-hd", (1620, 1080), sips=True, image_io_errors={"sips": BlackRenderError("black")})
        self.assertEqual(self.calls, ["sips", "quicklook:8000"])
        self.calls.clear()
        # An IIQ: sips can't open it and Quick Look would hang, so LibRaw.
        sips_failed = subprocess.CalledProcessError(13, "sips")
        self._render("preview-hd", (641, 480), sips=True, image_io_errors={"sips": sips_failed})
        self.assertEqual(self.calls, ["sips", "libraw:8000"])

    def test_without_image_io_libraw_decodes_then_the_small_preview_will_do(self) -> None:
        self._render("preview", (160, 120), sips=False)
        self.assertEqual(self.calls, ["libraw:512"])
        self.calls.clear()
        image = self._render("preview-hd", (1620, 1080), sips=False, decode_fails=True)
        self.assertEqual(self.calls, ["libraw:8000"])
        self.assertEqual(image.size, (1620, 1080))
        with self.assertRaises(ValueError):
            self._render("preview", None, sips=False, decode_fails=True)

    def test_colour_space_and_hd_exif_come_from_the_catalog(self) -> None:
        metadata = {
            "color_space": 65535,
            "camera_make": "Canon",
            "camera_model": "Canon EOS R6m2",
            "capture_time": "2024-07-13T09:12:53",
            "lens_model": "RF24-70mm F2.8 L IS USM",
            "iso": 100,
            "aperture": 5.6,
            "shutter_speed": 0.002,
            "focal_length": 62.0,
            "gps_latitude": 37.74,
            "gps_longitude": -119.5833,
        }
        image = self._render("preview-hd", (6000, 4000), sips=True, metadata=metadata)
        exif = image.getexif()
        details, gps = exif.get_ifd(0x8769), exif.get_ifd(0x8825)
        self.assertEqual(image.info.get("icc_profile"), adobe_rgb_icc())
        self.assertEqual((exif.get(0x010F), exif.get(0x0110), exif.get(0x0112)), ("Canon", "Canon EOS R6m2", 6))
        self.assertEqual(
            (details.get(0x9003), details.get(0xA434), details.get(0x8827)),
            ("2024:07:13 09:12:53", "RF24-70mm F2.8 L IS USM", 100),
        )
        self.assertEqual((gps.get(1), gps.get(3)), ("N", "W"))
        thumbnail = self._render("preview", (6000, 4000), sips=True, metadata=metadata)
        self.assertEqual(thumbnail.info.get("icc_profile"), adobe_rgb_icc())
        self.assertIsNone(thumbnail.getexif().get(0x010F))  # thumbnails carry only the orientation
        srgb = self._render("preview", (6000, 4000), sips=True, metadata={**metadata, "color_space": 1})
        self.assertIsNone(srgb.info.get("icc_profile"))  # untagged, like every other preview


class ImageIOProbeTest(unittest.TestCase):
    """What sips says of a RAW decides whether Quick Look is run. The commands
    are mocked: Windows has neither."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.raw = self.root / "IMG_0001.DNG"
        self.raw.write_bytes(b"raw")

    def _thumbnail(self, size: str) -> tuple[list[str], tuple[int, int]]:
        """The commands a thumbnail runs when sips prints `size` for the
        RAW's width and height, and the size of the thumbnail."""
        commands: list[str] = []

        def run(cmd, **_options):
            commands.append(" ".join(cmd[:2]))
            if cmd[0] == "qlmanage":
                Image.new("RGB", (64, 48), (10, 120, 200)).save(Path(cmd[5]) / f"{self.raw.name}.png")
            elif "--out" in cmd:
                Image.new("RGB", (64, 48), (10, 120, 200)).save(cmd[cmd.index("--out") + 1], "JPEG")
            return subprocess.CompletedProcess(cmd, 0, f"{self.raw}\n  pixelWidth: {size}\n  pixelHeight: {size}\n", "")

        def decode(source, target, long_edge):
            commands.append("libraw")
            Image.new("RGB", (32, 24), (200, 20, 20)).save(target, "JPEG")

        catalog = ensure_catalog(self.root / "demo.afcatalog")
        row = {"asset_id": "raw_abcdef123456", "canonical_path": str(self.raw), "width": 6000, "height": 4000}
        with (
            patch.object(raw_decode, "embedded_preview", return_value=None),
            patch.object(raw_decode, "available", return_value=True),
            patch.object(raw_decode, "decode_in_child", side_effect=decode),
            patch("media_workspace.preview_service.has_image_io", return_value=True),
            patch("media_workspace.preview_service.subprocess.run", side_effect=run),
        ):
            result = PreviewService(catalog).generate_for_row(row, "preview", force=True)
        with Image.open(catalog.root / result.relative_path) as image:
            return commands, image.size

    def test_a_readable_raw_still_goes_to_quick_look(self) -> None:
        self.assertEqual(self._thumbnail("6000"), (["sips -g", "qlmanage -t", "sips -s"], (64, 48)))

    def test_a_raw_without_a_size_goes_straight_to_libraw(self) -> None:
        self.assertEqual(self._thumbnail("<nil>"), (["sips -g", "libraw"], (32, 24)))

    def test_a_probe_that_fails_or_hangs_is_a_no(self) -> None:
        for error in (
            subprocess.CalledProcessError(13, "sips"),
            subprocess.TimeoutExpired("sips", 90),
            FileNotFoundError("sips"),
        ):
            with self.subTest(error=error), patch("media_workspace.preview_service.subprocess.run", side_effect=error):
                self.assertFalse(_image_io_opens(self.raw))


class AdobeRgbProfileTest(unittest.TestCase):
    def test_it_converts_like_the_one_macos_ships(self) -> None:
        apple = Path("/System/Library/ColorSync/Profiles/AdobeRGB1998.icc")
        if not apple.exists():
            self.skipTest("no AdobeRGB1998.icc here")
        ours = ImageCms.ImageCmsProfile(BytesIO(adobe_rgb_icc()))
        srgb = ImageCms.createProfile("sRGB")
        colours = Image.new("RGB", (64, 1))
        colours.putdata([(r * 85, g * 85, b * 85) for r in range(4) for g in range(4) for b in range(4)])
        converted = [ImageCms.profileToProfile(colours, profile, srgb) for profile in (ours, ImageCms.ImageCmsProfile(str(apple)))]
        differences = np.abs(np.asarray(converted[0], dtype=int) - np.asarray(converted[1], dtype=int))
        self.assertLessEqual(int(differences.max()), 1)


class BlackRenderTest(unittest.TestCase):
    def test_an_all_black_render_is_a_failure_and_a_night_shot_is_not(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            black, night = Path(temp_dir) / "black.jpg", Path(temp_dir) / "night.jpg"
            Image.new("RGB", (400, 300), (0, 0, 0)).save(black)
            dark = Image.new("RGB", (400, 300), (2, 2, 3))
            dark.paste((240, 230, 200), (180, 40, 220, 60))  # a lit window
            dark.save(night)
            with self.assertRaises(BlackRenderError):
                _reject_black(black)
            _reject_black(night)


if __name__ == "__main__":
    unittest.main()


class FullSizeRenderTest(unittest.TestCase):
    """The editor's full-size picture of a RAW whose embedded preview is
    smaller than the sensor (electron/rawEditSource.js)."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.dng = self.root / "IMG_0001.dng"
        self.dng.write_bytes(build_dng())

    def test_a_full_decode_is_never_half_size(self) -> None:
        # Shrink the half-size threshold so a 64 px DNG crosses it.
        with patch.object(raw_decode, "_HALF_SIZE_FROM", 32):
            raw_decode.decode(self.dng, self.root / "half.jpg", 65535)
            raw_decode.decode(self.dng, self.root / "full.jpg", 65535, full=True)
        with Image.open(self.root / "half.jpg") as half, Image.open(self.root / "full.jpg") as full:
            self.assertEqual(half.size, (32, 24))
            self.assertEqual(full.size, (64, 48))

    def test_without_image_io_libraw_renders_the_full_size(self) -> None:
        from media_workspace.preview_service import render_raw_full

        target = self.root / "cache" / "full.jpg"
        with patch("media_workspace.preview_service.has_image_io", return_value=False):
            self.assertEqual(render_raw_full(self.dng, target), "libraw")
        with Image.open(target) as image:
            self.assertEqual(image.size, (64, 48))
        self.assertEqual(sorted(p.name for p in target.parent.iterdir()), ["full.jpg"])  # no partial left behind

    def test_a_black_image_io_render_falls_back_to_libraw(self) -> None:
        from media_workspace.preview_service import render_raw_full

        def black_sips(argv, **_kwargs):
            Image.new("RGB", (64, 48)).save(argv[argv.index("--out") + 1], "JPEG")
            return subprocess.CompletedProcess(argv, 0)

        target = self.root / "full.jpg"
        with (
            patch("media_workspace.preview_service.has_image_io", return_value=True),
            patch("media_workspace.preview_service.subprocess.run", side_effect=black_sips),
            patch.object(raw_decode, "decode_in_child", side_effect=lambda source, out, edge, full=False: raw_decode.decode(source, out, edge, full=full)),
        ):
            self.assertEqual(render_raw_full(self.dng, target), "libraw")
        with Image.open(target) as image:
            self.assertEqual(image.size, (64, 48))
            self.assertGreater(max(image.convert("L").getextrema()), 8)
