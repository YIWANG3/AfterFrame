"""JPEG XL for Pillow, decoded by macOS or, on Windows, by FFmpeg.

Pillow has no JPEG XL decoder, and the plugin that adds one is GPL, which this
app can't ship. Image I/O reads the format from macOS 14 on, and the FFmpeg the
app brings on Windows has libjxl in it, so an opener here hands the file to one
of them and takes the picture back: every place that opens an image with Pillow
(previews, exports, annotation, searching by a picture) reads a .jxl without
knowing. Importing this module registers it, as Pillow's own plugins do;
imaging.py does.

What comes back is the picture upright (JPEG XL keeps the orientation in the
picture itself, and both decoders turn it), with its transparency, its ICC
profile and its EXIF, at 8 bits a channel. Of an animation, the first frame.

An HDR one (PQ, HLG) comes back as HDR from macOS, with a profile that says so.
On Windows it is tone-mapped to SDR, if the file names its colours: FFmpeg
doesn't say that one with an embedded profile is HDR.

Elsewhere nothing decodes it: Image.open fails as on any file it can't read,
and the registry doesn't let the import take one (formats.IMPORTABLE_HERE).
"""
from __future__ import annotations

import os
import shutil
import struct
import subprocess
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from typing import IO, NamedTuple

from PIL import Image, ImageFile

from . import ffmpeg_video
from .color_profiles import coded_grey, coded_icc
from .platform_tools import IS_WINDOWS, has_image_io
from .processes import no_window

FORMAT = "JXL"
_TIMEOUT_SECONDS = 90
# A bare codestream, and one in a container.
_SIGNATURES = (b"\xff\x0a", b"\x00\x00\x00\x0cJXL \r\n\x87\n")
_DEMUXERS = "jpegxl_pipe,jpegxl_anim"
# FFmpeg picks the one nearest to the picture: grey stays grey, and
# transparency stays.
_EIGHT_BITS = "format=rgb24|rgba|gray|ya8"
# H.273's numbers, as a PNG's cICP chunk has them: primaries that are not said
# (all there is of a grey picture), and transfers.
_UNSAID = 2
_LINEAR, _PQ, _HLG = 8, 16, 18
# Light as it is, in 8 bits, is steps in the shadows: to sRGB's curve first.
_FROM_LINEAR = f"format=gbrp16le|gbrap16le,zscale=t=iec61966-2-1,{_EIGHT_BITS}"
# 1 is a photo's white, 203 cd/m² (BT.2408). Up to half of it nothing changes,
# white itself comes to 223 of 255, and the rest is for what is brighter, up to
# PQ's 10,000 cd/m². (The curve for videos, Hable's, darkens the whole picture.)
_FROM_HDR = (
    "format=gbrp16le|gbrap16le,zscale=p=bt709:t=linear:npl=203,format=gbrpf32le|gbrapf32le,"
    f"tonemap=tonemap=mobius:param=0.5:peak=49:desat=0,zscale=t=iec61966-2-1,{_EIGHT_BITS}"
)
# That one takes 2.6 GB for a photo of 61 megapixels, and an import makes as
# many previews at a time as half the processor's threads.
_HDR_AT_A_TIME = threading.BoundedSemaphore(2)
# Of the tags of what the decoder wrote, those about the photo; the rest say
# how that file itself is laid out (ExifTags.Base has the names).
_PHOTO_TAGS = (
    0x010D, 0x010E, 0x010F, 0x0110, 0x011A, 0x011B, 0x0128, 0x0131, 0x0132, 0x013B, 0x8298,
    0x8769, 0x8825,  # the EXIF and GPS blocks
)


class Decoded(NamedTuple):
    picture: Image.Image
    icc_profile: bytes | None
    exif: bytes | None


def _photo_exif(picture: Image.Image) -> bytes | None:
    found, kept = picture.getexif(), Image.Exif()
    for tag in _PHOTO_TAGS:
        if tag in found:
            kept[tag] = found.get_ifd(tag) if tag in (0x8769, 0x8825) else found[tag]
    return kept.tobytes() if len(kept) else None


def _accept(prefix: bytes) -> bool:
    return prefix.startswith(_SIGNATURES)


def _extrema(picture: Image.Image) -> list[tuple[float, float]]:
    """The least and the greatest value of each channel."""
    found = picture.getextrema()
    return list(found) if len(picture.getbands()) > 1 else [found]  # type: ignore[arg-type, list-item]


