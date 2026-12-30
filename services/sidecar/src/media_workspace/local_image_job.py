"""Checkpointable local image analysis. No open transaction during inference."""
from __future__ import annotations

import sqlite3
from collections.abc import Callable
from typing import Any

# Loading it lets Pillow open the photos over 179 megapixels, also here.
from . import preview_service  # noqa: F401
from .analysis_pacing import AnalysisPacer
from .db.jobs import get_job, is_cancel_requested, is_pause_requested, update_job
from .disk_space import JobSpace
from .imaging import register_heif
from .jobs.lifecycle import JobCancelled, _check_cancel, _lower_priority, _ProgressGate


def run_local_image_job(connection: sqlite3.Connection, job_id: str, job_type: str,
                        targets: Callable[[sqlite3.Connection, dict], list[str]],
                        process: Callable[[str, bool], str | tuple[str, ...]], *, phase: str | None = None) -> dict[str, Any]:
    """`targets`: the photos to do, asked once. `process`: does one, and says
    which of the result's counts it adds to. `phase`: what the job list calls
    the work, when it isn't the job type."""
    # A fast pause/resume can leave two launches in flight. Only one can
    # claim a queued row, and a queued pause stays paused.
    with connection:
        claimed = connection.execute("""
            UPDATE jobs SET status='running', updated_at=CURRENT_TIMESTAMP
            WHERE job_id=? AND job_type=? AND status='queued'
        """, (job_id, job_type)).rowcount
    if not claimed:
        return {}
    _lower_priority()
    job: dict[str, Any] = get_job(connection, job_id) or {}
    payload = dict(job["payload"])
    result = dict(job["result"])
    space = JobSpace(connection, job_id, lambda: _check_cancel(connection, job_id))
    progress = float(job["progress"])
    phase = phase or job_type
    # What kind of run it is, said to the end: whether it is the library's or a
    # selection's, every photo again, and started by the app itself.
    kept: dict[str, Any] = {key: True for key in ("library", "force", "auto") if payload.get(key)}
    try:
        space.check_catalog()
        # Snapshot the scope once. Resuming must not silently add photos
        # newly placed in a folder or skip any of the previous selection.
        ids = targets(connection, payload)
        force = bool(payload.get("force"))
        # Don't serialize the entire selection with each progress poll.
        # It only needs to be persisted again if we pause and exit.
        payload = {**kept, "phase": phase, "phase_count": 1, "phase_index": 1}
        result["total"] = len(ids)
        update_job(connection, job_id, payload=payload, result=result)
        register_heif()
        gate = _ProgressGate()
        pacer = AnalysisPacer()
        for index in range(result.get("processed", 0), len(ids)):
            pacer.before_photo()
            if is_cancel_requested(connection, job_id):
                raise JobCancelled(job_id)
            if is_pause_requested(connection, job_id):
                with connection:
                    connection.execute("BEGIN IMMEDIATE")
                    _check_cancel(connection, job_id)
                    update_job(connection, job_id, status="paused", payload={**payload, "asset_ids": ids, "force": force},
                               result=result, progress=progress, commit=False)
                return result
            space.check_catalog()
            outcome = process(ids[index], force)
            for key in (outcome,) if isinstance(outcome, str) else outcome:
                result[key] = result.get(key, 0) + 1
            result["processed"] = index + 1
            progress = (index + 1) / len(ids)
            result["current_phase"] = {"key": phase, "result": {"total": len(ids), "processed": index + 1}}
            if gate.due(result):
                update_job(connection, job_id, result=result, progress=progress)
        _check_cancel(connection, job_id)
        status = "succeeded"
        progress = 1.0
    except JobCancelled:
        status = "cancelled"
    except Exception as exc:
        connection.rollback()
        # Expose missing modules and native loader error codes without
        # recording image paths or the text of an exception.
        error = type(exc).__name__
        if isinstance(exc, ImportError) and exc.name:
            error += f": {exc.name}"
        if code := getattr(exc, "winerror", None):
            error += f" (WinError {code})"
        update_job(connection, job_id, status="failed", payload=kept, result=result, error_text=error)
        raise
    result.pop("current_phase", None)
    update_job(connection, job_id, status=status, payload=kept, result=result, progress=progress)
    return result
