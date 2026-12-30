from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
import time
from collections import deque
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .ai_repaint import (
    ARK_PROVIDER,
    DEFAULT_ARK_MODEL,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_JIMENG_MODEL,
    DEFAULT_OPENAI_MODEL,
    JIMENG_PROVIDER,
    OPENAI_COMPATIBLE_PROVIDER,
    OPENAI_PROVIDER,
    jimeng_credentials,
    require_writable,
    run_ark_repaint,
    run_ark_text_image,
    run_gemini_text_image,
    run_jimeng_repaint,
    run_jimeng_text_image,
    run_mock_repaint,
    run_mock_text_image,
    run_nanobanana_repaint,
    run_openai_repaint,
    run_openai_text_image,
)
from .analysis_pacing import AnalysisPacer
from .catalog import ensure_catalog
from .config import Thresholds
from .db import (
    PET_CLUSTER_THRESHOLD,
    add_collection_items,
    attach_asset_to_resource_set,
    get_job,
    is_cancel_requested,
    is_pause_requested,
    list_assets_for_preview,
    list_image_assets_missing_resource_set,
    list_people_index_candidates,
    rebuild_candidate_groups,
    replace_asset_faces,
    update_job,
    upsert_face_model,
    upsert_people_asset_index,
)
from .disk_space import JobSpace
from .preview_service import PreviewService
from .processes import no_window
from .reverse_lookup import ImportSources, ImportSourceUnavailable, resolve_image_batch
from .scanner import enrich_raw_assets, scan_raw_directory
from .source_presence import folder_is_gone


class JobCancelled(Exception):
    """Raised from a progress checkpoint when the job's cancel flag is set.

    Cancellation is cooperative: the UI sets jobs.cancel_requested, and every
    runner checks the flag at its progress callbacks (which already fire per
    batch). The runner then unwinds, marks the job 'cancelled', and exits —
    work committed so far is kept.
    """


class JobPaused(Exception):
    """Raised only at asset boundaries after a pause request is persisted."""


# A progress write commits the catalog, and with it whatever the phase has
# written since. That's cheap on a local disk. On a network volume SQLite has
# no WAL (it falls back to a rollback journal), so every commit is several
# synchronous round trips to the server, and one per file was most of an
# import's time. Progress is written at most this often, plus the first and
# last update of a phase; the cancel flag is still checked on every update.
PROGRESS_WRITE_SECONDS = 0.5


class _ProgressGate:
    def __init__(self, interval: float = PROGRESS_WRITE_SECONDS, clock: Callable[[], float] = time.monotonic):
        self._interval = interval
        self._clock = clock
        self._last: float | None = None

    def due(self, update: dict[str, Any]) -> bool:
        processed = int(update.get("processed", 0) or 0)
        total = int(update.get("total", 0) or 0)
        now = self._clock()
        final = total > 0 and processed >= total
        if self._last is not None and not final and now - self._last < self._interval:
            return False
        self._last = now
        return True


def _check_cancel(connection, job_id: str) -> None:
    if is_cancel_requested(connection, job_id):
        raise JobCancelled(job_id)


# For the end-to-end specs only: how long an import waits after each file it
# indexes (AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS, unset in the app). A spec that
# needs an import still running while it clicks around sets it, instead of
# importing thousands of files and hoping the machine is slow enough: that
# took minutes on CI and its timing differed five-fold between runners.
def _e2e_file_delay() -> float:
    try:
        return max(0.0, float(os.environ.get("AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS", "0")) / 1000)
    except ValueError:
        return 0.0


def _e2e_pace(connection, delay: float) -> None:
    # Only between files, with nothing uncommitted: a wait inside a write
    # transaction would hold the catalog's write lock, which a real import
    # never does for that long.
    if delay and not connection.in_transaction:
        time.sleep(delay)


# For the end-to-end specs only, like AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS:
# while the file AFTERFRAME_E2E_IMPORT_HOLD_FILE names is there (unset in the
# app), an import stops after each file it indexes, its count written, and
# goes on once the spec removes it. A spec that ejects a drive part way
# through a folder does it while the import waits, however long the eject
# takes: with only the delay, a slow runner's eject came after the last file.
def _e2e_hold_file() -> Path | None:
    value = os.environ.get("AFTERFRAME_E2E_IMPORT_HOLD_FILE", "")
    return Path(value) if value else None


def _e2e_held(connection, hold: Path | None) -> bool:
    # Only between files, with nothing uncommitted, as _e2e_pace.
    return hold is not None and not connection.in_transaction and hold.exists()


def _e2e_hold(connection, job_id: str, hold: Path | None) -> None:
    # A cancel still ends the import while it waits.
    while hold is not None and hold.exists():
        _check_cancel(connection, job_id)
        time.sleep(0.05)


def _check_pause(connection, job_id: str) -> None:
    if is_pause_requested(connection, job_id):
        raise JobPaused(job_id)


def _as_dict(value: object) -> dict[str, Any]:
    """A JSON column read back from the jobs table, or {} when unset."""
    return dict(value) if isinstance(value, dict) else {}


def _mark_cancelled(connection, job_id: str, payload: dict, result: dict | None = None, progress: float = 0.0) -> dict[str, Any]:
    final = {**(result or {}), "cancelled": True, "current_phase": None}
    update_job(
        connection,
        job_id,
        status="cancelled",
        payload={**payload, "phase": None, "phase_label": None},
        result=final,
        progress=progress,
        error_text=None,
    )
    return final


def _fraction(processed: int | None, total: int | None) -> float:
    if not total:
        return 0.0
    return max(0.0, min(1.0, float(processed or 0) / float(total)))


def _scan_fraction(update: dict[str, int | str]) -> float:
    discovered = int(update.get("discovered", 0) or 0)
    processed = int(update.get("processed", 0) or 0)
    if discovered <= 0:
        return 0.0
    return max(0.0, min(0.99, float(processed) / float(discovered)))


