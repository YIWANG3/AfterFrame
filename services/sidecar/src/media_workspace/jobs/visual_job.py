"""The visual job: the look-alike index of the photos that aren't in it yet."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..local_image_job import run_local_image_job


def run_visual_job(
    connection, catalog_path: Path, job_id: str, *, helper_path: Path | None = None, limit: int | None = None, force: bool = False
) -> dict[str, Any]:
    """Hash and feature print for every photo whose preview has none yet
    (db/visual.py), and the look-alike group each falls into. New previews
    bring theirs as they are rendered; this is the catch-up for a library
    from before the index, and the retry for previews that could not be read.
    Paused, it keeps its list and goes on from the next photo."""
    from ..db.visual import VisualAnalyzer, list_assets_missing_visual, visual_source
    from ..visual import helper_path_from_env

    catalog = ensure_catalog(catalog_path)
    analyzer: VisualAnalyzer | None = None

    def analysis() -> VisualAnalyzer:
        nonlocal analyzer
        if analyzer is None:
            analyzer = VisualAnalyzer(connection, helper_path_from_env(helper_path))
        return analyzer

    def targets(_connection, payload: dict) -> list[str]:
        if "asset_ids" in payload:
            return payload["asset_ids"]
        rows = list_assets_missing_visual(
            connection, embedding_model=analysis().embedding_model, limit=limit, force=force or bool(payload.get("force"))
        )
        return [row["asset_id"] for row in rows]

    def process(asset_id: str, _force: bool) -> str | tuple[str, ...]:
        row = visual_source(connection, asset_id)
        if row is None:
            return "skipped"  # gone, or without its preview, since the list was made
        current = analysis()
        embedded, grouped = current.embedded, current.grouped
        read = current.analyze(asset_id, row["asset_type"], catalog.root / row["relative_path"])
        # One asset per commit, as the colours job: a write held across a
        # batch keeps the resident sidecar waiting.
        connection.commit()
        if not read:
            return "failed"
        return ("analyzed", *(["embedded"] if current.embedded > embedded else []), *(["grouped"] if current.grouped > grouped else []))

    try:
        result = run_local_image_job(connection, job_id, "visual", targets, process, phase="analyze_visual")
    finally:
        if analyzer is not None:
            analyzer.close()
    return {key: int(result.get(key, 0)) for key in ("analyzed", "embedded", "grouped", "failed", "total")}
