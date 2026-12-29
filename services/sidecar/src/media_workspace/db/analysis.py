"""How far each analysis of the photos has got (Settings ▸ Photo Analysis):
photos done, and photos there are to do. The totals differ because what each
one reads does: people and pets every image on disk, text every image but a
RAW, look-alikes whatever has a thumbnail. Search by description counts its
own (semantic.status)."""
from __future__ import annotations

import sqlite3
from typing import Any

from ..formats import RAW_EXTENSIONS
from .import_followups import import_scope
from .visual import visual_progress

_RAW = tuple(sorted(RAW_EXTENSIONS))
# A photo whose text was read before its file changed is to be read again,
# which is also when the Inspector says so (local_ocr._one).
_TEXT_SCOPE = f"""
    FROM assets LEFT JOIN asset_local_text t ON t.asset_id = assets.asset_id
        AND t.fingerprint = assets.fingerprint AND t.file_size = assets.file_size AND t.modified_time = assets.modified_time
    WHERE assets.asset_type = 'image' AND assets.exists_on_disk = 1
      AND lower(assets.extension) NOT IN ({','.join('?' for _ in _RAW)})
"""


def list_assets_for_text(
    connection: sqlite3.Connection, *, force: bool = False, import_job_ids: list[str] | None = None
) -> list[str]:
    """The library's photos still without their text (`force`: all of them),
    newest first; `import_job_ids`: only those these imports added."""
    sql, params = "SELECT assets.asset_id " + _TEXT_SCOPE, list(_RAW)
    if not force:
        sql += " AND t.asset_id IS NULL"
    if import_job_ids is not None:
        scope, scope_params = import_scope(connection, import_job_ids, for_annotation=False)
        sql += f" AND {scope}"
        params.extend(scope_params)
    return [row[0] for row in connection.execute(sql + " ORDER BY assets.created_at DESC, assets.asset_id", params)]


def _text_status(connection: sqlite3.Connection) -> dict[str, int]:
    row = connection.execute("SELECT COUNT(*) AS total, COUNT(t.asset_id) AS done " + _TEXT_SCOPE, _RAW).fetchone()
    return {"done": int(row["done"]), "total": int(row["total"])}


def _people_status(connection: sqlite3.Connection, model: tuple[str, str], pet: tuple[str, str] | None) -> dict[str, int]:
    """Done with this face model, and with this pet model when there is one.
    A photo that couldn't be read is not; nor is one replaced since, whose
    size the catalog knows to be another."""
    done = "p.status = 'indexed' AND (p.file_size IS NULL OR p.file_size = assets.file_size)"
    join = "LEFT JOIN people_asset_index {0} ON {0}.asset_id = assets.asset_id AND {0}.model_id = ? AND {0}.model_version = ?"
    joins, params = join.format("p"), [*model]
    if pet:
        joins += " " + join.format("q")
        params.extend(pet)
        done += " AND " + done.replace("p.", "q.")
    row = connection.execute(
        f"""
        SELECT COUNT(*) AS total, COUNT(CASE WHEN {done} THEN 1 END) AS done
        FROM assets {joins}
        WHERE assets.asset_type = 'image' AND assets.exists_on_disk = 1
        """,
        params,
    ).fetchone()
    return {"done": int(row["done"]), "total": int(row["total"])}


def analysis_status(
    connection: sqlite3.Connection,
    *,
    model: tuple[str, str] | None = None,
    pet: tuple[str, str] | None = None,
    embedding_model: str | None = None,
) -> dict[str, Any]:
    return {
        "people": _people_status(connection, model, pet) if model else None,
        "text": _text_status(connection),
        "visual": visual_progress(connection, embedding_model=embedding_model),
    }
