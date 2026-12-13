"""Derived-version operations callable without the UI.

- register_image_file: file on disk → catalog asset, RAW binding inherited
  from its origin, attached to the origin's resource set as a derived version,
  previews generated. Shared by quick-register (editor exports) and
  create-derived (agent/CLI crops).
- create_derived_crop: crop an existing export to an aspect ratio, write the
  result into the catalog's derived/ dir and register it.
- export_assets_to_dir: copy/resize/transcode assets into a destination folder
  (no catalog writes).
"""
from __future__ import annotations

import json
import ntpath
import os
import shutil
import sys
from pathlib import Path
from uuid import uuid4

from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps

from . import formats
from .catalog import CatalogPaths
from .config import Thresholds
from .db import (
    attach_asset_to_resource_set,
    get_resource_set_for_asset,
    reassign_asset_to_resource_set,
    set_display_shape,
    upsert_image_asset,
    upsert_preview_entry,
    upsert_registry,
)
from .metadata import extract_image_candidate
from .models import MatchDecision
from .preview_service import PreviewService, preview_shape
from .reverse_lookup import resolve_image

# Formats Pillow reads well enough to be the source of a crop or an export
# (the registry's export_source rows), and what they can be written as.
SUPPORTED_IMAGE_EXTS = formats.EXPORT_SOURCE_EXTENSIONS
EXT_BY_FORMAT = {name: spec.extension for name, spec in formats.EXPORT_FORMATS.items()}


def parse_ratio(value: str) -> tuple[float, float]:
    """'4:3' / '16:9' / '1:1' → (w, h). Raises ValueError on junk."""
    parts = str(value).replace("x", ":").split(":")
    if len(parts) != 2:
        raise ValueError(f"invalid ratio {value!r}; expected like '4:3'")
    w, h = float(parts[0]), float(parts[1])
    if w <= 0 or h <= 0:
        raise ValueError(f"invalid ratio {value!r}; sides must be positive")
    return w, h


def _crop_box(width: int, height: int, ratio_w: float, ratio_h: float, gravity: str) -> tuple[int, int, int, int]:
    target = ratio_w / ratio_h
    current = width / height
    if abs(current - target) < 1e-6:
        return (0, 0, width, height)
    if current > target:
        crop_w, crop_h = round(height * target), height
    else:
        crop_w, crop_h = width, round(width / target)
    x0 = (width - crop_w) // 2
    y0 = (height - crop_h) // 2
    if gravity == "top":
        y0 = 0
    elif gravity == "bottom":
        y0 = height - crop_h
    elif gravity == "left":
        x0 = 0
    elif gravity == "right":
        x0 = width - crop_w
    return (x0, y0, x0 + crop_w, y0 + crop_h)


def _save_image(image: Image.Image, dest: Path, *, exif_bytes: bytes | None, quality: int) -> None:
    suffix = dest.suffix.lower()
    kwargs: dict = {}
    if exif_bytes:
        kwargs["exif"] = exif_bytes
    if suffix in (".jpg", ".jpeg"):
        if image.mode not in ("RGB", "L"):
            image = image.convert("RGB")
        kwargs.update(quality=quality, subsampling=1, optimize=True)
    elif suffix == ".webp":
        kwargs.update(quality=quality)
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.save(dest, **kwargs)


def crop_image_to_ratio(src: Path, dest: Path, ratio: str, gravity: str = "center", quality: int = 95) -> dict:
    ratio_w, ratio_h = parse_ratio(ratio)
    with Image.open(src) as source:
        # Normalize pixel orientation; exif_transpose strips the Orientation
        # tag from the copy's EXIF so re-embedding it is safe.
        im = ImageOps.exif_transpose(source)
        exif_bytes = im.info.get("exif")
        box = _crop_box(im.width, im.height, ratio_w, ratio_h, gravity)
        cropped = im.crop(box)
        _save_image(cropped, dest, exif_bytes=exif_bytes, quality=quality)
        return {"width": cropped.width, "height": cropped.height, "box": list(box)}


