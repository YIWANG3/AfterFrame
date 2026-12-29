"""The facet filters: what the filter bar sends, as one registry.

Each facet is declared once. From the declarations come the WHERE fragments
(_facet_clauses), the set of keys a smart collection may save (FACET_KEYS),
and which keys a facet ignores when its own options are counted
(FACET_OWN_KEYS). Adding a filter dimension is adding a declaration here —
it used to mean a new branch in a forty-line if-chain plus three hand-kept
lists elsewhere.

Semantics, the usual ones for faceted search:
  - different facets are AND-combined;
  - several values WITHIN one facet are OR ("FC9113 or FC9184": either
    drone). A facet's value may be a scalar or a list; a scalar is a list of
    one, so filters saved before multi-select read unchanged;
  - tags are the one facet where "all of these" is as natural as "any of
    these" (night AND neon), so `tag_match: "all"` switches it, and
    `tag_match: "by_group"` makes tags of one group alternatives while the
    groups stack ((sunny OR cloudy) AND street); `tag_group` asks for any
    tag of a group at all;
  - `exclude` lists facets whose sense is flipped: "not this camera", "none of
    these tags", "not in this folder". The facet keeps its values;
  - `any_of` is a list of groups, each an ordinary filter dict: a photo must
    match at least one group, on top of everything else. "(A and B) or C" is
    `{"any_of": [{A, B}, {C}]}`. Groups do not nest.

Requires the `assets` alias (and `registry` for nothing here); text search is
not a facet and lives in browse._search_clause.
"""
from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from .. import formats
from .collection_scope import subtree_members_subquery
from .raw_pairs import MERGED_RAW_ID_SQL

Clause = tuple[str, list[object]]

EXCLUDE_KEY = "exclude"
ANY_OF_KEY = "any_of"

# Precision ranks for filters.geo min_precision: keep everything at least as
# precise as the requested level.
_GEO_PRECISION_RANK = {"exact": 3, "locality": 2, "admin1": 1, "country": 0}


def _geo_filter_clause(geo: object) -> tuple[str, list[object]] | None:
    """WHERE fragment for filters.geo.

    bounds mode keeps the photos whose map marker is inside the viewport: the
    location's point, not its box. A city-level AI guess is drawn at the city
    centre while its box spans ±0.15°, so matching the box listed photos for
    a viewport over the next town that showed no marker for them. When the
    viewport crosses the antimeridian (west > east) the longitude test is
    split into two ranges. place mode (Phase 2 UI) matches place_id.

    Matches against the asset's EFFECTIVE location: the paired RAW's
    (registry.raw_asset_id) first, or — only when no paired RAW has one — the
    image's own row. RAW is the authoritative capture metadata; same order as
    list_map_points and the Inspector's rawMeta-first GPS display. (Phase 3
    note: a future 'manual' source on the image row must win over RAW exif.)
    """
    if not isinstance(geo, dict):
        return None

    extra_conditions = ""
    extra_params: list[object] = []
    for source, included in (("exif", geo.get("include_exif", True)),
                             ("ai", geo.get("include_ai", True))):
        if not included:
            extra_conditions += " AND loc.source != ?"
            extra_params.append(source)
    min_precision = geo.get("min_precision")
    if min_precision in _GEO_PRECISION_RANK:
        allowed = sorted(
            name for name, rank in _GEO_PRECISION_RANK.items()
            if rank >= _GEO_PRECISION_RANK[min_precision]
        )
        placeholders = ", ".join("?" for _ in allowed)
        extra_conditions += f" AND loc.precision_level IN ({placeholders})"
        extra_params.extend(allowed)

    if geo.get("mode") == "place":
        place_id = geo.get("place_id")
        if not place_id:
            return None
        location_conditions = "loc.place_id = ?" + extra_conditions
        location_params: list[object] = [place_id, *extra_params]
    elif geo.get("mode") == "bounds":
        try:
            west = float(geo["west"])
            south = float(geo["south"])
            east = float(geo["east"])
            north = float(geo["north"])
        except (KeyError, TypeError, ValueError):
            return None
        if west <= east:
            longitude_test = "loc.longitude BETWEEN ? AND ?"
        else:
            # Viewport crosses the antimeridian: split the longitude test in two.
            longitude_test = "(loc.longitude >= ? OR loc.longitude <= ?)"
        location_conditions = f"loc.latitude BETWEEN ? AND ? AND {longitude_test}" + extra_conditions
        location_params = [south, north, west, east, *extra_params]
    else:
        return None

    clause = f"""(
        EXISTS (
            SELECT 1 FROM image_lookup_registry reg
            JOIN asset_locations loc ON loc.asset_id = reg.raw_asset_id
            WHERE reg.image_asset_id = assets.asset_id AND {location_conditions}
        )
        OR (
            NOT EXISTS (
                SELECT 1 FROM image_lookup_registry reg2
                JOIN asset_locations raw_loc ON raw_loc.asset_id = reg2.raw_asset_id
                WHERE reg2.image_asset_id = assets.asset_id
            )
            AND EXISTS (
                SELECT 1 FROM asset_locations loc
                WHERE loc.asset_id = assets.asset_id AND {location_conditions}
            )
        )
    )"""
    return clause, [*location_params, *location_params]




