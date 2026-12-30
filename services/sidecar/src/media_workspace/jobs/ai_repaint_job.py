"""The repaint job: a photo repainted by an AI provider, and the answer put in the library."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..ai_repaint import (
    ARK_PROVIDER,
    DEFAULT_ARK_MODEL,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_JIMENG_MODEL,
    DEFAULT_OPENAI_MODEL,
    JIMENG_PROVIDER,
    OPENAI_COMPATIBLE_PROVIDER,
    OPENAI_PROVIDER,
    jimeng_credentials,
    require_writable,
    run_ark_repaint,
    run_jimeng_repaint,
    run_mock_repaint,
    run_nanobanana_repaint,
    run_openai_repaint,
)
from ..catalog import ensure_catalog
from ..db import add_collection_items, get_job, update_job
from .lifecycle import _as_dict


def _join_folder(connection, collection_id: str | None, asset_id: str) -> str | None:
    """Put a repaint in the folder the editor was opened from.

    The job does it rather than the editor: a repaint can finish after the
    editor is closed. A folder deleted meanwhile (or a smart collection, which
    fills itself) is skipped; the repaint is saved and registered either way.
    """
    if not collection_id:
        return None
    row = connection.execute(
        "SELECT 1 FROM collections WHERE collection_id = ? AND kind = 'manual'",
        (collection_id,),
    ).fetchone()
    if row is None:
        return None
    add_collection_items(connection, collection_id, [asset_id])
    return collection_id


def run_ai_repaint_job(
    connection,
    catalog_path: Path,
    job_id: str,
    *,
    provider: str,
    input_path: Path,
    output_path: Path,
    prompt: str,
    api_key: str | None = None,
    origin_path: Path | None = None,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    temperature: float | None = None,
    model: str | None = None,
    base_url: str | None = None,
    collection_id: str | None = None,
    reference_paths: list[Path] | None = None,
) -> dict[str, Any]:
    # Style references: photos whose colour and mood the result should take
    # on. They go to the provider after the photo itself (ai_repaint.py adds
    # the sentence that tells the model which image is which).
    references = [Path(p) for p in (reference_paths or [])]
    # The photo it was asked for: the app tells by it whose repaint this is. Its
    # path stays as it was given, as the app compares it with the ones it has;
    # its id comes with the queued job, there is no argument for it.
    queued = _as_dict((get_job(connection, job_id) or {}).get("payload"))
    payload = {
        "provider": provider,
        "input_path": str(input_path.resolve()),
        "output_path": str(output_path.resolve()),
        "origin_path": str(origin_path) if origin_path else None,
        "origin_asset_id": queued.get("origin_asset_id"),
        "prompt": prompt,
        "reference_paths": [str(p.resolve()) for p in references],
        "api_key_supplied": bool(api_key),
        "aspect_ratio": aspect_ratio,
        "image_size": image_size,
        "temperature": temperature,
        "phase": "generate_ai_repaint",
        "phase_label": "Generate AI Repaint",
        "phase_index": 1,
        "phase_count": 1,
    }
    update_job(connection, job_id, status="running", payload=payload, progress=0.1, result={"current_phase": {"status": "running"}}, error_text=None)
    try:
        missing = [str(p) for p in references if not p.is_file()]
        if missing:
            raise FileNotFoundError("Reference image not found: " + ", ".join(missing))
        # Beside the photo, which need not be there: it can be edited on a
        # version of it that is. Before the provider is asked, and paid.
        if not output_path.parent.is_dir():
            raise FileNotFoundError(f"The photo's folder is not there: {output_path.parent}")
        require_writable(output_path.parent)
        if provider == "mock":
            result = run_mock_repaint(
                input_path=input_path,
                output_path=output_path,
                prompt=prompt,
                reference_paths=references,
            )
        else:
            # The key arrives on argv (the app resolves it from the keychain
            # before launching the job); there is no stored copy to fall back to.
            if not api_key:
                raise ValueError(f"No API token configured for provider '{provider}'.")
            if provider == JIMENG_PROVIDER:
                ak, sk = jimeng_credentials(api_key)
                result = run_jimeng_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    access_key_id=ak,
                    secret_access_key=sk,
                    model=model or DEFAULT_JIMENG_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    scale=temperature,
                    reference_paths=references,
                )
            elif provider == ARK_PROVIDER:
                result = run_ark_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_ARK_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )
            elif provider == OPENAI_PROVIDER:
                result = run_openai_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_OPENAI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )
            elif provider == OPENAI_COMPATIBLE_PROVIDER:
                result = run_openai_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_OPENAI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    base_url=base_url or "https://api.openai.com/v1",
                    reference_paths=references,
                )
            else:
                result = run_nanobanana_repaint(
                    input_path=input_path,
                    output_path=output_path,
                    prompt=prompt,
                    api_key=api_key,
                    model=model or DEFAULT_GEMINI_MODEL,
                    aspect_ratio=aspect_ratio,
                    image_size=image_size,
                    reference_paths=references,
                )

        # Shared register pipeline (asset upsert → raw-binding inheritance →
        # resource-set attach → previews). Replaces a hand-copied version that
        # had drifted: preview failures here used to fail the whole job even
        # though the asset was already committed.
        from ..derived import register_image_file

        register_payload = register_image_file(
            connection,
            ensure_catalog(catalog_path),
            Path(result.output_path),
            origin_path=origin_path,
            version_kind="ai_repaint",
        )
        asset_id = register_payload["asset_id"]
        match_status = register_payload["match_status"]
        match_score = register_payload["score"]
        joined_collection_id = _join_folder(connection, collection_id, asset_id)

        final_result = {
            "provider": result.provider,
            "model": result.model,
            "output_path": result.output_path,
            "mime_type": result.mime_type,
            "prompt": result.prompt,
            "notes": result.notes,
            "asset_id": asset_id,
            "match_status": match_status,
            "score": match_score,
            "collection_id": joined_collection_id,
            "current_phase": None,
        }
        update_job(
            connection,
            job_id,
            status="succeeded",
            payload={**payload, "phase": None, "phase_label": None},
            result=final_result,
            progress=1.0,
            error_text=None,
        )
        return final_result
    except Exception as error:
        update_job(
            connection,
            job_id,
            status="failed",
            payload=payload,
            result={},
            progress=0.0,
            error_text=str(error),
        )
        raise