def register_image_file(
    connection,
    catalog: CatalogPaths,
    image_path: Path,
    origin_path: Path | None = None,
    collage_source_ids: list[str] | None = None,
    version_kind: str = "derived",
) -> dict:
    """Register a finished file as an export asset (ported from quick-register).

    Inherits the RAW binding from origin_path when given (skipping the
    matcher), attaches the asset to the origin's resource set as a derived
    version, and generates both preview sizes.

    A file the catalog has under this path already was written anew (every
    caller registers a file it has just written: here, an export that
    replaced it). It keeps its asset_id; it joins the origin's resource set
    where it can leave its old one whole (see _rejoin_origin), and a
    collage's sources become the new ones. Where the catalog still has its
    old size and time, its previews and colours are made again, and its
    look-alike measures dropped for the look-alike pass to take again (see
    _remake_previews); where it has the new ones, an auto-sync folder's
    watcher got there first: its auto import re-read the file and forced its
    previews (job_runner's force_paths), and measured it.
    """
    image_path = image_path.resolve()
    before = _file_stats(connection, image_path)
    candidate = extract_image_candidate(image_path, fingerprint_mode="head-only")
    asset_id = upsert_image_asset(connection, candidate, commit=True)
    known = before is not None
    # Size and time: the fingerprint is of another kind (head-only) than an
    # import's, so it differs for a file that did not change.
    rewritten = known and before != (int(candidate.file_size), str(candidate.modified_time))
    origin_asset_id = None

    match_status = "unmatched"
    match_score = 0.0
    raw_asset_id = None
    origin_is_raw = False
    if origin_path:
        origin = str(origin_path.resolve())
        origin_asset_row = connection.execute(
            """
            SELECT asset_files.asset_id, assets.asset_type
            FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
            WHERE asset_files.path = ?
            """,
            (origin,),
        ).fetchone()
        origin_asset_id = str(origin_asset_row["asset_id"]) if origin_asset_row else None
        origin_is_raw = bool(origin_asset_row) and origin_asset_row["asset_type"] == "raw"
        origin_row = None if origin_is_raw else connection.execute(
            """
            SELECT registry.raw_asset_id, registry.score
            FROM asset_files
            JOIN image_lookup_registry AS registry ON registry.image_asset_id = asset_files.asset_id
            WHERE asset_files.path = ?
              AND registry.raw_asset_id IS NOT NULL
            """,
            (origin,),
        ).fetchone()
        if origin_is_raw and not collage_source_ids:
            # Made from the RAW itself (the editor, a split, an AI repaint):
            # the RAW is its source, as a RAW is linked to an export —
            # through the registry, never a resource set (repair-resource-sets
            # takes RAWs out of sets). Confirmed, because the matcher never
            # offers a RAW imported as a photo as a candidate, so a later
            # re-resolve of this file would otherwise unlink it.
            raw_asset_id = origin_asset_id
            match_score = 1.0
            match_status = "manual_confirmed"
        elif origin_row:
            raw_asset_id = origin_row[0]
            match_score = origin_row[1] or 1.0
            match_status = "auto_bound"

    if not raw_asset_id:
        thresholds = Thresholds()
        decision = resolve_image(connection, image_path, thresholds=thresholds, refresh=True)
        match_status = decision.status
        match_score = decision.score
        raw_asset_id = decision.raw_asset_id
    else:
        reg_decision = MatchDecision(
            image_asset_id=asset_id,
            image_path=image_path,
            status=match_status,
            score=match_score,
            raw_asset_id=raw_asset_id,
            feature_vector={},
        )
        upsert_registry(connection, reg_decision, commit=True)

    collage_source_ids = collage_source_ids or []
    if collage_source_ids:
        # Collage gets its own resource set, not joined to any source's set
        attach_asset_to_resource_set(
            connection,
            asset_id,
            origin_asset_id=None,
            version_kind="import",
            commit=True,
        )
    else:
        # A RAW origin is linked above; its export heads a set of its own.
        set_origin = None if origin_is_raw else origin_asset_id
        if known and set_origin and set_origin != asset_id:
            _rejoin_origin(connection, asset_id, set_origin, version_kind)
        attach_asset_to_resource_set(
            connection,
            asset_id,
            origin_asset_id=set_origin,
            version_kind=version_kind if set_origin else "import",
            commit=True,
        )

    preview_service = PreviewService(catalog)
    if rewritten:
        _remake_previews(connection, preview_service, asset_id, image_path)
    row = None if rewritten else connection.execute(
        """
        SELECT asset_id, asset_type, canonical_path, extension,
               json_extract(metadata_json, '$.width') AS width,
               json_extract(metadata_json, '$.height') AS height
        FROM assets WHERE asset_id = ?
        """,
        (asset_id,),
    ).fetchone()
    if row:
        try:
            preview_result = preview_service.generate_for_row(row, kind="preview", force=False)
            upsert_preview_entry(connection, asset_id, "preview", preview_result.relative_path, preview_result.width, preview_result.height, preview_result.status)
            if preview_result.relative_path:
                set_display_shape(connection, asset_id, preview_shape(catalog.root / preview_result.relative_path), commit=False)
            preview_hd_result = preview_service.generate_for_row(row, kind="preview-hd", force=False)
            upsert_preview_entry(connection, asset_id, "preview-hd", preview_hd_result.relative_path, preview_hd_result.width, preview_hd_result.height, preview_hd_result.status)
            connection.commit()
        except Exception as e:
            print(f"Warning: preview generation failed: {e}", file=sys.stderr)

    if collage_source_ids:
        if known:
            # A batch collage's page written over: made of these photos now.
            connection.execute(
                "DELETE FROM asset_links WHERE parent_asset_id = ? AND relation_type = 'collage_source'",
                (asset_id,),
            )
        for idx, source_id in enumerate(collage_source_ids):
            connection.execute(
                """
                INSERT INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json, confidence)
                VALUES (?, ?, ?, 'collage_source', ?, 1.0)
                ON CONFLICT(parent_asset_id, child_asset_id, relation_type) DO NOTHING
                """,
                (str(uuid4()), asset_id, source_id, json.dumps({"sort_order": idx})),
            )
        connection.commit()

    return {
        "asset_id": asset_id,
        "image_path": str(image_path),
        "match_status": match_status,
        "score": match_score,
        "raw_asset_id": raw_asset_id,
    }