def _values(raw: object) -> list[object]:
    """A facet value as a list: scalar → [scalar], empties dropped."""
    items = raw if isinstance(raw, (list, tuple)) else [raw]
    return [item for item in items if item is not None and item != ""]


def _in(expr: str, values: Sequence[object]) -> Clause:
    if len(values) == 1:
        return f"{expr} = ?", [values[0]]
    return f"{expr} IN ({', '.join('?' for _ in values)})", list(values)


@dataclass(frozen=True)
class Facet:
    name: str
    keys: tuple[str, ...]
    clauses: Callable[[dict], list[Clause]]
    # Keys that merely tune another key (tag_match) are not conditions by
    # themselves: alone they must produce no clause.
    modifiers: tuple[str, ...] = field(default=())


def _column_facet(name: str, column: str) -> Facet:
    """Exact match on an assets column; several values are OR."""
    def clauses(filters: dict) -> list[Clause]:
        values = _values(filters.get(name))
        return [_in(f"assets.{column}", values)] if values else []
    return Facet(name, (name,), clauses)


def _range_facet(name: str, column: str) -> Facet:
    lo_key, hi_key = f"{name}_min", f"{name}_max"

    def clauses(filters: dict) -> list[Clause]:
        out: list[Clause] = []
        if filters.get(lo_key) is not None:
            out.append((f"assets.{column} >= ?", [filters[lo_key]]))
        if filters.get(hi_key) is not None:
            out.append((f"assets.{column} <= ?", [filters[hi_key]]))
        return out
    return Facet(name, (lo_key, hi_key), clauses)


def _capture_time(filters: dict) -> list[Clause]:
    out: list[Clause] = []
    if filters.get("date_from"):
        out.append(("date(assets.meta_capture_time) >= date(?)", [filters["date_from"]]))
    if filters.get("date_to"):
        out.append(("date(assets.meta_capture_time) <= date(?)", [filters["date_to"]]))
    # Relative to today, so a saved filter keeps moving with the calendar.
    within_days = filters.get("date_within_days")
    if within_days is not None and int(within_days) > 0:
        out.append(("date(assets.meta_capture_time) >= date('now', ?)", [f"-{int(within_days)} days"]))
    return out


def _rating(filters: dict) -> list[Clause]:
    out: list[Clause] = []
    if filters.get("rating_min") is not None:
        out.append(("assets.app_rating >= ?", [filters["rating_min"]]))
    # No rating is stored as NULL or 0; both are 0 stars, so `rating_max: 0`
    # means "unrated" and "at most 3" includes the unrated.
    if filters.get("rating_max") is not None:
        out.append(("COALESCE(assets.app_rating, 0) <= ?", [filters["rating_max"]]))
    return out


_FLAG_SQL = {
    "pick": "assets.app_flag = 1",
    "reject": "assets.app_flag = -1",
    # Never flagged is NULL, a cleared flag 0: both are "no flag".
    "none": "COALESCE(assets.app_flag, 0) = 0",
}


def _flag(filters: dict) -> list[Clause]:
    picked = [_FLAG_SQL[v] for v in _values(filters.get("flag")) if v in _FLAG_SQL]
    return [("(" + " OR ".join(picked) + ")", [])] if picked else []


