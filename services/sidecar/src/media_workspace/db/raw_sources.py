"""The folders RAWs are matched from, and the photos linked to those RAWs
(docs/raw-source-management.md): what list_raw_sources, remove_raw_source and
the unlinking of photos (../raw_sources.py) read and write.

A photo's link to a RAW is its image_lookup_registry row, with a `source_of`
row in asset_links beside it. The RAWs there are to match from are
raw_metadata_cache.

Nothing here opens, commits or rolls back a transaction: that is the caller's."""
from __future__ import annotations

import json
import sqlite3
from collections import Counter
from contextlib import suppress
from pathlib import Path, PurePath
from typing import Any, NamedTuple

from ..models import ImageCandidate, RawMetadata
from ..source_presence import probe_all
from .core import hold, set_record_of
from .files import asset_id_at, canonical_path_of
from .folders import folder_clause
from .raw_links import MADE_FROM_RAW, NOT_SOURCE_OF, UNLINKED
from .resource_sets import link_id

# Photos whose RAW was found by matching. Needs the `registry` alias.
_LINKED = f"registry.raw_asset_id IS NOT NULL AND NOT {MADE_FROM_RAW}"


# ── the sources ─────────────────────────────────────────────────────────────

def _within(column: str, root: str) -> tuple[str, list[object]]:
    """`column` is the file or folder `root`, or inside it."""
    clause, params = folder_clause(root)
    return f"({column} = ? OR {clause.replace('assets.canonical_path', column)})", [root, *params]


def _within_any(column: str, roots: list[str]) -> tuple[str, list[object]]:
    if not roots:
        return "0", []
    clauses, params = zip(*(_within(column, root) for root in roots), strict=True)
    while len(clauses) > 1:  # two by two: SQLite takes no expression a thousand deep
        clauses = tuple(f"({' OR '.join(clauses[at:at + 2])})" for at in range(0, len(clauses), 2))
    return clauses[0], [value for group in params for value in group]


