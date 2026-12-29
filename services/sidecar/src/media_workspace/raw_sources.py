"""The user's say over "Add RAW Sources" (docs/raw-source-management.md).

Adding a source matches the library's photos to the RAWs in it
(reverse_lookup.py). Here is the way back (#790): which sources there are,
taking one away, unlinking photos from their RAW, and matching them again.

None of it touches a file. Two other things that look alike are left alone:
the RAW+JPG pairs shown as one photo (db/raw_pairs.py), and the RAW a photo
was made from in the app (MADE_FROM_RAW), which nothing had to match.
"""
from __future__ import annotations

import json
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any

from .config import Thresholds
from .db import rejected_raw_sources
from .db.collection_scope import subtree_ids
from .db.folders import folder_clause
from .db.raw_links import MADE_FROM_RAW, NOT_SOURCE_OF
from .db.resource_sets import link_assets
from .metadata import normalize_stem, stem_key
from .reverse_lookup import rematch_unchanged_image, resolve_image
from .source_presence import probe, probe_all

COMMIT_EVERY = 200
# Photos whose RAW was found by matching. Needs the `registry` alias.
_LINKED = f"registry.raw_asset_id IS NOT NULL AND NOT {MADE_FROM_RAW}"
_UNLINKED = (
    "raw_asset_id = NULL, match_status = 'unmatched', score = 0, feature_vector_json = '{}', "
    "confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP"
)


class RawSourcesBusy(RuntimeError):
    """An import runs, or the reading of RAW metadata after one: either would
    put RAWs of the source being removed back."""


# ── the sources ─────────────────────────────────────────────────────────────

def _within(column: str, root: str) -> tuple[str, list[object]]:
    """`column` is the file or folder `root`, or inside it."""
    clause, params = folder_clause(root)
    return f"({column} = ? OR {clause.replace('assets.canonical_path', column)})", [root, *params]


def _within_any(column: str, roots: list[str]) -> tuple[str, list[object]]:
    if not roots:
        return "0", []
    clauses, params = zip(*(_within(column, root) for root in roots), strict=True)
    return f"({' OR '.join(clauses)})", [value for group in params for value in group]


def _source_roots(connection: sqlite3.Connection) -> list[str]:
    """The folders RAWs are matched from. A path is on the import's list once,
    as what it was last added as: a source folder imported as photos since is
    there as an image folder, its RAWs still matched from. Those count too."""
    rows = connection.execute("SELECT root_type, path FROM catalog_roots WHERE is_active = 1 ORDER BY path").fetchall()
    sources = [str(row["path"]) for row in rows if row["root_type"] == "raw"]
    covered, params = _within_any("cache.path", sources)
    left = [str(row[0]) for row in connection.execute(
        f"SELECT cache.path FROM raw_metadata_cache AS cache WHERE NOT {covered}", params,
    )]
    # Deepest first: the folder itself, not one above it.
    for root in sorted((str(row["path"]) for row in rows if row["root_type"] != "raw"), key=len, reverse=True):
        if not left:
            break
        inside = root.rstrip("/\\")
        rest = [path for path in left if not (path == root or path.startswith((inside + "/", inside + "\\")))]
        if len(rest) < len(left):
            sources.append(root)
            left = rest
    return sorted(sources, key=str.lower)


def _contains(folder: str, path: str) -> bool:
    prefix = folder.rstrip("/\\").lower()
    return folder != path and path.lower().startswith((prefix + "/", prefix + "\\"))


def _only_in(root: str, roots: list[str]) -> tuple[str, list[object]]:
    """The RAWs that stop being matched from when `root` goes: those no other
    source holds as well, the file itself or a copy of it."""
    inside, params = _within("cache.path", root)
    left = [other for other in roots if other != root]
    others, other_params = _within_any("cache.path", left)
    copies, copy_params = _within_any("files.path", left)
    return (
        f"{inside} AND NOT {others} AND NOT EXISTS "
        f"(SELECT 1 FROM asset_files AS files WHERE files.asset_id = cache.raw_asset_id AND {copies})",
        [*params, *other_params, *copy_params],
    )


