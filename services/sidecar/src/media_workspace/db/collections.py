"""Albums CRUD + membership: manual folders, and smart collections whose
contents are a saved filter (see smart_rules.py).

Folders nest: parent_collection_id names the folder a folder sits in (NULL at
the top level), any depth. Only manual folders take part — a smart collection
is neither a parent nor a child. Deleting a folder deletes the folders under
it; a folder's view may read its whole subtree (collection_scope.py).

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from uuid import uuid4

from .browse import count_image_assets
from .capture_time import shot_here
from .collection_scope import scope_collection_ids, subtree_ids
from .raw_pairs import MERGED_RAW_ID_SQL, hidden_raw_ids
from .smart_rules import normalize_rules, parse_rules


def _collection_id() -> str:
    return f"col_{uuid4().hex[:16]}"


def list_collections(connection: sqlite3.Connection) -> list[dict]:
    rows = connection.execute(
        """
        SELECT c.*, COALESCE(counts.cnt, 0) AS item_count
        FROM collections c
        LEFT JOIN (
            SELECT collection_id, COUNT(*) AS cnt FROM collection_items GROUP BY collection_id
        ) counts ON counts.collection_id = c.collection_id
        ORDER BY c.sort_order, c.name
        """
    ).fetchall()
    collections = [dict(r) for r in rows]
    stats = collection_stats(connection)
    subtree_counts = _subtree_counts(connection)
    for collection in collections:
        collection.update(stats.get(collection["collection_id"]) or empty_stats())
        if collection["kind"] != "smart":
            collection["subtree_count"] = subtree_counts.get(collection["collection_id"], collection["item_count"])
            continue
        collection["parent_collection_id"] = None
        rules = parse_rules(collection["rules_json"])
        collection["rules"] = rules
        collection["item_count"] = (
            count_image_assets(connection, "all", base=rules) if rules else 0
        )
        collection["subtree_count"] = collection["item_count"]
    _add_tree_fields(collections)
    return collections


# ── Nesting ────────────────────────────────────────────────────────────────

def _add_tree_fields(collections: list[dict]) -> None:
    """`depth` (0 at the top level) and `path` (ancestor names then the
    folder's own, " / " between) on every row, in place. A parent that is not
    in the list, or a cycle in the data, ends the walk: the folder then reads
    as top-level rather than crashing the sidebar."""
    by_id = {c["collection_id"]: c for c in collections if c["kind"] == "manual"}
    for collection in collections:
        names = [collection["name"]]
        seen = {collection["collection_id"]}
        parent_id = collection.get("parent_collection_id") if collection["kind"] == "manual" else None
        while parent_id and parent_id in by_id and parent_id not in seen:
            seen.add(parent_id)
            names.append(by_id[parent_id]["name"])
            parent_id = by_id[parent_id].get("parent_collection_id")
        collection["depth"] = len(names) - 1
        collection["path"] = " / ".join(reversed(names))


# Per folder (root_id), each distinct photo in it or in any folder under it,
# with when it last joined one of them. The recursive UNION ends on a cycle in
# the data. What the sidebar shows for a collapsed folder, and what the folder
# opens to with "include subfolders" on (the default).
_SUBTREE_MEMBERS_CTE = """
    WITH RECURSIVE tree(root_id, collection_id) AS (
        SELECT collection_id, collection_id FROM collections WHERE kind = 'manual'
        UNION
        SELECT tree.root_id, c.collection_id
        FROM collections c JOIN tree ON c.parent_collection_id = tree.collection_id
    ),
    members AS (
        SELECT tree.root_id, ci.asset_id, MAX(ci.added_at) AS added_at
        FROM tree JOIN collection_items ci ON ci.collection_id = tree.collection_id
        GROUP BY tree.root_id, ci.asset_id
    )
"""


def _subtree_counts(connection: sqlite3.Connection) -> dict[str, int]:
    """Per folder, how many distinct photos sit in it or in any folder under
    it — the count a collapsed folder shows. One recursive query; folders
    whose subtree holds nothing are absent."""
    return {
        row[0]: int(row[1])
        for row in connection.execute(
            f"{_SUBTREE_MEMBERS_CTE} SELECT root_id, COUNT(*) FROM members GROUP BY root_id"
        )
    }


def _manual_folder(connection: sqlite3.Connection, collection_id: str) -> sqlite3.Row:
    row = connection.execute(
        "SELECT collection_id, kind, parent_collection_id FROM collections WHERE collection_id = ?", (collection_id,)
    ).fetchone()
    if row is None:
        raise ValueError(f"Unknown folder: {collection_id}")
    return row


def _check_parent(connection: sqlite3.Connection, parent_id: str | None) -> None:
    if parent_id is None:
        return
    parent = _manual_folder(connection, parent_id)
    if parent["kind"] != "manual":
        raise ValueError("A smart collection cannot hold folders")


def _top_of_siblings(connection: sqlite3.Connection, parent_id: str | None) -> int:
    """The sort_order above every folder at this level: new and moved
    folders land on top, where the sidebar opens the name field."""
    row = connection.execute(
        "SELECT COALESCE(MIN(sort_order), 1) - 1 FROM collections WHERE kind = 'manual' AND parent_collection_id IS ?",
        (parent_id,),
    ).fetchone()
    return int(row[0])


def _bottom_of_siblings(connection: sqlite3.Connection, parent_id: str | None) -> int:
    """The sort_order below every folder at this level."""
    row = connection.execute(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM collections WHERE kind = 'manual' AND parent_collection_id IS ?",
        (parent_id,),
    ).fetchone()
    return int(row[0])


def move_collection(connection: sqlite3.Connection, collection_id: str, parent_id: str | None) -> dict:
    """Put a folder inside another (or at the top level with parent_id None),
    on top of its new siblings. Refused for smart collections, for a parent
    that is the folder itself or sits under it, and for a smart collection as
    parent. Returns the folder's new place."""
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _manual_folder(connection, collection_id)
        if row["kind"] != "manual":
            raise ValueError("A smart collection cannot be moved into a folder")
        parent_id = parent_id or None
        _check_parent(connection, parent_id)
        if parent_id is not None and parent_id in subtree_ids(connection, collection_id):
            raise ValueError("A folder cannot be moved into itself or into one of its own folders")
        if row["parent_collection_id"] == parent_id:
            return {"collection_id": collection_id, "parent_collection_id": parent_id, "moved": False}
        connection.execute(
            "UPDATE collections SET parent_collection_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE collection_id = ?",
            (parent_id, _top_of_siblings(connection, parent_id), collection_id),
        )
    return {"collection_id": collection_id, "parent_collection_id": parent_id, "moved": True}


# ── Folder statistics (docs/folders-page-plan.md §4.1) ─────────────────────

# How many of a folder's newest photos make its cover mosaic.
COVER_COUNT = 4


def empty_stats() -> dict:
    """The stats shape of a folder with nothing in it (and of smart collections)."""
    return {"last_added_at": None, "captured_from": None, "captured_to": None, "cover_relative_paths": []}


def collection_stats(connection: sqlite3.Connection) -> dict[str, dict]:
    """Per folder, what the folder page shows besides the count: when a photo
    last joined, the capture-time span of its photos, and the previews of its
    newest `COVER_COUNT` photos (the first is the single cover). Like
    `subtree_count`, a folder's photos include those of the folders under it,
    so a folder holding only subfolders shows theirs rather than "empty". Two
    passes over collection_items, no per-folder queries. Folders without
    items are absent; callers fill in `empty_stats()`."""
    stats: dict[str, dict] = {}
    for row in connection.execute(
        f"""
        {_SUBTREE_MEMBERS_CTE}
        SELECT members.root_id AS collection_id,
               MAX(members.added_at) AS last_added_at,
               MIN(NULLIF({shot_here("a.meta_capture_time")}, '')) AS captured_from,
               MAX(NULLIF({shot_here("a.meta_capture_time")}, '')) AS captured_to
        FROM members
        JOIN assets a ON a.asset_id = members.asset_id
        GROUP BY members.root_id
        """
    ):
        stats[row["collection_id"]] = {
            "last_added_at": row["last_added_at"],
            "captured_from": row["captured_from"],
            "captured_to": row["captured_to"],
            "cover_relative_paths": [],
        }
    # Newest added first; a photo without a ready preview is skipped, so the
    # mosaic never shows a hole for it.
    for row in connection.execute(
        f"""
        {_SUBTREE_MEMBERS_CTE}
        SELECT collection_id, relative_path FROM (
            SELECT members.root_id AS collection_id, pe.relative_path,
                   ROW_NUMBER() OVER (
                       PARTITION BY members.root_id ORDER BY members.added_at DESC, members.asset_id
                   ) AS rn
            FROM members
            JOIN preview_entries pe
              ON pe.asset_id = members.asset_id AND pe.kind = 'preview' AND pe.status = 'ready'
        )
        WHERE rn <= ?
        ORDER BY collection_id, rn
        """,
        (COVER_COUNT,),
    ):
        entry = stats.get(row["collection_id"])
        if entry is not None:
            entry["cover_relative_paths"].append(row["relative_path"])
    return stats


def _checked_rules_json(rules_json: str) -> str:
    try:
        rules = json.loads(rules_json)
    except json.JSONDecodeError as error:
        raise ValueError(f"Smart collection rules are not valid JSON: {error}") from error
    return json.dumps(normalize_rules(rules), ensure_ascii=False)


def create_collection(
    connection: sqlite3.Connection,
    name: str,
    kind: str = "manual",
    rules_json: str = "[]",
    commit: bool = True,
    parent_id: str | None = None,
    at_end: bool = False,
) -> dict:
    """`parent_id` puts a new folder inside that folder; smart collections
    never nest and refuse one. A new folder goes on top of its siblings,
    or below them with `at_end` (folders made from a tree on disk, which
    keep its order)."""
    parent_id = parent_id or None
    if kind == "smart":
        rules_json = _checked_rules_json(rules_json)
        if parent_id is not None:
            raise ValueError("A smart collection cannot sit inside a folder")
    else:
        _check_parent(connection, parent_id)
    collection_id = _collection_id()
    # A new folder goes on top of its siblings' custom order, where the sidebar
    # opens its name field; smart collections keep going to the end of theirs.
    if kind == "manual":
        position = _bottom_of_siblings(connection, parent_id) if at_end else _top_of_siblings(connection, parent_id)
    else:
        position = int(connection.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM collections").fetchone()[0])
    connection.execute(
        """
        INSERT INTO collections (collection_id, name, kind, rules_json, sort_order, parent_collection_id)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (collection_id, name, kind, rules_json, position, parent_id),
    )
    if commit:
        connection.commit()
    return {"collection_id": collection_id, "name": name, "kind": kind, "parent_collection_id": parent_id}


def update_collection(
    connection: sqlite3.Connection,
    collection_id: str,
    name: str | None = None,
    rules_json: str | None = None,
    sort_order: int | None = None,
    commit: bool = True,
) -> None:
    parts: list[str] = []
    params: list[object] = []
    if name is not None:
        parts.append("name = ?")
        params.append(name)
    if rules_json is not None:
        kind = connection.execute("SELECT kind FROM collections WHERE collection_id = ?", (collection_id,)).fetchone()
        parts.append("rules_json = ?")
        params.append(_checked_rules_json(rules_json) if kind is not None and kind[0] == "smart" else rules_json)
    if sort_order is not None:
        parts.append("sort_order = ?")
        params.append(sort_order)
    if not parts:
        return
    parts.append("updated_at = CURRENT_TIMESTAMP")
    params.append(collection_id)
    connection.execute(
        f"UPDATE collections SET {', '.join(parts)} WHERE collection_id = ?",
        params,
    )
    if commit:
        connection.commit()


def reorder_collections(connection: sqlite3.Connection, collection_ids: list[str], parent_id: str | None = None) -> None:
    """Save the complete order of one level — the folders directly under
    `parent_id` (the top level with None) — atomically; reject stale lists."""
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        current = {r[0] for r in connection.execute(
            "SELECT collection_id FROM collections WHERE kind = 'manual' AND parent_collection_id IS ?",
            (parent_id or None,),
        )}
        if len(collection_ids) != len(current) or set(collection_ids) != current:
            raise ValueError("Folder list changed; reload and try again")
        connection.executemany(
            "UPDATE collections SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE collection_id = ?",
            [(index, collection_id) for index, collection_id in enumerate(collection_ids)],
        )


def delete_collection(connection: sqlite3.Connection, collection_id: str, commit: bool = True) -> list[str]:
    """Delete a collection and, for a folder, every folder under it (their
    memberships go with them; the photos stay). Returns the ids deleted,
    the folder asked for first."""
    ids = subtree_ids(connection, collection_id)
    connection.execute(
        f"DELETE FROM collections WHERE collection_id IN ({', '.join('?' for _ in ids)})",
        ids,
    )
    if commit:
        connection.commit()
    return ids


def add_collection_items(
    connection: sqlite3.Connection,
    collection_id: str,
    asset_ids: list[str],
    commit: bool = True,
) -> int:
    kind = connection.execute("SELECT kind FROM collections WHERE collection_id = ?", (collection_id,)).fetchone()
    if kind is not None and kind[0] == "smart":
        raise ValueError("A smart collection fills itself from its rules; photos cannot be added to it")
    # The RAW of a merged RAW+JPG pair is in no folder: its JPG is (raw_pairs).
    hidden = hidden_raw_ids(connection, asset_ids)
    added = 0
    for asset_id in asset_ids:
        if asset_id in hidden:
            continue
        added += connection.execute(
            "INSERT OR IGNORE INTO collection_items (collection_id, asset_id) VALUES (?, ?)",
            (collection_id, asset_id),
        ).rowcount
    if commit:
        connection.commit()
    return added


def missing_from_collection(connection: sqlite3.Connection, collection_id: str, asset_ids: list[str]) -> list[str]:
    """The ones of these photos `add_collection_items` would put in."""
    skip = hidden_raw_ids(connection, asset_ids)
    skip |= {row[0] for row in connection.execute(
        "SELECT asset_id FROM collection_items WHERE collection_id = ?", (collection_id,))}
    return [asset_id for asset_id in dict.fromkeys(asset_ids) if asset_id not in skip]


def _under_path_clause(column: str, paths: list[Path]) -> tuple[str, list[object]]:
    """`column` is one of these files, or inside one of these folders."""
    clauses: list[str] = []
    params: list[object] = []
    for path in paths:
        resolved = str(Path(path).expanduser().resolve())
        escaped = resolved.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        inside = escaped.rstrip("\\/") + ("\\\\" if os.sep == "\\" else os.sep) + "%"
        clauses.append(f"({column} = ? OR {column} LIKE ? ESCAPE '\\')")
        params.extend([resolved, inside])
    return " OR ".join(clauses), params


def add_collection_paths(
    connection: sqlite3.Connection,
    collection_id: str,
    paths: list[Path],
    commit: bool = True,
    mirror: bool = False,
) -> dict[str, int]:
    """Put the photos at these paths into a folder: a file, or everything
    under a folder on disk, as far as the catalog holds it. A Finder folder
    dropped on the sidebar is imported and filed in one go; the import runs
    as a job, so this is asked again as it lands and adds only what is new
    (the photos the catalog already had go in on the first call).

    `mirror` keeps the folders on disk: a photo in a subfolder of a dropped
    folder goes into a folder of the same name inside this one, made the
    first time a photo needs it (so a subfolder without photos makes none)
    and found again by its name after that. Only the photos directly in the
    dropped folder, and dropped files, go into this folder itself."""
    if not paths:
        return {"matched": 0, "added": 0, **({"folders_created": 0} if mirror else {})}
    where, params = _under_path_clause("registry.image_path", paths)
    rows = connection.execute(
        f"""
        SELECT assets.asset_id, registry.image_path
        FROM image_lookup_registry AS registry
        JOIN assets ON assets.asset_id = registry.image_asset_id
        WHERE assets.asset_type IN ('image', 'video', 'raw', 'audio') AND ({where})
        ORDER BY registry.image_path
        """,
        params,
    ).fetchall()
    if not mirror:
        added = add_collection_items(connection, collection_id, [row[0] for row in rows], commit=commit)
        return {"matched": len(rows), "added": added}

    roots = [Path(path).expanduser().resolve() for path in paths]
    folders: dict[tuple[str, ...], str] = {(): collection_id}
    created = 0

    def folder_for(parts: tuple[str, ...]) -> str:
        nonlocal created
        if parts in folders:
            return folders[parts]
        parent_id = folder_for(parts[:-1])
        found = connection.execute(
            "SELECT collection_id FROM collections WHERE kind = 'manual' AND parent_collection_id IS ? AND name = ? "
            "ORDER BY sort_order, created_at LIMIT 1",
            (parent_id, parts[-1]),
        ).fetchone()
        if found is None:
            found = (create_collection(connection, parts[-1], parent_id=parent_id, at_end=True, commit=False)["collection_id"],)
            created += 1
        folders[parts] = found[0]
        return found[0]

    by_folder: dict[str, list[str]] = {}
    for asset_id, image_path in rows:
        parts: tuple[str, ...] = ()
        image = Path(image_path)
        # The deepest dropped folder that holds it decides where it goes.
        for root in sorted(roots, key=lambda value: len(value.parts), reverse=True):
            try:
                parts = image.parent.relative_to(root).parts
            except ValueError:
                continue
            break
        by_folder.setdefault(folder_for(parts), []).append(asset_id)
    added = 0
    for folder_id, asset_ids in by_folder.items():
        added += add_collection_items(connection, folder_id, asset_ids, commit=False)
    if commit:
        connection.commit()
    return {"matched": len(rows), "added": added, "folders_created": created}


def move_collection_items(
    connection: sqlite3.Connection,
    from_id: str,
    to_id: str,
    asset_ids: list[str],
    include_descendants: bool = False,
) -> dict:
    """Move photos from one folder to another, as one change: out of `from_id`
    (with `include_descendants`, out of every folder under it too, as Remove
    does from a view showing them) and into `to_id`. Returns what undoing it
    needs: `removed`, the memberships taken away with when each photo had
    joined, and `added`, the photos `to_id` did not hold before
    (`undo_move_collection_items`)."""
    if from_id == to_id:
        return {"removed": [], "added": [], "moved": 0}
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        target = connection.execute("SELECT kind FROM collections WHERE collection_id = ?", (to_id,)).fetchone()
        if target is None:
            raise ValueError(f"No such collection: {to_id}")
        folder_ids = scope_collection_ids(connection, from_id, include_descendants)
        marks = ", ".join("?" for _ in folder_ids)
        removed: list[dict] = []
        for asset_id in asset_ids:
            rows = connection.execute(
                f"SELECT collection_id, added_at FROM collection_items WHERE collection_id IN ({marks}) AND asset_id = ?",
                (*folder_ids, asset_id),
            ).fetchall()
            removed.extend({"collection_id": row[0], "asset_id": asset_id, "added_at": row[1]} for row in rows)
        held = {
            row[0] for row in connection.execute(
                f"SELECT asset_id FROM collection_items WHERE collection_id = ? AND asset_id IN ({', '.join('?' for _ in asset_ids) or 'NULL'})",
                (to_id, *asset_ids),
            )
        }
        remove_collection_items(connection, from_id, asset_ids, commit=False, include_descendants=include_descendants)
        add_collection_items(connection, to_id, asset_ids, commit=False)
        now_held = {
            row[0] for row in connection.execute(
                f"SELECT asset_id FROM collection_items WHERE collection_id = ? AND asset_id IN ({', '.join('?' for _ in asset_ids) or 'NULL'})",
                (to_id, *asset_ids),
            )
        }
    # A photo the target held before stays out of `added`: when the target
    # is under the source it was taken out and put back, and undo restores
    # its old membership from `removed`.
    added = [asset_id for asset_id in asset_ids if asset_id in now_held and asset_id not in held]
    return {"removed": removed, "added": added, "moved": len(now_held)}


def undo_move_collection_items(connection: sqlite3.Connection, to_id: str, removed: list[dict], added: list[str]) -> None:
    """Put a move back: the photos it added to `to_id` leave it, and every
    membership it took away returns with its old join time."""
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        for asset_id in added:
            connection.execute("DELETE FROM collection_items WHERE collection_id = ? AND asset_id = ?", (to_id, asset_id))
        for item in removed:
            connection.execute(
                "INSERT OR REPLACE INTO collection_items (collection_id, asset_id, added_at) "
                "SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM collections WHERE collection_id = ?)",
                (item["collection_id"], item["asset_id"], item["added_at"], item["collection_id"]),
            )


def collection_contents(connection: sqlite3.Connection, collection_ids: list[str]) -> dict:
    """What deleting these folders would leave without a folder: the photos
    in them and in the folders under them, apart from those some other folder
    also holds. Deleting a folder can take its photos out of the library, or
    off the disk; a photo filed elsewhere too is not this folder's to take.
    A merged RAW+JPG pair is one photo, with both its files."""
    doomed: list[str] = []
    for collection_id in collection_ids:
        for folder_id in subtree_ids(connection, collection_id):
            if folder_id not in doomed:
                doomed.append(folder_id)
    if not doomed:
        return {"folders": 0, "total": 0, "shared": 0, "photos": []}
    marks = ", ".join("?" for _ in doomed)
    rows = connection.execute(
        f"""
        SELECT assets.asset_id, registry.image_path,
               (SELECT pair.canonical_path FROM assets AS pair WHERE pair.asset_id = {MERGED_RAW_ID_SQL}) AS pair_raw_path,
               EXISTS (
                   SELECT 1 FROM collection_items other
                   JOIN collections c ON c.collection_id = other.collection_id
                   WHERE other.asset_id = assets.asset_id AND c.kind = 'manual'
                     AND other.collection_id NOT IN ({marks})
               ) AS elsewhere
        FROM assets
        JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
        WHERE assets.asset_id IN (SELECT asset_id FROM collection_items WHERE collection_id IN ({marks}))
        ORDER BY registry.image_path
        """,
        [*doomed, *doomed],
    ).fetchall()
    photos = [{key: row[key] for key in ("asset_id", "image_path", "pair_raw_path")} for row in rows if not row["elsewhere"]]
    return {"folders": len(doomed), "total": len(rows), "shared": len(rows) - len(photos), "photos": photos}


def remove_collection_items(
    connection: sqlite3.Connection,
    collection_id: str,
    asset_ids: list[str],
    commit: bool = True,
    include_descendants: bool = False,
) -> int:
    """Take the photos out of the folder. With `include_descendants`, out of
    every folder under it too: what a folder view showing its subfolders'
    photos means by "remove", so the photo really leaves that view."""
    folder_ids = scope_collection_ids(connection, collection_id, include_descendants)
    marks = ", ".join("?" for _ in folder_ids)
    removed = 0
    for asset_id in asset_ids:
        removed += connection.execute(
            f"DELETE FROM collection_items WHERE collection_id IN ({marks}) AND asset_id = ?",
            (*folder_ids, asset_id),
        ).rowcount
    if commit:
        connection.commit()
    return removed