def _phase_result(phase: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    return {"key": phase["key"], "label": phase["label"], "result": result}


def _mark_people_paused(
    connection,
    job_id: str,
    payload: dict[str, Any],
    result: dict[str, Any],
    cursor: dict[str, Any],
    progress: float,
) -> dict[str, Any]:
    final = {**result, "paused": True, "current_phase": {"status": "paused"}}
    update_job(
        connection,
        job_id,
        status="paused",
        payload=payload,
        result=final,
        progress=progress,
        resume_cursor=cursor,
        error_text=None,
    )
    return final


def _drain_stderr(stream: Any, tail: deque[str]) -> None:
    # Read a worker's stderr while it runs: frameworks print there (the people
    # worker sends their stdout chatter there too), and a pipe nobody reads
    # fills up and blocks the worker mid-response. The last lines explain a crash.
    with stream:
        for line in stream:
            tail.append(line.rstrip("\n"))


def _index_unchanged(file_stat: os.stat_result | None, known_hash: object, size: object, mtime: object) -> bool:
    """An indexed file whose size and mtime are what the index recorded."""
    return bool(
        known_hash
        and file_stat is not None
        and size == file_stat.st_size
        and isinstance(mtime, (int, float))
        and abs(float(mtime) - file_stat.st_mtime) < 1e-6
    )


def _refresh_index_stat(connection, file_stat: os.stat_result | None, asset_id: str, model_id: str, model_version: str) -> None:
    """The pixel hash matched but the stat gate missed (or had no record):
    store the stat so the next scan skips this file without decoding it."""
    if file_stat is None:
        return
    connection.execute(
        """
        UPDATE people_asset_index
        SET file_size = ?, file_mtime = ?, updated_at = CURRENT_TIMESTAMP
        WHERE asset_id = ? AND model_id = ? AND model_version = ?
        """,
        (file_stat.st_size, file_stat.st_mtime, asset_id, model_id, model_version),
    )


# People workers that analyze photos at once. Each is one Core ML process
# (the model, about 125 MB on disk, is loaded in each) taking about one core:
# two ran at 1.82 times the photos a second of one (import-pipeline-redesign
# §1.3). A quarter of the cores and a worker per 6 GB, up to three: one on
# an 8 GB Mac, three on a 12-core 18 GB one. PEOPLE_WORKERS overrides it.
PEOPLE_WORKERS_MAX = 3


def people_worker_count() -> int:
    override = os.environ.get("PEOPLE_WORKERS", "").strip()
    if override.isdigit() and int(override) > 0:
        return int(override)
    sysconf = getattr(os, "sysconf", None)  # Windows has none
    try:
        memory_gb = sysconf("SC_PAGE_SIZE") * sysconf("SC_PHYS_PAGES") / 2**30 if sysconf else 8.0
    except (OSError, ValueError):
        memory_gb = 8.0
    return max(1, min(PEOPLE_WORKERS_MAX, (os.cpu_count() or 4) // 4, int(memory_gb // 6)))


class _PeopleWorker:
    """One `people-worker --serve` process: a request at a time on stdin, its
    answers read by a thread into the job's shared queue (a pipe can't be
    waited on alongside others on Windows), its stderr drained by another."""

    def __init__(self, argv: list[str], answers: queue.Queue) -> None:
        self.process = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",  # stray bytes on stderr mustn't stop the drain
            bufsize=1,
            **no_window(),
        )
        self.stderr_tail: deque[str] = deque(maxlen=50)
        self.busy: dict[str, Any] | None = None
        self._answers = answers
        self._drain = threading.Thread(target=_drain_stderr, args=(self.process.stderr, self.stderr_tail), daemon=True)
        self._drain.start()
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        stdout = self.process.stdout
        assert stdout is not None
        try:
            for line in stdout:
                self._answers.put((self, line))
        except (OSError, ValueError):
            pass
        self._answers.put((self, None))  # closed: it died, or was told to stop

    def send(self, request: dict[str, Any]) -> None:
        stdin = self.process.stdin
        assert stdin is not None
        stdin.write(json.dumps(request, separators=(",", ":")) + "\n")
        stdin.flush()

    def died(self) -> str:
        self._drain.join(timeout=5)
        return "\n".join(self.stderr_tail).strip()

    def close(self) -> None:
        worker = self.process
        if worker.stdin is not None and not worker.stdin.closed:
            try:
                worker.stdin.close()
            except OSError:
                pass
        if worker.poll() is None:
            try:
                worker.wait(timeout=1)
            except subprocess.TimeoutExpired:
                worker.terminate()
                try:
                    worker.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait(timeout=5)
        self._reader.join(timeout=1)
        if worker.stdout is not None and not worker.stdout.closed:
            worker.stdout.close()
        # The drain thread closes stderr when the worker's end closes.
        self._drain.join(timeout=1)


def run_people_index_job(
    connection,
    job_id: str,
    *,
    model_id: str,
    model_version: str,
    model_path: Path,
    manifest_hash: str,
    worker_path: Path | None = None,
    asset_ids: list[str] | None = None,
    limit: int | None = None,
    cluster_every: int = 300,
    pet_model_id: str | None = None,
    pet_model_version: str | None = None,
    pet_model_path: Path | None = None,
    pet_manifest_hash: str | None = None,
    pet_threshold: float | None = None,
    workers: int | None = None,
    compiled_model_path: Path | None = None,
    pet_compiled_model_path: Path | None = None,
) -> dict[str, Any]:
    """Run one resumable batch through the precompiled native people worker.

    The sidecar owns the child processes and all database writes. Several
    workers analyze photos at once (people_worker_count), and each result is
    committed here at an asset boundary, so a crash never leaves a partially
    written face set. Results come back out of order: the cursor is the first
    photo not done yet, plus the few after it that are ("done"), which a
    resumed job passes over. A pause lets the photos already sent finish; a
    cancel doesn't wait for them.

    With a pet model the same pass finds cats and dogs too (one decode per
    photo): they are written under the pet model's id, each half keeps its
    own index record and skips on its own, and both are clustered at the end.

    A job whose payload says `force` analyzes every photo again, also those
    that haven't changed. What the user decided about a face goes on to the
    new one in its place (db/people._carry_over_decisions).

    compiled_model_path (pet_compiled_model_path for the pet model) is where
    the workers keep the model compiled: the first compiles it there, the
    others and every later scan load it. Without one each worker compiles the
    model for itself.
    """
    job = get_job(connection, job_id)
    if not job:
        raise ValueError(f"unknown people job: {job_id}")
    if job["job_type"] != "people_index":
        raise ValueError(f"job {job_id} is not a people_index job")
    if job["status"] == "paused":
        # Paused between its launch and now (an import began: the app pauses
        # the scan for it, ../electron/pipeline.js). It runs when resumed.
        return {**_as_dict(job.get("result")), "paused": True}
    resolved_worker = worker_path or Path(os.environ.get("PEOPLE_WORKER_PATH", ""))
    if not resolved_worker or not resolved_worker.is_file():
        raise FileNotFoundError("People Worker is not available; PEOPLE_WORKER_PATH must point to the packaged binary")
    if not model_path.exists():
        raise FileNotFoundError(f"People model is missing: {model_path}")
    pets = bool(pet_model_id and pet_model_version and pet_model_path and pet_manifest_hash)
    if pets and pet_model_path is not None and not pet_model_path.exists():
        raise FileNotFoundError(f"Pet model is missing: {pet_model_path}")
    pet_id = str(pet_model_id) if pets else ""
    pet_version = str(pet_model_version) if pets else ""

    def checkpoint() -> None:
        _check_cancel(connection, job_id)
        _check_pause(connection, job_id)

    space = JobSpace(connection, job_id, checkpoint)
    prior_payload = _as_dict(job.get("payload"))
    prior_result = _as_dict(job.get("result"))
    force = bool(prior_payload.get("force"))
    stored_scope = prior_payload.get("resolved_asset_ids")
    requested_ids = [str(asset_id) for asset_id in asset_ids] if asset_ids is not None else None
    if isinstance(stored_scope, list):
        requested_ids = [str(asset_id) for asset_id in stored_scope]
        limit = None

    upsert_face_model(
        connection,
        model_id=model_id,
        model_version=model_version,
        kind="arcface",
        manifest_hash=manifest_hash,
        commit=False,
    )
    if pets:
        upsert_face_model(
            connection,
            model_id=pet_id,
            model_version=pet_version,
            kind="pet",
            manifest_hash=str(pet_manifest_hash),
            commit=False,
        )
    candidates = list_people_index_candidates(
        connection,
        model_id=model_id,
        model_version=model_version,
        asset_ids=requested_ids,
        limit=limit,
        pet_model_id=pet_id or None,
        pet_model_version=pet_version or None,
    )
    resolved_asset_ids = [str(candidate["asset_id"]) for candidate in candidates]
    cursor = _as_dict(job.get("resume_cursor"))
    offset = int(cursor.get("offset", 0) or 0)
    if offset < 0 or offset > len(candidates):
        offset = 0
    done: set[int] = {
        int(position) for position in (cursor.get("done") or [])
        if isinstance(position, int) and offset < position < len(candidates)
    }
    payload: dict[str, Any] = {
        **prior_payload,
        "model_id": model_id,
        "model_version": model_version,
        "model_path": str(model_path.resolve()),
        **({
            "pet_model_id": pet_id,
            "pet_model_version": pet_version,
            "pet_model_path": str(Path(str(pet_model_path)).resolve()),
            "pet_manifest_hash": pet_manifest_hash,
            "pet_threshold": pet_threshold,
        } if pets else {}),
        "resolved_asset_ids": resolved_asset_ids,
        "phase": "people_pets_index" if pets else "people_index",
        "phase_label": "Analyze People and Pets" if pets else "Analyze People",
        "phase_index": 1,
        "phase_count": 2,
    }
    stats: dict[str, Any] = {
        "processed": max(int(prior_result.get("processed", 0) or 0), offset + len(done)),
        "total": len(candidates),
        "analyzed": int(prior_result.get("analyzed", 0) or 0),
        "skipped": int(prior_result.get("skipped", 0) or 0),
        "faces": int(prior_result.get("faces", 0) or 0),
        "failed": int(prior_result.get("failed", 0) or 0),
        **({"pets": int(prior_result.get("pets", 0) or 0)} if pets else {}),
    }
    update_job(
        connection,
        job_id,
        status="running",
        payload=payload,
        result={**stats, "current_phase": {"status": "running"}},
        progress=_fraction(offset + len(done), len(candidates)),
        resume_cursor={"offset": offset, "total": len(candidates), **({"done": sorted(done)} if done else {})},
        pause_requested=False,
        increment_attempt=True,
        error_text=None,
    )

    def cluster_pets() -> dict[str, int] | None:
        if not pets:
            return None
        return rebuild_candidate_groups(
            connection,
            model_id=pet_id,
            model_version=pet_version,
            threshold=pet_threshold if pet_threshold is not None else PET_CLUSTER_THRESHOLD,
            checkpoint=checkpoint,
            commit=False,
        )

    def cluster_and_finish(resume_cursor: dict[str, int]) -> dict[str, Any]:
        """Phase 2: group the faces into candidates, then mark the job done."""
        clustering_payload = {
            **payload,
            "phase": "people_pets_cluster" if pets else "people_cluster",
            "phase_label": "Build People and Pet Candidates" if pets else "Build People Candidates",
            "phase_index": 2,
            "phase_count": 2,
        }
        update_job(
            connection,
            job_id,
            payload=clustering_payload,
            result={**stats, "current_phase": {"status": "running"}},
            progress=0.92,
        )
        grouping = rebuild_candidate_groups(
            connection,
            model_id=model_id,
            model_version=model_version,
            checkpoint=checkpoint,
            commit=False,
        )
        pet_grouping = cluster_pets()
        connection.commit()
        final = {
            **stats,
            "groups": grouping["groups"],
            "group_members": grouping["members"],
            **({"pet_groups": pet_grouping["groups"]} if pet_grouping is not None else {}),
            "current_phase": None,
        }
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={**clustering_payload, "phase": None, "phase_label": None},
            result=final,
            progress=1.0,
            resume_cursor=resume_cursor,
            error_text=None,
        )
        return final

    if not candidates:
        return cluster_and_finish({"offset": 0, "total": 0})

    answers: queue.Queue = queue.Queue()
    pool: list[_PeopleWorker] = []  # the live ones
    started: list[_PeopleWorker] = []  # all of them, to close
    idle: list[_PeopleWorker] = []
    worker_count = max(1, workers or people_worker_count())
    worker_argv = [str(resolved_worker), "--model", str(model_path),
                   *(["--compiled-model", str(compiled_model_path)] if compiled_model_path else []),
                   *(["--pet-model", str(pet_model_path)] if pets else []),
                   *(["--pet-compiled-model", str(pet_compiled_model_path)] if pets and pet_compiled_model_path else []),
                   "--serve"]
    active_cursor: dict[str, Any] = {"offset": offset, "total": len(candidates)}
    analyzed_since_cluster = 0
    next_position = offset

    def complete(position: int) -> None:
        """Photo `position` is done (committed or skipped): the resume point
        is the first one that isn't."""
        nonlocal active_cursor
        done.add(position)
        first = active_cursor["offset"]
        while first in done:
            done.discard(first)
            first += 1
        active_cursor = {"offset": first, "total": len(candidates), **({"done": sorted(done)} if done else {})}
        stats["processed"] = first + len(done)
        update_job(
            connection,
            job_id,
            payload=payload,
            result={**stats, "current_phase": {"status": "running"}},
            progress=_fraction(int(stats["processed"]), len(candidates)),
            resume_cursor=active_cursor,
            error_text=None,
        )

    def next_photo() -> dict[str, Any] | None:
        """The next photo for a worker, completing on the way the ones the
        stat gate skips; None when there are no more. Raises on a cancel or
        pause request, before taking the photo it was asked at."""
        nonlocal next_position
        while next_position < len(candidates):
            position = next_position
            # Done already: before the resume point, or among those after it.
            if position < active_cursor["offset"] or position in done:
                next_position += 1
                continue
            checkpoint()
            space.check_catalog()
            next_position += 1
            candidate = candidates[position]
            known_hash = candidate.get("input_hash") if candidate.get("index_status") == "indexed" and not force else None
            known_pet_hash = candidate.get("pet_input_hash") if candidate.get("pet_index_status") == "indexed" and not force else None
            # Cheap pre-decode gate: an already-indexed file with unchanged
            # size+mtime skips without a worker round trip (no decode, no pixel
            # hash). Any stat difference falls through to the worker's
            # pixel-level check, which still catches content edits that a
            # restored mtime would hide. With pets, both halves must pass.
            # A half that passes on its own keeps what it has even though the
            # photo goes to the worker for the other half: the pixel hash
            # isn't stable across macOS versions, and a drifted hash must not
            # re-detect faces (and drop them from their people) just because
            # pets were turned on.
            file_stat = None
            try:
                file_stat = os.stat(str(candidate["canonical_path"]))
            except OSError:
                pass
            faces_unchanged = _index_unchanged(file_stat, known_hash, candidate.get("file_size"), candidate.get("file_mtime"))
            pets_unchanged = pets and _index_unchanged(
                file_stat, known_pet_hash, candidate.get("pet_file_size"), candidate.get("pet_file_mtime")
            )
            if faces_unchanged and (not pets or pets_unchanged):
                stats["skipped"] = int(stats["skipped"]) + 1
                complete(position)
                continue
            return {
                "position": position,
                "candidate": candidate,
                "file_stat": file_stat,
                "faces_unchanged": faces_unchanged,
                "pets_unchanged": pets_unchanged,
                "request": {
                    "id": str(candidate["asset_id"]),
                    "asset_path": str(candidate["canonical_path"]),
                    **({"known_input_hash": known_hash} if known_hash else {}),
                    **({"known_pet_input_hash": known_pet_hash} if pets and known_pet_hash else {}),
                },
            }
        return None

    def record(photo: dict[str, Any], response: dict[str, Any]) -> None:
        """Write one worker's answer for one photo."""
        nonlocal analyzed_since_cluster
        candidate = photo["candidate"]
        file_stat = photo["file_stat"]
        if str(response.get("id", "")) != str(candidate["asset_id"]):
            raise RuntimeError("People Worker returned a response for an unexpected asset")
        if not response.get("ok"):
            upsert_people_asset_index(
                connection,
                asset_id=str(candidate["asset_id"]),
                model_id=model_id,
                model_version=model_version,
                input_hash=None,
                status="failed",
                face_count=0,
                error_text=str(response.get("error") or "People Worker failed"),
                commit=True,
            )
            stats["failed"] = int(stats["failed"]) + 1
            complete(photo["position"])
            return
        input_hash = response.get("input_hash")
        if not isinstance(input_hash, str) or not input_hash:
            raise RuntimeError("People Worker returned no input_hash")
        analyzed = False
        if photo["faces_unchanged"] or response.get("skipped"):
            _refresh_index_stat(connection, file_stat, str(candidate["asset_id"]), model_id, model_version)
        else:
            faces = response.get("faces")
            if not isinstance(faces, list):
                raise RuntimeError("People Worker returned an invalid faces payload")
            replace_asset_faces(
                connection,
                asset_id=str(candidate["asset_id"]),
                model_id=model_id,
                model_version=model_version,
                input_hash=input_hash,
                faces=faces,
                file_size=file_stat.st_size if file_stat is not None else None,
                file_mtime=file_stat.st_mtime if file_stat is not None else None,
                commit=False,
            )
            stats["faces"] = int(stats["faces"]) + len(faces)
            analyzed = True
        if pets:
            animals = response.get("animals")
            if photo["pets_unchanged"] or response.get("animals_skipped"):
                _refresh_index_stat(connection, file_stat, str(candidate["asset_id"]), pet_id, pet_version)
            elif isinstance(animals, list):
                replace_asset_faces(
                    connection,
                    asset_id=str(candidate["asset_id"]),
                    model_id=pet_id,
                    model_version=pet_version,
                    input_hash=input_hash,
                    faces=animals,
                    file_size=file_stat.st_size if file_stat is not None else None,
                    file_mtime=file_stat.st_mtime if file_stat is not None else None,
                    pets=True,
                    commit=False,
                )
                stats["pets"] = int(stats.get("pets", 0)) + len(animals)
                analyzed = True
            else:
                # The pet half failed while the faces came back: record
                # it for the pet model only, so the next scan retries.
                upsert_people_asset_index(
                    connection,
                    asset_id=str(candidate["asset_id"]),
                    model_id=pet_id,
                    model_version=pet_version,
                    input_hash=None,
                    status="failed",
                    face_count=0,
                    error_text=str(response.get("animals_error") or "People Worker returned no animals"),
                    commit=False,
                )
        if analyzed:
            stats["analyzed"] = int(stats["analyzed"]) + 1
            analyzed_since_cluster += 1
        else:
            stats["skipped"] = int(stats["skipped"]) + 1
        connection.commit()
        complete(photo["position"])
        # Long scans should surface people progressively, not only at
        # the end: re-cluster periodically so candidates appear on the
        # wall while the scan is still running.
        if cluster_every > 0 and analyzed_since_cluster >= cluster_every:
            interim = rebuild_candidate_groups(
                connection,
                model_id=model_id,
                model_version=model_version,
                checkpoint=checkpoint,
                commit=False,
            )
            interim_pets = cluster_pets()
            connection.commit()
            stats["groups"] = interim["groups"]
            if interim_pets is not None:
                stats["pet_groups"] = interim_pets["groups"]
            analyzed_since_cluster = 0

    try:
        in_flight = 0
        pausing = False
        while True:
            # Keep every worker busy, one photo each. A photo is taken (and
            # the cancel and pause checked) only when a worker is free for
            # it, and a worker is started only for a photo that needs one.
            while not pausing and (idle or len(pool) < worker_count):
                try:
                    photo = next_photo()
                except JobPaused:
                    pausing = True  # let the photos already sent finish
                    break
                if photo is None:
                    break
                if idle:
                    worker = idle.pop()
                else:
                    worker = _PeopleWorker(worker_argv, answers)
                    pool.append(worker)
                    started.append(worker)
                worker.busy = photo
                worker.send(photo["request"])
                in_flight += 1
            if in_flight == 0:
                break
            worker, line = answers.get()
            if worker.busy is None:
                # An idle worker that went away: the next photo starts another.
                if line is None and worker in pool:
                    pool.remove(worker)
                    if worker in idle:
                        idle.remove(worker)
                continue
            photo, worker.busy = worker.busy, None
            in_flight -= 1
            if line is None:
                raise RuntimeError(worker.died() or "People Worker stopped before returning a response")
            record(photo, json.loads(line))
            idle.append(worker)
        if pausing:
            raise JobPaused()
        return cluster_and_finish(active_cursor)
    except JobPaused:
        return _mark_people_paused(
            connection,
            job_id,
            payload,
            stats,
            active_cursor,
            _fraction(int(stats["processed"]), len(candidates)),
        )
    except JobCancelled:
        if force and analyzed_since_cluster:
            # The photos done again have new faces, out of the unnamed people
            # they were in. Nothing else would group them: a later scan has
            # no photo left to analyze that would say so.
            rebuild_candidate_groups(connection, model_id=model_id, model_version=model_version, commit=False)
            if pets:
                rebuild_candidate_groups(
                    connection, model_id=pet_id, model_version=pet_version,
                    threshold=pet_threshold if pet_threshold is not None else PET_CLUSTER_THRESHOLD, commit=False,
                )
            connection.commit()
        final = _mark_cancelled(
            connection,
            job_id,
            payload,
            result={**stats, "resume_cursor": active_cursor},
            progress=_fraction(int(stats["processed"]), len(candidates)),
        )
        update_job(connection, job_id, resume_cursor=active_cursor)
        return final
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=payload,
            result={**stats, "current_phase": None},
            progress=_fraction(int(stats["processed"]), len(candidates)),
            resume_cursor=active_cursor,
            error_text=str(error),
        )
        raise
    finally:
        for worker in started:
            worker.close()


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
            file_delay = _e2e_file_delay()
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


