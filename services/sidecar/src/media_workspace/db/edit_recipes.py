"""The recipe a saved edit is kept with: which original it was made from, and
the document to edit it again from there. One asset_links row an output,
relation_type 'edit_source', from the output (parent) to its original (child).

shared/editRecipe.mjs is the one with the rules of what is in it: it makes,
checks and reads it. Here it is text, stored as it came; what the catalog
needs itself is read off it (`kind`, `v`, `assets`, `file.fingerprint`,
`file.slice`, and each source's `assetId` and `path` in the document).

A document may have more sources than its original: pictures made of that, a
repaint or the edit flattened, each a photo of the library too. The row is to
the original even where the edit is on one of those. They have no rows.

An original taken out of the library leaves its outputs' recipes behind, each
as a row from the output to itself (keep_recipes_of): the photo added again is
found by what the document says of it (original_of).
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
import time
from collections.abc import Collection
from pathlib import Path
from typing import Any, TypeGuard

RELATION = "edit_source"
RECIPE_KIND = "afterframe.edit-recipe"
RECIPE_VERSION = 1
MAX_RECIPE_BYTES = 256 * 1024
SOURCE_ID = "s1"  # the original's name among a document's sources
PHOTO_ID = "photo"  # the layer it is drawn in

# A picture in edit-assets that no recipe names is left this long: a save
# copies its pictures there before its recipe is stored.
ASSET_KEEP_SECONDS = 7 * 24 * 3600
_ASSET_NAME = re.compile(r"[0-9a-f]{40}\.(?:png|jpg|webp)")
_UNFINISHED_NAME = re.compile(r"\.afterframe-.+\.tmp")  # one being written there (atomicReplace.js)


# ── What a recipe says ──

def _parsed(text: str) -> dict[str, Any]:
    """{} for what is no JSON object."""
    try:
        value = json.loads(text)
    except (ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def _within(value: Any, *keys: str) -> dict[str, Any]:
    """The object at `keys`, {} where there is none."""
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    return value if isinstance(value, dict) else {}


def _is_int(value: object) -> TypeGuard[int]:
    return type(value) is int  # JSON's true is no number


def _unread(recipe: dict[str, Any]) -> str | None:
    """Why this version cannot tell what a recipe uses: "newer" or
    "unreadable"; None where it can."""
    version = recipe.get("v")
    if recipe.get("kind") != RECIPE_KIND or not _is_int(version) or version < RECIPE_VERSION:
        return "unreadable"
    if version > RECIPE_VERSION:
        return "newer"
    assets = recipe.get("assets")
    return None if isinstance(assets, list) and all(isinstance(name, str) for name in assets) else "unreadable"


def _slice_of(recipe: dict[str, Any]) -> dict[str, int] | None:
    piece = _within(recipe, "file", "slice")
    index, count = piece.get("index"), piece.get("count")
    return {"index": index, "count": count} if _is_int(index) and _is_int(count) else None


def _sources(recipe: dict[str, Any]) -> dict[str, Any]:
    """What a document says of each of its sources, by their names."""
    return _within(recipe, "doc", "sources")


def _version_in_use(recipe: dict[str, Any]) -> Any:
    """What a document says of the source its photo is drawn from, None where
    that is the original."""
    boards = _within(recipe, "doc").get("artboards")
    for board in boards if isinstance(boards, list) else []:
        nodes = _within(board).get("children")
        for node in nodes if isinstance(nodes, list) else []:
            if _within(node).get("id") == PHOTO_ID:
                sid = _within(node, "source").get("sid")
                return _sources(recipe).get(sid) if isinstance(sid, str) and sid != SOURCE_ID else None
    return None


def _is_of(recipe: dict[str, Any], file: Path) -> bool:
    """Whether the file is the one the recipe was written with, by its size
    and its date in whole ms, rounded down as the main process has it."""
    try:
        stat = file.stat()
    except OSError:
        return False
    fingerprint = _within(recipe, "file", "fingerprint")
    return (fingerprint.get("size"), fingerprint.get("mtimeMs")) == (stat.st_size, stat.st_mtime_ns // 1_000_000)


# ── Storing ──

def _given(recipe_file: Path) -> tuple[str, dict[str, Any], str | None]:
    """The recipe a save hands over: its text, what that says, and why it
    cannot be stored, if it cannot."""
    try:
        raw = recipe_file.read_bytes()
        if len(raw) > MAX_RECIPE_BYTES:
            return "", {}, "too_large"
        text = raw.decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return "", {}, "invalid"
    recipe = _parsed(text)
    fingerprint = _within(recipe, "file", "fingerprint")
    sound = (
        _unread(recipe) is None
        and _is_int(fingerprint.get("size")) and _is_int(fingerprint.get("mtimeMs"))
        and bool(_within(_sources(recipe), SOURCE_ID))
    )
    return text, recipe, None if sound else "invalid"


def _in_library(connection: sqlite3.Connection, asset_id: object) -> bool:
    return isinstance(asset_id, str) and connection.execute(
        "SELECT 1 FROM assets WHERE asset_id = ?", (asset_id,)
    ).fetchone() is not None


def _photo_at(connection: sqlite3.Connection, path: object) -> str | None:
    row = connection.execute(
        "SELECT asset_id FROM asset_files WHERE path = ?", (path,)
    ).fetchone() if isinstance(path, str) else None
    return row["asset_id"] if row else None


def _named(connection: sqlite3.Connection, source: Any, *others: str | None) -> list[str]:
    """The photos of the library a document's source may be, the likeliest
    first: the one of its id, `others`, the one at its path. An id is made of
    the content too, so a photo that was written over and then removed comes
    back with another."""
    known = _within(source)
    photos: tuple[Any, ...] = (known.get("assetId"), *others, _photo_at(connection, known.get("path")))
    return [photo for photo in photos if _in_library(connection, photo)]


def store_edit_recipe(
    connection: sqlite3.Connection,
    asset_id: str,
    file: Path,
    recipe_file: Path,
    *,
    origin_asset_id: str | None = None,
    keep_old: bool = False,
) -> dict[str, Any]:
    """Keep the recipe in `recipe_file` with the output `asset_id`, the file at
    `file`, in place of the one it had: {"stored": true}, or {"stored": false,
    "reason": one of editRecipe.mjs's NOT_STORED}. The original is the one the
    document names, or where the library lacks it `origin_asset_id`, or the
    photo at the path the document has. A file written over one of its sources
    has no recipe: that picture is not there to edit it from.

    One that cannot be stored takes the old one away (_drop), unless
    `keep_old`. But where the file is not the recipe's any more, it was
    written again since, by a later save or by another program, and what is
    there stays as it is.

    In a transaction of its own. The file is looked at once the catalog is
    locked, so that of two saves of one file the later has the last word. Where
    the catalog refuses (_warned), all of it stays as it was."""
    text, recipe, reason = _given(recipe_file)
    originals: list[str] = []
    try:
        connection.execute("BEGIN IMMEDIATE")
        with connection:
            if reason is None and not _is_of(recipe, file):
                reason = "file_changed"
            if reason is None:
                photos = {sid: _named(connection, source) for sid, source in _sources(recipe).items()}
                originals = photos[SOURCE_ID] = _named(connection, _sources(recipe)[SOURCE_ID], origin_asset_id)
                if not originals:
                    reason = "source_not_in_library"
                elif any(found[:1] == [asset_id] for found in photos.values()):
                    reason = "invalid"
            if reason is None:
                _delete(connection, asset_id)
                connection.execute(
                    "INSERT INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (f"link_{RELATION}_{asset_id}", asset_id, originals[0], RELATION, text),
                )
            elif not keep_old and reason != "file_changed":
                _drop(connection, asset_id, file)
    except sqlite3.Error as error:
        _warned(error)
        reason = "invalid"
    return {"stored": True} if reason is None else {"stored": False, "reason": reason}


def drop_edit_recipe(connection: sqlite3.Connection, asset_id: str, file: Path) -> dict[str, bool]:
    """The output's file, at `file`, is another picture now, without a recipe."""
    try:
        connection.execute("BEGIN IMMEDIATE")
        with connection:
            return {"dropped": _drop(connection, asset_id, file)}
    except sqlite3.Error as error:
        _warned(error)
        return {"dropped": False}


def _warned(error: sqlite3.Error) -> None:
    """A recipe the catalog would not take (locked, full) fails no save: the
    photo is on disk and in the library by then."""
    print(f"Warning: edit recipe not written: {error}", file=sys.stderr)


def _drop(connection: sqlite3.Connection, asset_id: str, file: Path) -> bool:
    """The recipe goes that is of the picture the file was before. One of the
    file as it is stays: this save comes late, and that is a later one's."""
    row = connection.execute(
        "SELECT recipe_json FROM asset_links WHERE parent_asset_id = ? AND relation_type = ?", (asset_id, RELATION)
    ).fetchone()
    if row is None or _is_of(_parsed(row["recipe_json"]), file):
        return False
    _delete(connection, asset_id)
    return True


def _delete(connection: sqlite3.Connection, asset_id: str) -> None:
    connection.execute("DELETE FROM asset_links WHERE parent_asset_id = ? AND relation_type = ?", (asset_id, RELATION))


def keep_recipes_of(connection: sqlite3.Connection, original_id: str) -> None:
    """Before an original's record goes: the recipes of what was made from it
    stay, each on a row from the output to itself. Doesn't commit."""
    connection.execute(
        "UPDATE asset_links SET child_asset_id = parent_asset_id WHERE child_asset_id = ? AND relation_type = ?",
        (original_id, RELATION),
    )


# ── Reading ──

def original_of(connection: sqlite3.Connection, asset_id: str, child_id: str, text: str) -> str | None:
    """The original of the output `asset_id`, whose row has `child_id` and
    `text`: the child or, for a row to itself, the photo its document names
    where the library has that again."""
    if child_id != asset_id:
        return child_id
    return _photo_of(connection, asset_id, _sources(_parsed(text)).get(SOURCE_ID))


def _photo_of(connection: sqlite3.Connection, asset_id: str, source: Any) -> str | None:
    """The photo of the library that `source` of the output `asset_id` is:
    never the output itself, which may have been put where that was."""
    return next((photo for photo in _named(connection, source) if photo != asset_id), None)


def known_originals(connection: sqlite3.Connection) -> dict[str, str | None]:
    """Every output with a recipe, and its original where the library has it."""
    rows = connection.execute(
        """
        SELECT parent_asset_id, child_asset_id, CASE WHEN parent_asset_id = child_asset_id THEN recipe_json END AS own
        FROM asset_links WHERE relation_type = ?
        """,
        (RELATION,),
    ).fetchall()
    return {row[0]: original_of(connection, row[0], row[1], row["own"]) for row in rows}


def get_edit_recipe(connection: sqlite3.Connection, asset_id: str) -> dict[str, Any] | None:
    """An output's recipe, as it was stored, its original as the library has it
    now, both null where there is none, and each of its sources likewise, by
    their names in the document. None: no such photo."""
    row = connection.execute(
        """
        SELECT a.canonical_path, al.child_asset_id, al.recipe_json
        FROM assets a LEFT JOIN asset_links al ON al.parent_asset_id = a.asset_id AND al.relation_type = ?
        WHERE a.asset_id = ?
        """,
        (RELATION, asset_id),
    ).fetchone()
    if row is None:
        return None
    text = row["recipe_json"]
    original = None if text is None else original_of(connection, asset_id, row["child_asset_id"], text)
    source = _record(connection, original)
    made = {
        sid: _record(connection, _photo_of(connection, asset_id, named))
        for sid, named in _sources(_parsed(text or "")).items() if sid != SOURCE_ID
    }
    return {
        "asset_id": asset_id,
        "path": row["canonical_path"],
        "recipe_text": text,
        "source": source,
        "sources": {} if text is None else {SOURCE_ID: source, **made},
    }


def _record(connection: sqlite3.Connection, asset_id: str | None) -> dict[str, Any] | None:
    row = connection.execute(
        "SELECT asset_id, asset_type, canonical_path AS path FROM assets WHERE asset_id = ?", (asset_id,)
    ).fetchone()
    return dict(row) if row else None


def edit_source_summary(connection: sqlite3.Connection, asset_id: str) -> dict[str, Any] | None:
    """What the details say of an output: which photo it was made from (`name`,
    its file's; `asset_id`, null while that is not in the library), and which
    piece of a set it is. None: it has no recipe."""
    stored = get_edit_recipe(connection, asset_id)
    if stored is None or stored["recipe_text"] is None:
        return None
    recipe, source = _parsed(stored["recipe_text"]), stored["source"]
    if source:
        source_id, name = source["asset_id"], os.path.basename(source["path"])
    else:
        path = _within(_sources(recipe), SOURCE_ID).get("path")
        # It may have been saved on another system.
        source_id, name = None, re.split(r"[\\/]", path)[-1] if isinstance(path, str) else None
    return {"asset_id": source_id, "name": name, "slice": _slice_of(recipe)}


def list_edit_outputs(connection: sqlite3.Connection, asset_ids: Collection[str]) -> list[dict[str, Any]]:
    """The files that can be edited again only while these photos are there, in
    the order they were saved: `made_from` says whether one is the file's
    "original", or the "version" of it the edit is on.

    The user waits for it, about to remove photos, in a library with any number
    of edits: the row says which photo is the original, and only a recipe that
    names one of the photos is opened. Whether it does is asked of those whose
    original has left the library and of those with more than one source, which
    are told by their text, as that is quicker than reading the JSON."""
    rows = connection.execute(
        """
        WITH asked AS (SELECT value AS asset_id FROM json_each(?)),
             places AS (SELECT path FROM asset_files WHERE asset_id IN asked)
        SELECT a.asset_id, a.canonical_path, al.child_asset_id, al.recipe_json
        FROM asset_links al JOIN assets a ON a.asset_id = al.parent_asset_id
        WHERE al.relation_type = ?
          AND (al.child_asset_id IN asked
               OR CASE WHEN (al.child_asset_id = al.parent_asset_id OR al.recipe_json LIKE '%"assetId":%"assetId":%')
                            AND json_valid(al.recipe_json)
                  THEN EXISTS (
                    SELECT 1 FROM json_each(al.recipe_json, '$.doc.sources') AS source
                    WHERE CASE source.type WHEN 'object'
                          THEN json_extract(source.value, '$.assetId') IN asked OR json_extract(source.value, '$.path') IN places END
                  ) END)
        ORDER BY al.created_at, a.canonical_path
        """,
        (json.dumps(list(asset_ids)), RELATION),
    ).fetchall()
    outputs = []
    for row in rows:
        recipe = _parsed(row["recipe_json"])
        if original_of(connection, row["asset_id"], row["child_asset_id"], row["recipe_json"]) in asset_ids:
            made_from = "original"
        elif _photo_of(connection, row["asset_id"], _version_in_use(recipe)) in asset_ids:
            made_from = "version"
        else:
            continue
        outputs.append({
            "asset_id": row["asset_id"],
            "path": row["canonical_path"],
            "name": os.path.basename(row["canonical_path"]),
            "slice": _slice_of(recipe),
            "made_from": made_from,
        })
    return outputs


# ── Cleaning up ──

def _assets_in_use(connection: sqlite3.Connection) -> tuple[set[str], str | None]:
    """The files in edit-assets the recipes name, and why that is not all of
    them, where a recipe cannot be read."""
    names: set[str] = set()
    for row in connection.execute("SELECT recipe_json FROM asset_links WHERE relation_type = ?", (RELATION,)):
        recipe = _parsed(row["recipe_json"])
        unread = _unread(recipe)
        if unread:
            return names, unread
        names.update(recipe["assets"])
    return names, None


def _cleared(file: Path) -> bool:
    """Whether it went: not while a save touched it in the last week."""
    try:
        if time.time() - file.stat().st_mtime <= ASSET_KEEP_SECONDS:
            return False
        file.unlink()
    except OSError:
        return False  # open, on Windows: the next round's
    return True


def gc_edit_assets(connection: sqlite3.Connection, folder: Path) -> dict[str, Any]:
    """Delete the pictures in `folder` (the catalog's edit-assets) that no
    recipe names and no save has touched for a week. None at all while one
    recipe cannot be read, "unreadable" or of a "newer" version of the app
    (`skipped`): what it uses is not known. What is left of one the app was
    stopped at writing goes whatever the recipes say, which cannot name it.
    `kept` counts what is left of both."""
    files = list(folder.glob("[0-9a-f][0-9a-f]/*"))
    unfinished = [path for path in files if _UNFINISHED_NAME.fullmatch(path.name)]
    pictures = [path for path in files if _ASSET_NAME.fullmatch(path.name)]
    removed = sum(_cleared(path) for path in unfinished)
    skipped: str | None = None
    names: set[str] = set()
    read_at = None
    for path in pictures:
        if path.name in names:
            continue  # one whose recipe went meanwhile is the next round's
        # A save meanwhile names more: this changes with every commit another
        # connection makes.
        version = connection.execute("PRAGMA data_version").fetchone()[0]
        if version != read_at:
            read_at = version
            names, skipped = _assets_in_use(connection)
        if skipped:
            break
        if path.name not in names:
            removed += _cleared(path)
    return {"removed": removed, "kept": len(unfinished) + len(pictures) - removed, "skipped": skipped}
