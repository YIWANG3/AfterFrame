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

No original is read or changed. A RAW that only a source's scan has read stays
out of the library, as it should where nobody imported it: the next import of
its folder brings it in.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
from collections.abc import Collection
from contextlib import suppress
from pathlib import Path
from typing import Any, NamedTuple

from .. import formats
from ..shot_ids import two_shots
from ..source_presence import gone as files_gone
from .assets import mark_previews_stale, name_after_path
from .core import backup_before_repair, set_record_of
from .edit_recipes import RELATION as EDIT_RECIPE
from .files import asset_id_at
from .locations import copy_manual_location, delete_asset_location
from .maintenance import is_only_a_sources
from .people import faces_disagree, take_over_faces
from .raw_links import NOT_SOURCE_OF, TWINS_SQL, UNLINKED
from .raw_pairs import FLAG_ORIGIN, RATING_ORIGIN, find_pair, is_merged, merged_raws, pair_asset, reconcile, values_differ
from .raw_sources import (
    candidates_renamed,
    delete_raw_records,
    in_a_source,
    is_matched_at,
    match_at,
    part_candidate,
    part_copy,
    rows_with_candidates,
    set_candidates,
)
from .resource_sets import get_resource_set_for_asset, link_assets, link_id, split_shared_asset_ids
from .visual import measure_again

log = logging.getLogger(__name__)

_PICTURES = ", ".join(f"'{extension}'" for extension in sorted(formats.IMAGE_EXTENSIONS))

_PHOTOS_TYPED_RAW_SQL = f"""
    SELECT DISTINCT assets.asset_id
    FROM assets JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
    WHERE assets.asset_type = 'raw' AND lower(assets.extension) IN ({_PICTURES})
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


# Photos whose file went with their second record, when its source was removed.
_WITHOUT_FILE_SQL = """
    SELECT registry.image_path, registry.image_asset_id
    FROM image_lookup_registry AS registry LEFT JOIN asset_files AS files ON files.path = registry.image_path
    WHERE files.path IS NULL
