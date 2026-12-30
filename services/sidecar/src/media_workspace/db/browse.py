"""The read side: gallery/collection browse, facets, asset detail.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import unicodedata
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass

# The facet filters (what the filter bar sends) live in facets.py: one registry
# that the WHERE builder, the rules validation and the option counts all read.
from .. import formats
from . import search_index
from .collection_scope import members_join, members_subquery, scope_collection_ids
from .facets import (
    _LOCATION_OWNER,
    ANNOTATION_SQL,
    LOCAL_TEXT_SQL,
    LOCATION_SOURCES,
    PERSON_FACES_SQL,
    _facet_clauses,
    _values,
    color_share_column,
    pet_sql,
)
from .facets import FACET_OWN_KEYS as _FACET_OWN_KEYS
from .raw_links import RAW_LINK_COLUMNS
from .raw_pairs import HIDDEN_RAW_CLAUSE, MERGED_RAW_ID_SQL
from .tags import list_tag_groups, literal_like

# How many of a group's tags the filter bar lists before "N more" (the rest
# through search_facet_values with group=).
TAGS_PER_GROUP = 12

# All positions, including ones outside the loaded page. File operations
# need paths, layout needs dimensions. Defer EXIF, tags and version joins
# until the card is on screen. Only the collection query has a ci join.
_INDEX_COLUMNS = f"""
                assets.asset_id, assets.asset_type, assets.stem, registry.image_path,
                assets.app_rating, assets.app_flag, assets.exists_on_disk, assets.display_shape,
                assets.meta_capture_time, assets.created_at AS imported_at, assets.modified_time,
                json_extract(assets.metadata_json, '$.width') AS width,
                json_extract(assets.metadata_json, '$.height') AS height,
                (SELECT pair.canonical_path FROM assets AS pair WHERE pair.asset_id = {MERGED_RAW_ID_SQL}) AS pair_raw_path,
                (SELECT p.relative_path FROM preview_entries p WHERE p.asset_id = assets.asset_id
                   AND p.kind = 'preview' AND p.status = 'ready') AS preview_relative_path,
                (SELECT p.updated_at FROM preview_entries p WHERE p.asset_id = assets.asset_id
                   AND p.kind = 'preview' AND p.status = 'ready') AS preview_updated_at"""


# What a row says about the photo itself — EXIF, rating, flag, shape, tags,
# descriptions. The browse rows and the detail rows read it the same way.
_ASSET_COLUMNS = """\
            assets.metadata_json AS image_metadata_json,
            assets.app_rating,
            assets.app_flag,
            assets.display_shape,
            (SELECT json_group_array(tags_all.tag) FROM (
                SELECT tag FROM asset_tags WHERE asset_tags.asset_id = assets.asset_id ORDER BY created_at, rowid
              ) AS tags_all) AS asset_tags_json,
            assets.user_description,
            (SELECT ai.caption FROM asset_ai_annotations AS ai WHERE ai.asset_id = assets.asset_id) AS ai_caption,
            assets.exists_on_disk,
            assets.created_at AS imported_at"""

# The resource set a photo belongs to (needs `_RESOURCE_SET_JOINS`).
_RESOURCE_SET_COLUMNS = """\
            rsi.set_id AS resource_set_id,
            rsi.role AS resource_role,
            rsi.version_kind AS version_kind,
            rsi.sort_order AS resource_sort_order,
            rs.primary_asset_id AS set_primary_asset_id,
            rs.raw_asset_id AS set_raw_asset_id,
            primary_assets.stem AS primary_stem,
            CASE WHEN rs.set_id IS NOT NULL THEN (
                SELECT COUNT(*) FROM resource_set_items AS rsi_c WHERE rsi_c.set_id = rs.set_id
            ) END AS set_item_count"""

# Shared between list_image_assets and browse_collection — the two SELECTs
# went out of sync by hand twice before (annotation columns). Single source.
_BROWSE_SELECT_COLUMNS = f"""\
            assets.asset_id,
            assets.asset_type,
            assets.stem,
            registry.image_path AS image_path,
{_ASSET_COLUMNS},
            assets.file_size AS catalog_file_size,
            assets.modified_time,
            registry.match_status,
            registry.score,
            registry.raw_asset_id,
{RAW_LINK_COLUMNS},
            raw_assets.canonical_path AS raw_path,
            raw_assets.metadata_json AS raw_metadata_json,
            pair_raw.asset_id AS pair_raw_asset_id,
            pair_raw.canonical_path AS pair_raw_path,
            preview_entries.relative_path AS preview_relative_path,
            preview_entries.updated_at AS preview_updated_at,
            preview_hd_entries.relative_path AS preview_hd_relative_path,
{_RESOURCE_SET_COLUMNS},
            anno.provider AS anno_provider,
            anno.model AS anno_model,
            anno.schema_version AS anno_schema_version,
            anno.caption AS anno_caption,
            anno.tags_json AS anno_tags_json,
            anno.location_json AS anno_location_json,
            anno.detected_text AS anno_detected_text,
            {LOCAL_TEXT_SQL} AS local_text,
            anno.created_at AS anno_created_at,
            anno.updated_at AS anno_updated_at,
            EXISTS (SELECT 1 FROM asset_faces AS face WHERE face.asset_id = assets.asset_id AND face.subject = 'person') AS has_face"""

_RESOURCE_SET_JOINS = f"""\
        LEFT JOIN assets AS raw_assets
            ON raw_assets.asset_id = registry.raw_asset_id
        LEFT JOIN assets AS pair_raw
            ON pair_raw.asset_id = {MERGED_RAW_ID_SQL}
        LEFT JOIN resource_set_items AS rsi
            ON rsi.asset_id = assets.asset_id
        LEFT JOIN resource_sets AS rs
            ON rs.set_id = rsi.set_id
        LEFT JOIN assets AS primary_assets
            ON primary_assets.asset_id = rs.primary_asset_id"""

_BROWSE_SHARED_JOINS = f"""\
{_RESOURCE_SET_JOINS}
        LEFT JOIN preview_entries
            ON preview_entries.asset_id = assets.asset_id
           AND preview_entries.kind = 'preview'
           AND preview_entries.status = 'ready'
        LEFT JOIN preview_entries AS preview_hd_entries
            ON preview_hd_entries.asset_id = assets.asset_id
           AND preview_hd_entries.kind = 'preview-hd'
           AND preview_hd_entries.status = 'ready'
        LEFT JOIN asset_ai_annotations AS anno
            ON anno.asset_id = assets.asset_id"""


def _sqlite_sort_key(value: object) -> tuple[int, float | str | bytes]:
    """Mirror SQLite's storage-class order (numeric < text < blob) so Python
    min/max matches SQLite even if metadata_json holds mixed types."""
    if isinstance(value, (int, float)):
        return (0, float(value))
    if isinstance(value, str):
        return (1, value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return (2, bytes(value))
    return (3, str(value))


def _sqlite_cmp_lt(a: tuple[int, float | str | bytes], b: tuple[int, float | str | bytes]) -> bool:
    if a[0] != b[0]:
        return a[0] < b[0]
    return a[1] < b[1]  # type: ignore[operator]


def _only_ids_clause(asset_ids: list[str] | None) -> tuple[str, list[object]]:
    """"AND …" fragment narrowing a browse to these photos (None: no narrowing).
    The view's own conditions still apply, so a photo that has left the view
    since is not answered."""
    if asset_ids is None:
        return "", []
    ids: list[object] = [str(asset_id) for asset_id in asset_ids]
    if not ids:
        return "AND 0", []
    return f"AND assets.asset_id IN ({','.join('?' * len(ids))})", ids


def _browse_order_clause(sort: str | None) -> str:
    # Stable ties matter when locating a version and then fetching its page.
    return _browse_sort_clause(sort) + ", assets.asset_id"


# Inside a folder the toolbar's sort applies like anywhere else, plus one order
# only a folder has: when each photo was added to it (requires the `ci` join).
def _collection_order_clause(sort: str | None) -> str:
    if sort == "added-asc":
        return "ci.added_at ASC, assets.stem, assets.asset_id"
    if sort is None or sort == "added-desc":
        return "ci.added_at DESC, assets.stem, assets.asset_id"
    return _browse_order_clause(sort)


def _browse_sort_clause(sort: str | None) -> str:
    if sort == "name-desc":
        return "assets.stem DESC, registry.image_path"
    if sort == "imported-desc":
        return "assets.created_at DESC, assets.stem"
    if sort == "imported-asc":
        return "assets.created_at ASC, assets.stem"
    if sort in ("captured-desc", "captured-asc"):
        # Camera EXIF is wall time, but video timestamps ending in Z are UTC.
        # Order both in the clock used for the gallery's day/month headings.
        direction = "DESC" if sort == "captured-desc" else "ASC"
        # '+0 days' normalises e.g. Feb 29 in a non-leap year even on
        # older SQLite. Sort impossible dates with the other undated rows.
        # Convert only whole seconds to avoid rounding subsecond values up.
        stamp = "assets.meta_capture_time"
        day = f"substr({stamp}, 1, 10)"
        return f"""CASE WHEN date({day}, '+0 days') = {day} THEN
                       CASE WHEN substr({stamp}, -1) = 'Z'
                            THEN strftime('%Y-%m-%dT%H:%M:%S', substr({stamp}, 1, 19), 'localtime')
                                 || rtrim(substr({stamp}, 20), 'Z')
                            ELSE {stamp} END
                   END {direction}, assets.stem"""
    if sort == "rating-desc":
        return "CASE WHEN assets.app_rating IS NULL OR assets.app_rating = 0 THEN 1 ELSE 0 END, assets.app_rating DESC, assets.stem"
    # default: name-asc
    return "assets.stem, registry.image_path"


# ── two layers ──────────────────────────────────────────────────────────────
# WHERE the user is (a status view, a folder, a smart collection) defines the
# base set; the filter bar and the search box only ever REFINE inside it. A
# smart collection's rules are its base: {status, search, filters, base?}.
# `base` nests — "inside collection X, refined by Y", saved as a new
# collection, keeps X's rules intact instead of merging keys that may collide
# (X wants tag=urban, Y wants tag=night: both must hold).
_MAX_BASE_DEPTH = 4


def _base_clause(base: dict | None, depth: int = 0) -> tuple[str, list[object]]:
    """"AND …" fragment + params for a smart collection's rules. Requires the
    `registry` and `assets` aliases."""
    if not base:
        return "", []
    if "visual_ids" in base:
        # Snapshot of an external-image search, shared by gallery, map and
        # facet counts. Empty matches must never broaden to All Assets.
        return "AND assets.asset_id IN (SELECT value FROM json_each(?))", [json.dumps(base["visual_ids"])]
    if depth >= _MAX_BASE_DEPTH:
        raise ValueError("Smart collection rules are nested too deeply")
    search_clause, params = _search_clause(base.get("search") or None)
    facet_clause, facet_params = _facet_clauses(base.get("filters"))
    nested_clause, nested_params = _base_clause(base.get("base"), depth + 1)
    clause = f"AND ({_status_clause(base.get('status') or 'all')}) {search_clause} {facet_clause} {nested_clause}"
    return clause, [*params, *facet_params, *nested_params]


def _status_clause(status: str) -> str:
    """Status → WHERE clause on registry/assets. Shared between the gallery
    browse and the map-points query so the two scopes can never drift. The
    RAW of a merged RAW+JPG pair is in none of them (db/raw_pairs.py); a
    folder needs no such clause, as that RAW is in no folder."""
    return f"({_status_only_clause(status)}) AND {HIDDEN_RAW_CLAUSE}"


def _status_only_clause(status: str) -> str:
    if status == "matched":
        return "registry.match_status IN ('auto_bound', 'manual_confirmed')"
    if status == "unmatched":
        return "registry.match_status IN ('unmatched', 'pending_confirmation')"
    if status == "rated":
        return "registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation') AND assets.app_rating > 0"
    if status == "recent":
        return "registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation') AND assets.created_at >= datetime('now', '-7 days')"
    if status == "all":
        return "registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation')"
    if status == "missing":
        return "registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation') AND assets.exists_on_disk = 0"
    if status == "lookalikes":
        from .visual import LOOKALIKES_CLAUSE

        return f"registry.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation') AND {LOOKALIKES_CLAUSE}"
    raise ValueError(f"unsupported status: {status}")


# Keep in step with shared/searchTerms.mjs. Quotation marks at the start of
# a word group a phrase. A lone quote (also a valid filename character) stays
# literal. Split before building SQL so a term can match any one of the fields.
# Use Unicode White_Space plus the BOM. Python alone also treats the
# four ASCII separators U+001C..U+001F as whitespace.
_SEARCH_TERM = re.compile(r'"([^"]+)"|“([^”]+)”|(?:[^\s\ufeff]|[\x1c-\x1f])+')
# That many words go into one expression: what FTS5's parser can take.
_WORDS_AT_ONCE = 32


@dataclass(frozen=True)
class Found:
    """What a search came to (find.py): the words still to be looked up, the
    photos to put first, in that order, the conditions it read out of the
    text, and the photos that are found for what they show, whatever words
    they have. Takes the place of a search's text wherever a view is
    narrowed."""

    words: str = ""
    ids: tuple[str, ...] = ()
    filters: tuple[dict, ...] = ()
    alike: tuple[str, ...] = ()

    @classmethod
    def read(cls, text: str) -> Found:
        given = json.loads(text)
        return cls(str(given.get("words") or ""), tuple(map(str, given.get("ids") or ())), tuple(given.get("filters") or ()),
                   tuple(map(str, given.get("alike") or ())))


def _search_clause(search: str | Found | None) -> tuple[str, list[object]]:
    """"AND …" fragment + params for what a view is narrowed by."""
    if not isinstance(search, Found):
        search = Found(search or "")
    has_words, params = words_condition(search.words)
    ways = [has_words] if has_words else []
    if search.alike:
        ways.append("assets.asset_id IN (SELECT value FROM json_each(?))")
        params = [*params, json.dumps(search.alike)]
    clause = f"AND ({' OR '.join(ways)})" if ways else ""
    for filters in search.filters:
        facet_clause, facet_params = _facet_clauses(filters)
        clause += f" {facet_clause}"
        params = [*params, *facet_params]
    return clause, params


def _found_order(connection: sqlite3.Connection, search: str | Found | None, sort: str | None) -> tuple[str | None, str]:
    """(the sort, what comes before it): "relevance" is the search's own order,
    with the newest first after it. Any other sort is as it is."""
    if sort != "relevance":
        return sort, ""
    if not isinstance(search, Found) or not search.ids:
        return "captured-desc", ""
    connection.create_function("found_rank", 1, {asset_id: rank for rank, asset_id in enumerate(search.ids)}.get)
    return "captured-desc", f"COALESCE(found_rank(assets.asset_id), {len(search.ids)}), "


def search_terms(search: str) -> list[str]:
    """What there is to look up. Punctuation between words says nothing, as in
    cats & dogs, unless it is quoted or all there is."""
    found = [(match[1] or match[2], match[0]) for match in _SEARCH_TERM.finditer(search)]
    terms = [quoted or term for quoted, term in found if quoted or search_index.ON_DISK.match(term) or not _is_punctuation(term)]
    return terms or [term for _, term in found]


def _is_punctuation(term: str) -> bool:
    return all(kind[0] == "P" or kind == "Sm" for kind in map(unicodedata.category, term))


def words_condition(search: str) -> tuple[str, list[object]]:
    """The photos the search box finds: every term is a word (or the start of
    one, for the last) in the text index, in any of its columns. A number is
    also found inside a file name, and what is no word, 🌙 or "&", only there.
    What is written with a slash is also a part of the file's path; a place on
    disk is nothing else. A whole file's name is that file's, and only if there
    is none anything's that has its letters. "" where there is nothing to look
    up."""
    terms = search_terms(search)
    if not terms:
        return "", []
    last = terms[-1] if search.endswith(terms[-1]) else ""  # it may not be typed to its end
    plain: list[str] = []  # words of the index and nothing else, looked up together
    clauses: list[str] = []
    params: list[object] = []
    for term in dict.fromkeys(terms):
        query = search_index.term_query(term)
        # A number, a path and a file's name are looked for in the files' names too.
        if query and term != last and not any(char.isdigit() or char in "/\\." for char in term):
            plain.append(query)
            continue
        clause, given = _term_clause(term, query, typing=term == last)
        clauses.append(clause)
        params += given
    for start in range(0, len(plain), _WORDS_AT_ONCE):
        clauses.append(_IN_INDEX)
        params.append(" AND ".join(plain[start:start + _WORDS_AT_ONCE]))
    # In pieces: SQLite takes no more than a thousand conditions one after another.
    parts = [f"({' AND '.join(clauses[start:start + _WORDS_AT_ONCE])})" for start in range(0, len(clauses), _WORDS_AT_ONCE)]
    return f"assets.asset_id IN (SELECT docs.asset_id FROM search_docs AS docs WHERE {' AND '.join(parts)})", params


_IN_INDEX = "docs.doc_id IN (SELECT rowid FROM search_index WHERE search_index MATCH ?)"
_IN_STEM = "docs.asset_id IN (SELECT asset_id FROM assets WHERE stem LIKE ? ESCAPE '!')"


def _term_clause(term: str, query: str | None, *, typing: bool) -> tuple[str, list[object]]:
    if search_index.ON_DISK.match(term):
        on_disk = search_index.on_disk
        ways = [on_disk(term, starts=True)]
        if search_index.FILE_NAME.fullmatch(re.split(r"[\\/]", term)[-1]):  # a.jpg, and no a.jpg.bak.jpg next to it
            ways = [on_disk(term, starts=True, ends=True), on_disk(term, ends=True), *ways]
        anywhere, given = on_disk(term)
        return _or_else(ways, f"docs.asset_id IN ({anywhere})", given)
    if query is None:
        return _IN_STEM, [literal_like(term)]
    clause = _IN_INDEX
    params: list[object] = [query]
    if typing:
        # The start of a word only if it is none, or "cat" would be Cathedral.
        unknown = "NOT EXISTS (SELECT 1 FROM search_index WHERE search_index MATCH ?)"
        if starts := search_index.starts_query(term):
            clause += f" OR ({unknown} AND {_IN_INDEX})"
            params += [query, starts]
        if stem_starts := search_index.stem_starts_query(term):
            text = " || ' ' || ".join(search_index.COLUMNS)
            clause += f" OR ({unknown} AND {_IN_INDEX[:-1]} AND {text} LIKE ?))"
            params += [query, stem_starts, f"%{term}%"]
    if any(char.isdigit() for char in term):
        clause, params = f"{clause} OR {_IN_STEM}", [*params, literal_like(term)]
    if "/" in term or "\\" in term:
        photos, given = search_index.on_disk(term)
        clause, params = f"{clause} OR docs.asset_id IN ({photos})", [*params, *given]
    if stem := search_index.stem_of(term):  # that file, or the RAW of the JPEG someone was sent
        named = "SELECT asset_id FROM assets WHERE stem LIKE ? ESCAPE '!'"
        same = f"{named} UNION SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id IN ({named})"
        return _or_else([search_index.on_disk(f"/{term}", ends=True), (same, [literal_like(stem)[1:-1]] * 2)], f"({clause})", params)
    return f"({clause})", params


def _or_else(ways: list[tuple[str, list[object]]], clause: str, params: list[object]) -> tuple[str, list[object]]:
    """The photos of the first of these SELECTs that has any. Where none has,
    the ones that meet the condition."""
    for photos, given in reversed(ways):
        clause = f"(docs.asset_id IN ({photos}) OR (NOT EXISTS ({photos}) AND {clause}))"
        params = [*given, *given, *params]
    return clause, params


def _view_where(
    status: str, search: str | Found | None, filters: dict | None, base: dict | None,
) -> tuple[str, list[object]]:
    """WHERE (without the keyword) + params for a non-folder view: the base
    set — a status, or a smart collection's rules, which carry their own
    status — refined by the search text and the facet filters."""
    base_clause, base_params = _base_clause(base)
    search_clause, search_params = _search_clause(search)
    facet_clause, facet_params = _facet_clauses(filters)
    # A ranked list carries IDs alone. Only smart rules supply their own status.
    outer_status = "all" if base and "visual_ids" not in base else status
    where = f"{_status_clause(outer_status)} {base_clause} {search_clause} {facet_clause}"
    return where, [*base_params, *search_params, *facet_params]


# Only the nearest 200 IDs travel with the view. Filtering preserves their
# relative ranks. This same order places a revealed asset in the grid.
_REFERENCE_ORDER = "(SELECT key FROM json_each(?) WHERE value = assets.asset_id)"


def list_image_assets(
    connection: sqlite3.Connection,
    status: str,
    limit: int = 120,
    offset: int = 0,
    search: str | Found | None = None,
    sort: str | None = None,
    filters: dict | None = None,
    base: dict | None = None,
    similar_to: str | None = None,
    asset_ids: list[str] | None = None,
    ids_only: bool = False,
    gallery_index: bool = False,
) -> list[sqlite3.Row]:
    """`similar_to`: the view "photos like this one" — that photo first, then
    the look-alike index's nearest (db/visual.py), in that order rather than
    the sort; the status, search and filters still narrow it. `asset_ids`:
    only these photos of the view (_only_ids_clause). `ids_only`: rows of
    asset_id alone, without the preview and version-stack joins, as
    count_image_assets counts them: the same photos in the same order, for a
    fifth of the cost (the grid's refresh during an import, cli.py)."""
    where, params = _view_where(status, search, filters, base)
    only_clause, only_params = _only_ids_clause(asset_ids)
    where += f" {only_clause}"
    params.extend(only_params)
    sort, first = _found_order(connection, search, sort)
    order = first + _browse_order_clause(sort)
    if base and "visual_ids" in base:
        order = _REFERENCE_ORDER
        params.append(json.dumps(base["visual_ids"]))
    elif similar_to:
        from .visual import SIMILAR_VIEW_MAX, find_similar

        ranked = [similar_to, *(entry["asset_id"] for entry in find_similar(connection, similar_to, limit=SIMILAR_VIEW_MAX))]
        where += f" AND assets.asset_id IN ({','.join('?' * len(ranked))})"
        params.extend(ranked)
        order = "CASE assets.asset_id " + " ".join(f"WHEN ? THEN {rank}" for rank in range(len(ranked))) + " END"
        params.extend(ranked)
    params.extend([limit, offset])
    if ids_only or gallery_index:
        columns = _INDEX_COLUMNS if gallery_index else "assets.asset_id"
        return connection.execute(
            f"""
            SELECT {columns}
            FROM image_lookup_registry AS registry
            JOIN assets
                ON assets.asset_id = registry.image_asset_id
            WHERE {where}
            ORDER BY {order}
            LIMIT ? OFFSET ?
            """,
            params,
        ).fetchall()

    share_column, share_params = color_share_column(filters)
    # Deferred join: filter, sort and slice LIMIT/OFFSET over registry + assets
    # first, then hydrate RAW/pair/resource-set/preview/annotation joins only
    # for the returned page rows.
    return connection.execute(
        f"""
        WITH page AS (
            SELECT _registry_rowid, ROW_NUMBER() OVER () AS _page_order
            FROM (
                SELECT registry.rowid AS _registry_rowid
                FROM image_lookup_registry AS registry
                JOIN assets
                    ON assets.asset_id = registry.image_asset_id
                WHERE {where}
                ORDER BY {order}
                LIMIT ? OFFSET ?
            )
        )
        SELECT
{_BROWSE_SELECT_COLUMNS}{share_column}
        FROM page
        JOIN image_lookup_registry AS registry
            ON registry.rowid = page._registry_rowid
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
{_BROWSE_SHARED_JOINS}
        ORDER BY page._page_order
        """,
        [*params, *share_params],
    ).fetchall()


def count_image_assets(
    connection: sqlite3.Connection,
    status: str,
    search: str | Found | None = None,
    filters: dict | None = None,
    base: dict | None = None,
) -> int:
    """How many rows list_image_assets would page through. Same WHERE, none of
    the preview / version-stack joins — the sidebar asks this per smart
    collection."""
    where, params = _view_where(status, search, filters, base)
    row = connection.execute(
        f"""
        SELECT COUNT(*)
        FROM image_lookup_registry AS registry
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
        WHERE {where}
        """,
        params,
    ).fetchone()
    return int(row[0])


def count_summary_views(connection: sqlite3.Connection) -> dict[str, int]:
    """Sidebar counts for All Assets, Rated, Look-alikes and Recently Added in
    one pass over the shared base view scope."""
    from .visual import LOOKALIKES_CLAUSE

    row = connection.execute(
        f"""
        SELECT
            COUNT(*) AS browse_assets,
            COALESCE(SUM(CASE WHEN assets.app_rating > 0 THEN 1 ELSE 0 END), 0) AS rated_count,
            COALESCE(SUM(CASE WHEN {LOOKALIKES_CLAUSE} THEN 1 ELSE 0 END), 0) AS lookalike_count,
            COALESCE(SUM(CASE WHEN assets.created_at >= datetime('now', '-7 days') THEN 1 ELSE 0 END), 0) AS recently_added_count
        FROM image_lookup_registry AS registry
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
        WHERE {_status_clause("all")}
        """
    ).fetchone()
    return {
        "browse_assets": int(row[0]),
        "rated_count": int(row[1]),
        "lookalike_count": int(row[2]),
        "recently_added_count": int(row[3]),
    }


def locate_image_asset(connection: sqlite3.Connection, asset_id: str, *,
                       status: str = "all", search: str | Found | None = None,
                       sort: str | None = None, filters: dict | None = None,
                       collection_id: str | None = None, base: dict | None = None,
                       include_descendants: bool = False) -> int | None:
    """Zero-based gallery position, without hydrating metadata or statting files."""
    sort, first = _found_order(connection, search, sort)
    if collection_id:
        # A folder narrows by membership; search and facets narrow it further,
        # exactly as browse_collection does, in the same order.
        members_sql, members_params = members_join(scope_collection_ids(connection, collection_id, include_descendants))
        joins = members_sql
        search_clause, search_params = _search_clause(search)
        facet_clause, facet_params = _facet_clauses(filters)
        where = f"assets.asset_type IN ('image', 'video', 'raw', 'audio') {search_clause} {facet_clause}"
        params: list[object] = [*members_params, *search_params, *facet_params]
        order = first + _collection_order_clause(sort)
    else:
        joins = ""
        where, params = _view_where(status, search, filters, base)
        order = first + _browse_order_clause(sort)
        if base and "visual_ids" in base:
            order = _REFERENCE_ORDER
            params.insert(0, json.dumps(base["visual_ids"]))  # window precedes WHERE
    row = connection.execute(f"""
        SELECT position FROM (
            SELECT assets.asset_id, ROW_NUMBER() OVER (ORDER BY {order}) - 1 AS position
            FROM image_lookup_registry AS registry
            JOIN assets ON assets.asset_id = registry.image_asset_id
            {joins}
            WHERE {where}
        ) WHERE asset_id = ?
    """, [*params, asset_id]).fetchone()
    return row[0] if row else None


# ── find by list ────────────────────────────────────────────────────────────
# A client picks from the JPEGs they were sent and answers with numbers:
# "1723, 1746, 1754" for B0001723.3FR and its neighbours. Each keyword is
# looked up on its own, so the dialog can say which one found nothing (a typo)
# and which found several.
#
# How many photos one keyword may name. Past this it is not a pick but a
# stray number ("12" out of "12 photos in total"): the count still comes back,
# with the first matches, and the dialog leaves that keyword out.
FIND_MATCH_LIMIT = 50
FIND_KEYWORD_LIMIT = 500


def find_by_keywords(
    connection: sqlite3.Connection,
    keywords: list[str],
    *,
    status: str = "all",
    collection_id: str | None = None,
    include_descendants: bool = False,
    base: dict | None = None,
    filters: dict | None = None,
) -> dict:
    """Per keyword, the photos whose file name contains it, inside one place:
    a status view, a smart collection (`base`) or a folder, narrowed by the
    filter bar's other conditions (`filters`) when given. A keyword matches the
    photo's own file name or its RAW's, in either case; nothing else (a
    caption or a folder on disk holding the same digits is not what the client
    meant). With an extension it is all of the name, whatever type the photo's
    file is: IMG_1234.jpg is IMG_1234.CR3 too, but not IMG_12345."""
    if collection_id:
        members_sql, params = members_join(scope_collection_ids(connection, collection_id, include_descendants))
        facet_clause, facet_params = _facet_clauses(filters)
        params = [*params, *facet_params]
        source = f"""
            FROM assets
            {members_sql}
            JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
            LEFT JOIN assets AS raw_assets ON raw_assets.asset_id = registry.raw_asset_id
            WHERE assets.asset_type IN ('image', 'video', 'raw', 'audio') {facet_clause}"""
    else:
        where, params = _view_where(status, None, filters, base)
        source = f"""
            FROM image_lookup_registry AS registry
            JOIN assets ON assets.asset_id = registry.image_asset_id
            LEFT JOIN assets AS raw_assets ON raw_assets.asset_id = registry.raw_asset_id
            WHERE {where}"""
    rows = connection.execute(
        f"""
        SELECT assets.asset_id, assets.stem, registry.image_path, raw_assets.stem AS raw_stem
        {source}
        ORDER BY assets.stem, assets.asset_id
        """,
        params,
    ).fetchall()
    return match_names(rows, keywords)


def match_names(rows: Iterable[sqlite3.Row], keywords: Iterable[str]) -> dict:
    """What find_by_keywords says of these photos (asset_id, stem, raw_stem,
    image_path). The name_contains filter finds the same ones, and as LIKE
    does it takes only A to Z for the same in either case."""
    needles: dict[str, tuple[str, str, bool]] = {}
    for keyword in keywords:
        text = str(keyword or "").strip()
        if text:
            stem = search_index.stem_of(text)
            needles.setdefault(text.translate(search_index.SMALL), (text, (stem or text).translate(search_index.SMALL), stem is not None))
    asked = list(needles.values())[:FIND_KEYWORD_LIMIT]
    found: list[dict] = [{"keyword": text, "count": 0, "matches": []} for text, _, _ in asked]
    if not asked:
        return {"limit": FIND_MATCH_LIMIT, "keywords": found}
    # One pass over the place's names. Most hold none of the keywords, and the
    # alternation says so without asking each keyword in turn.
    any_keyword = re.compile("|".join(re.escape(folded) for _, folded, _ in asked))
    for row in rows:
        names = f"{row['stem'] or ''}\n{row['raw_stem'] or ''}".translate(search_index.SMALL)
        if not any_keyword.search(names):
            continue
        for entry, (_, folded, whole) in zip(found, asked, strict=True):
            if folded not in (names.split("\n") if whole else names):
                continue
            entry["count"] += 1
            if len(entry["matches"]) < FIND_MATCH_LIMIT:
                entry["matches"].append({
                    "asset_id": row["asset_id"],
                    "file_name": os.path.basename(row["image_path"] or "") or row["stem"],
                })
    return {"limit": FIND_MATCH_LIMIT, "keywords": found}


# ── facet options (the filter bar's dropdowns and sliders) ──────────────────
# Every number shown beside an option answers "how many photos would I see if
# I picked this?", so it is counted inside the current view: the folder (or
# status), the search text and every OTHER active filter. A facet's own keys
# are left out of its own count — with PNG selected, JPG must still say how
# many JPGs there are, or the dropdown could never be used to switch.
# A photo's bare, lower-case extension (the column keeps its dot).
_EXTENSION_SQL = "LOWER(TRIM(assets.extension, '.'))"

_FACET_FROM = (
    "FROM image_lookup_registry AS registry "
    "JOIN assets ON assets.asset_id = registry.image_asset_id"
)


def _facet_scope(
    facet: str,
    *,
    collection_id: str | None,
    status: str,
    search: str | Found | None,
    filters: dict | None,
    base: dict | None = None,
    collection_ids: list[str] | None = None,
) -> tuple[str, list[object]]:
    """WHERE (without the keyword) + params for counting one facet's options.
    `collection_ids` is the folder scope already resolved (the folder alone,
    or with the folders under it); `collection_id` alone means that folder."""
    own = _FACET_OWN_KEYS[facet]
    others = {k: v for k, v in (filters or {}).items() if k not in own}
    if collection_id:
        # A folder replaces the status, exactly as browse_collection does.
        search_clause, search_params = _search_clause(search)
        facet_clause, facet_params = _facet_clauses(others)
        where, where_params = members_subquery(collection_ids or [collection_id])
        return f"{where} {search_clause} {facet_clause}", [*where_params, *search_params, *facet_params]
    # A smart collection's rules are the base set, never dropped as "own keys":
    # inside "PNG screenshots", JPG must honestly count 0.
    return _view_where(status or "all", search, others, base)


def get_facet_values(
    connection: sqlite3.Connection,
    collection_id: str | None = None,
    *,
    status: str = "all",
    search: str | Found | None = None,
    filters: dict | None = None,
    base: dict | None = None,
    include_descendants: bool = False,
) -> dict[str, object]:
    """Options for the filter bar: distinct cameras / lenses / tags / formats
    with counts, numeric ranges for the sliders, and the capture-time span.

    The universe is browseable assets (a registry image_asset_id row, same as
    the gallery): RAW imported via "Import" counts, RAW added as a
    reverse-lookup source does not. With no arguments this describes the whole
    library, which is what get_catalog_info reports to agents.
    """
    collection_ids = scope_collection_ids(connection, collection_id, include_descendants) if collection_id else None

    def scope_for(facet: str) -> tuple[str, list[object]]:
        return _facet_scope(facet, collection_id=collection_id, status=status, search=search, filters=filters, base=base,
                            collection_ids=collection_ids)

    # Presence checks (single indexed probe each) let us skip empty-table scans
    # and match the "only show once any photo has one" rule.
    has_tags = connection.execute("SELECT 1 FROM asset_tags LIMIT 1").fetchone() is not None
    has_locations = connection.execute("SELECT 1 FROM asset_locations LIMIT 1").fetchone() is not None
    has_person_faces = connection.execute("SELECT 1 FROM asset_faces WHERE subject = 'person' LIMIT 1").fetchone() is not None
    has_pet_faces = connection.execute("SELECT 1 FROM asset_faces WHERE subject IN ('cat', 'dog') LIMIT 1").fetchone() is not None
    has_annotations = connection.execute("SELECT 1 FROM asset_ai_annotations LIMIT 1").fetchone() is not None

    # Tags by group: each group's most-used (pinned first), the rest reachable
    # through search_facet_values; a picked tag is always listed, so the row
    # to untick is there even when it has run out. Groups also say how many
    # photos in view carry any tag of theirs (the "any in group" option).
    picked_tags = {str(v) for v in _values((filters or {}).get("tag"))}
    tags_by_group: dict[str | None, list[dict[str, object]]] = {}
    group_tag_totals: dict[str | None, int] = {}
    group_asset_counts: dict[str, int] = {}
    if has_tags:
        tag_where, tag_params = scope_for("tag")
        tag_rows = connection.execute(
            f"""
            SELECT t.tag AS v, COUNT(*) AS c, tg.group_id AS group_id, COALESCE(tg.pinned, 0) AS pinned
            FROM asset_tags AS t
            JOIN image_lookup_registry AS registry ON registry.image_asset_id = t.asset_id
            JOIN assets ON assets.asset_id = registry.image_asset_id
            LEFT JOIN tags AS tg ON tg.tag = t.tag
            WHERE {tag_where}
            GROUP BY t.tag
            ORDER BY pinned DESC, c DESC, t.tag
            """,
            tag_params,
        ).fetchall()
        for row in tag_rows:
            bucket = tags_by_group.setdefault(row["group_id"], [])
            group_tag_totals[row["group_id"]] = group_tag_totals.get(row["group_id"], 0) + 1
            if len(bucket) < TAGS_PER_GROUP or row["v"] in picked_tags or row["pinned"]:
                bucket.append({"value": row["v"], "count": row["c"], "group_id": row["group_id"], "pinned": bool(row["pinned"])})
        group_where, group_params = scope_for("tag_group")
        group_asset_counts = {
            row["group_id"]: row["c"]
            for row in connection.execute(
                f"""
                SELECT tg.group_id AS group_id, COUNT(DISTINCT t.asset_id) AS c
                FROM asset_tags AS t
                JOIN tags AS tg ON tg.tag = t.tag
                JOIN image_lookup_registry AS registry ON registry.image_asset_id = t.asset_id
                JOIN assets ON assets.asset_id = registry.image_asset_id
                WHERE {group_where} AND tg.group_id IS NOT NULL
                GROUP BY tg.group_id
                """,
                group_params,
            ).fetchall()
        }
    tag_group_options = [
        {
            **group,
            "asset_count": group_asset_counts.get(group["group_id"], 0),
            "shown_count": group_tag_totals.get(group["group_id"], 0),
        }
        for group in list_tag_groups(connection)
    ]
    tag_options = [entry for group in tag_group_options for entry in tags_by_group.get(group["group_id"], [])]
    tag_options += tags_by_group.get(None, [])

    # Group all row-level facets by identical (where, params) scope so shared
    # scopes scan registry + assets (and its VIRTUAL metadata columns) ONCE
    # instead of up to 16 separate table scans.
    row_facets: list[str] = [
        "camera", "lens", "extension", "iso", "aperture", "focal", "shutter",
        "capture_time", "has_raw", "missing", "location_source",
    ]
    if has_locations:
        row_facets.extend(("country", "city"))
    if has_person_faces:
        row_facets.append("people")
    if has_pet_faces:
        row_facets.append("pets")
    if has_annotations:
        row_facets.append("annotated")

    scopes: dict[tuple[str, tuple[object, ...]], set[str]] = {}
    for facet_name in row_facets:
        f_where, f_params = scope_for(facet_name)
        scopes.setdefault((f_where, tuple(f_params)), set()).add(facet_name)

    camera_counts: Counter[str] = Counter()
    lens_counts: Counter[str] = Counter()
    ext_counts: Counter[str] = Counter()
    raw_counts: dict[str, int] = {"true": 0, "false": 0}
    missing_counts: dict[str, int] = {"true": 0, "false": 0}
    source_counts: Counter[str] = Counter()
    country_counts: Counter[str] = Counter()
    city_counts: Counter[str] = Counter()
    city_zh: dict[str, str] = {}
    city_country: dict[str, str] = {}
    people_counts = [0, 0]  # [with_faces, without_faces]
    pet_counts = [0, 0]  # [cat, dog]
    annotated_counts = [0, 0]  # [with, without]
    range_names = ("iso", "aperture", "focal", "shutter", "capture_time")
    range_lo_val: dict[str, object] = dict.fromkeys(range_names)
    range_hi_val: dict[str, object] = dict.fromkeys(range_names)
    range_lo_key: dict[str, tuple[int, float | str | bytes] | None] = dict.fromkeys(range_names)
    range_hi_key: dict[str, tuple[int, float | str | bytes] | None] = dict.fromkeys(range_names)

    ext_family_sql = formats.family_sql(_EXTENSION_SQL)
    range_col_map = (
        ("iso", "assets.meta_iso"),
        ("aperture", "assets.meta_aperture"),
        ("focal", "assets.meta_focal"),
        ("shutter", "assets.meta_shutter"),
        ("capture_time", "assets.meta_capture_time"),
    )

    for (where, params_tuple), facet_set in scopes.items():
        from_sql = (
            "FROM image_lookup_registry AS registry "
            "JOIN assets ON assets.asset_id = registry.image_asset_id"
        )
        need_loc = has_locations and bool(facet_set & {"location_source", "country", "city"})
        if need_loc:
            from_sql += f" LEFT JOIN asset_locations AS loc ON loc.asset_id = {_LOCATION_OWNER}"

        select_exprs: list[str] = []

        def _add_col(expr: str, target: list[str] = select_exprs) -> int:
            idx = len(target)
            target.append(expr)
            return idx

        i_camera = _add_col("assets.meta_camera_model") if "camera" in facet_set else -1
        i_lens = _add_col("assets.meta_lens_model") if "lens" in facet_set else -1
        i_ext = _add_col(ext_family_sql) if "extension" in facet_set else -1
        range_indices = [
            (name, _add_col(col))
            for name, col in range_col_map
            if name in facet_set
        ]
        i_has_raw = _add_col("registry.match_status IN ('auto_bound', 'manual_confirmed')") if "has_raw" in facet_set else -1
        i_missing = _add_col("assets.exists_on_disk = 0") if "missing" in facet_set else -1
        count_none_location = "location_source" in facet_set and not has_locations
        i_loc_source = _add_col("COALESCE(loc.source, 'none')") if ("location_source" in facet_set and has_locations) else -1
        i_country = _add_col("loc.country_code") if (has_locations and bool(facet_set & {"country", "city"})) else -1
        want_country = "country" in facet_set and has_locations
        want_city = "city" in facet_set and has_locations
        i_city_en = _add_col("loc.city_en") if want_city else -1
        i_city_zh = _add_col("loc.city_zh") if want_city else -1
        i_people = _add_col(PERSON_FACES_SQL) if "people" in facet_set else -1
        i_pet_cat = _add_col(pet_sql("cat")) if "pets" in facet_set else -1
        i_pet_dog = _add_col(pet_sql("dog")) if "pets" in facet_set else -1
        i_annotated = _add_col(ANNOTATION_SQL) if "annotated" in facet_set else -1

        if not select_exprs:
            # Only location_source on a catalog with no asset_locations rows.
            total = int(connection.execute(f"SELECT COUNT(*) {from_sql} WHERE {where}", params_tuple).fetchone()[0])
            if total:
                source_counts["none"] += total
            continue

        cursor = connection.cursor()
        cursor.row_factory = None
        cursor.execute(f"SELECT {', '.join(select_exprs)} {from_sql} WHERE {where}", params_tuple)
        row_count = 0
        for row in cursor:
            row_count += 1
            if i_camera >= 0:
                val = row[i_camera]
                if val is not None and val != "":
                    camera_counts[val] += 1
            if i_lens >= 0:
                val = row[i_lens]
                if val is not None and val != "":
                    lens_counts[val] += 1
            if i_ext >= 0:
                val = row[i_ext]
                if val is not None and val != "":
                    ext_counts[val] += 1
            for name, idx in range_indices:
                val = row[idx]
                if val is not None:
                    key = _sqlite_sort_key(val)
                    cur_lo = range_lo_key[name]
                    if cur_lo is None or _sqlite_cmp_lt(key, cur_lo):
                        range_lo_val[name] = val
                        range_lo_key[name] = key
                    cur_hi = range_hi_key[name]
                    if cur_hi is None or _sqlite_cmp_lt(cur_hi, key):
                        range_hi_val[name] = val
                        range_hi_key[name] = key
            if i_has_raw >= 0:
                raw_counts["true" if row[i_has_raw] else "false"] += 1
            if i_missing >= 0:
                missing_counts["true" if row[i_missing] else "false"] += 1
            if i_loc_source >= 0:
                source_counts[row[i_loc_source]] += 1
            if want_country:
                cc = row[i_country]
                if cc is not None and cc != "":
                    country_counts[cc] += 1
            if want_city:
                cen = row[i_city_en]
                if cen is not None:
                    city_counts[cen] += 1
                    czh = row[i_city_zh]
                    if czh is not None and (cen not in city_zh or czh > city_zh[cen]):
                        city_zh[cen] = czh
                    cc = row[i_country]
                    if cc is not None and (cen not in city_country or cc > city_country[cen]):
                        city_country[cen] = cc
            if i_people >= 0:
                if row[i_people]:
                    people_counts[0] += 1
                else:
                    people_counts[1] += 1
            if i_pet_cat >= 0:
                if row[i_pet_cat]:
                    pet_counts[0] += 1
                if row[i_pet_dog]:
                    pet_counts[1] += 1
            if i_annotated >= 0:
                if row[i_annotated]:
                    annotated_counts[0] += 1
                else:
                    annotated_counts[1] += 1
        if count_none_location and row_count:
            source_counts["none"] += row_count

    top_cities = sorted(city_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:60]

    return {
        "location_sources": [{"value": v, "count": source_counts[v]} for v in LOCATION_SOURCES if source_counts.get(v)],
        "has_raw": [{"value": v, "count": raw_counts[v]} for v in ("true", "false") if raw_counts.get(v)] if raw_counts.get("true") else [],
        "missing": [{"value": v, "count": missing_counts[v]} for v in ("true", "false") if missing_counts.get(v)] if missing_counts.get("true") else [],
        # Only once something was found: without a face or an annotation
        # anywhere, "without" would just count every photo.
        "people": [{"value": v, "count": c} for v, c in (("with_faces", people_counts[0]), ("without_faces", people_counts[1])) if c] if has_person_faces else [],
        "pets": [{"value": v, "count": c} for v, c in (("cat", pet_counts[0]), ("dog", pet_counts[1])) if c] if has_pet_faces else [],
        "annotated": [{"value": v, "count": c} for v, c in (("with", annotated_counts[0]), ("without", annotated_counts[1])) if c] if has_annotations else [],
        "countries": [_country_option(v, c) for v, c in sorted(country_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        # The colour filter takes any colour, so it has no options to count;
        # the bar only needs to know whether any photo has colours yet.
        "colors_analyzed": int(connection.execute("SELECT COUNT(DISTINCT asset_id) FROM asset_colors").fetchone()[0]),
        # The most photographed cities; the rest through search_facet_values.
        "cities": [
            {"value": v, "count": c, "label_en": v, "label_zh": city_zh.get(v) or v, "country": city_country.get(v)}
            for v, c in top_cities
        ],
        "cameras": [{"value": v, "count": c} for v, c in sorted(camera_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "lenses": [{"value": v, "count": c} for v, c in sorted(lens_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "tags": tag_options,
        # The groups in display order, each with the photos in view that carry
        # any of its tags and how many distinct tags of it are in view.
        "tag_groups": tag_group_options,
        "ungrouped_tag_count": group_tag_totals.get(None, 0),
        # By format family (jpeg, heif, png, mp4, cr3, …): .jpg and .jpeg are
        # one JPEG, .heic and .hif one HEIF. `label` is what to show.
        "extensions": [
            {"value": v, "count": c, "label": formats.format_label(v)}
            for v, c in sorted(ext_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "iso": {"min": range_lo_val["iso"], "max": range_hi_val["iso"]},
        "aperture": {"min": range_lo_val["aperture"], "max": range_hi_val["aperture"]},
        "focal": {"min": range_lo_val["focal"], "max": range_hi_val["focal"]},
        "shutter": {"min": range_lo_val["shutter"], "max": range_hi_val["shutter"]},
        "capture_time": {"min": range_lo_val["capture_time"], "max": range_hi_val["capture_time"]},
    }


def _country_option(iso: str, count: int) -> dict[str, object]:
    from ..geo_resolver import country_names

    names = country_names(iso)
    return {"value": iso, "count": count, "label_en": names["en"], "label_zh": names["zh"]}


def _city_options(
    connection: sqlite3.Connection, where: str, params: list[object], *, like: str, limit: int
) -> list[dict[str, object]]:
    rows = connection.execute(
        f"""
        SELECT loc.city_en AS v, MAX(loc.city_zh) AS zh, MAX(loc.country_code) AS country, COUNT(*) AS c
        {_FACET_FROM}
        JOIN asset_locations AS loc ON loc.asset_id = {_LOCATION_OWNER}
        WHERE {where} AND loc.city_en IS NOT NULL AND (loc.city_en LIKE ? ESCAPE '!' OR loc.city_zh LIKE ? ESCAPE '!')
        GROUP BY v ORDER BY c DESC, v
        LIMIT ?
        """,
        [*params, like, like, limit],
    ).fetchall()
    return [
        {"value": r["v"], "count": r["c"], "label_en": r["v"], "label_zh": r["zh"] or r["v"], "country": r["country"]}
        for r in rows
    ]


def search_facet_values(
    connection: sqlite3.Connection,
    field: str,
    q: str = "",
    limit: int = 50,
    collection_id: str | None = None,
    *,
    status: str = "all",
    search: str | Found | None = None,
    filters: dict | None = None,
    base: dict | None = None,
    group: str | None = None,
    include_descendants: bool = False,
) -> list[dict[str, object]]:
    """Server-side facet search, so a dropdown never loads more than `limit`
    rows regardless of how many distinct values exist. Matches substring,
    ordered by frequency, counted inside the same view as get_facet_values.
    For tags, `group` narrows to one group id ("ungrouped" for none) and a
    tag's other spellings match too."""
    if field not in ("tag", "camera", "lens", "city"):
        return []
    like = literal_like(q) if q else "%"
    collection_ids = scope_collection_ids(connection, collection_id, include_descendants) if collection_id else None
    where, params = _facet_scope(field, collection_id=collection_id, status=status, search=search, filters=filters, base=base,
                                 collection_ids=collection_ids)
    if field == "city":
        return _city_options(connection, where, params, like=like, limit=limit)
    if field == "tag":
        group_clause = ""
        group_params: list[object] = []
        if group == "ungrouped":
            group_clause = "AND tg.group_id IS NULL"
        elif group:
            group_clause = "AND tg.group_id = ?"
            group_params.append(group)
        rows = connection.execute(
            f"""
            SELECT t.tag AS v, COUNT(*) AS c, tg.group_id AS group_id, COALESCE(tg.pinned, 0) AS pinned
            FROM asset_tags AS t
            JOIN image_lookup_registry AS registry ON registry.image_asset_id = t.asset_id
            JOIN assets ON assets.asset_id = registry.image_asset_id
            LEFT JOIN tags AS tg ON tg.tag = t.tag
            WHERE {where} {group_clause}
              AND (t.tag LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM tag_aliases al WHERE al.tag = t.tag AND al.alias LIKE ? ESCAPE '!'))
            GROUP BY t.tag
            ORDER BY pinned DESC, c DESC, t.tag
            LIMIT ?
            """,
            [*params, *group_params, like, like.lower(), limit],
        ).fetchall()
        return [{"value": r["v"], "count": r["c"], "group_id": r["group_id"], "pinned": bool(r["pinned"])} for r in rows]
    else:
        col = "meta_camera_model" if field == "camera" else "meta_lens_model"
        rows = connection.execute(
            f"""
            SELECT assets.{col} AS v, COUNT(*) AS c {_FACET_FROM}
            WHERE {where} AND assets.{col} IS NOT NULL
              AND assets.{col} != '' AND assets.{col} LIKE ? ESCAPE '!'
            GROUP BY assets.{col}
            ORDER BY c DESC
            LIMIT ?
            """,
            [*params, like, limit],
        ).fetchall()
    return [{"value": r["v"], "count": r["c"]} for r in rows]


def camera_makes(connection: sqlite3.Connection) -> list[dict[str, object]]:
    """Every camera make in the library, as EXIF writes it ("Canon", "LEICA
    CAMERA AG"), with how many photos it has and its models, most used first:
    Settings › Watermark lists them to pick each brand's frame logo. The RAW's
    make wins over the paired JPEG's, as the editor reads it."""
    rows = connection.execute(
        f"""
        SELECT make, model, COUNT(*) AS c FROM (
            SELECT
                COALESCE(
                    NULLIF(TRIM(json_extract(raw.metadata_json, '$.camera_make')), ''),
                    NULLIF(TRIM(json_extract(assets.metadata_json, '$.camera_make')), '')
                ) AS make,
                COALESCE(NULLIF(raw.meta_camera_model, ''), assets.meta_camera_model) AS model
            FROM image_lookup_registry AS registry
            JOIN assets ON assets.asset_id = registry.image_asset_id
            LEFT JOIN assets AS raw ON raw.asset_id = registry.raw_asset_id
            WHERE {_status_clause("all")}
        )
        WHERE make IS NOT NULL
        GROUP BY make, model
        ORDER BY c DESC, make, model
        """
    ).fetchall()
    counts: dict[str, int] = {}
    models: dict[str, list[str]] = {}
    for row in rows:
        counts[row["make"]] = counts.get(row["make"], 0) + row["c"]
        models.setdefault(row["make"], [])
        if row["model"]:
            models[row["make"]].append(row["model"])
    return [
        {"make": make, "count": count, "models": models[make]}
        for make, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]


# The detail row (lightbox / inspector): the browse row's identity and
# resource set, plus the matcher's working data and the RAW's own preview.
# `image_path` is the one column the two detail queries read differently.
def _detail_select_columns(image_path: str) -> str:
    return f"""\
            assets.asset_id,
            assets.asset_type,
            assets.stem,
            {image_path} AS image_path,
{_ASSET_COLUMNS},
            registry.match_status,
            registry.score,
            registry.raw_asset_id,
{RAW_LINK_COLUMNS},
            registry.feature_vector_json,
            registry.candidate_json,
            raw_assets.canonical_path AS raw_path,
            raw_assets.metadata_json AS raw_metadata_json,
            pair_raw.asset_id AS pair_raw_asset_id,
            pair_raw.canonical_path AS pair_raw_path,
            pair_raw.file_size AS pair_raw_file_size,
            image_preview.relative_path AS image_preview_relative_path,
            raw_preview.relative_path AS raw_preview_relative_path,
            image_preview_hd.relative_path AS image_preview_hd_relative_path,
{_RESOURCE_SET_COLUMNS}"""


_DETAIL_JOINS = f"""\
{_RESOURCE_SET_JOINS}
        LEFT JOIN preview_entries AS image_preview
            ON image_preview.asset_id = assets.asset_id
           AND image_preview.kind = 'preview'
           AND image_preview.status = 'ready'
        LEFT JOIN preview_entries AS raw_preview
            ON raw_preview.asset_id = registry.raw_asset_id
           AND raw_preview.kind = 'preview'
           AND raw_preview.status = 'ready'
        LEFT JOIN preview_entries AS image_preview_hd
            ON image_preview_hd.asset_id = assets.asset_id
           AND image_preview_hd.kind = 'preview-hd'
           AND image_preview_hd.status = 'ready'"""


def get_image_asset_detail(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    return connection.execute(
        f"""
        SELECT
{_detail_select_columns("assets.canonical_path")}
        FROM assets
        LEFT JOIN image_lookup_registry AS registry
            ON registry.rowid = (
                SELECT reg.rowid
                FROM image_lookup_registry AS reg
                WHERE reg.image_asset_id = assets.asset_id
                ORDER BY reg.updated_at DESC, reg.created_at DESC, reg.image_path DESC
                LIMIT 1
            )
{_DETAIL_JOINS}
        WHERE assets.asset_id = ?
          AND assets.asset_type IN ('image', 'video', 'raw', 'audio')
        """,
        (asset_id,),
    ).fetchone()


def get_image_asset_detail_by_path(connection: sqlite3.Connection, image_path: str) -> sqlite3.Row | None:
    return connection.execute(
        f"""
        SELECT
{_detail_select_columns("registry.image_path")}
        FROM image_lookup_registry AS registry
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
           AND assets.asset_type IN ('image', 'video', 'raw', 'audio')
{_DETAIL_JOINS}
        WHERE registry.image_path = ?
        """,
        (image_path,),
    ).fetchone()


def browse_collection(
    connection: sqlite3.Connection,
    collection_id: str,
    limit: int = 120,
    offset: int = 0,
    search: str | Found | None = None,
    filters: dict | None = None,
    sort: str | None = None,
    include_descendants: bool = False,
    asset_ids: list[str] | None = None,
    ids_only: bool = False,
    gallery_index: bool = False,
) -> list[sqlite3.Row]:
    """A folder's photos, narrowed by the same search text and facet filters
    the library view takes, in the toolbar's sort order. No sort (or
    "added-desc") keeps the folder's own order: most recently added first.
    `include_descendants` reads the folders under it too, each photo once.
    `asset_ids`: only these photos of the folder (_only_ids_clause);
    `ids_only`: asset_id alone, as list_image_assets."""
    members_sql, members_params = members_join(scope_collection_ids(connection, collection_id, include_descendants))
    search_clause, search_params = _search_clause(search)
    facet_clause, facet_params = _facet_clauses(filters)
    only_clause, only_params = _only_ids_clause(asset_ids)
    where = f"assets.asset_type IN ('image', 'video', 'raw', 'audio') {search_clause} {facet_clause} {only_clause}"
    sort, first = _found_order(connection, search, sort)
    order = first + _collection_order_clause(sort)
    params = [*members_params, *search_params, *facet_params, *only_params, limit, offset]
    if ids_only or gallery_index:
        columns = _INDEX_COLUMNS + ", ci.added_at" if gallery_index else "assets.asset_id"
        return connection.execute(
            f"""
            SELECT {columns}
            FROM assets
            {members_sql}
            JOIN image_lookup_registry AS registry
                ON registry.image_asset_id = assets.asset_id
            WHERE {where}
            ORDER BY {order}
            LIMIT ? OFFSET ?
            """,
            params,
        ).fetchall()

    share_column, share_params = color_share_column(filters)
    return connection.execute(
        f"""
        WITH page AS (
            SELECT _registry_rowid, added_at, ROW_NUMBER() OVER () AS _page_order
            FROM (
                SELECT registry.rowid AS _registry_rowid, ci.added_at
                FROM assets
                {members_sql}
                JOIN image_lookup_registry AS registry
                    ON registry.image_asset_id = assets.asset_id
                WHERE {where}
                ORDER BY {order}
                LIMIT ? OFFSET ?
            )
        )
        SELECT
{_BROWSE_SELECT_COLUMNS}, page.added_at{share_column}
        FROM page
        JOIN image_lookup_registry AS registry
            ON registry.rowid = page._registry_rowid
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
{_BROWSE_SHARED_JOINS}
        ORDER BY page._page_order
        """,
        [*params, *share_params],
    ).fetchall()


def list_version_siblings(connection: sqlite3.Connection, set_id: str, exclude_asset_id: str) -> list[sqlite3.Row]:
    """Other members of an asset's resource set (the version stack)."""
    return connection.execute(
        """
        SELECT rsi.asset_id, rsi.role, rsi.version_kind, rsi.sort_order,
               a.stem, a.canonical_path,
               af.path AS image_path,
               pe.relative_path AS preview_relative_path
        FROM resource_set_items rsi
        JOIN assets a ON a.asset_id = rsi.asset_id
        LEFT JOIN asset_files af ON af.asset_id = rsi.asset_id AND af.role = 'canonical'
        LEFT JOIN preview_entries pe ON pe.asset_id = rsi.asset_id AND pe.kind = 'preview'
        WHERE rsi.set_id = ? AND rsi.asset_id != ?
        ORDER BY rsi.sort_order
        """,
        (set_id, exclude_asset_id),
    ).fetchall()


# ── row → payload ───────────────────────────────────────────────────────────
# What the browse rows and the detail row say the same way.

def row_tags(row: sqlite3.Row) -> list[str]:
    """The photo's tags from a browse/detail row (asset_tags, both sources)."""
    try:
        return [tag for tag in json.loads(row["asset_tags_json"] or "[]") if tag]
    except (IndexError, KeyError, ValueError):
        return []


def _row_description(row: sqlite3.Row) -> tuple[str | None, str | None]:
    """The photo's description as shown, and whose: the user's if they wrote
    one, else the AI's caption. (None, None) when there is neither."""
    try:
        user = row["user_description"]
        ai = (row["ai_caption"] or "").strip()
    except (IndexError, KeyError):
        return None, None
    if user is not None:
        return (user.strip() or None), "user"  # an empty one is theirs too
    if ai:
        return ai, "ai"
    return None, None


def description_fields(row: sqlite3.Row) -> dict:
    text, source = _row_description(row)
    try:
        ai = (row["ai_caption"] or "").strip() or None
    except (IndexError, KeyError):
        ai = None
    # ai_caption: what shows again if the user clears theirs.
    return {"description": text, "description_source": source, "ai_caption": ai}