def _file_stats(connection, image_path: Path) -> tuple[int, str] | None:
    """The size and modified time the catalog has for the file at this path."""
    row = connection.execute(
        """
        SELECT assets.file_size, assets.modified_time
        FROM asset_files JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        """,
        (str(image_path),),
    ).fetchone()
    return None if row is None else (int(row["file_size"]), str(row["modified_time"]))


def _remake_previews(connection, preview_service: PreviewService, asset_id: str, image_path: Path) -> None:
    """Both previews of a file written anew, which are of the old picture,
    and the colours read off the thumbnail, which the colours pass never
    takes again for a photo that has them (as watched.refresh_overwritten
    does for the editor's Overwrite). Its look-alike measures are of the old
    picture too, and are dropped rather than taken here: measuring one photo
    loads the look-alike index of the whole library (VisualIndex), on the
    interactive lane quick-register runs on, once for each file of a set
    written over. Without them it is a photo the look-alike pass has not
    measured yet (list_assets_missing_visual), as every new export is."""
    connection.execute("DELETE FROM asset_visual WHERE asset_id = ?", (asset_id,))
    connection.commit()
    try:
        for kind in ("preview", "preview-hd"):
            preview_service.generate_batch(connection, kind=kind, force=True, paths=[image_path], analyze_visual=False)
    except Exception as e:
        print(f"Warning: preview generation failed: {e}", file=sys.stderr)


def _rejoin_origin(connection, asset_id: str, origin_asset_id: str, version_kind: str) -> None:
    """A file written anew as a version of `origin_asset_id` (an export that
    replaced one of its name) belongs in the origin's resource set. It moves
    there from its old set where that is whole without it: it was alone in it,
    or a version in it. The main photo of a set with other versions stays,
    or they would be left without one."""
    current = get_resource_set_for_asset(connection, asset_id)
    origin = get_resource_set_for_asset(connection, origin_asset_id)
    if current is None or (origin is not None and current["set_id"] == origin["set_id"]):
        return
    others = connection.execute(
        "SELECT COUNT(*) AS n FROM resource_set_items WHERE set_id = ? AND asset_id != ?",
        (current["set_id"], asset_id),
    ).fetchone()["n"]
    if current["role"] == "primary" and others:
        return
    reassign_asset_to_resource_set(
        connection, asset_id, origin_asset_id=origin_asset_id, version_kind=version_kind, commit=True,
    )


