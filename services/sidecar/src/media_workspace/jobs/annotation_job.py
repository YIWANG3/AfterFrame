"""The annotation job: descriptions and tags for photos, from the AI service that was chosen."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..catalog import ensure_catalog
from ..db import get_job
from ..progress import ProgressCallback
from .lifecycle import _as_dict, _run_single_phase_job


def run_annotation_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    provider: str,
    api_key: str | None,
    model: str,
    base_url: str | None = None,
    asset_type: str | None = "image",
    only_missing: bool = True,
    asset_ids: list[str] | None = None,
    collection_id: str | list[str] | None = None,
    include_descendants: bool = False,
    import_job_ids: list[str] | None = None,
    languages: list[str] | None = None,
    max_tags: int = 10,
    max_caption_chars: int = 200,
    custom_instructions: str | None = None,
    video_frame_interval: float = 0.0,
    limit: int | None = None,
    max_workers: int = 3,
    api_key_file: Path | None = None,
) -> dict[str, Any]:
    from .. import annotation as _annotation
    from ..db.assets import annotation_scope, list_assets_for_annotation

    catalog = ensure_catalog(catalog_path)
    approved = _as_dict((get_job(connection, job_id) or {}).get("payload")).get("approved_scope")

    def work(progress: ProgressCallback) -> dict[str, Any]:
        assets = list_assets_for_annotation(
            connection,
            asset_type=asset_type,
            only_missing=only_missing,
            asset_ids=asset_ids,
            collection_id=collection_id,
            include_descendants=include_descendants,
            import_job_ids=import_job_ids,
            limit=limit,
        )
        if approved and annotation_scope(assets) != approved:
            raise ValueError("Annotation selection changed before sending")
        return _annotation.annotate_batch(
            connection,
            catalog.root,
            assets,
            provider=provider,
            api_key=api_key,
            model=model,
            base_url=base_url,
            languages=languages,
            max_tags=max_tags,
            max_caption_chars=max_caption_chars,
            custom_instructions=custom_instructions,
            video_frame_interval=video_frame_interval,
            progress_callback=progress,
            max_workers=max_workers,
            api_key_file=api_key_file,
        )

    return _run_single_phase_job(
        connection, job_id, phase_key="annotate", phase_label="Annotate with AI", work=work,
        payload_extra={"kind": "annotation", "provider": provider, "model": model, "only_missing": only_missing,
                       **({"approved_scope": approved} if approved else {})},
    )
