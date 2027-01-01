"""Catalogs in which Add RAW Sources and an import met in one folder, up to
0.6.3: put right once, when this version first opens them (core._DATA_FIXES).

The scan of a RAW source reads the folder's pictures as well as its RAWs. For
a JPG that was a photo of the library it made a second record, typed 'raw',
and gave it the file; the gallery showed that one from then on, and the
ratings, flags, tags, description, collections and versions stayed on a record
nothing shows. A JPG the scan read first, and an import after it, kept the
type 'raw'. Either way it was compared with the RAWs when looking for
look-alikes, and was the near-duplicate of its own RAW. And where a source
held a copy of a RAW of the library, that photo's record went over to the copy.

Here the photo gets its file back, with whatever was given to the second
record since, and the second record goes. No file is read, none is touched. A
RAW that only a source's scan has read stays out of the library, as it should
where nobody imported it: the next import of its folder brings it in.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import TypeVar

from .. import formats
from .assets import name_after_path
from .core import _file_id, _preview_cache_key
from .edit_recipes import RELATION as EDIT_RECIPE
from .locations import delete_asset_location
from .people import take_over_faces
from .raw_links import NOT_SOURCE_OF
from .raw_pairs import expand_ids, pair_asset, reconcile
from .raw_sources import delete_raw_records, rows_with_candidates, set_candidates
from .resource_sets import get_resource_set_for_asset, split_shared_asset_ids
from .visual import measure_again

log = logging.getLogger(__name__)
T = TypeVar("T")

# A photo whose file another record has, one typed 'raw'. Two such photos of
# one file: the newer, which the library showed last.
_TWINS_SQL = """
    SELECT photo.asset_id AS photo_id, photo.canonical_path AS path, files.asset_id AS twin_id
    FROM assets AS photo
    JOIN asset_files AS files ON files.path = photo.canonical_path AND files.asset_id != photo.asset_id
    JOIN assets AS twin ON twin.asset_id = files.asset_id AND twin.asset_type = 'raw'
    WHERE photo.asset_type = 'image'
    ORDER BY photo.created_at, photo.asset_id
"""
_PHOTOS_TYPED_RAW_SQL = """
    SELECT DISTINCT assets.asset_id, assets.canonical_path
    FROM assets JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
    WHERE assets.asset_type = 'raw'
"""


# Photos whose record is at a copy of their file.
_AT_A_COPY_SQL = """
    SELECT registry.image_asset_id AS asset_id, MIN(registry.image_path) AS path
    FROM image_lookup_registry AS registry
    JOIN asset_files AS files ON files.path = registry.image_path AND files.asset_id = registry.image_asset_id
    JOIN assets ON assets.asset_id = registry.image_asset_id
    WHERE registry.image_path != assets.canonical_path AND NOT EXISTS (
        SELECT 1 FROM image_lookup_registry AS own
        WHERE own.image_path = assets.canonical_path AND own.image_asset_id = assets.asset_id
    )
    GROUP BY registry.image_asset_id
