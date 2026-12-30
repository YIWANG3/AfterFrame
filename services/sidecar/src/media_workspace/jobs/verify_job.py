"""The verify job: which of the originals are where the catalog says."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..db import get_job
from ..progress import ProgressCallback
from .lifecycle import _as_dict, _e2e_delay, _lower_priority, _run_single_phase_job


def run_verify_job(connection, catalog_path: Path, job_id: str) -> dict[str, Any]:
    """File ▸ Verify Files: every original statted and assets.exists_on_disk
    reconciled (db.maintenance.verify_assets), waiting for a slow network
    share rather than writing it off (source_presence.verify_all).

    A job, not a sidecar request: on a network share a large library takes
    half a minute and more, and as a request it held up every grid page and
    every click in the Inspector for as long
    (docs/review/2026-12-05-前后台资源争用梳理.md, B3). Nothing is written
    until every file has answered, so a cancel changes nothing."""
    from ..db.maintenance import verify_assets

    job = get_job(connection, job_id) or {}
    scope = str(_as_dict(job.get("payload")).get("scope") or "all")
    catalog = ensure_catalog(catalog_path)
    _lower_priority()
    # How long the specs have it take over each chunk of files, standing in for
    # a large library on a network share.
    delay = _e2e_delay("AFTERFRAME_E2E_VERIFY_CHUNK_DELAY_MS")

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