# How the photo shows (assets.display_shape, read off its thumbnail); until
# that's known, its stored size — which misreads a camera's upright shots
# (landscape pixels with a "rotate 90°" tag), hence the shape first.
_SHOWN_SHAPE = (
    "COALESCE(NULLIF(assets.display_shape, ''), CASE"
    " WHEN assets.meta_height > assets.meta_width THEN 'portrait'"
    " WHEN assets.meta_width > assets.meta_height THEN 'landscape'"
    " WHEN assets.meta_width = assets.meta_height AND assets.meta_width IS NOT NULL THEN 'square'"
    " END)"
)
_ORIENTATIONS = ("portrait", "landscape", "square")


def _orientation(filters: dict) -> list[Clause]:
    picked = [v for v in _values(filters.get("orientation")) if v in _ORIENTATIONS]
    return [_in(_SHOWN_SHAPE, picked)] if picked else []


# Reuse the orientation filter's source of truth. Width and height in
# metadata are stored pixels. A portrait thumbnail can tell us they need
# swapping, but its own (rounded, scaled) dimensions would lose precision.
_SHOWN_WIDTH = (
    "CASE assets.display_shape"
    " WHEN 'portrait' THEN MIN(assets.meta_width, assets.meta_height)"
    " WHEN 'landscape' THEN MAX(assets.meta_width, assets.meta_height)"
    " ELSE assets.meta_width END"
)
_SHOWN_HEIGHT = (
    "CASE assets.display_shape"
    " WHEN 'portrait' THEN MAX(assets.meta_width, assets.meta_height)"
    " WHEN 'landscape' THEN MIN(assets.meta_width, assets.meta_height)"
    " ELSE assets.meta_height END"
)
_KNOWN_PIXELS: Clause = (
    "typeof(assets.meta_width) = 'integer' AND assets.meta_width > 0"
    " AND typeof(assets.meta_height) = 'integer' AND assets.meta_height > 0", []
)


def _size_range(filters: dict, name: str, expr: str) -> list[Clause]:
    low, high = filters.get(f"{name}_min"), filters.get(f"{name}_max")
    minimum = 0 if name == "file_size" else 1
    for value in (low, high):
        if value is not None and (type(value) is not int or not minimum <= value < 2**53):
            raise ValueError(f"Invalid {name} bound")
    if low is not None and high is not None and low > high:
        raise ValueError(f"Reversed {name} bounds")
    out: list[Clause] = []
    if low is not None:
        out.append((f"{expr} >= ?", [low]))
    if high is not None:
        out.append((f"{expr} <= ?", [high]))
    return out


def _dimensions(filters: dict) -> list[Clause]:
    bounds = _size_range(filters, "width", _SHOWN_WIDTH) + _size_range(filters, "height", _SHOWN_HEIGHT)
    return [_KNOWN_PIXELS, *bounds] if bounds else []


def _file_size(filters: dict) -> list[Clause]:
    return _size_range(filters, "file_size", "assets.file_size")


def _aspect_ratio(filters: dict) -> list[Clause]:
    # A 3:2 camera often delivers e.g. 6048 x 4024. Allow 1% on
    # either side of the requested ratio, without rounding the pixels.
    options: list[str] = []
    params: list[object] = []
    for value in _values(filters.get("aspect_ratio")):
        if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,5}:[1-9][0-9]{0,5}", value):
            raise ValueError("Expected a positive width:height ratio")
        w, h = map(int, value.split(":"))
        options.append(f"ABS(({_SHOWN_WIDTH}) * ? - ({_SHOWN_HEIGHT}) * ?) * 100 <= ({_SHOWN_HEIGHT}) * ?")
        params.extend((h, w, w))
    return [_KNOWN_PIXELS, ("(" + " OR ".join(options) + ")", params)] if options else []


def _asset_type(filters: dict) -> list[Clause]:
    values = [v for v in _values(filters.get("asset_type")) if v in ("image", "video", "raw", "audio")]
    return [_in("assets.asset_type", values)] if values else []


def _extension(filters: dict) -> list[Clause]:
    # File format, as a registry family ("jpeg", "heif", "cr3": what the bar
    # offers and counts) or one extension ("jpg", as rules saved before the
    # families, or by an agent, say). A family stands for all its extensions.
    # The stored extension keeps a leading dot, so trim it for the compare.
    values = sorted({ext for v in _values(filters.get("extension")) for ext in formats.filter_extensions(v)})
    return [_in("LOWER(TRIM(assets.extension, '.'))", values)] if values else []


