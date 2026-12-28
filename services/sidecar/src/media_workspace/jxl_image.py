"""JPEG XL for Pillow, decoded by macOS.

Pillow has no JPEG XL decoder, and the plugin that adds one is GPL, which this
app can't ship. Image I/O reads the format from macOS 14 on, so an opener here
hands the file to sips and takes the picture back as a TIFF: every place that
opens an image with Pillow (previews, exports, annotation, searching by a
picture) reads a .jxl without knowing. Importing this module registers it, as
Pillow's own plugins do; imaging.py does.

What comes back is the picture upright (JPEG XL keeps the orientation in the
picture itself, and Pillow turns a TIFF by its tag), with its transparency, its
ICC profile and its EXIF. Of an animation, the first frame.

Elsewhere nothing decodes it: Image.open fails as on any file it can't read,
and the registry doesn't let the import take one (formats.IMPORTABLE_HERE).
"""
from __future__ import annotations

import os
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageFile

from .platform_tools import has_image_io
from .processes import no_window

FORMAT = "JXL"
_TIMEOUT_SECONDS = 90
# A bare codestream, and one in a container.
_SIGNATURES = (b"\xff\x0a", b"\x00\x00\x00\x0cJXL \r\n\x87\n")
# Of the TIFF's tags, those about the photo; the rest say how the TIFF itself
# is laid out (ExifTags.Base has the names).
_PHOTO_TAGS = (
    0x010D, 0x010E, 0x010F, 0x0110, 0x011A, 0x011B, 0x0128, 0x0131, 0x0132, 0x013B, 0x8298,
    0x8769, 0x8825,  # the EXIF and GPS blocks
)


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


class JxlImageFile(ImageFile.ImageFile):
    format = FORMAT
    format_description = "JPEG XL"

    def _open(self) -> None:
        if not has_image_io():
            raise SyntaxError("no JPEG XL decoder on this system")
        with tempfile.TemporaryDirectory(prefix="media-workspace-jxl-") as temp_dir:
            source, decoded = Path(temp_dir) / "source.jxl", Path(temp_dir) / "decoded.tif"
            path = Path(os.fsdecode(self.filename)) if self.filename else source
            if self.fp is not None and not path.is_file():  # opened from memory
                self.fp.seek(0)
                source.write_bytes(self.fp.read())
                path = source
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
        self._size, self._mode = picture.size, picture.mode
        self.im = picture.im
        self.info = {key: value for key, value in (("icc_profile", picture.info.get("icc_profile")), ("exif", exif)) if value}
        self.tile = []


Image.register_open(FORMAT, JxlImageFile, _accept)
Image.register_extension(FORMAT, ".jxl")
Image.register_mime(FORMAT, "image/jxl")
