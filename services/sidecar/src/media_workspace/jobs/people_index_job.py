"""The people scan: the faces, and with a pet model the cats and dogs, of every
photo that hasn't been read yet, then the people they group into. This is the
catalog's side of it; the processes that read the photos are people_worker.py."""
from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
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
from .people_worker import PeopleWorkerPool, people_worker_count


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


@dataclass(frozen=True)
class _ScanModel:
    """A model the workers load: its name in the catalog, and its files."""

    id: str
    version: str
    path: Path
    manifest_hash: str
    compiled_path: Path | None


def _worker_argv(worker: Path, faces: _ScanModel, pets: _ScanModel | None) -> list[str]:
    return [str(worker), "--model", str(faces.path),
            *(["--compiled-model", str(faces.compiled_path)] if faces.compiled_path else []),
            *(["--pet-model", str(pets.path)] if pets else []),
            *(["--pet-compiled-model", str(pets.compiled_path)] if pets and pets.compiled_path else []),
            "--serve"]


class _PeopleScan:
    """One people_index job under way: the photos it goes over, how far it is
    (`cursor`), and what it has counted (`stats`)."""

    def __init__(
        self, connection, job: dict[str, Any], faces: _ScanModel, pets: _ScanModel | None,
        *, pet_threshold: float | None, cluster_every: int, asset_ids: list[str] | None, limit: int | None,
    ) -> None:
        self.connection = connection
        self.job_id: str = job["job_id"]
        self.faces = faces
        self.pets = pets
        self.pet_threshold = pet_threshold
        self.cluster_every = cluster_every
        job_id = self.job_id

        # Not a method: JobSpace keeps it, and would keep this scan alive.
        def checkpoint() -> None:
            _check_cancel(connection, job_id)
            _check_pause(connection, job_id)

        self.checkpoint = checkpoint
        self.space = JobSpace(connection, job_id, checkpoint)
        prior_payload = _as_dict(job.get("payload"))
        self.force = bool(prior_payload.get("force"))
        self.candidates = self._candidates(prior_payload.get("resolved_asset_ids"), asset_ids, limit)
        total = len(self.candidates)
        # Where the job's last run got to: the first photo not done yet, and
        # those done past it.
        resumed = _as_dict(job.get("resume_cursor"))
        offset = int(resumed.get("offset", 0) or 0)
        if offset < 0 or offset > total:
            offset = 0
        self.done: set[int] = {
            int(position) for position in (resumed.get("done") or [])
            if isinstance(position, int) and offset < position < total
        }
        self.cursor: dict[str, Any] = {"offset": offset, "total": total}
        self.next_position = offset
        self.analyzed_since_cluster = 0
        self.payload: dict[str, Any] = {
            **prior_payload,
            "model_id": faces.id,
            "model_version": faces.version,
            "model_path": str(faces.path.resolve()),
            "manifest_hash": faces.manifest_hash,
            **({
                "pet_model_id": pets.id,
                "pet_model_version": pets.version,
                "pet_model_path": str(pets.path.resolve()),
                "pet_manifest_hash": pets.manifest_hash,
                "pet_threshold": pet_threshold,
            } if pets else {}),
            "resolved_asset_ids": [str(candidate["asset_id"]) for candidate in self.candidates],
            "phase": "people_pets_index" if pets else "people_index",
            "phase_label": "Analyze People and Pets" if pets else "Analyze People",
            "phase_index": 1,
            "phase_count": 2,
        }
        prior_result = _as_dict(job.get("result"))
        self.stats: dict[str, Any] = {
            "processed": max(int(prior_result.get("processed", 0) or 0), offset + len(self.done)),
            "total": total,
            "analyzed": int(prior_result.get("analyzed", 0) or 0),
            "skipped": int(prior_result.get("skipped", 0) or 0),
            "faces": int(prior_result.get("faces", 0) or 0),
            "failed": int(prior_result.get("failed", 0) or 0),
            **({"pets": int(prior_result.get("pets", 0) or 0)} if pets else {}),
        }

    def _candidates(self, stored_scope: object, asset_ids: list[str] | None, limit: int | None) -> list[dict[str, Any]]:
        """The photos to go over. A resumed job keeps those it began with."""
        requested_ids = [str(asset_id) for asset_id in asset_ids] if asset_ids is not None else None
        if isinstance(stored_scope, list):
            requested_ids = [str(asset_id) for asset_id in stored_scope]
            limit = None
        faces, pets = self.faces, self.pets
        upsert_face_model(
            self.connection,
            model_id=faces.id,
            model_version=faces.version,
            kind="arcface",
            manifest_hash=faces.manifest_hash,
            commit=False,
        )
        if pets:
            upsert_face_model(
                self.connection,
                model_id=pets.id,
                model_version=pets.version,
                kind="pet",
                manifest_hash=pets.manifest_hash,
                commit=False,
            )
        return list_people_index_candidates(
            self.connection,
            model_id=faces.id,
            model_version=faces.version,
            asset_ids=requested_ids,
            limit=limit,
            pet_model_id=pets.id if pets else None,
            pet_model_version=pets.version if pets else None,
        )

    def begin(self) -> None:
        offset, total = self.cursor["offset"], len(self.candidates)
        update_job(
            self.connection,
            self.job_id,
            status="running",
            payload=self.payload,
            result={**self.stats, "current_phase": {"status": "running"}},
            progress=_fraction(offset + len(self.done), total),
            resume_cursor={"offset": offset, "total": total, **({"done": sorted(self.done)} if self.done else {})},
            pause_requested=False,
            increment_attempt=True,
            error_text=None,
        )

    # Phase 1: every photo read once.

    def analyze(self, pool: PeopleWorkerPool) -> None:
        """Send the photos out and write what comes back. A pause request found
        when the next photo is taken raises JobPaused once the photos already
        sent are written."""
        pausing = False
        while True:
            # Keep every worker busy, one photo each. A photo is taken (and
            # the cancel and pause checked) only when a worker is free for
            # it, and a worker is started only for a photo that needs one.
            while not pausing and pool.has_room():
                try:
                    photo = self.next_photo()
                except JobPaused:
                    pausing = True  # let the photos already sent finish
                    break
                if photo is None:
                    break
                pool.send(photo, photo["request"])
            if pool.in_flight == 0:
                break
            answered = pool.answer()
            if answered is not None:
                self.record(*answered)
        if pausing:
            raise JobPaused()

    def next_photo(self) -> dict[str, Any] | None:
        """The next photo for a worker, completing on the way the ones the
        stat gate skips; None when there are no more. Raises on a cancel or
        pause request, before taking the photo it was asked at."""
        while self.next_position < len(self.candidates):
            position = self.next_position
            # Done already: before the resume point, or among those after it.
            if position < self.cursor["offset"] or position in self.done:
                self.next_position += 1
                continue
            self.checkpoint()
            self.space.check_catalog()
            self.next_position += 1
            candidate = self.candidates[position]
            known_hash = candidate.get("input_hash") if candidate.get("index_status") == "indexed" and not self.force else None
            known_pet_hash = candidate.get("pet_input_hash") if candidate.get("pet_index_status") == "indexed" and not self.force else None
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
            pets_unchanged = bool(self.pets) and _index_unchanged(
                file_stat, known_pet_hash, candidate.get("pet_file_size"), candidate.get("pet_file_mtime")
            )
            if faces_unchanged and (not self.pets or pets_unchanged):
                self.stats["skipped"] = int(self.stats["skipped"]) + 1
                self.complete(position)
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
                    **({"known_pet_input_hash": known_pet_hash} if self.pets and known_pet_hash else {}),
                },
            }
        return None

    def complete(self, position: int) -> None:
        """Photo `position` is done (committed or skipped): the resume point
        is the first one that isn't."""
        self.done.add(position)
        first = self.cursor["offset"]
        while first in self.done:
            self.done.discard(first)
            first += 1
        total = len(self.candidates)
        self.cursor = {"offset": first, "total": total, **({"done": sorted(self.done)} if self.done else {})}
        self.stats["processed"] = first + len(self.done)
        update_job(
            self.connection,
            self.job_id,
            payload=self.payload,
            result={**self.stats, "current_phase": {"status": "running"}},
            progress=self._progress(),
            resume_cursor=self.cursor,
            error_text=None,
        )

    def record(self, photo: dict[str, Any], response: dict[str, Any]) -> None:
        """Write one worker's answer for one photo."""
        asset_id = str(photo["candidate"]["asset_id"])
        if str(response.get("id", "")) != asset_id:
            raise RuntimeError("People Worker returned a response for an unexpected asset")
        if not response.get("ok"):
            self._record_failure(asset_id, self.faces, str(response.get("error") or "People Worker failed"), commit=True)
            self.stats["failed"] = int(self.stats["failed"]) + 1
            self.complete(photo["position"])
            return
        input_hash = response.get("input_hash")
        if not isinstance(input_hash, str) or not input_hash:
            raise RuntimeError("People Worker returned no input_hash")
        faces_analyzed = self._record_faces(photo, response, asset_id, input_hash)
        pets_analyzed = self.pets is not None and self._record_pets(self.pets, photo, response, asset_id, input_hash)
        if faces_analyzed or pets_analyzed:
            self.stats["analyzed"] = int(self.stats["analyzed"]) + 1
            self.analyzed_since_cluster += 1
        else:
            self.stats["skipped"] = int(self.stats["skipped"]) + 1
        self.connection.commit()
        self.complete(photo["position"])
        # Long scans should surface people progressively, not only at
        # the end: re-cluster periodically so candidates appear on the
        # wall while the scan is still running.
        if self.cluster_every > 0 and self.analyzed_since_cluster >= self.cluster_every:
            interim = self._cluster_faces(self.checkpoint)
            interim_pets = self._cluster_pets(self.checkpoint)
            self.connection.commit()
            self.stats["groups"] = interim["groups"]
            if interim_pets is not None:
                self.stats["pet_groups"] = interim_pets["groups"]
            self.analyzed_since_cluster = 0

    def _record_faces(self, photo: dict[str, Any], response: dict[str, Any], asset_id: str, input_hash: str) -> bool:
        """Whether they were analyzed, not skipped as unchanged."""
        file_stat, model = photo["file_stat"], self.faces
        if photo["faces_unchanged"] or response.get("skipped"):
            _refresh_index_stat(self.connection, file_stat, asset_id, model.id, model.version)
            return False
        faces = response.get("faces")
        if not isinstance(faces, list):
            raise RuntimeError("People Worker returned an invalid faces payload")
        replace_asset_faces(
            self.connection,
            asset_id=asset_id,
            model_id=model.id,
            model_version=model.version,
            input_hash=input_hash,
            faces=faces,
            file_size=file_stat.st_size if file_stat is not None else None,
            file_mtime=file_stat.st_mtime if file_stat is not None else None,
            commit=False,
        )
        self.stats["faces"] = int(self.stats["faces"]) + len(faces)
        return True

    def _record_pets(self, model: _ScanModel, photo: dict[str, Any], response: dict[str, Any], asset_id: str, input_hash: str) -> bool:
        """Whether they were analyzed, not skipped as unchanged or failed."""
        file_stat, animals = photo["file_stat"], response.get("animals")
        if photo["pets_unchanged"] or response.get("animals_skipped"):
            _refresh_index_stat(self.connection, file_stat, asset_id, model.id, model.version)
            return False
        if not isinstance(animals, list):
            # The pet half failed while the faces came back: record
            # it for the pet model only, so the next scan retries.
            self._record_failure(asset_id, model, str(response.get("animals_error") or "People Worker returned no animals"), commit=False)
            return False
        replace_asset_faces(
            self.connection,
            asset_id=asset_id,
            model_id=model.id,
            model_version=model.version,
            input_hash=input_hash,
            faces=animals,
            file_size=file_stat.st_size if file_stat is not None else None,
            file_mtime=file_stat.st_mtime if file_stat is not None else None,
            pets=True,
            commit=False,
        )
        self.stats["pets"] = int(self.stats.get("pets", 0)) + len(animals)
        return True

    def _record_failure(self, asset_id: str, model: _ScanModel, error_text: str, *, commit: bool) -> None:
        upsert_people_asset_index(
            self.connection,
            asset_id=asset_id,
            model_id=model.id,
            model_version=model.version,
            input_hash=None,
            status="failed",
            face_count=0,
            error_text=error_text,
            commit=commit,
        )

    # Phase 2: the people and pets they are.

    def _cluster_faces(self, checkpoint: Callable[[], None] | None) -> dict[str, int]:
        return rebuild_candidate_groups(
            self.connection,
            model_id=self.faces.id,
            model_version=self.faces.version,
            checkpoint=checkpoint,
            commit=False,
        )

    def _cluster_pets(self, checkpoint: Callable[[], None] | None) -> dict[str, int] | None:
        if not self.pets:
            return None
        return rebuild_candidate_groups(
            self.connection,
            model_id=self.pets.id,
            model_version=self.pets.version,
            threshold=self.pet_threshold if self.pet_threshold is not None else PET_CLUSTER_THRESHOLD,
            checkpoint=checkpoint,
            commit=False,
        )

    def cluster_and_finish(self, resume_cursor: dict[str, Any]) -> dict[str, Any]:
        """Group the faces into candidates, then mark the job done."""
        clustering_payload = {
            **self.payload,
            "phase": "people_pets_cluster" if self.pets else "people_cluster",
            "phase_label": "Build People and Pet Candidates" if self.pets else "Build People Candidates",
            "phase_index": 2,
            "phase_count": 2,
        }
        update_job(
            self.connection,
            self.job_id,
            payload=clustering_payload,
            result={**self.stats, "current_phase": {"status": "running"}},
            progress=0.92,
        )
        grouping = self._cluster_faces(self.checkpoint)
        pet_grouping = self._cluster_pets(self.checkpoint)
        self.connection.commit()
        final = {
            **self.stats,
            "groups": grouping["groups"],
            "group_members": grouping["members"],
            **({"pet_groups": pet_grouping["groups"]} if pet_grouping is not None else {}),
            "current_phase": None,
        }
        update_job(
            self.connection,
            self.job_id,
            status="succeeded",
            payload={**clustering_payload, "phase": None, "phase_label": None},
            result=final,
            progress=1.0,
            resume_cursor=resume_cursor,
            error_text=None,
        )
        return final

    # The other ways it ends.

    def _progress(self) -> float:
        return _fraction(int(self.stats["processed"]), len(self.candidates))

    def pause(self) -> dict[str, Any]:
        final = {**self.stats, "paused": True, "current_phase": {"status": "paused"}}
        update_job(
            self.connection,
            self.job_id,
            status="paused",
            payload=self.payload,
            result=final,
            progress=self._progress(),
            resume_cursor=self.cursor,
            error_text=None,
        )
        return final

    def cancel(self) -> dict[str, Any]:
        if self.force and self.analyzed_since_cluster:
            # The photos done again have new faces, out of the unnamed people
            # they were in. Nothing else would group them: a later scan has
            # no photo left to analyze that would say so.
            self._cluster_faces(None)
            self._cluster_pets(None)
            self.connection.commit()
        final = _mark_cancelled(
            self.connection,
            self.job_id,
            self.payload,
            result={**self.stats, "resume_cursor": self.cursor},
            progress=self._progress(),
        )
        update_job(self.connection, self.job_id, resume_cursor=self.cursor)
        return final

    def fail(self, error: Exception) -> None:
        update_job(
            self.connection,
            self.job_id,
            status="failed",
            payload=self.payload,
            result={**self.stats, "current_phase": None},
            progress=self._progress(),
            resume_cursor=self.cursor,
            error_text=str(error),
        )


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
    faces = _ScanModel(model_id, model_version, model_path, manifest_hash, compiled_model_path)
    pets = None
    if pet_model_id and pet_model_version and pet_model_path and pet_manifest_hash:
        if not pet_model_path.exists():
            raise FileNotFoundError(f"Pet model is missing: {pet_model_path}")
        pets = _ScanModel(pet_model_id, pet_model_version, pet_model_path, pet_manifest_hash, pet_compiled_model_path)

    scan = _PeopleScan(
        connection, job, faces, pets,
        pet_threshold=pet_threshold, cluster_every=cluster_every, asset_ids=asset_ids, limit=limit,
    )
    scan.begin()
    if not scan.candidates:
        return scan.cluster_and_finish({"offset": 0, "total": 0})

    pool = PeopleWorkerPool(_worker_argv(resolved_worker, faces, pets), max(1, workers or people_worker_count()))
    try:
        scan.analyze(pool)
        return scan.cluster_and_finish(scan.cursor)
    except JobPaused:
        return scan.pause()
    except JobCancelled:
        return scan.cancel()
    except Exception as error:
        scan.fail(error)
        raise
    finally:
        pool.close()
