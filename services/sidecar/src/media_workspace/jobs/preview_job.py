"""The preview job: the previews that are missing, or all of them again."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..disk_space import JobSpace
from ..preview_service import PreviewService
from ..progress import ProgressCallback
from .lifecycle import _check_cancel, _run_single_phase_job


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