def active_roots(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    """The import's list of folders: root_type, path."""
    return connection.execute("SELECT root_type, path FROM catalog_roots WHERE is_active = 1 ORDER BY path").fetchall()


def in_a_source(connection: sqlite3.Connection, path: str) -> bool:
    """Whether RAWs are matched from the folder this file is in. One that was
    imported as photos is on that list as theirs: it is a source where any of
    its files is matched from (_source_roots). One that was removed is none,
    though the catalog may know files there. A file picked by hand is on the
    list too, and its folder decides."""
    roots = [(str(row["path"]), row["root_type"]) for row in active_roots(connection)]
    around = [root for root, _ in roots if _holds(root, path)]
    if any(kind == "raw" for root, kind in roots if root in around):
        return True
    folder = max((root for root in around if root != path), key=len, default=None)
    if folder is None:
        return False
    inner = [root for root, _ in roots if root != folder and _holds(folder, root)]
    separator = "\\" if "\\" in folder else "/"
    after = folder.rstrip("/\\") + separator
    end = after + "\U0010ffff"
    while (row := connection.execute(
        "SELECT path FROM raw_metadata_cache WHERE path > ? AND path < ? ORDER BY path LIMIT 1", (after, end),
    ).fetchone()) is not None:
        its = min((root for root in inner if _holds(root, row[0])), key=len, default=None)
        if its is None:
            return True
        after = row[0] if row[0] == its else its.rstrip("/\\") + separator + "\U0010ffff"  # past that folder
    return False


def is_a_sources_too(connection: sqlite3.Connection, asset_id: str, path: str) -> bool:
    """Whether a source has this file of a record. The catalog knows the files
    of sources only, next to the photos it shows (forget_copies), but for the
    one a record is called by: a photo can have been there."""
    return canonical_path_of(connection, asset_id) != path or in_a_source(connection, path)


def _holds(root: str, path: str) -> bool:
    inside = root.rstrip("/\\")
    return path == root or path.startswith((inside + "/", inside + "\\"))


def raws_outside(connection: sqlite3.Connection, roots: list[str]) -> list[str]:
    """The paths of the RAWs to match from that none of these folders holds."""
    covered, params = _within_any("cache.path", roots)
    return [str(row[0]) for row in connection.execute(
        f"SELECT cache.path FROM raw_metadata_cache AS cache WHERE NOT {covered}", params,
    )]


# Two candidates of one file, as far as a source reads it: its head and its
# size. Where the library has read both to the end, that says (an import's
# fingerprint is another than a source's): two uncompressed RAWs can have one
# head and one size. But not of one a source has read since, as another file.
_BOTH_AS_IMPORTED = (
    "(one.file_size, one.modified_time, other.file_size, other.modified_time) = "
    "(cache.file_size, cache.modified_time, same.file_size, same.modified_time)"
)
_ONE_FILE = (
    "same.fingerprint = cache.fingerprint AND same.file_size = cache.file_size AND NOT EXISTS ("
    "SELECT 1 FROM assets AS one JOIN assets AS other ON other.asset_id = same.raw_asset_id WHERE one.asset_id = cache.raw_asset_id "
    f"AND one.fingerprint NOT IN (cache.fingerprint, other.fingerprint) AND other.fingerprint != same.fingerprint AND {_BOTH_AS_IMPORTED})"
)


_CERTAIN = f"(one.fingerprint = other.fingerprint AND one.fingerprint != cache.fingerprint AND {_BOTH_AS_IMPORTED})"


def source_counts(connection: sqlite3.Connection, root: str, others: list[str]) -> dict[str, int]:
    """How many RAWs `root` holds, how many photos are linked to them, and
    `unlinks`, how many of those to a RAW that stops being matched from when
    `root` goes: one that none of the `others` holds as well, the file itself
    or a copy of it. One that was read on its own counts as a copy where both
    were read to the end: the others are looked at when `root` goes."""
    linked_from = (
        "SELECT COUNT(*) FROM image_lookup_registry AS registry "
        "JOIN raw_metadata_cache AS cache ON cache.raw_asset_id = registry.raw_asset_id "
        f"WHERE {_LINKED} AND "
    )
    inside, params = _within("cache.path", root)
    elsewhere, other_params = _within_any("cache.path", others)
    copies, copy_params = _within_any("files.path", others)
    same, same_params = _within_any("same.path", others)
    only = (
        f"{inside} AND NOT {elsewhere} AND NOT EXISTS "
        f"(SELECT 1 FROM asset_files AS files WHERE files.asset_id = cache.raw_asset_id AND {copies}) "
        "AND cache.raw_asset_id NOT IN (SELECT cache.raw_asset_id FROM raw_metadata_cache AS cache "
        "JOIN assets AS one ON one.asset_id = cache.raw_asset_id JOIN assets AS other ON other.fingerprint = one.fingerprint "
        "JOIN raw_metadata_cache AS same ON same.raw_asset_id = other.asset_id AND same.raw_asset_id != cache.raw_asset_id "
        f"WHERE {_CERTAIN} AND {same})"
    )
    only_params = [*params, *other_params, *copy_params, *same_params]
    return {
        "raws": int(connection.execute(f"SELECT COUNT(*) FROM raw_metadata_cache AS cache WHERE {inside}", params).fetchone()[0]),
        "photos": int(connection.execute(linked_from + inside, params).fetchone()[0]),
        "unlinks": int(connection.execute(linked_from + only, only_params).fetchone()[0]),
    }


def copies_in(connection: sqlite3.Connection, root: str, others: list[str]) -> list[tuple[str, str]]:
    """RAWs the catalog has under `root` alone, but knows files of in the
    `others` as well: the RAW's id and that file's path, for each."""
    inside, params = _within("cache.path", root)
    elsewhere, other_params = _within_any("cache.path", others)
    copies, copy_params = _within_any("files.path", others)
    return [(str(row[0]), str(row[1])) for row in connection.execute(
        "SELECT cache.raw_asset_id, files.path FROM raw_metadata_cache AS cache "
        "JOIN asset_files AS files ON files.asset_id = cache.raw_asset_id "
        f"WHERE {inside} AND NOT {elsewhere} AND {copies} ORDER BY files.path DESC",
        [*params, *other_params, *copy_params],
    )]


class Copy(NamedTuple):
    of_id: str
    of_path: str
    raw_id: str
    path: str
    certain: bool  # both read to the end


def photos_in(connection: sqlite3.Connection, root: str, others: list[str]) -> list[Copy]:
    """copies_in, for the copies that are photos of their own, or were read as
    another record than the photo `root` has. Of RAWs anything is matched to
    or may be, or that were ruled out. The certain ones first."""
    inside, params = _within("cache.path", root)
    elsewhere, other_params = _within_any("cache.path", others)
    same, same_params = _within_any("same.path", others)
    return [Copy(str(row[0]), str(row[1]), str(row[2]), str(row[3]), bool(row[4])) for row in connection.execute(
        "SELECT cache.raw_asset_id, cache.path, same.raw_asset_id, same.path, "
        f"(SELECT {_CERTAIN} FROM assets AS one, assets AS other "
        "WHERE one.asset_id = cache.raw_asset_id AND other.asset_id = same.raw_asset_id) AS certain "
        f"FROM raw_metadata_cache AS cache JOIN raw_metadata_cache AS same ON {_ONE_FILE} AND same.raw_asset_id != cache.raw_asset_id "
        f"WHERE {inside} AND NOT {elsewhere} AND {same} AND (cache.raw_asset_id IN (SELECT raw_asset_id FROM image_lookup_registry) "
        "OR cache.raw_asset_id IN (SELECT json_extract(entry.value, '$.raw_asset_id') FROM image_lookup_registry, "
        "json_each(CASE WHEN json_valid(candidate_json) THEN candidate_json ELSE '[]' END) AS entry WHERE entry.type = 'object') "
        "OR cache.raw_asset_id IN (SELECT parent_asset_id FROM asset_links WHERE relation_type = ?)) ORDER BY certain DESC, same.path",
        [*params, *other_params, *same_params, NOT_SOURCE_OF],
    )]


def files_ruled_out(connection: sqlite3.Connection, raw_ids: set[str] | frozenset[str]) -> list[sqlite3.Row]:
    """The id, the fingerprint and the size of each of these RAWs, which were
    ruled out for a photo. Of one whose source is gone, what that read
    (forget_unlinks_of_gone_raws): a copy of it is ruled out as well."""
    if not raw_ids:
        return []
    return connection.execute(
        "WITH ruled AS (SELECT value AS raw_asset_id FROM json_each(?)) "
        "SELECT raw_asset_id, fingerprint, file_size FROM raw_metadata_cache WHERE raw_asset_id IN ruled UNION ALL "
        "SELECT parent_asset_id, MAX(json_extract(recipe_json, '$.file[0]')), json_extract(recipe_json, '$.file[1]') FROM asset_links "
        "WHERE relation_type = ? AND parent_asset_id IN ruled AND parent_asset_id NOT IN (SELECT raw_asset_id FROM raw_metadata_cache) "
        "AND CASE WHEN json_valid(recipe_json) THEN json_extract(recipe_json, '$.file[0]') END IS NOT NULL GROUP BY parent_asset_id",
        (_ids(sorted(raw_ids)), NOT_SOURCE_OF),
    ).fetchall()


def one_file(connection: sqlite3.Connection, rows: list[sqlite3.Row]) -> dict[str, tuple[object, ...]]:
    """What tells each of these candidates from the others, the same for
    copies of one file (_ONE_FILE), by its id."""
    found: dict[str, tuple[object, ...]] = {str(row["raw_asset_id"]): (row["fingerprint"], row["file_size"]) for row in rows}
    times = Counter(found.values())
    several = [raw_id for raw_id, head in found.items() if times[head] > 1]
    whole = {
        str(row[0]): str(row[1]) for row in connection.execute(
            "SELECT asset_id, fingerprint FROM assets WHERE asset_id IN (SELECT value FROM json_each(?))", (_ids(several),),
        ) if row[1] != found[str(row[0])][0]
    } if several else {}
    of_head: dict[tuple[object, ...], set[str]] = {}
    for raw_id, fingerprint in whole.items():
        of_head.setdefault(found[raw_id], set()).add(fingerprint)
    return {
        raw_id: (*head, whole.get(raw_id, raw_id)) if len(of_head.get(head, ())) > 1 else head for raw_id, head in found.items()
    }


def pass_matches_on(connection: sqlite3.Connection, raw_id: str, same_id: str, path: str) -> None:
    """What is matched to this RAW is to another record of the same bytes, at
    `path`. Not that one itself. What it was ruled out for, so is the other:
    both can be read by a source again."""
    passed = {raw_id: (same_id, path)}
    for row in connection.execute(
        f"SELECT image_path, candidate_json FROM image_lookup_registry AS registry WHERE raw_asset_id = ? AND image_asset_id != ? AND {_LINKED}",
        (raw_id, same_id),
    ).fetchall():
        connection.execute(
            "UPDATE image_lookup_registry SET raw_asset_id = ?, candidate_json = ? WHERE image_path = ?",
            (same_id, _renamed_in(row["candidate_json"], passed), row["image_path"]),
        )
    for link in connection.execute(
        "SELECT link_id, child_asset_id FROM asset_links AS link WHERE parent_asset_id = ? AND relation_type = 'source_of' "
        "AND EXISTS (SELECT 1 FROM image_lookup_registry WHERE image_asset_id = link.child_asset_id AND raw_asset_id = ?)",
        (raw_id, same_id),
    ).fetchall():
        connection.execute(
            "UPDATE OR REPLACE asset_links SET link_id = ?, parent_asset_id = ? WHERE link_id = ?",
            (link_id(same_id, str(link["child_asset_id"]), "source_of"), same_id, link["link_id"]),
        )
    rule_out_too(connection, raw_id, same_id, path)


def rule_out_too(connection: sqlite3.Connection, raw_id: str, same_id: str, path: str) -> None:
    """What this RAW was ruled out for, so is another record of its bytes, at
    `path`."""
    for link in connection.execute(
        "SELECT child_asset_id, recipe_json, confidence, confirmed_by, confirmed_at FROM asset_links "
        "WHERE parent_asset_id = ? AND relation_type = ? AND child_asset_id != ?", (raw_id, NOT_SOURCE_OF, same_id),
    ).fetchall():
        child_id = str(link["child_asset_id"])
        connection.execute(
            "INSERT OR IGNORE INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json, confidence, confirmed_by, confirmed_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                link_id(same_id, child_id, NOT_SOURCE_OF), same_id, child_id, NOT_SOURCE_OF,
                _note_renamed(link["recipe_json"], {raw_id: (same_id, path)}), link["confidence"], link["confirmed_by"], link["confirmed_at"],
            ),
        )


