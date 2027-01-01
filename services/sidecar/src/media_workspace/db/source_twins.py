"""Catalogs in which Add RAW Sources and an import met in one folder, up to
0.6.3: put right when the app first opens them (repair).

The scan of a RAW source reads the folder's pictures as well as its RAWs. For
a JPG that was a photo of the library it made a second record, typed 'raw',
and gave it the file; the gallery showed that one from then on, and the
ratings, flags, tags, description, collections and versions stayed on a record
nothing shows. A JPG the scan read first, and an import after it, kept the
type 'raw'. Either way it was compared with the RAWs when looking for
look-alikes, and was the near-duplicate of its own RAW. And where a source
held a copy of a RAW of the library, that photo's record went over to the copy.

Here the photo gets its file back, with whatever was given to the second
record since, and the second record goes. Only where that is certain: not
where the two may be of different pictures, nor where the user wrote one thing
on one record and another on the other (a rating, a flag, a description, a
place, a person, an edit). Both stay as they are then. Nothing the user wrote
is chosen over, or dropped.

No original is read or touched. A RAW that only a source's scan has read stays
out of the library, as it should where nobody imported it: the next import of
its folder brings it in.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
from contextlib import suppress
from pathlib import Path
from typing import NamedTuple

from .. import formats
from .assets import mark_previews_stale, name_after_path
from .core import _file_id, _preview_cache_key, backup_before_repair, mark_repaired, repair_is_due
from .edit_recipes import RELATION as EDIT_RECIPE
from .locations import delete_asset_location, set_manual_asset_location
from .people import faces_disagree, take_over_faces
from .raw_links import NOT_SOURCE_OF, TWINS_SQL, UNLINKED
from .raw_pairs import find_pair, is_merged, keep_apart, merged_raws, pair_asset, reconcile
from .raw_sources import delete_raw_records, rows_with_candidates, set_candidates
from .resource_sets import get_resource_set_for_asset, link_id, split_shared_asset_ids
from .visual import measure_again

log = logging.getLogger(__name__)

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
    # A second record that stays, and the RAW beside it that says something
    # else than it does: an import would make them one.
    apart: list[tuple[str, str]]


def repair(connection: sqlite3.Connection) -> None:
    """Put a catalog right, if that is still due: the first thing the app does
    with one it opens (the split-shared-assets command).

    All of it is one transaction. Stopped half way it hasn't happened, and the
    next opening does it; so it is where anything fails, a full disk for one,
    and the catalog opens all the same. The database is copied first. What
    nothing needs any more of the previews goes once it has held."""
    if not repair_is_due(connection):
        return
    try:
        connection.execute("BEGIN IMMEDIATE")
        previews: list[str] = []
        if repair_is_due(connection):  # still: another process may have been at it
            plan = _plan(connection)
            if any(plan):
                backup_before_repair(connection)
                previews = _repair(connection, plan)
            mark_repaired(connection)
        connection.commit()
    except Exception as error:
        connection.rollback()
        log.warning("photos a RAW source recorded a second time are put right another time: %s", error)
    else:
        _delete_files(connection, previews)


def _repair(connection: sqlite3.Connection, plan: _Plan) -> list[str]:
    for pair in plan.apart:
        keep_apart(connection, pair)
    photos = [*plan.typed, *plan.at_a_copy]
    gone: dict[str, str] = {}  # second record -> photo
    renamed: dict[str, str] = {}  # the same, and those that stay for a source
    previews: list[str] = []
    for twin_id, files in plan.twins.items():
        connection.execute("SAVEPOINT source_twin")
        try:
            done = give_back(connection, twin_id, files)
        except (sqlite3.IntegrityError, ValueError, LookupError) as error:
            connection.execute("ROLLBACK TO source_twin")
            log.warning("%s stays as it is, recorded twice: %s", next(iter(files)), error)
            continue
        finally:
            connection.execute("RELEASE source_twin")
        photos += files.values()
        previews += done.previews
        if done.photo_id is None:
            plan.typed.append(twin_id)
            photos.append(twin_id)
        else:
            renamed[twin_id] = done.photo_id
            if done.gone:
                gone[twin_id] = done.photo_id

    for photo_id, path in plan.at_a_copy.items():
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (path, photo_id))
        name_after_path(connection, photo_id, path)
    photos += _make_photos(connection, plan.typed)
    _name_in_json(connection, renamed)
    _forget_self_matches(connection, photos, gone)
    for photo_id in photos:
        _forget_ruled_out(connection, photo_id)
    _pair(connection, photos)
    return previews


def _plan(connection: sqlite3.Connection) -> _Plan:
    """What there is to do, found with plain reads."""
    found: dict[str, dict[str, str]] = {}
    for row in connection.execute(TWINS_SQL).fetchall():
        if _is_picture(row["path"]):  # a RAW's record is the one typed 'raw'
            found.setdefault(str(row["twin_id"]), {})[str(row["path"])] = str(row["photo_id"])
    raws = merged_raws(connection, [photo_id for photos in found.values() for photo_id in photos.values()])
    twins, apart = {}, []
    for twin_id, photos in found.items():
        try:
            certain = all(
                _same_picture(connection, photo_id, twin_id) and not _disagree(connection, photo_id, twin_id, raws.get(photo_id))
                for photo_id in photos.values()
            )
        except (ValueError, LookupError, TypeError):  # something in them can't be read
            certain = False
        if certain:
            twins[twin_id] = photos
            continue
        pair = find_pair(connection, twin_id)
        if pair is not None and _differ(connection, *pair):
            apart.append(pair)
    if len(twins) < len(found):
        log.warning("%d photos stay as they are, recorded twice: the two records say different things", len(found) - len(twins))
    typed = [
        str(row["asset_id"]) for row in connection.execute(_PHOTOS_TYPED_RAW_SQL).fetchall()
        if row["asset_id"] not in found and _is_picture(row["canonical_path"])
    ]
    at_a_copy = {
        str(row["asset_id"]): str(row["path"]) for row in connection.execute(_AT_A_COPY_SQL).fetchall()
        if row["asset_id"] not in found
    }
    return _Plan(twins, typed, at_a_copy, apart)


def _delete_files(connection: sqlite3.Connection, relative_paths: list[str]) -> None:
    """Delete these of the catalog's previews, but for those still in use. Of
    the catalog where the database is: a copied one still names the other."""
    if not relative_paths:
        return
    root = Path(connection.execute("PRAGMA database_list").fetchone()[2]).parent
    used = {str(row[0]) for row in connection.execute("SELECT relative_path FROM preview_entries")}
    for relative in set(relative_paths) - used:
        with suppress(OSError):
            (root / relative).unlink(missing_ok=True)


def _is_picture(path: str) -> bool:
    return formats.kind_of(Path(path)) == "image"


# ── what the two records say ───────────────────────────────────────────────

def _read_at_different_times(connection: sqlite3.Connection, photo_id: str, twin_id: str) -> bool:
    """Whether the file may have been written over between the two readings."""
    return connection.execute(
        "SELECT COUNT(*) FROM (SELECT DISTINCT file_size, modified_time FROM assets WHERE asset_id IN (?, ?))", (photo_id, twin_id),
    ).fetchone()[0] > 1


def _same_picture(connection: sqlite3.Connection, photo_id: str, twin_id: str) -> bool:
    """A photo taken out of the library can have left its first record behind,
    and another photo be at its path now. Written over since, the file still
    says when it was taken, and with what. Where neither of the two does, its
    size tells (the same bytes elsewhere have their own time), but for formats
    in which any two pictures can be of one size."""
    if not _read_at_different_times(connection, photo_id, twin_id):
        return True
    one, other = connection.execute(
        "SELECT file_size, extension, json_extract(metadata_json, '$.capture_time') AS taken, "
        "json_extract(metadata_json, '$.camera_model') AS camera FROM assets WHERE asset_id IN (?, ?)", (photo_id, twin_id),
    ).fetchall()
    if (one["taken"], one["camera"]) != (other["taken"], other["camera"]):
        return False
    return one["taken"] is not None or (
        one["file_size"] == other["file_size"] and one["extension"] not in (".tif", ".tiff", ".bmp")
    )


def _disagree(connection: sqlite3.Connection, photo_id: str, twin_id: str, raw_id: str | None) -> bool:
    """Whether the user wrote one thing on a photo, or on the RAW shown with
    it, and another on its second record."""
    if any(_differ(connection, twin_id, other) for other in (photo_id, raw_id) if other is not None):
        return True
    recipes = {
        str(row[0]) for row in connection.execute(
            "SELECT recipe_json FROM asset_links WHERE parent_asset_id IN (?, ?) AND relation_type = ?", (photo_id, twin_id, EDIT_RECIPE),
        )
    }
    if len(recipes) > 1:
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


def _differ(connection: sqlite3.Connection, asset_id: str, other_id: str) -> bool:
    """In a rating, a flag, a description or a place: one the user cleared
    is their word too."""
    places = {
        tuple(row) for row in connection.execute(
            "SELECT latitude, longitude, place_id FROM asset_locations WHERE asset_id IN (?, ?) AND source = 'manual'", (asset_id, other_id),
        )
    }
    one, other = (
        connection.execute(
            "SELECT app_rating, rating_origin, app_flag, flag_origin, user_description FROM assets WHERE asset_id = ?", (which,)
        ).fetchone() for which in (asset_id, other_id)
    )
    return len(places) > 1 or any(
        one[origin] == other[origin] == "user" and (one[value] or 0) != (other[value] or 0)
        for value, origin in (("app_rating", "rating_origin"), ("app_flag", "flag_origin"))
    ) or (None not in (one["user_description"], other["user_description"]) and one["user_description"] != other["user_description"])


def _is_alone(connection: sqlite3.Connection, stack: sqlite3.Row, photo_id: str) -> bool:
    return str(stack["primary_asset_id"]) == photo_id and connection.execute(
        "SELECT COUNT(*) FROM resource_set_items WHERE set_id = ?", (stack["set_id"],)
    ).fetchone()[0] <= 1


# ── a photo with a second record ────────────────────────────────────────────

class _Done(NamedTuple):
    photo_id: str | None  # the photo that has what the second record had
    gone: bool  # the second record
    previews: list[str]  # files nothing needs then


def give_back(connection: sqlite3.Connection, twin_id: str, photos: dict[str, str]) -> _Done:
    """Give these files back to their photos (one for each copy of the file:
    to a source, the same bytes are one record). The second record goes, or
    stays as what it is besides: the one record of yet another copy that is a
    photo of the library, or of one that only the source has. Does not
    commit."""
    measure_again(connection, [twin_id])
    for path, photo_id in photos.items():
        if _read_at_different_times(connection, photo_id, twin_id):
            mark_previews_stale(connection, photo_id)
            measure_again(connection, [photo_id])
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
        return _Done(None, False, [])
    was_at = connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (twin_id,)).fetchone()[0]
    photo_id = photos.get(str(was_at)) or next(iter(photos.values()))
    source = connection.execute(
        "SELECT cache.path FROM raw_metadata_cache AS cache JOIN asset_files AS files "
        "ON files.path = cache.path AND files.asset_id = cache.raw_asset_id WHERE cache.raw_asset_id = ?", (twin_id,),
    ).fetchone()
    if source is not None:
        _leave_matches(connection, twin_id, photo_id)
    else:
        connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ? WHERE raw_asset_id = ?", (photo_id, twin_id))
    previews = _replace(connection, twin_id, photo_id)
    if source is not None:
        return _Done(photo_id, False, [*previews, *_leave_to_the_source(connection, twin_id, str(source[0]))])
    connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (twin_id,))
    return _Done(photo_id, True, [*previews, *delete_raw_records(connection, [twin_id])])


def _leave_matches(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """The copy the source has is what other photos are matched to, as it was.
    Only the photo itself isn't, nor is it a candidate for it."""
    row = connection.execute(
        "SELECT image_path, raw_asset_id, candidate_json FROM image_lookup_registry WHERE image_asset_id = ?", (photo_id,)
    ).fetchone()
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id IN (?, ?) AND relation_type IN (?, ?)",
        (twin_id, twin_id, photo_id, *_MATCHES),
    )
    if row is None:
        return
    if row["raw_asset_id"] == twin_id:
        connection.execute(f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_path = ?", (row["image_path"],))
    _drop_candidates(connection, row, {twin_id})


def _leave_to_the_source(connection: sqlite3.Connection, twin_id: str, path: str) -> list[str]:
    """What the user gave it is the photo's now."""
    previews = [str(row[0]) for row in connection.execute("SELECT relative_path FROM preview_entries WHERE asset_id = ?", (twin_id,))]
    connection.execute("DELETE FROM asset_files WHERE asset_id = ? AND path != ?", (twin_id, path))
    for table in ("asset_tags", "people_asset_index", "asset_faces", "preview_entries"):
        connection.execute(f"DELETE FROM {table} WHERE asset_id = ?", (twin_id,))
    connection.execute(
        "UPDATE assets SET canonical_path = ?, app_rating = NULL, rating_origin = NULL, app_flag = NULL, flag_origin = NULL, "
        "user_description = NULL WHERE asset_id = ?", (path, twin_id),
    )
    name_after_path(connection, twin_id, path)
    return previews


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
        "INSERT INTO collection_items (collection_id, asset_id, added_at, catalog_source) "
        "SELECT collection_id, ?, added_at, catalog_source FROM collection_items WHERE asset_id = ? "
        "ON CONFLICT(collection_id, asset_id) DO UPDATE SET catalog_source = NULL WHERE excluded.catalog_source IS NULL",
        (photo_id, twin_id),
    )