"""


class _Plan(NamedTuple):
    # Second record -> {file: its photo}. More than one where the same bytes
    # are in several folders: to a source they are one record. Of one of
    # `unsure`, those that are certain.
    twins: dict[str, dict[str, str]]
    typed: list[str]  # photos typed 'raw' that are no RAW
    at_a_copy: dict[str, str]  # photo -> its file
    without_file: dict[str, str]  # file -> its photo
    itself: list[str]  # photos 0.6.3 matched to themselves
    shared: list[str]  # second records that stay, each as several photos
    unsure: list[str]  # second records that stay

    def is_empty(self) -> bool:
        return not any(self[:-1])


def repair(connection: sqlite3.Connection) -> None:
    """Put a catalog right, where there is anything to: the first thing the
    app does with one it opens (the split-shared-assets command). An older
    version can have had it since, so each opening looks: a few reads, 0.15 s
    for 40,000 photos.

    All of it is one transaction. Stopped half way it hasn't happened, and the
    next opening does it; so it is where anything fails, a full disk for one,
    and the catalog opens all the same. The database as it was is copied
    before the changes are made good. What nothing needs any more of the
    previews goes once they are."""
    try:
        plan = _plan(connection)
        if plan.unsure:
            log.warning("%d photos stay as they are, recorded twice: the two records say different things", len(plan.unsure))
        if plan.is_empty():
            return
        if connection.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
            # On a drive that can't do that, changes that outgrow the memory
            # for them would lock the database for the copy of it below too.
            connection.execute("PRAGMA cache_spill=OFF")
        connection.execute("BEGIN IMMEDIATE")
        previews: list[str] = []
        done = 0
        # Again: another process may have been at it. And once more after each
        # time: with its copies sorted out, a file can turn out to have a
        # second record too.
        while done < 5 and (gone := _repair(connection, _plan(connection))) is not None:
            previews += gone
            done += 1
        if not done:
            connection.rollback()
            return
        backup_before_repair(connection)
        connection.commit()
    except Exception as error:
        connection.rollback()
        log.warning("photos a RAW source recorded a second time are put right another time: %s", error)
    else:
        _delete_files(connection, previews)


def _repair(connection: sqlite3.Connection, plan: _Plan) -> list[str] | None:
    """Returns the previews nothing needs then. None when nothing was done."""
    photos = [*plan.typed, *plan.at_a_copy]
    unsure = set(plan.unsure)
    gone: dict[str, str] = {}  # second record -> photo
    renamed: dict[str, str] = {}  # the same, and those that stay for a source
    previews: list[str] = []
    for twin_id, files in plan.twins.items():
        connection.execute("SAVEPOINT source_twin")
        try:
            done = give_back(connection, twin_id, files)
        except (sqlite3.IntegrityError, ValueError, LookupError) as error:
            connection.execute("ROLLBACK TO source_twin")
            connection.execute("RELEASE source_twin")
            log.warning("%s stays as it is, recorded twice: %s", next(iter(files)), error)
            continue
        connection.execute("RELEASE source_twin")
        photos += files.values()
        previews += done.previews
        if done.photo_id is None:
            if twin_id not in unsure:
                plan.typed.append(twin_id)
                photos.append(twin_id)
        else:
            renamed[twin_id] = done.photo_id
            if done.gone:
                gone[twin_id] = done.photo_id

    if not photos and not plan.itself and not plan.shared and not plan.without_file:
        return None
    for path, photo_id in plan.without_file.items():
        set_record_of(connection, path, photo_id)
    for photo_id, path in plan.at_a_copy.items():
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (path, photo_id))
        name_after_path(connection, photo_id, path)
    confirmed = _confirmed_as_itself(connection, [*photos, *plan.itself, *plan.shared])
    by_hand = {path: copy for path, record_id in confirmed.items() if (copy := _made_from_its_copy(connection, path, record_id)) is not None}
    photos += _make_photos(connection, plan.typed, [*(confirmed[path] for path in by_hand), *plan.shared])
    for path, copy in by_hand.items():
        _match_to_its_copy(connection, path, copy)
    _name_in_json(connection, renamed)
    _forget_self_matches(connection, [*photos, *plan.itself], gone)
    for photo_id in photos:
        _forget_ruled_out(connection, photo_id)
        _forget_copies(connection, photo_id)
    _pair(connection, photos)
    return previews


def _plan(connection: sqlite3.Connection) -> _Plan:
    """What there is to do, found with plain reads."""
    twice = [row for row in connection.execute(TWINS_SQL).fetchall() if _is_picture(row["path"])]  # a RAW's record is the one typed 'raw'
    # What the library shows a file as is the file's record, whatever it says.
    # One it doesn't show was taken out of it, and is a source's now. And a
    # photo it shows as another file is that one's: its record went to a copy.
    # But where the second record is, or was, another photo's too, the file can
    # have been that picture for a while.
    shown = dict(connection.execute("SELECT image_path, image_asset_id FROM image_lookup_registry")) if twice else {}
    shown_at: dict[str, set[str]] = {}
    for path, asset_id in shown.items():
        shown_at.setdefault(asset_id, set()).add(path)
    found: dict[str, dict[str, str]] = {}
    for row in twice:
        at = shown.get(row["path"])
        if at == row["photo_id"] or (at == row["twin_id"] and row["photo_id"] not in shown_at):
            found.setdefault(str(row["twin_id"]), {})[str(row["path"])] = str(row["photo_id"])
    raws = merged_raws(connection, [photo_id for photos in found.values() for photo_id in photos.values()])
    twins, unsure = {}, []
    for twin_id, photos in found.items():
        try:
            anothers = twin_id in shown_at or bool(_left_behind(connection, twin_id, photos))
            certain = {
                path: photo_id for path, photo_id in photos.items()
                if (shown.get(path) == photo_id and (anothers or is_only_a_sources(connection, twin_id)))
                or (_same_picture(connection, photo_id, twin_id) and not _disagree(connection, photo_id, twin_id, raws.get(photo_id)))
            }
        except (ValueError, LookupError, TypeError):  # something in them can't be read
            certain = {}
        if certain:
            twins[twin_id] = certain
        if len(certain) < len(photos):
            unsure.append(twin_id)
    typed = [str(row[0]) for row in connection.execute(_PHOTOS_TYPED_RAW_SQL) if row[0] not in found]
    at_a_copy = {
        str(row["asset_id"]): str(row["path"]) for row in connection.execute(_AT_A_COPY_SQL).fetchall()
        if row["asset_id"] not in twins
    }
    without_file = {str(row["image_path"]): str(row["image_asset_id"]) for row in connection.execute(_WITHOUT_FILE_SQL)}
    itself = [
        str(row[0]) for row in connection.execute("SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id = image_asset_id")
        if row[0] not in found
    ]
    shared = [twin_id for twin_id in unsure if len(shown_at.get(twin_id, ())) > 1]
    return _Plan(twins, typed, at_a_copy, without_file, itself, shared, unsure)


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
    says when it was taken, and with what, and which shot of a burst it is.
    Where it doesn't, its size tells (the same bytes elsewhere have their own
    time), but for formats in which any two pictures can be of one size. Its
    size doesn't tell, nor does the time it was written, against what else is
    known: how large the two pictures are, and whether the two files are one,
    where both were read to the end."""
    one, other = connection.execute(
        "SELECT asset_id, file_size, modified_time, extension, json_extract(metadata_json, '$.capture_time') AS taken, json_extract(metadata_json, '$.camera_make') AS make, "
        "json_extract(metadata_json, '$.camera_model') AS camera, json_extract(metadata_json, '$.capture_ids') AS ids, "
        "json_extract(metadata_json, '$.width') AS width, json_extract(metadata_json, '$.height') AS height, fingerprint, "
        "json_extract(metadata_json, '$.fingerprint_level') IS 'head-only' AS in_part FROM assets WHERE asset_id IN (?, ?)", (photo_id, twin_id),
    ).fetchall()
    ids = [None if row["ids"] is None else json.loads(row["ids"]) for row in (one, other)]
    if two_shots(*ids) or _two_cameras(one, other):
        return False
    # A file has several times, and a reader that didn't look for these numbers
    # (an older version's) could take another one.
    alike = None in ids or None in (one["taken"], other["taken"]) or one["taken"] == other["taken"]
    sizes = [{row["width"], row["height"]} for row in (one, other)]  # lying or upright: readers differ
    whole = {row["fingerprint"] for row in (one, other) if row["fingerprint"] and not row["in_part"] and row["asset_id"] != f"raw_{row['fingerprint'][:24]}"}
    one_file = one["file_size"] == other["file_size"] and len(whole) < 2 and (None in sizes[0] | sizes[1] or sizes[0] == sizes[1])
    if alike and one_file and one["modified_time"] == other["modified_time"]:
        return True
    if (one["taken"], one["camera"]) != (other["taken"], other["camera"]):
        return False
    if None not in (one["taken"], one["camera"]):
        return True
    return one_file and one["extension"] not in (".tif", ".tiff", ".bmp")


