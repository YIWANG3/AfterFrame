"""The import job: index the RAW sources, index the photos and match them, make
their previews."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..config import Thresholds
from ..db import (
    attach_asset_to_resource_set,
    get_job,
    list_assets_for_preview,
    list_image_assets_missing_resource_set,
    update_job,
)
from ..disk_space import JobSpace
from ..preview_service import PreviewService
from ..reverse_lookup import ImportSources, ImportSourceUnavailable, resolve_image_batch
from ..scanner import scan_raw_directory
from ..source_presence import folder_is_gone
from .lifecycle import (
    JobCancelled,
    _as_dict,
    _check_cancel,
    _e2e_delay,
    _e2e_held,
    _e2e_hold,
    _e2e_hold_file,
    _e2e_pace,
    _fraction,
    _mark_cancelled,
    _phase_result,
    _ProgressGate,
)

_HD_PHASE = {"key": "generate_previews_hd", "label": "Generate HD Previews", "progress": 1.0}


def _build_import_phases(
    mode: str, has_raw_dirs: bool, has_image_dirs: bool, generate_hd: bool = True
) -> list[dict[str, Any]]:
    # HD (2000px) previews are opt-in (Settings ▸ Library). When off we skip the
    # phase entirely — the execution loop is driven by this same list, so a
    # missing phase is both unplanned and unrun.
    if mode == "source_only":
        return [{"key": "scan_sources", "label": "Index Sources", "progress": 1.0}]
    if mode == "processed_only":
        phases: list[dict[str, Any]] = [{"key": "index_processed_media", "label": "Index Images", "progress": 0.5}]
        if has_image_dirs:
            phases.append({"key": "generate_previews", "label": "Generate Previews", "progress": 0.75})
            if generate_hd:
                phases.append(dict(_HD_PHASE))
        return phases
    if mode == "processed_with_sources":
        phases = [{"key": "match_processed_media", "label": "Match with RAW", "progress": 0.5}]
        if has_image_dirs:
            phases.append({"key": "generate_previews", "label": "Generate Previews", "progress": 0.75})
            if generate_hd:
                phases.append(dict(_HD_PHASE))
        return phases
    if mode == "source_with_media":
        phases = [{"key": "scan_sources", "label": "Index Sources", "progress": 1 / 4}]
        if has_image_dirs:
            phases.append({"key": "match_processed_media", "label": "Match with RAW", "progress": 2 / 4})
            phases.append({"key": "generate_previews", "label": "Generate Previews", "progress": 3 / 4})
            if generate_hd:
                phases.append(dict(_HD_PHASE))
        return phases
    phases = []
    if has_raw_dirs:
        phases.append({"key": "scan_sources", "label": "Index Sources", "progress": 1 / 4})
    if has_image_dirs:
        phases.append({"key": "match_processed_media", "label": "Match with RAW", "progress": 2 / 4 if has_raw_dirs else 0.5})
        phases.append({"key": "generate_previews", "label": "Generate Previews", "progress": 3 / 4 if has_raw_dirs else 0.75})
        if generate_hd:
            phases.append(dict(_HD_PHASE))
    return phases


def _import_root_path(path: Path) -> str:
    # Follow-ups match these roots against assets.canonical_path. A dropped
    # share can fail resolution before we even start walking the other roots.
    try:
        return str(path.resolve())
    except OSError:
        return str(path.absolute())


def _scan_fraction(update: dict[str, int | str]) -> float:
    discovered = int(update.get("discovered", 0) or 0)
    processed = int(update.get("processed", 0) or 0)
    if discovered <= 0:
        return 0.0
    return max(0.0, min(0.99, float(processed) / float(discovered)))


def run_import_job(
    connection,
    catalog_path: Path,
    job_id: str,
    raw_dirs: list[Path],
    image_dirs: list[Path],
    mode: str = "combined",
    generate_hd: bool = True,
    analyze_colors: bool = True,
    respect_tombstones: bool = False,
    persist_roots: bool = True,
    rescan: str | None = None,
) -> dict[str, Any]:
    """`rescan`: which folders are the library's own, gone over again, rather
    than picked for this import (resolve_image_batch): "images" (Add RAW
    Sources matches the photos already here) or "all" (Run Import)."""
    thresholds = Thresholds()
    phase_results: list[dict[str, Any]] = []
    changed_paths: list[Path] = []
    batched_thumbnails = False
    # What the import's batches made, for the thumbnail phase's totals.
    batch_preview_results: list[dict[str, Any]] = []
    raw_sources = ImportSources()
    image_sources = ImportSources()

    def summary() -> dict[str, Any]:
        result: dict[str, Any] = {"phase_results": phase_results, "current_phase": None}
        failed = raw_sources.failed + image_sources.failed
        if failed:
            result["failed_sources"] = list(dict.fromkeys(str(p) for p in failed))
        return result

    phases = _build_import_phases(mode, bool(raw_dirs), bool(image_dirs), generate_hd)
    if not phases:
        result: dict[str, Any] = {"phase_results": [], "current_phase": None}
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={
                "raw_dirs": [_import_root_path(path) for path in raw_dirs],
                "image_dirs": [_import_root_path(path) for path in image_dirs],
                "mode": mode,
                "phase": None,
                "phase_label": None,
                "phase_index": 0,
                "phase_count": 0,
            },
            result=result,
            progress=1.0,
            error_text=None,
        )
        return result
    # The app captured this receipt when the import was requested, possibly
    # before it was queued. Later opt-ins never apply to an older request.
    grant = _as_dict((get_job(connection, job_id) or {}).get("payload")).get("annotation_grant")
    payload = {
        **({"annotation_grant": grant} if grant else {}),
        "raw_dirs": [_import_root_path(path) for path in raw_dirs],
        "image_dirs": [_import_root_path(path) for path in image_dirs],
        "mode": mode,
        "phase": phases[0]["key"],
        "phase_label": phases[0]["label"],
        "phase_index": 1,
        "phase_count": len(phases),
    }
    update_job(connection, job_id, status="running", payload=payload, progress=0.0)

    # A second writer can create photos under the same root in the same
    # second. For automatic sends, record only inserts on this connection.
    # The temporary trigger leaves the catalog schema untouched. An
    # interrupted job without a final ID list is never eligible to send.
    tracking_inserts = False

    def final_payload() -> dict[str, Any]:
        if not tracking_inserts:
            return payload
        ids = [row[0] for row in connection.execute("SELECT asset_id FROM temp.annotation_import_ids")]
        return {**payload, "annotation_ids": ids}

    try:
        if grant:
            connection.execute("CREATE TEMP TABLE annotation_import_ids (asset_id TEXT PRIMARY KEY)")
            connection.execute("""
                CREATE TEMP TRIGGER annotation_imported AFTER INSERT ON main.assets BEGIN
                    INSERT OR IGNORE INTO annotation_import_ids VALUES (new.asset_id);
                END
            """)
            tracking_inserts = True
        space = JobSpace(connection, job_id, lambda: _check_cancel(connection, job_id))
        space.check_catalog()
        phase_cursor = 0

        if raw_dirs:
            scan_phase = phases[phase_cursor]
            if scan_phase["key"] == "scan_sources":
                scan_totals: dict[str, Any] = {
                    "indexed": 0,
                    "skipped": 0,
                    "unchanged": 0,
                    "forced": 0,
                    "processed": 0,
                    "discovered": 0,
                    "total": 0,
                }

                scan_gate = _ProgressGate()
                last_scan: dict[str, Any] = {}

                def scan_progress(update: dict[str, int | str]) -> None:
                    nonlocal last_scan
                    last_scan = update
                    _check_cancel(connection, job_id)
                    if not scan_gate.due(update):
                        return
                    overall_processed = int(scan_totals["processed"]) + int(update.get("processed", 0) or 0)
                    overall_discovered = int(scan_totals["discovered"]) + int(update.get("discovered", 0) or 0)
                    phase_result = {
                        **scan_totals,
                        **update,
                        "processed": overall_processed,
                        "discovered": overall_discovered,
                        "total": overall_discovered,
                    }
                    update_job(
                        connection,
                        job_id,
                        payload=payload,
                        result={
                            "phase_results": phase_results,
                            "current_phase": _phase_result(scan_phase, phase_result),
                        },
                        progress=(phase_cursor + _scan_fraction(phase_result)) / len(phases),
                        commit=True,
                    )
                    space.check_catalog()

                for raw_dir in raw_dirs:
                    if not os.path.exists(raw_dir):
                        if not (respect_tombstones or (rescan == "all" and folder_is_gone(raw_dir))):
                            raw_sources.failed.append(raw_dir)
                        continue
                    last_scan = {}
                    try:
                        result = scan_raw_directory(
                            connection,
                            raw_dir,
                            workers=8,
                            fingerprint_mode="head-only",
                            metadata_profile="matcher",
                            progress_callback=scan_progress,
                        )
                    except OSError as error:
                        if not (error.filename and Path(error.filename).is_relative_to(raw_dir)):
                            raise
                        raw_sources.failed.append(raw_dir)
                        result = last_scan
                    else:
                        raw_sources.completed.append(raw_dir)
                    for key in ("indexed", "skipped", "unchanged", "forced", "processed"):
                        scan_totals[key] = int(scan_totals.get(key, 0)) + int(result.get(key, 0))
                    scan_totals["discovered"] = int(scan_totals.get("discovered", 0)) + int(result.get("discovered", 0))
                    scan_totals["total"] = scan_totals["discovered"]
                    for key in ("workers", "fingerprint_mode", "metadata_profile"):
                        if key in result:
                            scan_totals[key] = result[key]
                phase_results.append(_phase_result(scan_phase, scan_totals))
                phase_cursor += 1

        if phase_cursor < len(phases) and phases[phase_cursor]["key"] in {"index_processed_media", "match_processed_media"}:
            resolve_phase = phases[phase_cursor]
            update_job(
                connection,
                job_id,
                payload={
                    **payload,
                    "phase": resolve_phase["key"],
                    "phase_label": resolve_phase["label"],
                    "phase_index": phase_cursor + 1,
                },
                result={"phase_results": phase_results, "current_phase": None},
                progress=(phase_cursor / len(phases)),
            )

            resolve_gate = _ProgressGate()
            file_delay = _e2e_delay("AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS")
            hold_file = _e2e_hold_file()

            def resolve_progress(update: dict[str, int | str]) -> None:
                processed = int(update.get("processed", 0) or 0)
                if processed:
                    _e2e_pace(connection, file_delay)
                _check_cancel(connection, job_id)
                # The spec waits for this count before it ejects the drive.
                held = processed > 0 and _e2e_held(connection, hold_file)
                if not (held or resolve_gate.due(update)):
                    return
                phase_fraction = _fraction(int(update.get("processed", 0)), int(update.get("total", 0)))
                update_job(
                    connection,
                    job_id,
                    payload={
                        **payload,
                        "phase": resolve_phase["key"],
                        "phase_label": resolve_phase["label"],
                        "phase_index": phase_cursor + 1,
                    },
                    result={
                        "phase_results": phase_results,
                        "current_phase": _phase_result(resolve_phase, update),
                    },
                    progress=(phase_cursor + phase_fraction) / len(phases),
                    commit=True,
                )
                if held:
                    _e2e_hold(connection, job_id, hold_file)
                space.check_catalog()

            # Each batch shows up whole: indexed, then its thumbnails (and
            # colours), before the next is indexed. The gallery refreshes
            # while an import runs, so a drive fills in batch by batch rather
            # than staying empty until every file is indexed (#130).
            batch_previews = None
            if any(phase["key"] == "generate_previews" for phase in phases):
                batch_service = PreviewService(ensure_catalog(catalog_path), space=space)

                def batch_previews(paths: list[Path], changed: list[Path]) -> None:
                    batch_preview_results.append(batch_service.generate_batch(
                        connection, kind="preview", paths=paths, force_paths=changed,
                        analyze_colors=analyze_colors,
                        progress_callback=lambda _update: _check_cancel(connection, job_id),
                        paths_are_files=True,
                    ))

            resolve_result = resolve_image_batch(
                connection,
                image_dirs,
                thresholds=thresholds,
                refresh=True,
                progress_callback=resolve_progress,
                respect_tombstones=respect_tombstones,
                persist_roots=persist_roots,
                batch_callback=batch_previews,
                # Importing a folder again reads only what changed. A photo
                # that didn't is still matched against the RAW sources, from
                # the metadata the catalog holds ("Match with RAW").
                skip_unchanged=True,
                # An automatic import silently skips already absent roots.
                require_sources=not respect_tombstones,
                sources=image_sources,
                rescan=rescan is not None,
            )
            # Empty paths means the whole catalog to the preview service.
            # Keep the original selection in the job payload for retry.
            image_dirs = image_sources.completed
            batched_thumbnails = batch_previews is not None
            changed_paths = [Path(path) for path in resolve_result.get("changed_paths", [])]
            # Create resource sets for any exports that don't have one yet
            for row in list_image_assets_missing_resource_set(connection):
                attach_asset_to_resource_set(
                    connection, str(row["asset_id"]),
                    version_kind="import", commit=False,
                )
            connection.commit()
            phase_results.append(_phase_result(resolve_phase, resolve_result))
            phase_cursor += 1

        if image_dirs and phase_cursor < len(phases) and phases[phase_cursor]["key"] == "generate_previews":
            preview_phase = phases[phase_cursor]
            update_job(
                connection,
                job_id,
                payload={
                    **payload,
                    "phase": preview_phase["key"],
                    "phase_label": preview_phase["label"],
                    "phase_index": phase_cursor + 1,
                },
                result={"phase_results": phase_results, "current_phase": None},
                progress=(phase_cursor / len(phases)),
            )

            preview_gate = _ProgressGate()

            def preview_progress(update: dict[str, int | str]) -> None:
                _check_cancel(connection, job_id)
                if not preview_gate.due(update):
                    return
                phase_fraction = _fraction(int(update.get("processed", 0)), int(update.get("total", 0)))
                update_job(
                    connection,
                    job_id,
                    payload={
                        **payload,
                        "phase": preview_phase["key"],
                        "phase_label": preview_phase["label"],
                        "phase_index": phase_cursor + 1,
                    },
                    result={
                        "phase_results": phase_results,
                        "current_phase": _phase_result(preview_phase, update),
                    },
                    progress=(phase_cursor + phase_fraction) / len(phases),
                    commit=True,
                )

            preview_service = PreviewService(ensure_catalog(catalog_path), space=space)
            # Batches already made (and re-made, when changed) their thumbnails:
            # this pass only picks up what they missed, so it skips what's ready.
            thumbnail_force_paths = [] if batched_thumbnails else changed_paths
            batch_results = [
                preview_service.generate_batch(
                    connection, kind="preview", asset_type="image",
                    progress_callback=preview_progress, paths=image_dirs,
                    force_paths=thumbnail_force_paths, analyze_colors=analyze_colors,
                ),
                # Video poster frames share the standard preview tier (no HD).
                preview_service.generate_batch(
                    connection, kind="preview", asset_type="video",
                    progress_callback=preview_progress, paths=image_dirs,
                    force_paths=thumbnail_force_paths,
                ),
                # Embedded album art shares the thumbnail cache, never the HD tier.
                preview_service.generate_batch(
                    connection, kind="preview", asset_type="audio",
                    progress_callback=preview_progress, paths=image_dirs,
                    force_paths=thumbnail_force_paths,
                ),
                # RAW: the 512 thumbnail only. Its HD tier is made when something
                # needs it (the lightbox, editor or collage asks for it), not for
                # every RAW on a drive.
                preview_service.generate_batch(
                    connection, kind="preview", asset_type="raw",
                    progress_callback=preview_progress, paths=image_dirs,
                    force_paths=thumbnail_force_paths,
                ),
            ]
            # An asset that already has an HD preview must not keep a stale one
            # (an old Lightroom export, a RAW rewritten in place). Only refresh
            # existing HD entries here; images get new ones in their own phase
            # when the HD setting is on, RAW on demand.
            hd_refresh_types = ["raw"] if generate_hd else ["image", "raw"]
            for hd_type in hd_refresh_types if changed_paths else []:
                existing_hd_paths = [
                    Path(row["canonical_path"])
                    for row in list_assets_for_preview(
                        connection,
                        asset_type=hd_type,
                        kind="preview-hd",
                        paths=changed_paths,
                    )
                    if row["existing_relative_path"] and row["existing_status"] == "ready"
                ]
                if existing_hd_paths:
                    batch_results.append(
                        preview_service.generate_batch(
                            connection,
                            kind="preview-hd",
                            asset_type=hd_type,
                            progress_callback=preview_progress,
                            paths=existing_hd_paths,
                            force_paths=existing_hd_paths,
                        )
                    )
            # Merge all batches so the phase result reflects everything
            # generated, not just the image tier.
            preview_result = {
                key: sum(int((r or {}).get(key, 0)) for r in batch_results)
                for key in ("generated", "skipped", "failed", "deferred", "total")
            }
            # The batches' thumbnails were made during indexing; this pass
            # skipped them as ready. Count them as made by this import. A
            # batch's failures were retried here, so failures are this pass's.
            made_in_batches = sum(int((r or {}).get("generated", 0)) for r in batch_preview_results)
            preview_result["generated"] += made_in_batches
            preview_result["skipped"] = max(0, preview_result["skipped"] - made_in_batches)
            phase_results.append(_phase_result(preview_phase, preview_result))
            phase_cursor += 1

        if image_dirs and phase_cursor < len(phases) and phases[phase_cursor]["key"] == "generate_previews_hd":
            preview_hd_phase = phases[phase_cursor]
            update_job(
                connection,
                job_id,
                payload={
                    **payload,
                    "phase": preview_hd_phase["key"],
                    "phase_label": preview_hd_phase["label"],
                    "phase_index": phase_cursor + 1,
                },
                result={"phase_results": phase_results, "current_phase": None},
                progress=(phase_cursor / len(phases)),
            )

            preview_hd_gate = _ProgressGate()

            def preview_hd_progress(update: dict[str, int | str]) -> None:
                _check_cancel(connection, job_id)
                if not preview_hd_gate.due(update):
                    return
                phase_fraction = _fraction(int(update.get("processed", 0)), int(update.get("total", 0)))
                update_job(
                    connection,
                    job_id,
                    payload={
                        **payload,
                        "phase": preview_hd_phase["key"],
                        "phase_label": preview_hd_phase["label"],
                        "phase_index": phase_cursor + 1,
                    },
                    result={
                        "phase_results": phase_results,
                        "current_phase": _phase_result(preview_hd_phase, update),
                    },
                    progress=(phase_cursor + phase_fraction) / len(phases),
                    commit=True,
                )

            preview_hd_result = PreviewService(ensure_catalog(catalog_path), space=space).generate_batch(
                connection,
                kind="preview-hd",
                asset_type="image",
                progress_callback=preview_hd_progress,
                paths=image_dirs,
                force_paths=changed_paths,
            )
            phase_results.append(_phase_result(preview_hd_phase, preview_hd_result))
        result = summary()
        if result.get("failed_sources"):
            if not (raw_sources.completed or image_sources.completed):
                raise ImportSourceUnavailable(result["failed_sources"][0])
            result["partial"] = True
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={
                **final_payload(),
                "phase": None,
                "phase_label": None,
                "phase_index": len(phases),
            },
            result=result,
            progress=1.0,
            error_text=None,
        )
        return result
    except JobCancelled:
        return _mark_cancelled(
            connection, job_id, final_payload(),
            result=summary(),
            progress=max(0.0, len(phase_results) / len(phases)),
        )
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=final_payload(),
            result=summary(),
            progress=max(0.0, len(phase_results) / len(phases)),
            error_text=str(error),
        )
        raise
    finally:
        if grant:
            connection.execute("DROP TRIGGER IF EXISTS temp.annotation_imported")
            connection.execute("DROP TABLE IF EXISTS temp.annotation_import_ids")