ProgressCallback = Callable[[dict[str, Any]], None]


def _run_single_phase_job(
    connection,
    job_id: str,
    *,
    phase_key: str,
    phase_label: str,
    work: Callable[[ProgressCallback], dict[str, Any]],
    payload_extra: dict[str, Any] | None = None,
    commit_on_cancel: bool = False,
    space: JobSpace | None = None,
) -> dict[str, Any]:
    """The skeleton every one-phase job shares.

    `work` gets a progress callback that checks the cancel flag and records
    `{processed, total}`-shaped updates on the job row; its return value is
    the job result. A JobCancelled raised from the callback marks the job
    cancelled (after committing the work so far when `commit_on_cancel`, for
    jobs that batch their own writes); any other error marks it failed and
    re-raises.
    """
    phase = {"key": phase_key, "label": phase_label}
    payload = {
        **(payload_extra or {}),
        "phase": phase_key,
        "phase_label": phase_label,
        "phase_index": 1,
        "phase_count": 1,
    }
    update_job(connection, job_id, status="running", payload=payload, progress=0.0)

    space = space or JobSpace(connection, job_id, lambda: _check_cancel(connection, job_id))
    gate = _ProgressGate()

    def progress(update: dict[str, Any]) -> None:
        _check_cancel(connection, job_id)
        if not gate.due(update):
            return
        update_job(
            connection,
            job_id,
            payload=payload,
            result={"current_phase": _phase_result(phase, update)},
            progress=_fraction(int(update.get("processed", 0)), int(update.get("total", 0))),
            commit=True,
        )
        space.check_catalog()

    try:
        space.check_catalog()
        result = work(progress)
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={**payload, "phase": None, "phase_label": None},
            result={**result, "current_phase": None},
            progress=1.0,
            error_text=None,
        )
        return result
    except JobCancelled:
        if commit_on_cancel:
            connection.commit()
        return _mark_cancelled(connection, job_id, payload)
    except Exception as error:
        update_job(connection, job_id, status="failed", payload=payload, result={}, progress=0.0, error_text=str(error))
        raise


