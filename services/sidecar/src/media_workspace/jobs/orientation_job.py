"""The orientation job: the catch-up for thumbnails made before the photo's shape was kept."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..progress import ProgressCallback
from .lifecycle import _lower_priority, _run_single_phase_job


def run_orientation_job(connection, catalog_path: Path, job_id: str) -> dict[str, Any]:
    """How each photo shows (portrait / landscape / square), read off the
    thumbnails made before the shape was recorded: the one-time catch-up for
    an existing catalog. New thumbnails record theirs as they are made."""
    from ..db import list_assets_missing_display_shape, set_display_shape
    from ..preview_service import preview_shape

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
