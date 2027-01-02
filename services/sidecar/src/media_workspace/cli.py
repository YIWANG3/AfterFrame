from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from http.client import HTTPException
from pathlib import Path
from typing import Any
from urllib.error import HTTPError

from . import formats, raw_sources
from .ai_repaint import list_provider_models
from .catalog import ensure_catalog, resolve_catalog
from .config import Thresholds
from .db import (
    add_collection_items,
    add_collection_paths,
    asset_detail,
    assign_faces_to_group,
    browse_collection,
    clear_asset_locations,
    collection_contents,
    confirm_match,
    connect,
    create_collection,
    create_job,
    dedupe_preview_entries,
    delete_collection,
    description_fields,
    find_by_keywords,
    forget_image_roots,
    gc_edit_assets,
    get_asset_location,
    get_edit_recipe,
    get_job,
    get_latest_job,
    get_person_group_detail,
    init_db,
    list_catalog_roots,
    list_collections,
    list_edit_outputs,
    list_image_assets,
    list_map_points,
    list_pending,
    list_person_groups,
    list_similar_person_groups,
    locate_image_asset,
    manual_location_of_file,
    merge_person_groups,
    missing_from_collection,
    move_collection,
    move_collection_items,
    originals_outside_roots,
    raw_pairs,
    reject_match,
    relink_asset,
    relink_assets_from_folder,
    remove_collection_items,
    remove_faces_from_group,
    remove_missing,
    remove_photos,
    remove_raw_from_resource_sets,
    reorder_collections,
    repair_resource_sets,
    request_job_pause,
    request_job_resume,
    resolve_ai_locations,
    row_tags,
    search_index,
    selection_locations,
    set_asset_description,
    set_asset_flag,
    set_asset_location,
    set_asset_locations,
    set_asset_rating,
    set_catalog_path,
    set_person_group_cover,
    set_person_group_name,
    set_person_group_state,
    set_person_groups_state,
    source_twins,
    split_shared_asset_ids,
    summary,
    undo_asset_locations,
    undo_move_collection_items,
    update_collection,
    upsert_catalog_root,
    verify_assets,
)
from .db.folders import list_folders, locate_folder
from .db.raw_sources import candidates_of
from .job_runner import (
    run_ai_repaint_job,
    run_annotation_job,
    run_colors_job,
    run_enrichment_job,
    run_import_job,
    run_orientation_job,
    run_people_index_job,
    run_preview_job,
    run_verify_job,
    run_visual_job,
    run_watched_scan_job,
)
from .metadata import extract_image_candidate, iso_mtime
from .preview_service import PreviewService
from .processes import let_go_of_inherited_pipes
from .provider_http import SentElsewhereError
from .scanner import enrich_raw_assets, scan_raw_directory
from .source_presence import is_local_path
from .watched import changed_media, refresh_overwritten, refresh_paths, scan_new_media

# Without a search of its own, it evaluates the ones smart collections keep.
_LOOKS_WORDS_UP = {"list-collections"}
# run-import-job, run-preview-job, … : the detached background job runners.
JOB_RUNNER_COMMAND = re.compile(r"^run-[a-z-]+-job$")
JOB_BUSY_TIMEOUT_MS = 60_000


def _clip_error(text: str, limit: int = 2000) -> str:
    """A failed command's stderr, cut to what says what went wrong. An argparse
    error is its "prog: error: …" line, kept from the start: the usage before
    it and the "(choose from …)" list after the bad value only grow with every
    command. Anything else keeps its tail, where a traceback ends."""
    errors = [line for line in text.splitlines() if re.match(r"^\S+: error: ", line)]
    if errors:
        return errors[-1][:limit]
    return text[-limit:]


def _serve_loop(args) -> int:
    """Resident mode: amortize interpreter startup across many commands.

    Protocol (line-delimited JSON on stdio):
      request  {"id": <any>, "argv": ["browse-images", "--status", "all", ...]}
      response {"id": <any>, "code": <int>, "stdout": <str>, "error": <str|null>}
      notice   {"indexed": true}, on its own: words find photos now that earlier answers missed (search_index.Keeper)

    Each request re-enters main() with a fresh parse and DB connection — the
    savings come from skipping process spawn + module imports (~150ms), not
    from caching state, so per-command semantics are identical to one-shot.
    """
    import contextlib
    import io
    import sys
    import threading
    import traceback

    # The keeper's thread speaks too, also while a command has sys.stdout.
    stdout, speaking = sys.stdout, threading.Lock()

    def say(message: dict) -> None:
        with speaking:
            stdout.write(json.dumps(message, ensure_ascii=False) + "\n")
            stdout.flush()

    catalog_arg = str(args.catalog)
    say({"ready": True, "catalog": catalog_arg})
    keeper = search_index.Keeper(resolve_catalog(args.catalog).db_path, lambda: say({"indexed": True}))
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            continue
        buf = io.StringIO()
        errbuf = io.StringIO()
        code = 0
        error = None
        keeper.busy()
        try:
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(errbuf):
                code = main(["--catalog", catalog_arg, *[str(a) for a in request.get("argv", [])]])
        except SystemExit as exc:  # argparse errors etc.
            code = int(exc.code) if isinstance(exc.code, int) else 1
            error = str(exc) if exc.code and not isinstance(exc.code, int) else None
        except Exception:  # noqa: BLE001
            code = 1
            error = traceback.format_exc(limit=8)
        if code != 0 and not error and errbuf.getvalue():
            error = _clip_error(errbuf.getvalue())
        say({"id": request.get("id"), "code": code, "stdout": buf.getvalue(), "error": error})
        keeper.idle()
    return 0


def _annotation_from_row(row) -> dict | None:
    """Inline annotation payload for browse rows (same shape as get-annotation).

    Lets the UI hydrate its annotation cache from browse results so switching
    assets renders synchronously — no per-asset fetch, no placeholder flash.
    """
    if row["anno_provider"] is None:
        return None
    from .annotation_location import effective_location
    return {
        "asset_id": row["asset_id"],
        "provider": row["anno_provider"],
        "model": row["anno_model"],
        "schema_version": row["anno_schema_version"],
        "caption": row["anno_caption"],
        # The photo's tags (hand-added and AI alike); ai_tags is what the run proposed.
        "tags": row_tags(row),
        "ai_tags": json.loads(row["anno_tags_json"] or "[]"),
        "location": effective_location(row["image_metadata_json"], json.loads(row["anno_location_json"]) if row["anno_location_json"] else None),
        "detected_text": row["anno_detected_text"],
        "created_at": row["anno_created_at"],
        "updated_at": row["anno_updated_at"],
    }



def _add_search_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--search", default=None)
    parser.add_argument("--found", default=None, help="JSON of what a search came to (find): words, also, ids, filters, alike; - reads it from stdin. Instead of --search")
    parser.add_argument("--complete", action="store_true", help="Wait until the text index has every photo: the answer is copied or written down")


