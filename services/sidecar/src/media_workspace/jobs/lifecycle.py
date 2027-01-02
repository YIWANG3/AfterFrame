"""What every background job shares, whatever it does: being cancelled and
paused, how often progress is written, its place behind the app, the skeleton
of a one-phase job, and the end-to-end specs' pauses. Knows no job: each one
is a module beside this one, and local_image_job.py builds on it too."""
from __future__ import annotations

import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..db import is_cancel_requested, is_pause_requested, update_job
from ..disk_space import JobSpace
from ..progress import ProgressCallback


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


def _check_pause(connection, job_id: str) -> None:
    if is_pause_requested(connection, job_id):
        raise JobPaused(job_id)


def _as_dict(value: object) -> dict[str, Any]:
    """A JSON column read back from the jobs table, or {} when unset."""
    return dict(value) if isinstance(value, dict) else {}


def _fraction(processed: int | None, total: int | None) -> float:
    if not total:
        return 0.0
    return max(0.0, min(1.0, float(processed or 0) / float(total)))


def _phase_result(phase: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    return {"key": phase["key"], "label": phase["label"], "result": result}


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
    jobs that batch their own writes); any other error marks it failed, with
    its `result` if it has one, and re-raises.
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
        update_job(connection, job_id, status="failed", payload=payload, result=getattr(error, "result", {}), progress=0.0, error_text=str(error))
        raise


def _lower_priority() -> None:
    """Background work: the resident sidecar and the app come first."""
    nice = getattr(os, "nice", None)  # Windows has none
    if nice is not None:
        try:
            nice(5)
        except OSError:
            pass


def _e2e_delay(variable: str) -> float:
    """For the end-to-end specs only: how many seconds a job waits after each
    thing it does, from a variable in milliseconds that is unset in the app."""
    try:
        return max(0.0, float(os.environ.get(variable, "0")) / 1000)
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