"""


def repair(connection: sqlite3.Connection) -> dict[str, int]:
    """Put them right. Whatever can't be stays as it is, and the catalog opens
    all the same. Does not commit."""
    return _unless_it_fails(connection, lambda: _repair(connection)) or {"given_back": 0, "typed": 0}


def _unless_it_fails(connection: sqlite3.Connection, work: Callable[[], T]) -> T | None:
    """What `work` returns, or None with nothing of it done."""
    connection.execute("SAVEPOINT source_twins")
    try:
        return work()
    except (sqlite3.Error, ValueError, LookupError) as error:
        connection.execute("ROLLBACK TO source_twins")
        log.warning("photos a RAW source recorded a second time were left as they are: %s", error)
        return None
    finally:
        connection.execute("RELEASE source_twins")


def _repair(connection: sqlite3.Connection) -> dict[str, int]:
    photos_of: dict[str, dict[str, str]] = {}  # second record -> {file: its photo}
    for row in connection.execute(_TWINS_SQL).fetchall():
        photos_of.setdefault(str(row["twin_id"]), {})[str(row["path"])] = str(row["photo_id"])
    measure_again(connection, list(photos_of))

    given_back: list[str] = []
    replaced: dict[str, str] = {}
    for twin_id, photos in photos_of.items():
        done = _unless_it_fails(connection, partial(_give_back, connection, twin_id, photos))
        if done is not None:
            given_back += photos.values()
            replaced.update(done)
    _drop(connection, list(replaced))

    for row in connection.execute(_AT_A_COPY_SQL).fetchall():
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (row["path"], row["asset_id"]))
        name_after_path(connection, row["asset_id"], row["path"])

    typed = [
        str(row["asset_id"]) for row in connection.execute(_PHOTOS_TYPED_RAW_SQL).fetchall()
        if formats.kind_of(Path(str(row["canonical_path"]))) == "image"
    ]
    _make_photos(connection, typed)

    if given_back or typed:
        _forget_self_matches(connection, replaced)
    for photo_id in [*given_back, *typed]:
        pair_asset(connection, photo_id)
    # A rating of the photo is its RAW's too, where the two show as one.
    for photo_id in given_back:
        _, *raws = expand_ids(connection, [photo_id])
        for raw_id in raws:
            reconcile(connection, photo_id, raw_id)
    return {"given_back": len(given_back), "typed": len(typed)}


# ── a photo with a second record ────────────────────────────────────────────

def _give_back(connection: sqlite3.Connection, twin_id: str, photos: dict[str, str]) -> dict[str, str]:
    """Give these files back to their photos (one for each copy of the file:
    to a source, the same bytes are one record). Returns the photo that takes
    the second record's place, which can go then; nothing when it is the
    record of yet another copy, which has no other."""
    for path, photo_id in photos.items():
        _merge_values(connection, photo_id, twin_id)
        connection.execute(
            "UPDATE asset_files SET asset_id = ?, file_id = ? WHERE path = ?", (photo_id, _file_id(photo_id, path), path),
        )
        connection.execute(
            "UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ? AND image_asset_id = ?",
            (photo_id, path, twin_id),
        )
        source = connection.execute("SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ? AND path = ?", (twin_id, path))
        if source.fetchone() is not None:
            connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (photo_id,))
            connection.execute("UPDATE raw_metadata_cache SET raw_asset_id = ? WHERE raw_asset_id = ?", (photo_id, twin_id))
    left = connection.execute(
        "SELECT image_path FROM image_lookup_registry WHERE image_asset_id = ? ORDER BY image_path", (twin_id,)
    ).fetchone()
    if left is not None:
        path = str(left[0])
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (path, twin_id))
        name_after_path(connection, twin_id, path)
        return {}
    was_at = connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (twin_id,)).fetchone()[0]
    photo_id = photos.get(str(was_at)) or next(iter(photos.values()))
    _replace(connection, twin_id, photo_id)
    return {twin_id: photo_id}


def _merge_values(connection: sqlite3.Connection, photo_id: str, twin_id: str) -> None:
    """What the user gave the photo. The second record is the later of the
    two, so what they set on that one since, a clear included, is their last
    word; what they didn't touch there is as it was. A linked catalog's rating
    or flag gives way to the user's. Tags and collections are pooled."""
    rows = {
        str(row["asset_id"]): row
        for row in connection.execute(
            "SELECT asset_id, app_rating, rating_origin, app_flag, flag_origin, user_description, exists_on_disk "
            "FROM assets WHERE asset_id IN (?, ?)", (photo_id, twin_id),
        )
    }
    photo, twin = rows[photo_id], rows[twin_id]

    def owner(origin: str) -> sqlite3.Row:
        if twin[origin] == "user" or (twin[origin] and not photo[origin]):
            return twin
        return photo

    rating, flag = owner("rating_origin"), owner("flag_origin")
    connection.execute(
        "UPDATE assets SET app_rating = ?, rating_origin = ?, app_flag = ?, flag_origin = ?, user_description = ?, "
        "exists_on_disk = ?, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
        (
            rating["app_rating"], rating["rating_origin"], flag["app_flag"], flag["flag_origin"],
            photo["user_description"] if twin["user_description"] is None else twin["user_description"],
            twin["exists_on_disk"], photo_id,
        ),
    )
    connection.execute(
        "INSERT INTO asset_tags (asset_id, tag, source, created_at) "
        "SELECT ?, tag, source, created_at FROM asset_tags WHERE asset_id = ? "
        "ON CONFLICT(asset_id, tag) DO UPDATE SET source = excluded.source WHERE excluded.source = 'user'",
        (photo_id, twin_id),
    )
    connection.execute(
        "INSERT OR IGNORE INTO collection_items (collection_id, asset_id, added_at, catalog_source) "
        "SELECT collection_id, ?, added_at, catalog_source FROM collection_items WHERE asset_id = ?",
        (photo_id, twin_id),
    )