def _tag(filters: dict) -> list[Clause]:
    values = _values(filters.get("tag"))
    if not values:
        return []
    exists = "EXISTS (SELECT 1 FROM asset_tags t WHERE t.asset_id = assets.asset_id AND {cond})"
    match = filters.get("tag_match")
    if match == "all":
        # Every tag must be present: one EXISTS per tag, AND-combined.
        return [(exists.format(cond="t.tag = ?"), [value]) for value in values]
    if match == "by_group":
        # Tags of one group are alternatives (sunny OR cloudy); groups stack
        # (AND street). An ungrouped tag is a condition of its own. The
        # grouping is read from `tags` at query time: one EXISTS per bucket.
        return _tag_buckets(values)
    cond, params = _in("t.tag", values)
    return [(exists.format(cond=cond), params)]


def _tag_buckets(values: Sequence[object]) -> list[Clause]:
    """`by_group`: for every picked tag, the photo must carry SOME picked tag
    of the same bucket (its tags.group_id, or itself when ungrouped). Tags of
    one bucket produce identical clauses, which AND together harmlessly, so
    the buckets need not be known here: no connection, like every facet."""
    picked = ", ".join("?" for _ in values)
    clause = (
        "EXISTS (SELECT 1 FROM asset_tags t LEFT JOIN tags tg ON tg.tag = t.tag "
        f"WHERE t.asset_id = assets.asset_id AND t.tag IN ({picked}) "
        "AND COALESCE(tg.group_id, 'tag:' || t.tag) = "
        "COALESCE((SELECT pg.group_id FROM tags pg WHERE pg.tag = ?), 'tag:' || ?))"
    )
    return [(clause, [*values, value, value]) for value in values]


def _tag_group(filters: dict) -> list[Clause]:
    """Photos with at least one tag in the group(s); `exclude` makes it none."""
    values = [str(v) for v in _values(filters.get("tag_group"))]
    if not values:
        return []
    cond, params = _in("tags.group_id", values)
    return [(
        "EXISTS (SELECT 1 FROM asset_tags t JOIN tags ON tags.tag = t.tag "
        f"WHERE t.asset_id = assets.asset_id AND {cond})",
        params,
    )]


# A face the people model found, a cat or a dog the pet model found, an AI
# annotation: the conditions behind the yes / no facets, shared with the
# counts the bar shows beside them (browse.get_facet_values).
PERSON_FACES_SQL = "EXISTS (SELECT 1 FROM asset_faces AS face WHERE face.asset_id = assets.asset_id AND face.subject = 'person')"
ANNOTATION_SQL = "EXISTS (SELECT 1 FROM asset_ai_annotations AS ann WHERE ann.asset_id = assets.asset_id)"


def pet_sql(subject: str) -> str:
    """A cat or a dog (`subject`, trusted: "cat" or "dog") on the photo."""
    return f"EXISTS (SELECT 1 FROM asset_faces AS pet WHERE pet.asset_id = assets.asset_id AND pet.subject = '{subject}')"


def _people(filters: dict) -> list[Clause]:
    wanted = set(_values(filters.get("people"))) & {"with_faces", "without_faces"}
    if wanted == {"with_faces"}:
        return [(PERSON_FACES_SQL, [])]
    if wanted == {"without_faces"}:
        return [(f"NOT {PERSON_FACES_SQL}", [])]
    return []  # none given, or both: no condition


_PET_VALUES = {"any": ("cat", "dog"), "cat": ("cat",), "dog": ("dog",)}


def _pets(filters: dict) -> list[Clause]:
    """Photos with a cat or dog the pet model found (any / cat / dog), or
    none. Detection alone: the animal needn't be in a group or named."""
    values = [str(value) for value in _values(filters.get("pets"))]
    if values == ["none"]:
        return [("NOT EXISTS (SELECT 1 FROM asset_faces AS pet WHERE pet.asset_id = assets.asset_id AND pet.subject IN ('cat', 'dog'))", [])]
    # Several picked (the bar's "Cats" and "Dogs") are any of them.
    subjects = sorted({subject for value in values for subject in _PET_VALUES.get(value, ())})
    if not subjects:
        return []
    cond, params = _in("pet.subject", list(subjects))
    return [(f"EXISTS (SELECT 1 FROM asset_faces AS pet WHERE pet.asset_id = assets.asset_id AND {cond})", params)]