def candidates_renamed(entries: list[Any], passed: dict[str, tuple[str, str]]) -> list[dict[str, Any]]:
    """A photo's candidates, with another record, and where that is, in the
    place of those `passed` on."""
    kept: dict[str, dict[str, Any]] = {}
    for entry in entries:
        if isinstance(entry, dict):
            raw_id = str(entry.get("raw_asset_id"))
            if raw_id in passed:
                raw_id, path = passed[raw_id]
                entry = {**entry, "raw_asset_id": raw_id, "path": path}
            kept.setdefault(raw_id, entry)
    return list(kept.values())


def _renamed_in(candidate_json: str, passed: dict[str, tuple[str, str]]) -> str:
    try:
        entries = json.loads(candidate_json)
    except ValueError:
        return candidate_json
    return json.dumps(candidates_renamed(entries, passed)) if isinstance(entries, list) else candidate_json


def _note_renamed(recipe_json: str, passed: dict[str, tuple[str, str]]) -> str:
    """What an unlink says the link was (unlink_raws), for its undo."""
    try:
        note = json.loads(recipe_json)
        was = note["was"]
        return json.dumps({**note, "was": {**was, "candidate_json": _renamed_in(was["candidate_json"], passed)}})
    except (ValueError, LookupError, TypeError):
        return recipe_json


_READ_OFF_THE_FILE = (
    "capture_time, camera_model, lens_model, width, height, aspect_ratio, file_size, fingerprint, metadata_level, fingerprint_level, enrichment_status"
)