def _lower_priority() -> None:
    """Background work: the resident sidecar and the app come first."""
    nice = getattr(os, "nice", None)  # Windows has none
    if nice is not None:
        try:
            nice(5)
        except OSError:
            pass


def run_enrichment_job(
    connection,
    job_id: str,
    raw_dirs: list[Path] | None = None,
) -> dict[str, Any]:
    def work(progress: ProgressCallback) -> dict[str, Any]:
        return enrich_raw_assets(
            connection,
            raw_dirs=raw_dirs or [],
            workers=8,
            fingerprint_mode="head-only",
            progress_callback=progress,
        )

    return _run_single_phase_job(
        connection, job_id, phase_key="enrich_raw", phase_label="Enrich RAW Metadata", work=work,
        payload_extra={"raw_dirs": [str(path.resolve()) for path in raw_dirs] if raw_dirs else []},
    )


def run_preview_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    kind: str = "preview",
    asset_type: str | None = "image",
    limit: int | None = None,
    force: bool = False,
    analyze_colors: bool = True,
) -> dict[str, Any]:
    space = JobSpace(connection, job_id, lambda: _check_cancel(connection, job_id))

    def work(progress: ProgressCallback) -> dict[str, Any]:
        return PreviewService(ensure_catalog(catalog_path), space=space).generate_batch(
            connection,
            kind=kind,
            asset_type=asset_type,
            limit=limit,
            force=force,
            progress_callback=progress,
            analyze_colors=analyze_colors,
        )

    return _run_single_phase_job(
        connection, job_id, phase_key="generate_previews", phase_label="Generate Previews", work=work, space=space,
        payload_extra={"kind": kind, "asset_type": asset_type, "limit": limit, "force": force},
    )