def _annotated(filters: dict) -> list[Clause]:
    wanted = set(_values(filters.get("annotated"))) & {"with", "without"}
    if wanted == {"with"}:
        return [(ANNOTATION_SQL, [])]
    if wanted == {"without"}:
        return [(f"NOT {ANNOTATION_SQL}", [])]
    return []  # none given, or both: no condition


# A photo with its RAW file bound to it: the export Add RAW Sources matched
# (or one confirmed by hand), or the JPG of a merged RAW+JPG pair. The sidebar used to offer this as a place of its own
# ("With Raw", status "matched"); now it is a condition like any other.
_HAS_RAW = (
    "(EXISTS (SELECT 1 FROM image_lookup_registry AS reg WHERE reg.image_asset_id = assets.asset_id"
    " AND reg.match_status IN ('auto_bound', 'manual_confirmed'))"
    f" OR {MERGED_RAW_ID_SQL} IS NOT NULL)"
)
_TRUE_WORDS = {"true", "yes", "1", "with"}
_FALSE_WORDS = {"false", "no", "0", "without"}


def has_raw_value(raw: object) -> bool | None:
    """A yes/no facet's value (has_raw, missing) as a bool: true / false, 1 / 0, "yes" / "no", "with" / "without"; anything else is no condition."""
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return bool(raw)
    word = str(raw).strip().lower()
    if word in _TRUE_WORDS:
        return True
    if word in _FALSE_WORDS:
        return False
    return None


def _has_raw(filters: dict) -> list[Clause]:
    values = _values(filters.get("has_raw"))
    wanted = {has_raw_value(value) for value in values} - {None}
    if len(wanted) != 1:  # none given, or both: no condition
        return []
    return [(_HAS_RAW if True in wanted else f"NOT {_HAS_RAW}", [])]


# The original file is gone from disk (moved or deleted in Finder), as the
# last check found it: assets.exists_on_disk, kept by File ▸ Verify Files, the
# folder watcher, and a browse that asks for this facet (the sidecar checks
# the whole library before its first page, cli._cmd_browse_images). It used to
# be a place of its own ("Missing Originals", status "missing", which agents
# still have).
_MISSING = "assets.exists_on_disk = 0"


def _missing(filters: dict) -> list[Clause]:
    values = _values(filters.get("missing"))
    wanted = {has_raw_value(value) for value in values} - {None}
    if len(wanted) != 1:  # none given, or both: no condition
        return []
    return [(_MISSING if True in wanted else f"NOT {_MISSING}", [])]


def names_facet(filters: dict | None, name: str) -> bool:
    """Whether a filter dict, or one of its any_of groups, sets this facet."""
    if not isinstance(filters, dict):
        return False
    facet = next(facet for facet in FACETS if facet.name == name)
    if facet.clauses(filters):
        return True
    groups = filters.get(ANY_OF_KEY)
    return isinstance(groups, list) and any(names_facet(group, name) for group in groups)


def _person_group(filters: dict) -> list[Clause]:
    values = _values(filters.get("person_group"))
    if not values:
        return []
    # Build the people's asset set once. A correlated EXISTS lets SQLite choose
    # group_id first for *every* gallery row, repeatedly walking all faces in a
    # large group (library size × group size). IN also dedupes multiple faces
    # in one photo without changing pagination semantics.
    cond, params = _in("membership.group_id", values)
    return [(
        f"""assets.asset_id IN (
                SELECT face.asset_id
                FROM person_group_faces AS membership
                JOIN asset_faces AS face ON face.face_id = membership.face_id
                WHERE {cond}
                  AND membership.membership_state != 'rejected'
            )""",
        params,
    )]


def _in_collection(filters: dict) -> list[Clause]:
    # Membership of a folder as a condition, so a smart collection can be saved
    # from inside one ("the five-star photos of this trip"). With
    # in_collection_descendants the folders under it count too, as the
    # folder's own view does when it shows its subfolders.
    values = _values(filters.get("in_collection"))
    if not values:
        return []
    if filters.get("in_collection_descendants") in (True, 1, "1", "true"):
        return [subtree_members_subquery([str(value) for value in values])]
    cond, params = _in("collection_id", values)
    return [(f"assets.asset_id IN (SELECT asset_id FROM collection_items WHERE {cond})", params)]