def part_candidate(connection: sqlite3.Connection, raw_id: str, photo_id: str, path: str, *, same: bool) -> None:
    """A source read the file at `path` as a copy of the RAW `raw_id`; it is a
    photo of its own. Where it is the `same` file as then, both are matched
    from: where the source has the other from this file alone, what is matched
    goes along."""
    row = connection.execute("SELECT path FROM raw_metadata_cache WHERE raw_asset_id = ?", (raw_id,)).fetchone()
    if row is None:
        return
    if row[0] == path:
        if same:
            pass_matches_on(connection, raw_id, photo_id, path)
        else:
            connection.execute("DELETE FROM raw_metadata_cache WHERE path = ?", (path,))
    elif same:
        connection.execute(
            "INSERT OR IGNORE INTO raw_metadata_cache "
            f"(raw_asset_id, path, stem, normalized_stem, stem_key, modified_time, {_READ_OFF_THE_FILE}) "
            "SELECT photo.asset_id, ?, photo.stem, photo.normalized_stem, photo.stem_key, photo.modified_time, "
            f"{', '.join('cache.' + name.strip() for name in _READ_OFF_THE_FILE.split(','))} "
            "FROM raw_metadata_cache AS cache, assets AS photo WHERE cache.raw_asset_id = ? AND photo.asset_id = ?",
            (path, raw_id, photo_id),
        )


def move_raw(
    connection: sqlite3.Connection, raw_id: str, path: str, *, stem: str, normalized_stem: str, stem_key: str,
) -> None:
    """To a copy of it. The record of a photo of the library stays where that
    is, and so does one that was a photo: an import there finds it again."""
    from .maintenance import is_only_a_sources

    connection.execute("DELETE FROM raw_metadata_cache WHERE path = ? AND raw_asset_id != ?", (path, raw_id))
    tables = [("raw_metadata_cache", "path", "raw_asset_id = ?")]
    if is_only_a_sources(connection, raw_id):
        tables.append(("assets", "canonical_path", "asset_id = ?"))
    for table, column, which in tables:
        connection.execute(
            f"UPDATE {table} SET {column} = ?, stem = ?, normalized_stem = ?, stem_key = ? WHERE {which}",
            (path, stem, normalized_stem, stem_key, raw_id),
        )


def is_matched_at(connection: sqlite3.Connection, raw_id: str, path: str | None = None) -> bool:
    """Whether this RAW is matched from, at `path`."""
    return connection.execute(
        "SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ? AND path = COALESCE(?, path)", (raw_id, path),
    ).fetchone() is not None


def is_as_read(connection: sqlite3.Connection, raw_id: str, path: str) -> bool:
    """Whether the file at `path` is still what a source read as this RAW, as
    far as its size and its time say, or its head (two uncompressed RAWs can
    have one head and one size)."""
    from ..metadata import iso_mtime, quick_fingerprint

    row = connection.execute("SELECT fingerprint, file_size, modified_time FROM raw_metadata_cache WHERE raw_asset_id = ?", (raw_id,)).fetchone()
    if row is None:
        return False
    with suppress(OSError):
        file = Path(path)
        stat = file.stat()
        return stat.st_size == row["file_size"] and (
            iso_mtime(file, stat) == row["modified_time"] or quick_fingerprint(file, stat_result=stat, mode="head-only") == row["fingerprint"]
        )
    return False


def part_from_copies(connection: sqlite3.Connection, asset_id: str, path: str, fingerprint: str) -> None:
    """The file at `path`, this record's, is about to be read again. Written
    over since, it is no longer what sources have copies of: those go by a
    record of their own, and what is matched to one of them goes along. Each
    record is of one file's bytes, wherever they are."""
    copies = [str(row[0]) for row in connection.execute(
        "SELECT path FROM asset_files WHERE asset_id = ? AND path != ? AND path NOT IN (SELECT image_path FROM image_lookup_registry) ORDER BY path",
        (asset_id, path),
    )]
    if not copies:
        return
    read = connection.execute(
        "SELECT cache.path, cache.fingerprint, assets.fingerprint AS whole FROM raw_metadata_cache AS cache "
        "JOIN assets ON assets.asset_id = cache.raw_asset_id WHERE cache.raw_asset_id = ?", (asset_id,),
    ).fetchone()
    if read is None or fingerprint in (read["fingerprint"], read["whole"]):
        return
    # Read to the end both times, it is another file; else its head and its size tell.
    if read["whole"] == read["fingerprint"] and is_as_read(connection, asset_id, path):
        return
    states = probe_all(copies)
    left = [copy for copy in copies if states[copy][0] != "missing" and (states[copy][0] != "present" or is_as_read(connection, asset_id, copy))]
    if read["path"] != path and not left:
        return  # where it was last known to be
    for copy in set(copies) - set(left):  # another file by now: its source reads it again
        connection.execute("DELETE FROM asset_files WHERE path = ?", (copy,))
    if not left:
        return
    if read["path"] not in (path, *left):
        match_at(connection, asset_id, left[0])
        read = {**dict(read), "path": left[0]}
    at = read["path"] if read["path"] != path else left[0]
    of_its_own = part_copy(connection, asset_id, at)
    if read["path"] == path:
        rule_out_too(connection, asset_id, of_its_own, at)
    for copy in left:
        set_record_of(connection, copy, of_its_own)