def _by_macos(path: Path) -> Decoded:
    with tempfile.TemporaryDirectory(prefix="media-workspace-jxl-") as temp_dir:
        decoded = Path(temp_dir) / "decoded.tif"
        try:
            subprocess.run(
                ["sips", "-s", "format", "tiff", str(path), "--out", str(decoded)],
                check=True, capture_output=True, timeout=_TIMEOUT_SECONDS, **no_window(),
            )
            with Image.open(decoded, formats=("TIFF",)) as picture:
                picture.load()
                exif = _photo_exif(picture)
                empty = not any(high for _low, high in _extrema(picture))
        except (OSError, subprocess.SubprocessError) as error:
            raise SyntaxError(f"macOS can't decode this JPEG XL: {error}") from error
    if empty:
        # What macOS makes of a file that is cut short, without an error.
        raise SyntaxError("macOS decoded nothing of this JPEG XL")
    return Decoded(picture, picture.info.get("icc_profile"), exif)


def _coded_colours(png: bytes) -> tuple[int, int] | None:
    """The colour primaries and the transfer of a PNG's cICP chunk, as H.273
    numbers them. Pillow doesn't read it."""
    at = 8
    while at + 12 <= len(png):
        length, kind = struct.unpack(">I4s", png[at : at + 8])
        if kind == b"cICP":
            return png[at + 8], png[at + 9]
        if kind == b"IDAT":
            break
        at += 12 + length
    return None


def _by_ffmpeg(file: IO[bytes]) -> Decoded:
    """FFmpeg passes on a profile the file carries. A colour space the file
    only names comes as a cICP chunk, which nothing after this reads, so it
    gets a profile here: without one a Display P3 photo looks washed out. (A
    lossy file with a profile comes in a wide space of FFmpeg's choosing, and
    is named like that too.)"""
    png = ffmpeg_video.still_png(file, _DEMUXERS, _EIGHT_BITS, _TIMEOUT_SECONDS)
    primaries, transfer = _coded_colours(png) or (None, None)
    if transfer in (_LINEAR, _PQ, _HLG):
        del png
        chain = _FROM_LINEAR if transfer == _LINEAR else _FROM_HDR
        if primaries == _UNSAID:  # zscale converts nothing without them
            chain = f"setparams=color_primaries=bt709,{chain}"
        with _HDR_AT_A_TIME:
            png = ffmpeg_video.still_png(file, _DEMUXERS, chain, _TIMEOUT_SECONDS)
        _primaries, transfer = _coded_colours(png) or (None, None)
    with Image.open(BytesIO(png), formats=("PNG",)) as picture:
        picture.load()
        icc_profile = picture.info.get("icc_profile")
        chromaticities = picture.info.get("chromaticity")
        # The EXIF as it is: FFmpeg has turned the picture and taken the
        # orientation out.
        exif = picture.info.get("exif")
        if icc_profile or not transfer:
            return Decoded(picture, icc_profile, exif)
        if picture.mode in ("RGB", "RGBA"):
            return Decoded(picture, coded_icc(tuple(chromaticities), transfer) if chromaticities else None, exif)
        greys = coded_grey(transfer)
        alpha = range(256) if picture.mode == "LA" else ()
        return Decoded(picture.point([*greys, *alpha]) if greys else picture, None, exif)


class JxlImageFile(ImageFile.ImageFile):
    format = FORMAT
    format_description = "JPEG XL"

    def _open(self) -> None:
        if IS_WINDOWS:
            with self._on_disk() as file:
                try:
                    picture, icc_profile, exif = _by_ffmpeg(file)
                except (OSError, ValueError, subprocess.SubprocessError, ffmpeg_video.VideoToolError) as error:
                    raise SyntaxError(f"FFmpeg can't decode this JPEG XL: {error}") from error
        elif has_image_io():
            picture, icc_profile, exif = self._from_macos()
        else:
            raise SyntaxError("no JPEG XL decoder on this system")
        self._size, self._mode = picture.size, picture.mode
        self.im = picture.im
        self.info = {key: value for key, value in (("icc_profile", icc_profile), ("exif", exif)) if value}
        self.tile = []

    def _from_macos(self) -> Decoded:
        path = Path(os.fsdecode(self.filename)) if self.filename else None
        if self.fp is None or (path and path.is_file()):
            assert path
            return _by_macos(path)
        with tempfile.TemporaryDirectory(prefix="media-workspace-jxl-") as temp_dir:  # opened from memory
            source = Path(temp_dir) / "source.jxl"
            self.fp.seek(0)
            source.write_bytes(self.fp.read())
            return _by_macos(source)

    @contextmanager
    def _on_disk(self) -> Iterator[IO[bytes]]:
        """The file this was opened from, or what is in memory as one: FFmpeg
        can't read an animation from a pipe. Windows deletes that one itself
        when it is closed, if need be because the sidecar was killed."""
        assert self.fp is not None
        try:
            self.fp.fileno()
        except (AttributeError, OSError):
            with tempfile.TemporaryFile() as file:
                self.fp.seek(0)
                shutil.copyfileobj(self.fp, file)
                file.flush()
                yield file
        else:
            yield self.fp


Image.register_open(FORMAT, JxlImageFile, _accept)
Image.register_extension(FORMAT, ".jxl")
Image.register_mime(FORMAT, "image/jxl")