def run_colors_job(connection, catalog_path: Path, job_id: str, *, limit: int | None = None, force: bool = False) -> dict[str, Any]:
    """Colours for every photo whose preview predates them. New previews get
    theirs as they are rendered; this is the one-time catch-up, and the
    retry for previews that could not be read."""
    from .db.colors import analyze_asset_colors, colors_stale, list_assets_missing_colors, mark_colors_current

    catalog = ensure_catalog(catalog_path)
    force = force or colors_stale(connection)  # an older extraction: redo them all
    _lower_priority()

    def work(progress: ProgressCallback) -> dict[str, Any]:
        rows = list_assets_missing_colors(connection, limit=limit, force=force)
        total = len(rows)
        pacer = AnalysisPacer()
        analyzed = failed = 0
        reported_at = time.monotonic()
        for index, row in enumerate(rows, start=1):
            pacer.before_photo()
            # One asset per commit: the extraction is the cost, and a write
            # transaction held across a batch kept the resident sidecar (which
            # writes on some reads) waiting for seconds at a time.
            if analyze_asset_colors(connection, row["asset_id"], catalog.root / row["relative_path"], commit=True):
                analyzed += 1
            else:
                failed += 1
            if index == total or time.monotonic() - reported_at >= 1.0:
                reported_at = time.monotonic()
                progress({"processed": index, "total": total})
        mark_colors_current(connection)
        return {"analyzed": analyzed, "failed": failed, "total": total}

    return _run_single_phase_job(
        connection, job_id, phase_key="analyze_colors", phase_label="Analyze Colors", work=work,
        payload_extra={"limit": limit, "force": force}, commit_on_cancel=True,
    )


