"""Derived-version operations callable without the UI.

- register_image_file: file on disk → catalog asset, RAW binding inherited
  from its origin, attached to the origin's resource set as a derived version,
  previews generated. What quick-register runs for every file the app writes
  (the editor's saves, collages, an agent's crops), and the AI repaint job.
- export_assets_to_dir: copy/resize/transcode assets into a destination folder
  (no catalog writes).
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path
from uuid import uuid4

from PIL import ExifTags, Image, ImageOps

from . import formats
from .catalog import CatalogPaths
from .config import Thresholds
from .db import (
    STALE_PREVIEW,
    attach_asset_to_resource_set,
    drop_edit_recipe,
    get_resource_set_for_asset,
    manual_location_of_file,
    mark_previews_stale,
    reassign_asset_to_resource_set,
    set_display_shape,
    store_edit_recipe,
    upsert_image_asset,
    upsert_preview_entry,
    upsert_registry,
)
from .metadata import extract_image_candidate
from .models import MatchDecision
from .preview_service import PreviewService, preview_shape
from .reverse_lookup import resolve_image

# Formats Pillow reads well enough to be the source of an export (the registry's
# export_source rows), and what they can be written as.
SUPPORTED_IMAGE_EXTS = formats.EXPORT_SOURCE_EXTENSIONS
EXT_BY_FORMAT = {name: spec.extension for name, spec in formats.EXPORT_FORMATS.items()}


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


def register_image_file(
    connection,
    catalog: CatalogPaths,
    image_path: Path,
    origin_path: Path | None = None,
    collage_source_ids: list[str] | None = None,
    version_kind: str = "derived",
    *,
    edit_recipe_file: Path | None = None,
    drop_recipe: bool = False,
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

    `edit_recipe_file`: what the file was saved from, to edit it again from
    its original; `drop_recipe`: it is another picture now, without one. The
    answer's `edit_recipe` then says what came of it (db/edit_recipes.py).
    With neither, the recipe it has is left alone and nothing is said.
    """
    image_path = image_path.resolve()
    before = _file_stats(connection, image_path)
    candidate = extract_image_candidate(image_path)
    asset_id = upsert_image_asset(connection, candidate, commit=False)
    known = before is not None
    # Size and time: an older version stored another kind of fingerprint for a
    # RAW's output (head-only), which differs for a file that did not change.
    rewritten = known and before != (int(candidate.file_size), str(candidate.modified_time))
    if rewritten:
        mark_previews_stale(connection, asset_id)
    connection.commit()
    # Or it was, and the process taking it in was stopped before its previews.
    rewritten = rewritten or _has_stale_previews(connection, asset_id)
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

    # Before the previews, which take longest: a process stopped in them
    # leaves the recipe stored.
    edit_recipe: dict | None = None
    if edit_recipe_file:
        edit_recipe = store_edit_recipe(connection, asset_id, image_path, edit_recipe_file, origin_asset_id=origin_asset_id)
    elif drop_recipe:
        edit_recipe = drop_edit_recipe(connection, asset_id, image_path)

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
        **({"edit_recipe": edit_recipe} if edit_recipe else {}),
    }


def _has_stale_previews(connection, asset_id: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM preview_entries WHERE asset_id = ? AND status = ?", (asset_id, STALE_PREVIEW)
    ).fetchone() is not None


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


def _unique_dest(dest_dir: Path, stem: str, suffix: str) -> Path:
    candidate = dest_dir / f"{stem}{suffix}"
    counter = 1
    while candidate.exists():
        candidate = dest_dir / f"{stem}-{counter}{suffix}"
        counter += 1
    return candidate


def _exif_with_position(image: Image.Image, latitude: float, longitude: float) -> bytes:
    """The photo's EXIF with this for its GPS, whatever its own was of."""
    def degrees(value: float) -> tuple[float, float, float]:
        minutes, seconds = divmod(round(abs(value) * 3600, 4), 60)
        whole, minutes = divmod(minutes, 60)
        return whole, minutes, round(seconds, 4)

    exif = image.getexif()
    gps = exif.get_ifd(ExifTags.IFD.GPSInfo)
    gps.clear()
    gps.update({
        ExifTags.GPS.GPSLatitudeRef: "S" if latitude < 0 else "N", ExifTags.GPS.GPSLatitude: degrees(latitude),
        ExifTags.GPS.GPSLongitudeRef: "W" if longitude < 0 else "E", ExifTags.GPS.GPSLongitude: degrees(longitude),
    })
    return exif.tobytes()


def export_assets_to_dir(
    connection,
    asset_ids: list[str],
    dest_dir: Path,
    max_edge: int | None = None,
    fmt: str | None = None,
    quality: int = 90,
) -> list[dict]:
    """Copy assets out of the library, optionally resizing/transcoding.

    Pure file operation — writes nothing to the catalog. A copy that is encoded
    anew says where the user put the photo; one that isn't is the file as it is.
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
                position = manual_location_of_file(connection, str(src))
                if position:
                    exif_bytes = _exif_with_position(im, position["latitude"], position["longitude"])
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