def _asset_canonical_path(connection, asset_id: str) -> tuple[str, Path]:
    row = connection.execute(
        "SELECT stem, canonical_path FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if not row:
        raise ValueError(f"unknown asset: {asset_id}")
    path = Path(row["canonical_path"])
    if not path.exists():
        raise ValueError(f"source file missing on disk: {path}")
    return row["stem"], path


def create_derived_crop(connection, catalog: CatalogPaths, asset_id: str, ratio: str, gravity: str = "center") -> dict:
    stem, src = _asset_canonical_path(connection, asset_id)
    if src.suffix.lower() not in SUPPORTED_IMAGE_EXTS:
        raise ValueError(f"unsupported source format for crop: {src.suffix}")
    ratio_label = ratio.replace(":", "x")
    dest = catalog.derived_dir / f"{stem}_crop{ratio_label}_{uuid4().hex[:8]}{src.suffix.lower()}"
    crop_info = crop_image_to_ratio(src, dest, ratio, gravity=gravity)
    payload = register_image_file(connection, catalog, dest, origin_path=src)
    payload.update(
        source_asset_id=asset_id,
        crop_ratio=ratio,
        gravity=gravity,
        width=crop_info["width"],
        height=crop_info["height"],
    )
    return payload


# Default font chain per platform: CJK-capable faces first so Chinese captions
# just work, then a Latin face every install of that system has.
FONT_CANDIDATES = {
    "darwin": [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ],
    # Microsoft YaHei, SimHei, SimSun; under %WINDIR%\Fonts (default_fonts).
    "win32": ["msyh.ttc", "msyh.ttf", "simhei.ttf", "simsun.ttc", "segoeui.ttf", "arial.ttf"],
    "linux": [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ],
}


def default_fonts(platform: str = sys.platform, environ: dict[str, str] | None = None) -> list[str]:
    """The fonts text overlays try, in order, when the caller names none."""
    if platform == "win32":
        fonts_dir = ntpath.join((environ if environ is not None else os.environ).get("WINDIR", "C:\\Windows"), "Fonts")
        return [ntpath.join(fonts_dir, name) for name in FONT_CANDIDATES["win32"]]
    return FONT_CANDIDATES.get(platform, FONT_CANDIDATES["linux"])


def _resolve_font(font_path: str | None, size: int) -> ImageFont.FreeTypeFont:
    candidates = [font_path] if font_path else default_fonts()
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    raise ValueError("no usable font found; pass --font-path")


def _rgba(color: str, opacity: float) -> tuple[int, int, int, int]:
    rgb = ImageColor.getrgb(color)
    alpha = round(255 * max(0.0, min(1.0, opacity)))
    if len(rgb) == 4:
        alpha = round(rgb[3] * max(0.0, min(1.0, opacity)))
        rgb = rgb[:3]
    return (*rgb, alpha)


def render_text_overlay(
    src: Path,
    dest: Path,
    *,
    text: str,
    x: float = 0.5,
    y: float = 0.9,
    size: float = 0.05,
    color: str = "#FFFFFF",
    stroke_color: str | None = "#000000",
    stroke_width: int | None = None,
    opacity: float = 1.0,
    align: str = "center",
    font_path: str | None = None,
    quality: int = 95,
) -> dict:
    """Draw text onto a copy of the image. (x, y) are normalized 0-1 coords of
    the text block CENTER; size is the font height as a fraction of image
    height. Returns the drawn geometry so callers can reason about placement.
    """
    if not text or not text.strip():
        raise ValueError("text is empty")
    with Image.open(src) as source:
        im = ImageOps.exif_transpose(source)
        exif_bytes = im.info.get("exif")
        base = im.convert("RGBA")
        overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        font_size = max(8, round(size * base.height))
        font = _resolve_font(font_path, font_size)
        stroke = stroke_width if stroke_width is not None else max(1, round(font_size * 0.05))
        if not stroke_color:
            stroke = 0
        # Anchor manually via bbox — multiline anchor support varies by Pillow.
        bbox = draw.multiline_textbbox((0, 0), text, font=font, stroke_width=stroke, align=align)
        text_w, text_h = bbox[2] - bbox[0], bbox[3] - bbox[1]
        px = round(x * base.width - text_w / 2 - bbox[0])
        py = round(y * base.height - text_h / 2 - bbox[1])
        draw.multiline_text(
            (px, py),
            text,
            font=font,
            fill=_rgba(color, opacity),
            align=align,
            stroke_width=stroke,
            stroke_fill=_rgba(stroke_color, opacity) if stroke and stroke_color else None,
        )
        out = Image.alpha_composite(base, overlay)
        if dest.suffix.lower() in (".jpg", ".jpeg"):
            out = out.convert("RGB")
        _save_image(out, dest, exif_bytes=exif_bytes, quality=quality)
        return {
            "width": out.width,
            "height": out.height,
            "font_size": font_size,
            "text_box": [px + bbox[0], py + bbox[1], px + bbox[0] + text_w, py + bbox[1] + text_h],
        }


def create_derived_text(connection, catalog: CatalogPaths, asset_id: str, output: Path | None = None, **opts) -> dict:
    """Render text onto an asset. With output: render only (preview, no catalog
    writes). Without: write into derived/ and register as a derived version.
    """
    stem, src = _asset_canonical_path(connection, asset_id)
    if src.suffix.lower() not in SUPPORTED_IMAGE_EXTS:
        raise ValueError(f"unsupported source format for text overlay: {src.suffix}")
    if output is not None:
        info = render_text_overlay(src, output, **opts)
        return {"path": str(output), "registered": False, **info}
    dest = catalog.derived_dir / f"{stem}_text_{uuid4().hex[:8]}{src.suffix.lower()}"
    info = render_text_overlay(src, dest, **opts)
    payload = register_image_file(connection, catalog, dest, origin_path=src)
    payload.update(source_asset_id=asset_id, registered=True, **info)
    return payload


def _unique_dest(dest_dir: Path, stem: str, suffix: str) -> Path:
    candidate = dest_dir / f"{stem}{suffix}"
    counter = 1
    while candidate.exists():
        candidate = dest_dir / f"{stem}-{counter}{suffix}"
        counter += 1
    return candidate


def export_assets_to_dir(
    connection,
    asset_ids: list[str],
    dest_dir: Path,
    max_edge: int | None = None,
    fmt: str | None = None,
    quality: int = 90,
) -> list[dict]:
    """Copy assets out of the library, optionally resizing/transcoding.

    Pure file operation — writes nothing to the catalog.
    """
    dest_dir = dest_dir.expanduser().resolve()
    dest_dir.mkdir(parents=True, exist_ok=True)
    if fmt and fmt not in formats.EXPORT_FORMATS:
        raise ValueError(f"unsupported format: {fmt}")
    results = []
    for asset_id in asset_ids:
        try:
            stem, src = _asset_canonical_path(connection, asset_id)
            needs_pixels = bool(max_edge) or bool(fmt and EXT_BY_FORMAT[fmt] != src.suffix.lower())
            if not needs_pixels:
                dest = _unique_dest(dest_dir, stem, src.suffix.lower())
                shutil.copy2(src, dest)
                results.append({"asset_id": asset_id, "path": str(dest), "resized": False})
                continue
            if src.suffix.lower() not in SUPPORTED_IMAGE_EXTS:
                raise ValueError(f"unsupported source format: {src.suffix}")
            suffix = EXT_BY_FORMAT[fmt] if fmt else src.suffix.lower()
            dest = _unique_dest(dest_dir, stem, suffix)
            with Image.open(src) as source:
                im = ImageOps.exif_transpose(source)
                exif_bytes = im.info.get("exif")
                if max_edge and max(im.size) > max_edge:
                    im.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
                _save_image(im, dest, exif_bytes=exif_bytes, quality=quality)
                results.append({
                    "asset_id": asset_id,
                    "path": str(dest),
                    "resized": True,
                    "width": im.width,
                    "height": im.height,
                })
        except Exception as e:
            results.append({"asset_id": asset_id, "error": str(e)})
    return results
