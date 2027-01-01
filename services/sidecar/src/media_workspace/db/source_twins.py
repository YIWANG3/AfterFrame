"""Catalogs in which Add RAW Sources and an import met in one folder, up to
0.6.3: put right once, when this version first opens them (core.init_db,
_DATA_FIXES).

The scan of a RAW source reads the folder's pictures as well as its RAWs. For
a JPG that was a photo of the library it made a second record, typed 'raw',
and gave it the file; the gallery showed that one from then on, and the
ratings, flags, tags, description, collections and versions stayed on a record
nothing shows. A JPG the scan read first, and an import after it, kept the
type 'raw'. Either way it was compared with the RAWs when looking for
look-alikes, and was the near-duplicate of its own RAW. And where a source
held a copy of a RAW of the library, that photo's record went over to the copy.

Here the photo gets its file back, with whatever was given to the second
record since, and the second record goes. Only where that is certain: a photo
the user wrote one thing about on one record and another on the other (a
rating, a flag, a description, a place, a person, an edit) stays as it is, and
so do both records. Nothing the user wrote is chosen over, or dropped.

All of it is one transaction, in the one that opens the catalog: stopped half
way, it hasn't happened, and the next start does it. The database is copied
first (core.backup_before_repair). No original is read or touched. A RAW that
only a source's scan has read stays out of the library, as it should where
nobody imported it: the next import of its folder brings it in.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from collections.abc import Callable
from contextlib import suppress
from functools import partial
from pathlib import Path
from typing import NamedTuple, TypeVar

from .. import formats
from .assets import name_after_path
from .core import _file_id, _preview_cache_key, backup_before_repair
from .edit_recipes import RELATION as EDIT_RECIPE
from .locations import delete_asset_location
from .people import faces_disagree, take_over_faces
from .raw_links import NOT_SOURCE_OF, UNLINKED
from .raw_pairs import is_merged, merged_raws, pair_asset, reconcile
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


class _Plan(NamedTuple):
    # Second record -> {file: its photo}. More than one where the same bytes
    # are in several folders: to a source they are one record.
    twins: dict[str, dict[str, str]]
    typed: list[str]  # photos typed 'raw' that are no RAW
    at_a_copy: dict[str, str]  # photo -> its file


def repair(connection: sqlite3.Connection) -> list[str] | None:
    """Put them right. Whatever can't be stays as it is, and the catalog opens
    all the same. Does not commit. Returns the preview files nothing needs
    any more, for after the commit (delete_files), or None where the database
    couldn't be copied first, and nothing was done."""
    plan = _unless_it_fails(connection, lambda: _plan(connection))
    if plan is None or not any(plan):
        return []
    try:
        backup_before_repair(connection)
    except (sqlite3.Error, OSError) as error:
        log.warning("photos a RAW source recorded a second time wait for a copy of the catalog: %s", error)
        return None
    return _unless_it_fails(connection, lambda: _repair(connection, plan)) or []


def _unless_it_fails(connection: sqlite3.Connection, work: Callable[[], T]) -> T | None:
    """What `work` returns, or None with nothing of it done."""
    connection.execute("SAVEPOINT source_twins")
    try:
        return work()
    except (sqlite3.Error, OSError, ValueError, LookupError) as error:
        connection.execute("ROLLBACK TO source_twins")
        log.warning("photos a RAW source recorded a second time were left as they are: %s", error)
        return None
    finally:
        connection.execute("RELEASE source_twins")


def _repair(connection: sqlite3.Connection, plan: _Plan) -> list[str]:
    measure_again(connection, list(plan.twins))
    photos = list(plan.typed)
    replaced: dict[str, str] = {}
    previews: list[str] = []
    for twin_id, files in plan.twins.items():
        done = _unless_it_fails(connection, partial(_give_back, connection, twin_id, files))
        if done is None:
            continue
        photos += files.values()
        if done.photo_id is None:
            plan.typed.append(twin_id)
        else:
            replaced[twin_id] = done.photo_id
        previews += done.previews

    for photo_id, path in plan.at_a_copy.items():
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (path, photo_id))
        name_after_path(connection, photo_id, path)
    _make_photos(connection, plan.typed)

    _forget_self_matches(connection, photos, replaced)
    for photo_id in photos:
        _forget_ruled_out(connection, photo_id)
    _pair(connection, photos)
    return previews