def _in_folder(filters: dict) -> list[Clause]:
    # A folder on disk as a place (db/folders.py): the photos under that
    # directory, or only right in it. Not savable into a smart collection
    # (smart_rules), which never follows the disk.
    path = str(filters.get("in_folder") or "").strip()
    if not path:
        return []
    from .folders import folder_clause

    descendants = filters.get("in_folder_descendants") not in (False, 0, "0", "false")
    return [folder_clause(path, descendants)]


# The asset whose location row counts for a photo: the paired RAW's when it has
# one, else the photo's own (the same RAW-first rule as _geo_filter_clause, the
# map and the Inspector).
_LOCATION_OWNER = """COALESCE(
    (SELECT reg.raw_asset_id FROM image_lookup_registry reg
     JOIN asset_locations raw_loc ON raw_loc.asset_id = reg.raw_asset_id
     WHERE reg.image_asset_id = assets.asset_id LIMIT 1),
    assets.asset_id)"""

# What the location is based on. "none" is the useful one: the photos that
# still need a place.
LOCATION_SOURCES = ("exif", "ai", "manual", "none")


def _location_source(filters: dict) -> list[Clause]:
    values = [v for v in _values(filters.get("location_source")) if v in LOCATION_SOURCES]
    if not values:
        return []
    located = f"EXISTS (SELECT 1 FROM asset_locations loc WHERE loc.asset_id = {_LOCATION_OWNER}" + "{cond})"
    parts: list[str] = []
    params: list[object] = []
    sources = [v for v in values if v != "none"]
    if sources:
        cond, cond_params = _in("loc.source", sources)
        parts.append(located.format(cond=f" AND {cond}"))
        params.extend(cond_params)
    if "none" in values:
        parts.append("NOT " + located.format(cond=""))
    return [("(" + " OR ".join(parts) + ")", params)]


def _color_swatches(filters: dict) -> Clause | None:
    """Which of a photo's swatches (`c`) are one of the asked colours: within a
    Lab distance of any of them."""
    from ..colors import DEFAULT_TOLERANCE, MATCH_MIN_SHARE, TOLERANCES, lab_of, parse_hex

    targets = [rgb for rgb in (parse_hex(v) for v in _values(filters.get("color"))) if rgb is not None]
    if not targets:
        return None
    radius = TOLERANCES.get(str(filters.get("color_tolerance") or DEFAULT_TOLERANCE), TOLERANCES[DEFAULT_TOLERANCE])
    parts: list[str] = []
    params: list[object] = []
    for rgb in targets:
        lab_l, lab_a, lab_b = lab_of(*rgb)
        parts.append("((c.l - ?) * (c.l - ?) + (c.a - ?) * (c.a - ?) + (c.b - ?) * (c.b - ?)) <= ?")
        params.extend([lab_l, lab_l, lab_a, lab_a, lab_b, lab_b, radius * radius])
    return (
        f"FROM asset_colors c WHERE c.asset_id = assets.asset_id AND c.share >= {MATCH_MIN_SHARE} "
        f"AND ({' OR '.join(parts)})",
        params,
    )


def _color(filters: dict) -> list[Clause]:
    """Photos that have a swatch near any asked colour. `color` is one hex or a
    list (any of them); `color_tolerance` names how far is still the same
    colour. `color_share_min` (0 to 1) asks for more than a swatch: the
    matching ones together cover that much of the picture."""
    swatches = _color_swatches(filters)
    if swatches is None:
        return []
    source, params = swatches
    least = _share(filters.get("color_share_min"))
    if least <= 0:
        return [(f"EXISTS (SELECT 1 {source})", params)]
    return [(f"(SELECT TOTAL(c.share) {source}) >= ?", [*params, least])]


def _share(raw: object) -> float:
    """A share of the picture, 0 to 1; anything else asks for nothing."""
    try:
        value = float(raw)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0.0
    return min(value, 1.0) if value > 0 else 0.0


def color_share_column(filters: dict | None) -> Clause:
    """How much of each photo the asked colours cover, as one more SELECT
    column. Nothing while no colour is asked for, or "not this colour" is."""
    if not filters or "color" in {str(name) for name in _values(filters.get(EXCLUDE_KEY))}:
        return "", []
    swatches = _color_swatches(filters)
    if swatches is None:
        return "", []
    source, params = swatches
    return f", (SELECT TOTAL(c.share) {source}) AS color_share", params


