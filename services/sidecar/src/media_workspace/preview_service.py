from __future__ import annotations

import errno
import json
import os
import re
import sqlite3
import subprocess
import tempfile
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import BinaryIO

import numpy as np
from PIL import Image, ImageCms

from . import audio, formats, image_io_previews, raw_decode, video
from .catalog import CatalogPaths
from .color_profiles import adobe_rgb_icc
from .colors import extract_palette
from .db import STALE_PREVIEW, list_assets_for_preview, set_display_shape, upsert_preview_entry
from .db.colors import analyze_asset_colors, replace_asset_colors
from .db.visual import VISUAL_ASSET_TYPES, VisualAnalyzer
from .disk_space import JobSpace, space_issue
from .imaging import register_heif
from .platform_tools import has_image_io
from .processes import no_window
from .progress import ProgressCallback, report_progress
from .source_readiness import SourceNotReadyError, validate_source_ready, validate_source_unchanged

_MAX_WORKERS = max((os.cpu_count() or 4) // 2, 2)

KIND_SIZES = {
    "preview": 512,
    "preview-hd": 2000,
}

# A backstop. Quick Look never returns on a file Image I/O can't open, so a
# RAW is asked about first (_image_io_opens).
_IMAGE_IO_TIMEOUT_SECONDS = 90
# A RAW decoded for the HD tier: full size up to 8000 px long, half size
# beyond (raw_decode), so the editor still works at the photo's resolution.
_RAW_DECODE_HD_EDGE = 8000

# The camera's embedded JPEG is a RAW's preview when it is at least this long
# on its long edge; below that (a DJI DNG embeds 960 px, a Capture One DNG
# 160), the RAW is decoded.
_RAW_EMBEDDED_MIN_EDGE = {"preview": 512, "preview-hd": 2000}

_PREVIEW_JPEG_QUALITY = 90  # sips-sized files (~46 KB vs 49 KB for a 512px preview)
# The render that stands in for a HEIF, PSD or TIFF original in the lightbox
# and the editor (transcode_to_jpeg): near-lossless, as Electron asks sips
# for on macOS (electron/media/protocol.js).
TRANSCODE_JPEG_QUALITY = 95
_ORIENTATION_TAG = 0x0112

# These are the user's own photos, not untrusted uploads: a 200-megapixel
# stitched panorama is a photo, not a decompression bomb (Pillow refuses past
# ~179 MP by default, before draft() could shrink the decode).
Image.MAX_IMAGE_PIXELS = max(Image.MAX_IMAGE_PIXELS or 0, 1_000_000_000)

def _profile_space(icc_profile: bytes) -> str | None:
    """The colour space an ICC profile describes ('RGB ', 'CMYK', 'GRAY'…)."""
    try:
        return ImageCms.ImageCmsProfile(BytesIO(icc_profile)).profile.xcolor_space
    except (ImageCms.PyCMSError, OSError, ValueError):
        return None


def _cmyk_to_srgb(image: Image.Image, icc_profile: bytes) -> Image.Image:
    """CMYK through its own profile into sRGB, as Image I/O does. A plain
    convert("RGB") ignores the profile and oversaturates (print exports)."""
    try:
        source = ImageCms.ImageCmsProfile(BytesIO(icc_profile))
        converted = ImageCms.profileToProfile(image, source, ImageCms.createProfile("sRGB"), outputMode="RGB")
        if converted is not None:
            return converted
    except (ImageCms.PyCMSError, OSError, ValueError):
        pass
    return image.convert("RGB")


def _stretch_to_eight_bit(image: Image.Image) -> Image.Image:
    """A 32-bit integer or floating-point grey image (a depth map, an HDR
    merge, a scientific TIFF) has no white point of its own: dividing as for
    16-bit gave white for 32-bit ints and black for 0–1 floats. Its darkest
    pixel becomes black and its brightest white, so the picture is at least
    visible; a flat image comes out mid-grey."""
    values = np.asarray(image, dtype=np.float64)
    finite = values[np.isfinite(values)]
    if finite.size == 0:
        return Image.new("L", image.size, 128)
    low, high = float(finite.min()), float(finite.max())
    if high <= low:
        return Image.new("L", image.size, 128)
    scaled = np.nan_to_num((values - low) * (255.0 / (high - low)), nan=0.0, posinf=255.0, neginf=0.0)
    return Image.fromarray(np.clip(scaled, 0, 255).astype(np.uint8), "L")


def render_pillow_preview(
    source: Path | BinaryIO,
    target: Path | BinaryIO,
    size: int,
    orientation: int | None = None,
    icc_profile: bytes | None = None,
    exif: bytes | None = None,
    quality: int = _PREVIEW_JPEG_QUALITY,
) -> None:
    """A JPEG with the long edge at most `size`, matching what sips -Z gave:

    - pixels stay as stored and the EXIF orientation tag is carried over
      (viewers rotate, exactly as with the sips previews);
    - an RGB ICC profile is kept, so Display P3 photos keep their colour;
      CMYK is converted to sRGB through its profile, and a profile that
      can't describe the RGB preview (CMYK, grey) is dropped;
    - transparency is flattened onto white.

    Unlike sips it never enlarges a small image. JPEG sources decode at a
    reduced scale (draft_to_cover), which is where most of the time goes.
    `orientation` overrides the source's own tag: a RAW's embedded JPEG
    carries the RAW's (raw_decode.py). `icc_profile` is the source's colour
    space when the source doesn't say (a RAW's Adobe RGB JPEG), and `exif`
    replaces the orientation-only EXIF (it must carry the orientation).
    """
    register_heif()
    with Image.open(source) as image:
        orientation = orientation or image.getexif().get(_ORIENTATION_TAG)
        icc_profile = image.info.get("icc_profile") or icc_profile
        image_io_previews.draft_to_cover(image, size)
        if image.mode == "CMYK" and icc_profile:
            frame = _cmyk_to_srgb(image, icc_profile)
            icc_profile = None  # the pixels are sRGB now
        elif image.mode in ("I;16", "I;16B", "I;16L"):
            frame = image.convert("I").point(lambda value: value * (1 / 257)).convert("L").convert("RGB")
        elif image.mode in ("I", "F"):
            frame = _stretch_to_eight_bit(image).convert("RGB")
        elif image.has_transparency_data:
            rgba = image.convert("RGBA")
            frame = Image.new("RGB", rgba.size, (255, 255, 255))
            frame.paste(rgba, mask=rgba.getchannel("A"))
        else:
            frame = image.convert("RGB")
    frame.thumbnail((size, size), Image.Resampling.LANCZOS)
    options: dict = {"quality": quality}
    if icc_profile and _profile_space(icc_profile) == "RGB ":
        options["icc_profile"] = icc_profile
    if exif:
        options["exif"] = exif
    elif orientation and orientation != 1:
        tag = Image.Exif()
        tag[_ORIENTATION_TAG] = orientation
        options["exif"] = tag.tobytes()
    frame.save(target, "JPEG", **options)


def _row_metadata(row) -> dict:
    """The asset's catalog metadata, from a preview row that carries it."""
    keys = row.keys() if hasattr(row, "keys") else ()
    raw = row["metadata_json"] if "metadata_json" in keys else None
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw) if raw else {}
    except ValueError:
        return {}


