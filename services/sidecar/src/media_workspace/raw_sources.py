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
from .db.core import hold
from .db.files import asset_id_at
from .db.maintenance import is_only_a_sources
from .db.raw_links import NOT_SOURCE_OF
from .db.raw_sources import (
    active_roots,
    candidates_renamed,
    copies_in,
    count_links,
    count_pending,
    delete_raw_records,
    drop_link,
    drop_root,
    forget_copies,
    forget_ruled_out,
    forget_unlinks_of_gone_raws,
    gone_raw_ids,
    holds_photos,
    import_is_running,
    is_auto_bound,
    is_matched_at,
    is_smart_collection,
    link_photo,
    linked_photos,
    list_gone_raws,
    make_image_root,
    move_raw,
    pass_matches_on,
    photos_in,
    photos_of_gone_raws,
    photos_without_raw,
    raws_outside,
    rows_with_candidates,
    ruled_out_for,
    ruled_out_in,
    set_candidates,
    source_counts,
    stop_matching_gone_raws,
    unlink_gone_raws,
    unlink_photo,
    unused_gone_raws,
)
from .db.resource_sets import link_assets
from .metadata import normalize_stem, quick_fingerprint, stem_key
from .reverse_lookup import rematch_unchanged_image, resolve_image
from .source_presence import probe, probe_all

COMMIT_EVERY = 200


class RawSourcesBusy(RuntimeError):
    """An import runs, or the reading of RAW metadata after one: either would
    put RAWs of the source being removed back."""


# ── the sources ─────────────────────────────────────────────────────────────

def _source_roots(connection: sqlite3.Connection) -> list[str]:
    """The folders RAWs are matched from. A path is on the import's list once,
    as what it was last added as: a source folder imported as photos since is
    there as an image folder, its RAWs still matched from. Those count too."""
    rows = active_roots(connection)
    sources = [str(row["path"]) for row in rows if row["root_type"] == "raw"]
    left = raws_outside(connection, sources)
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


def _copies_left(connection: sqlite3.Connection, root: str, roots: list[str]) -> dict[str, str]:
    """RAWs in `root` that another source holds a copy of, with its path. The
    same bytes are one RAW to the catalog, wherever they are, and it keeps the
    path it was last read at: that may be the source being removed."""
    left = [other for other in roots if other != root]
    if not left:
        return {}
    found = copies_in(connection, root, left)
    # A path is kept after its file is gone. One on a drive that isn't
    # connected may well be there.
    states = probe_all([path for _, path in found])
    return {raw_id: path for raw_id, path in found if states[path][0] != "missing"}


def _photos_left(connection: sqlite3.Connection, root: str, roots: list[str]) -> dict[str, list[tuple[str, str]]]:
    """RAWs in `root` of which another source has a copy that is a photo of
    the library on its own, or the other way round: that one's id and path.
    Of two such copies, both: one can be the very photo that is matched to
    the RAW. A head and a size that are the same don't say it is one: where
    the library hasn't read both files to the end, they are read here, and
    have to be there."""
    found = photos_in(connection, root, [other for other in roots if other != root])
    states = probe_all([copy.path for copy in found])
    left: dict[str, list[tuple[str, str]]] = {}
    for copy in found:
        if len(left.get(copy.of_id, [])) < 2 and states[copy.path][0] != "missing" and (copy.certain or _same_bytes(Path(copy.path), Path(copy.of_path))):
            left.setdefault(copy.of_id, []).append((copy.raw_id, copy.path))
    return left


def _locked_with_what_is_left(
    connection: sqlite3.Connection, root: str, roots: list[str],
) -> tuple[dict[str, str], dict[str, list[tuple[str, str]]]]:
    """_copies_left and _photos_left, and the write lock on the catalog. They
    look at files, so without it: again, where another process has written
    meanwhile. After a few times, as far as they are still so."""
    for _ in range(3):
        before = connection.execute("PRAGMA data_version").fetchone()[0]
        copies, photos_left = _copies_left(connection, root, roots), _photos_left(connection, root, roots)
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute("PRAGMA data_version").fetchone()[0] == before:
            return copies, photos_left
        connection.rollback()
    connection.execute("BEGIN IMMEDIATE")
    return {raw_id: copy for raw_id, copy in copies.items() if asset_id_at(connection, copy) == raw_id}, {
        raw_id: [(same_id, at) for same_id, at in found if is_matched_at(connection, same_id, at)] for raw_id, found in photos_left.items()
    }


