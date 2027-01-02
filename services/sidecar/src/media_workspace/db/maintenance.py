"""Cleanup/delete/summary — mutating maintenance passes.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import os
import sqlite3
from contextlib import suppress
from pathlib import Path
from typing import Any

from ..source_presence import gone, probe, probe_all, verify_all
from .assets import name_after_path
from .browse import count_summary_views
from .core import hold, set_record_of
from .edit_recipes import keep_recipes_of
from .files import asset_id_at, canonical_path_of, is_in_library, is_photo
from .locations import delete_asset_location
from .raw_links import UNLINKED
from .raw_pairs import files_of, hidden_raw_ids
from .raw_sources import is_as_read, is_matched_at, match_from_another_copy, part_from
from .resource_sets import get_resource_set_for_asset


def verify_assets(
    connection: sqlite3.Connection,
    *,
    scope: str = "all",
    under: str | None = None,
    paths: list[str] | None = None,
    asset_ids: list[str] | None = None,
    catalog_root: Path | None = None,
    commit: bool = True,
    patient: bool = False,
    progress=None,
) -> dict[str, Any]:
    """Stat every asset's original file and reconcile assets.exists_on_disk.

    This is the explicit, full-library sweep behind the File ▸ Verify Files
    menu action (the grid only asks about the cards in view, read-only). The
    files are asked in parallel, a chunk at a time within a time budget
    (source_presence.probe_all): on a network share a stat is a round trip.
    `patient`, for Verify Files (job_runner.run_verify_job), waits for a slow
    volume instead (source_presence.verify_all); `progress` is then told
    {processed, total} after each chunk.

    A file on a drive or share that isn't connected is neither present nor
    missing: its flag is left as it was, and it is counted in `offline`. One
    that didn't answer in time is left as it was too, and counted in
    `unchecked`: its volume answered, so it is not "not connected" (it was,
    in Verify's report, until review 2026-12-05 A2). Only a file whose
    folder answered and that isn't there is missing (#518).

    scope: 'all' | 'image' | 'raw'. `under`: only the files in that folder on
    disk and below (a folder's Sync, db/folders.py). `paths`: only the assets
    whose original is one of these (a synced folder's watcher saw them go).
    `asset_ids`: only these photos, with the RAWs merged with them (the
    Missing view's Remove, which checks the photos it is about to remove
    first, patiently).

    A slow share takes its time, and a photo may be found again meanwhile, by
    an import or a relink. What was said of its old path says nothing of it:
    such a photo is left out.

    A missing record whose file was copied elsewhere and imported first (a
    move between disks) takes its copy's place (fold_copies): it is then
    present, not missing, and counted in `folded`.
    Returns {checked, present, missing, offline, unchecked, newly_missing, recovered, folded};
    of `asset_ids`, also `missing_ids`: the photos none of whose files is
    there any more, each looked for now; and `unsure_ids`: the ones of which
    none was found, but not all could be looked for.
    """
    conditions: list[str] = []
    params: list[object] = []
    if scope in ("image", "raw"):
        conditions.append("asset_type = ?")
        params.append(scope)
    elif scope != "all":
        raise ValueError(f"unsupported scope: {scope}")
    if under:
        from .folders import folder_clause

        clause, clause_params = folder_clause(under)
        conditions.append(clause.replace("assets.", ""))
        params.extend(clause_params)
    metrics = {"checked": 0, "present": 0, "missing": 0, "offline": 0, "unchecked": 0, "newly_missing": 0, "recovered": 0, "folded": 0}
    if paths is not None:
        if not paths:
            return metrics
        conditions.append(f"canonical_path IN ({','.join('?' * len(paths))})")
        params.extend(paths)
    where = " AND ".join(conditions)

    if asset_ids is None:
        rows = connection.execute(
            f"SELECT asset_id, canonical_path, exists_on_disk FROM assets {'WHERE ' + where if where else ''}",
            params,
        ).fetchall()
    else:
        # A whole lost drive's worth of ids: a few hundred to a statement,
        # below SQLite's limit on bound values.
        photos = files_of(connection, [str(asset_id) for asset_id in asset_ids if asset_id])
        ids = list(dict.fromkeys(file["asset_id"] for files in photos.values() for file in files))
        rows = []
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            clause = f"asset_id IN ({','.join('?' * len(chunk))})"
            rows.extend(connection.execute(
                f"SELECT asset_id, canonical_path, exists_on_disk FROM assets WHERE {clause}{' AND ' + where if where else ''}",
                [*chunk, *params],
            ).fetchall())

    missing: list[str] = []
    was_missing: set[str] = set()
    files = [str(row["canonical_path"]) for row in rows if row["canonical_path"]]
    states = verify_all(files, progress=progress) if patient else probe_all(files)
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")
    now = dict(connection.execute("SELECT asset_id, canonical_path FROM assets")) if rows else {}
    said: dict[str, str] = {}
    for row in rows:
        if now.get(row["asset_id"]) != row["canonical_path"]:
            continue
        metrics["checked"] += 1
        path = str(row["canonical_path"] or "")
        state = states.get(path, ("unknown", None))[0] if path else "missing"
        said[str(row["asset_id"])] = state
        if state not in ("present", "missing"):
            # Not connected, or no answer in time: nothing is known of it.
            metrics["offline" if state == "offline" else "unchecked"] += 1
            continue
        present = state == "present"
        flag = 1 if present else 0
        metrics["present" if present else "missing"] += 1
        if not present:
            missing.append(str(row["asset_id"]))
            if not int(row["exists_on_disk"]):
                was_missing.add(str(row["asset_id"]))
        if flag != int(row["exists_on_disk"]):
            connection.execute(
                "UPDATE assets SET exists_on_disk = ?, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
                (flag, str(row["asset_id"])),
            )
            metrics["recovered" if present else "newly_missing"] += 1

    folded: list[str] = []
    if missing:
        folded = fold_copies(connection, catalog_root or _catalog_root(connection), missing)
        metrics["folded"] = len(folded)
        checked_missing = set(missing)
        said.update(dict.fromkeys(folded, "present"))
        for asset_id in folded:
            # A pair's other half may be folded along without having been checked here.
            if asset_id not in checked_missing:
                continue
            metrics["missing"] -= 1
            metrics["present"] += 1
            if asset_id in was_missing:
                metrics["recovered"] += 1
            else:
                metrics["newly_missing"] -= 1

    if commit:
        connection.commit()
    if asset_ids is None:
        return metrics
    # One that was found again meanwhile is there.
    of_photo = {asset_id: {said.get(file["asset_id"], "present") for file in files} for asset_id, files in photos.items()}
    return {**metrics, "missing_ids": [asset_id for asset_id, found in of_photo.items() if found == {"missing"}],
            "unsure_ids": [asset_id for asset_id, found in of_photo.items() if found != {"missing"} and "present" not in found]}


def relink_asset(
    connection: sqlite3.Connection,
    asset_id: str,
    new_path: Path,
    *,
    force: bool = False,
    commit: bool = True,
) -> dict[str, object]:
    """Point a missing asset at a new on-disk location, in place.

    Keeps the original asset_id (and therefore its rating, crops, version
    stack) — we only rewrite the path columns. The new file's content
    fingerprint must match the stored one unless force=True; on mismatch we
    return early WITHOUT mutating so the UI can confirm and retry with force.

    Returns one of:
      {"status": "relinked", asset_id, old_path, new_path, forced}
      {"status": "fingerprint_mismatch", asset_id, old_path, candidate_path,
       expected_fingerprint, actual_fingerprint}
      {"status": "path_in_use", asset_id, old_path, candidate_path,
       owner_asset_id}  -- another asset already points at candidate_path
    """
    from ..metadata import quick_fingerprint

    row = connection.execute(
        "SELECT asset_id, asset_type, fingerprint, canonical_path FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if row is None:
        raise ValueError(f"unknown asset: {asset_id}")

    target = Path(new_path)
    if not target.exists():
        raise ValueError(f"new file does not exist: {target}")
    new_str = str(target.resolve())
    old_path = str(row["canonical_path"])

    actual_fp = quick_fingerprint(target, mode="head-tail")
    expected_fp = str(row["fingerprint"])
    if actual_fp != expected_fp and not force:
        return {
            "status": "fingerprint_mismatch",
            "asset_id": asset_id,
            "old_path": old_path,
            "candidate_path": new_str,
            "expected_fingerprint": expected_fp,
            "actual_fingerprint": actual_fp,
        }

    # Another asset may already own the target path: a background refresh that
    # found the file after this asset was relinked away registers it anew, or
    # the user picked a file that is simply in the catalog under its own
    # entry. Say so instead of tripping UNIQUE(asset_files.path) with a
    # traceback; the caller decides.
    owner = connection.execute(
        "SELECT asset_id FROM asset_files WHERE path = ? AND asset_id != ?",
        (new_str, asset_id),
    ).fetchone()
    if owner is not None:
        return {
            "status": "path_in_use",
            "asset_id": asset_id,
            "old_path": old_path,
            "candidate_path": new_str,
            "owner_asset_id": str(owner["asset_id"]),
        }

    connection.execute(
        "UPDATE assets SET canonical_path = ?, exists_on_disk = 1, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
        (new_str, asset_id),
    )
    # asset_files.path is UNIQUE; rewrite the row that pointed at the old path,
    # or drop it: the record can have the new one already (a copy of it that a
    # RAW source read).
    connection.execute(
        "UPDATE OR IGNORE asset_files SET path = ? WHERE asset_id = ? AND path = ?",
        (new_str, asset_id, old_path),
    )
    connection.execute("DELETE FROM asset_files WHERE asset_id = ? AND path = ? AND path != ?", (asset_id, old_path, new_str))
    # The gallery reads image_path from the registry, not assets.canonical_path,
    # so the registry's path (its PRIMARY KEY) has to move too. Imported RAWs
    # and videos ride the registry like photos do, so this is any type's.
    connection.execute(
        "UPDATE image_lookup_registry SET image_path = ?, updated_at = CURRENT_TIMESTAMP "
        "WHERE image_asset_id = ? AND image_path = ?",
        (new_str, asset_id, old_path),
    )
    # A file of a RAW source is a matching candidate under its path too
    # (raw_metadata_cache.path is UNIQUE: a row already there keeps it).
    connection.execute(
        "UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ? AND path = ? "
        "AND NOT EXISTS (SELECT 1 FROM raw_metadata_cache WHERE path = ?)",
        (new_str, asset_id, old_path, new_str),
    )
    name_after_path(connection, asset_id, new_str)

    if commit:
        connection.commit()
    return {
        "status": "relinked",
        "asset_id": asset_id,
        "old_path": old_path,
        "new_path": new_str,
        "forced": actual_fp != expected_fp,
    }

# More records than this with the same content: an import claims none of them.
CLAIM_MAX_COPIES = 50


def claim_moved_original(
    connection: sqlite3.Connection,
    asset_type: str,
    path: Path,
    fingerprint: str,
) -> str | None:
    """An import met a file the catalog doesn't know by its path: if it is a
    record's original that was moved (same type, same content, the record's
    own path gone), relink that record here instead of making a second one,
    so its rating, tags, folders and versions follow the file.

    Only a sure match is claimed: the old path must be gone now (stat'ed
    here, not the exists_on_disk flag, which a watcher's delete event may not
    have set yet), and of several such records only the one with the same
    file name. A copy (old file still there) is not a move: it stays a new
    record. Nor is a file on a drive that isn't connected gone (#518): a NAS
    photo whose share is down keeps its record when a copy of it is imported.
    A RAW source can have read the file at its new place first: the record it
    made there goes (source_twins.give_back). One that was a photo of the
    library itself does not: the import goes on with that.
    Returns the claimed asset_id, or None."""
    from .source_twins import give_back

    new_str = str(path)
    known = asset_id_at(connection, new_str)
    if known is not None and is_in_library(connection, new_str):
        return None
    # Many records of the same bytes (a folder of identical placeholders, a
    # library of copies) say nothing about which one moved, and checking each
    # on disk for every file of an import is quadratic: past this many, none
    # is claimed.
    rows = connection.execute(
        "SELECT asset_id, canonical_path FROM assets WHERE fingerprint = ? AND asset_type = ? AND canonical_path != ? LIMIT ?",
        (fingerprint, asset_type, new_str, CLAIM_MAX_COPIES + 1),
    ).fetchall()
    if len(rows) > CLAIM_MAX_COPIES:
        return None
    states = probe([str(row["canonical_path"]) for row in rows])
    if any(states.get(str(row["canonical_path"]), ("unknown", None))[0] in ("offline", "unknown") for row in rows):
        return None  # one of them may be the original, on a drive that isn't there now
    moved = [row for row in rows if states[str(row["canonical_path"])][0] == "missing"]
    if len(moved) > 1:
        name = os.path.basename(new_str).lower()
        moved = [row for row in moved if os.path.basename(str(row["canonical_path"])).lower() == name]
    if len(moved) != 1:
        return None
    asset_id, was_at = str(moved[0]["asset_id"]), str(moved[0]["canonical_path"])
    if known == asset_id:
        return None
    hold(connection)
    if canonical_path_of(connection, asset_id) != was_at or asset_id_at(connection, new_str) != known or is_in_library(connection, new_str):
        return None  # one of them was taken out of the library, or put into it, while the disk was looked at
    if known is not None and not goes_by(connection, known, new_str):
        # A source had a copy of that photo here, or of a RAW. It is somewhere
        # else. Another picture by now is read when the source is scanned.
        part_from(connection, known, asset_id, new_str)
        set_record_of(connection, new_str, asset_id)
    elif known is not None:
        if not is_only_a_sources(connection, known):
            return None
        give_back(connection, known, {new_str: asset_id})
    outcome = relink_asset(connection, asset_id, path, commit=False)
    return asset_id if outcome["status"] == "relinked" else None


def fold_copies(connection: sqlite3.Connection, catalog_root: Path, asset_ids: list[str]) -> list[str]:
    """claim_moved_original from the other side (#504). A move between disks
    is a copy, then a delete: when the copy arrives first, the original is
    still there, so the copy is imported as a photo of its own; then the
    original goes and its record (rating, tags, collections) is left missing
    beside a bare new one. Here such a missing record takes its copy's place:
    it is relinked to the copy's file, and the copy's record goes.

    Only a sure match is folded: the record's file is gone; one other record
    of the same type and content is present, imported after it (a copy that
    was there first is a copy kept on purpose), and the user made nothing on
    it (_user_made) that nothing but itself depends on (_held_elsewhere). A
    photo's paired RAW is looked at with it, since the two can go in different
    batches. Returns the ids of the records that took their copy's place.
    Does not commit."""
    from ..metadata import quick_fingerprint
    from .raw_pairs import pair_asset

    # Only a record whose content another record has can have a copy: one
    # query each 500 for those, so a drive's worth of missing photos (an
    # unplugged disk on Verify Files) costs next to nothing.
    asked = list(dict.fromkeys(asset_ids))
    ids: list[str] = []
    for start in range(0, len(asked), 500):
        chunk = asked[start:start + 500]
        ids += [
            str(row[0])
            for row in connection.execute(
                f"SELECT asset_id FROM assets AS a WHERE asset_id IN ({','.join('?' * len(chunk))}) AND EXISTS ("
                "SELECT 1 FROM assets AS b WHERE b.fingerprint = a.fingerprint AND b.asset_type = a.asset_type"
                " AND b.asset_id != a.asset_id)",
                chunk,
            )
        ]
    seen = set(ids)
    for asset_id in list(ids):
        for row in connection.execute(
            "SELECT image_asset_id, raw_asset_id FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?",
            (asset_id, asset_id),
        ):
            partner = str(row["raw_asset_id"] if str(row["image_asset_id"]) == asset_id else row["image_asset_id"])
            if partner not in seen:
                seen.add(partner)
                ids.append(partner)

    plan: dict[str, str] = {}  # original → its copy
    for asset_id in ids:
        copy = _copy_imported_first(connection, asset_id)
        if copy is not None:
            plan[asset_id] = copy
    # Leaving one out can leave another's copy depended on: until nothing changes.
    while True:
        copies = set(plan.values())
        kept = {
            original: copy
            for original, copy in plan.items()
            if not _user_made(connection, copy) and not _held_elsewhere(connection, original, copy, copies)
        }
        if len(kept) == len(plan):
            break
        plan = kept

    folded: list[str] = []
    for original, copy in plan.items():
        path = str(connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (copy,)).fetchone()[0])
        expected = str(connection.execute("SELECT fingerprint FROM assets WHERE asset_id = ?", (original,)).fetchone()[0])
        try:
            if quick_fingerprint(Path(path), mode="head-tail") != expected:
                continue  # the copy changed since it was imported
        except OSError:
            continue
        connection.execute("SAVEPOINT fold_copy")
        try:
            delete_image_asset_from_catalog(connection, catalog_root, copy, commit=False)
            # The copy's record went to give its file to the original: no tombstone.
            connection.execute("DELETE FROM deleted_files WHERE path = ?", (path,))
            if relink_asset(connection, original, Path(path), commit=False)["status"] != "relinked":
                raise LookupError(path)
            # The copy's pair was undone with it: the original takes it over.
            pair_asset(connection, original)
        except (LookupError, ValueError, sqlite3.Error):
            connection.execute("ROLLBACK TO fold_copy")
            connection.execute("RELEASE fold_copy")
            continue
        connection.execute("RELEASE fold_copy")
        folded.append(original)
    return folded


def _copy_imported_first(connection: sqlite3.Connection, asset_id: str) -> str | None:
    """The one present record with this gone record's type and content,
    imported after it, or None."""
    row = connection.execute(
        "SELECT asset_type, fingerprint, canonical_path, created_at FROM assets WHERE asset_id = ?", (asset_id,)
    ).fetchone()
    # Gone for sure: a record on a drive that isn't connected keeps its place (#518).
    if row is None or str(row["canonical_path"]) not in gone([str(row["canonical_path"])]):
        return None
    others = connection.execute(
        "SELECT asset_id, canonical_path, created_at FROM assets WHERE fingerprint = ? AND asset_type = ? AND asset_id != ? LIMIT ?",
        (row["fingerprint"], row["asset_type"], asset_id, CLAIM_MAX_COPIES + 1),
    ).fetchall()
    if len(others) > CLAIM_MAX_COPIES:
        return None
    states = probe([str(other["canonical_path"]) for other in others])
    state_of = {str(other["asset_id"]): states.get(str(other["canonical_path"]), ("unknown", None))[0] for other in others}
    if any(state in ("offline", "unknown") for state in state_of.values()):
        return None  # which is the copy, and which the original, can't be told now
    present = [other for other in others if state_of[str(other["asset_id"])] == "present"]
    if len(present) != 1 or not str(present[0]["created_at"]) > str(row["created_at"]):
        return None
    copy = present[0]
    # Other gone records of the same content could be its original as well:
    # the one with the copy's file name is, as an import claims; else none.
    also_gone = [other for other in others if other is not copy]
    if also_gone:
        name = os.path.basename(str(copy["canonical_path"])).lower()
        if os.path.basename(str(row["canonical_path"])).lower() != name:
            return None
        if any(os.path.basename(str(other["canonical_path"])).lower() == name for other in also_gone):
            return None
    return str(copy["asset_id"])


# Something the user made on a record: a rating or flag set in the app (a
# rating the file itself carries is the original's too), a description, a
# tag, a collection, a place put on the map, the edit it was saved from.
_USER_MADE_SQL = """
    SELECT 1 FROM assets
    WHERE asset_id = :id AND (
        app_rating IS NOT json_extract(metadata_json, '$.rating')
        OR COALESCE(app_flag, 0) != 0
        OR user_description IS NOT NULL
        OR EXISTS (SELECT 1 FROM asset_tags WHERE asset_id = :id AND source = 'user')
        OR EXISTS (SELECT 1 FROM catalog_source_items WHERE asset_id = :id)
        OR EXISTS (SELECT 1 FROM collection_items WHERE asset_id = :id)
        OR EXISTS (SELECT 1 FROM asset_locations WHERE asset_id = :id AND source = 'manual')
        OR EXISTS (SELECT 1 FROM asset_links WHERE parent_asset_id = :id AND relation_type = 'edit_source')
    )
"""


def _user_made(connection: sqlite3.Connection, asset_id: str) -> bool:
    return connection.execute(_USER_MADE_SQL, {"id": asset_id}).fetchone() is not None


def is_only_a_sources(connection: sqlite3.Connection, asset_id: str) -> bool:
    """Whether this is the record a RAW source's scan made of a file, and no
    more: one that was a photo of the library can have been left behind (up to
    0.6.3, where the RAW it was matched to was removed), with what the user
    wrote on it. To clear a rating is to write one."""
    return connection.execute(
        "SELECT 1 FROM assets WHERE asset_id = ? AND asset_type = 'raw' "
        "AND COALESCE(rating_origin, '') != 'user' AND COALESCE(flag_origin, '') != 'user' "
        "AND NOT EXISTS (SELECT 1 FROM image_lookup_registry WHERE image_asset_id = assets.asset_id) "
        "AND NOT EXISTS (SELECT 1 FROM people_asset_index WHERE asset_id = assets.asset_id)", (asset_id,),
    ).fetchone() is not None and not _user_made(connection, asset_id)


def is_of_another(connection: sqlite3.Connection, asset_id: str, path: str) -> bool:
    """Whether this record, which a source gave the file at `path`, is a
    photo's whose file is another copy. Also one the library doesn't show any
    more (up to 0.6.3, where the RAW it was matched to was removed), as long
    as that file is there: an import of it finds what was written on it."""
    if is_photo(connection, asset_id):
        return True
    was_at = canonical_path_of(connection, asset_id)
    if was_at is None or was_at == path or is_only_a_sources(connection, asset_id):
        return False
    return bool(probe([was_at])[was_at][0] != "missing")


def goes_by(connection: sqlite3.Connection, asset_id: str, path: str) -> bool:
    """Whether the file at `path` still goes by this record, which the catalog
    has for it, and which the library doesn't show. What was a photo has its
    own file, whatever was written to it since; anywhere else, it is that
    while the file is the same. A source's goes by what was read: written over
    since, that is a copy of it, where there is one (it is matched from that
    then), and this is another."""
    from ..metadata import quick_fingerprint

    if is_of_another(connection, asset_id, path):
        return False
    if is_as_read(connection, asset_id, path):
        return True
    if is_only_a_sources(connection, asset_id):
        return not is_matched_at(connection, asset_id) or (
            is_matched_at(connection, asset_id, path) and not match_from_another_copy(connection, asset_id, path)
        )
    was_at, was = connection.execute("SELECT canonical_path, fingerprint FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()
    if was_at == path:
        return True
    with suppress(OSError):
        return not is_matched_at(connection, asset_id) and was in (quick_fingerprint(Path(path)), quick_fingerprint(Path(path), mode="head-only"))
    return False


def _held_elsewhere(connection: sqlite3.Connection, original: str, copy: str, copies: set[str]) -> bool:
    """Whether a record other than the copies being folded depends on this
    copy, so removing it would take something from that record: a photo
    that found its RAW source in it, an edit or collage made from it, a match
    the user confirmed or turned down, or a pair the original can't take over
    (it has one of its own)."""
    def outside(asset_id: object) -> bool:
        return str(asset_id) != copy and str(asset_id) not in copies

    for row in connection.execute(
        "SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id = ?", (copy,)
    ):
        if outside(row["image_asset_id"]):
            return True
    for row in connection.execute(
        "SELECT parent_asset_id, child_asset_id, relation_type, confirmed_by FROM asset_links "
        "WHERE parent_asset_id = ? OR child_asset_id = ?",
        (copy, copy),
    ):
        if str(row["parent_asset_id"]) == copy:
            if outside(row["child_asset_id"]):
                return True
        # Its own match to a RAW, made on import, goes with it; one the user
        # confirmed or turned down, or its use in a collage, does not.
        elif not (row["relation_type"] == "source_of" and row["confirmed_by"] == "system"):
            return True
    for row in connection.execute("SELECT asset_id FROM resource_set_items WHERE parent_asset_id = ?", (copy,)):
        if outside(row["asset_id"]):
            return True
    pair = connection.execute(
        "SELECT image_asset_id, raw_asset_id FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?",
        (copy, copy),
    ).fetchone()
    if pair is not None:
        partner = pair["raw_asset_id"] if str(pair["image_asset_id"]) == copy else pair["image_asset_id"]
        if outside(partner) and connection.execute(
            "SELECT 1 FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?", (original, original)
        ).fetchone() is not None:
            return True
    return False


def _with_paired_raws(connection: sqlite3.Connection, asset_ids: list[str]) -> list[str]:
    """The ids, each photo followed by the RAW paired with it. The gallery
    shows a pair as its photo, so a view's ids leave the RAW out; its original
    was moved along with the photo's and is looked for too."""
    out: list[str] = []
    for asset_id in dict.fromkeys(asset_ids):
        out.append(asset_id)
        row = connection.execute(
            "SELECT raw_asset_id FROM raw_pairs WHERE image_asset_id = ? AND state = 'paired'",
            (asset_id,),
        ).fetchone()
        if row is not None:
            out.append(str(row["raw_asset_id"]))
    return list(dict.fromkeys(out))


def relink_assets_from_folder(
    connection: sqlite3.Connection,
    folder: Path,
    asset_ids: list[str] | None = None,
    *,
    commit: bool = True,
) -> dict[str, object]:
    """Find moved originals under `folder` (recursively) and relink them in place.

    A file is a candidate when its name matches the original's (ignoring
    case); it is relinked only when its fingerprint matches too, the rule
    relink_asset applies without force. Nothing is forced: a same-named file
    with other content is reported, not linked. asset_ids None: every asset
    the catalog holds as missing. A photo paired with a RAW brings the RAW
    along (the gallery's ids are the photos only).

    Returns {relinked, not_found, mismatch, in_use, present, items}: the
    counts, and per asset {asset_id, status, new_path?, paired_raw?}. A
    paired RAW brought along is in `items` (paired_raw) but not in the counts,
    which are photos as the gallery shows them. `present` are assets
    whose original is back at its old path (their flag is put right);
    `in_use` found their file, but another record of the catalog holds it.
    """
    from ..metadata import quick_fingerprint

    root = Path(folder)
    if not root.is_dir():
        raise ValueError(f"not a folder: {root}")
    if asset_ids is None:
        rows = connection.execute(
            "SELECT asset_id, fingerprint, canonical_path, exists_on_disk FROM assets WHERE exists_on_disk = 0"
        ).fetchall()
        ids = {str(row["asset_id"]) for row in rows}
        # A missing pair is one photo: its RAW is looked for, not counted.
        companions = {
            str(row["raw_asset_id"])
            for row in connection.execute("SELECT image_asset_id, raw_asset_id FROM raw_pairs WHERE state = 'paired'")
            if str(row["image_asset_id"]) in ids and str(row["raw_asset_id"]) in ids
        }
    else:
        rows = []
        for asset_id in _with_paired_raws(connection, asset_ids):
            row = connection.execute(
                "SELECT asset_id, fingerprint, canonical_path, exists_on_disk FROM assets WHERE asset_id = ?",
                (asset_id,),
            ).fetchone()
            if row is not None:
                rows.append(row)
        companions = {str(row["asset_id"]) for row in rows} - set(asset_ids)

    # Only the names asked for are collected, so a big folder costs one walk.
    wanted = {os.path.basename(str(row["canonical_path"])).lower() for row in rows}
    found: dict[str, list[str]] = {}
    for dirpath, dirnames, filenames in os.walk(root.resolve()):
        dirnames.sort()
        for name in sorted(filenames):
            key = name.lower()
            if key in wanted:
                found.setdefault(key, []).append(os.path.join(dirpath, name))

    fingerprints: dict[str, str | None] = {}

    def fingerprint_of(path: str) -> str | None:
        if path not in fingerprints:
            try:
                fingerprints[path] = quick_fingerprint(Path(path), mode="head-tail")
            except OSError:
                fingerprints[path] = None
        return fingerprints[path]

    counts = {"relinked": 0, "not_found": 0, "mismatch": 0, "in_use": 0, "present": 0}
    items: list[dict[str, object]] = []
    for row in rows:
        asset_id = str(row["asset_id"])
        old_path = str(row["canonical_path"])
        if os.path.exists(old_path):
            if not int(row["exists_on_disk"]):
                connection.execute(
                    "UPDATE assets SET exists_on_disk = 1, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
                    (asset_id,),
                )
            if asset_id not in companions:
                counts["present"] += 1
            items.append({"asset_id": asset_id, "status": "present", **({"paired_raw": True} if asset_id in companions else {})})
            continue
        candidates = [path for path in found.get(os.path.basename(old_path).lower(), []) if path != old_path]
        matching = [path for path in candidates if fingerprint_of(path) == str(row["fingerprint"])]
        status, new_path = ("mismatch" if candidates else "not_found"), None
        for path in matching:
            outcome = relink_asset(connection, asset_id, Path(path), commit=False)
            if outcome["status"] == "relinked":
                status, new_path = "relinked", str(outcome["new_path"])
                break
            status = "in_use"
        if asset_id not in companions:
            counts[status] += 1
        items.append({
            "asset_id": asset_id,
            "status": status,
            **({"new_path": new_path} if new_path else {}),
            **({"paired_raw": True} if asset_id in companions else {}),
        })

    if commit:
        connection.commit()
    return {**counts, "items": items}


def _catalog_root(connection: sqlite3.Connection) -> Path:
    """The catalog folder (where its previews are), as the catalog records
    it, else the database's own folder."""
    row = connection.execute("SELECT catalog_path FROM catalog_info WHERE catalog_id = 1").fetchone()
    if row is not None and row[0]:
        return Path(str(row[0]))
    return Path(str(connection.execute("PRAGMA database_list").fetchone()[2])).parent


def _stored_stat(asset_row) -> dict[str, tuple[int, float]]:
    """{original: (size, mtime)} as the catalog read them: what a tombstone
    holds for a file that can't be stat'ed now."""
    from datetime import datetime

    path = str(asset_row["canonical_path"] or "")
    try:
        mtime = datetime.fromisoformat(str(asset_row["modified_time"])).timestamp()
        size = int(asset_row["file_size"])
    except (TypeError, ValueError):
        return {}
    return {path: (size, mtime)} if path else {}


def _record_tombstone(
    connection: sqlite3.Connection,
    paths: list[str],
    stored: dict[str, tuple[int, float]] | None = None,
) -> None:
    """Remember files removed from the catalog while still on disk, so a watched
    directory's catch-up scan won't auto-re-import them. We only tombstone paths
    that still exist (a disk-delete trashes the file first, so its stat fails and
    nothing is recorded — those rows would never be needed anyway).

    A file on a drive that isn't connected is still there as far as anyone
    knows (#518): it is tombstoned with the size and time the catalog read
    (`stored`), or the share's catch-up would bring it back when it returns."""
    states = probe([path for path in paths if path])
    for path in paths:
        if not path:
            continue
        state, stat = states.get(path, ("unknown", None))
        if stat is not None:
            size, mtime = int(stat.st_size), float(stat.st_mtime)
        elif state in ("offline", "unknown") and stored and path in stored:
            size, mtime = stored[path]
        else:
            continue  # gone (e.g. disk-delete) → no suppression needed
        connection.execute(
            """
            INSERT INTO deleted_files (path, file_size, mtime)
            VALUES (?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
                file_size = excluded.file_size,
                mtime = excluded.mtime,
                deleted_at = CURRENT_TIMESTAMP
            """,
            (path, size, mtime),
        )


def remove_photos(
    connection: sqlite3.Connection,
    catalog_root: Path,
    asset_ids: list[str],
    *,
    only: str | None = None,
    files: dict[str, list[str]] | None = None,
) -> dict[str, list]:
    """Take these photos out of the catalog, each with the RAW merged with it,
    if they still are what was to be taken out: `only` "rejected" ones, or
    "missing" ones, none of whose files is there; and of `files`, those and no
    others. Somebody was asked, and until they answered a photo may have been
    kept after all, found again, or paired with its RAW, or be the RAW, now
    merged into the JPG that came after it. So it is looked at here, in the
    transaction that removes it.

    Returns `removed`, a record each (delete_image_asset_from_catalog),
    `kept`, the photos that stay, and `unsure`, the ones of those that would
    go as missing, but there is no telling. One that left meanwhile is in none."""
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")
    photos = files_of(connection, asset_ids)
    states = probe([file["path"] for own in photos.values() for file in own]) if only == "missing" else {}

    unsure: list[str] = []

    def is_meant(asset_id: str) -> bool:
        paths = [file["path"] for file in photos[asset_id]]
        if files is not None and sorted(files.get(asset_id, ())) != sorted(paths):
            return False
        if connection.execute("SELECT COUNT(*) FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,)).fetchone()[0] > 1:
            return False  # more photos than the one somebody was asked about (source_twins, when there is no room to put that right)
        if only == "rejected":
            return connection.execute("SELECT app_flag FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()[0] == -1
        found = {states[path][0] for path in paths} if only else set()
        if found - {"missing"} and "present" not in found:
            unsure.append(asset_id)
        return not found - {"missing"}

    meant = [asset_id for asset_id in photos if is_meant(asset_id)]
    # The RAW of one of them may be among them too.
    records = dict.fromkeys(file["asset_id"] for asset_id in meant for file in photos[asset_id])
    removed = [delete_image_asset_from_catalog(connection, catalog_root, record, commit=False) for record in records]
    connection.commit()
    there = {*photos, *hidden_raw_ids(connection, asset_ids)}
    kept = [asset_id for asset_id in dict.fromkeys(asset_ids) if asset_id in there and asset_id not in records]
    return {"removed": removed, "kept": kept, "unsure": unsure}


# Photos at a time: how long a file that comes back can go unnoticed.
_REMOVED_AT_A_TIME = 200


def remove_missing(connection: sqlite3.Connection, catalog_root: Path, asset_ids: list[str]) -> dict[str, list]:
    """Take those of these photos out of the catalog that have no file any
    more, each looked for just before, waiting for a slow share. Returns what
    remove_photos does."""
    done: dict[str, list] = {"removed": [], "kept": [], "unsure": []}
    ids = list(dict.fromkeys(asset_ids))
    for start in range(0, len(ids), _REMOVED_AT_A_TIME):
        batch = ids[start:start + _REMOVED_AT_A_TIME]
        photos = files_of(connection, batch)
        there = {*photos, *hidden_raw_ids(connection, batch)}
        paths = {asset_id: [file["path"] for file in files] for asset_id, files in photos.items()}
        checked = verify_assets(connection, asset_ids=list(photos), catalog_root=catalog_root, patient=True)
        answer = remove_photos(connection, catalog_root, checked["missing_ids"], only="missing", files=paths)
        removed = {str(record["asset_id"]) for record in answer["removed"]}
        done["removed"] += answer["removed"]
        done["kept"] += [asset_id for asset_id in batch if asset_id in there and asset_id not in removed]
        done["unsure"] += [*checked["unsure_ids"], *answer["unsure"]]
    return done


def delete_image_asset_from_catalog(
    connection: sqlite3.Connection,
    catalog_root: Path,
    asset_id: str,
    *,
    commit: bool = True,
) -> dict[str, object]:
    asset_row = connection.execute(
        """
        SELECT asset_id, asset_type, canonical_path, file_size, modified_time
        FROM assets
        WHERE asset_id = ?
        """,
        (asset_id,),
    ).fetchone()
    # Anything in the catalog is deletable — the only guard is existence. (No
    # per-asset_type allowlist: it just breaks delete every time a new type is
    # added, and the cleanup below is type-agnostic.)
    if asset_row is None:
        raise ValueError(f"unknown asset: {asset_id}")

    # Tombstone every on-disk source file for this asset (canonical + any grouped
    # asset_files) so a watched dir won't silently re-import it later.
    file_rows = connection.execute(
        "SELECT path FROM asset_files WHERE asset_id = ?", (asset_id,)
    ).fetchall()
    tombstone_paths = {str(asset_row["canonical_path"] or "")}
    tombstone_paths.update(str(row["path"] or "") for row in file_rows)
    _record_tombstone(connection, [p for p in tombstone_paths if p], _stored_stat(asset_row))

    deleted_preview_paths: list[str] = []
    preview_rows = connection.execute(
        "SELECT relative_path FROM preview_entries WHERE asset_id = ?",
        (asset_id,),
    ).fetchall()
    for row in preview_rows:
        relative_path = str(row["relative_path"] or "")
        if not relative_path:
            continue
        preview_path = (catalog_root / relative_path).resolve()
        try:
            preview_path.unlink(missing_ok=True)
        except Exception:
            pass
        deleted_preview_paths.append(str(preview_path))
    connection.execute("DELETE FROM preview_entries WHERE asset_id = ?", (asset_id,))

    set_row = get_resource_set_for_asset(connection, asset_id)
    if set_row is not None:
        set_id = str(set_row["set_id"])
        connection.execute(
            "DELETE FROM resource_set_items WHERE set_id = ? AND asset_id = ?",
            (set_id, asset_id),
        )
        next_primary_row = connection.execute(
            """
            SELECT asset_id
            FROM resource_set_items
            WHERE set_id = ?
            ORDER BY sort_order, created_at, asset_id
            LIMIT 1
            """,
            (set_id,),
        ).fetchone()
        if next_primary_row is not None:
            next_primary_asset_id = str(next_primary_row["asset_id"])
            connection.execute(
                "UPDATE resource_sets SET primary_asset_id = ?, updated_at = CURRENT_TIMESTAMP WHERE set_id = ?",
                (next_primary_asset_id, set_id),
            )
            connection.execute(
                "UPDATE resource_set_items SET role = 'version' WHERE set_id = ? AND role = 'primary'",
                (set_id,),
            )
            connection.execute(
                "UPDATE resource_set_items SET role = 'primary' WHERE set_id = ? AND asset_id = ?",
                (set_id, next_primary_asset_id),
            )
        else:
            connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (set_id,))

    # Any remaining resource_set_items rows that point at this asset as their
    # version parent would otherwise leave a dangling FK once the asset row is
    # gone, so detach them before the final delete.
    connection.execute(
        "UPDATE resource_set_items SET parent_asset_id = NULL WHERE parent_asset_id = ?",
        (asset_id,),
    )
    connection.execute("DELETE FROM collection_items WHERE asset_id = ?", (asset_id,))
    connection.execute("DELETE FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,))
    # A photo linked to this RAW stays in the library, without one.
    connection.execute(
        f"UPDATE image_lookup_registry SET {UNLINKED}, candidate_json = '[]' WHERE raw_asset_id = ?", (asset_id,),
    )
    keep_recipes_of(connection, asset_id)
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? OR child_asset_id = ?",
        (asset_id, asset_id),
    )
    connection.execute("DELETE FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?", (asset_id, asset_id))
    # Defensive: clear any other tables keyed by this asset_id (raw cache should
    # not hold an export asset, but stale rows must not block deletion).
    connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (asset_id,))
    connection.execute("DELETE FROM asset_files WHERE asset_id = ?", (asset_id,))
    # The FK cascade would clear asset_locations but not its R*Tree row.
    delete_asset_location(connection, asset_id)
    connection.execute("DELETE FROM assets WHERE asset_id = ?", (asset_id,))

    if commit:
        connection.commit()

    return {
        "asset_id": asset_id,
        "image_path": str(asset_row["canonical_path"]),
        "preview_files_deleted": deleted_preview_paths,
    }


def summary(connection: sqlite3.Connection) -> dict[str, int]:
    # Count assets directly from `assets` (covered by idx_assets_type_exists)
    # instead of three separate COUNT(DISTINCT asset_files.asset_id) JOINs:
    # every asset has a primary asset_files row (enforced by upserts and
    # _backfill_asset_files), and the 3-way join scanned hundreds of MB on
    # catalogs with 100k+ indexed RAW sources.
    by_type = {
        row[0]: int(row[1])
        for row in connection.execute(
            "SELECT asset_type, COUNT(*) FROM assets WHERE exists_on_disk = 1 GROUP BY asset_type"
        ).fetchall()
    }
    previews = {
        row[0]: int(row[1])
        for row in connection.execute(
            "SELECT kind, COUNT(*) FROM preview_entries WHERE status = 'ready' AND kind IN ('preview', 'preview-hd') GROUP BY kind"
        ).fetchall()
    }
    by_match = {
        row[0]: int(row[1])
        for row in connection.execute(
            "SELECT match_status, COUNT(*) FROM image_lookup_registry GROUP BY match_status"
        ).fetchall()
    }
    raw_cache_row = connection.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN metadata_level != 'full' OR enrichment_status != 'done' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN metadata_level = 'full' AND enrichment_status = 'done' THEN 1 ELSE 0 END), 0)
        FROM raw_metadata_cache
        """
    ).fetchone()
    # All Assets, Rated, Look-alikes and Recently Added share the same base
    # view scope (including HIDDEN_RAW_CLAUSE) in one pass.
    views = count_summary_views(connection)
    return {
        "assets": sum(by_type.values()),
        "raw_assets": by_type.get("raw", 0),
        "image_assets": by_type.get("image", 0),
        "audio_assets": by_type.get("audio", 0),
        "browse_assets": views["browse_assets"],
        "roots": int(connection.execute("SELECT COUNT(*) FROM catalog_roots WHERE is_active = 1").fetchone()[0]),
        "preview_ready": previews.get("preview", 0),
        "preview_hd_ready": previews.get("preview-hd", 0),
        "pending_matches": by_match.get("pending_confirmation", 0),
        "confirmed_matches": by_match.get("auto_bound", 0) + by_match.get("manual_confirmed", 0),
        "unmatched_images": by_match.get("unmatched", 0),
        "raw_fast_only": int(raw_cache_row[0]),
        "raw_enriched": int(raw_cache_row[1]),
        "rated_count": views["rated_count"],
        "lookalike_count": views["lookalike_count"],
        "recently_added_count": views["recently_added_count"],
    }


# ---------------------------------------------------------------------------
# Collections
# ---------------------------------------------------------------------------
