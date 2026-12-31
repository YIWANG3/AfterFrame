"""Folders: the directories on disk the library's photos live in, as a
read-only mirror (docs/collections-and-folders-design.md §5).

Nothing is stored: the tree is derived from the photos' paths every time it
is asked for, so it follows the disk (and relinks) without bookkeeping. The
app never changes a folder; the only writes here are relinks of the photos
under one (`locate_folder`), the folder-level form of db.maintenance's, and
taking a removed folder off the import's list (`forget_image_roots`).
"""
from __future__ import annotations

import ntpath
import os
import posixpath
import sqlite3
from pathlib import Path

from ..source_presence import probe
from .capture_time import shot_here
from .raw_pairs import HIDDEN_RAW_CLAUSE

# The photos the gallery's All Assets shows: a merged pair's RAW is not one
# (it travels with its JPG), as everywhere else in the gallery.
_LIBRARY_WHERE = (
    "registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation') "
    f"AND {HIDDEN_RAW_CLAUSE}"
)


def _flavour(path: str):
    """The path module a stored path was written with: a Windows path has a
    drive or backslashes and no forward slash."""
    if "\\" in path and "/" not in path:
        return ntpath
    if len(path) >= 2 and path[1] == ":":
        return ntpath
    return posixpath


def _volume_of(path: str) -> tuple[str, str]:
    """(volume root, volume name) of an absolute path. macOS mounts other
    disks under /Volumes/<name>; Windows names a drive. "" is the startup disk."""
    flavour = _flavour(path)
    if flavour is ntpath:
        drive = ntpath.splitdrive(path)[0]
        return (drive + "\\" if drive else "\\"), drive
    parts = path.split("/")
    if len(parts) > 2 and parts[1] == "Volumes" and parts[2]:
        return f"/Volumes/{parts[2]}", parts[2]
    return "/", ""


def _ancestors(directory: str, root: str) -> list[str]:
    """`directory` and every directory above it up to `root`, deepest first."""
    flavour = _flavour(directory)
    out = []
    current = directory
    while True:
        out.append(current)
        if current == root:
            break
        parent = flavour.dirname(current)
        if parent == current or len(parent) < len(root):
            break
        current = parent
    return out


def _under(path: str, directory: str) -> bool:
    """`path` is inside `directory`, compared without case (§5.1)."""
    prefix = directory.rstrip("/\\")
    if not prefix:
        return False
    return path.lower().startswith(prefix.lower()) and path[len(prefix):len(prefix) + 1] in ("/", "\\")


def _same_folder(one: str, other: str) -> bool:
    return one.rstrip("/\\").lower() == other.rstrip("/\\").lower()


# How many of a folder's newest photos make its cover mosaic (as a collection's).
COVER_COUNT = 4