def _place_facet(name: str, column: str, *, upper: bool = False) -> Facet:
    """Country / city of the effective location. The values are the
    gazetteer's canonical ones (ISO code, English city name), filled from the
    coordinates when a location is written, so GPS, AI and manual locations
    all land on the same options."""

    def clauses(filters: dict) -> list[Clause]:
        values = [str(v).strip() for v in _values(filters.get(name)) if str(v).strip()]
        if not values:
            return []
        cond, params = _in(f"loc.{column}", [v.upper() if upper else v for v in values])
        return [(f"EXISTS (SELECT 1 FROM asset_locations loc WHERE loc.asset_id = {_LOCATION_OWNER} AND {cond})", params)]

    return Facet(name, (name,), clauses)


# Keep OCR independent of external annotations. Only text read from the
# current source belongs to a search, even after an in-place replacement.
LOCAL_TEXT_SQL = """(SELECT lt.text FROM asset_local_text lt
    WHERE lt.asset_id = assets.asset_id AND lt.fingerprint = assets.fingerprint
      AND lt.file_size = assets.file_size AND lt.modified_time = assets.modified_time)"""


def _contains_facet(name: str, *expressions: str) -> Facet:
    """Case-insensitive "contains" on one text field. The search box matches
    seven fields at once (a camera name hits as readily as a caption); these
    match exactly one, and can be saved into a smart collection as such."""
    def clauses(filters: dict) -> list[Clause]:
        text = str(filters.get(name) or "").strip()
        if not text:
            return []
        escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        match = " OR ".join(f"{expr} LIKE ? ESCAPE '\\'" for expr in expressions)
        return [(f"({match})", [f"%{escaped}%"] * len(expressions))]
    return Facet(name, (name,), clauses)


# A client's picks, as "Find by List…" reads them: more keywords than this is
# not a list of picks, and each one costs two LIKEs a row.
NAME_KEYWORD_LIMIT = 500