def run_visual_job(
    connection, catalog_path: Path, job_id: str, *, helper_path: Path | None = None, limit: int | None = None, force: bool = False
) -> dict[str, Any]:
    """Hash and feature print for every photo whose preview has none yet
    (db/visual.py), and the look-alike group each falls into. New previews
    bring theirs as they are rendered; this is the catch-up for a library
    from before the index, and the retry for previews that could not be read.
    Paused, it keeps its list and goes on from the next photo."""
    from .db.visual import VisualAnalyzer, list_assets_missing_visual, visual_source
    from .local_image_job import run_local_image_job
    from .visual import helper_path_from_env

    catalog = ensure_catalog(catalog_path)
    analyzer: VisualAnalyzer | None = None

    def analysis() -> VisualAnalyzer:
        nonlocal analyzer
        if analyzer is None:
            analyzer = VisualAnalyzer(connection, helper_path_from_env(helper_path))
        return analyzer

    def targets(_connection, payload: dict) -> list[str]:
        if "asset_ids" in payload:
            return payload["asset_ids"]
        rows = list_assets_missing_visual(
            connection, embedding_model=analysis().embedding_model, limit=limit, force=force or bool(payload.get("force"))
        )
        return [row["asset_id"] for row in rows]

    def process(asset_id: str, _force: bool) -> str | tuple[str, ...]:
        row = visual_source(connection, asset_id)
        if row is None:
            return "skipped"  # gone, or without its preview, since the list was made
        current = analysis()
        embedded, grouped = current.embedded, current.grouped
        read = current.analyze(asset_id, row["asset_type"], catalog.root / row["relative_path"])
        # One asset per commit, as the colours job: a write held across a
        # batch keeps the resident sidecar waiting.
        connection.commit()
        if not read:
            return "failed"
        return ("analyzed", *(["embedded"] if current.embedded > embedded else []), *(["grouped"] if current.grouped > grouped else []))

    try:
        result = run_local_image_job(connection, job_id, "visual", targets, process, phase="analyze_visual")
    finally:
        if analyzer is not None:
            analyzer.close()
    return {key: int(result.get(key, 0)) for key in ("analyzed", "embedded", "grouped", "failed", "total")}


def run_orientation_job(connection, catalog_path: Path, job_id: str) -> dict[str, Any]:
    """How each photo shows (portrait / landscape / square), read off the
    thumbnails made before the shape was recorded: the one-time catch-up for
    an existing catalog. New thumbnails record theirs as they are made."""
    from .db import list_assets_missing_display_shape, set_display_shape
    from .preview_service import preview_shape

    catalog = ensure_catalog(catalog_path)
    _lower_priority()

    def work(progress: ProgressCallback) -> dict[str, Any]:
        rows = list_assets_missing_display_shape(connection)
        total = len(rows)
        read = unreadable = 0
        reported_at = time.monotonic()
        for index, row in enumerate(rows, start=1):
            shape = preview_shape(catalog.root / row["relative_path"])
            set_display_shape(connection, row["asset_id"], shape, commit=False)
            if shape:
                read += 1
            else:
                unreadable += 1
            # A header read each: commit in batches, but often enough that the
            # write lock is never held long.
            if index % 200 == 0 or index == total or time.monotonic() - reported_at >= 1.0:
                connection.commit()
                reported_at = time.monotonic()
                progress({"processed": index, "total": total})
        connection.commit()
        return {"read": read, "unreadable": unreadable, "total": total}

    return _run_single_phase_job(
        connection, job_id, phase_key="read_orientation", phase_label="Read Orientation", work=work,
        commit_on_cancel=True,
    )


# For the end-to-end specs only, like AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS:
# how long the watched-folder catch-up takes over each folder, standing in for
# a network share that lists slowly.
def _e2e_folder_delay() -> float:
    try:
        return max(0.0, float(os.environ.get("AFTERFRAME_E2E_WATCHED_FOLDER_DELAY_MS", "0")) / 1000)
    except ValueError:
        return 0.0