def list_folders(connection: sqlite3.Connection, *, exclude_under: Path | str | None = None) -> dict[str, object]:
    """The folder tree as flat rows: {path, name, parent, volume, direct,
    total}. `direct` counts the photos right in that directory, `total` the
    ones in it and below. `parent` is None for a top folder.

    For the manager page each row also carries, over the photos in it and
    below: `missing` (originals not found on disk at the last check),
    `captured_from` / `captured_to` (their capture-time span),
    `last_imported_at`, and `cover_relative_paths`, the previews of its
    newest-imported `COVER_COUNT` photos that have one (catalog-relative,
    newest first). All from the one pass over the photos.

    Per volume, each branch's directories above the photos that hold none
    themselves and lead to a single child are folded away: photos all under
    /Users/me/Pictures/2024/… show "2024" at the top, not a chain from /.
    Only directories that hold photos (themselves or below) appear.

    `exists` is whether the folder answered on disk. They are asked in
    parallel and within source_presence's time budget, as the cards in view
    are: one by one, a library's folders on a busy network share took 5 to
    13 s (docs/review/2026-12-05-前后台资源争用梳理.md, B4). A folder on a
    drive that isn't connected is not there; one on a share that didn't
    answer in time is not known to be gone, so it is taken to be there (a
    photo's original is never missing for that either, #518).

    `exclude_under` is the catalog's own folder: the versions the app writes
    there (crops, text, frames in derived/) are its own files, not a folder
    the user keeps photos in, so they are left out of the tree."""
    # Newest import first, so the first previews a folder meets are its cover.
    rows = connection.execute(
        f"""
        SELECT assets.canonical_path AS path,
               assets.exists_on_disk AS present,
               assets.created_at AS imported_at,
               NULLIF({shot_here("assets.meta_capture_time")}, '') AS captured,
               (SELECT pe.relative_path FROM preview_entries pe
                 WHERE pe.asset_id = assets.asset_id AND pe.kind = 'preview' AND pe.status = 'ready'
                 LIMIT 1) AS preview
        FROM image_lookup_registry AS registry
        JOIN assets ON assets.asset_id = registry.image_asset_id
        WHERE {_LIBRARY_WHERE}
        ORDER BY assets.created_at DESC, assets.asset_id
        """
    ).fetchall()
    excluded = str(exclude_under) if exclude_under else ""

    direct: dict[str, int] = {}
    total: dict[str, int] = {}
    children: dict[str, set[str]] = {}
    volume_of: dict[str, tuple[str, str]] = {}
    missing: dict[str, int] = {}
    captured_from: dict[str, str] = {}
    captured_to: dict[str, str] = {}
    last_imported: dict[str, str] = {}
    covers: dict[str, list[str]] = {}
    for row in rows:
        path = str(row["path"] or "")
        if not path or (excluded and _under(path, excluded)):
            continue
        flavour = _flavour(path)
        directory = flavour.dirname(path)
        root, name = _volume_of(path)
        direct[directory] = direct.get(directory, 0) + 1
        chain = _ancestors(directory, root)
        gone = not int(row["present"] or 0)
        captured = str(row["captured"]) if row["captured"] else None
        imported = str(row["imported_at"]) if row["imported_at"] else None
        preview = str(row["preview"]) if row["preview"] else None
        for index, node in enumerate(chain):
            total[node] = total.get(node, 0) + 1
            volume_of.setdefault(node, (root, name))
            if gone:
                missing[node] = missing.get(node, 0) + 1
            if captured:
                if node not in captured_from or captured < captured_from[node]:
                    captured_from[node] = captured
                if node not in captured_to or captured > captured_to[node]:
                    captured_to[node] = captured
            if imported:
                last_imported.setdefault(node, imported)
            if preview:
                cover = covers.setdefault(node, [])
                if len(cover) < COVER_COUNT:
                    cover.append(preview)
            if index + 1 < len(chain):
                children.setdefault(chain[index + 1], set()).add(node)

    # The tops: from each volume's root, every branch walks down on its own
    # while the directory holds no photo and leads to a single child. Photos
    # under /Users/me/Pictures/2024 and /Volumes/T7/Shoots read "2024" and
    # "Shoots", whatever else the disk holds beside them.
    def fold(node: str) -> str:
        while direct.get(node, 0) == 0 and len(children.get(node, ())) == 1:
            node = next(iter(children[node]))
        return node

    tops: list[str] = []
    for root in sorted({volume for volume, _ in volume_of.values()}):
        if direct.get(root, 0):
            tops.append(root)
        else:
            tops.extend(fold(child) for child in sorted(children.get(root, ())))

    folders: list[dict[str, object]] = []

    def walk(node: str, parent: str | None) -> None:
        root, volume_name = volume_of[node]
        flavour = _flavour(node)
        folders.append({
            "path": node,
            "name": flavour.basename(node.rstrip("/\\")) or node,
            "parent": parent,
            "volume": volume_name,
            "volume_root": root,
            "direct": direct.get(node, 0),
            "total": total.get(node, 0),
            "exists": True,  # asked below, all at once
            "missing": missing.get(node, 0),
            "captured_from": captured_from.get(node),
            "captured_to": captured_to.get(node),
            "last_imported_at": last_imported.get(node),
            "cover_relative_paths": covers.get(node, []),
        })
        for child in sorted(children.get(node, ()), key=lambda value: value.lower()):
            walk(child, node)

    for top in sorted(tops, key=lambda value: (volume_of[value][1].lower(), value.lower())):
        walk(top, None)
    answers = probe([str(folder["path"]) for folder in folders])
    for folder in folders:
        folder["exists"] = answers[str(folder["path"])][0] in ("present", "unknown")
    return {"folders": folders}