def part_copy(connection: sqlite3.Connection, asset_id: str, path: str) -> str:
    """Give a source's copy of this record at `path` one of its own, with
    what is matched from there. Returns that."""
    of_its_own = _record_of_a_copy(connection, asset_id, path)
    part_candidate(connection, asset_id, of_its_own, path, same=True)
    set_record_of(connection, path, of_its_own)
    return of_its_own


def _record_of_a_copy(connection: sqlite3.Connection, asset_id: str, path: str) -> str:
    """A source's record of the file at `path`, as this RAW was read. The next
    scan reads the rest of it: the numbers the camera wrote are missing."""
    from ..metadata import normalize_stem, stable_asset_id, stem_key

    fingerprint = connection.execute("SELECT fingerprint FROM raw_metadata_cache WHERE raw_asset_id = ?", (asset_id,)).fetchone()[0]
    made, times = f"raw_{fingerprint[:24]}", 1
    while connection.execute("SELECT 1 FROM assets WHERE asset_id = ?", (made,)).fetchone() is not None:
        times += 1
        made = stable_asset_id("raw", fingerprint, f"{path}#{times}")
    file = PurePath(path)
    connection.execute(
        "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json) "
        "SELECT ?, 'raw', ?, ?, ?, ?, ?, fingerprint, file_size, modified_time, json_object('capture_time', capture_time, 'camera_model', camera_model, "
        "'lens_model', lens_model, 'width', width, 'height', height, 'file_size', file_size, 'modified_time', modified_time, "
        "'metadata_level', metadata_level, 'fingerprint_level', fingerprint_level, 'enrichment_status', enrichment_status) "
        "FROM raw_metadata_cache WHERE raw_asset_id = ?",
        (made, path, file.stem, normalize_stem(file.stem), stem_key(file.stem), file.suffix.lower(), asset_id),
    )
    return made


def part_from(connection: sqlite3.Connection, raw_id: str, photo_id: str, path: str) -> None:
    """The file at `path`, which a source read as a copy of this RAW, is a
    photo of its own. The RAW is matched from a third copy, where there is
    one: with the source of that alone left, or with this one written over, it
    still is."""
    same = is_as_read(connection, raw_id, path)
    if is_matched_at(connection, raw_id, path):
        match_from_another_copy(connection, raw_id, path)
    part_candidate(connection, raw_id, photo_id, path, same=same)


def match_from_another_copy(connection: sqlite3.Connection, raw_id: str, path: str) -> bool:
    """Have this RAW matched from a copy of the file at `path`, one that a
    source has and is still that: from where it is a photo itself, if it can
    be. Whether there is one."""
    copies = connection.execute(
        "SELECT path FROM asset_files WHERE asset_id = ? AND path != ? ORDER BY path NOT IN (SELECT image_path FROM image_lookup_registry), path",
        (raw_id, path),
    ).fetchall()
    copy = next((str(row[0]) for row in copies if is_as_read(connection, raw_id, str(row[0])) and is_a_sources_too(connection, raw_id, str(row[0]))), None)
    if copy is not None:
        match_at(connection, raw_id, copy)
    return copy is not None


def read_candidate_again(connection: sqlite3.Connection, asset_id: str, file: ImageCandidate | RawMetadata) -> None:
    """An import read this photo, which RAWs are matched from as well: where
    it was written over since its source was read, by what is in it now."""
    from ..metadata import quick_fingerprint

    if connection.execute(
        "SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ? AND path = ? AND (file_size != ? OR modified_time != ?)",
        (asset_id, str(file.path), file.file_size, file.modified_time),
    ).fetchone() is None:
        return
    with suppress(OSError):
        connection.execute(
            "UPDATE raw_metadata_cache SET capture_time = ?, camera_model = ?, lens_model = ?, width = ?, height = ?, aspect_ratio = ?, "
            "file_size = ?, modified_time = ?, fingerprint = ? WHERE raw_asset_id = ?",
            (
                file.capture_time, file.camera_model, file.lens_model, file.width, file.height, file.aspect_ratio,
                file.file_size, file.modified_time, quick_fingerprint(file.path, mode="head-only"), asset_id,
            ),
        )


def match_at(connection: sqlite3.Connection, raw_id: str, path: str) -> None:
    """Have this RAW matched from `path`, where a source read it, and not from
    a copy of it: the one there is a photo of the library now."""
    from ..metadata import normalize_stem, stem_key

    if connection.execute("SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ? AND path != ?", (raw_id, path)).fetchone() is not None:
        stem = PurePath(path).stem
        move_raw(connection, raw_id, path, stem=stem, normalized_stem=normalize_stem(stem), stem_key=stem_key(stem))


def match_from(connection: sqlite3.Connection, root: str) -> None:
    """Have the RAWs in `root` matched from there, also those that were read
    at a copy since. A source folder imported as photos is on the import's
    list as theirs: that it is a source too is known from these alone. Not
    those of another one that was: the import makes photos of their own of
    the copies here (part_candidate). Nor from where the file is gone, or
    another was written over it: read at its new place since."""
    inside, params = _within("files.path", root)
    there, there_params = _within("cache.path", root)
    rows = [(str(row[0]), str(row[1])) for row in connection.execute(
        "SELECT cache.raw_asset_id, files.path FROM raw_metadata_cache AS cache "
        f"JOIN asset_files AS files ON files.asset_id = cache.raw_asset_id WHERE {inside} AND NOT {there} "
        "AND cache.path NOT IN (SELECT image_path FROM image_lookup_registry) ORDER BY files.path DESC",
        [*params, *there_params],
    )]
    states = probe_all([path for _, path in rows])
    found = {raw_id: path for raw_id, path in rows if states[path][0] == "present" and is_as_read(connection, raw_id, path)}
    hold(connection)
    for raw_id, path in found.items():
        if asset_id_at(connection, path) == raw_id:
            match_at(connection, raw_id, path)


