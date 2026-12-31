"""The enrichment job: the full metadata of the RAWs that were only indexed for matching."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..progress import ProgressCallback
from ..scanner import enrich_raw_assets
from .lifecycle import _run_single_phase_job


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