# The grid's refresh while an import runs (useWorkspace.js, live): it needs
# every photo's place down to where the grid is scrolled, but whole rows only
# around what is on screen, and for the photos it has not seen yet. Building
# and sending every row was most of the cost of a refresh far down the grid,
# and every click waited behind it (docs/review/2026-12-05-前后台资源争用梳理.md,
# B10).
def _add_live_refresh_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--packed-index", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--gallery-index", action="store_true", help="Return lightweight gallery rows in browse order")
    parser.add_argument("--full-window", type=int, nargs=2, metavar=("START", "COUNT"), default=None,
                        help="Whole rows only for the COUNT rows from START (0 = the first row of this answer); the others carry their asset_id alone, with id_only: true")
    parser.add_argument("--ids", default=None, help="JSON array of asset ids: only these photos of the view")

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="media_workspace")
    parser.add_argument("--catalog", type=Path, default=Path("data/default.afcatalog"))
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--catalog", type=Path, default=argparse.SUPPRESS)

    subparsers = parser.add_subparsers(dest="command", required=True)

    scan_raw = subparsers.add_parser("scan-raw", parents=[common])
    scan_raw.add_argument("--raw-dir", type=Path, action="append", required=True)
    scan_raw.add_argument("--force", action="store_true")
    scan_raw.add_argument("--workers", type=int)
    scan_raw.add_argument("--fingerprint-mode", choices=["head-tail", "head-only"], default="head-only")
    scan_raw.add_argument("--metadata-profile", choices=["full", "matcher"], default="matcher")

    enrich_raw = subparsers.add_parser("enrich-raw", parents=[common])
    enrich_raw.add_argument("--raw-dir", type=Path, action="append", default=[])
    enrich_raw.add_argument("--limit", type=int)
    enrich_raw.add_argument("--workers", type=int)
    enrich_raw.add_argument("--fingerprint-mode", choices=["head-only"], default="head-only")

    previews = subparsers.add_parser("generate-previews", parents=[common])
    previews.add_argument("--kind", choices=["preview", "preview-hd"], default="preview")
    previews.add_argument("--asset-type", choices=["raw", "image"])
    previews.add_argument("--limit", type=int)
    previews.add_argument("--force", action="store_true")
    previews.add_argument("--path", action="append", dest="paths",
                          help="Limit to specific source file(s)/dir(s); repeatable. Used for on-demand HD generation.")

    decode_raw = subparsers.add_parser(
        "decode-raw", help="Decode a RAW to a JPEG with LibRaw (run as a child process by the preview service)."
    )
    decode_raw.add_argument("--source", type=Path, required=True)
    decode_raw.add_argument("--target", type=Path, required=True)
    decode_raw.add_argument("--size", type=int, required=True)
    decode_raw.add_argument("--full", action="store_true", help="Never at half size (the editor's full-size picture).")

    render_raw_full_parser = subparsers.add_parser(
        "render-raw-full", help="Render a RAW at its full size for the editor (no catalog access)."
    )
    render_raw_full_parser.add_argument("--source", type=Path, required=True)
    render_raw_full_parser.add_argument("--target", type=Path, required=True)

    depth = subparsers.add_parser(
        "compute-depth", help="The macOS compute-depth through ONNX Runtime, where there is no Core ML (no catalog access)."
    )
    depth.add_argument("--source", type=Path, required=True)
    depth.add_argument("--target", type=Path, required=True, help="The depth map, a PNG whatever its name.")
    depth.add_argument("--model", type=Path, required=True)
    depth.add_argument("--orientation", type=int, choices=range(1, 9), default=1, metavar="1-8",
                       help="The EXIF orientation the editor turns the photo by.")

    video_tool = subparsers.add_parser(
        "video-tool",
        help="The macOS video-tool's commands through FFmpeg, where there is no such tool (no catalog access).",
    )
    video_tool.add_argument("action", choices=["probe", "poster", "frames", "transcode"])
    video_tool.add_argument("input", type=Path)
    video_tool.add_argument("output", type=Path, nargs="?", help="The JPEG, the frames' folder or the MP4.")
    video_tool.add_argument("--max-edge", type=int, default=0)
    video_tool.add_argument("--count", type=int)
    video_tool.add_argument("--interval", type=float)
    video_tool.add_argument("--max", type=int, default=20, dest="max_frames")

    refresh_assets = subparsers.add_parser("refresh-assets", parents=[common])
    refresh_assets.add_argument("--path", type=Path, action="append", dest="paths", required=True)

    refresh_overwritten_parser = subparsers.add_parser("refresh-overwritten", parents=[common])
    refresh_overwritten_parser.add_argument("--path", type=Path, required=True)
    refresh_overwritten_parser.add_argument("--as-was", type=Path)
    refresh_overwritten_parser.add_argument("--patient", action="store_true")
    refresh_overwritten_parser.add_argument("--edit-recipe-file", type=Path)

    browse = subparsers.add_parser("browse-images", parents=[common])
    browse.add_argument("--status", choices=["all", "matched", "unmatched", "rated", "recent", "lookalikes", "missing"], required=True)
    browse.add_argument("--limit", type=int, default=120)
    browse.add_argument("--offset", type=int, default=0)
    _add_search_arguments(browse)
    browse.add_argument("--sort", default=None)
    # Structured facet filters (all optional, AND-combined). Passed as a single
    # JSON object to keep the surface small and forward-compatible.
    browse.add_argument("--filters", default=None, help="JSON object of facet filters")
    browse.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed (the base set the filters refine)")
    browse.add_argument("--similar-to", default=None, help="asset id: that photo first, then the ones that look like it, nearest first")
    _add_live_refresh_arguments(browse)

    locate = subparsers.add_parser("locate-image-asset", parents=[common])
    locate.add_argument("--asset-id", required=True)
    locate.add_argument("--status", default="all")
    locate.add_argument("--collection-id", default=None)
    locate.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    _add_search_arguments(locate)
    locate.add_argument("--sort", default=None)
    locate.add_argument("--filters", default=None)
    locate.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed (the base set the filters refine)")

    # Find by list: a client's picks ("1723, 1746") looked up by file name,
    # each keyword on its own, inside one place (a status, a smart
    # collection's --base, or a folder).
    find_kw = subparsers.add_parser("find-by-keywords", parents=[common])
    find_kw.add_argument("--keywords", required=True, help="JSON array of keywords")
    find_kw.add_argument("--status", choices=["all", "matched", "unmatched", "rated", "recent", "lookalikes", "missing"], default="all")
    find_kw.add_argument("--collection-id", default=None)
    find_kw.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    find_kw.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed")
    find_kw.add_argument("--filters", default=None, help="JSON object of facet filters that narrow the place")

    # Lightweight location points for the map. Mirrors the gallery scope
    # (status/collection/search/facets) but ignores filters.geo — the map needs
    # points outside the current viewport to stay navigable.
    map_points = subparsers.add_parser("browse-map-points", parents=[common])
    map_points.add_argument("--status", choices=["all", "matched", "unmatched", "rated", "recent", "lookalikes", "missing"], default="all")
    map_points.add_argument("--collection-id", default=None)
    map_points.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    _add_search_arguments(map_points)
    map_points.add_argument("--filters", default=None, help="JSON object of facet filters (geo key is ignored)")
    map_points.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed (the base set the filters refine)")
    # Coarser AI guesses (admin1/country centroids) look like precise markers
    # in the middle of a state — hidden from the map by default.
    map_points.add_argument("--min-precision", choices=["exact", "locality", "admin1", "country"], default="locality")
    map_points.add_argument("--limit", type=int, default=100000)

    # Backfill: resolve every existing AI annotation's location guess against
    # the offline gazetteer into asset_locations. New annotations resolve
    # inline at save time; this covers the pre-existing ones.
    subparsers.add_parser("resolve-ai-locations", parents=[common])

    # Discover page: located assets grouped into places (nearest gazetteer
    # locality) and memories (one visit to a place). Read-only.
    subparsers.add_parser("discover-collections", parents=[common])

    sheet = subparsers.add_parser("year-thumbnails", parents=[common])
    sheet.add_argument("--ids", required=True)
    sheet.add_argument("--size", type=int, required=True)
    sheet.add_argument("--cached-only", action="store_true")

    # Statistics page: cameras, lenses, exposure, culling, places, rhythm and
    # storage of the gallery's set, narrowed by the gallery's facet filters
    # (db/stats.py). Read-only.
    stats_p = subparsers.add_parser("catalog-stats", parents=[common])
    stats_p.add_argument("--filters", default=None, help="JSON object of facet filters, as the gallery sends them")

    # Effective location of one image asset (RAW-first, no precision floor) —
    # powers the Inspector's "click a location → jump the map there".
    asset_location_p = subparsers.add_parser("get-asset-location", parents=[common])
    asset_location_p.add_argument("--asset-id", required=True)

    set_location_p = subparsers.add_parser("set-asset-location", parents=[common])
    set_location_p.add_argument("--asset-id", required=True)
    set_location_p.add_argument("--lat", type=float)
    set_location_p.add_argument("--lng", type=float)
    set_location_p.add_argument("--clear", action="store_true",
                                help="Remove the stored location; EXIF GPS (if the file has any) is re-derived")

    # Several photos at one place, by name or by coordinates, in one write.
    set_locations_p = subparsers.add_parser("set-asset-locations", parents=[common])
    set_locations_p.add_argument("--asset-id", action="append", default=[])
    set_locations_p.add_argument("--place-id", default=None, help="A place search-places found")
    set_locations_p.add_argument("--lat", type=float)
    set_locations_p.add_argument("--lng", type=float)
    set_locations_p.add_argument("--keep-gps", action="store_true", help="Leave the photos with a camera's GPS where they are")
    set_locations_p.add_argument("--clear", action="store_true", help="Take manual and AI locations away; a file's own GPS comes back")
    set_locations_p.add_argument("--undo", default=None, help="JSON `undo` of an earlier answer: put those photos back")
    selection_locations_p = subparsers.add_parser("selection-locations", parents=[common])
    selection_locations_p.add_argument("--asset-id", action="append", required=True)
    file_location_p = subparsers.add_parser("file-location", parents=[common], help="Where the user put the photo of this file, for the GPS of a copy")
    file_location_p.add_argument("--path", type=Path, required=True)
    search_places_p = subparsers.add_parser("search-places", parents=[common], help="Cities and sights by name, or typed coordinates")
    search_places_p.add_argument("--query", required=True)
    search_places_p.add_argument("--limit", type=int, default=10)

    facet_values_p = subparsers.add_parser("facet-values", parents=[common])
    facet_values_p.add_argument("--collection-id", default=None, help="Describe this folder instead of the library")
    facet_values_p.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    # The view the counts are taken inside: a number beside an option is how
    # many photos picking it would show, given everything else that is active.
    facet_values_p.add_argument("--status", default="all")
    _add_search_arguments(facet_values_p)
    facet_values_p.add_argument("--filters", default=None, help="JSON object of the active facet filters")
    facet_values_p.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed (the base set the filters refine)")

    subparsers.add_parser("camera-makes", parents=[common])

    search_facet_p = subparsers.add_parser("search-facet", parents=[common])
    search_facet_p.add_argument("--field", choices=["tag", "camera", "lens", "city"], required=True)
    search_facet_p.add_argument("--q", default="")
    search_facet_p.add_argument("--group", default=None, help="Tags only: one group id, or 'ungrouped'")
    search_facet_p.add_argument("--limit", type=int, default=50)
    search_facet_p.add_argument("--collection-id", default=None)
    search_facet_p.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    search_facet_p.add_argument("--status", default="all")
    _add_search_arguments(search_facet_p)
    search_facet_p.add_argument("--filters", default=None)
    search_facet_p.add_argument("--base", default=None, help="JSON rules of the smart collection being viewed (the base set the filters refine)")

    detail = subparsers.add_parser("asset-detail", parents=[common])
    detail_group = detail.add_mutually_exclusive_group(required=True)
    detail_group.add_argument("--asset-id")
    detail_group.add_argument("--image-path", type=Path)
    # The app's Inspector: an original off the system disk is answered from
    # the catalog, and the app asks check-sources about it (db/detail.py).
    detail.add_argument("--catalog-source", action="store_true")

    subparsers.add_parser("list-pending", parents=[common])

    confirm = subparsers.add_parser("confirm-match", parents=[common])
    confirm.add_argument("--image-path", type=Path, required=True)
    confirm.add_argument("--raw-asset-id", required=True)

    reject = subparsers.add_parser("reject-match", parents=[common])
    reject.add_argument("--image-path", type=Path, required=True)
    reject.add_argument("--raw-asset-id", required=True)

    # The RAW sources and what they are linked to (raw_sources.py)
    subparsers.add_parser("raw-sources", parents=[common])
    subparsers.add_parser("remove-raw-source", parents=[common]).add_argument("--path", required=True)
    # {"asset_ids": [...]} or {"collection_id": ..., "dry_run": true}
    subparsers.add_parser("unlink-raws", parents=[common]).add_argument("--request", required=True)
    subparsers.add_parser("undo-unlink-raws", parents=[common]).add_argument("--batch", required=True)
    subparsers.add_parser("rematch-raws", parents=[common]).add_argument("--request", required=True)

    # Collections
    subparsers.add_parser("list-collections", parents=[common])

    reorder_col = subparsers.add_parser("reorder-collections", parents=[common])
    reorder_col.add_argument("--collection-id", action="append", required=True)
    reorder_col.add_argument("--parent-id", default=None, help="The level being reordered: the folders directly under this one (default: the top level)")

    create_col = subparsers.add_parser("create-collection", parents=[common])
    create_col.add_argument("--name", required=True)
    create_col.add_argument("--kind", choices=["manual", "smart"], default="manual")
    create_col.add_argument("--rules-json", default="[]")
    create_col.add_argument("--parent-id", default=None, help="Make the folder inside this folder (folders only)")

    move_col = subparsers.add_parser("move-collection", parents=[common])
    move_col.add_argument("--collection-id", required=True)
    move_col.add_argument("--parent-id", default=None, help="The folder to move it into; omit for the top level")

    update_col = subparsers.add_parser("update-collection", parents=[common])
    update_col.add_argument("--collection-id", required=True)
    update_col.add_argument("--name")
    update_col.add_argument("--rules-json")
    update_col.add_argument("--sort-order", type=int)

    delete_col = subparsers.add_parser("delete-collection", parents=[common])
    delete_col.add_argument("--collection-id", required=True)

    col_add = subparsers.add_parser("collection-add-items", parents=[common])
    col_add.add_argument("--collection-id", required=True)
    col_add.add_argument("--asset-id", action="append", required=True)

    # A Finder folder dropped on the sidebar: the photos at these paths (a
    # file, or everything under a folder) go into the folder.
    col_add_paths = subparsers.add_parser("collection-add-paths", parents=[common])
    col_add_paths.add_argument("--collection-id", required=True)
    col_add_paths.add_argument("--paths", required=True, help="JSON array of files and folders on disk")
    col_add_paths.add_argument("--mirror", action="store_true", help="file subfolders on disk into folders of the same name inside this one")

    # Before deleting folders: the photos only they (and the folders under
    # them) hold, which the delete may take out of the library or off the disk.
    col_contents = subparsers.add_parser("collection-contents", parents=[common])
    col_contents.add_argument("--collection-ids", required=True, help="JSON array of folder ids")

    col_remove = subparsers.add_parser("collection-remove-items", parents=[common])
    col_remove.add_argument("--collection-id", required=True)
    col_remove.add_argument("--asset-id", action="append", required=True)
    col_remove.add_argument("--include-descendants", action="store_true", help="also out of every folder under it")

    col_move = subparsers.add_parser("collection-move-items", parents=[common])
    col_move.add_argument("--from-id", required=True)
    col_move.add_argument("--to-id", required=True)
    col_move.add_argument("--asset-id", action="append", required=True)
    col_move.add_argument("--include-descendants", action="store_true", help="out of every folder under --from-id too")

    col_unmove = subparsers.add_parser("collection-undo-move", parents=[common])
    col_unmove.add_argument("--to-id", required=True)
    col_unmove.add_argument("--undo", required=True, help="JSON {removed, added} from collection-move-items")

    set_rating = subparsers.add_parser("set-asset-rating", parents=[common])
    set_rating.add_argument("--asset-id", action="append", required=True)
    set_rating.add_argument("--rating", type=int, choices=[0, 1, 2, 3, 4, 5], required=True)

    set_description = subparsers.add_parser("set-asset-description", parents=[common])
    set_description.add_argument("--asset-id", action="append", required=True)
    set_description.add_argument("--text", default="", help="empty leaves it empty, AI caption or not")
    set_description.add_argument("--reset", action="store_true", help="hand it back to the AI's caption")

    set_flag = subparsers.add_parser("set-asset-flag", parents=[common])
    set_flag.add_argument("--asset-id", action="append", required=True)
    set_flag.add_argument("--flag", choices=["pick", "reject", "none"], required=True)

    check_sources = subparsers.add_parser("check-sources", parents=[common], help="Whether the originals of these photos are there now (the cards on screen)")
    check_sources.add_argument("--asset-ids", required=True, help="JSON array of asset ids")
    browse_col = subparsers.add_parser("browse-collection", parents=[common])
    browse_col.add_argument("--collection-id", required=True)
    browse_col.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    browse_col.add_argument("--limit", type=int, default=120)
    browse_col.add_argument("--offset", type=int, default=0)
    _add_search_arguments(browse_col)
    browse_col.add_argument("--filters", default=None, help="JSON object of facet filters")
    browse_col.add_argument("--sort", default=None, help="Toolbar sort, or added-desc / added-asc (default: added-desc)")
    _add_live_refresh_arguments(browse_col)

    quick_reg = subparsers.add_parser("quick-register", parents=[common])
    quick_reg.add_argument("--image-path", type=Path, required=True)
    quick_reg.add_argument("--origin-path", type=Path, default=None)
    quick_reg.add_argument("--collage-source-ids", nargs="*", default=None)
    quick_reg_recipe = quick_reg.add_mutually_exclusive_group()
    quick_reg_recipe.add_argument("--edit-recipe-file", type=Path, help="The recipe the file was saved from, as JSON in UTF-8 (shared/editRecipe.mjs)")
    quick_reg_recipe.add_argument("--drop-edit-recipe", action="store_true", help="It is another picture now, without a recipe")

    # What a saved edit was made from (db/edit_recipes.py).
    get_recipe = subparsers.add_parser("get-edit-recipe", parents=[common])
    get_recipe.add_argument("--asset-id", required=True)
    edit_outputs = subparsers.add_parser("list-edit-outputs", parents=[common])
    edit_outputs.add_argument("--asset-id", action="append", required=True, help="An original, or a picture made of one that an edit is on; may be repeated")
    subparsers.add_parser("gc-edit-assets", parents=[common])

    subparsers.add_parser("serve", parents=[common], help="Resident mode: line-delimited JSON requests on stdin")

    export_assets_p = subparsers.add_parser("export-assets", parents=[common])
    export_assets_p.add_argument("--asset-id", action="append", required=True)
    export_assets_p.add_argument("--dest", type=Path, required=True)
    export_assets_p.add_argument("--max-edge", type=int, help="Resize so the longest edge fits this many pixels")
    export_assets_p.add_argument("--format", choices=sorted(formats.EXPORT_FORMATS), help="Transcode to this format")
    export_assets_p.add_argument("--quality", type=int, default=90)

    repaint_history = subparsers.add_parser("list-repaint-history", parents=[common])
    repaint_history.add_argument("--asset-path", type=Path, required=True)

    delete_image = subparsers.add_parser("delete-image-assets", parents=[common])
    delete_image.add_argument("--asset-id", action="append", required=True)
    delete_image.add_argument("--only-rejected", action="store_true", help="Not one that isn't rejected any more")
    delete_image.add_argument("--files", default=None, help="JSON object: the files of each photo, which must still be all it has")
    remove_missing_p = subparsers.add_parser("remove-missing-assets", parents=[common], help="Of these photos, the ones whose files are all gone")
    remove_missing_p.add_argument("--asset-id", action="append", required=True)

    # Same-shot RAW+JPG pairs (db/raw_pairs.py).
    subparsers.add_parser("raw-pairs-status", parents=[common])
    raw_pairs_mode_p = subparsers.add_parser("set-raw-pairs-mode", parents=[common])
    raw_pairs_mode_p.add_argument("--mode", choices=["merge", "separate"], required=True)
    subparsers.add_parser("notice-raw-pairs", parents=[common])
    photo_files_p = subparsers.add_parser("photo-files", parents=[common], help="The files of these photos, a merged RAW among them")
    photo_files_p.add_argument("--asset-id", action="append", required=True)

    verify_assets_p = subparsers.add_parser("verify-assets", parents=[common])
    verify_assets_p.add_argument("--scope", choices=["all", "image", "raw"], default="all")
    verify_assets_p.add_argument("--under", default=None, help="Only the files in this folder on disk and below")
    verify_assets_p.add_argument("--path", action="append", default=None, help="Only the assets whose original is this file")
    verify_assets_p.add_argument("--asset-id", action="append", default=None, help="Only this asset")
    verify_assets_p.add_argument("--patient", action="store_true", help="Wait for a slow volume instead of giving up on it")

    subparsers.add_parser("list-folders", parents=[common])
    locate_folder_p = subparsers.add_parser("locate-folder", parents=[common])
    locate_folder_p.add_argument("--old", required=True, help="The folder as the catalog knows it")
    locate_folder_p.add_argument("--new", type=Path, required=True, help="Where it is now")

    relink_asset_p = subparsers.add_parser("relink-asset", parents=[common])
    relink_asset_p.add_argument("--asset-id", required=True)
    relink_asset_p.add_argument("--new-path", type=Path, required=True)
    relink_asset_p.add_argument("--force", action="store_true",
                                help="Relink even if the new file's fingerprint differs from the original")

    # Copy Files To… / Move Files To… on a collection or a selection
    # (db/transfer.py): the files to copy or move, and the records following a move.
    col_files_p = subparsers.add_parser("collection-files", parents=[common])
    col_files_p.add_argument("--collection-id", required=True)
    col_files_p.add_argument("--tree", action="store_true")
    asset_files_p = subparsers.add_parser("asset-files", parents=[common])
    asset_files_p.add_argument("--asset-id", action="append", required=True)
    relink_moved_p = subparsers.add_parser("relink-moved", parents=[common])
    relink_moved_p.add_argument("--moves-json", required=True, help="JSON array of {asset_id, new_path}")

    relink_folder_p = subparsers.add_parser("relink-from-folder", parents=[common])
    relink_folder_p.add_argument("--folder", type=Path, required=True)
    relink_folder_p.add_argument("--asset-id", action="append",
                                 help="Assets to look for; none: every asset the catalog holds as missing")

    subparsers.add_parser("catalog-source", parents=[common]).add_argument("--request", required=True)
    subparsers.add_parser("catalog-roots", parents=[common]).add_argument(
        "--references", action="store_true", help="the originals that are in none of them too")
    register_roots_parser = subparsers.add_parser("register-roots", parents=[common])
    register_roots_parser.add_argument("--root-type", choices=["raw", "image"], required=True)
    register_roots_parser.add_argument("--path", type=Path, action="append", required=True)
    forget_roots_parser = subparsers.add_parser("forget-roots", parents=[common])
    forget_roots_parser.add_argument("--path", action="append", required=True)

    create_job_parser = subparsers.add_parser("create-job", parents=[common])
    create_job_parser.add_argument("--job-type", choices=["import", "enrichment", "preview", "colors", "orientation", "ai_repaint", "text_image", "annotation", "people_model_download", "people_index", "visual", "semantic", "local_ocr", "watched_scan", "verify"], required=True)
    create_job_parser.add_argument("--payload-json", default="{}")
    create_job_parser.add_argument("--priority", type=int, default=50)

    get_job_parser = subparsers.add_parser("get-job", parents=[common])
    get_job_parser.add_argument("--job-id", required=True)

    latest_job_parser = subparsers.add_parser("latest-job", parents=[common])
    latest_job_parser.add_argument("--job-type", choices=["import", "enrichment", "preview", "colors", "orientation", "ai_repaint", "text_image", "annotation", "people_model_download", "people_index", "visual", "semantic", "local_ocr", "watched_scan", "verify"])

    cancel_job_parser = subparsers.add_parser("cancel-job", parents=[common])
    cancel_job_parser.add_argument("--job-id", required=True)

    # Desktop main uses this when a job's runner process dies before it ever
    # reports status (spawn failure, argparse rejection) — the row would
    # otherwise sit 'queued' until the heartbeat reaper.
    fail_job_parser = subparsers.add_parser("fail-job", parents=[common])
    fail_job_parser.add_argument("--job-id", required=True)
    fail_job_parser.add_argument("--error", default="job process exited before reporting status")

    pause_job_parser = subparsers.add_parser("pause-job", parents=[common])
    pause_job_parser.add_argument("--job-id", required=True)
    pause_job_parser.add_argument("--for-import", action="store_true",
                                  help="The app's pause while an import runs, lifted when imports are done")

    # The app's main process follows up ended imports (people, annotation):
    # which still have that to do, and what it did (db/import_followups.py).
    subparsers.add_parser("pending-import-followups", parents=[common])
    mark_followups_parser = subparsers.add_parser("mark-import-followups", parents=[common])
    mark_followups_parser.add_argument("--job-id", required=True)
    mark_followups_parser.add_argument("--followups-json", required=True)

    resume_job_parser = subparsers.add_parser("resume-job", parents=[common])
    resume_job_parser.add_argument("--job-id", required=True)

    subparsers.add_parser("list-active-jobs", parents=[common])

    list_people_groups_parser = subparsers.add_parser("list-people-groups", parents=[common])
    list_people_groups_parser.add_argument("--state", choices=["candidate", "confirmed", "ignored"])

    similar_people_groups_parser = subparsers.add_parser("similar-people-groups", parents=[common])
    similar_people_groups_parser.add_argument("--group-id", required=True)
    similar_people_groups_parser.add_argument("--limit", type=int, default=10)

    people_group_detail_parser = subparsers.add_parser("people-group-detail", parents=[common])
    people_group_detail_parser.add_argument("--group-id", required=True)
    people_group_detail_parser.add_argument("--face-limit", type=int, default=40)
    people_group_detail_parser.add_argument("--face-offset", type=int, default=0)

    rename_people_group_parser = subparsers.add_parser("rename-people-group", parents=[common])
    rename_people_group_parser.add_argument("--group-id", required=True)
    rename_people_group_parser.add_argument("--name", required=True)

    set_people_group_cover_parser = subparsers.add_parser("set-people-group-cover", parents=[common])
    set_people_group_cover_parser.add_argument("--group-id", required=True)
    set_people_group_cover_parser.add_argument("--face-id", required=True)

    set_people_group_state_parser = subparsers.add_parser("set-people-group-state", parents=[common])
    set_people_group_state_parser.add_argument("--group-id", required=True)
    set_people_group_state_parser.add_argument("--state", required=True, choices=["candidate", "confirmed", "ignored"])

    set_people_groups_state_parser = subparsers.add_parser("set-people-groups-state", parents=[common])
    set_people_groups_state_parser.add_argument("--group-id", action="append", required=True)
    set_people_groups_state_parser.add_argument("--state", required=True, choices=["candidate", "confirmed", "ignored"])

    remove_face_parser = subparsers.add_parser("remove-face-from-person", parents=[common])
    remove_face_parser.add_argument("--face-id", action="append", required=True)

    assign_face_parser = subparsers.add_parser("assign-face-to-person", parents=[common])
    assign_face_parser.add_argument("--face-id", action="append", required=True)
    assign_face_parser.add_argument("--group-id", required=True)

    merge_people_groups_parser = subparsers.add_parser("merge-people-groups", parents=[common])
    merge_people_groups_parser.add_argument("--source-group-id", required=True)
    merge_people_groups_parser.add_argument("--target-group-id", required=True)

    run_import_job_parser = subparsers.add_parser("run-import-job", parents=[common])
    run_import_job_parser.add_argument("--job-id", required=True)
    run_import_job_parser.add_argument(
        "--mode",
        choices=["source_only", "processed_only", "source_with_media", "processed_with_sources", "combined"],
        default="combined",
    )
    run_import_job_parser.add_argument("--raw-dir", type=Path, action="append", default=[])
    run_import_job_parser.add_argument("--image-dir", type=Path, action="append", default=[])
    run_import_job_parser.add_argument("--generate-hd", action="store_true", help="also generate 2000px HD previews")
    run_import_job_parser.add_argument("--skip-colors", action="store_true", help="do not extract dominant colours from the previews")
    run_import_job_parser.add_argument(
        "--respect-tombstones",
        action="store_true",
        help="skip files the user removed from the catalog but left on disk (auto imports: watched dirs / catch-up)",
    )
    run_import_job_parser.add_argument(
        "--rescan",
        choices=["images", "all"],
        help="the folders (the image ones, or all) are the library's own, not picked for this import: "
             "pass over those deleted since, and leave out files the user removed from the catalog",
    )

    run_enrichment_job_parser = subparsers.add_parser("run-enrichment-job", parents=[common])
    run_enrichment_job_parser.add_argument("--job-id", required=True)
    run_enrichment_job_parser.add_argument("--raw-dir", type=Path, action="append", default=[])

    run_preview_job_parser = subparsers.add_parser("run-preview-job", parents=[common])
    run_preview_job_parser.add_argument("--job-id", required=True)
    run_preview_job_parser.add_argument("--kind", choices=["preview", "preview-hd"], default="preview")
    run_preview_job_parser.add_argument("--asset-type", choices=["raw", "image"])
    run_preview_job_parser.add_argument("--limit", type=int)
    run_preview_job_parser.add_argument("--force", action="store_true")
    run_preview_job_parser.add_argument("--skip-colors", action="store_true", help="do not extract dominant colours")

    run_orientation_job_parser = subparsers.add_parser("run-orientation-job", parents=[common])
    run_orientation_job_parser.add_argument("--job-id", required=True)

    run_watched_scan_job_parser = subparsers.add_parser("run-watched-scan-job", parents=[common])
    run_watched_scan_job_parser.add_argument("--job-id", required=True)
    run_verify_job_parser = subparsers.add_parser("run-verify-job", parents=[common])
    run_verify_job_parser.add_argument("--job-id", required=True)
    subparsers.add_parser("orientation-status", parents=[common])

    run_colors_job_parser = subparsers.add_parser("run-colors-job", parents=[common])
    run_colors_job_parser.add_argument("--job-id", required=True)
    run_colors_job_parser.add_argument("--limit", type=int)
    run_colors_job_parser.add_argument("--force", action="store_true", help="re-analyse photos that already have colours")
    subparsers.add_parser("color-status", parents=[common])

    run_people_index_parser = subparsers.add_parser("run-people-index-job", parents=[common])
    run_people_index_parser.add_argument("--job-id", required=True)
    run_people_index_parser.add_argument("--model-id", required=True)
    run_people_index_parser.add_argument("--model-version", required=True)
    run_people_index_parser.add_argument("--model-path", type=Path, required=True)
    # Where the workers keep the model compiled between scans (--pet-… for the
    # pet model); without one each worker compiles it for itself.
    run_people_index_parser.add_argument("--compiled-model-path", type=Path)
    run_people_index_parser.add_argument("--manifest-hash", required=True)
    run_people_index_parser.add_argument("--worker-path", type=Path)
    run_people_index_parser.add_argument("--asset-id", action="append")
    run_people_index_parser.add_argument("--limit", type=int)
    # With a pet model the same pass finds cats and dogs (all four or none).
    run_people_index_parser.add_argument("--pet-model-id")
    run_people_index_parser.add_argument("--pet-model-version")
    run_people_index_parser.add_argument("--pet-model-path", type=Path)
    run_people_index_parser.add_argument("--pet-compiled-model-path", type=Path)
    run_people_index_parser.add_argument("--pet-manifest-hash")
    run_people_index_parser.add_argument("--pet-threshold", type=float)

    semantic = subparsers.add_parser("run-semantic-job", parents=[common])
    semantic.add_argument("--job-id", required=True)
    semantic_status_parser = subparsers.add_parser("semantic-status", parents=[common])
    semantic_status_parser.add_argument("--counts", action="store_true")
    semantic_status_parser.add_argument("--changes", action="store_true")
    semantic_status_parser.add_argument("--probe", action="store_true", help="Import the packaged CPU runtime")
    subparsers.add_parser("clear-semantic-index", parents=[common])
    # The search box (find.py). --warm: it was opened, a question will follow.
    find = subparsers.add_parser("find", parents=[common])
    find.add_argument("--text", default="")
    find.add_argument("--place", default=None, help="JSON of the view to search in: status, collectionId, includeDescendants, base, similarTo, filters")
    find.add_argument("--ignore", default=None, help="JSON array of the conditions taken off: kinds, or person:NAME")
    find.add_argument("--as-list", action="store_true", help="The text is a list of files' names or numbers, whatever it looks like")
    find.add_argument("--as-written", action="store_true", help="Read nothing out of the text but a list")
    find.add_argument("--warm", action="store_true")

    ocr = subparsers.add_parser("run-local-ocr-job", parents=[common])
    ocr.add_argument("--job-id", required=True)
    clear_text = subparsers.add_parser("clear-local-text", parents=[common])
    clear_text.add_argument("--asset-id", required=True)

    run_visual_job_parser = subparsers.add_parser("run-visual-job", parents=[common])
    run_visual_job_parser.add_argument("--job-id", required=True)
    run_visual_job_parser.add_argument("--helper-path", type=Path, help="the image-features helper; else IMAGE_FEATURES_PATH, else hashes only")
    run_visual_job_parser.add_argument("--limit", type=int)
    run_visual_job_parser.add_argument("--force", action="store_true", help="re-analyse photos that already have a hash")

    # How far each analysis of the photos has got (Settings ▸ Photo Analysis).
    analysis_status_parser = subparsers.add_parser("analysis-status", parents=[common])
    analysis_status_parser.add_argument("--helper-path", type=Path)
    for option in ("--model-id", "--model-version", "--pet-model-id", "--pet-model-version"):
        analysis_status_parser.add_argument(option)

    visual_status_parser = subparsers.add_parser("visual-status", parents=[common])
    visual_status_parser.add_argument("--helper-path", type=Path)

    subparsers.add_parser("search-reference", parents=[common], help="Compare an image on stdin with the visual index")
    find_similar_parser = subparsers.add_parser("find-similar", parents=[common])
    find_similar_parser.add_argument("--asset-id", required=True)
    find_similar_parser.add_argument("--limit", type=int, default=24)
    find_similar_parser.add_argument("--close-only", action="store_true", help="only near-duplicates and photos that look close (the Inspector's strip)")

    list_lookalikes_parser = subparsers.add_parser("list-lookalikes", parents=[common])
    list_lookalikes_parser.add_argument("--limit", type=int, default=100)
    list_lookalikes_parser.add_argument("--offset", type=int, default=0)

    subparsers.add_parser("repair-resource-sets", parents=[common])
    subparsers.add_parser("split-shared-assets", parents=[common])

    run_ai_repaint_job_parser = subparsers.add_parser("run-ai-repaint-job", parents=[common])
    run_ai_repaint_job_parser.add_argument("--job-id", required=True)
    run_ai_repaint_job_parser.add_argument("--provider", choices=["nanobanana", "openai", "openai_compatible", "jimeng", "ark", "mock"], default="nanobanana")
    run_ai_repaint_job_parser.add_argument("--base-url")
    run_ai_repaint_job_parser.add_argument("--model")
    run_ai_repaint_job_parser.add_argument("--input", type=Path, required=True)
    run_ai_repaint_job_parser.add_argument("--output", type=Path, required=True)
    run_ai_repaint_job_parser.add_argument("--prompt", required=True)
    run_ai_repaint_job_parser.add_argument("--origin-path", type=Path)
    run_ai_repaint_job_parser.add_argument("--aspect-ratio")
    run_ai_repaint_job_parser.add_argument("--image-size", choices=["1K", "2K", "4K"])
    run_ai_repaint_job_parser.add_argument("--temperature", type=float)
    run_ai_repaint_job_parser.add_argument("--api-key")
    run_ai_repaint_job_parser.add_argument("--collection-id")
    # Style reference images, one flag each; the photo's colours and mood
    # should follow them. Optional, any number.
    run_ai_repaint_job_parser.add_argument("--reference", type=Path, action="append", dest="reference_paths")

    run_text_image_job_parser = subparsers.add_parser("run-text-image-job", parents=[common])
    run_text_image_job_parser.add_argument("--job-id", required=True)
    run_text_image_job_parser.add_argument("--provider", choices=["nanobanana", "openai", "openai_compatible", "jimeng", "ark", "mock"], default="nanobanana")
    run_text_image_job_parser.add_argument("--base-url")
    run_text_image_job_parser.add_argument("--model")
    run_text_image_job_parser.add_argument("--output", type=Path, required=True)
    run_text_image_job_parser.add_argument("--prompt", required=True)
    run_text_image_job_parser.add_argument("--aspect-ratio", choices=["1:1", "16:9", "9:16", "3:1", "1:3"])
    run_text_image_job_parser.add_argument("--image-size", choices=["1K", "2K", "4K"])
    run_text_image_job_parser.add_argument("--quality", choices=["low", "medium", "high"])
    run_text_image_job_parser.add_argument("--ref-image", type=Path)
    run_text_image_job_parser.add_argument("--api-key")

    summary_parser = subparsers.add_parser("summary", parents=[common])
    summary_parser.add_argument("--json", action="store_true")

    scan_new_media_parser = subparsers.add_parser("scan-new-media", parents=[common])
    scan_new_media_parser.add_argument("--image-dir", type=Path, action="append", required=True)

    changed_media_parser = subparsers.add_parser("changed-media", parents=[common])
    changed_media_parser.add_argument("--path", dest="paths", action="append", required=True)

    list_models_parser = subparsers.add_parser("list-ai-models", parents=[common])
    list_models_parser.add_argument("--provider", choices=["nanobanana", "openai", "openai_compatible", "jimeng", "ark"], default="nanobanana")
    list_models_parser.add_argument("--api-key")
    list_models_parser.add_argument("--base-url")

    annotate_p = subparsers.add_parser("annotate-asset", parents=[common])
    annotate_p.add_argument("--asset-id", required=True)
    annotate_p.add_argument("--image", type=Path, required=True)
    annotate_p.add_argument("--provider", choices=["anthropic", "openai", "openai_compatible", "chatgpt"], required=True)
    annotate_p.add_argument("--model", required=True)
    annotate_p.add_argument("--api-key")
    annotate_p.add_argument("--base-url")
    annotate_p.add_argument("--languages", default="en,zh", help="Comma-separated tag languages, e.g. 'en' or 'en,zh'")
    annotate_p.add_argument("--max-tags", type=int, default=10)
    annotate_p.add_argument("--max-caption-chars", type=int, default=200)
    annotate_p.add_argument("--custom-instructions")
    annotate_p.add_argument("--hint", help="User location correction, injected into the prompt with priority over visual inference.")

    run_annotation_job_parser = subparsers.add_parser("run-annotation-job", parents=[common])
    run_annotation_job_parser.add_argument("--job-id", required=True)
    run_annotation_job_parser.add_argument("--provider", choices=["anthropic", "openai", "openai_compatible", "chatgpt"], required=True)
    run_annotation_job_parser.add_argument("--model", required=True)
    run_annotation_job_parser.add_argument("--api-key")
    run_annotation_job_parser.add_argument("--base-url")
    run_annotation_job_parser.add_argument("--api-key-file", type=Path,
                                           help="Read the key from this file before each request (the app refreshes it)")
    run_annotation_job_parser.add_argument("--asset-type", choices=["raw", "image"], default="image")
    # only-missing defaults ON ("annotate all" skips already-annotated); pass
    # --reannotate to overwrite existing annotations.
    run_annotation_job_parser.add_argument("--reannotate", action="store_true")
    run_annotation_job_parser.add_argument("--asset-ids", help="Comma-separated asset_ids to scope the batch (multi-select).")
    run_annotation_job_parser.add_argument("--collection-id", action="append", help="Scope the batch to a collection/folder (repeatable).")
    run_annotation_job_parser.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    run_annotation_job_parser.add_argument("--import-job-id", dest="import_job_ids", action="append",
                                           help="Scope the batch to the photos this import added (repeatable)")
    run_annotation_job_parser.add_argument("--languages", default="en,zh")
    run_annotation_job_parser.add_argument("--max-tags", type=int, default=10)
    run_annotation_job_parser.add_argument("--max-caption-chars", type=int, default=200)
    run_annotation_job_parser.add_argument("--custom-instructions")
    run_annotation_job_parser.add_argument("--video-frame-interval", type=float, default=0.0,
                                           help="Seconds between sampled video frames (0 = first/middle/last).")
    run_annotation_job_parser.add_argument("--limit", type=int)
    run_annotation_job_parser.add_argument("--max-workers", type=int, default=3,
                                           help="Concurrent API requests (clamped to 1-16).")

    annotation_count_p = subparsers.add_parser("annotation-count", parents=[common])
    annotation_count_p.add_argument("--asset-type", choices=["raw", "image"], default="image")
    annotation_count_p.add_argument("--reannotate", action="store_true")
    annotation_count_p.add_argument("--asset-ids")
    annotation_count_p.add_argument("--review", action="store_true")
    annotation_count_p.add_argument("--collection-id", action="append")
    annotation_count_p.add_argument("--include-descendants", action="store_true", help="Read the folders under --collection-id too (each photo once)")
    annotation_count_p.add_argument("--import-job-id", dest="import_job_ids", action="append")

    get_annotation_p = subparsers.add_parser("get-annotation", parents=[common])
    get_annotation_p.add_argument("--asset-id", required=True)

    # User veto of a wrong AI location: nulls location_json + drops the point.
    clear_loc_p = subparsers.add_parser("clear-ai-location", parents=[common])
    clear_loc_p.add_argument("--asset-id", required=True)

    add_tag_p = subparsers.add_parser("add-asset-tag", parents=[common])
    add_tag_p.add_argument("--asset-id", required=True)
    add_tag_p.add_argument("--tag", required=True)
    add_tag_p.add_argument("--group", help="Where a NEW tag goes; an existing tag keeps its group")

    # Several photos, several tags, one write: the gallery's "Add Tags…".
    add_tags_p = subparsers.add_parser("add-asset-tags", parents=[common])
    add_tags_p.add_argument("--asset-id", action="append", required=True)
    add_tags_p.add_argument("--tag", action="append", required=True)
    add_tags_p.add_argument("--group", help="Where a NEW tag goes; an existing tag keeps its group")

    get_tags_p = subparsers.add_parser("get-asset-tags", parents=[common])
    get_tags_p.add_argument("--asset-id", required=True)

    remove_tag_p = subparsers.add_parser("remove-asset-tag", parents=[common])
    remove_tag_p.add_argument("--asset-id", required=True)
    remove_tag_p.add_argument("--tag", required=True)

    keys_p = subparsers.add_parser("tag-shortcuts", parents=[common])
    keys_p.add_argument("--tag")
    keys_p.add_argument("--binding", help="Omit to clear the given tag's shortcut")

    apply_key_p = subparsers.add_parser("apply-tag-shortcut", parents=[common])
    apply_key_p.add_argument("--asset-id", action="append", required=True)
    apply_key_p.add_argument("--tag", required=True)
    apply_key_p.add_argument("--binding", required=True)
    apply_key_p.add_argument("--undo-at")

    # The library's tags by group with use counts (db/tags.py): the Tags
    # page and MCP list_tags. --limit caps each group's list.
    list_tags_p = subparsers.add_parser("list-tags", parents=[common])
    list_tags_p.add_argument("--limit", type=int)
    list_tags_p.add_argument("--query")
    list_tags_p.add_argument("--group", help="One group id, or 'ungrouped'")
    list_tags_p.add_argument("--flat", action="store_true", help="Names only, most used first (the old shape)")

    subparsers.add_parser("list-tag-groups", parents=[common])

    manage_groups_p = subparsers.add_parser("manage-tag-groups", parents=[common])
    manage_groups_p.add_argument("--action", choices=["create", "rename", "delete", "ai-fill"], required=True)
    manage_groups_p.add_argument("--group")
    manage_groups_p.add_argument("--name")
    manage_groups_p.add_argument("--ai-fill", choices=["0", "1"])

    # Library-level edits of a tag, every photo carrying it following.
    set_group_p = subparsers.add_parser("set-tag-group", parents=[common])
    set_group_p.add_argument("--tag", action="append", required=True)
    set_group_p.add_argument("--group", help="Omit to make the tags ungrouped")

    rename_tag_p = subparsers.add_parser("rename-tag", parents=[common])
    rename_tag_p.add_argument("--tag", required=True)
    rename_tag_p.add_argument("--to", required=True)

    merge_tags_p = subparsers.add_parser("merge-tags", parents=[common])
    merge_tags_p.add_argument("--tag", action="append", required=True, help="A tag to merge away (repeatable)")
    merge_tags_p.add_argument("--into", required=True)

    delete_tag_p = subparsers.add_parser("delete-tag", parents=[common])
    delete_tag_p.add_argument("--tag", required=True)

    pin_tag_p = subparsers.add_parser("pin-tag", parents=[common])
    pin_tag_p.add_argument("--tag", required=True)
    pin_tag_p.add_argument("--pinned", choices=["0", "1"], required=True)

    subparsers.add_parser("regroup-tags", parents=[common], help="Give ungrouped vocabulary tags their group")

    # The batch "Remove Tags…": its candidates, then the write.
    selection_tags_p = subparsers.add_parser("list-selection-tags", parents=[common])
    selection_tags_p.add_argument("--asset-id", action="append", required=True)

    remove_tags_p = subparsers.add_parser("remove-asset-tags", parents=[common])
    remove_tags_p.add_argument("--asset-id", action="append", required=True)
    remove_tags_p.add_argument("--tag", action="append", required=True)

    test_conn_p = subparsers.add_parser("annotation-test-connection", parents=[common])
    test_conn_p.add_argument("--provider", choices=["anthropic", "openai", "openai_compatible"], required=True)
    test_conn_p.add_argument("--api-key")
    test_conn_p.add_argument("--base-url")

    list_anno_models_p = subparsers.add_parser("annotation-list-models", parents=[common])
    list_anno_models_p.add_argument("--provider", choices=["anthropic", "openai", "openai_compatible"], required=True)
    list_anno_models_p.add_argument("--api-key")
    list_anno_models_p.add_argument("--base-url")

    # The source's structured EXIF for an edited export (Electron rebuilds it
    # with sharp's withExif — sharp cannot copy EXIF between pixel buffers).
    read_meta_p = subparsers.add_parser("read-image-metadata", parents=[common])
    read_meta_p.add_argument("--path", type=Path, required=True)
    read_meta_p.add_argument("--sharing", action="store_true", help="Read allowed fields for a filtered export")

    # A full-size JPEG of an original the renderer can't decode (HEIF, PSD, TIFF,
    # where there is no sips): Electron's media:// serves it in the original's place.
    transcode_p = subparsers.add_parser("transcode-image", parents=[common])
    transcode_p.add_argument("--source", type=Path, required=True)
    transcode_p.add_argument("--output", type=Path, required=True)
    transcode_p.add_argument("--quality", type=int, default=None, help="JPEG quality; near-lossless by default")
    transcode_p.add_argument("--export-png", action="store_true", help="Decode a still at full size for photo export")

    # Soft proofing (proofing.py): the printer profiles on this computer, a
    # copy of one the user picked, and one as a table the lightbox draws with.
    proof_profiles_p = subparsers.add_parser("proof-profiles", parents=[common])
    proof_profiles_p.add_argument("--imported", type=Path, required=True, help="The folder profiles are imported into")
    proof_profiles_p.add_argument("--folder", type=Path, action="append", default=None, help="A folder of the system's")
    proof_import_p = subparsers.add_parser("proof-import", parents=[common])
    proof_import_p.add_argument("--source", type=Path, required=True)
    proof_import_p.add_argument("--imported", type=Path, required=True)
    proof_table_p = subparsers.add_parser("proof-table", parents=[common])
    proof_table_p.add_argument("--path", type=Path, required=True)
    proof_table_p.add_argument("--id", required=True, help="As proof-profiles gave it")
    proof_table_p.add_argument("--intent", choices=["relative", "perceptual"], default="relative")
    proof_table_p.add_argument("--paper", action="store_true", help="With the paper's white and the ink's black")

    return parser