def _copies_left(connection: sqlite3.Connection, root: str, roots: list[str]) -> dict[str, str]:
    """RAWs in `root` that another source holds a copy of, with its path. The
    same bytes are one RAW to the catalog, wherever they are, and it keeps the
    path it was last read at: that may be the source being removed."""
    left = [other for other in roots if other != root]
    if not left:
        return {}
    inside, params = _within("cache.path", root)
    others, other_params = _within_any("cache.path", left)
    copies, copy_params = _within_any("files.path", left)
    found = {str(row[0]): str(row[1]) for row in connection.execute(
        "SELECT cache.raw_asset_id, files.path FROM raw_metadata_cache AS cache "
        "JOIN asset_files AS files ON files.asset_id = cache.raw_asset_id "
        f"WHERE {inside} AND NOT {others} AND {copies}",
        [*params, *other_params, *copy_params],
    )}
    # A path is kept after its file is gone. One on a drive that isn't
    # connected may well be there.
    states = probe_all(list(found.values()))
    return {raw_id: path for raw_id, path in found.items() if states[path][0] != "missing"}


def _move_raw(connection: sqlite3.Connection, raw_id: str, path: str) -> None:
    stem = Path(path).stem
    connection.execute("DELETE FROM raw_metadata_cache WHERE path = ? AND raw_asset_id != ?", (path, raw_id))
    for table, column, key in (("raw_metadata_cache", "path", "raw_asset_id"), ("assets", "canonical_path", "asset_id")):
        connection.execute(
            f"UPDATE {table} SET {column} = ?, stem = ?, normalized_stem = ?, stem_key = ? WHERE {key} = ?",
            (path, stem, normalize_stem(stem), stem_key(stem), raw_id),
        )


