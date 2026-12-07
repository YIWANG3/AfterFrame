"""The read side: gallery/collection browse, facets, asset detail.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3

# The facet filters (what the filter bar sends) live in facets.py: one registry
# that the WHERE builder, the rules validation and the option counts all read.
from .. import formats
from .collection_scope import members_join, members_subquery, scope_collection_ids
from .facets import _LOCATION_OWNER, ANNOTATION_SQL, LOCATION_SOURCES, PERSON_FACES_SQL, _facet_clauses, _values, pet_sql
from .facets import FACET_OWN_KEYS as _FACET_OWN_KEYS
from .raw_pairs import HIDDEN_RAW_CLAUSE, MERGED_RAW_ID_SQL
from .tags import list_tag_groups

# How many of a group's tags the filter bar lists before "N more" (the rest
# through search_facet_values with group=).
TAGS_PER_GROUP = 12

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
            set_counts.set_item_count AS set_item_count"""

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
            raw_assets.canonical_path AS raw_path,
            raw_assets.metadata_json AS raw_metadata_json,
            pair_raw.asset_id AS pair_raw_asset_id,
            pair_raw.canonical_path AS pair_raw_path,
            preview_entries.relative_path AS preview_relative_path,
            preview_hd_entries.relative_path AS preview_hd_relative_path,
{_RESOURCE_SET_COLUMNS},
            anno.provider AS anno_provider,
            anno.model AS anno_model,
            anno.schema_version AS anno_schema_version,
            anno.caption AS anno_caption,
            anno.tags_json AS anno_tags_json,
            anno.location_json AS anno_location_json,
            anno.detected_text AS anno_detected_text,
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
            ON primary_assets.asset_id = rs.primary_asset_id
        LEFT JOIN (
            SELECT set_id, COUNT(*) AS set_item_count
            FROM resource_set_items
            GROUP BY set_id
        ) AS set_counts
            ON set_counts.set_id = rs.set_id"""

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


# What a view's WHERE needs besides `registry` and `assets` (search and facets
# read the annotation). The ids_only browse joins only this.
_VIEW_JOINS = """\
        LEFT JOIN asset_ai_annotations AS anno
            ON anno.asset_id = assets.asset_id"""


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
    if sort == "captured-desc":
        return "json_extract(assets.metadata_json, '$.capture_time') DESC, assets.stem"
    if sort == "captured-asc":
        return "json_extract(assets.metadata_json, '$.capture_time') ASC, assets.stem"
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
    `registry`, `assets` and `anno` aliases, like _search_clause."""
    if not base:
        return "", []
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


def _search_clause(search: str | None) -> tuple[str, list[object]]:
    """Full-text-ish search across filename/path, camera/lens, and the AI
    annotation (caption, detected OCR text, tags). LIKE is plenty fast at
    this scale; FTS5 can replace it later if libraries grow very large.
    Requires `registry` and `anno` to be joined. Shared with map points."""
    if not search:
        return "", []
    clause = (
        "AND (assets.stem LIKE ? OR registry.image_path LIKE ? "
        "OR assets.meta_camera_model LIKE ? OR assets.meta_lens_model LIKE ? "
        "OR assets.user_description LIKE ? "
        "OR anno.caption LIKE ? OR anno.detected_text LIKE ? "
        "OR EXISTS (SELECT 1 FROM asset_tags st WHERE st.asset_id = assets.asset_id AND st.tag LIKE ?) "
        # A tag's other spellings (the vocabulary's other language, a merged-away
        # name): searching 日落 finds the photos tagged sunset.
        "OR EXISTS (SELECT 1 FROM asset_tags st JOIN tag_aliases al ON al.tag = st.tag "
        "WHERE st.asset_id = assets.asset_id AND al.alias LIKE ?))"
    )
    like_pattern = f"%{search}%"
    params: list[object] = [like_pattern] * 8
    params.append(f"%{search.lower()}%")
    return clause, params


def _view_where(
    status: str, search: str | None, filters: dict | None, base: dict | None,
) -> tuple[str, list[object]]:
    """WHERE (without the keyword) + params for a non-folder view: the base
    set — a status, or a smart collection's rules, which carry their own
    status — refined by the search text and the facet filters."""
    base_clause, base_params = _base_clause(base)
    search_clause, search_params = _search_clause(search)
    facet_clause, facet_params = _facet_clauses(filters)
    where = f"{_status_clause('all' if base else status)} {base_clause} {search_clause} {facet_clause}"
    return where, [*base_params, *search_params, *facet_params]