def _replace(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> list[str]:
    """Everything that names the second record as a photo names the photo, and
    what was read off the picture since is the photo's: it is the later
    reading. Returns the previews it takes the place of."""
    _rename_links(connection, twin_id, photo_id)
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
    for table in ("asset_local_text", "asset_semantic", "asset_colors", "asset_visual"):
        if connection.execute(f"SELECT 1 FROM {table} WHERE asset_id = ?", (twin_id,)).fetchone() is not None:
            connection.execute(f"DELETE FROM {table} WHERE asset_id = ?", (photo_id,))
            connection.execute(f"UPDATE {table} SET asset_id = ? WHERE asset_id = ?", (photo_id, twin_id))
    previews = []
    for row in connection.execute("SELECT cache_key, kind FROM preview_entries WHERE asset_id = ? AND status = 'ready'", (twin_id,)).fetchall():
        previews += [str(old[0]) for old in connection.execute(
            "SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = ?", (photo_id, row["kind"])
        )]
        connection.execute("DELETE FROM preview_entries WHERE asset_id = ? AND kind = ?", (photo_id, row["kind"]))
        connection.execute(
            "UPDATE preview_entries SET asset_id = ?, cache_key = ? WHERE cache_key = ?",
            (photo_id, _preview_cache_key(photo_id, str(row["kind"])), row["cache_key"]),
        )
    return previews


def _rename_links(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """A link's own id is made of the two it links. One both records have is
    the photo's: a file has one recipe, and here the two are the same. Where
    the second record stays as a source's, so do the matches to it."""
    kept = connection.execute("SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ?", (twin_id,)).fetchone() is not None
    links = [link for link in connection.execute(
        "SELECT link_id, parent_asset_id, child_asset_id, relation_type FROM asset_links WHERE parent_asset_id = ? OR child_asset_id = ?",
        (twin_id, twin_id),
    ).fetchall() if not (kept and link["parent_asset_id"] == twin_id and link["relation_type"] in _MATCHES)]
    for link in links:
        parent_id, child_id = (photo_id if link[end] == twin_id else link[end] for end in ("parent_asset_id", "child_asset_id"))
        relation = link["relation_type"]
        had = connection.execute(
            "SELECT 1 FROM asset_links WHERE link_id != ? AND parent_asset_id = ? AND relation_type = ? AND (child_asset_id = ? OR relation_type = ?)",
            (link["link_id"], parent_id, relation, child_id, EDIT_RECIPE),
        ).fetchone()
        if had is not None:
            connection.execute("DELETE FROM asset_links WHERE link_id = ?", (link["link_id"],))
        else:
            connection.execute(
                "UPDATE asset_links SET link_id = ?, parent_asset_id = ?, child_asset_id = ? WHERE link_id = ?",
                (link_id(parent_id, child_id, relation), parent_id, child_id, link["link_id"]),
            )


def _name_in_json(connection: sqlite3.Connection, replaced: dict[str, str]) -> None:
    """An edit's document and a linked catalog's last sync name photos too."""
    for table, column in (("asset_links", "recipe_json"), ("catalog_source_items", "data_json")):
        for row in connection.execute(f"SELECT rowid, {column} FROM {table} WHERE {column} GLOB '*\"raw_*'").fetchall():
            text = re.sub(r'"(raw_[^"]*)"', lambda name: f'"{replaced.get(name[1], name[1])}"', row[1])
            if text != row[1]:
                connection.execute(f"UPDATE {table} SET {column} = ? WHERE rowid = ?", (text, row[0]))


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

def _make_photos(connection: sqlite3.Connection, asset_ids: list[str]) -> list[str]:
    """Returns the photos made on top, of one that was several copies."""
    measure_again(connection, asset_ids)
    files = []
    for asset_id in asset_ids:
        connection.execute("UPDATE assets SET asset_type = 'image', updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?", (asset_id,))
        # Paired as a RAW: with a JPG of its name, or as a PNG beside one.
        connection.execute("DELETE FROM raw_pairs WHERE raw_asset_id = ?", (asset_id,))
        own = connection.execute("SELECT image_path FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,)).fetchall()
        files += [str(row[0]) for row in own] if len(own) > 1 else []
    if not files:
        return []
    split_shared_asset_ids(connection, commit=False)
    made = [connection.execute("SELECT image_asset_id FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()[0] for path in files]
    return [asset_id for asset_id in dict.fromkeys(made) if asset_id not in asset_ids]


# ── what photos were matched to ─────────────────────────────────────────────

_MATCHES = ("source_of", NOT_SOURCE_OF)

def _forget_self_matches(connection: sqlite3.Connection, photo_ids: list[str], replaced: dict[str, str]) -> None:
    """A JPG's second record was the best match there was for the JPG. And a
    candidate that was a second record is its photo now."""
    connection.executemany(
        f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_asset_id = ? AND raw_asset_id = image_asset_id", [(i,) for i in photo_ids],
    )
    connection.executemany(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = parent_asset_id AND relation_type IN (?, ?)",
        [(photo_id, *_MATCHES) for photo_id in photo_ids],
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
    _drop_candidates(connection, row, ruled)


def _drop_candidates(connection: sqlite3.Connection, row: sqlite3.Row, ids: set[str]) -> None:
    try:
        candidates = json.loads(row["candidate_json"])
    except ValueError:
        return
    if isinstance(candidates, list):
        kept = [entry for entry in candidates if not isinstance(entry, dict) or str(entry.get("raw_asset_id")) not in ids]
        if kept != candidates:
            set_candidates(connection, row["image_path"], json.dumps(kept))


# ── RAW+JPG pairs ───────────────────────────────────────────────────────────

def _pair(connection: sqlite3.Connection, photo_ids: list[str]) -> None:
    """Pair them with their RAWs, as an import does, and have the two of a
    merged pair carry the same. Where the user wrote different things on the
    two, one of them would lose: those stay two photos."""
    for photo_id in photo_ids:
        pair = find_pair(connection, photo_id)
        if pair is not None and _differ(connection, *pair):
            keep_apart(connection, pair)
        elif pair is not None and pair_asset(connection, photo_id):
            _take_over_place(connection, *pair)
    if not is_merged(connection):
        return
    for photo_id, raw_id in merged_raws(connection, photo_ids).items():
        if not _differ(connection, photo_id, raw_id):
            reconcile(connection, photo_id, raw_id)


def _take_over_place(connection: sqlite3.Connection, photo_id: str, raw_id: str) -> None:
    """A place set by hand on the RAW is the photo's: the RAW isn't shown."""
    places = {row["asset_id"]: row for row in connection.execute(
        "SELECT asset_id, latitude, longitude FROM asset_locations WHERE asset_id IN (?, ?) AND source = 'manual'", (photo_id, raw_id),
    )}
    if raw_id in places and photo_id not in places:
        set_manual_asset_location(connection, photo_id, places[raw_id]["latitude"], places[raw_id]["longitude"])