def _two_cameras(one: sqlite3.Row, other: sqlite3.Row) -> bool:
    """Readers don't all write a maker in full, and some put it before the model."""
    makes, models = (
        [str(row[key] or "").lower().split() for row in (one, other)] for key in ("make", "camera")
    )
    if all(makes) and makes[0][0] != makes[1][0]:
        return True
    short, long = sorted(models, key=len)
    return bool(short) and long[-len(short):] != short


def _disagree(connection: sqlite3.Connection, photo_id: str, twin_id: str, raw_id: str | None) -> bool:
    """Whether the user wrote one thing on a photo, or on the RAW shown with
    it, and another on its second record."""
    if any(values_differ(connection, twin_id, other) for other in (photo_id, raw_id) if other is not None):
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
    photo of the library, or was (_left_behind), or of one that only the source
    has. What the library shows as the second record has what is on that: one
    it shows with its own record all along gets none of it. Does not commit."""
    shown = dict(connection.execute(
        "SELECT image_path, image_asset_id FROM image_lookup_registry WHERE image_asset_id IN (SELECT value FROM json_each(?))",
        (json.dumps([twin_id, *photos.values()]),),
    ))
    others = sorted(path for path, asset_id in shown.items() if asset_id == twin_id and path not in photos)
    its = [photo_id for path, photo_id in photos.items() if shown.get(path) == twin_id]
    if twin_id not in shown.values():
        others = _left_behind(connection, twin_id, photos)
        its = [] if others else list(photos.values())
    measure_again(connection, [twin_id])
    # One shown as itself can have been the other picture when a source read it.
    same = {path for path, photo_id in photos.items() if photo_id in its or _same_picture(connection, photo_id, twin_id)}
    _forget_itself(connection, twin_id, photos, same)
    for path, photo_id in photos.items():
        part_candidate(connection, twin_id, photo_id, path, same=path in same)
    for path, photo_id in photos.items():
        if _read_at_different_times(connection, photo_id, twin_id):
            mark_previews_stale(connection, photo_id)
            measure_again(connection, [photo_id])
        if photo_id in its:
            _merge_values(connection, photo_id, twin_id)
            copy_manual_location(connection, twin_id, photo_id)
        set_record_of(connection, path, photo_id)
        connection.execute(
            "UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ? AND image_asset_id = ?",
            (photo_id, path, twin_id),
        )
    if others:
        connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (others[0], twin_id))
        name_after_path(connection, twin_id, others[0])
        return _Done(None, False, [])
    was_at = connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (twin_id,)).fetchone()[0]
    photo_id = photos[str(was_at)] if photos.get(str(was_at)) in its else its[0]
    source = connection.execute(
        "SELECT cache.path FROM raw_metadata_cache AS cache JOIN asset_files AS files "
        "ON files.path = cache.path AND files.asset_id = cache.raw_asset_id WHERE cache.raw_asset_id = ?", (twin_id,),
    ).fetchone()
    if source is None:
        connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ? WHERE raw_asset_id = ?", (photo_id, twin_id))
    _replace(connection, twin_id, photo_id)
    copies = [str(row[0]) for row in connection.execute("SELECT path FROM asset_files WHERE asset_id = ?", (twin_id,))]
    copies = sorted(set(copies) - files_gone(copies))
    if source is not None:
        return _Done(photo_id, False, _leave_to_the_source(connection, twin_id, str(source[0]), copies))
    for path in copies:  # a source's, read as the same file
        set_record_of(connection, path, photo_id)
    connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (twin_id,))
    return _Done(photo_id, True, delete_raw_records(connection, [twin_id]))


def _left_behind(connection: sqlite3.Connection, twin_id: str, photos: dict[str, str]) -> list[str]:
    """The files of a record the library doesn't show, besides these photos':
    it was a photo of its own (is_only_a_sources), and what was written on it
    is for the next import of one of them."""
    if is_only_a_sources(connection, twin_id):
        return []
    files = {str(row[0]) for row in connection.execute(
        "SELECT path FROM asset_files WHERE asset_id = ? UNION SELECT canonical_path FROM assets WHERE asset_id = ?", (twin_id, twin_id),
    )} - photos.keys()
    return sorted(files - files_gone(sorted(files)))


def _forget_itself(connection: sqlite3.Connection, twin_id: str, photos: dict[str, str], same: set[str]) -> None:
    """These photos were matched to their own second record. None of them is
    to another that had the same one: that is a copy of it. But for one the
    user said is made from that copy, where that is the `same` picture still:
    to the other photo, or the record, where that is another copy's. Two that
    are both the record's are for when that is a photo (_match_to_its_copy)."""
    ids = [twin_id, *photos.values()]
    shown = dict(connection.execute(  # a photo that was moved is where it was before (maintenance.claim_moved_original)
        "SELECT image_path, image_asset_id FROM image_lookup_registry WHERE image_asset_id IN (SELECT value FROM json_each(?))", (json.dumps(ids),),
    ))
    by_hand = {}
    for path, asset_id in shown.items():
        photo_id = photos.get(path, asset_id)
        copy = _made_from_its_copy(connection, path, twin_id, {at for at in photos if at not in same or photos[at] == photo_id})
        if copy is None:
            continue
        by_hand[path] = copy
        if copy not in photos and any(is_matched_at(connection, twin_id, at) for at in photos):
            match_at(connection, twin_id, copy)
    connection.executemany(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type IN (?, ?)",
        [(twin_id, asset_id, *_MATCHES) for asset_id in ids],
    )
    for path, copy in by_hand.items():
        _confirm(connection, path, photos.get(path, shown[path]), twin_id, photos.get(copy, twin_id), copy)
    for row in connection.execute(
        "SELECT image_path, raw_asset_id, candidate_json FROM image_lookup_registry WHERE image_asset_id IN (SELECT value FROM json_each(?))",
        (json.dumps(ids),),
    ).fetchall():
        if row["image_path"] in by_hand:
            continue
        if row["raw_asset_id"] == twin_id:
            connection.execute(f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_path = ?", (row["image_path"],))
        _drop_candidates(connection, row, {twin_id})


def _leave_to_the_source(connection: sqlite3.Connection, twin_id: str, path: str, copies: list[str]) -> list[str]:
    """What the user gave it is the photo's now. It is the record of the
    `copies` other sources have too."""
    previews = [str(row[0]) for row in connection.execute("SELECT relative_path FROM preview_entries WHERE asset_id = ?", (twin_id,))]
    connection.execute(
        "DELETE FROM asset_files WHERE asset_id = ? AND path != ? AND path NOT IN (SELECT value FROM json_each(?))", (twin_id, path, json.dumps(copies)),
    )
    for table in ("asset_tags", "people_asset_index", "asset_faces", "preview_entries"):
        connection.execute(f"DELETE FROM {table} WHERE asset_id = ?", (twin_id,))
    connection.execute(
        "UPDATE assets SET asset_type = 'raw', canonical_path = ?, app_rating = NULL, rating_origin = NULL, app_flag = NULL, flag_origin = NULL, "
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
            f"SELECT asset_id, app_rating, {RATING_ORIGIN} AS rating_origin, app_flag, {FLAG_ORIGIN} AS flag_origin, user_description, exists_on_disk "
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


def _replace(connection: sqlite3.Connection, twin_id: str, photo_id: str) -> None:
    """Everything that names the second record as a photo names the photo, and
    what was read off the picture since is the photo's: it is the later
    reading. Not the previews: a file of those is called by its record, and
    the photo has its own."""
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


# Where JSON names photos: "assetId": "…", "origin_asset_id": "…", "asset": "…",
# "asset_ids": ["…", …]. Not in what the user typed, where a quote is escaped.
_NAMES_PHOTOS = re.compile(r'"(?:\w*asset_?id|asset)"\s*:\s*"[^"\\]*"|"\w*asset_?ids"\s*:\s*\[[^\]{}:]*', re.IGNORECASE)


def _name_in_json(connection: sqlite3.Connection, replaced: dict[str, str]) -> None:
    """An edit's document, a linked catalog's last sync, and a job (which an
    AI repaint was made by) name photos too."""
    def renamed(found: re.Match[str]) -> str:
        return re.sub(r'"([a-z]+_[^"\\]*)"', lambda name: f'"{replaced.get(name[1], name[1])}"', found[0])

    kinds = sorted({asset_id.split("_")[0] for asset_id in replaced})
    named = " OR ".join("{column} GLOB ?" for _ in kinds)
    for table, column in (("asset_links", "recipe_json"), ("catalog_source_items", "data_json"), ("jobs", "payload_json"), ("jobs", "result_json")) if kinds else ():
        for row in connection.execute(
            f"SELECT rowid, {column} FROM {table} WHERE {named.format(column=column)}", [f'*"{kind}_*' for kind in kinds],
        ).fetchall():
            text = _NAMES_PHOTOS.sub(renamed, row[1])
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

def _make_photos(connection: sqlite3.Connection, asset_ids: list[str], photo_ids: list[str]) -> list[str]:
    """Returns the photos made on top, of one that was several copies. So can
    these `photo_ids` be, that are photos already."""
    measure_again(connection, asset_ids)
    files = []
    for asset_id in asset_ids:
        connection.execute(
            f"UPDATE assets SET asset_type = 'image', rating_origin = {RATING_ORIGIN}, flag_origin = {FLAG_ORIGIN}, updated_at = CURRENT_TIMESTAMP "
            "WHERE asset_id = ?", (asset_id,),
        )
        # Last read by the source, for what matching needs, and written over
        # before that as far as anybody knows: the next import reads it. As if
        # its sidecar had changed (reverse_lookup.unchanged_asset_id).
        connection.execute(
            "UPDATE assets SET metadata_json = json_set(metadata_json, '$.sidecar_modified_time', 'to be read') "
            "WHERE asset_id = ? AND json_valid(metadata_json) AND json_type(metadata_json, '$.fingerprint_level') IS NOT NULL", (asset_id,),
        )
        # Paired as a RAW: with a JPG of its name, or as a PNG beside one.
        connection.execute("DELETE FROM raw_pairs WHERE raw_asset_id = ?", (asset_id,))
    records = list(dict.fromkeys([*asset_ids, *photo_ids]))
    for asset_id in records:
        own = connection.execute("SELECT image_path FROM image_lookup_registry WHERE image_asset_id = ?", (asset_id,)).fetchall()
        if len(own) > 1:
            files += [str(row[0]) for row in own]
    if not files:
        return []
    split_shared_asset_ids(connection, commit=False, twins_too=photo_ids)
    made = [connection.execute("SELECT image_asset_id FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()[0] for path in files]
    return [asset_id for asset_id in dict.fromkeys(made) if asset_id not in records]


# ── what photos were matched to ─────────────────────────────────────────────

_MATCHES = ("source_of", NOT_SOURCE_OF)

def _confirmed_as_itself(connection: sqlite3.Connection, photo_ids: list[str]) -> dict[str, str]:
    """Those of these photos the user confirmed the match of to their own
    record, by path."""
    return dict(connection.execute(
        "SELECT image_path, image_asset_id FROM image_lookup_registry WHERE raw_asset_id = image_asset_id AND match_status = 'manual_confirmed' "
        "AND image_asset_id IN (SELECT value FROM json_each(?))", (json.dumps(photo_ids),),
    ).fetchall())


def _made_from_its_copy(connection: sqlite3.Connection, path: str, record_id: str, but: Collection[str] = ()) -> str | None:
    """Where the copy is that the user said the photo at `path` is made from,
    when the two were one record, this one. None of those in `but`."""
    row = connection.execute(
        "SELECT registry.candidate_json, cache.path FROM image_lookup_registry AS registry "
        "JOIN raw_metadata_cache AS cache ON cache.raw_asset_id = registry.raw_asset_id "
        "WHERE registry.image_path = ? AND registry.raw_asset_id = ? AND registry.match_status = 'manual_confirmed'", (path, record_id),
    ).fetchone()
    if row is None:
        return None
    # Where that is matched from, or was then: a source read since can have taken it along.
    then = [entry.get("path") for entry in _candidates(row) if entry.get("raw_asset_id") == record_id]
    return next((
        str(at) for at in (row["path"], *then) if at and at != path and at not in but and asset_id_at(connection, at) == record_id
    ), None)


def _match_to_its_copy(connection: sqlite3.Connection, path: str, copy: str) -> None:
    """The copy has a record of its own: it is a photo too, or gets one."""
    photo = connection.execute("SELECT image_asset_id, raw_asset_id FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()
    raw_id = asset_id_at(connection, copy)
    if raw_id is None or raw_id == photo["image_asset_id"]:
        raw_id = part_copy(connection, photo["image_asset_id"], copy)
    elif in_a_source(connection, copy):
        part_candidate(connection, photo["image_asset_id"], raw_id, copy, same=True)
    _confirm(connection, path, photo["image_asset_id"], photo["raw_asset_id"], raw_id, copy)


def _confirm(connection: sqlite3.Connection, path: str, photo_id: str, was_id: str, raw_id: str, at: str) -> None:
    """What the user said this photo is made from is the record `raw_id` now."""
    row = connection.execute("SELECT score, candidate_json FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()
    connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ? WHERE image_path = ?", (raw_id, path))
    set_candidates(connection, path, json.dumps(candidates_renamed(_candidates(row), {was_id: (raw_id, at)})))
    link_assets(connection, raw_id, photo_id, "source_of", max(float(row["score"]), 0.7), "user")  # as confirm_match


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
        candidates = _candidates(row)
        kept: dict[str, dict] = {}
        for entry in candidates:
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


def _forget_copies(connection: sqlite3.Connection, photo_id: str) -> None:
    """Nor is a photo made from another of the same bytes: with its second
    record split from that one's (split_shared_asset_ids, up to 0.6.3), that
    was the best match."""
    row = connection.execute(
        "SELECT image_path, raw_asset_id, match_status, candidate_json FROM image_lookup_registry WHERE image_asset_id = ?", (photo_id,)
    ).fetchone()
    if row is None:
        return
    copies = {str(copy[0]) for copy in connection.execute(
        "SELECT other.asset_id FROM assets AS mine JOIN assets AS other ON other.fingerprint = mine.fingerprint AND other.asset_type = 'image' "
        "WHERE mine.asset_id = ? AND other.asset_id != mine.asset_id", (photo_id,),
    )}
    if row["match_status"] == "manual_confirmed":
        copies.discard(row["raw_asset_id"])
    elif row["raw_asset_id"] in copies:
        connection.execute(f"UPDATE image_lookup_registry SET {UNLINKED} WHERE image_path = ?", (row["image_path"],))
        connection.execute(
            "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = 'source_of'", (row["raw_asset_id"], photo_id),
        )
    _drop_candidates(connection, row, copies)


def _drop_candidates(connection: sqlite3.Connection, row: sqlite3.Row, ids: set[str]) -> None:
    candidates = _candidates(row)
    kept = [entry for entry in candidates if str(entry.get("raw_asset_id")) not in ids]
    if kept != candidates:
        set_candidates(connection, row["image_path"], json.dumps(kept))


def _candidates(row: sqlite3.Row) -> list[dict[str, Any]]:
    try:
        candidates = json.loads(row["candidate_json"])
    except ValueError:
        return []
    return [entry for entry in candidates if isinstance(entry, dict)] if isinstance(candidates, list) else []


# ── RAW+JPG pairs ───────────────────────────────────────────────────────────

def _pair(connection: sqlite3.Connection, photo_ids: list[str]) -> None:
    """Pair them with their RAWs, as an import does, and have the two of a
    merged pair carry the same: also the place set by hand on the RAW, which
    isn't shown any more."""
    for photo_id in photo_ids:
        pair = find_pair(connection, photo_id)
        if pair is not None and pair_asset(connection, photo_id, keep_both=True):
            copy_manual_location(connection, pair[1], pair[0])
    if not is_merged(connection):
        return
    for photo_id, raw_id in merged_raws(connection, photo_ids).items():
        if not values_differ(connection, photo_id, raw_id):
            reconcile(connection, photo_id, raw_id)