def _same_bytes(one: Path, other: Path) -> bool:
    try:
        return quick_fingerprint(one) == quick_fingerprint(other)
    except OSError:
        return False


def list_raw_sources(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Each source: how many RAWs it holds, how many photos are linked to
    them, and `unlinks`, how many would lose their RAW if it were removed
    (fewer when another source holds the same RAWs: `inside` names one)."""
    roots = _source_roots(connection)
    states = probe(roots)
    return [
        {
            "path": root,
            "state": states[root][0],
            **source_counts(connection, root, [other for other in roots if other != root]),
            "inside": max((other for other in roots if _contains(other, root)), key=len, default=None),
        }
        for root in roots
    ]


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
    copies, photos_left = _locked_with_what_is_left(connection, root, roots)
    with connection:
        if import_is_running(connection):
            raise RawSourcesBusy("an import is running")
        photos_left = {raw_id: found for raw_id, found in photos_left.items() if raw_id not in copies}
        for raw_id, copy in copies.items():
            stem = Path(copy).stem
            move_raw(connection, raw_id, copy, stem=stem, normalized_stem=normalize_stem(stem), stem_key=stem_key(stem))
        for raw_id, others_of_it in photos_left.items():
            for same_id, at in others_of_it:
                pass_matches_on(connection, raw_id, same_id, at)
        others = [other for other in roots if other != root]
        raws = list_gone_raws(connection, root, others)
        photos = photos_of_gone_raws(connection)
        unlink_gone_raws(connection)
        _drop_candidates(connection, photos_left)
        forget_unlinks_of_gone_raws(connection)
        stop_matching_gone_raws(connection)
        forget_copies(connection, root, others)
        # The app shows files only under a folder on the import's list: one
        # that holds photos of the library stays there, as theirs.
        if holds_photos(connection, root):
            make_image_root(connection, root)
        else:
            drop_root(connection, root)
    _forget_raws(connection, catalog_root)
    found = _match_again(connection, photos)
    return {"path": root, "raws": raws, "unlinked": len(photos), "relinked": sum(1 for row in found.values() if row)}


def _drop_candidates(connection: sqlite3.Connection, photos_left: dict[str, list[tuple[str, str]]]) -> None:
    """RAWs that are gone are no candidates for any photo either. A copy that
    is left is one in its place, but for the photo that is that copy."""
    gone = gone_raw_ids(connection)
    if not gone:
        return
    for row in rows_with_candidates(connection):
        candidates = _parsed(row["candidate_json"], [])
        passed = {
            raw_id: others[0] for raw_id in {str(entry.get("raw_asset_id")) for entry in candidates if isinstance(entry, dict)}
            if (others := [copy for copy in photos_left.get(raw_id, ()) if copy[0] != row["image_asset_id"]])
        }
        left = [entry for entry in candidates_renamed(candidates, passed) if str(entry.get("raw_asset_id")) not in gone]
        if left != candidates:
            set_candidates(connection, row["image_path"], json.dumps(left))


def _forget_raws(connection: sqlite3.Connection, catalog_root: Path) -> None:
    """Drop the records of the RAWs that were in the library only to be
    matched from. One imported as a photo, now or before, or that anything
    still names (an edit made from it, a photo it was ruled out for), keeps
    its record. No tombstone: the user removed a source, not these files."""
    gone = sorted(gone_raw_ids(connection))
    for start in range(0, len(gone), 500):
        hold(connection)  # an import can have begun since, and made photos of them
        orphans = [raw_id for raw_id in unused_gone_raws(connection, gone[start:start + 500]) if is_only_a_sources(connection, raw_id)]
        previews = delete_raw_records(connection, orphans)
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
    folders = None
    if collection_id is not None:
        if is_smart_collection(connection, collection_id):
            raise ValueError("a smart collection holds no photos of its own: give the photos' ids")
        folders = subtree_ids(connection, collection_id)
    if dry_run:
        linked, rematchable = count_links(connection, asset_ids or [], folders)
        return {"unlinked": 0, "linked": linked, "rematchable": rematchable, "batch": None}
    rows = linked_photos(connection, asset_ids or [], folders)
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
            drop_link(connection, raw_id, asset_id, "source_of")
            ruled_out = rejected_raw_sources(connection, asset_id)
            candidates = [
                entry for entry in _parsed(row["candidate_json"], [])
                if isinstance(entry, dict) and str(entry.get("raw_asset_id")) not in ruled_out
            ]
            unlink_photo(connection, asset_id, json.dumps(candidates))
    return {"unlinked": len(rows), "linked": len(rows), "batch": batch}


def undo_unlink_raws(connection: sqlite3.Connection, batch: str) -> dict[str, int]:
    """Put an unlink back as it was, for the photos that have no RAW since."""
    links: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for link in ruled_out_in(connection, batch):
        links.setdefault(str(link["child_asset_id"]), []).append((str(link["parent_asset_id"]), _parsed(link["recipe_json"], {})))
    with connection:
        restored = 0
        for asset_id, entries in links.items():
            # There can be more than one record of that RAW (pass_matches_on).
            back = max(entries, key=lambda entry: is_matched_at(connection, entry[0]))
            if _is_there_still(connection, *back) and _restore(connection, asset_id, *back):
                restored += 1
                for other_id, _ in entries:
                    drop_link(connection, other_id, asset_id, NOT_SOURCE_OF)
    return {"restored": restored}


def rematch_raws(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, int]:
    """Match these photos again from scratch: the RAWs ruled out for them are
    candidates once more. The way back from an unlink: where matching finds
    none, or is unsure about a photo the user had confirmed, the link it was
    unlinked from is put back. Photos that have a RAW are left as they are."""
    photos = photos_without_raw(connection, asset_ids)
    before: dict[str, tuple[str, dict[str, Any]]] = {}
    with connection:
        for asset_id, _ in photos:
            unlinked = [
                (str(link["parent_asset_id"]), _parsed(link["recipe_json"], {})) for link in ruled_out_for(connection, asset_id)
            ]
            unlinked = [entry for entry in unlinked if entry[1].get("was") and _is_there_still(connection, *entry)]
            if unlinked:
                before[asset_id] = max(unlinked, key=lambda entry: (float(entry[1].get("at") or 0), is_matched_at(connection, entry[0])))
            forget_ruled_out(connection, asset_id)
    found = _match_again(connection, photos, read_files=True)
    with connection:
        for asset_id, (raw_id, note) in before.items():
            sure = is_auto_bound(connection, asset_id)
            by_hand = note["was"].get("match_status") == "manual_confirmed"
            if found[asset_id] is None or (by_hand and not sure):
                if _restore(connection, asset_id, raw_id, note, over=True):
                    found[asset_id] = raw_id
    pending = count_pending(connection, [asset_id for asset_id, _ in photos])
    return {"photos": len(photos), "linked": sum(1 for raw_id in found.values() if raw_id), "pending": pending}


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


def _is_there_still(connection: sqlite3.Connection, raw_id: str, note: dict[str, Any]) -> bool:
    """Whether a photo can be linked to this RAW again: it is matched from, or
    never was in a source. Of one whose source was removed the file is noted
    (forget_unlinks_of_gone_raws)."""
    return "file" not in note or is_matched_at(connection, raw_id)


def _restore(
    connection: sqlite3.Connection, asset_id: str, raw_id: str, note: dict[str, Any], *, over: bool = False,
) -> bool:
    """The link as it was before the unlink that wrote `note`. Not over
    another RAW the photo has found since, unless told to."""
    was = note.get("was") or {}
    if not was:
        return False
    was = {**was, "candidate_json": json.dumps([
        entry for entry in _parsed(was.get("candidate_json"), [])
        if isinstance(entry, dict) and (entry.get("raw_asset_id") == raw_id or is_matched_at(connection, str(entry.get("raw_asset_id"))))
    ])}
    if not link_photo(connection, asset_id, raw_id, was, over=over):
        return False
    drop_link(connection, raw_id, asset_id, NOT_SOURCE_OF)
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