def folder_clause(path: str, descendants: bool = True) -> tuple[str, list[object]]:
    """WHERE fragment on `assets` for the photos in a folder (and below)."""
    flavour = _flavour(path)
    sep = "\\" if flavour is ntpath else "/"
    prefix = path.rstrip("/\\") + sep
    escaped = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    clause = "assets.canonical_path LIKE ? ESCAPE '\\'"
    params: list[object] = [escaped + "%"]
    if not descendants:
        clause += f" AND instr(substr(assets.canonical_path, {len(prefix) + 1}), ?) = 0"
        params.append(sep)
    return clause, params


def forget_image_roots(connection: sqlite3.Connection, folders: list[str], *, commit: bool = True) -> int:
    """The user took these folders out of the library: stop going over them.

    Every folder an import named is kept in `catalog_roots`, and Add RAW
    Sources and Run Import go over all of them again. Nothing took one off
    that list, so a folder removed from the library, and from the disk, was
    looked for ever after (#789). This drops the ones at or below `folders`
    that hold nothing of the library's any more. One that still does (a file
    the Trash refused, a RAW source) stays: the app may only show files under
    a folder on that list. So does every one while an import runs, which may
    be filling it. Returns how many were dropped."""
    if connection.execute(
        "SELECT 1 FROM jobs WHERE job_type = 'import' AND status IN ('queued', 'running', 'paused') LIMIT 1"
    ).fetchone() is not None:
        return 0
    forgotten = 0
    for row in connection.execute("SELECT root_id, path FROM catalog_roots WHERE root_type = 'image'").fetchall():
        root = str(row["path"])
        if not any(_same_folder(root, folder) or _under(root, folder) for folder in folders):
            continue
        clause, params = folder_clause(root)
        if connection.execute(
            f"SELECT 1 FROM assets WHERE {clause} OR assets.canonical_path = ? LIMIT 1", [*params, root]
        ).fetchone() is None:
            connection.execute("DELETE FROM catalog_roots WHERE root_id = ?", (row["root_id"],))
            forgotten += 1
    if commit:
        connection.commit()
    return forgotten


def locate_folder(
    connection: sqlite3.Connection,
    old_dir: Path | str,
    new_dir: Path | str,
    *,
    commit: bool = True,
) -> dict[str, object]:
    """A folder moved on disk: point every photo under `old_dir` at the same
    place under `new_dir`, each one checked by its fingerprint the way a
    single relink is (db.maintenance.relink_asset, never forced). RAWs paired
    with those photos are under it too and come along.

    Returns {relinked, not_found, mismatch, in_use, present}: the counts of
    the photos as the gallery shows them (a merged pair's RAW is not
    counted), and `items` per asset."""
    from .maintenance import relink_asset

    old = str(old_dir).rstrip("/\\")
    new = Path(new_dir)
    if not new.is_dir():
        raise ValueError(f"not a folder: {new}")
    new_root = str(new.resolve())
    clause, params = folder_clause(old)
    rows = connection.execute(
        f"SELECT asset_id, canonical_path, exists_on_disk FROM assets WHERE {clause}",
        params,
    ).fetchall()
    hidden = {
        str(row[0])
        for row in connection.execute(f"SELECT asset_id FROM assets WHERE NOT ({HIDDEN_RAW_CLAUSE})")
    }

    counts = {"relinked": 0, "not_found": 0, "mismatch": 0, "in_use": 0, "present": 0}
    items: list[dict[str, object]] = []
    for row in rows:
        asset_id = str(row["asset_id"])
        old_path = str(row["canonical_path"])
        counted = asset_id not in hidden
        if os.path.exists(old_path):
            if not int(row["exists_on_disk"]):
                connection.execute(
                    "UPDATE assets SET exists_on_disk = 1, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
                    (asset_id,),
                )
            status, new_path = "present", None
        else:
            relative = old_path[len(old) + 1:]
            target = Path(new_root, *relative.replace("\\", "/").split("/"))
            if not target.exists():
                status, new_path = "not_found", None
            else:
                outcome = relink_asset(connection, asset_id, target, commit=False)
                status = {"relinked": "relinked", "fingerprint_mismatch": "mismatch", "path_in_use": "in_use"}[str(outcome["status"])]
                new_path = str(outcome["new_path"]) if status == "relinked" else None
        if counted:
            counts[status] += 1
        items.append({"asset_id": asset_id, "status": status, **({"new_path": new_path} if new_path else {})})

    if commit:
        connection.commit()
    return {**counts, "items": items}