def _is_adobe_rgb(metadata: dict) -> bool:
    """EXIF ColorSpace "uncalibrated" (0xFFFF): cameras offer only sRGB and
    Adobe RGB, and render their embedded JPEG, untagged, in the one set."""
    return str(metadata.get("color_space")) in ("65535", "Uncalibrated")


def _exif_rational(value) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _exif_from_metadata(metadata: dict, orientation: int | None) -> bytes:
    """EXIF for a RAW's HD preview from the catalog's metadata (camera, lens,
    exposure, capture time, GPS), so an edit saved from it keeps them."""
    exif = Image.Exif()
    for tag, key in ((0x010F, "camera_make"), (0x0110, "camera_model"), (0x0131, "software")):
        if metadata.get(key):
            exif[tag] = str(metadata[key])
    if orientation and orientation != 1:
        exif[_ORIENTATION_TAG] = orientation
    details = exif.get_ifd(0x8769)
    captured = metadata.get("capture_time")
    if isinstance(captured, str) and len(captured) >= 19:
        details[0x9003] = captured[:19].replace("-", ":", 2).replace("T", " ")
    for tag, key in ((0xA434, "lens_model"), (0xA433, "lens_make")):
        if metadata.get(key):
            details[tag] = str(metadata[key])
    for tag, key in ((0x829A, "shutter_speed"), (0x829D, "aperture"), (0x920A, "focal_length")):
        value = _exif_rational(metadata.get(key))
        if value:
            details[tag] = value
    if isinstance(metadata.get("iso"), (int, float)):
        details[0x8827] = int(metadata["iso"])
    if _is_adobe_rgb(metadata):
        details[0xA001] = 0xFFFF
    latitude, longitude = _exif_rational(metadata.get("gps_latitude")), _exif_rational(metadata.get("gps_longitude"))
    if latitude is not None and longitude is not None:
        gps = exif.get_ifd(0x8825)

        def dms(value: float) -> tuple[float, float, float]:
            value = abs(value)
            degrees = int(value)
            minutes = int((value - degrees) * 60)
            return (float(degrees), float(minutes), round((value - degrees - minutes / 60) * 3600, 4))

        gps[1], gps[2] = ("N" if latitude >= 0 else "S"), dms(latitude)
        gps[3], gps[4] = ("E" if longitude >= 0 else "W"), dms(longitude)
    try:
        return exif.tobytes()
    except Exception:
        fallback = Image.Exif()
        if orientation and orientation != 1:
            fallback[_ORIENTATION_TAG] = orientation
        return fallback.tobytes()


