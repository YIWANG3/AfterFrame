"""The colours job: the catch-up for previews made before colours were kept."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ..analysis_pacing import AnalysisPacer
from ..catalog import ensure_catalog
from ..progress import ProgressCallback
from .lifecycle import _lower_priority, _run_single_phase_job


def run_colors_job(connection, catalog_path: Path, job_id: str, *, limit: int | None = None, force: bool = False) -> dict[str, Any]:
    """Colours for every photo whose preview predates them. New previews get
    theirs as they are rendered; this is the one-time catch-up, and the
    retry for previews that could not be read."""
    from ..db.colors import analyze_asset_colors, colors_stale, list_assets_missing_colors, mark_colors_current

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