def list_raw_sources(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Each source: how many RAWs it holds, how many photos are linked to
    them, and `unlinks`, how many would lose their RAW if it were removed
    (fewer when another source holds the same RAWs: `inside` names one)."""
    roots = _source_roots(connection)
    states = probe(roots)
    linked_from = (
        "SELECT COUNT(*) FROM image_lookup_registry AS registry "
        "JOIN raw_metadata_cache AS cache ON cache.raw_asset_id = registry.raw_asset_id "
        f"WHERE {_LINKED} AND "
    )
    sources = []
    for root in roots:
        inside, params = _within("cache.path", root)
        only, only_params = _only_in(root, roots)
        sources.append({
            "path": root,
            "state": states[root][0],
            "raws": int(connection.execute(f"SELECT COUNT(*) FROM raw_metadata_cache AS cache WHERE {inside}", params).fetchone()[0]),
            "photos": int(connection.execute(linked_from + inside, params).fetchone()[0]),
            "unlinks": int(connection.execute(linked_from + only, only_params).fetchone()[0]),
            "inside": max((other for other in roots if _contains(other, root)), key=len, default=None),
        })
    return sources


def remove_raw_source(connection: sqlite3.Connection, catalog_root: Path, path: str) -> dict[str, Any]:
    """Stop matching photos to the RAWs in this source. The photos linked to
    them are matched again among the sources that are left. Nothing is
    remembered against the RAWs, so adding the folder again links them again.
    Returns how many RAWs went, how many photos were unlinked, and how many
    of those found another RAW."""
    roots = _source_roots(connection)
    root = next((known for known in roots if known == path), None)
    if root is None:
        raise ValueError(f"not a RAW source: {path}")
    copies = _copies_left(connection, root, roots)
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute(
            "SELECT 1 FROM jobs WHERE job_type IN ('import', 'enrichment') "
            "AND status IN ('queued', 'running', 'paused') LIMIT 1"
        ).fetchone() is not None:
            raise RawSourcesBusy("an import is running")
        for raw_id, copy in copies.items():
            _move_raw(connection, raw_id, copy)
        inside, params = _within("cache.path", root)
        others, other_params = _within_any("cache.path", [other for other in roots if other != root])
        connection.execute("CREATE TEMP TABLE IF NOT EXISTS gone_raws (asset_id TEXT PRIMARY KEY)")
        connection.execute("DELETE FROM gone_raws")
        raws = connection.execute(
            f"INSERT INTO gone_raws SELECT cache.raw_asset_id FROM raw_metadata_cache AS cache WHERE {inside} AND NOT {others}",
            [*params, *other_params],
        ).rowcount
        photos = [(str(row[0]), str(row[1])) for row in connection.execute(
            f"SELECT registry.image_asset_id, registry.image_path FROM image_lookup_registry AS registry "
            f"WHERE {_LINKED} AND registry.raw_asset_id IN (SELECT asset_id FROM gone_raws)"
        )]
        # In one statement: this holds the catalog's write lock.
        connection.execute(
            f"UPDATE image_lookup_registry AS registry SET {_UNLINKED}, candidate_json = '[]' "
            f"WHERE {_LINKED} AND registry.raw_asset_id IN (SELECT asset_id FROM gone_raws)"
        )
        # Every link to them but a made-from one, which the registry still has.
        connection.execute(
            "DELETE FROM asset_links WHERE relation_type = 'source_of' "
            "AND parent_asset_id IN (SELECT asset_id FROM gone_raws) AND NOT EXISTS ("
            "SELECT 1 FROM image_lookup_registry AS r "
            "WHERE r.image_asset_id = asset_links.child_asset_id AND r.raw_asset_id = asset_links.parent_asset_id)"
        )
        _drop_candidates(connection)
        # An unlink of one of them can't be undone any more; that the user
        # ruled it out for a photo stands, should the folder come back.
        connection.execute(
            "UPDATE asset_links SET recipe_json = '{}' WHERE relation_type = ? AND recipe_json != '{}' "
            "AND parent_asset_id IN (SELECT asset_id FROM gone_raws)",
            (NOT_SOURCE_OF,),
        )
        connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id IN (SELECT asset_id FROM gone_raws)")
        # The app shows files only under a folder on the import's list: one
        # that holds photos of the library stays there, as theirs.
        inside, params = _within("assets.canonical_path", root)
        if connection.execute(
            f"SELECT 1 FROM assets JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id "
            f"WHERE {inside} LIMIT 1", params,
        ).fetchone():
            connection.execute(
                "UPDATE catalog_roots SET root_type = 'image', updated_at = CURRENT_TIMESTAMP WHERE path = ?", (root,),
            )
        else:
            connection.execute("DELETE FROM catalog_roots WHERE path = ?", (root,))
    _forget_raws(connection, catalog_root)
    found = _match_again(connection, photos)
    return {"path": root, "raws": raws, "unlinked": len(photos), "relinked": sum(1 for row in found.values() if row)}


def _drop_candidates(connection: sqlite3.Connection) -> None:
    """RAWs that are gone are no candidates for any photo either."""
    gone = {str(row[0]) for row in connection.execute("SELECT asset_id FROM gone_raws")}
    if not gone:
        return
    rows = connection.execute(
        "SELECT image_path, candidate_json FROM image_lookup_registry WHERE candidate_json != '[]'"
    ).fetchall()
    for row in rows:
        candidates = _parsed(row["candidate_json"], [])
        left = [entry for entry in candidates if not (isinstance(entry, dict) and str(entry.get("raw_asset_id")) in gone)]
        if len(left) < len(candidates):
            connection.execute(
                "UPDATE image_lookup_registry SET candidate_json = ? WHERE image_path = ?",
                (json.dumps(left), row["image_path"]),
            )


def _forget_raws(connection: sqlite3.Connection, catalog_root: Path) -> None:
    """Drop the records of the RAWs that were in the library only to be
    matched from. One imported as a photo, or that anything still names (an
    edit made from it, a photo it was ruled out for), keeps its record. No
    tombstone: the user removed a source, not these files."""
    orphans = [str(row[0]) for row in connection.execute(
        """
        SELECT asset_id FROM gone_raws WHERE
            NOT EXISTS (SELECT 1 FROM image_lookup_registry AS r WHERE r.image_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM image_lookup_registry AS r WHERE r.raw_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM asset_links AS l WHERE l.parent_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM asset_links AS l WHERE l.child_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM raw_pairs AS p WHERE p.raw_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM collection_items AS c WHERE c.asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.parent_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_sets AS s WHERE s.primary_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_sets AS s WHERE s.raw_asset_id = gone_raws.asset_id)
        """
    )]
    for start in range(0, len(orphans), 500):
        chunk = orphans[start:start + 500]
        marks = ",".join("?" for _ in chunk)
        previews = [str(row[0]) for row in connection.execute(
            f"SELECT relative_path FROM preview_entries WHERE asset_id IN ({marks}) AND relative_path != ''", chunk,
        )]
        connection.execute(f"DELETE FROM preview_entries WHERE asset_id IN ({marks})", chunk)
        connection.execute(f"DELETE FROM asset_files WHERE asset_id IN ({marks})", chunk)
        # The cascade would clear asset_locations but not the R*Tree's rows.
        connection.execute(
            "DELETE FROM asset_location_rtree WHERE location_id IN "
            f"(SELECT location_id FROM asset_locations WHERE asset_id IN ({marks}))", chunk,
        )
        connection.execute(f"DELETE FROM asset_locations WHERE asset_id IN ({marks})", chunk)
        connection.execute(f"DELETE FROM assets WHERE asset_id IN ({marks})", chunk)
        connection.commit()
        for relative in previews:
            try:
                (catalog_root / relative).unlink(missing_ok=True)
            except OSError:
                pass


# ── one photo, several, or a collection ─────────────────────────────────────

def unlink_raws(
    connection: sqlite3.Connection,
    *,
    asset_ids: list[str] | None = None,
    collection_id: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """These photos did not come from the RAW they are linked to. Each is left
    without one, not moved on to its next candidate, and never matched to
    that RAW again; another RAW, from a source added later, still can be.
    `collection_id`: every photo in it and in the collections inside it.

    What each link was is kept with the note that it is wrong, so it can be
    put back (undo_unlink_raws with the `batch` returned, rematch_raws).
    `dry_run` counts: `linked`, the photos this would unlink, and
    `rematchable`, those without a RAW that rematch_raws may find one for."""
    if collection_id is not None:
        smart = connection.execute("SELECT 1 FROM collections WHERE collection_id = ? AND kind = 'smart'", (collection_id,))
        if smart.fetchone():
            raise ValueError("a smart collection holds no photos of its own: give the photos' ids")
        folders = subtree_ids(connection, collection_id)
        chosen = f"SELECT asset_id FROM collection_items WHERE collection_id IN ({','.join('?' for _ in folders)})"
        params: list[object] = [*folders]
    else:
        chosen = "SELECT value FROM json_each(?)"
        params = [json.dumps([str(asset_id) for asset_id in asset_ids or []])]
    if dry_run:
        linked, rematchable = connection.execute(
            f"SELECT COALESCE(SUM({_LINKED}), 0), COALESCE(SUM(registry.raw_asset_id IS NULL AND EXISTS ("
            "SELECT 1 FROM asset_links AS l WHERE l.child_asset_id = registry.image_asset_id AND l.relation_type = ?)), 0) "
            f"FROM image_lookup_registry AS registry WHERE registry.image_asset_id IN ({chosen})",
            [NOT_SOURCE_OF, *params],
        ).fetchone()
        return {"unlinked": 0, "linked": int(linked), "rematchable": int(rematchable), "batch": None}
    rows = connection.execute(
        f"SELECT registry.* FROM image_lookup_registry AS registry WHERE {_LINKED} AND registry.image_asset_id IN ({chosen})",
        params,
    ).fetchall()
    if not rows:
        return {"unlinked": 0, "linked": 0, "batch": None}
    batch = uuid.uuid4().hex
    with connection:
        for row in rows:
            asset_id, raw_id = str(row["image_asset_id"]), str(row["raw_asset_id"])
            link_assets(
                connection, parent_asset_id=raw_id, child_asset_id=asset_id, relation_type=NOT_SOURCE_OF,
                confidence=1.0, confirmed_by="user",
                recipe_json={"unlinked": batch, "at": time.time(), "was": {
                    "match_status": row["match_status"], "score": row["score"],
                    "feature_vector_json": row["feature_vector_json"], "candidate_json": row["candidate_json"],
                    "confirmed_at": row["confirmed_at"],
                }},
            )
            connection.execute(
                "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = 'source_of'",
                (raw_id, asset_id),
            )
            ruled_out = rejected_raw_sources(connection, asset_id)
            candidates = [
                entry for entry in _parsed(row["candidate_json"], [])
                if isinstance(entry, dict) and str(entry.get("raw_asset_id")) not in ruled_out
            ]
            connection.execute(
                f"UPDATE image_lookup_registry SET {_UNLINKED}, candidate_json = ? WHERE image_asset_id = ?",
                (json.dumps(candidates), asset_id),
            )
    return {"unlinked": len(rows), "linked": len(rows), "batch": batch}


def undo_unlink_raws(connection: sqlite3.Connection, batch: str) -> dict[str, int]:
    """Put an unlink back as it was, for the photos that have no RAW since."""
    links = connection.execute(
        "SELECT parent_asset_id, child_asset_id, recipe_json FROM asset_links "
        "WHERE relation_type = ? AND json_valid(recipe_json) AND json_extract(recipe_json, '$.unlinked') = ?",
        (NOT_SOURCE_OF, batch),
    ).fetchall()
    with connection:
        restored = sum(
            _restore(connection, str(link["child_asset_id"]), str(link["parent_asset_id"]), _parsed(link["recipe_json"], {}))
            for link in links
        )
    return {"restored": restored}


def rematch_raws(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, int]:
    """Match these photos again from scratch: the RAWs ruled out for them are
    candidates once more. The way back from an unlink: where matching finds
    none, or is unsure about a photo the user had confirmed, the link it was
    unlinked from is put back. Photos that have a RAW are left as they are."""
    rows = connection.execute(
        "SELECT registry.image_asset_id, registry.image_path FROM image_lookup_registry AS registry "
        "JOIN assets ON assets.asset_id = registry.image_asset_id "
        "WHERE registry.raw_asset_id IS NULL AND assets.asset_type = 'image' "
        "AND registry.image_asset_id IN (SELECT value FROM json_each(?))",
        (json.dumps([str(asset_id) for asset_id in asset_ids]),),
    ).fetchall()
    photos = [(str(row[0]), str(row[1])) for row in rows]
    before: dict[str, tuple[str, dict[str, Any]]] = {}
    with connection:
        for asset_id, _ in photos:
            links = connection.execute(
                "SELECT parent_asset_id, recipe_json FROM asset_links WHERE child_asset_id = ? AND relation_type = ?",
                (asset_id, NOT_SOURCE_OF),
            ).fetchall()
            unlinked = [(str(link["parent_asset_id"]), _parsed(link["recipe_json"], {})) for link in links]
            unlinked = [entry for entry in unlinked if entry[1].get("was")]
            if unlinked:
                before[asset_id] = max(unlinked, key=lambda entry: float(entry[1].get("at") or 0))
            connection.execute(
                "DELETE FROM asset_links WHERE child_asset_id = ? AND relation_type = ?", (asset_id, NOT_SOURCE_OF),
            )
    found = _match_again(connection, photos, read_files=True)
    with connection:
        for asset_id, (raw_id, note) in before.items():
            sure = connection.execute(
                "SELECT 1 FROM image_lookup_registry WHERE image_asset_id = ? AND match_status = 'auto_bound'", (asset_id,),
            ).fetchone()
            by_hand = note["was"].get("match_status") == "manual_confirmed"
            if found[asset_id] is None or (by_hand and not sure):
                if _restore(connection, asset_id, raw_id, note, over=True):
                    found[asset_id] = raw_id
    pending = connection.execute(
        "SELECT COUNT(*) FROM image_lookup_registry WHERE match_status = 'pending_confirmation' "
        "AND image_asset_id IN (SELECT value FROM json_each(?))",
        (json.dumps([asset_id for asset_id, _ in photos]),),
    ).fetchone()[0]
    return {"photos": len(photos), "linked": sum(1 for raw_id in found.values() if raw_id), "pending": int(pending)}


def _match_again(
    connection: sqlite3.Connection, photos: list[tuple[str, str]], *, read_files: bool = False,
) -> dict[str, str | None]:
    """The RAW each photo is linked to now, matched from what the catalog
    holds about it. One it doesn't hold enough about is read if `read_files`;
    else it waits, unlinked, for the next import of its folder."""
    thresholds = Thresholds()
    found: dict[str, str | None] = {}
    for index, (asset_id, image_path) in enumerate(photos, start=1):
        path = Path(image_path)
        decision = rematch_unchanged_image(
            connection, path, asset_id, thresholds, refresh=True, commit=False, resolved=True,
        )
        if decision is None and read_files and probe([image_path])[image_path][0] == "present":
            try:
                decision = resolve_image(connection, path, thresholds, refresh=True, persist_root=False, commit=False)
            except (OSError, ValueError):
                decision = None
        found[asset_id] = decision.raw_asset_id if decision else None
        if index % COMMIT_EVERY == 0:
            connection.commit()
    connection.commit()
    return found


def _restore(
    connection: sqlite3.Connection, asset_id: str, raw_id: str, note: dict[str, Any], *, over: bool = False,
) -> bool:
    """The link as it was before the unlink that wrote `note`. Not over
    another RAW the photo has found since, unless told to."""
    was = note.get("was") or {}
    if not was:
        return False
    changed = connection.execute(
        f"""
        UPDATE image_lookup_registry
        SET raw_asset_id = ?, match_status = ?, score = ?, feature_vector_json = ?, candidate_json = ?,
            confirmed_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE image_asset_id = ? {'' if over else 'AND raw_asset_id IS NULL'}
        """,
        (raw_id, was["match_status"], was["score"], was["feature_vector_json"], was["candidate_json"],
         was["confirmed_at"], asset_id),
    ).rowcount
    if not changed:
        return False
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = ?",
        (raw_id, asset_id, NOT_SOURCE_OF),
    )
    if was["match_status"] in ("auto_bound", "manual_confirmed"):
        by_hand = was["match_status"] == "manual_confirmed"
        link_assets(
            connection, parent_asset_id=raw_id, child_asset_id=asset_id, relation_type="source_of",
            confidence=max(float(was["score"] or 0), 0.7) if by_hand else float(was["score"] or 0),
            confirmed_by="user" if by_hand else "system",
        )
    return True


def _parsed(text: str | None, fallback: Any) -> Any:
    try:
        value = json.loads(text or "")
    except ValueError:
        return fallback
    return value if isinstance(value, type(fallback)) else fallback