def list_image_assets(
    connection: sqlite3.Connection,
    status: str,
    limit: int = 120,
    offset: int = 0,
    search: str | None = None,
    sort: str | None = None,
    filters: dict | None = None,
    base: dict | None = None,
    similar_to: str | None = None,
    asset_ids: list[str] | None = None,
    ids_only: bool = False,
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
    order = _browse_order_clause(sort)
    if similar_to:
        from .visual import SIMILAR_VIEW_MAX, find_similar

        ranked = [similar_to, *(entry["asset_id"] for entry in find_similar(connection, similar_to, limit=SIMILAR_VIEW_MAX))]
        where += f" AND assets.asset_id IN ({','.join('?' * len(ranked))})"
        params.extend(ranked)
        order = "CASE assets.asset_id " + " ".join(f"WHEN ? THEN {rank}" for rank in range(len(ranked))) + " END"
        params.extend(ranked)
    params.extend([limit, offset])

    columns = "            assets.asset_id" if ids_only else _BROWSE_SELECT_COLUMNS
    joins = _VIEW_JOINS if ids_only else _BROWSE_SHARED_JOINS
    return connection.execute(
        f"""
        SELECT
{columns}
        FROM image_lookup_registry AS registry
        JOIN assets
            ON assets.asset_id = registry.image_asset_id
{joins}
        WHERE {where}
        ORDER BY {order}
        LIMIT ? OFFSET ?
        """,
        params,
    ).fetchall()


def count_image_assets(
    connection: sqlite3.Connection,
    status: str,
    search: str | None = None,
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
        LEFT JOIN asset_ai_annotations AS anno
            ON anno.asset_id = assets.asset_id
        WHERE {where}
        """,
        params,
    ).fetchone()
    return int(row[0])


def locate_image_asset(connection: sqlite3.Connection, asset_id: str, *,
                       status: str = "all", search: str | None = None,
                       sort: str | None = None, filters: dict | None = None,
                       collection_id: str | None = None, base: dict | None = None,
                       include_descendants: bool = False) -> int | None:
    """Zero-based gallery position, without hydrating metadata or statting files."""
    if collection_id:
        # A folder narrows by membership; search and facets narrow it further,
        # exactly as browse_collection does, in the same order.
        members_sql, members_params = members_join(scope_collection_ids(connection, collection_id, include_descendants))
        joins = f"{members_sql} LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id"
        search_clause, search_params = _search_clause(search)
        facet_clause, facet_params = _facet_clauses(filters)
        where = f"assets.asset_type IN ('image', 'video', 'raw') {search_clause} {facet_clause}"
        params: list[object] = [*members_params, *search_params, *facet_params]
        order = _collection_order_clause(sort)
    else:
        joins = "LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id"
        where, params = _view_where(status, search, filters, base)
        order = _browse_order_clause(sort)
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
) -> dict:
    """Per keyword, the photos whose file name contains it, inside one place:
    a status view, a smart collection (`base`) or a folder. The place only —
    the search box and the filter bar do not narrow it. A keyword matches the
    photo's own file name or its RAW's, case-insensitively, as the search box
    matches a name; nothing else (a caption or a folder on disk holding the
    same digits is not what the client meant)."""
    needles: list[tuple[str, str]] = []
    seen: set[str] = set()
    for keyword in keywords:
        text = str(keyword or "").strip()
        folded = text.casefold()
        if not folded or folded in seen:
            continue
        seen.add(folded)
        needles.append((text, folded))
    needles = needles[:FIND_KEYWORD_LIMIT]
    found: list[dict] = [{"keyword": text, "count": 0, "matches": []} for text, _ in needles]
    if not needles:
        return {"limit": FIND_MATCH_LIMIT, "keywords": found}

    if collection_id:
        members_sql, params = members_join(scope_collection_ids(connection, collection_id, include_descendants))
        source = f"""
            FROM assets
            {members_sql}
            JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
            LEFT JOIN assets AS raw_assets ON raw_assets.asset_id = registry.raw_asset_id
            WHERE assets.asset_type IN ('image', 'video', 'raw')"""
    else:
        where, params = _view_where(status, None, None, base)
        source = f"""
            FROM image_lookup_registry AS registry
            JOIN assets ON assets.asset_id = registry.image_asset_id
            LEFT JOIN assets AS raw_assets ON raw_assets.asset_id = registry.raw_asset_id
            LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id
            WHERE {where}"""
    rows = connection.execute(
        f"""
        SELECT assets.asset_id, assets.stem, registry.image_path, raw_assets.stem AS raw_stem
        {source}
        ORDER BY assets.stem, assets.asset_id
        """,
        params,
    ).fetchall()

    # One pass over the place's names. Most hold none of the keywords, and the
    # alternation says so without asking each keyword in turn.
    any_keyword = re.compile("|".join(re.escape(folded) for _, folded in needles))
    for row in rows:
        names = f"{row['stem'] or ''}\n{row['raw_stem'] or ''}".casefold()
        if not any_keyword.search(names):
            continue
        for entry, (_, folded) in zip(found, needles, strict=True):
            if folded not in names:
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
    "JOIN assets ON assets.asset_id = registry.image_asset_id "
    "LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id"
)


def _facet_scope(
    facet: str,
    *,
    collection_id: str | None,
    status: str,
    search: str | None,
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
    search: str | None = None,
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

    def value_counts(facet: str, expr: str, order: str = "c DESC") -> list[dict[str, object]]:
        where, params = scope_for(facet)
        rows = connection.execute(
            f"SELECT {expr} AS v, COUNT(*) AS c {_FACET_FROM} "
            f"WHERE {where} AND {expr} IS NOT NULL AND {expr} != '' GROUP BY v ORDER BY {order}",
            params,
        ).fetchall()
        return [{"value": r["v"], "count": r["c"]} for r in rows]

    def min_max(facet: str, col: str) -> dict[str, object]:
        where, params = scope_for(facet)
        r = connection.execute(
            f"SELECT MIN(assets.{col}) AS lo, MAX(assets.{col}) AS hi {_FACET_FROM} "
            f"WHERE {where} AND assets.{col} IS NOT NULL",
            params,
        ).fetchone()
        return {"min": r["lo"], "max": r["hi"]}

    # Tags by group: each group's most-used (pinned first), the rest reachable
    # through search_facet_values; a picked tag is always listed, so the row
    # to untick is there even when it has run out. Groups also say how many
    # photos in view carry any tag of theirs (the "any in group" option).
    tag_where, tag_params = scope_for("tag")
    tag_rows = connection.execute(
        f"""
        SELECT t.tag AS v, COUNT(*) AS c, tg.group_id AS group_id, COALESCE(tg.pinned, 0) AS pinned
        FROM asset_tags AS t
        JOIN image_lookup_registry AS registry ON registry.image_asset_id = t.asset_id
        JOIN assets ON assets.asset_id = registry.image_asset_id
        LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id
        LEFT JOIN tags AS tg ON tg.tag = t.tag
        WHERE {tag_where}
        GROUP BY t.tag
        ORDER BY pinned DESC, c DESC, t.tag
        """,
        tag_params,
    ).fetchall()
    picked_tags = {str(v) for v in _values((filters or {}).get("tag"))}
    tags_by_group: dict[str | None, list[dict[str, object]]] = {}
    group_tag_totals: dict[str | None, int] = {}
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
            LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id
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

    # What each photo's location is based on, including "none" — counted over
    # the effective location (the paired RAW's first), like the filter itself.
    source_where, source_params = scope_for("location_source")
    source_rows = connection.execute(
        f"""
        SELECT COALESCE((SELECT loc.source FROM asset_locations loc WHERE loc.asset_id = {_LOCATION_OWNER}), 'none') AS v,
               COUNT(*) AS c
        {_FACET_FROM}
        WHERE {source_where}
        GROUP BY v
        """,
        source_params,
    ).fetchall()
    source_counts = {r["v"]: r["c"] for r in source_rows}

    country_where, country_params = scope_for("country")
    country_rows = connection.execute(
        f"""
        SELECT loc.country_code AS v, COUNT(*) AS c
        {_FACET_FROM}
        JOIN asset_locations AS loc ON loc.asset_id = {_LOCATION_OWNER}
        WHERE {country_where} AND loc.country_code IS NOT NULL AND loc.country_code != ''
        GROUP BY v ORDER BY c DESC, v
        """,
        country_params,
    ).fetchall()

    # With / without a bound RAW file; only once the catalog has any RAW
    # pairing, so a JPEG-only library never sees the option.
    raw_where, raw_params = scope_for("has_raw")
    raw_rows = connection.execute(
        f"""
        SELECT CASE WHEN registry.match_status IN ('auto_bound', 'manual_confirmed') THEN 'true' ELSE 'false' END AS v,
               COUNT(*) AS c
        {_FACET_FROM}
        WHERE {raw_where}
        GROUP BY v
        """,
        raw_params,
    ).fetchall()
    raw_counts = {r["v"]: r["c"] for r in raw_rows}

    # Originals missing from disk / still there, as the last check found
    # them; only while some are missing, so a library in order never sees it.
    missing_where, missing_params = scope_for("missing")
    missing_rows = connection.execute(
        f"""
        SELECT CASE WHEN assets.exists_on_disk = 0 THEN 'true' ELSE 'false' END AS v, COUNT(*) AS c
        {_FACET_FROM}
        WHERE {missing_where}
        GROUP BY v
        """,
        missing_params,
    ).fetchall()
    missing_counts = {r["v"]: r["c"] for r in missing_rows}

    # The yes / no facets the bar asks as checkbox rows (faces, cats and
    # dogs, AI annotation): how many photos in view answer each way, each
    # counted without its own condition. A row with no photo is left out.
    def answers(facet: str, conditions: dict[str, str]) -> list[dict[str, object]]:
        where, params = scope_for(facet)
        sums = ", ".join(f"COALESCE(SUM(CASE WHEN {sql} THEN 1 ELSE 0 END), 0)" for sql in conditions.values())
        row = connection.execute(f"SELECT {sums} {_FACET_FROM} WHERE {where}", params).fetchone()
        return [{"value": value, "count": int(count)} for value, count in zip(conditions, row, strict=True) if count]


    return {
        "location_sources": [{"value": v, "count": source_counts[v]} for v in LOCATION_SOURCES if source_counts.get(v)],
        "has_raw": [{"value": v, "count": raw_counts[v]} for v in ("true", "false") if raw_counts.get(v)] if raw_counts.get("true") else [],
        "missing": [{"value": v, "count": missing_counts[v]} for v in ("true", "false") if missing_counts.get(v)] if missing_counts.get("true") else [],
        # Only once something was found: without a face or an annotation
        # anywhere, "without" would just count every photo.
        "people": answers("people", {"with_faces": PERSON_FACES_SQL, "without_faces": f"NOT {PERSON_FACES_SQL}"}) if connection.execute("SELECT 1 FROM asset_faces WHERE subject = 'person' LIMIT 1").fetchone() else [],
        "pets": answers("pets", {"cat": pet_sql("cat"), "dog": pet_sql("dog")}),
        "annotated": answers("annotated", {"with": ANNOTATION_SQL, "without": f"NOT {ANNOTATION_SQL}"}) if connection.execute("SELECT 1 FROM asset_ai_annotations LIMIT 1").fetchone() else [],
        "countries": [_country_option(r["v"], r["c"]) for r in country_rows],
        # The colour filter takes any colour, so it has no options to count;
        # the bar only needs to know whether any photo has colours yet.
        "colors_analyzed": int(connection.execute("SELECT COUNT(DISTINCT asset_id) FROM asset_colors").fetchone()[0]),
        # The most photographed cities; the rest through search_facet_values.
        "cities": _city_options(connection, *scope_for("city"), like="%", limit=60),
        "cameras": value_counts("camera", "assets.meta_camera_model"),
        "lenses": value_counts("lens", "assets.meta_lens_model"),
        "tags": tag_options,
        # The groups in display order, each with the photos in view that carry
        # any of its tags and how many distinct tags of it are in view.
        "tag_groups": tag_group_options,
        "ungrouped_tag_count": group_tag_totals.get(None, 0),
        # By format family (jpeg, heif, png, mp4, cr3, …): .jpg and .jpeg are
        # one JPEG, .heic and .hif one HEIF. `label` is what to show.
        "extensions": [
            {**row, "label": formats.format_label(row["value"])}
            for row in value_counts("extension", formats.family_sql(_EXTENSION_SQL), "c DESC, v")
        ],
        "iso": min_max("iso", "meta_iso"),
        "aperture": min_max("aperture", "meta_aperture"),
        "focal": min_max("focal", "meta_focal"),
        "shutter": min_max("shutter", "meta_shutter"),
        "capture_time": min_max("capture_time", "meta_capture_time"),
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
        WHERE {where} AND loc.city_en IS NOT NULL AND (loc.city_en LIKE ? OR loc.city_zh LIKE ?)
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
    search: str | None = None,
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
    like = f"%{q}%" if q else "%"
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
            LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id
            LEFT JOIN tags AS tg ON tg.tag = t.tag
            WHERE {where} {group_clause}
              AND (t.tag LIKE ? OR EXISTS (SELECT 1 FROM tag_aliases al WHERE al.tag = t.tag AND al.alias LIKE ?))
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
              AND assets.{col} != '' AND assets.{col} LIKE ?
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
          AND assets.asset_type IN ('image', 'video', 'raw')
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
           AND assets.asset_type IN ('image', 'video', 'raw')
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
    search: str | None = None,
    filters: dict | None = None,
    sort: str | None = None,
    include_descendants: bool = False,
    asset_ids: list[str] | None = None,
    ids_only: bool = False,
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
    return connection.execute(
        f"""
        SELECT
{"            assets.asset_id" if ids_only else _BROWSE_SELECT_COLUMNS}
        FROM assets
        {members_sql}
        JOIN image_lookup_registry AS registry
            ON registry.image_asset_id = assets.asset_id
{_VIEW_JOINS if ids_only else _BROWSE_SHARED_JOINS}
        WHERE assets.asset_type IN ('image', 'video', 'raw')
          {search_clause}
          {facet_clause}
          {only_clause}
        ORDER BY {_collection_order_clause(sort)}
        LIMIT ? OFFSET ?
        """,
        [*members_params, *search_params, *facet_params, *only_params, limit, offset],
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