def import_is_running(connection: sqlite3.Connection) -> bool:
    """An import, or the reading of RAW metadata after one; paused counts."""
    return connection.execute(
        "SELECT 1 FROM jobs WHERE job_type IN ('import', 'enrichment') "
        "AND status IN ('queued', 'running', 'paused') LIMIT 1"
    ).fetchone() is not None


def holds_photos(connection: sqlite3.Connection, root: str) -> bool:
    inside, params = _within("assets.canonical_path", root)
    return connection.execute(
        f"SELECT 1 FROM assets JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id "
        f"WHERE {inside} LIMIT 1", params,
    ).fetchone() is not None


def make_image_root(connection: sqlite3.Connection, root: str) -> None:
    connection.execute(
        "UPDATE catalog_roots SET root_type = 'image', updated_at = CURRENT_TIMESTAMP WHERE path = ?", (root,),
    )


def forget_copies(connection: sqlite3.Connection, root: str, others: list[str]) -> None:
    """Files of `root` that were read as copies of a record that is elsewhere."""
    inside, params = _within("files.path", root)
    elsewhere, other_params = _within_any("files.path", others)
    connection.execute(
        "DELETE FROM asset_files WHERE path IN (SELECT files.path FROM asset_files AS files JOIN assets ON assets.asset_id = files.asset_id "
        f"WHERE {inside} AND NOT {elsewhere} AND assets.canonical_path != files.path "
        "AND files.path NOT IN (SELECT image_path FROM image_lookup_registry))", [*params, *other_params],
    )


def forget_removed_copies(connection: sqlite3.Connection, raw_id: str, path: str) -> None:
    """A source has the file at `path` of a RAW that none had any more, and
    whose record stayed (it was ruled out for a photo): where that was before
    is in no source."""
    if not is_matched_at(connection, raw_id):
        connection.execute(
            "DELETE FROM asset_files WHERE asset_id = ? AND path != ? AND path NOT IN (SELECT image_path FROM image_lookup_registry)", (raw_id, path),
        )


def drop_root(connection: sqlite3.Connection, root: str) -> None:
    connection.execute("DELETE FROM catalog_roots WHERE path = ?", (root,))


# ── the RAWs that go with a source ──────────────────────────────────────────
# Listed once in gone_raws, a table of this connection only: everything below
# reads it, in the transaction that removes the source and after it.

def list_gone_raws(connection: sqlite3.Connection, root: str, others: list[str]) -> int:
    """List the RAWs only `root` holds, and say how many."""
    inside, params = _within("cache.path", root)
    elsewhere, other_params = _within_any("cache.path", others)
    connection.execute("CREATE TEMP TABLE IF NOT EXISTS gone_raws (asset_id TEXT PRIMARY KEY)")
    connection.execute("DELETE FROM gone_raws")
    return connection.execute(
        f"INSERT INTO gone_raws SELECT cache.raw_asset_id FROM raw_metadata_cache AS cache WHERE {inside} AND NOT {elsewhere}",
        [*params, *other_params],
    ).rowcount


def gone_raw_ids(connection: sqlite3.Connection) -> set[str]:
    return {str(row[0]) for row in connection.execute("SELECT asset_id FROM gone_raws")}


