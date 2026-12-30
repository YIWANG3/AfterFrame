"""The watched-folder job: what landed in them while the app was closed."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ..db import get_job
from ..progress import ProgressCallback
from .lifecycle import _as_dict, _e2e_delay, _lower_priority, _run_single_phase_job


def run_watched_scan_job(connection, job_id: str) -> dict[str, Any]:
    """The catch-up on opening a catalog: which files landed in its watched
    folders while the app was closed (watched.scan_new_media), a folder at a
    time. The app imports the ones it finds.

    A job, not a sidecar request: with the folders on a network share the
    listing takes a minute and more, which no request may hold the resident
    sidecar for. As one it timed out after 30 s, every time, and the photos
    added while the app was closed never came in
    (docs/review/2026-12-05-前后台资源争用梳理.md, A1)."""
    from ..watched import scan_new_media

    job = get_job(connection, job_id) or {}
    directories = [str(entry) for entry in _as_dict(job.get("payload")).get("dirs") or [] if entry]
    _lower_priority()
    # How long the specs have it take over each folder, standing in for a
    # network share that lists slowly.
    delay = _e2e_delay("AFTERFRAME_E2E_WATCHED_FOLDER_DELAY_MS")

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