def _utf8_stdio() -> None:
    """Make the process's pipes UTF-8 whatever the system code page.

    Windows pipes default to the ANSI code page (cp1252, GBK), so a Chinese
    path in a request garbles and a Chinese place name in a response raises
    UnicodeEncodeError, which kills the resident serve loop. Electron also
    sets PYTHONUTF8, but a frozen build may not honour it. Only at process
    entry: nothing has been read yet, and serve's per-request main() calls
    run with stdout redirected to a buffer.
    """
    for stream, errors in ((sys.stdin, None), (sys.stdout, None), (sys.stderr, "backslashreplace")):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", **({"errors": errors} if errors else {}))


_parser: argparse.ArgumentParser | None = None


def _video_tool(args: argparse.Namespace) -> int:
    """video-tool's commands through FFmpeg, for Electron where there is no
    video-tool (Windows): the playback proxy and the hover filmstrip. Prints
    JSON: the probe, the frames' manifest, or the file written."""
    from . import ffmpeg_video

    if args.action != "probe" and args.output is None:
        print(f"video-tool {args.action} needs an output", file=sys.stderr)
        return 64
    try:
        if args.action == "probe":
            print(json.dumps(ffmpeg_video.probe(args.input)))
        elif args.action == "poster":
            ffmpeg_video.poster(args.input, args.output, max_edge=args.max_edge or ffmpeg_video.POSTER_EDGE)
            print(json.dumps({"path": str(args.output)}))
        elif args.action == "frames":
            print(json.dumps(ffmpeg_video.frames(
                args.input, args.output, interval=args.interval, count=args.count,
                max_frames=args.max_frames, max_edge=args.max_edge or ffmpeg_video.FRAMES_EDGE,
            )))
        else:
            ffmpeg_video.transcode(args.input, args.output)
            print(json.dumps({"path": str(args.output)}))
    except ffmpeg_video.VideoToolError as error:
        print(f"video-tool {args.action}: {error}", file=sys.stderr)
        return 1
    return 0