def _plan(connection: sqlite3.Connection) -> _Plan:
    """What there is to do, found with plain reads."""
    found: dict[str, dict[str, str]] = {}
    for row in connection.execute(_TWINS_SQL).fetchall():
        if _is_picture(row["path"]):  # a RAW's record is the one typed 'raw'
            found.setdefault(str(row["twin_id"]), {})[str(row["path"])] = str(row["photo_id"])
    raws = merged_raws(connection, [photo_id for photos in found.values() for photo_id in photos.values()])
    twins = {
        twin_id: photos for twin_id, photos in found.items()
        if not any(_disagree(connection, photo_id, twin_id, raws.get(photo_id)) for photo_id in photos.values())
    }
    if len(twins) < len(found):
        log.warning("%d photos were left as they are: the user wrote different things on their two records", len(found) - len(twins))
    typed = [
        str(row["asset_id"]) for row in connection.execute(_PHOTOS_TYPED_RAW_SQL).fetchall()
        if row["asset_id"] not in found and _is_picture(row["canonical_path"])
    ]
    at_a_copy = {
        str(row["asset_id"]): str(row["path"]) for row in connection.execute(_AT_A_COPY_SQL).fetchall()
        if row["asset_id"] not in found
    }
    return _Plan(twins, typed, at_a_copy)


def delete_files(connection: sqlite3.Connection, relative_paths: list[str]) -> None:
    """Delete these of the catalog's previews, but for those still in use."""
    if not relative_paths:
        return
    from .maintenance import _catalog_root

    root = _catalog_root(connection)
    used = {str(row[0]) for row in connection.execute("SELECT relative_path FROM preview_entries")}
    for relative in set(relative_paths) - used:
        with suppress(OSError):
            (root / relative).unlink(missing_ok=True)


def _is_picture(path: str) -> bool:
    return formats.kind_of(Path(path)) == "image"


# ── what the user wrote ─────────────────────────────────────────────────────

def _disagree(connection: sqlite3.Connection, photo_id: str, twin_id: str, raw_id: str | None) -> bool:
    """Whether the user wrote one thing on a photo, or on the RAW shown with
    it, and another on its second record."""
    if any(_values_differ(connection, twin_id, other) for other in (photo_id, raw_id) if other is not None):
        return True
    places = {
        tuple(row) for row in connection.execute(
            "SELECT latitude, longitude, place_id FROM asset_locations WHERE asset_id IN (?, ?) AND source = 'manual'", (photo_id, twin_id),
        )
    }
    recipes = {
        str(row[0]) for row in connection.execute(
            "SELECT recipe_json FROM asset_links WHERE parent_asset_id IN (?, ?) AND relation_type = ?", (photo_id, twin_id, EDIT_RECIPE),
        )
    }
    if len(places) > 1 or len(recipes) > 1:
        return True
    # Its RAW ruled out on one, and confirmed by hand on the other.
    confirmed = connection.execute(
        "SELECT 1 FROM image_lookup_registry AS registry JOIN asset_links AS ruled ON ruled.parent_asset_id = registry.raw_asset_id "
        "WHERE registry.image_asset_id = ? AND registry.match_status = 'manual_confirmed' "
        "AND ruled.child_asset_id = ? AND ruled.relation_type = ?", (twin_id, photo_id, NOT_SOURCE_OF),
    )
    if confirmed.fetchone() is not None:
        return True
    theirs, own = (get_resource_set_for_asset(connection, asset_id) for asset_id in (twin_id, photo_id))
    if theirs is not None and own is not None and theirs["set_id"] != own["set_id"]:
        # A version of one photo on one record, of another on the other.
        if str(theirs["primary_asset_id"]) != twin_id and not _is_alone(connection, own, photo_id):
            return True
    return faces_disagree(connection, twin_id, photo_id)


def _values_differ(connection: sqlite3.Connection, asset_id: str, other_id: str) -> bool:
    one, other = (
        connection.execute(
            "SELECT app_rating, rating_origin, app_flag, flag_origin, user_description FROM assets WHERE asset_id = ?", (which,)
        ).fetchone() for which in (asset_id, other_id)
    )
    return any(
        one[origin] == other[origin] == "user" and (one[value] or 0) != (other[value] or 0)
        for value, origin in (("app_rating", "rating_origin"), ("app_flag", "flag_origin"))
    ) or (None not in (one["user_description"], other["user_description"]) and one["user_description"] != other["user_description"])