def photos_of_gone_raws(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    """The photos linked to them: asset id, path."""
    return [(str(row[0]), str(row[1])) for row in connection.execute(
        f"SELECT registry.image_asset_id, registry.image_path FROM image_lookup_registry AS registry "
        f"WHERE {_LINKED} AND registry.raw_asset_id IN (SELECT asset_id FROM gone_raws)"
    )]


def unlink_gone_raws(connection: sqlite3.Connection) -> None:
    # In one statement: the caller holds the catalog's write lock.
    connection.execute(
        f"UPDATE image_lookup_registry AS registry SET {UNLINKED}, candidate_json = '[]' "
        f"WHERE {_LINKED} AND registry.raw_asset_id IN (SELECT asset_id FROM gone_raws)"
    )
    # Every link to them but a made-from one, which the registry still has.
    connection.execute(
        "DELETE FROM asset_links WHERE relation_type = 'source_of' "
        "AND parent_asset_id IN (SELECT asset_id FROM gone_raws) AND NOT EXISTS ("
        "SELECT 1 FROM image_lookup_registry AS r "
        "WHERE r.image_asset_id = asset_links.child_asset_id AND r.raw_asset_id = asset_links.parent_asset_id)"
    )


def forget_unlinks_of_gone_raws(connection: sqlite3.Connection) -> None:
    """An unlink of one of them can't be undone any more, where no other
    record of that RAW is matched from (pass_matches_on). That the user ruled
    it out for a photo stands, should the folder come back, or a copy of it
    be read elsewhere: which file it was is noted."""
    ruled: dict[tuple[str, str], list[sqlite3.Row]] = {}
    for link in connection.execute(
        "SELECT link_id, child_asset_id, recipe_json, parent_asset_id IN (SELECT asset_id FROM gone_raws) AS gone, "
        "parent_asset_id IN (SELECT raw_asset_id FROM raw_metadata_cache) AS matched FROM asset_links WHERE relation_type = ? "
        "AND CASE WHEN json_valid(recipe_json) THEN json_extract(recipe_json, '$.unlinked') END IS NOT NULL "
        "AND child_asset_id IN (SELECT child_asset_id FROM asset_links WHERE parent_asset_id IN (SELECT asset_id FROM gone_raws) AND relation_type = ?)",
        (NOT_SOURCE_OF, NOT_SOURCE_OF),
    ).fetchall():
        ruled.setdefault((str(link["child_asset_id"]), str(json.loads(link["recipe_json"])["unlinked"])), []).append(link)
    connection.executemany("UPDATE asset_links SET recipe_json = json_remove(recipe_json, '$.unlinked', '$.at', '$.was') WHERE link_id = ?", [
        (link["link_id"],) for links in ruled.values()
        if any(link["gone"] for link in links) and not any(link["matched"] and not link["gone"] for link in links) for link in links
    ])
    connection.execute(
        "UPDATE asset_links SET recipe_json = json_set(CASE WHEN json_valid(recipe_json) THEN recipe_json ELSE '{}' END, '$.file', json(("
        "SELECT json_array(cache.fingerprint, cache.file_size) FROM raw_metadata_cache AS cache WHERE cache.raw_asset_id = parent_asset_id))) "
        "WHERE relation_type = ? AND parent_asset_id IN (SELECT asset_id FROM gone_raws)", (NOT_SOURCE_OF,),
    )


def stop_matching_gone_raws(connection: sqlite3.Connection) -> None:
    connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id IN (SELECT asset_id FROM gone_raws)")


def unused_gone_raws(connection: sqlite3.Connection, raw_ids: list[str]) -> list[str]:
    """Those of them nothing names any more: not a photo of the library, nor
    the RAW, the original or a version of one, in no folder and no set, and
    not read by a source again since."""
    return [str(row[0]) for row in connection.execute(
        """
        SELECT asset_id FROM gone_raws WHERE asset_id IN (SELECT value FROM json_each(?))
            AND NOT EXISTS (SELECT 1 FROM raw_metadata_cache AS m WHERE m.raw_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM image_lookup_registry AS r WHERE r.image_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM image_lookup_registry AS r WHERE r.raw_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM asset_links AS l WHERE l.parent_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM asset_links AS l WHERE l.child_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM raw_pairs AS p WHERE p.raw_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM collection_items AS c WHERE c.asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.parent_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_sets AS s WHERE s.primary_asset_id = gone_raws.asset_id)
            AND NOT EXISTS (SELECT 1 FROM resource_sets AS s WHERE s.raw_asset_id = gone_raws.asset_id)
        """, (_ids(raw_ids),),
    )]


def delete_raw_records(connection: sqlite3.Connection, raw_ids: list[str]) -> list[str]:
    """Delete all the catalog holds about these, at most 500 at a time, and
    say which preview files were theirs."""
    marks = ",".join("?" for _ in raw_ids)
    previews = [str(row[0]) for row in connection.execute(
        f"SELECT relative_path FROM preview_entries WHERE asset_id IN ({marks}) AND relative_path != ''", raw_ids,
    )]
    connection.execute(f"DELETE FROM preview_entries WHERE asset_id IN ({marks})", raw_ids)
    connection.execute(f"DELETE FROM asset_files WHERE asset_id IN ({marks})", raw_ids)
    # The cascade would clear asset_locations but not the R*Tree's rows.
    connection.execute(
        "DELETE FROM asset_location_rtree WHERE location_id IN "
        f"(SELECT location_id FROM asset_locations WHERE asset_id IN ({marks}))", raw_ids,
    )
    connection.execute(f"DELETE FROM asset_locations WHERE asset_id IN ({marks})", raw_ids)
    connection.execute(f"DELETE FROM assets WHERE asset_id IN ({marks})", raw_ids)
    return previews


# ── a photo's candidates ────────────────────────────────────────────────────

def candidates_of(connection: sqlite3.Connection, photo_id: str, candidate_json: str | None) -> list[dict[str, Any]]:
    """The RAWs a photo may come from, as they were scored. One that turned
    out to be a photo of the library since, found again under its new name
    (maintenance.claim_moved_original), goes by that photo's id: what is
    matched from there now."""
    try:
        entries = json.loads(candidate_json or "[]")
    except ValueError:
        return []
    found = []
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            continue
        raw_id = str(entry.get("raw_asset_id"))
        if connection.execute("SELECT 1 FROM assets WHERE asset_id = ?", (raw_id,)).fetchone() is None:
            there = connection.execute("SELECT raw_asset_id FROM raw_metadata_cache WHERE path = ?", (str(entry.get("path")),)).fetchone()
            raw_id = photo_id if there is None else str(there[0])
        if raw_id != photo_id:  # not itself
            found.append({**entry, "raw_asset_id": raw_id})
    return found


def rows_with_candidates(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        "SELECT image_path, image_asset_id, candidate_json FROM image_lookup_registry WHERE candidate_json != '[]'"
    ).fetchall()


def set_candidates(connection: sqlite3.Connection, image_path: str, candidate_json: str) -> None:
    connection.execute(
        "UPDATE image_lookup_registry SET candidate_json = ? WHERE image_path = ?", (candidate_json, image_path),
    )


# ── one photo, several, or a collection ─────────────────────────────────────

def is_smart_collection(connection: sqlite3.Connection, collection_id: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM collections WHERE collection_id = ? AND kind = 'smart'", (collection_id,)
    ).fetchone() is not None


def _ids(asset_ids: list[str]) -> str:
    return json.dumps([str(asset_id) for asset_id in asset_ids])


def _chosen(asset_ids: list[str], folder_ids: list[str] | None) -> tuple[str, list[object]]:
    """The photos in these folders, when there are any given, else these."""
    if folder_ids is not None:
        return f"SELECT asset_id FROM collection_items WHERE collection_id IN ({','.join('?' for _ in folder_ids)})", [*folder_ids]
    return "SELECT value FROM json_each(?)", [_ids(asset_ids)]


def count_links(connection: sqlite3.Connection, asset_ids: list[str], folder_ids: list[str] | None) -> tuple[int, int]:
    """Of the chosen photos: how many are linked to a RAW, and how many
    without one had one ruled out."""
    chosen, params = _chosen(asset_ids, folder_ids)
    linked, ruled_out = connection.execute(
        f"SELECT COALESCE(SUM({_LINKED}), 0), COALESCE(SUM(registry.raw_asset_id IS NULL AND EXISTS ("
        "SELECT 1 FROM asset_links AS l WHERE l.child_asset_id = registry.image_asset_id AND l.relation_type = ?)), 0) "
        f"FROM image_lookup_registry AS registry WHERE registry.image_asset_id IN ({chosen})",
        [NOT_SOURCE_OF, *params],
    ).fetchone()
    return int(linked), int(ruled_out)


def linked_photos(connection: sqlite3.Connection, asset_ids: list[str], folder_ids: list[str] | None) -> list[sqlite3.Row]:
    """The registry's rows of the chosen photos that are linked to a RAW."""
    chosen, params = _chosen(asset_ids, folder_ids)
    return connection.execute(
        f"SELECT registry.* FROM image_lookup_registry AS registry WHERE {_LINKED} AND registry.image_asset_id IN ({chosen})",
        params,
    ).fetchall()


def unlink_photo(connection: sqlite3.Connection, asset_id: str, candidate_json: str) -> None:
    connection.execute(
        f"UPDATE image_lookup_registry SET {UNLINKED}, candidate_json = ? WHERE image_asset_id = ?",
        (candidate_json, asset_id),
    )


def link_photo(connection: sqlite3.Connection, asset_id: str, raw_id: str, was: dict[str, Any], *, over: bool) -> bool:
    """Link the photo to this RAW as it `was`; one that has a RAW now is left
    as it is, unless `over`. Whether it was linked."""
    return connection.execute(
        f"""
        UPDATE image_lookup_registry
        SET raw_asset_id = ?, match_status = ?, score = ?, feature_vector_json = ?, candidate_json = ?,
            confirmed_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE image_asset_id = ? {'' if over else 'AND raw_asset_id IS NULL'}
        """,
        (raw_id, was["match_status"], was["score"], was["feature_vector_json"], was["candidate_json"],
         was["confirmed_at"], asset_id),
    ).rowcount != 0


def drop_link(connection: sqlite3.Connection, raw_id: str, asset_id: str, relation_type: str) -> None:
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = ?",
        (raw_id, asset_id, relation_type),
    )