def run_watched_scan_job(connection, job_id: str) -> dict[str, Any]:
    """The catch-up on opening a catalog: which files landed in its watched
    folders while the app was closed (watched.scan_new_media), a folder at a
    time. The app imports the ones it finds.

    A job, not a sidecar request: with the folders on a network share the
    listing takes a minute and more, which no request may hold the resident
    sidecar for. As one it timed out after 30 s, every time, and the photos
    added while the app was closed never came in
    (docs/review/2026-12-05-前后台资源争用梳理.md, A1)."""
    from .watched import scan_new_media

    job = get_job(connection, job_id) or {}
    directories = [str(entry) for entry in _as_dict(job.get("payload")).get("dirs") or [] if entry]
    _lower_priority()
    delay = _e2e_folder_delay()

    def work(progress: ProgressCallback) -> dict[str, Any]:
        progress({"processed": 0, "total": len(directories)})

        def each_folder(update: dict[str, Any]) -> None:
            if delay:
                time.sleep(delay)
            progress(update)

        return scan_new_media(connection, [Path(entry) for entry in directories], progress=each_folder)

    return _run_single_phase_job(
        connection, job_id, phase_key="check_watched_folders", phase_label="Check Watched Folders", work=work,
        payload_extra={"dirs": directories},
    )


# For the end-to-end specs only, like AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS:
# how long Verify Files takes over each chunk of files, standing in for a
# large library on a network share.
def _e2e_chunk_delay() -> float:
    try:
        return max(0.0, float(os.environ.get("AFTERFRAME_E2E_VERIFY_CHUNK_DELAY_MS", "0")) / 1000)
    except ValueError:
        return 0.0


def run_verify_job(connection, catalog_path: Path, job_id: str) -> dict[str, Any]:
    """File ▸ Verify Files: every original statted and assets.exists_on_disk
    reconciled (db.maintenance.verify_assets), waiting for a slow network
    share rather than writing it off (source_presence.verify_all).

    A job, not a sidecar request: on a network share a large library takes
    half a minute and more, and as a request it held up every grid page and
    every click in the Inspector for as long
    (docs/review/2026-12-05-前后台资源争用梳理.md, B3). Nothing is written
    until every file has answered, so a cancel changes nothing."""
    from .db.maintenance import verify_assets

    job = get_job(connection, job_id) or {}
    scope = str(_as_dict(job.get("payload")).get("scope") or "all")
    catalog = ensure_catalog(catalog_path)
    _lower_priority()
    delay = _e2e_chunk_delay()

    def work(progress: ProgressCallback) -> dict[str, Any]:
        def each_chunk(update: dict[str, Any]) -> None:
            if delay:
                time.sleep(delay)
            progress(update)

        return verify_assets(connection, scope=scope, catalog_root=catalog.root, patient=True, progress=each_chunk)

    return _run_single_phase_job(
        connection, job_id, phase_key="verify_files", phase_label="Check Files", work=work,
        payload_extra={"scope": scope},
    )


def run_annotation_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    provider: str,
    api_key: str | None,
    model: str,
    base_url: str | None = None,
    asset_type: str | None = "image",
    only_missing: bool = True,
    asset_ids: list[str] | None = None,
    collection_id: str | list[str] | None = None,
    include_descendants: bool = False,
    import_job_ids: list[str] | None = None,
    languages: list[str] | None = None,
    max_tags: int = 10,
    max_caption_chars: int = 200,
    custom_instructions: str | None = None,
    video_frame_interval: float = 0.0,
    limit: int | None = None,
    max_workers: int = 3,
    api_key_file: Path | None = None,
) -> dict[str, Any]:
    from . import annotation as _annotation
    from .db.assets import annotation_scope, list_assets_for_annotation

    catalog = ensure_catalog(catalog_path)
    approved = _as_dict((get_job(connection, job_id) or {}).get("payload")).get("approved_scope")

    def work(progress: ProgressCallback) -> dict[str, Any]:
        assets = list_assets_for_annotation(
            connection,
            asset_type=asset_type,
            only_missing=only_missing,
            asset_ids=asset_ids,
            collection_id=collection_id,
            include_descendants=include_descendants,
            import_job_ids=import_job_ids,
            limit=limit,
        )
        if approved and annotation_scope(assets) != approved:
            raise ValueError("Annotation selection changed before sending")
        return _annotation.annotate_batch(
            connection,
            catalog.root,
            assets,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            languages=languages,
            max_tags=max_tags,
            max_caption_chars=max_caption_chars,
            custom_instructions=custom_instructions,
            video_frame_interval=video_frame_interval,
            progress_callback=progress,
            max_workers=max_workers,
            api_key_file=api_key_file,
        )

    return _run_single_phase_job(
        connection, job_id, phase_key="annotate", phase_label="Annotate with AI", work=work,
        payload_extra={"kind": "annotation", "provider": provider, "model": model, "only_missing": only_missing,
                       **({"approved_scope": approved} if approved else {})},
    )


def _join_folder(connection, collection_id: str | None, asset_id: str) -> str | None:
    """Put a repaint in the folder the editor was opened from.

    The job does it rather than the editor: a repaint can finish after the
    editor is closed. A folder deleted meanwhile (or a smart collection, which
    fills itself) is skipped; the repaint is saved and registered either way.
    """
    if not collection_id:
        return None
    row = connection.execute(
        "SELECT 1 FROM collections WHERE collection_id = ? AND kind = 'manual'",
        (collection_id,),
    ).fetchone()
    if row is None:
        return None
    add_collection_items(connection, collection_id, [asset_id])
    return collection_id


