"""Pillow set-up shared by every module that opens an image. Importing it is
enough for JPEG XL (jxl_image.py); HEIF needs register_heif()."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageOps, PngImagePlugin

from . import jxl_image  # noqa: F401 — registers the opener

_heif_registered = False


def register_heif() -> None:
    """HEIC/HEIF (iPhone) through pillow-heif, once per process."""
    global _heif_registered
    if _heif_registered:
        return
    try:
        import pillow_heif

        pillow_heif.register_heif_opener()
    except ImportError:  # no wheel for this platform: HEIC then fails to open
        pass
    _heif_registered = True


def decode_export_png(source: Path, target: Path) -> bool:
    """Lossless handoff of full-size HEIF or JPEG XL pixels to the desktop encoder.

    The viewer JPEG would introduce another lossy pass. Refuse sequences
    even if the first decoder could not read their frame count.
    """
    register_heif()
    with Image.open(source) as image:
        if getattr(image, "n_frames", 1) > 1:
            return False
        # pillow-heif applies container rotation itself. Apply only a
        # remaining EXIF turn, and carry the resulting orientation.
        ImageOps.exif_transpose(image, in_place=True)
        fields = PngImagePlugin.PngInfo()
        if xmp := image.info.get("xmp"):
            fields.add_itxt("XML:com.adobe.xmp", xmp)
        image.save(
            target, format="PNG", compress_level=1, pnginfo=fields,
            exif=image.info.get("exif"), icc_profile=image.info.get("icc_profile"),
        )
    return True