def _replace(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """Everything that names the second record names the photo."""
    connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ? WHERE raw_asset_id = ?", (photo_id, twin_id))
    # A file has one recipe. One saved over the photo since is the file's.
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND relation_type = ? AND EXISTS "
        "(SELECT 1 FROM asset_links AS later WHERE later.parent_asset_id = ? AND later.relation_type = ?)",
        (photo_id, EDIT_RECIPE, twin_id, EDIT_RECIPE),
    )
    for column in ("parent_asset_id", "child_asset_id"):
        connection.execute(f"UPDATE OR IGNORE asset_links SET {column} = ? WHERE {column} = ?", (photo_id, twin_id))
        connection.execute(f"DELETE FROM asset_links WHERE {column} = ?", (twin_id,))  # the photo had that link
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = child_asset_id AND parent_asset_id = ? AND relation_type IN ('source_of', ?)",
        (photo_id, NOT_SOURCE_OF),
    )
    _merge_versions(connection, twin_id, photo_id)
    connection.execute("DELETE FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?", (twin_id, twin_id))
    connection.execute("DELETE FROM collection_items WHERE asset_id = ?", (twin_id,))
    connection.execute("UPDATE catalog_source_items SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
    connection.execute("UPDATE OR IGNORE catalog_source_tags SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
    if connection.execute("SELECT 1 FROM asset_ai_annotations WHERE asset_id = ?", (twin_id,)).fetchone() is not None:
        connection.execute("DELETE FROM asset_ai_annotations WHERE asset_id = ?", (photo_id,))  # asked for again since
        connection.execute("UPDATE asset_ai_annotations SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
    _merge_location(connection, twin_id, photo_id)
    take_over_faces(connection, twin_id, photo_id)
    # Read off the picture, the same for both: only what the photo lacks.
    for table in ("asset_local_text", "asset_semantic", "asset_colors"):
        if connection.execute(f"SELECT 1 FROM {table} WHERE asset_id = ?", (photo_id,)).fetchone() is None:
            connection.execute(f"UPDATE {table} SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
    for row in connection.execute("SELECT cache_key, kind FROM preview_entries WHERE asset_id = ? AND status = 'ready'", (twin_id,)).fetchall():
        ready = connection.execute(
            "SELECT 1 FROM preview_entries WHERE asset_id = ? AND kind = ? AND status = 'ready'", (photo_id, row["kind"])
        ).fetchone()
        if ready is None:
            connection.execute("DELETE FROM preview_entries WHERE asset_id = ? AND kind = ?", (photo_id, row["kind"]))
            connection.execute(
                "UPDATE preview_entries SET asset_id = ?, cache_key = ? WHERE cache_key = ?",
                (photo_id, _preview_cache_key(photo_id, str(row["kind"])), row["cache_key"]),
            )


def _merge_versions(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """The versions made from the second record join the photo's stack."""
    theirs = get_resource_set_for_asset(connection, twin_id)
    own = get_resource_set_for_asset(connection, photo_id)
    connection.execute(
        "UPDATE resource_set_items SET parent_asset_id = ? WHERE parent_asset_id = ? AND asset_id != ?", (photo_id, twin_id, photo_id),
    )
    connection.execute("UPDATE resource_set_items SET parent_asset_id = NULL WHERE parent_asset_id = ?", (twin_id,))
    connection.execute("UPDATE resource_sets SET raw_asset_id = NULL WHERE raw_asset_id = ?", (twin_id,))
    if theirs is not None and own is None:
        connection.execute("UPDATE resource_set_items SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
        connection.execute("UPDATE resource_sets SET primary_asset_id = ? WHERE primary_asset_id = ?", (photo_id, twin_id))
        return
    connection.execute("DELETE FROM resource_set_items WHERE asset_id = ?", (twin_id,))
    if theirs is None or own is None or theirs["set_id"] == own["set_id"] or str(theirs["primary_asset_id"]) != twin_id:
        return
    after = connection.execute("SELECT MAX(sort_order) FROM resource_set_items WHERE set_id = ?", (own["set_id"],)).fetchone()[0]
    connection.execute(
        "UPDATE OR IGNORE resource_set_items SET set_id = ?, sort_order = sort_order + ? WHERE set_id = ?",
        (own["set_id"], int(after or 0), theirs["set_id"]),
    )
    connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (theirs["set_id"],))


def _merge_location(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """A place the user put the second record at is their last word; any place
    is better than none. Its R*Tree row goes by the location's own id."""
    sources = dict(connection.execute("SELECT asset_id, source FROM asset_locations WHERE asset_id IN (?, ?)", (twin_id, photo_id)))
    if twin_id in sources and (photo_id not in sources or sources[twin_id] == "manual"):
        delete_asset_location(connection, photo_id)
        connection.execute("UPDATE asset_locations SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))


def _drop(connection: sqlite3.Connection, twin_ids: list[str]) -> None:
    """The second records, and the previews made for them."""
    previews: list[str] = []
    for start in range(0, len(twin_ids), 500):
        previews += delete_raw_records(connection, twin_ids[start:start + 500])
    if not previews:
        return
    from .maintenance import _catalog_root

    root = _catalog_root(connection)
    used = {str(row[0]) for row in connection.execute("SELECT relative_path FROM preview_entries")}
    for relative in set(previews) - used:
        try:
            (root / relative).unlink(missing_ok=True)
        except OSError:
            pass


# ── a photo typed 'raw' ─────────────────────────────────────────────────────

def _make_photos(connection: sqlite3.Connection, asset_ids: list[str]) -> None:
    measure_again(connection, asset_ids)
    shared = False
    for asset_id in asset_ids:
        connection.execute("UPDATE assets SET asset_type = 'image', updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?", (asset_id,))
        # Paired as a RAW: with a JPG of its name, or as a PNG beside one.
        connection.execute("DELETE FROM raw_pairs WHERE raw_asset_id = ?", (asset_id,))
        shared = shared or connection.execute(
            "SELECT COUNT(*) FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,)
        ).fetchone()[0] > 1
    if shared:
        split_shared_asset_ids(connection, commit=False)


# ── what photos were matched to ─────────────────────────────────────────────

def _forget_self_matches(connection: sqlite3.Connection, replaced: dict[str, str]) -> None:
    """A JPG's second record was the best match there was for the JPG. And a
    candidate that was a second record is its photo now."""
    connection.execute(
        "UPDATE image_lookup_registry SET raw_asset_id = NULL, match_status = 'unmatched', score = 0, feature_vector_json = '{}', "
        "confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE raw_asset_id = image_asset_id"
    )
    connection.execute("DELETE FROM asset_links WHERE parent_asset_id = child_asset_id AND relation_type IN ('source_of', ?)", (NOT_SOURCE_OF,))
    photo_at = dict(connection.execute("SELECT image_path, image_asset_id FROM image_lookup_registry WHERE candidate_json != '[]'"))
    for row in rows_with_candidates(connection):
        try:
            candidates = json.loads(row["candidate_json"])
        except ValueError:
            continue
        kept: dict[str, dict] = {}
        for entry in candidates if isinstance(candidates, list) else []:
            if isinstance(entry, dict):
                raw_id = replaced.get(str(entry.get("raw_asset_id")), str(entry.get("raw_asset_id")))
                if raw_id != photo_at[row["image_path"]]:
                    kept.setdefault(raw_id, {**entry, "raw_asset_id": raw_id})
        if list(kept.values()) != candidates:
            set_candidates(connection, row["image_path"], json.dumps(list(kept.values())))