class BlackRenderError(ValueError):
    pass


def _reject_black(path: Path) -> None:
    """sips returns success and an all-black image for some RAWs it can't
    really decode (Lightroom's Enhanced-NR DNGs): treat that as failure."""
    with Image.open(path) as image:
        image.draft("L", (64, 64))
        if not any(image.convert("L").resize((32, 32)).histogram()[8:]):
            raise BlackRenderError(f"{path.name}: Image I/O rendered it black")


def _image_io_opens(source: Path) -> bool:
    """Whether Image I/O can open this RAW, by asking sips for its size: 0.1
    to 0.2 s, no decode. For one it can't open, sips still exits 0 and prints
    `<nil>`, and `qlmanage -t` hangs until it is killed. Which RAWs those are
    depends on the macOS version: 12 can't open a DNG 1.7 with JPEG XL data
    that 14 can (e2e/fixtures/raw), and 26 can't open a Sony A7 V's ARW."""
    try:
        result = subprocess.run(
            ["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(source)],
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",  # it prints the path too
            timeout=_IMAGE_IO_TIMEOUT_SECONDS,
            **no_window(),
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return all(re.search(rf"^\s+{side}: [1-9]", result.stdout, re.MULTILINE) for side in ("pixelWidth", "pixelHeight"))


# JPEG's own limit: a "preview" this large is the image at full size.
_JPEG_MAX_EDGE = 65535


def render_raw_full(source: Path, target: Path) -> str:
    """The RAW at its full size, as the JPEG the editor draws and saves from.
    Its HD preview is the camera's embedded JPEG whenever that is 2000 px or
    more, which on some cameras is a fraction of the sensor (a Fuji GFX embeds
    4000×3000 of 11648×8735), so an untouched save came out at a tenth of the
    pixels. This is made only when the editor opens such a RAW; the camera's
    own look is not kept, but about its brightness on Windows (raw_tone.py). On
    macOS, Image I/O (the Photos rendering, with the RAW's EXIF and orientation
    tag); otherwise, or when it fails or comes out black, a full LibRaw decode in
    a child process. Written beside the target, then renamed in. Returns which
    renderer made it."""
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(f".{target.stem}.{os.getpid()}.partial.jpg")
    try:
        if has_image_io():
            try:
                subprocess.run(
                    ["sips", "-s", "format", "jpeg", "-s", "formatOptions", "95", "--out", str(partial), str(source)],
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=_IMAGE_IO_TIMEOUT_SECONDS,
                    **no_window(),
                )
                _reject_black(partial)
                os.replace(partial, target)
                return "image-io"
            except Exception:
                partial.unlink(missing_ok=True)
        if not raw_decode.available():
            raise ValueError(f"no decoder can render {source.name} at full size")
        raw_decode.decode_in_child(source, partial, _JPEG_MAX_EDGE, full=True)
        os.replace(partial, target)
        return "libraw"
    finally:
        partial.unlink(missing_ok=True)


def transcode_to_jpeg(source: Path, target: Path, quality: int = TRANSCODE_JPEG_QUALITY) -> None:
    """The full-size JPEG Electron shows in place of an original the renderer
    can't decode (HEIF, PSD, TIFF: the registry's `transcode_for_browser`)
    where there is no sips (Windows). Same handling as previews (orientation
    tag, ICC profile, transparency, 16-bit and CMYK), near-lossless since the
    editor works from it too, and written beside the target then renamed in,
    so a concurrent reader never sees half a file."""
    partial = target.with_name(f".{target.name}.{os.getpid()}.partial")
    try:
        render_pillow_preview(source, partial, _JPEG_MAX_EDGE, quality=quality)
        os.replace(partial, target)
    finally:
        partial.unlink(missing_ok=True)


def preview_shape(path: Path) -> str:
    """How a thumbnail shows: its pixels turned by its EXIF orientation, as
    the browser draws it. "portrait" / "landscape" / "square", or "" when it
    can't be read. Only the header is read."""
    try:
        with Image.open(path) as image:
            width, height = image.size
            orientation = image.getexif().get(_ORIENTATION_TAG) or 1
    except Exception:
        return ""
    if orientation in (5, 6, 7, 8):
        width, height = height, width
    if not width or not height:
        return ""
    return "portrait" if height > width else "landscape" if width > height else "square"


@dataclass(slots=True)
class PreviewResult:
    asset_id: str
    kind: str
    relative_path: str
    width: int | None
    height: int | None
    status: str


def _full(error: BaseException) -> bool:
    return isinstance(error, OSError) and error.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", -1))


class PreviewService:
    def __init__(self, catalog: CatalogPaths, *, space: JobSpace | None = None) -> None:
        self.catalog = catalog
        self.space = space

    def output_path(self, asset_id: str, kind: str) -> Path:
        directory = self.catalog.previews_dir if kind == "preview" else self.catalog.previews_hd_dir
        shard = asset_id[:2]
        target_dir = directory / shard
        target_dir.mkdir(parents=True, exist_ok=True)
        return target_dir / f"{asset_id}.jpg"

    def relative_output_path(self, path: Path) -> str:
        return str(path.relative_to(self.catalog.root))

    def _atomic(self, output_path: Path, render, validate=None) -> Path:
        """Render into a temp file in the same directory, then atomically replace
        the final path. Concurrent renders of the same asset — the editor's
        quick-register (resident process) and the watched-import batch (a
        separate detached job process) can overlap — otherwise both wrote the
        final JPEG IN PLACE and corrupted/truncated each other. With temp+replace
        each writes its own temp and the last os.replace wins, so the preview file
        is never observed half-written or interleaved.
        """
        output_path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=str(output_path.parent), prefix=f".{output_path.stem}.", suffix=".tmp.jpg")
        os.close(fd)
        tmp = Path(tmp_name)
        try:
            render(tmp)
            if validate is not None:
                validate()
            os.replace(tmp, output_path)  # atomic within the same filesystem
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
        return output_path

    def _preview_on_disk(self, asset_id: str, kind: str) -> bool:
        """A previously-'ready' preview is only usable if its file is still on
        disk and non-empty. Guards against a preview left missing or truncated so
        the batch re-renders it instead of trusting a stale DB status — with
        atomic writes this lets broken previews self-heal on the next pass."""
        directory = self.catalog.previews_dir if kind == "preview" else self.catalog.previews_hd_dir
        path = directory / asset_id[:2] / f"{asset_id}.jpg"
        try:
            return path.exists() and path.stat().st_size > 0
        except OSError:
            return False

    def generate_for_row(self, row, kind: str, force: bool = False) -> PreviewResult:
        if kind not in KIND_SIZES:
            raise ValueError(f"unsupported preview kind: {kind}")

        source_path = Path(row["canonical_path"])
        output_path = self.output_path(row["asset_id"], kind)
        if output_path.exists() and not force:
            width = row["width"] if "width" in row.keys() else None
            height = row["height"] if "height" in row.keys() else None
            return PreviewResult(
                asset_id=row["asset_id"],
                kind=kind,
                relative_path=self.relative_output_path(output_path),
                width=width,
                height=height,
                status="ready",
            )

        source_marker = validate_source_ready(source_path)

        def validate() -> None:
            validate_source_unchanged(source_path, source_marker)

        if formats.kind_of(source_path) == "audio":
            has_cover = _row_metadata(row).get("has_cover")
            if has_cover is None:  # indexed before the catalog recorded covers
                has_cover = audio.probe(source_path).get("has_cover")
            art = audio.cover_bytes(source_path) if has_cover else None
            try:
                if not art:
                    raise ValueError("no embedded image")
                # Audio tags can contain arbitrary binary data. Check the
                # format and pixel count before allowing a full decode.
                with Image.open(BytesIO(art), formats=("JPEG", "PNG", "WEBP", "GIF")) as picture:
                    if picture.width * picture.height > 25_000_000:
                        raise ValueError("oversize cover")
                rendered = self._atomic(
                    output_path, lambda tmp: render_pillow_preview(BytesIO(art), tmp, KIND_SIZES[kind]), validate=validate
                )
            except (OSError, ValueError, Image.DecompressionBombError, SyntaxError) as error:
                if _full(error):
                    raise
                # A damaged or removed cover doesn't make a track unplayable.
                validate()
                output_path.unlink(missing_ok=True)
                return PreviewResult(row["asset_id"], kind, "", None, None, "no-cover")
        elif video.is_video(source_path):
            # Videos: a poster frame via the video tool (AVFoundation on the
            # Mac, FFmpeg on Windows). Where there is Quick Look it is the
            # fallback; elsewhere the tool's own error is the one to report,
            # not "qlmanage not found". Not for a video macOS can't read:
            # `qlmanage -t` never returns on it, and each one (every MKV and
            # WebM) held a render thread for the whole timeout.
            def _poster(tmp: Path) -> None:
                if not video.poster(source_path, tmp, max_edge=KIND_SIZES[kind]):
                    raise RuntimeError("video poster unavailable")
            try:
                rendered = self._atomic(output_path, _poster, validate=validate)
            except (SourceNotReadyError, video.UnreadableVideoError):
                raise
            except Exception as error:
                if _full(error) or not has_image_io():
                    raise
                rendered = self._render_with_quicklook(
                    source_path, output_path, KIND_SIZES[kind], validate=validate
                )
        elif formats.kind_of(source_path) == "raw":
            rendered = self._render_raw(source_path, output_path, kind, _row_metadata(row), validate=validate)
        else:
            rendered = self._render_image(
                source_path, output_path, KIND_SIZES[kind], validate=validate
            )

        return PreviewResult(
            asset_id=row["asset_id"],
            kind=kind,
            relative_path=self.relative_output_path(rendered),
            width=row["width"] if "width" in row.keys() else None,
            height=row["height"] if "height" in row.keys() else None,
            status="ready",
        )

    def generate_batch(
        self,
        connection,
        kind: str,
        asset_type: str | None = None,
        limit: int | None = None,
        force: bool = False,
        progress_callback: ProgressCallback | None = None,
        paths: list[Path] | None = None,
        force_paths: list[Path] | None = None,
        analyze_colors: bool = True,
        analyze_visual: bool = True,
        paths_are_files: bool = False,
    ) -> dict[str, int]:
        rows = list_assets_for_preview(
            connection,
            asset_type=asset_type,
            kind=kind,
            limit=limit,
            paths=paths,
            paths_are_files=paths_are_files,
        )
        # The thumbnail is the look-alike sample and the colour sample too
        # (its hash, on a Mac its feature print, and its palette). They are
        # read in the render threads next to the renders, while the file is
        # still in the cache: the print costs ~10 ms a photo and the palette
        # ~11 ms, a minute or more of a big import if taken one by one on
        # this thread, which also does every write. Only the grouping and the
        # writes happen here. One analyzer for the batch, made when first needed.
        visual: VisualAnalyzer | None = None

        def visual_applies(asset_type_of_row: str, relative_path: str | None) -> bool:
            return bool(analyze_visual and kind == "preview" and asset_type_of_row in VISUAL_ASSET_TYPES and relative_path)

        def colors_apply(asset_type_of_row: str) -> bool:
            return analyze_colors and kind == "preview" and asset_type_of_row == "image"

        def analyzer() -> VisualAnalyzer:
            nonlocal visual
            if visual is None:
                from .visual import helper_path_from_env

                visual = VisualAnalyzer(connection, helper_path_from_env())
            return visual

        def render_and_measure(row, row_force: bool):
            """A render thread's work: the preview, and what the look-alike
            index and the colour filter need from it. The palette is empty
            when the preview can't be read; the photo is then left without
            colours and the next colours pass tries again."""
            result = self.generate_for_row(row, kind=kind, force=row_force)
            measured = None
            swatches: list[dict] = []
            if result.status == "ready" and result.relative_path:
                preview_path = self.catalog.root / result.relative_path
                if visual_applies(row["asset_type"], result.relative_path):
                    measured = analyzer().measure(result.asset_id, preview_path)
                if colors_apply(row["asset_type"]):
                    swatches = extract_palette(preview_path)
            return result, measured, swatches

        forced = {str(path.resolve()) for path in (force_paths or [])}
        generated = 0
        skipped = 0
        failed = 0
        deferred = 0
        processed = 0
        total = len(rows)
        report_progress(progress_callback, phase="generate_previews", processed=0, total=total, generated=0, skipped=0, failed=0, deferred=0)

        if self.space:
            self.space.check_catalog()

        # Split rows into skip vs work
        to_render = []
        for row in rows:
            # Skip Path.resolve() when nothing is forced: on a network share
            # resolving every unchanged photo's path costs a round trip each.
            row_force = (
                force or row["existing_status"] == STALE_PREVIEW
                or (bool(forced) and str(Path(row["canonical_path"]).resolve()) in forced)
            )
            no_cover = row["asset_type"] == "audio" and row["existing_status"] == "no-cover"
            if not row_force and (no_cover or (
                row["existing_relative_path"] and row["existing_status"] == "ready" and self._preview_on_disk(row["asset_id"], kind)
            )):
                # A preview from before colours existed: read its colours now.
                if colors_apply(row["asset_type"]) and not row["has_colors"]:
                    analyze_asset_colors(connection, row["asset_id"], self.catalog.root / row["existing_relative_path"])
                    connection.commit()
                # A preview from before the look-alike index: measure it now.
                if not row["has_visual"] and visual_applies(row["asset_type"], row["existing_relative_path"]):
                    analyzer().analyze(row["asset_id"], row["asset_type"], self.catalog.root / row["existing_relative_path"])
                    connection.commit()
                if self.space:
                    self.space.check_catalog()
                skipped += 1
                processed += 1
                report_progress(
                    progress_callback,
                    phase="generate_previews",
                    processed=processed,
                    total=total,
                    generated=generated,
                    skipped=skipped,
                    failed=failed,
                    deferred=deferred,
                )
            else:
                to_render.append((row, row_force))

        # Only one render per worker in flight. A space wait on this thread
        # must stop the pool too, even on a whole-library preview job.
        # Whatever has finished is written and committed in one go before
        # waiting for the next render: an open transaction holds the catalog's
        # write lock, and other processes (the app's own reads and writes)
        # would wait on renders. One commit per preview instead cost most of a
        # batch on a network volume, where SQLite has no WAL and each commit is
        # several round trips to the server.
        try:
            with ThreadPoolExecutor(max_workers=_MAX_WORKERS) as pool:
                if any(visual_applies(row["asset_type"], "x") for row, _ in to_render):
                    analyzer()  # before the threads start: the model probe is theirs to share
                directory = self.catalog.previews_dir if kind == "preview" else self.catalog.previews_hd_dir
                futures: dict = {}
                retried = set()
                to_render.reverse()
                try:
                    while to_render or futures:
                        if to_render and self.space:
                            self.space.check_catalog()
                            self.space.check(directory)
                        while to_render and len(futures) < _MAX_WORKERS:
                            row, row_force = to_render.pop()
                            waits = self.space.wait_count if self.space else 0
                            futures[pool.submit(render_and_measure, row, row_force)] = (row, row_force, waits)
                        done, _ = wait(futures, return_when=FIRST_COMPLETED)
                        for future in done:
                            row, row_force, waits = futures.pop(future)
                            try:
                                result, measured, swatches = future.result()
                                if swatches:
                                    replace_asset_colors(connection, result.asset_id, swatches)
                                if measured is not None:
                                    analyzer().store(result.asset_id, row["asset_type"], *measured)
                                # And how it shows (portrait / landscape), for the filter.
                                if kind == "preview" and row["asset_type"] != "audio" and result.relative_path:
                                    set_display_shape(connection, result.asset_id, preview_shape(self.catalog.root / result.relative_path), commit=False)
                                upsert_preview_entry(
                                    connection,
                                    asset_id=result.asset_id,
                                    kind=result.kind,
                                    relative_path=result.relative_path,
                                    width=result.width,
                                    height=result.height,
                                    status=result.status,
                                    commit=False,
                                )
                                if result.status == "no-cover":
                                    skipped += 1
                                else:
                                    generated += 1
                            except SourceNotReadyError:
                                # Keep an existing good preview/DB entry. A later watcher
                                # change event retries after the editor finishes writing.
                                deferred += 1
                            except Exception as error:
                                # A full destination is not a broken photo. Leave its
                                # previous preview and catalog entry intact.
                                if isinstance(error, sqlite3.Error):
                                    raise
                                # Native decoders sometimes report a generic exit
                                # code. Probe both volumes again before blaming the
                                # photo. A render in flight can fail while another
                                # worker is waiting and the disk has since recovered.
                                waited = self.space and waits != self.space.wait_count and row["asset_id"] not in retried
                                if waited or _full(error) or space_issue(directory) or space_issue(self.catalog.root):
                                    if not self.space or row["asset_id"] in retried:
                                        raise
                                    retried.add(row["asset_id"])
                                    self.space.recheck()
                                    to_render.append((row, row_force))
                                    continue
                                upsert_preview_entry(
                                    connection,
                                    asset_id=row["asset_id"],
                                    kind=kind,
                                    relative_path="",
                                    width=None,
                                    height=None,
                                    status="failed",
                                    commit=False,
                                )
                                failed += 1
                            processed += 1
                            report_progress(
                                progress_callback,
                                phase="generate_previews",
                                processed=processed,
                                total=total,
                                generated=generated,
                                skipped=skipped,
                                failed=failed,
                                deferred=deferred,
                            )
                        connection.commit()
                except BaseException:
                    pool.shutdown(wait=False, cancel_futures=True)
                    connection.commit()  # keep previews finished before the cancel
                    raise
            connection.commit()
        finally:
            if visual is not None:
                visual.close()
        return {"generated": generated, "skipped": skipped, "failed": failed, "deferred": deferred, "total": total}

    def _render_image(self, source_path: Path, output_path: Path, size: int, validate=None) -> Path:
        """Processed images (JPEG, PNG, HEIC, TIFF, WebP, AVIF) render with
        Pillow on every platform; Windows has no sips. On a Mac, JPEG and
        HEIF go through Image I/O first (image_io_previews: the same preview,
        a HEIF ten times sooner), and whatever it declines or fails on goes
        on to Pillow. A file Pillow can't read falls back to sips where it
        exists (macOS's Image I/O reads a few formats Pillow doesn't), so
        nothing that rendered before fails. Not a JPEG XL: sips is what
        Pillow has read it with (jxl_image.py), and of one cut short it
        makes a black picture."""
        helper_path = image_io_previews.helper_for(source_path)
        if helper_path is not None:
            try:
                return self._render_with_image_io(helper_path, source_path, output_path, size, validate=validate)
            except SourceNotReadyError:
                raise
            except Exception as error:
                if _full(error):
                    raise
                # Pillow, below
        try:
            return self._render_with_pillow(source_path, output_path, size, validate=validate)
        except SourceNotReadyError:
            raise
        except Exception as error:
            if _full(error) or not has_image_io() or source_path.suffix.lower() == ".jxl":
                raise
            return self._render_with_sips(source_path, output_path, size, validate=validate)

    def _render_with_image_io(self, helper_path: Path, source_path: Path, output_path: Path, size: int, validate=None) -> Path:
        return self._atomic(
            output_path, lambda tmp: image_io_previews.render(helper_path, source_path, tmp, size), validate=validate
        )

    def _render_with_pillow(self, source_path: Path, output_path: Path, size: int, validate=None) -> Path:
        return self._atomic(output_path, lambda tmp: render_pillow_preview(source_path, tmp, size), validate=validate)

    def _render_with_sips(self, source_path: Path, output_path: Path, size: int, validate=None) -> Path:
        # sips renders at full size and Pillow scales: `sips -Z` gives a black
        # image for a floating-point RGB TIFF (Photoshop's 32-bit HDR) that
        # sips without -Z renders right (imagecodecs-samples, 2026-11-02).
        def render(tmp: Path) -> None:
            with tempfile.TemporaryDirectory(prefix="media-workspace-sips-") as temp_dir:
                full = Path(temp_dir) / "full.jpg"
                subprocess.run(
                    ["sips", "-s", "format", "jpeg", "--out", str(full), str(source_path)],
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=_IMAGE_IO_TIMEOUT_SECONDS,
                    **no_window(),
                )
                render_pillow_preview(full, tmp, size)

        return self._atomic(output_path, render, validate=validate)

    def _render_with_quicklook(self, source_path: Path, output_path: Path, size: int, validate=None) -> Path:
        with tempfile.TemporaryDirectory(prefix="media-workspace-ql-") as temp_dir:
            # Hangs on a file it can't read: a RAW comes here only once Image
            # I/O is known to open it (_render_raw).
            subprocess.run(
                ["qlmanage", "-t", "-s", str(size), "-o", temp_dir, str(source_path)],
                check=True,
                capture_output=True,
                text=True,
                timeout=_IMAGE_IO_TIMEOUT_SECONDS,
                **no_window(),
            )
            generated = Path(temp_dir) / f"{source_path.name}.png"
            if not generated.exists():
                raise FileNotFoundError(f"Quick Look did not render {source_path}")
            _reject_black(generated)
            return self._atomic(output_path, lambda tmp: subprocess.run(
                ["sips", "-s", "format", "jpeg", "--out", str(tmp), str(generated)],
                check=True,
                capture_output=True,
                text=True,
                **no_window(),
            ), validate=validate)

    def _render_raw(self, source_path: Path, output_path: Path, kind: str, metadata: dict, validate=None) -> Path:
        """RAW has no displayable original (the renderer can't decode .cr3/.arw),
        so its preview IS the ceiling. In order:

        1. the JPEG the camera embedded, through LibRaw, when it is big enough
           for the tier: most cameras embed it at full size, so the lightbox
           still zooms to real detail, at a few hundred ms and no demosaic;
        2. on macOS, Image I/O: Quick Look for the thumbnail, sips at full
           size for HD (Quick Look when sips comes out black), with timeouts.
           Not for a RAW this macOS can't open: Quick Look would hang on it;
        3. a LibRaw decode in a child process (the only decoder on Windows,
           and the one for files Image I/O can't open, such as IIQ);
        4. whatever the camera embedded, whatever its size.

        The camera's colour space (Adobe RGB) and, for the HD tier, its EXIF
        come from the metadata already in the catalog."""
        hd = kind == "preview-hd"
        size = _JPEG_MAX_EDGE if hd else KIND_SIZES[kind]
        icc = adobe_rgb_icc() if _is_adobe_rgb(metadata) else None
        embedded = raw_decode.embedded_preview(source_path)

        def from_embedded(tmp: Path) -> None:
            assert embedded is not None
            exif = _exif_from_metadata(metadata, embedded.orientation) if hd else None
            render_pillow_preview(BytesIO(embedded.data), tmp, size, orientation=embedded.orientation, icc_profile=icc, exif=exif)

        if embedded and max(embedded.width, embedded.height) >= _RAW_EMBEDDED_MIN_EDGE[kind]:
            return self._atomic(output_path, from_embedded, validate=validate)
        # For HD sips itself is the question: it fails at once on what Image I/O
        # can't open.
        if has_image_io() and (hd or _image_io_opens(source_path)):
            try:
                if not hd:
                    return self._render_with_quicklook(source_path, output_path, KIND_SIZES[kind], validate=validate)
                try:
                    return self._render_raw_fullres(source_path, output_path, validate=validate)
                except BlackRenderError:
                    # Quick Look renders what sips turns black; only then, as
                    # it hangs on what sips can't open at all (IIQ).
                    return self._render_with_quicklook(source_path, output_path, _RAW_DECODE_HD_EDGE, validate=validate)
            except SourceNotReadyError:
                raise
            except Exception as error:
                if _full(error):
                    raise
                # failed, hung or came out black: LibRaw next
        if raw_decode.available():
            try:
                decode_edge = _RAW_DECODE_HD_EDGE if hd else KIND_SIZES[kind]
                return self._atomic(output_path, lambda tmp: raw_decode.decode_in_child(source_path, tmp, decode_edge), validate=validate)
            except SourceNotReadyError:
                raise
            except Exception as error:
                if _full(error):
                    raise
        if embedded:
            return self._atomic(output_path, from_embedded, validate=validate)
        raise ValueError(f"no preview for {source_path.name}: nothing embedded and no decoder could read it")

    def _render_raw_fullres(self, source_path: Path, output_path: Path, validate=None) -> Path:
        # Full native-resolution JPEG straight from the RAW (Image I/O decodes
        # CR2/CR3/ARW/NEF/DNG). No --resampleHeightWidthMax, so the long edge is
        # the sensor's native size — the displayable stand-in for the RAW.
        def render(tmp: Path) -> None:
            subprocess.run(
                ["sips", "-s", "format", "jpeg", "--out", str(tmp), str(source_path)],
                check=True,
                capture_output=True,
                text=True,
                timeout=_IMAGE_IO_TIMEOUT_SECONDS,
                **no_window(),
            )
            _reject_black(tmp)

        return self._atomic(output_path, render, validate=validate)