def ruled_out_in(connection: sqlite3.Connection, batch: str) -> list[sqlite3.Row]:
    """What one unlink ruled out: the links it left, with its note in recipe_json."""
    return connection.execute(
        "SELECT parent_asset_id, child_asset_id, recipe_json FROM asset_links "
        "WHERE relation_type = ? AND json_valid(recipe_json) AND json_extract(recipe_json, '$.unlinked') = ?",
        (NOT_SOURCE_OF, batch),
    ).fetchall()


def ruled_out_for(connection: sqlite3.Connection, asset_id: str) -> list[sqlite3.Row]:
    return connection.execute(
        "SELECT parent_asset_id, recipe_json FROM asset_links WHERE child_asset_id = ? AND relation_type = ?",
        (asset_id, NOT_SOURCE_OF),
    ).fetchall()


def forget_ruled_out(connection: sqlite3.Connection, asset_id: str) -> None:
    connection.execute(
        "DELETE FROM asset_links WHERE child_asset_id = ? AND relation_type = ?", (asset_id, NOT_SOURCE_OF),
    )


def photos_without_raw(connection: sqlite3.Connection, asset_ids: list[str]) -> list[tuple[str, str]]:
    """Which of these are photos (no RAW, no clip) without a RAW: asset id, path."""
    rows = connection.execute(
        "SELECT registry.image_asset_id, registry.image_path FROM image_lookup_registry AS registry "
        "JOIN assets ON assets.asset_id = registry.image_asset_id "
        "WHERE registry.raw_asset_id IS NULL AND assets.asset_type = 'image' "
        "AND registry.image_asset_id IN (SELECT value FROM json_each(?))",
        (_ids(asset_ids),),
    ).fetchall()
    return [(str(row[0]), str(row[1])) for row in rows]


def is_auto_bound(connection: sqlite3.Connection, asset_id: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM image_lookup_registry WHERE image_asset_id = ? AND match_status = 'auto_bound'", (asset_id,),
    ).fetchone() is not None


def count_pending(connection: sqlite3.Connection, asset_ids: list[str]) -> int:
    return int(connection.execute(
        "SELECT COUNT(*) FROM image_lookup_registry WHERE match_status = 'pending_confirmation' "
        "AND image_asset_id IN (SELECT value FROM json_each(?))",
        (_ids(asset_ids),),
    ).fetchone()[0])