def _is_alone(connection: sqlite3.Connection, stack: sqlite3.Row, photo_id: str) -> bool:
    return str(stack["primary_asset_id"]) == photo_id and connection.execute(
        "SELECT COUNT(*) FROM resource_set_items WHERE set_id = ?", (stack["set_id"],)
    ).fetchone()[0] <= 1


# ── a photo with a second record ────────────────────────────────────────────

class _Done(NamedTuple):
    photo_id: str | None  # the photo that took the second record's place
    previews: list[str]  # its files, which nothing needs then


def _give_back(connection: sqlite3.Connection, twin_id: str, photos: dict[str, str]) -> _Done:
    """Give these files back to their photos (one for each copy of the file:
    to a source, the same bytes are one record). The second record goes, or
    stays as what it is besides: the one record of yet another copy that is a
    photo of the library, or of one that only the source has."""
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
        return _Done(None, [])
    was_at = connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (twin_id,)).fetchone()[0]
    photo_id = photos.get(str(was_at)) or next(iter(photos.values()))
    _replace(connection, twin_id, photo_id)
    source = connection.execute(
        "SELECT cache.path FROM raw_metadata_cache AS cache JOIN asset_files AS files "
        "ON files.path = cache.path AND files.asset_id = cache.raw_asset_id WHERE cache.raw_asset_id = ?", (twin_id,),
    ).fetchone()
    if source is not None:
        _leave_to_the_source(connection, twin_id, str(source[0]))
        return _Done(photo_id, [])
    connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (twin_id,))
    return _Done(photo_id, delete_raw_records(connection, [twin_id]))


def _leave_to_the_source(connection: sqlite3.Connection, twin_id: str, path: str) -> None:
    """What the user gave it is the photo's now."""
    connection.execute("DELETE FROM asset_files WHERE asset_id = ? AND path != ?", (twin_id, path))
    connection.execute("DELETE FROM asset_tags WHERE asset_id = ?", (twin_id,))
    connection.execute(
        "UPDATE assets SET canonical_path = ?, app_rating = NULL, rating_origin = NULL, app_flag = NULL, flag_origin = NULL, "
        "user_description = NULL WHERE asset_id = ?", (path, twin_id),
    )
    name_after_path(connection, twin_id, path)


def _merge_values(connection: sqlite3.Connection, photo_id: str, twin_id: str) -> None:
    """What the user gave the photo, on either record: they don't differ
    (_disagree). A linked catalog's rating or flag gives way to the user's.
    Tags and collections are pooled."""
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
    # A file has one recipe: on both, they are the same.
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND relation_type = ? AND EXISTS "
        "(SELECT 1 FROM asset_links AS own WHERE own.parent_asset_id = ? AND own.relation_type = ?)",
        (twin_id, EDIT_RECIPE, photo_id, EDIT_RECIPE),
    )
    for column in ("parent_asset_id", "child_asset_id"):
        connection.execute(f"UPDATE OR IGNORE asset_links SET {column} = ? WHERE {column} = ?", (photo_id, twin_id))
        connection.execute(f"DELETE FROM asset_links WHERE {column} = ?", (twin_id,))  # the photo had that link
    _merge_versions(connection, twin_id, photo_id)
    connection.execute("UPDATE OR IGNORE raw_pairs SET image_asset_id = ? WHERE image_asset_id = ?", (photo_id, twin_id))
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
    if theirs is not None and own is not None and theirs["set_id"] != own["set_id"] and str(theirs["primary_asset_id"]) != twin_id:
        # By now a version of another photo. Its own stack holds it alone.
        connection.execute("DELETE FROM resource_set_items WHERE set_id = ?", (own["set_id"],))
        connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (own["set_id"],))
        own = None
    if theirs is not None and own is None:
        connection.execute("UPDATE resource_set_items SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
        connection.execute("UPDATE resource_sets SET primary_asset_id = ? WHERE primary_asset_id = ?", (photo_id, twin_id))
        return
    connection.execute("DELETE FROM resource_set_items WHERE asset_id = ?", (twin_id,))
    if theirs is None or own is None or theirs["set_id"] == own["set_id"]:
        return
    after = connection.execute("SELECT MAX(sort_order) FROM resource_set_items WHERE set_id = ?", (own["set_id"],)).fetchone()[0]
    connection.execute(
        "UPDATE OR IGNORE resource_set_items SET set_id = ?, sort_order = sort_order + ? WHERE set_id = ?",
        (own["set_id"], int(after or 0), theirs["set_id"]),
    )
    connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (theirs["set_id"],))


