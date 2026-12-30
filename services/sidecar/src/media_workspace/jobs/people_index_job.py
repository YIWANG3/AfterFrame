"""The people scan: the faces, and with a pet model the cats and dogs, of every
photo that hasn't been read yet, then the people they group into. This is the
catalog's side of it; the processes that read the photos are people_worker.py."""
from __future__ import annotations

import json
import os
import queue
from pathlib import Path
from typing import Any

from ..db import (
    PET_CLUSTER_THRESHOLD,
    get_job,
    list_people_index_candidates,
    rebuild_candidate_groups,
    replace_asset_faces,
    update_job,
    upsert_face_model,
    upsert_people_asset_index,
)
from ..disk_space import JobSpace
from .lifecycle import JobCancelled, JobPaused, _as_dict, _check_cancel, _check_pause, _fraction, _mark_cancelled
from .people_worker import _PeopleWorker, people_worker_count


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