def _cmd_decode_raw(args) -> int:
    from .raw_decode import decode
    decode(args.source, args.target, args.size, full=args.full)
    return 0


def _cmd_render_raw_full(args) -> int:
    from PIL import Image

    from .preview_service import render_raw_full
    renderer = render_raw_full(args.source, args.target)
    with Image.open(args.target) as image:
        width, height = image.size
    print(json.dumps({"path": str(args.target), "width": width, "height": height, "renderer": renderer}))
    return 0


def _cmd_compute_depth(args) -> int:
    from .depth_model import compute_depth
    try:
        said = compute_depth(args.source, args.target, args.model, args.orientation)
    except Exception as error:
        # One line, as the Mac's tool has it: the editor's panel shows it.
        [why, *_] = str(error).splitlines() or [type(error).__name__]
        print(f"Depth inference failed: {why}", file=sys.stderr)
        return 1
    print(json.dumps(said))
    return 0


def _cmd_annotation_test_connection(args) -> int:
    from . import annotation as _annotation
    result = _annotation.test_connection(provider=args.provider, api_key=args.api_key, base_url=args.base_url)
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_annotation_list_models(args) -> int:
    from . import annotation as _annotation
    try:
        models = _annotation.list_models(provider=args.provider, api_key=args.api_key, base_url=args.base_url)
        print(json.dumps({"ok": True, "models": models}, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001
        print(json.dumps(_annotation.not_asked(e), ensure_ascii=False))
    return 0


def _cmd_transcode_image(args) -> int:
    if args.export_png:
        from .imaging import decode_export_png
        if not decode_export_png(args.source, args.output):
            print(json.dumps({"problem": "multiple"}))
            return 0
    else:
        from .preview_service import transcode_to_jpeg
        transcode_to_jpeg(args.source, args.output, **({"quality": args.quality} if args.quality else {}))
    print(json.dumps({"output": str(args.output)}))
    return 0


def _cmd_read_image_metadata(args) -> int:
    if args.sharing:
        from .metadata import sharing_fields
        print(json.dumps(sharing_fields(args.path), ensure_ascii=False))
        return 0
    meta = extract_image_candidate(args.path)
    print(json.dumps({
        "capture_time": meta.capture_time,
        "camera_make": meta.camera_make,
        "camera_model": meta.camera_model,
        "lens_model": meta.lens_model,
        "lens_make": meta.lens_make,
        "software": meta.software,
        "artist": meta.artist,
        "copyright": meta.copyright,
        "iso": meta.iso,
        "aperture": meta.aperture,
        "shutter_speed": meta.shutter_speed,
        "focal_length": meta.focal_length,
        "flash": meta.flash,
        "white_balance": meta.white_balance,
        "color_space": meta.color_space,
        "gps_latitude": meta.gps_latitude,
        "gps_longitude": meta.gps_longitude,
    }, ensure_ascii=False))
    return 0


def _cmd_proof(args) -> int:
    from . import proofing
    answer: list[dict[str, Any]] | dict[str, Any]
    try:
        if args.command == "proof-profiles":
            folders = [("imported", args.imported), *(("system", folder) for folder in args.folder or [])]
            answer = proofing.list_profiles(folders)
        elif args.command == "proof-import":
            answer = proofing.import_profile(args.source, args.imported)
        else:
            answer = proofing.proof_table(args.path, args.id, args.intent, args.paper)
    except proofing.UnusableProfile as error:
        answer = {"problem": error.reason}
    print(json.dumps(answer, ensure_ascii=False))
    return 0


def _cmd_search_places(args) -> int:
    from .place_search import search_places
    print(json.dumps(search_places(args.query, max(1, min(args.limit, 50))), ensure_ascii=False))
    return 0


_MODEL_LIST_ENV_KEYS = {
    "nanobanana": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "openai": ("OPENAI_API_KEY",),
    "openai_compatible": ("OPENAI_API_KEY",),
    "ark": ("ARK_API_KEY",),
}


def _why_unlisted(error: Exception, provider: str) -> dict[str, Any]:
    """What the app says of it in its own words. Not Python's: of a header or
    an address that can't be sent they have all of it, the key with it."""
    if isinstance(error, SentElsewhereError):
        return {"reason": "elsewhere", "status": None, "address": error.address}
    status = error.code if isinstance(error, HTTPError) else None
    # Google says 400 of a wrong key.
    if status == 401 or (status == 400 and provider == "nanobanana"):
        reason = "key"
    elif status:
        reason = "refused"
    else:
        # Not JSON (a web page, where the address is wrong), or no list of models.
        no_list = (json.JSONDecodeError, UnicodeDecodeError, AttributeError, TypeError)
        reason = "noList" if isinstance(error, no_list) else "offline"
    return {"reason": reason, "status": status}


def _cmd_list_ai_models(args) -> int:
    effective_key = args.api_key
    if not effective_key:
        # Same dev-mode env fallback as the generation paths (keychain tokens
        # are unreadable from the dev binary).
        for env_name in _MODEL_LIST_ENV_KEYS.get(args.provider, ()):
            effective_key = os.environ.get(env_name)
            if effective_key:
                break
    if not effective_key and args.provider != "jimeng":
        print(json.dumps({"error": f"No API key for {args.provider}"}))
        return 1
    answer: Any
    try:
        answer = list_provider_models(args.provider, effective_key or "", base_url=getattr(args, "base_url", None))
    except (OSError, ValueError, HTTPException, AttributeError, TypeError) as error:
        # No exit code: the app runs a command that has one a second time.
        answer = {"error": _why_unlisted(error, args.provider)}
    print(json.dumps(answer, indent=2))
    return 0


# The commands that need no catalog (no DB connection): they run before
# ensure_catalog(), so providers can be configured and files decoded with
# no catalog open. Normal catalog commands go through COMMAND_HANDLERS.
CATALOG_FREE_HANDLERS = {
    "serve": _serve_loop,
    "decode-raw": _cmd_decode_raw,
    "render-raw-full": _cmd_render_raw_full,
    "compute-depth": _cmd_compute_depth,
    "video-tool": _video_tool,
    "annotation-test-connection": _cmd_annotation_test_connection,
    "annotation-list-models": _cmd_annotation_list_models,
    "list-ai-models": _cmd_list_ai_models,
    "transcode-image": _cmd_transcode_image,
    "read-image-metadata": _cmd_read_image_metadata,
    "search-places": _cmd_search_places,
    "proof-profiles": _cmd_proof,
    "proof-import": _cmd_proof,
    "proof-table": _cmd_proof,
}


def _get_parser() -> argparse.ArgumentParser:
    """Built once per process. The resident sidecar runs main() for every
    request, and building this parser was most of a small request's cost
    (~5 ms of ~5.4 on an M-series Mac, ~20× that on a slow PC, with the
    activity centre asking every 1.2 s). parse_args leaves it untouched."""
    global _parser
    if _parser is None:
        _parser = build_parser()
    return _parser


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        let_go_of_inherited_pipes()
        _utf8_stdio()
    parser = _get_parser()
    args = parser.parse_args(argv)

    if getattr(args, "found", None):
        from .db.browse import Found

        args.search = Found.read(sys.stdin.read() if args.found == "-" else args.found)

    # Secrets come via env, not argv (argv is visible to every local process
    # through `ps`). The Electron transport strips --api-key and --base-url into
    # these; an explicitly passed flag still wins for direct CLI use.
    for name in ("api_key", "base_url"):
        value = os.environ.get(f"MEDIA_WORKSPACE_{name.upper()}")
        if value and hasattr(args, name) and not getattr(args, name):
            setattr(args, name, value)

    catalog_free = CATALOG_FREE_HANDLERS.get(args.command)
    if catalog_free is not None:
        return catalog_free(args)

    # A reference must never initialize, upgrade or repair a catalog. Use
    # only the existing visual index, even if the volume just disconnected.
    if args.command == "search-reference":
        from .reference_image import search_catalog_reference

        print(json.dumps(search_catalog_reference(resolve_catalog(args.catalog).db_path, sys.stdin.buffer)))
        return 0

    # Checking an external catalog must not initialize a new empty target.
    if args.command == "catalog-source" and json.loads(args.request).get("action") in ("preview", "list"):
        import sqlite3
        from contextlib import closing

        catalog = resolve_catalog(args.catalog)
        if not catalog.db_path.exists():
            with closing(sqlite3.connect(":memory:")) as scratch:
                scratch.row_factory = sqlite3.Row
                init_db(scratch)
                return _dispatch(parser, args, catalog, scratch)
    catalog = ensure_catalog(args.catalog)
    fresh_db = not catalog.db_path.exists()
    connection = connect(catalog.db_path)
    if JOB_RUNNER_COMMAND.match(args.command or "") or getattr(args, "patient", False):
        # A background job waits its turn for the catalog instead of failing
        # the whole import after 5 s, as the app's own quick commands do so
        # the UI never hangs on one. "Locked" comes before anything is
        # written, so waiting is safe.
        connection.execute(f"PRAGMA busy_timeout={JOB_BUSY_TIMEOUT_MS}")
    init_db(connection)
    if fresh_db:
        set_catalog_path(connection, catalog.root)
    try:
        if args.command == "collection-files" or getattr(args, "complete", False):
            search_index.complete(connection)
        elif args.command in _LOOKS_WORDS_UP or any(getattr(args, given, None) for given in ("search", "found", "base")):
            search_index.catch_up(connection)
        return _dispatch(parser, args, catalog, connection)
    finally:
        # Serve mode re-enters main() per request — without an explicit close
        # each request would leak a WAL/SHM file handle until GC.
        connection.close()


def _cmd_repair_resource_sets(args, connection, catalog, parser):
    print(json.dumps({"ok": True, **repair_resource_sets(connection)}, indent=2))
    return 0


def _cmd_split_shared_assets(args, connection, catalog, parser):
    source_twins.repair(connection)
    count = split_shared_asset_ids(connection)
    raw_removed = remove_raw_from_resource_sets(connection)
    previews_deduped = dedupe_preview_entries(connection)
    print(json.dumps({
        "ok": True, "split_count": count, "raw_removed": raw_removed, "previews_deduped": previews_deduped,
    }, indent=2))
    return 0


def _cmd_run_ai_repaint_job(args, connection, catalog, parser):
    payload = run_ai_repaint_job(
        connection,
        catalog_path=args.catalog,
        job_id=args.job_id,
        provider=args.provider,
        input_path=args.input,
        output_path=args.output,
        prompt=args.prompt,
        api_key=args.api_key,
        origin_path=args.origin_path,
        aspect_ratio=args.aspect_ratio,
        image_size=args.image_size,
        temperature=args.temperature,
        model=getattr(args, "model", None),
        base_url=getattr(args, "base_url", None),
        collection_id=args.collection_id,
        reference_paths=getattr(args, "reference_paths", None),
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_run_text_image_job(args, connection, catalog, parser):
    from .job_runner import run_text_image_job

    payload = run_text_image_job(
        connection,
        catalog_path=args.catalog,
        job_id=args.job_id,
        provider=args.provider,
        output_path=args.output,
        prompt=args.prompt,
        api_key=args.api_key,
        aspect_ratio=args.aspect_ratio,
        image_size=args.image_size,
        quality=getattr(args, "quality", None),
        model=getattr(args, "model", None),
        base_url=getattr(args, "base_url", None),
        ref_image_path=getattr(args, "ref_image", None),
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_annotate_asset(args, connection, catalog, parser):
    import shutil
    import tempfile
    from pathlib import Path as _Path

    from . import annotation as _annotation
    from . import video as _video

    langs = [s.strip() for s in (args.languages or "").split(",") if s.strip()]
    tag_groups = _annotation.reuse_hints(connection)

    src = _Path(args.image)
    if formats.kind_of(src) == "audio":
        raise ValueError("Audio tracks cannot be visually annotated.")
    tmp_dir = None
    try:
        # Video: PIL can't open it — sample frames and send them as one
        # multi-image call (same as the batch path).
        if _video.is_video(src):
            tmp_dir = tempfile.mkdtemp(prefix="afvframes-")
            frames = _video.frames(src, _Path(tmp_dir))
            image_paths = [_Path(tmp_dir) / f["filename"] for f in frames]
            is_video = bool(image_paths)
            if not image_paths:
                image_paths, is_video = [src], False
        else:
            image_paths, is_video = [src], False
        result = _annotation.annotate(
            image_paths=image_paths,
            provider=args.provider,
            api_key=args.api_key,
            model=args.model,
            base_url=args.base_url,
            languages=langs,
            max_tags=args.max_tags,
            max_caption_chars=args.max_caption_chars,
            custom_instructions=args.custom_instructions,
            tag_groups=tag_groups,
            is_video=is_video,
            location_hint=args.hint,
            location_context=_annotation.asset_gps_location(connection, args.asset_id),
        )
        saved = _annotation.save_annotation(connection, args.asset_id, result)
    except _annotation.AnnotationError as error:
        print(json.dumps({"problem": str(error)}))
        return 0
    finally:
        if tmp_dir:
            shutil.rmtree(tmp_dir, ignore_errors=True)
    print(json.dumps(saved, ensure_ascii=False, indent=2))
    return 0


def _cmd_run_annotation_job(args, connection, catalog, parser):
    langs = [s.strip() for s in (args.languages or "").split(",") if s.strip()]
    asset_ids = [s.strip() for s in (args.asset_ids or "").split(",") if s.strip()] or None
    payload = run_annotation_job(
        connection,
        catalog_path=args.catalog,
        job_id=args.job_id,
        provider=args.provider,
        api_key=args.api_key,
        api_key_file=args.api_key_file,
        model=args.model,
        base_url=args.base_url,
        asset_type=args.asset_type,
        only_missing=not args.reannotate,
        asset_ids=asset_ids,
        collection_id=args.collection_id or None,
        include_descendants=bool(args.include_descendants),
        import_job_ids=args.import_job_ids,
        languages=langs,
        max_tags=args.max_tags,
        max_caption_chars=args.max_caption_chars,
        custom_instructions=args.custom_instructions,
        video_frame_interval=args.video_frame_interval,
        limit=args.limit,
        max_workers=max(1, min(16, args.max_workers)),
    )
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def _cmd_annotation_count(args, connection, catalog, parser):
    from .db.assets import annotation_scope, list_assets_for_annotation
    asset_ids = [s.strip() for s in (args.asset_ids or "").split(",") if s.strip()] or None
    rows = list_assets_for_annotation(
        connection,
        asset_type=args.asset_type,
        only_missing=not args.reannotate,
        asset_ids=asset_ids,
        collection_id=args.collection_id or None,
        include_descendants=bool(args.include_descendants),
        import_job_ids=args.import_job_ids,
    )
    result: dict[str, object] = {"count": len(rows)}
    if args.review and rows:
        result.update(scope=annotation_scope(rows), firstId=rows[0]["asset_id"], firstScope=annotation_scope(rows[:1]))
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_get_annotation(args, connection, catalog, parser):
    from . import annotation as _annotation
    payload = _annotation.get_annotation(connection, args.asset_id)
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def _cmd_add_asset_tag(args, connection, catalog, parser):
    from .db import tags as _tags
    payload = _tags.add_asset_tag(connection, args.asset_id, args.tag, group_id=args.group or None)
    for raw_id in raw_pairs.merged_raws(connection, [args.asset_id]).values():
        _tags.add_asset_tag(connection, raw_id, args.tag, group_id=args.group or None)
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_raw_pairs_status(args, connection, catalog, parser):
    print(json.dumps(raw_pairs.status(connection)))
    return 0


def _cmd_set_raw_pairs_mode(args, connection, catalog, parser):
    print(json.dumps(raw_pairs.set_mode(connection, args.mode)))
    return 0


def _cmd_notice_raw_pairs(args, connection, catalog, parser):
    raw_pairs.mark_noticed(connection)
    print(json.dumps(raw_pairs.status(connection)))
    return 0


def _cmd_photo_files(args, connection, catalog, parser):
    """What Delete from Disk goes by (electron/deleteFromDisk.js), asked again
    right before a photo's files go."""
    files = raw_pairs.files_of(connection, args.asset_id)
    print(json.dumps({asset_id: {
        "files": own,
        "rejected": connection.execute("SELECT app_flag FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()[0] == -1,
    } for asset_id, own in files.items()}))
    return 0


def _cmd_get_asset_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    print(json.dumps({"asset_id": args.asset_id, "tags": _tags.get_asset_tags(connection, args.asset_id)}, ensure_ascii=False))
    return 0


def _cmd_add_asset_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    result = _tags.add_asset_tags(connection, args.asset_id, args.tag, group_id=args.group or None)
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_remove_asset_tag(args, connection, catalog, parser):
    from .db import tags as _tags
    payload = _tags.remove_asset_tag(connection, args.asset_id, args.tag)
    for raw_id in raw_pairs.merged_raws(connection, [args.asset_id]).values():
        _tags.remove_asset_tag(connection, raw_id, args.tag)
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_remove_asset_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    print(json.dumps(_tags.remove_asset_tags(connection, args.asset_id, args.tag), ensure_ascii=False))
    return 0


def _cmd_list_selection_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    print(json.dumps({"tags": _tags.list_selection_tags(connection, args.asset_id)}, ensure_ascii=False))
    return 0


def _cmd_list_tag_groups(args, connection, catalog, parser):
    from .db import tags as _tags
    print(json.dumps({"groups": _tags.list_tag_groups(connection)}, ensure_ascii=False))
    return 0


def _cmd_manage_tag_groups(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        if args.action == "create":
            payload = _tags.create_group(connection, args.name or "", ai_fill=args.ai_fill != "0")
        elif args.action == "rename":
            payload = _tags.update_group(connection, args.group or "", name=args.name)
        elif args.action == "ai-fill":
            payload = _tags.update_group(connection, args.group or "", ai_fill=args.ai_fill == "1")
        else:
            payload = _tags.delete_group(connection, args.group or "")
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_set_tag_group(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        payload = _tags.set_tag_group(connection, args.tag, args.group or None)
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_rename_tag(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        payload = _tags.rename_tag(connection, args.tag, args.to)
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_merge_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        payload = _tags.merge_tags(connection, args.tag, args.into)
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_delete_tag(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        payload = _tags.delete_tag(connection, args.tag)
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_pin_tag(args, connection, catalog, parser):
    from .db import tags as _tags
    try:
        payload = _tags.pin_tag(connection, args.tag, args.pinned == "1")
    except ValueError as error:
        parser.error(str(error))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_regroup_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    print(json.dumps(_tags.regroup_by_vocabulary(connection), ensure_ascii=False))
    return 0


def _cmd_tag_shortcuts(args, connection, catalog, parser):
    from .db import tag_shortcuts
    keys = (tag_shortcuts.bindings(connection) if args.tag is None
            else tag_shortcuts.assign(connection, args.tag, args.binding))
    print(json.dumps(keys, ensure_ascii=False))
    return 0


def _cmd_apply_tag_shortcut(args, connection, catalog, parser):
    from .db import tag_shortcuts
    result = tag_shortcuts.apply(connection, args.asset_id, args.tag, args.binding, args.undo_at)
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_list_tags(args, connection, catalog, parser):
    from .db import tags as _tags
    if args.flat:
        print(json.dumps(_tags.list_top_tags(connection, limit=args.limit or 200), ensure_ascii=False))
        return 0
    payload = _tags.list_tags_grouped(connection, limit=args.limit, query=args.query, group=args.group)
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_scan_raw(args, connection, catalog, parser):
    aggregate = {"indexed": 0, "skipped": 0, "unchanged": 0, "forced": int(args.force)}
    for raw_dir in args.raw_dir:
        result = scan_raw_directory(
            connection,
            raw_dir,
            force=args.force,
            workers=args.workers,
            fingerprint_mode=args.fingerprint_mode,
            metadata_profile=args.metadata_profile,
        )
        aggregate["indexed"] += result["indexed"]
        aggregate["skipped"] += result["skipped"]
        aggregate["unchanged"] += result["unchanged"]
        aggregate["workers"] = result["workers"]
        aggregate["fingerprint_mode"] = result["fingerprint_mode"]
        aggregate["metadata_profile"] = result["metadata_profile"]
    print(json.dumps(aggregate, indent=2))
    return 0


def _cmd_enrich_raw(args, connection, catalog, parser):
    payload = enrich_raw_assets(
        connection,
        raw_dirs=args.raw_dir,
        limit=args.limit,
        workers=args.workers,
        fingerprint_mode=args.fingerprint_mode,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_create_job(args, connection, catalog, parser):
    payload = json.loads(args.payload_json or "{}")
    print(json.dumps(create_job(connection, args.job_type, payload=payload, priority=args.priority), indent=2))
    return 0


def _cmd_get_job(args, connection, catalog, parser):
    print(json.dumps(get_job(connection, args.job_id), indent=2))
    return 0


def _cmd_latest_job(args, connection, catalog, parser):
    print(json.dumps(get_latest_job(connection, args.job_type), indent=2))
    return 0


def _cmd_list_people_groups(args, connection, catalog, parser):
    payload = []
    for group in list_person_groups(connection, state=args.state):
        preview_relative_path = group.pop("cover_preview_relative_path", None)
        group["cover_preview_path"] = (
            str((catalog.root / preview_relative_path).resolve())
            if preview_relative_path else None
        )
        payload.append(group)
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_similar_people_groups(args, connection, catalog, parser):
    payload = []
    for group in list_similar_person_groups(connection, group_id=args.group_id, limit=args.limit):
        preview_relative_path = group.pop("cover_preview_relative_path", None)
        group["cover_preview_path"] = (
            str((catalog.root / preview_relative_path).resolve())
            if preview_relative_path else None
        )
        payload.append(group)
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_people_group_detail(args, connection, catalog, parser):
    detail = get_person_group_detail(
        connection, group_id=args.group_id, face_limit=args.face_limit, face_offset=args.face_offset,
    )
    for face in detail["faces"]:
        relative = face.pop("preview_relative_path", None)
        face["preview_path"] = str((catalog.root / relative).resolve()) if relative else None
    print(json.dumps(detail, indent=2))
    return 0


def _cmd_rename_people_group(args, connection, catalog, parser):
    print(json.dumps(set_person_group_name(connection, group_id=args.group_id, name=args.name), indent=2))
    return 0


def _cmd_set_people_group_cover(args, connection, catalog, parser):
    print(json.dumps(set_person_group_cover(
        connection, group_id=args.group_id, face_id=args.face_id,
    ), indent=2))
    return 0


def _cmd_set_people_group_state(args, connection, catalog, parser):
    print(json.dumps(set_person_group_state(connection, group_id=args.group_id, state=args.state), indent=2))
    return 0


def _cmd_set_people_groups_state(args, connection, catalog, parser):
    print(json.dumps(set_person_groups_state(
        connection, group_ids=list(args.group_id), state=args.state,
    ), indent=2))
    return 0


def _cmd_remove_face_from_person(args, connection, catalog, parser):
    print(json.dumps(remove_faces_from_group(connection, face_ids=list(args.face_id)), indent=2))
    return 0


def _cmd_assign_face_to_person(args, connection, catalog, parser):
    print(json.dumps(assign_faces_to_group(connection, face_ids=list(args.face_id), group_id=args.group_id), indent=2))
    return 0


def _cmd_merge_people_groups(args, connection, catalog, parser):
    print(json.dumps(merge_person_groups(
        connection,
        source_group_id=args.source_group_id,
        target_group_id=args.target_group_id,
    ), indent=2))
    return 0


def _cmd_cancel_job(args, connection, catalog, parser):
    from .db import request_job_cancel
    print(json.dumps(request_job_cancel(connection, args.job_id), indent=2))
    return 0


def _cmd_fail_job(args, connection, catalog, parser):
    from .db import update_job
    job = get_job(connection, args.job_id)
    if not job:
        print(json.dumps({"error": f"Unknown job: {args.job_id}"}))
        return 1
    # Only a job that never finished may be failed this way — a completed row
    # keeps its real outcome even if the fail request races the runner.
    if job.get("status") in ("queued", "running", "paused"):
        job = update_job(connection, args.job_id, status="failed", error_text=args.error)
    print(json.dumps(job, indent=2))
    return 0


def _cmd_pause_job(args, connection, catalog, parser):
    print(json.dumps(request_job_pause(connection, args.job_id, for_import=bool(args.for_import)), indent=2))
    return 0


def _cmd_pending_import_followups(args, connection, catalog, parser):
    from .db.import_followups import pending_import_followups

    print(json.dumps(pending_import_followups(connection)))
    return 0


def _cmd_mark_import_followups(args, connection, catalog, parser):
    from .db.import_followups import mark_import_followups

    followups = json.loads(args.followups_json)
    if not isinstance(followups, dict):
        parser.error("--followups-json must be an object")
    print(json.dumps(mark_import_followups(connection, args.job_id, followups)))
    return 0


def _cmd_resume_job(args, connection, catalog, parser):
    print(json.dumps(request_job_resume(connection, args.job_id), indent=2))
    return 0


def _cmd_list_active_jobs(args, connection, catalog, parser):
    from .db import list_active_jobs
    print(json.dumps(list_active_jobs(connection), indent=2))
    return 0


def _cmd_run_import_job(args, connection, catalog, parser):
    payload = run_import_job(
        connection,
        catalog.root,
        args.job_id,
        raw_dirs=args.raw_dir,
        image_dirs=args.image_dir,
        mode=args.mode,
        generate_hd=args.generate_hd,
        analyze_colors=not args.skip_colors,
        respect_tombstones=args.respect_tombstones,
        rescan=args.rescan,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_run_enrichment_job(args, connection, catalog, parser):
    payload = run_enrichment_job(connection, args.job_id, raw_dirs=args.raw_dir)
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_run_preview_job(args, connection, catalog, parser):
    payload = run_preview_job(
        connection,
        catalog.root,
        args.job_id,
        kind=args.kind,
        asset_type=args.asset_type,
        limit=args.limit,
        force=args.force,
        analyze_colors=not args.skip_colors,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_run_orientation_job(args, connection, catalog, parser):
    print(json.dumps(run_orientation_job(connection, catalog.root, args.job_id), indent=2))


def _cmd_run_watched_scan_job(args, connection, catalog, parser):
    print(json.dumps(run_watched_scan_job(connection, args.job_id)))
    return 0


def _cmd_run_verify_job(args, connection, catalog, parser):
    print(json.dumps(run_verify_job(connection, catalog.root, args.job_id)))
    return 0


def _cmd_orientation_status(args, connection, catalog, parser):
    from .db import count_assets_missing_display_shape

    print(json.dumps({"missing": count_assets_missing_display_shape(connection)}))
    return 0


def _cmd_run_colors_job(args, connection, catalog, parser):
    print(json.dumps(run_colors_job(connection, catalog.root, args.job_id, limit=args.limit, force=args.force), indent=2))
    return 0


def _cmd_color_status(args, connection, catalog, parser):
    from .db.colors import color_status

    print(json.dumps(color_status(connection)))
    return 0


def _cmd_semantic(args, connection, catalog, parser):
    from . import semantic

    if args.command == "semantic-status":
        data = semantic.status(connection, args.counts, args.probe, args.changes)
    elif args.command == "clear-semantic-index":
        data = semantic.clear(connection)
    else:
        data = semantic.run_job(connection, args.job_id, catalog)
    print(json.dumps(data))
    return 0


def _cmd_find(args, connection, catalog, parser):
    from . import find

    if args.warm:
        data = find.warm(connection)
    else:
        try:
            data = find.find(connection, args.text, place=json.loads(args.place) if args.place else None,
                             ignore=json.loads(args.ignore) if args.ignore else None, as_list=args.as_list, as_written=args.as_written)
        except ValueError as error:
            parser.error(str(error))
    print(json.dumps(data, ensure_ascii=False))
    return 0


def _cmd_run_local_ocr_job(args, connection, catalog, parser):
    from .local_ocr import run_local_ocr_job

    print(json.dumps(run_local_ocr_job(connection, args.job_id)))
    return 0


def _cmd_clear_local_text(args, connection, catalog, parser):
    with connection:
        connection.execute("DELETE FROM asset_local_text WHERE asset_id = ?", (args.asset_id,))
    print(json.dumps({"asset_id": args.asset_id}))
    return 0


def _cmd_run_visual_job(args, connection, catalog, parser):
    print(json.dumps(run_visual_job(connection, catalog.root, args.job_id, helper_path=args.helper_path, limit=args.limit, force=args.force), indent=2))
    return 0


def _cmd_visual_status(args, connection, catalog, parser):
    from .db.visual import visual_status
    from .visual import HELPERS, helper_path_from_env

    # With a helper this machine uses, photos without its vector count as
    # missing; without one (none, or a slow one: HELPERS decides, as it does
    # for the job and the preview pass), hashes alone are complete.
    helper = helper_path_from_env(args.helper_path)
    model = HELPERS.model(helper) if helper else None
    print(json.dumps(visual_status(connection, embedding_model=model)))
    return 0


def _cmd_analysis_status(args, connection, catalog, parser):
    from .db.analysis import analysis_status
    from .visual import HELPERS, helper_path_from_env

    helper = helper_path_from_env(args.helper_path)  # as visual-status
    print(json.dumps(analysis_status(
        connection,
        model=(args.model_id, args.model_version) if args.model_id and args.model_version else None,
        pet=(args.pet_model_id, args.pet_model_version) if args.pet_model_id and args.pet_model_version else None,
        embedding_model=HELPERS.model(helper) if helper else None,
    )))
    return 0


def _cmd_find_similar(args, connection, catalog, parser):
    from .db.visual import similar_assets

    print(json.dumps({"asset_id": args.asset_id, "similar": similar_assets(connection, catalog.root, args.asset_id, limit=max(1, min(200, args.limit)), close_only=args.close_only)}))
    return 0


def _cmd_list_lookalikes(args, connection, catalog, parser):
    from .db.visual import count_duplicate_assets, list_duplicate_groups

    print(json.dumps({"groups": list_duplicate_groups(connection, limit=args.limit, offset=args.offset), "asset_count": count_duplicate_assets(connection)}))
    return 0


def _cmd_run_people_index_job(args, connection, catalog, parser):
    payload = run_people_index_job(
        connection,
        args.job_id,
        model_id=args.model_id,
        model_version=args.model_version,
        model_path=args.model_path,
        compiled_model_path=args.compiled_model_path,
        manifest_hash=args.manifest_hash,
        worker_path=args.worker_path,
        asset_ids=args.asset_id,
        limit=args.limit,
        pet_model_id=args.pet_model_id,
        pet_model_version=args.pet_model_version,
        pet_model_path=args.pet_model_path,
        pet_compiled_model_path=args.pet_compiled_model_path,
        pet_manifest_hash=args.pet_manifest_hash,
        pet_threshold=args.pet_threshold,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_generate_previews(args, connection, catalog, parser):
    from .disk_space import space_issue

    paths = [Path(p) for p in (getattr(args, "paths", None) or [])] or None
    # The grid also fills in missing thumbnails after a cancelled import.
    # Never hold up a one-shot or resident request waiting for the drive.
    directory = catalog.previews_dir if args.kind == "preview" else catalog.previews_hd_dir
    if space_issue(catalog.root) or space_issue(directory):
        count = len(paths or [])
        print(json.dumps({"generated": 0, "skipped": 0, "failed": 0, "deferred": count, "total": count}))
        return 0
    service = PreviewService(catalog)
    payload = service.generate_batch(
        connection,
        kind=args.kind,
        asset_type=args.asset_type,
        limit=args.limit,
        force=args.force,
        paths=paths,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_refresh_assets(args, connection, catalog, parser):
    print(json.dumps(refresh_paths(connection, catalog, list(args.paths)), indent=2))
    return 0


def _cmd_refresh_overwritten(args, connection, catalog, parser):
    print(json.dumps(
        refresh_overwritten(connection, catalog, args.path, as_was=args.as_was, edit_recipe_file=args.edit_recipe_file), indent=2,
    ))
    return 0


def _cmd_facet_values(args, connection, catalog, parser):
    from .db import get_facet_values
    print(json.dumps(get_facet_values(
        connection, args.collection_id, status=args.status, search=args.search,
        filters=json.loads(args.filters) if args.filters else None, base=json.loads(args.base) if args.base else None,
        include_descendants=bool(args.include_descendants),
    ), ensure_ascii=False))
    return 0


def _cmd_camera_makes(args, connection, catalog, parser):
    from .db import camera_makes
    print(json.dumps(camera_makes(connection), ensure_ascii=False))
    return 0


def _cmd_search_facet(args, connection, catalog, parser):
    from .db import search_facet_values
    print(json.dumps(search_facet_values(
        connection, args.field, args.q, args.limit, args.collection_id, status=args.status, search=args.search,
        filters=json.loads(args.filters) if args.filters else None, base=json.loads(args.base) if args.base else None,
        group=args.group or None,
        include_descendants=bool(args.include_descendants),
    ), ensure_ascii=False))
    return 0


def _source_changed(row, stat) -> bool:
    """Whether the file on disk differs from what the catalog read. A completed
    editor overwrite can leave a perfectly decodable but partial preview, so
    <img onError> alone cannot discover it."""
    return (
        int(stat.st_size) != int(row["catalog_file_size"] or 0)
        or iso_mtime(Path(row["image_path"]), stat) != str(row["modified_time"] or "")
    )


CHECK_SOURCES_MAX = 500


def _cmd_check_sources(args, connection, catalog, parser):
    """Whether the originals of these photos are there now, for the cards on
    screen: browse answers from the catalog without touching them, which over
    a network share cost a round trip a row. Read-only like browse:
    reconciling assets.exists_on_disk is left to verify-assets."""
    from .source_presence import probe

    asset_ids = [str(asset_id) for asset_id in json.loads(args.asset_ids or "[]")][:CHECK_SOURCES_MAX]
    rows = []
    for start in range(0, len(asset_ids), 400):
        chunk = asset_ids[start:start + 400]
        rows += connection.execute(
            "SELECT registry.image_asset_id AS asset_id, registry.image_path, assets.file_size AS catalog_file_size,"
            " assets.modified_time FROM image_lookup_registry AS registry"
            " JOIN assets ON assets.asset_id = registry.image_asset_id"
            f" WHERE registry.image_asset_id IN ({','.join('?' * len(chunk))})",
            chunk,
        ).fetchall()
    states = probe([row["image_path"] for row in rows if row["image_path"]])
    payload = {}
    for row in rows:
        if not row["image_path"]:
            continue
        state, stat = states.get(str(row["image_path"]), ("unknown", None))
        payload[str(row["asset_id"])] = {
            "image_path": row["image_path"],
            "state": state,
            "source_changed": bool(stat is not None and _source_changed(row, stat)),
            # What it was compared with: once the catalog has taken the file
            # in again (the grid repairs a changed source), the answer is old.
            "catalog_modified_time": row["modified_time"],
        }
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _cmd_find_by_keywords(args, connection, catalog, parser):
    keywords = json.loads(args.keywords)
    if not isinstance(keywords, list):
        parser.error("--keywords must be a JSON array")
    print(json.dumps(find_by_keywords(
        connection, [str(keyword) for keyword in keywords],
        status=args.status, collection_id=args.collection_id,
        include_descendants=bool(args.include_descendants),
        base=json.loads(args.base) if args.base else None,
        filters=json.loads(args.filters) if args.filters else None,
    ), ensure_ascii=False))
    return 0


def _cmd_locate_image_asset(args, connection, catalog, parser):
    position = locate_image_asset(connection, args.asset_id, status=args.status,
                                  search=args.search, sort=args.sort,
                                  filters=json.loads(args.filters) if args.filters else None,
                                  collection_id=args.collection_id,
                                  base=json.loads(args.base) if args.base else None,
                                  include_descendants=bool(args.include_descendants))
    print(json.dumps({"index": position}))
    return 0


def _index_row(row, catalog) -> dict:
    data = dict(row)
    relative = data.pop("preview_relative_path")
    data["preview_path"] = str(catalog.root / relative) if relative else None
    data["source_local"] = is_local_path(data["image_path"])
    data["image_metadata"] = {"width": data.pop("width"), "height": data.pop("height"),
                              "capture_time": data.pop("meta_capture_time")}
    data["exists_on_disk"] = bool(data["exists_on_disk"])
    data["indexed"] = True
    return data


def _packed_index(rows, catalog) -> dict:
    """A whole gallery index crosses both process boundaries as one string.
    Send column names just once. Keep path handling here, including Windows.
    """
    if not rows:
        return {"fields": [], "rows": []}
    fields = list(rows[0].keys())
    preview = fields.index("preview_relative_path")
    source = fields.index("image_path")
    fields[preview] = "preview_path"
    fields.append("source_local")
    packed = []
    for row in rows:
        values = list(row)
        relative = values[preview]
        values[preview] = str(catalog.root / relative) if relative else None
        values.append(is_local_path(values[source]))
        packed.append(values)
    return {"fields": fields, "rows": packed}


def _browse_payload(browse, catalog, args) -> list[dict] | dict:
    """Return a page in browse order, optionally with a window of whole cards.

    Outside that window return IDs for reuse, or compact rows for a new
    index. Apply the same ID filter and pagination to both kinds of row.
    """
    asset_ids = json.loads(args.ids) if args.ids else None
    rows = browse(limit=args.limit, offset=args.offset, asset_ids=asset_ids,
                  gallery_index=args.gallery_index, ids_only=bool(args.full_window) and not args.gallery_index)
    if args.full_window:
        start, count = args.full_window
        ids = [row["asset_id"] for row in rows[max(0, start):max(0, start + count)]]
        # An import can commit between reads. Match the window by ID, never
        # by position. A vanished row can be retried on the next refresh.
        whole = {row["asset_id"]: row for row in browse(limit=len(ids), asset_ids=ids)} if ids else {}
        payload = [
            _browse_row_payload(whole[row["asset_id"]], catalog) if row["asset_id"] in whole
            else _index_row(row, catalog) if args.gallery_index
            else {"asset_id": row["asset_id"], "id_only": True}
            for row in rows
        ]
    elif args.gallery_index and getattr(args, "packed_index", False):
        return _packed_index(rows, catalog)
    elif args.gallery_index:
        payload = [_index_row(row, catalog) for row in rows]
    else:
        payload = [_browse_row_payload(row, catalog) for row in rows]
    delay = _e2e_row_delay()
    if delay:
        time.sleep(delay * sum(1 for row in payload if not row.get("id_only") and not row.get("indexed")))
    return payload


# For the end-to-end specs only: how long a whole browse row takes to build and
# send (AFTERFRAME_E2E_BROWSE_ROW_DELAY_MS, unset in the app), standing in for
# a library of tens of thousands on a slower Mac, without a spec having to
# import that many.
def _e2e_row_delay() -> float:
    try:
        return max(0.0, float(os.environ.get("AFTERFRAME_E2E_BROWSE_ROW_DELAY_MS", "0")) / 1000)
    except ValueError:
        return 0.0


def _browse_row_payload(row, catalog) -> dict:
    """One gallery row as browse-images / browse-collection print it. Both
    commands share this so the folder view carries every field the All
    Assets view does (has_face drives the face badge in Gallery.jsx)."""
    preview_path = None
    if row["preview_relative_path"]:
        preview_path = str((catalog.root / row["preview_relative_path"]).resolve())
    preview_hd_path = None
    if row["preview_hd_relative_path"]:
        preview_hd_path = str((catalog.root / row["preview_hd_relative_path"]).resolve())
    # From the catalog only: the original isn't touched here. A stat a row cost
    # a network round trip each on a NAS (seconds for a 180-row page over
    # Wi-Fi, tens of seconds for a refresh of everything scrolled through). The
    # grid asks about the cards in view afterwards (check-sources), and that
    # answer replaces these.
    return {
        "asset_id": row["asset_id"],
        "asset_type": row["asset_type"],
        "stem": row["stem"],
        "image_path": row["image_path"],
        "image_metadata": json.loads(row["image_metadata_json"] or "{}"),
        "app_rating": row["app_rating"],
        "app_flag": row["app_flag"],
        "display_shape": row["display_shape"] or None,
        "tags": row_tags(row),
        **description_fields(row),
        "exists_on_disk": bool(row["exists_on_disk"]),
        "source_changed": False,
        # On the system disk: a card may show the original while its
        # thumbnail is on the way. Elsewhere that is a NAS or drive read of the
        # whole file, or a hang when the drive is gone.
        "source_local": is_local_path(row["image_path"]),
        "imported_at": row["imported_at"],
        **({"added_at": row["added_at"]} if "added_at" in row.keys() else {}),
        # How much of the picture the colour being filtered by covers.
        **({"color_share": round(row["color_share"], 4)} if "color_share" in row.keys() else {}),
        "modified_time": row["modified_time"],
        "match_status": row["match_status"],
        "score": row["score"],
        "raw_asset_id": row["raw_asset_id"],
        "raw_linked": bool(row["raw_linked"]),
        "raw_ruled_out": bool(row["raw_ruled_out"]),
        "raw_path": row["raw_path"],
        "raw_metadata": json.loads(row["raw_metadata_json"] or "{}") if row["raw_metadata_json"] else {},
        "pair_raw_asset_id": row["pair_raw_asset_id"],
        "pair_raw_path": row["pair_raw_path"],
        "preview_path": preview_path,
        "preview_updated_at": row["preview_updated_at"],
        "preview_hd_path": preview_hd_path,
        "resource_set_id": row["resource_set_id"],
        "resource_role": row["resource_role"],
        "version_kind": row["version_kind"],
        "resource_sort_order": row["resource_sort_order"],
        "set_primary_asset_id": row["set_primary_asset_id"],
        "set_raw_asset_id": row["set_raw_asset_id"],
        "primary_stem": row["primary_stem"],
        "set_item_count": row["set_item_count"],
        "has_face": bool(row["has_face"]),
        "annotation": _annotation_from_row(row),
        "local_text": row["local_text"],
    }


def _cmd_year_thumbnails(args, connection, catalog, parser):
    from .year_tiles import cached_sheets, thumbnail_sheet

    render = cached_sheets if args.cached_only else thumbnail_sheet
    print(json.dumps(render(connection, catalog, json.loads(args.ids), args.size)))
    return 0


def _cmd_browse_images(args, connection, catalog, parser):
    facet_filters = json.loads(args.filters) if args.filters else None
    base = json.loads(args.base) if args.base else None
    # Rows carry the stored exists_on_disk; the originals aren't touched (see
    # _browse_row_payload). Missing badges still appear just by scrolling: the
    # grid asks check-sources about the cards in view, also read-only —
    # reconciling assets.exists_on_disk is left to the verify-assets sweep.
    # That holds for a view of missing originals too, whose membership is the
    # flag: the app sweeps in the background when one is opened or refreshed
    # and browses again if anything changed, and an agent's search sweeps
    # before it browses. Sweeping here held up every click behind a stat of
    # the whole library (docs/review/2026-12-05-前后台资源争用梳理.md, B8).
    def browse(**page):
        return list_image_assets(
            connection, status=args.status, search=args.search, sort=args.sort,
            filters=facet_filters, base=base, similar_to=args.similar_to, **page,
        )

    print(json.dumps(_browse_payload(browse, catalog, args), ensure_ascii=False, separators=(",", ":")))
    return 0


def _cmd_clear_ai_location(args, connection, catalog, parser):
    from . import annotation as _annotation
    payload = _annotation.clear_ai_location(connection, args.asset_id)
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def _cmd_get_asset_location(args, connection, catalog, parser):
    row = get_asset_location(connection, args.asset_id)
    print(json.dumps(dict(row) if row else None, ensure_ascii=False))
    return 0


def _cmd_set_asset_location(args, connection, catalog, parser):
    if not args.clear and (args.lat is None or args.lng is None):
        parser.error("--lat and --lng are required unless --clear is given")
    try:
        effective = set_asset_location(connection, args.asset_id, latitude=args.lat, longitude=args.lng, clear=args.clear)
    except LookupError:
        print(json.dumps({"error": f"unknown asset {args.asset_id}"}))
        return 1
    print(json.dumps(dict(effective) if effective else None, ensure_ascii=False))
    return 0


def _cmd_set_asset_locations(args, connection, catalog, parser):
    if args.undo is not None:
        result = undo_asset_locations(connection, json.loads(args.undo))
    elif args.clear:
        result = clear_asset_locations(connection, args.asset_id)
    elif args.place_id is not None or (args.lat is not None and args.lng is not None):
        result = set_asset_locations(
            connection, args.asset_id, place_id=args.place_id, latitude=args.lat, longitude=args.lng, keep_gps=args.keep_gps,
        )
    else:
        parser.error("--place-id, or --lat and --lng, are required unless --clear or --undo is given")
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_selection_locations(args, connection, catalog, parser):
    print(json.dumps(selection_locations(connection, args.asset_id)))
    return 0


def _cmd_file_location(args, connection, catalog, parser):
    print(json.dumps(manual_location_of_file(connection, str(args.path))))
    return 0


def _cmd_discover_collections(args, connection, catalog, parser):
    from .db.locations import list_map_points
    from .discover import build_discover_collections, load_reverse_geocoder

    points = []
    for row in list_map_points(connection, status="all", min_precision="locality"):
        preview_path = None
        if row["preview_relative_path"]:
            preview_path = str((catalog.root / row["preview_relative_path"]).resolve())
        points.append({
            "asset_id": row["asset_id"],
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "app_rating": row["app_rating"],
            "capture_time": row["capture_time"],
            "preview_path": preview_path,
        })
    print(json.dumps(build_discover_collections(points, load_reverse_geocoder()), ensure_ascii=False))
    return 0


def _cmd_catalog_stats(args, connection, catalog, parser):
    from .db.stats import catalog_stats

    filters = json.loads(args.filters) if args.filters else None
    print(json.dumps(catalog_stats(connection, filters), ensure_ascii=False))
    return 0


def _cmd_resolve_ai_locations(args, connection, catalog, parser):
    print(json.dumps(resolve_ai_locations(connection)))
    return 0


def _cmd_browse_map_points(args, connection, catalog, parser):
    facet_filters = json.loads(args.filters) if args.filters else None
    payload = []
    for row in list_map_points(
        connection,
        status=args.status,
        collection_id=args.collection_id,
        search=args.search,
        filters=facet_filters,
        base=json.loads(args.base) if args.base else None,
        min_precision=args.min_precision,
        limit=args.limit,
        include_descendants=bool(args.include_descendants),
    ):
        preview_path = None
        if row["preview_relative_path"]:
            preview_path = str((catalog.root / row["preview_relative_path"]).resolve())
        payload.append(
            {
                "asset_id": row["asset_id"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "source": row["source"],
                "accuracy_m": row["accuracy_m"],
                "precision_level": row["precision_level"],
                "place_id": row["place_id"],
                "app_rating": row["app_rating"],
                "capture_time": row["capture_time"],
                "preview_path": preview_path,
            }
        )
    # No indent: this payload can be tens of thousands of rows.
    print(json.dumps(payload))
    return 0


def _cmd_asset_detail(args, connection, catalog, parser):
    if args.image_path:
        payload = asset_detail(
            connection, catalog.root, image_path=str(args.image_path.resolve()), live_source=not args.catalog_source,
        )
        identifier = str(args.image_path)
    else:
        payload = asset_detail(connection, catalog.root, asset_id=args.asset_id, live_source=not args.catalog_source)
        identifier = args.asset_id
    if payload is None:
        raise SystemExit(f"unknown export asset: {identifier}")
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_list_pending(args, connection, catalog, parser):
    payload = []
    for row in list_pending(connection):
        payload.append(
            {
                "image_path": row["image_path"],
                "image_asset_id": row["image_asset_id"],
                "score": row["score"],
                "candidates": candidates_of(connection, row["image_asset_id"], row["candidate_json"]),
            }
        )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_reject_match(args, connection, catalog, parser):
    result = reject_match(
        connection, args.image_path, args.raw_asset_id, manual_review=Thresholds().manual_review,
    )
    print(json.dumps({"image_path": str(args.image_path.resolve()), **result}))
    return 0


def _cmd_confirm_match(args, connection, catalog, parser):
    confirm_match(connection, args.image_path, args.raw_asset_id)
    # JSON, not a sentence: Electron's commands.confirmMatch parses stdout
    # (the MCP raw_pairing confirm_match action failed on the old text).
    print(json.dumps({
        "confirmed": True,
        "image_path": str(args.image_path.resolve()),
        "raw_asset_id": args.raw_asset_id,
    }))
    return 0


def _cmd_raw_sources(args, connection, catalog, parser):
    print(json.dumps(raw_sources.list_raw_sources(connection), ensure_ascii=False))
    return 0


def _cmd_remove_raw_source(args, connection, catalog, parser):
    try:
        result = raw_sources.remove_raw_source(connection, catalog.root, args.path)
    except raw_sources.RawSourcesBusy:
        result = {"path": args.path, "busy": True}
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _cmd_unlink_raws(args, connection, catalog, parser):
    request = json.loads(args.request)
    print(json.dumps(raw_sources.unlink_raws(
        connection, asset_ids=request.get("asset_ids"), collection_id=request.get("collection_id"),
        dry_run=bool(request.get("dry_run")),
    )))
    return 0


def _cmd_undo_unlink_raws(args, connection, catalog, parser):
    print(json.dumps(raw_sources.undo_unlink_raws(connection, args.batch)))
    return 0


def _cmd_rematch_raws(args, connection, catalog, parser):
    print(json.dumps(raw_sources.rematch_raws(connection, json.loads(args.request)["asset_ids"])))
    return 0


def _cmd_list_repaint_history(args, connection, catalog, parser):
    from .db import list_repaint_history
    history = list_repaint_history(connection, str(args.asset_path.resolve()), catalog_root=catalog.root)
    print(json.dumps(history, ensure_ascii=False))
    return 0


def _cmd_quick_register(args, connection, catalog, parser):
    from .derived import register_image_file
    payload = register_image_file(
        connection,
        catalog,
        args.image_path.resolve(),
        origin_path=args.origin_path.resolve() if args.origin_path else None,
        collage_source_ids=getattr(args, "collage_source_ids", None) or [],
        edit_recipe_file=args.edit_recipe_file,
        drop_recipe=args.drop_edit_recipe,
    )
    print(json.dumps(payload))
    return 0


def _cmd_get_edit_recipe(args, connection, catalog, parser):
    print(json.dumps(get_edit_recipe(connection, args.asset_id)))
    return 0


def _cmd_list_edit_outputs(args, connection, catalog, parser):
    print(json.dumps(list_edit_outputs(connection, set(args.asset_id))))
    return 0


def _cmd_gc_edit_assets(args, connection, catalog, parser):
    print(json.dumps(gc_edit_assets(connection, catalog.edit_assets_dir)))
    return 0


def _cmd_export_assets(args, connection, catalog, parser):
    from .derived import export_assets_to_dir
    payload = export_assets_to_dir(
        connection,
        args.asset_id,
        args.dest,
        max_edge=args.max_edge,
        fmt=args.format,
        quality=args.quality,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_verify_assets(args, connection, catalog, parser):
    payload = verify_assets(
        connection, scope=args.scope, under=args.under, paths=args.path, asset_ids=args.asset_id,
        catalog_root=catalog.root, patient=args.patient,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_list_folders(args, connection, catalog, parser):
    payload = list_folders(connection, exclude_under=catalog.root)
    # Previews as absolute paths, as list-collections gives a collection's.
    folders = payload["folders"]
    assert isinstance(folders, list)
    for folder in folders:
        relative_paths = folder.pop("cover_relative_paths", None) or []
        folder["cover_preview_paths"] = [str((catalog.root / relative).resolve()) for relative in relative_paths]
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_locate_folder(args, connection, catalog, parser):
    print(json.dumps(locate_folder(connection, args.old, args.new), indent=2))
    return 0


def _cmd_relink_asset(args, connection, catalog, parser):
    payload = relink_asset(connection, args.asset_id, args.new_path, force=args.force)
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_collection_files(args, connection, catalog, parser):
    from .db.transfer import collection_files, collection_tree
    read = collection_tree if args.tree else collection_files
    print(json.dumps(read(connection, args.collection_id), ensure_ascii=False))
    return 0


def _cmd_asset_files(args, connection, catalog, parser):
    from .db.transfer import asset_files
    print(json.dumps(asset_files(connection, args.asset_id), ensure_ascii=False))
    return 0


def _cmd_relink_moved(args, connection, catalog, parser):
    from .db.transfer import relink_moved
    moves = json.loads(args.moves_json)
    if not isinstance(moves, list):
        parser.error("--moves-json must be a JSON array")
    print(json.dumps(relink_moved(connection, moves), ensure_ascii=False))
    return 0


def _cmd_relink_from_folder(args, connection, catalog, parser):
    payload = relink_assets_from_folder(connection, args.folder, args.asset_id)
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_delete_image_assets(args, connection, catalog, parser):
    payload = remove_photos(
        connection, catalog.root, args.asset_id,
        only="rejected" if args.only_rejected else None, files=json.loads(args.files) if args.files else None,
    )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_remove_missing_assets(args, connection, catalog, parser):
    print(json.dumps(remove_missing(connection, catalog.root, args.asset_id), indent=2))
    return 0


def _cmd_catalog_source(args, connection, catalog, parser):
    from .external.sync import command

    print(json.dumps(command(connection, catalog, json.loads(args.request))))
    return 0


def _cmd_catalog_roots(args, connection, catalog, parser):
    payload = [
        {
            "root_id": row["root_id"],
            "root_type": row["root_type"],
            "path": row["path"],
            "is_active": bool(row["is_active"]),
        }
        for row in list_catalog_roots(connection)
    ]
    if args.references:
        payload.extend({"path": path, "exact": True} for path in originals_outside_roots(connection))
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_register_roots(args, connection, catalog, parser):
    for root_path in args.path:
        try:
            upsert_catalog_root(connection, args.root_type, root_path, commit=False)
        except OSError:
            # A disconnected share can fail even during path resolution.
            # The import still receives every selection and reports failures.
            continue
    connection.commit()
    payload = [
        {
            "root_id": row["root_id"],
            "root_type": row["root_type"],
            "path": row["path"],
            "is_active": bool(row["is_active"]),
        }
        for row in list_catalog_roots(connection)
    ]
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_forget_roots(args, connection, catalog, parser):
    print(json.dumps({"forgotten": forget_image_roots(connection, args.path)}))
    return 0


def _cmd_summary(args, connection, catalog, parser):
    payload = summary(connection)
    if args.json:
        print(json.dumps(payload))
    else:
        print(json.dumps(payload, indent=2))
    return 0


def _cmd_scan_new_media(args, connection, catalog, parser):
    print(json.dumps(scan_new_media(connection, [Path(d) for d in args.image_dir])))
    return 0


def _cmd_changed_media(args, connection, catalog, parser):
    print(json.dumps(changed_media(connection, list(args.paths))))
    return 0


def _cmd_list_collections(args, connection, catalog, parser):
    payload = []
    for row in list_collections(connection):
        payload.append(
            {
                "collection_id": row["collection_id"],
                "name": row["name"],
                "kind": row["kind"],
                "parent_collection_id": row["parent_collection_id"],
                "rules_json": row["rules_json"],
                # Parsed smart collection rules; None for folders and for rules
                # this version cannot read.
                "rules": row.get("rules"),
                "sort_order": row["sort_order"],
                "item_count": row["item_count"],
                # Nesting (db/collections.py): where the folder sits and what
                # its whole subtree holds. Smart collections are top-level and
                # their subtree is themselves.
                "path": row.get("path"),
                "depth": row.get("depth", 0),
                "subtree_count": row.get("subtree_count", row["item_count"]),
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                # The folder page's columns (db/collections.py collection_stats);
                # None / [] for smart collections and empty folders.
                "last_added_at": row.get("last_added_at"),
                "captured_from": row.get("captured_from"),
                "captured_to": row.get("captured_to"),
                # Newest first: the first is the single cover the sidebar and
                # Discover show, all of them make the folder page's mosaic.
                "cover_preview_paths": [
                    str((catalog.root / relative).resolve())
                    for relative in (row.get("cover_relative_paths") or [])
                ],
            }
        )
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_reorder_collections(args, connection, catalog, parser):
    reorder_collections(connection, args.collection_id, parent_id=args.parent_id or None)
    print(json.dumps({"ok": True}))
    return 0


def _cmd_create_collection(args, connection, catalog, parser):
    col = create_collection(connection, args.name, args.kind, args.rules_json, parent_id=args.parent_id or None)
    print(json.dumps(col, indent=2))
    return 0


def _cmd_move_collection(args, connection, catalog, parser):
    print(json.dumps(move_collection(connection, args.collection_id, args.parent_id or None), indent=2))
    return 0


def _cmd_update_collection(args, connection, catalog, parser):
    update_collection(
        connection,
        args.collection_id,
        name=args.name,
        rules_json=args.rules_json,
        sort_order=args.sort_order,
    )
    print(json.dumps({"ok": True, "collection_id": args.collection_id}))
    return 0


def _cmd_delete_collection(args, connection, catalog, parser):
    deleted = delete_collection(connection, args.collection_id)
    print(json.dumps({"ok": True, "collection_id": args.collection_id, "deleted": deleted}))
    return 0


def _cmd_collection_add_paths(args, connection, catalog, parser):
    paths = json.loads(args.paths)
    if not isinstance(paths, list):
        parser.error("--paths must be a JSON array")
    result = add_collection_paths(connection, args.collection_id, [Path(str(path)) for path in paths], mirror=args.mirror)
    print(json.dumps({"ok": True, "collection_id": args.collection_id, **result}))
    return 0


def _cmd_collection_contents(args, connection, catalog, parser):
    collection_ids = json.loads(args.collection_ids)
    if not isinstance(collection_ids, list):
        parser.error("--collection-ids must be a JSON array")
    print(json.dumps(collection_contents(connection, [str(value) for value in collection_ids]), ensure_ascii=False))
    return 0


def _cmd_collection_add_items(args, connection, catalog, parser):
    # Asked before the photos go in: an undo takes out only these.
    fresh = missing_from_collection(connection, args.collection_id, args.asset_id)
    add_collection_items(connection, args.collection_id, args.asset_id)
    print(json.dumps({"ok": True, "collection_id": args.collection_id, "added": args.asset_id, "added_ids": fresh}))
    return 0


def _cmd_collection_remove_items(args, connection, catalog, parser):
    removed = remove_collection_items(connection, args.collection_id, args.asset_id, include_descendants=args.include_descendants)
    print(json.dumps({"ok": True, "collection_id": args.collection_id, "removed": args.asset_id, "removed_count": removed}))
    return 0


def _cmd_collection_move_items(args, connection, catalog, parser):
    try:
        result = move_collection_items(connection, args.from_id, args.to_id, args.asset_id, include_descendants=args.include_descendants)
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps({"ok": True, **result}))
    return 0


def _cmd_collection_undo_move(args, connection, catalog, parser):
    undo = json.loads(args.undo)
    if not isinstance(undo, dict):
        parser.error("--undo must be a JSON object")
    removed = [item for item in undo.get("removed") or [] if isinstance(item, dict)]
    added = [str(value) for value in undo.get("added") or []]
    undo_move_collection_items(connection, args.to_id, removed, added)
    print(json.dumps({"ok": True}))
    return 0


def _cmd_set_asset_rating(args, connection, catalog, parser):
    # A clear is stored as 0, not NULL: NULL means "never rated", which the
    # next import of the photo fills from the stars its file carries.
    updated = set_asset_rating(connection, args.asset_id, args.rating)
    print(json.dumps({"ok": True, "asset_ids": args.asset_id, "rating": args.rating, "updated": updated}))
    return 0


def _cmd_set_asset_description(args, connection, catalog, parser):
    updated = set_asset_description(connection, args.asset_id, None if args.reset else args.text)
    text = None if args.reset else (args.text or "").strip() or None
    print(json.dumps({"ok": True, "asset_ids": args.asset_id, "description": text, "reset": bool(args.reset), "updated": updated}, ensure_ascii=False))
    return 0


def _cmd_set_asset_flag(args, connection, catalog, parser):
    updated = set_asset_flag(connection, args.asset_id, args.flag)
    print(json.dumps({"ok": True, "asset_ids": args.asset_id, "flag": args.flag, "updated": updated}))
    return 0


def _cmd_browse_collection(args, connection, catalog, parser):
    filters = json.loads(args.filters) if args.filters else None
    # The stored flags, as in browse-images: a view of a collection's missing
    # originals is swept by its caller.
    def browse(**page):
        return browse_collection(
            connection, args.collection_id, search=args.search, filters=filters, sort=args.sort,
            include_descendants=bool(args.include_descendants), **page,
        )

    print(json.dumps(_browse_payload(browse, catalog, args), ensure_ascii=False, separators=(",", ":")))
    return 0

# Command registry — adding a CLI verb is one function + one entry here.
COMMAND_HANDLERS = {
    "repair-resource-sets": _cmd_repair_resource_sets,
    "split-shared-assets": _cmd_split_shared_assets,
    "run-ai-repaint-job": _cmd_run_ai_repaint_job,
    "run-text-image-job": _cmd_run_text_image_job,
    "annotate-asset": _cmd_annotate_asset,
    "run-annotation-job": _cmd_run_annotation_job,
    "annotation-count": _cmd_annotation_count,
    "get-annotation": _cmd_get_annotation,
    "add-asset-tag": _cmd_add_asset_tag,
    "add-asset-tags": _cmd_add_asset_tags,
    "get-asset-tags": _cmd_get_asset_tags,
    "remove-asset-tag": _cmd_remove_asset_tag,
    "remove-asset-tags": _cmd_remove_asset_tags,
    "list-selection-tags": _cmd_list_selection_tags,
    "tag-shortcuts": _cmd_tag_shortcuts,
    "apply-tag-shortcut": _cmd_apply_tag_shortcut,
    "list-tags": _cmd_list_tags,
    "list-tag-groups": _cmd_list_tag_groups,
    "manage-tag-groups": _cmd_manage_tag_groups,
    "set-tag-group": _cmd_set_tag_group,
    "rename-tag": _cmd_rename_tag,
    "merge-tags": _cmd_merge_tags,
    "delete-tag": _cmd_delete_tag,
    "pin-tag": _cmd_pin_tag,
    "regroup-tags": _cmd_regroup_tags,
    "scan-raw": _cmd_scan_raw,
    "enrich-raw": _cmd_enrich_raw,
    "create-job": _cmd_create_job,
    "get-job": _cmd_get_job,
    "latest-job": _cmd_latest_job,
    "list-people-groups": _cmd_list_people_groups,
    "similar-people-groups": _cmd_similar_people_groups,
    "people-group-detail": _cmd_people_group_detail,
    "rename-people-group": _cmd_rename_people_group,
    "set-people-group-cover": _cmd_set_people_group_cover,
    "set-people-group-state": _cmd_set_people_group_state,
    "set-people-groups-state": _cmd_set_people_groups_state,
    "merge-people-groups": _cmd_merge_people_groups,
    "remove-face-from-person": _cmd_remove_face_from_person,
    "assign-face-to-person": _cmd_assign_face_to_person,
    "cancel-job": _cmd_cancel_job,
    "fail-job": _cmd_fail_job,
    "pause-job": _cmd_pause_job,
    "pending-import-followups": _cmd_pending_import_followups,
    "mark-import-followups": _cmd_mark_import_followups,
    "resume-job": _cmd_resume_job,
    "list-active-jobs": _cmd_list_active_jobs,
    "run-import-job": _cmd_run_import_job,
    "run-enrichment-job": _cmd_run_enrichment_job,
    "run-preview-job": _cmd_run_preview_job,
    "run-colors-job": _cmd_run_colors_job,
    "run-orientation-job": _cmd_run_orientation_job,
    "run-watched-scan-job": _cmd_run_watched_scan_job,
    "run-verify-job": _cmd_run_verify_job,
    "orientation-status": _cmd_orientation_status,
    "color-status": _cmd_color_status,
    "run-people-index-job": _cmd_run_people_index_job,
    "run-semantic-job": _cmd_semantic,
    "semantic-status": _cmd_semantic,
    "find": _cmd_find,
    "clear-semantic-index": _cmd_semantic,
    "run-local-ocr-job": _cmd_run_local_ocr_job,
    "clear-local-text": _cmd_clear_local_text,
    "run-visual-job": _cmd_run_visual_job,
    "visual-status": _cmd_visual_status,
    "analysis-status": _cmd_analysis_status,
    "find-similar": _cmd_find_similar,
    "list-lookalikes": _cmd_list_lookalikes,
    "generate-previews": _cmd_generate_previews,
    "refresh-assets": _cmd_refresh_assets,
    "refresh-overwritten": _cmd_refresh_overwritten,
    "facet-values": _cmd_facet_values,
    "search-facet": _cmd_search_facet,
    "camera-makes": _cmd_camera_makes,
    "browse-images": _cmd_browse_images,
    "year-thumbnails": _cmd_year_thumbnails,
    "locate-image-asset": _cmd_locate_image_asset,
    "find-by-keywords": _cmd_find_by_keywords,
    "browse-map-points": _cmd_browse_map_points,
    "resolve-ai-locations": _cmd_resolve_ai_locations,
    "discover-collections": _cmd_discover_collections,
    "catalog-stats": _cmd_catalog_stats,
    "get-asset-location": _cmd_get_asset_location,
    "set-asset-location": _cmd_set_asset_location,
    "set-asset-locations": _cmd_set_asset_locations,
    "selection-locations": _cmd_selection_locations,
    "file-location": _cmd_file_location,
    "clear-ai-location": _cmd_clear_ai_location,
    "asset-detail": _cmd_asset_detail,
    "list-pending": _cmd_list_pending,
    "confirm-match": _cmd_confirm_match,
    "reject-match": _cmd_reject_match,
    "raw-sources": _cmd_raw_sources,
    "remove-raw-source": _cmd_remove_raw_source,
    "unlink-raws": _cmd_unlink_raws,
    "undo-unlink-raws": _cmd_undo_unlink_raws,
    "rematch-raws": _cmd_rematch_raws,
    "list-repaint-history": _cmd_list_repaint_history,
    "quick-register": _cmd_quick_register,
    "get-edit-recipe": _cmd_get_edit_recipe,
    "list-edit-outputs": _cmd_list_edit_outputs,
    "gc-edit-assets": _cmd_gc_edit_assets,
    "export-assets": _cmd_export_assets,
    "verify-assets": _cmd_verify_assets,
    "relink-asset": _cmd_relink_asset,
    "relink-from-folder": _cmd_relink_from_folder,
    "collection-files": _cmd_collection_files,
    "asset-files": _cmd_asset_files,
    "relink-moved": _cmd_relink_moved,
    "list-folders": _cmd_list_folders,
    "locate-folder": _cmd_locate_folder,
    "delete-image-assets": _cmd_delete_image_assets,
    "remove-missing-assets": _cmd_remove_missing_assets,
    "raw-pairs-status": _cmd_raw_pairs_status,
    "set-raw-pairs-mode": _cmd_set_raw_pairs_mode,
    "notice-raw-pairs": _cmd_notice_raw_pairs,
    "photo-files": _cmd_photo_files,
    "catalog-source": _cmd_catalog_source,
    "catalog-roots": _cmd_catalog_roots,
    "register-roots": _cmd_register_roots,
    "forget-roots": _cmd_forget_roots,
    "summary": _cmd_summary,
    "scan-new-media": _cmd_scan_new_media,
    "changed-media": _cmd_changed_media,
    "list-collections": _cmd_list_collections,
    "reorder-collections": _cmd_reorder_collections,
    "create-collection": _cmd_create_collection,
    "move-collection": _cmd_move_collection,
    "update-collection": _cmd_update_collection,
    "delete-collection": _cmd_delete_collection,
    "collection-add-items": _cmd_collection_add_items,
    "collection-add-paths": _cmd_collection_add_paths,
    "collection-contents": _cmd_collection_contents,
    "collection-remove-items": _cmd_collection_remove_items,
    "collection-move-items": _cmd_collection_move_items,
    "collection-undo-move": _cmd_collection_undo_move,
    "set-asset-rating": _cmd_set_asset_rating,
    "set-asset-flag": _cmd_set_asset_flag,
    "set-asset-description": _cmd_set_asset_description,
    "browse-collection": _cmd_browse_collection,
    "check-sources": _cmd_check_sources,
}


# Writes that a merged RAW+JPG pair takes as one photo: the JPG's id brings
# its RAW along (db/raw_pairs.py), whoever sends it (the app, MCP).
PAIR_WRITE_COMMANDS = frozenset({
    "set-asset-rating", "set-asset-flag", "set-asset-description",
    "add-asset-tags", "remove-asset-tags",
    "collection-remove-items", "collection-move-items",
})


def _dispatch(parser, args, catalog, connection) -> int:
    handler = COMMAND_HANDLERS.get(args.command)
    if handler is None:
        parser.error(f"unsupported command: {args.command}")
        return 2
    if args.command in PAIR_WRITE_COMMANDS and isinstance(getattr(args, "asset_id", None), list):
        args.asset_id = raw_pairs.expand_ids(connection, args.asset_id)
    return handler(args, connection, catalog, parser)