def run_ai_repaint_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    provider: str,
    input_path: Path,
    output_path: Path,
    prompt: str,
    api_key: str | None = None,
    origin_path: Path | None = None,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    temperature: float | None = None,
    model: str | None = None,
    base_url: str | None = None,
    collection_id: str | None = None,
    reference_paths: list[Path] | None = None,
) -> dict[str, Any]:
    # Style references: photos whose colour and mood the result should take
    # on. They go to the provider after the photo itself (ai_repaint.py adds
    # the sentence that tells the model which image is which).
    references = [Path(p) for p in (reference_paths or [])]
    # The photo it was asked for: the app tells by it whose repaint this is. Its
    # path stays as it was given, as the app compares it with the ones it has;
    # its id comes with the queued job, there is no argument for it.
    queued = _as_dict((get_job(connection, job_id) or {}).get("payload"))
    payload = {
        "provider": provider,
        "input_path": str(input_path.resolve()),
        "output_path": str(output_path.resolve()),
        "origin_path": str(origin_path) if origin_path else None,
        "origin_asset_id": queued.get("origin_asset_id"),
        "prompt": prompt,
        "reference_paths": [str(p.resolve()) for p in references],
        "api_key_supplied": bool(api_key),
        "aspect_ratio": aspect_ratio,
        "image_size": image_size,
        "temperature": temperature,
        "phase": "generate_ai_repaint",
        "phase_label": "Generate AI Repaint",
        "phase_index": 1,
        "phase_count": 1,
    }
    update_job(connection, job_id, status="running", payload=payload, progress=0.1, result={"current_phase": {"status": "running"}}, error_text=None)
    try:
        missing = [str(p) for p in references if not p.is_file()]
        if missing:
            raise FileNotFoundError("Reference image not found: " + ", ".join(missing))
        # Beside the photo, which need not be there: it can be edited on a
        # version of it that is. Before the provider is asked, and paid.
        if not output_path.parent.is_dir():
            raise FileNotFoundError(f"The photo's folder is not there: {output_path.parent}")
        require_writable(output_path.parent)
        if provider == "mock":
            result = run_mock_repaint(
                input_path=input_path,
                output_path=output_path,
                prompt=prompt,
                reference_paths=references,
            )
        else:
            # The key arrives on argv (the app resolves it from the keychain
            # before launching the job); there is no stored copy to fall back to.
            if not api_key:
                raise ValueError(f"No API token configured for provider '{provider}'.")
            if provider == JIMENG_PROVIDER:
                ak, sk = jimeng_credentials(api_key)
                result = run_jimeng_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    access_key_id=ak,
                    secret_access_key=sk,
                    model=model or DEFAULT_JIMENG_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    scale=temperature,
                    reference_paths=references,
                )
            elif provider == ARK_PROVIDER:
                result = run_ark_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_ARK_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )
            elif provider == OPENAI_PROVIDER:
                result = run_openai_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_OPENAI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )
            elif provider == OPENAI_COMPATIBLE_PROVIDER:
                result = run_openai_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_OPENAI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    base_url=base_url or "https://api.openai.com/v1",
                    reference_paths=references,
                )
            else:
                result = run_nanobanana_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_GEMINI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )

        # Shared register pipeline (asset upsert → raw-binding inheritance →
        # resource-set attach → previews). Replaces a hand-copied version that
        # had drifted: preview failures here used to fail the whole job even
        # though the asset was already committed.
        from .derived import register_image_file

        register_payload = register_image_file(
            connection,
            ensure_catalog(catalog_path),
            Path(result.output_path),
            origin_path=origin_path,
            version_kind="ai_repaint",
        )
        asset_id = register_payload["asset_id"]
        match_status = register_payload["match_status"]
        match_score = register_payload["score"]
        joined_collection_id = _join_folder(connection, collection_id, asset_id)

        final_result = {
            "provider": result.provider,
            "model": result.model,
            "output_path": result.output_path,
            "mime_type": result.mime_type,
            "prompt": result.prompt,
            "notes": result.notes,
            "asset_id": asset_id,
            "match_status": match_status,
            "score": match_score,
            "collection_id": joined_collection_id,
            "current_phase": None,
        }
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={**payload, "phase": None, "phase_label": None},
            result=final_result,
            progress=1.0,
            error_text=None,
        )
        return final_result
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=payload,
            result={},
            progress=0.0,
            error_text=str(error),
        )
        raise


def run_text_image_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    provider: str,
    output_path: Path,
    prompt: str,
    api_key: str | None = None,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    quality: str | None = None,
    model: str | None = None,
    base_url: str | None = None,
    ref_image_path: Path | None = None,
) -> dict[str, Any]:
    """Text-to-image generation (handwriting stickers). Unlike repaint the
    output is a sticker source asset, not a photo derivative — it is NOT
    registered into the catalog."""
    payload = {
        "provider": provider,
        "output_path": str(output_path.resolve()),
        "prompt": prompt,
        "api_key_supplied": bool(api_key),
        "aspect_ratio": aspect_ratio,
        "image_size": image_size,
        "quality": quality,
        "ref_image_path": str(ref_image_path.resolve()) if ref_image_path else None,
        "phase": "generate_text_image",
        "phase_label": "Generate Text Image",
        "phase_index": 1,
        "phase_count": 1,
    }
    update_job(connection, job_id, status="running", payload=payload, progress=0.1, result={"current_phase": {"status": "running"}}, error_text=None)
    try:
        if provider == "mock":
            result = run_mock_text_image(output_path=output_path, prompt=prompt)
        else:
            # No hard key requirement here (unlike repaint): the provider
            # implementations fall back to env vars (GEMINI_API_KEY /
            # OPENAI_API_KEY / VOLC_*) — the dev-mode path — and raise their
            # own clear errors when neither source has a key.
            if provider == JIMENG_PROVIDER:
                ak, sk = jimeng_credentials(api_key)
                result = run_jimeng_text_image(
                    output_path=output_path,
                    prompt=prompt,
                    access_key_id=ak,
                    secret_access_key=sk,
                    model=model or "jimeng_seedream46_cvtob",
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    ref_image_path=ref_image_path,
                )
            elif provider == ARK_PROVIDER:
                result = run_ark_text_image(
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_ARK_MODEL,
                    aspect_ratio=aspect_ratio,
                    ref_image_path=ref_image_path,
                )
            elif provider in (OPENAI_PROVIDER, OPENAI_COMPATIBLE_PROVIDER):
                result = run_openai_text_image(
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_OPENAI_MODEL,
                    aspect_ratio=aspect_ratio,
                    quality=quality,
                    base_url=base_url or "https://api.openai.com/v1",
                    ref_image_path=ref_image_path,
                )
            else:
                result = run_gemini_text_image(
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_GEMINI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    ref_image_path=ref_image_path,
                )

        final_result = {
            "provider": result.provider,
            "model": result.model,
            "output_path": result.output_path,
            "mime_type": result.mime_type,
            "prompt": result.prompt,
            "notes": result.notes,
            "current_phase": None,
        }
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={**payload, "phase": None, "phase_label": None},
            result=final_result,
            progress=1.0,
            error_text=None,
        )
        return final_result
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=payload,
            result={},
            progress=0.0,
            error_text=str(error),
        )
        raise
