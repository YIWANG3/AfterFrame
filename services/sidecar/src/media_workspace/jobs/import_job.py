"""The import job: index the RAW sources, index the photos and match them, make
their previews. run_import_job runs the phases planned for what was asked;
_ImportRun is one import under way, with a method for each phase."""
from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass, field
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
from ..progress import ProgressCallback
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


@dataclass
class _ImportRun:
    """One import under way: what was asked for, the phases planned for it, the
    phase it is at, and what the phases have found so far."""

    connection: Any
    catalog_path: Path
    job_id: str
    raw_dirs: list[Path]
    image_dirs: list[Path]  # as asked; once they are indexed, those that finished
    generate_hd: bool
    analyze_colors: bool
    respect_tombstones: bool
    persist_roots: bool
    rescan: str | None
    phases: list[dict[str, Any]]
    payload: dict[str, Any]
    space: JobSpace = field(init=False)
    phase_cursor: int = 0
    phase_results: list[dict[str, Any]] = field(default_factory=list)
    raw_sources: ImportSources = field(default_factory=ImportSources)
    image_sources: ImportSources = field(default_factory=ImportSources)
    changed_paths: list[Path] = field(default_factory=list)
    batched_thumbnails: bool = False
    # What the import's batches made, for the thumbnail phase's totals.
    batch_preview_results: list[dict[str, Any]] = field(default_factory=list)
    tracking_inserts: bool = False

    def at(self, *keys: str) -> bool:
        return self.phase_cursor < len(self.phases) and self.phase["key"] in keys

    @property
    def phase(self) -> dict[str, Any]:
        return self.phases[self.phase_cursor]

    def summary(self) -> dict[str, Any]:
        result: dict[str, Any] = {"phase_results": self.phase_results, "current_phase": None}
        failed = self.raw_sources.failed + self.image_sources.failed
        if failed:
            result["failed_sources"] = list(dict.fromkeys(str(p) for p in failed))
        return result

    def progress_when_stopped(self) -> float:
        return max(0.0, len(self.phase_results) / len(self.phases))

    def track_inserts(self) -> None:
        """A second writer can create photos under the same root in the same
        second. For automatic sends, record only inserts on this connection.
        The temporary trigger leaves the catalog schema untouched. An
        interrupted job without a final ID list is never eligible to send."""
        self.connection.execute("CREATE TEMP TABLE annotation_import_ids (asset_id TEXT PRIMARY KEY)")
        self.connection.execute("""
            CREATE TEMP TRIGGER annotation_imported AFTER INSERT ON main.assets BEGIN
                INSERT OR IGNORE INTO annotation_import_ids VALUES (new.asset_id);
            END
        """)
        self.tracking_inserts = True

    def stop_tracking_inserts(self) -> None:
        self.connection.execute("DROP TRIGGER IF EXISTS temp.annotation_imported")
        self.connection.execute("DROP TABLE IF EXISTS temp.annotation_import_ids")

    def final_payload(self) -> dict[str, Any]:
        if not self.tracking_inserts:
            return self.payload
        ids = [row[0] for row in self.connection.execute("SELECT asset_id FROM temp.annotation_import_ids")]
        return {**self.payload, "annotation_ids": ids}

    def _phase_payload(self) -> dict[str, Any]:
        return {
            **self.payload,
            "phase": self.phase["key"],
            "phase_label": self.phase["label"],
            "phase_index": self.phase_cursor + 1,
        }

    def _begin_phase(self) -> None:
        update_job(
            self.connection,
            self.job_id,
            payload=self._phase_payload(),
            result={"phase_results": self.phase_results, "current_phase": None},
            progress=(self.phase_cursor / len(self.phases)),
        )

    def _write_progress(self, update: dict[str, Any], phase_fraction: float) -> None:
        update_job(
            self.connection,
            self.job_id,
            payload=self._phase_payload(),
            result={
                "phase_results": self.phase_results,
                "current_phase": _phase_result(self.phase, update),
            },
            progress=(self.phase_cursor + phase_fraction) / len(self.phases),
            commit=True,
        )

    def _finish_phase(self, result: dict[str, Any]) -> None:
        self.phase_results.append(_phase_result(self.phase, result))
        self.phase_cursor += 1

    def scan_sources(self) -> None:
        """Index the RAW sources, for the photos to be matched against."""
        totals: dict[str, Any] = {
            "indexed": 0,
            "skipped": 0,
            "unchanged": 0,
            "forced": 0,
            "processed": 0,
            "discovered": 0,
            "total": 0,
        }
        gate = _ProgressGate()
        last_scan: dict[str, Any] = {}

        def progress(update: dict[str, Any]) -> None:
            nonlocal last_scan
            last_scan = update
            _check_cancel(self.connection, self.job_id)
            if not gate.due(update):
                return
            overall_processed = int(totals["processed"]) + int(update.get("processed", 0) or 0)
            overall_discovered = int(totals["discovered"]) + int(update.get("discovered", 0) or 0)
            overall = {
                **totals,
                **update,
                "processed": overall_processed,
                "discovered": overall_discovered,
                "total": overall_discovered,
            }
            self._write_progress(overall, _scan_fraction(overall))
            self.space.check_catalog()

        for raw_dir in self.raw_dirs:
            if not os.path.exists(raw_dir):
                if not (self.respect_tombstones or (self.rescan == "all" and folder_is_gone(raw_dir))):
                    self.raw_sources.failed.append(raw_dir)
                continue
            last_scan = {}
            try:
                result = scan_raw_directory(
                    self.connection,
                    raw_dir,
                    workers=8,
                    fingerprint_mode="head-only",
                    metadata_profile="matcher",
                    progress_callback=progress,
                )
            except OSError as error:
                if not (error.filename and Path(error.filename).is_relative_to(raw_dir)):
                    raise
                self.raw_sources.failed.append(raw_dir)
                result = last_scan
            else:
                self.raw_sources.completed.append(raw_dir)
            for key in ("indexed", "skipped", "unchanged", "forced", "processed"):
                totals[key] = int(totals.get(key, 0)) + int(result.get(key, 0))
            totals["discovered"] = int(totals.get("discovered", 0)) + int(result.get("discovered", 0))
            totals["total"] = totals["discovered"]
            for key in ("workers", "fingerprint_mode", "metadata_profile"):
                if key in result:
                    totals[key] = result[key]
        self._finish_phase(totals)

    def index_media(self) -> None:
        """Index the photos and match them with the RAW sources, a batch at a
        time with its previews."""
        self._begin_phase()
        gate = _ProgressGate()
        # How long the specs have an import wait after each file it indexes. A
        # spec that needs an import still running while it clicks around sets
        # it, instead of importing thousands of files and hoping the machine is
        # slow enough: that took minutes on CI and its timing differed
        # five-fold between runners.
        file_delay = _e2e_delay("AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS")
        hold_file = _e2e_hold_file()

        def progress(update: dict[str, Any]) -> None:
            processed = int(update.get("processed", 0) or 0)
            if processed:
                _e2e_pace(self.connection, file_delay)
            _check_cancel(self.connection, self.job_id)
            # The spec waits for this count before it ejects the drive.
            held = processed > 0 and _e2e_held(self.connection, hold_file)
            if not (held or gate.due(update)):
                return
            self._write_progress(update, _fraction(int(update.get("processed", 0)), int(update.get("total", 0))))
            if held:
                _e2e_hold(self.connection, self.job_id, hold_file)
            self.space.check_catalog()

        batch_previews = self._batch_previews()
        resolved = resolve_image_batch(
            self.connection,
            self.image_dirs,
            thresholds=Thresholds(),
            refresh=True,
            progress_callback=progress,
            respect_tombstones=self.respect_tombstones,
            persist_roots=self.persist_roots,
            batch_callback=batch_previews,
            # Importing a folder again reads only what changed. A photo
            # that didn't is still matched against the RAW sources, from
            # the metadata the catalog holds ("Match with RAW").
            skip_unchanged=True,
            # An automatic import silently skips already absent roots.
            require_sources=not self.respect_tombstones,
            sources=self.image_sources,
            rescan=self.rescan is not None,
        )
        # Empty paths means the whole catalog to the preview service.
        # Keep the original selection in the job payload for retry.
        self.image_dirs = self.image_sources.completed
        self.batched_thumbnails = batch_previews is not None
        self.changed_paths = [Path(path) for path in resolved.get("changed_paths", [])]
        # Create resource sets for any exports that don't have one yet
        for row in list_image_assets_missing_resource_set(self.connection):
            attach_asset_to_resource_set(
                self.connection, str(row["asset_id"]),
                version_kind="import", commit=False,
            )
        self.connection.commit()
        self._finish_phase(resolved)

    def _batch_previews(self) -> Callable[[list[Path], list[Path]], None] | None:
        """Each batch shows up whole: indexed, then its thumbnails (and
        colours), before the next is indexed. The gallery refreshes while an
        import runs, so a drive fills in batch by batch rather than staying
        empty until every file is indexed (#130)."""
        if not any(phase["key"] == "generate_previews" for phase in self.phases):
            return None
        service = PreviewService(ensure_catalog(self.catalog_path), space=self.space)

        def make(paths: list[Path], changed: list[Path]) -> None:
            self.batch_preview_results.append(service.generate_batch(
                self.connection, kind="preview", paths=paths, force_paths=changed,
                analyze_colors=self.analyze_colors,
                progress_callback=lambda _update: _check_cancel(self.connection, self.job_id),
                paths_are_files=True,
            ))

        return make

    def _preview_progress(self) -> ProgressCallback:
        gate = _ProgressGate()

        def progress(update: dict[str, Any]) -> None:
            _check_cancel(self.connection, self.job_id)
            if not gate.due(update):
                return
            self._write_progress(update, _fraction(int(update.get("processed", 0)), int(update.get("total", 0))))

        return progress

    def make_previews(self) -> None:
        """The thumbnails the batches missed, and again the HD previews that
        are there already and out of date."""
        self._begin_phase()
        progress = self._preview_progress()
        service = PreviewService(ensure_catalog(self.catalog_path), space=self.space)
        # Batches already made (and re-made, when changed) their thumbnails:
        # this pass only picks up what they missed, so it skips what's ready.
        force_paths = [] if self.batched_thumbnails else self.changed_paths
        results = [
            service.generate_batch(
                self.connection, kind="preview", asset_type="image",
                progress_callback=progress, paths=self.image_dirs,
                force_paths=force_paths, analyze_colors=self.analyze_colors,
            ),
            # Video poster frames share the standard preview tier (no HD).
            service.generate_batch(
                self.connection, kind="preview", asset_type="video",
                progress_callback=progress, paths=self.image_dirs,
                force_paths=force_paths,
            ),
            # Embedded album art shares the thumbnail cache, never the HD tier.
            service.generate_batch(
                self.connection, kind="preview", asset_type="audio",
                progress_callback=progress, paths=self.image_dirs,
                force_paths=force_paths,
            ),
            # RAW: the 512 thumbnail only. Its HD tier is made when something
            # needs it (the lightbox, editor or collage asks for it), not for
            # every RAW on a drive.
            service.generate_batch(
                self.connection, kind="preview", asset_type="raw",
                progress_callback=progress, paths=self.image_dirs,
                force_paths=force_paths,
            ),
            *self._refresh_hd_previews(service, progress),
        ]
        # Merge all batches so the phase result reflects everything
        # generated, not just the image tier.
        merged = {
            key: sum(int((r or {}).get(key, 0)) for r in results)
            for key in ("generated", "skipped", "failed", "deferred", "total")
        }
        # The batches' thumbnails were made during indexing; this pass
        # skipped them as ready. Count them as made by this import. A
        # batch's failures were retried here, so failures are this pass's.
        made_in_batches = sum(int((r or {}).get("generated", 0)) for r in self.batch_preview_results)
        merged["generated"] += made_in_batches
        merged["skipped"] = max(0, merged["skipped"] - made_in_batches)
        self._finish_phase(merged)

    def _refresh_hd_previews(self, service: PreviewService, progress: ProgressCallback) -> list[dict[str, Any]]:
        """An asset that already has an HD preview must not keep a stale one
        (an old Lightroom export, a RAW rewritten in place). Only refresh
        existing HD entries here; images get new ones in their own phase
        when the HD setting is on, RAW on demand."""
        results = []
        hd_refresh_types = ["raw"] if self.generate_hd else ["image", "raw"]
        for hd_type in hd_refresh_types if self.changed_paths else []:
            existing_hd_paths = [
                Path(row["canonical_path"])
                for row in list_assets_for_preview(
                    self.connection,
                    asset_type=hd_type,
                    kind="preview-hd",
                    paths=self.changed_paths,
                )
                if row["existing_relative_path"] and row["existing_status"] == "ready"
            ]
            if existing_hd_paths:
                results.append(
                    service.generate_batch(
                        self.connection,
                        kind="preview-hd",
                        asset_type=hd_type,
                        progress_callback=progress,
                        paths=existing_hd_paths,
                        force_paths=existing_hd_paths,
                    )
                )
        return results

    def make_hd_previews(self) -> None:
        self._begin_phase()
        self._finish_phase(PreviewService(ensure_catalog(self.catalog_path), space=self.space).generate_batch(
            self.connection,
            kind="preview-hd",
            asset_type="image",
            progress_callback=self._preview_progress(),
            paths=self.image_dirs,
            force_paths=self.changed_paths,
        ))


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

    run = _ImportRun(
        connection, catalog_path, job_id, raw_dirs, image_dirs,
        generate_hd=generate_hd, analyze_colors=analyze_colors, respect_tombstones=respect_tombstones,
        persist_roots=persist_roots, rescan=rescan, phases=phases, payload=payload,
    )
    try:
        if grant:
            run.track_inserts()
        run.space = JobSpace(connection, job_id, lambda: _check_cancel(connection, job_id))
        run.space.check_catalog()
        if raw_dirs and run.at("scan_sources"):
            run.scan_sources()
        if run.at("index_processed_media", "match_processed_media"):
            run.index_media()
        # From here on only the folders that finished indexing count.
        if run.image_dirs and run.at("generate_previews"):
            run.make_previews()
        if run.image_dirs and run.at("generate_previews_hd"):
            run.make_hd_previews()
        result = run.summary()
        if result.get("failed_sources"):
            if not (run.raw_sources.completed or run.image_sources.completed):
                raise ImportSourceUnavailable(result["failed_sources"][0])
            result["partial"] = True
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={
                **run.final_payload(),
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
            connection, job_id, run.final_payload(),
            result=run.summary(),
            progress=run.progress_when_stopped(),
        )
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=run.final_payload(),
            result=run.summary(),
            progress=run.progress_when_stopped(),
            error_text=str(error),
        )
        raise
    finally:
        if grant:
            run.stop_tracking_inserts()