def _merge_location(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """A place set by hand over one read or guessed, any over none. Its R*Tree
    row goes by the location's own id."""
    sources = dict(connection.execute("SELECT asset_id, source FROM asset_locations WHERE asset_id IN (?, ?)", (twin_id, photo_id)))
    if twin_id in sources and (photo_id not in sources or sources[twin_id] == "manual"):
        delete_asset_location(connection, photo_id)
        connection.execute("UPDATE asset_locations SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))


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

def _forget_self_matches(connection: sqlite3.Connection, photo_ids: list[str], replaced: dict[str, str]) -> None:
    """A JPG's second record was the best match there was for the JPG. And a
    candidate that was a second record is its photo now."""
    connection.executemany(
        f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_asset_id = ? AND raw_asset_id = image_asset_id", [(i,) for i in photo_ids],
    )
    connection.executemany(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = parent_asset_id AND relation_type IN ('source_of', ?)",
        [(photo_id, NOT_SOURCE_OF) for photo_id in photo_ids],
    )
    repaired = set(photo_ids)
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
                if raw_id != photo_at[row["image_path"]] or raw_id not in repaired:
                    kept.setdefault(raw_id, {**entry, "raw_asset_id": raw_id})
        if list(kept.values()) != candidates:
            set_candidates(connection, row["image_path"], json.dumps(list(kept.values())))


def _forget_ruled_out(connection: sqlite3.Connection, photo_id: str) -> None:
    """A RAW the user took off the photo ("not this one", unlink) was found
    again for its second record, which didn't know."""
    ruled = {
        str(row[0]) for row in connection.execute(
            "SELECT parent_asset_id FROM asset_links WHERE child_asset_id = ? AND relation_type = ?", (photo_id, NOT_SOURCE_OF),
        )
    }
    if not ruled:
        return
    row = connection.execute(
        "SELECT image_path, raw_asset_id, match_status, candidate_json FROM image_lookup_registry WHERE image_asset_id = ?", (photo_id,)
    ).fetchone()
    if row is None:
        return
    if row["raw_asset_id"] in ruled and row["match_status"] != "manual_confirmed":
        connection.execute(f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_path = ?", (row["image_path"],))
    for raw_id in ruled - ({row["raw_asset_id"]} if row["match_status"] == "manual_confirmed" else set()):
        connection.execute(
            "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = 'source_of'", (raw_id, photo_id),
        )
    try:
        candidates = json.loads(row["candidate_json"])
    except ValueError:
        return
    if isinstance(candidates, list):
        kept = [entry for entry in candidates if not isinstance(entry, dict) or str(entry.get("raw_asset_id")) not in ruled]
        if kept != candidates:
            set_candidates(connection, row["image_path"], json.dumps(kept))


# ── RAW+JPG pairs ───────────────────────────────────────────────────────────

def _pair(connection: sqlite3.Connection, photo_ids: list[str]) -> None:
    """Pair them with their RAWs, as an import does, and have the two of a
    merged pair carry the same. Not where the user wrote different things on
    the two: that would drop the RAW's."""
    merged = is_merged(connection)
    for photo_id in photo_ids:
        photo = connection.execute("SELECT stem_key, canonical_path FROM assets WHERE asset_id = ?", (photo_id,)).fetchone()
        folder = Path(photo["canonical_path"]).parent
        if merged and any(
            Path(raw["canonical_path"]).parent == folder and _values_differ(connection, photo_id, raw["asset_id"])
            for raw in connection.execute(
                "SELECT assets.asset_id, assets.canonical_path FROM assets "
                "JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id "
                "WHERE assets.stem_key = ? AND assets.asset_type = 'raw'", (photo["stem_key"],),
            ).fetchall()
        ):
            continue
        pair_asset(connection, photo_id)
    for photo_id, raw_id in merged_raws(connection, photo_ids).items():
        if not _values_differ(connection, photo_id, raw_id):
            reconcile(connection, photo_id, raw_id)