def _name_contains(filters: dict) -> list[Clause]:
    """Photos whose file name holds any of these keywords: the photo's own
    name, or its RAW's ("1723" finds B0001723.3FR and the JPEG paired with
    it). The name only — not the folders on disk, as path_contains reads.
    The same match browse.find_by_keywords counts per keyword."""
    seen: dict[str, str] = {}
    for value in _values(filters.get("name_contains")):
        text = str(value).strip()
        if text:
            seen.setdefault(text.casefold(), text)
    keywords = list(seen.values())[:NAME_KEYWORD_LIMIT]
    if not keywords:
        return []
    patterns = ["%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for text in keywords]
    own = " OR ".join("assets.stem LIKE ? ESCAPE '\\'" for _ in patterns)
    raw = " OR ".join("raw.stem LIKE ? ESCAPE '\\'" for _ in patterns)
    return [(
        f"(({own}) OR EXISTS (SELECT 1 FROM image_lookup_registry reg JOIN assets raw ON raw.asset_id = reg.raw_asset_id "
        f"WHERE reg.image_asset_id = assets.asset_id AND ({raw})))",
        [*patterns, *patterns],
    )]


def _geo(filters: dict) -> list[Clause]:
    clause = _geo_filter_clause(filters.get("geo"))
    return [clause] if clause is not None else []


FACETS: tuple[Facet, ...] = (
    _column_facet("camera", "meta_camera_model"),
    _column_facet("lens", "meta_lens_model"),
    _range_facet("iso", "meta_iso"),
    _range_facet("aperture", "meta_aperture"),
    _range_facet("focal", "meta_focal"),
    _range_facet("shutter", "meta_shutter"),
    Facet("capture_time", ("date_from", "date_to", "date_within_days"), _capture_time),
    Facet("rating", ("rating_min", "rating_max"), _rating),
    Facet("flag", ("flag",), _flag),
    Facet("orientation", ("orientation",), _orientation),
    Facet("dimensions", ("width_min", "width_max", "height_min", "height_max"), _dimensions),
    Facet("aspect_ratio", ("aspect_ratio",), _aspect_ratio),
    Facet("file_size", ("file_size_min", "file_size_max"), _file_size),
    Facet("asset_type", ("asset_type",), _asset_type),
    Facet("tag", ("tag", "tag_match"), _tag, modifiers=("tag_match",)),
    Facet("tag_group", ("tag_group",), _tag_group),
    Facet("extension", ("extension",), _extension),
    Facet("people", ("people",), _people),
    Facet("pets", ("pets",), _pets),
    Facet("annotated", ("annotated",), _annotated),
    Facet("has_raw", ("has_raw",), _has_raw),
    Facet("missing", ("missing",), _missing),
    Facet("person_group", ("person_group",), _person_group),
    Facet("location_source", ("location_source",), _location_source),
    _place_facet("country", "country_code", upper=True),
    _place_facet("city", "city_en"),
    Facet("color", ("color", "color_tolerance", "color_share_min"), _color, modifiers=("color_tolerance", "color_share_min")),
    # The description as shown: the user's, else the AI's caption.
    _contains_facet("caption_contains", "CASE WHEN assets.user_description IS NOT NULL THEN assets.user_description ELSE (SELECT ann.caption FROM asset_ai_annotations ann WHERE ann.asset_id = assets.asset_id) END"),
    _contains_facet("ocr_contains", "(SELECT ann.detected_text FROM asset_ai_annotations ann WHERE ann.asset_id = assets.asset_id)", LOCAL_TEXT_SQL),
    _contains_facet("path_contains", "(SELECT reg.image_path FROM image_lookup_registry reg WHERE reg.image_asset_id = assets.asset_id LIMIT 1)"),
    Facet("name_contains", ("name_contains",), _name_contains),
    Facet("geo", ("geo",), _geo),
    Facet("in_collection", ("in_collection", "in_collection_descendants"), _in_collection, modifiers=("in_collection_descendants",)),
    Facet("in_folder", ("in_folder", "in_folder_descendants"), _in_folder, modifiers=("in_folder_descendants",)),
)

FACET_NAMES = frozenset(facet.name for facet in FACETS)
# Every key a filter dict may carry. Smart collection rules are validated
# against this, so a saved filter can never name something browse ignores.
FACET_KEYS = frozenset(key for facet in FACETS for key in facet.keys) | {EXCLUDE_KEY, ANY_OF_KEY}
# Keys that only tune another key; never a condition alone.
FACET_MODIFIER_KEYS = frozenset(key for facet in FACETS for key in facet.modifiers) | {EXCLUDE_KEY}
# Counting a facet's options ignores its own keys — with PNG picked, JPG must
# still say how many JPGs there are, or the dropdown could never switch value.
FACET_OWN_KEYS: dict[str, frozenset[str]] = {facet.name: frozenset(facet.keys) for facet in FACETS}


def _conditions(filters: dict) -> tuple[list[str], list[object]]:
    """One filter dict's conditions, each a standalone fragment, and their
    params in the same order. `any_of` is not read here."""
    excluded = {str(name) for name in _values(filters.get(EXCLUDE_KEY))}
    conditions: list[str] = []
    params: list[object] = []
    for facet in FACETS:
        facet_clauses = facet.clauses(filters)
        if not facet_clauses:
            continue
        if facet.name in excluded:
            # NOT NULL is NULL: a photo with no camera recorded must still be
            # "not this camera", so an unknown reads as no match, then flips.
            combined = " AND ".join(f"({clause})" for clause, _ in facet_clauses)
            conditions.append(f"NOT IFNULL(({combined}), 0)")
        else:
            conditions.extend(clause for clause, _ in facet_clauses)
        for _, clause_params in facet_clauses:
            params.extend(clause_params)
    return conditions, params


def filter_groups(filters: dict | None) -> list[dict]:
    """The `any_of` groups that hold a condition. An empty group would match
    every photo and make the whole "or" vacuous; it is ignored instead, the
    same way an empty facet is."""
    groups = (filters or {}).get(ANY_OF_KEY)
    if not isinstance(groups, list):
        return []
    return [group for group in groups if isinstance(group, dict) and _conditions(group)[0]]


def _facet_clauses(filters: dict | None) -> Clause:
    """AND-combined WHERE fragment ("AND a AND b …") + params for a filter
    dict. Unknown and empty keys are ignored."""
    if not filters:
        return "", []
    conditions, params = _conditions(filters)
    alternatives: list[str] = []
    for group in filter_groups(filters):
        group_conditions, group_params = _conditions(group)
        alternatives.append("(" + " AND ".join(group_conditions) + ")")
        params.extend(group_params)
    if alternatives:
        conditions.append("(" + " OR ".join(alternatives) + ")")
    if not conditions:
        return "", []
    return "AND " + " AND ".join(conditions), params
