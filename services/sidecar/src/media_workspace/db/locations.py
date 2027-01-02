"""Normalized asset locations for the map: asset_locations + its R*Tree.

The two tables are kept in sync by this module inside the caller's
transaction — no triggers. One effective location per asset; source priority
(manual > exif > ai) is enforced here, not in the schema.
"""
from __future__ import annotations

import json
import sqlite3

from ..geo_resolver import RESOLVER_VERSION as GEO_RESOLVER_VERSION
from ..geo_resolver import load_gazetteer, resolve_location
from .browse import _base_clause, _search_clause, _status_clause
from .capture_time import shot_here
from .collection_scope import members_subquery, scope_collection_ids
from .facets import _GEO_PRECISION_RANK, _facet_clauses


def _valid_coordinates(latitude: object, longitude: object) -> tuple[float, float] | None:
    try:
        lat = float(latitude)  # type: ignore[arg-type]
        lon = float(longitude)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    if lat == 0.0 and lon == 0.0:
        return None  # EXIF "no fix" junk value
    return lat, lon


_PLACE_COLUMNS = ("country_code", "city_key", "city_en", "city_zh")
# Bump when the place data or the lookup changes: every catalog then redoes
# its country/city fields on the next open (init_db), the way the schema 9
# upgrade filled them the first time.
PLACE_DATA_VERSION = "ne50-1+gazetteer-1"
# An AI row placed at a region's or a country's centroid says nothing about
# which city the photo was taken in.
_CITY_PRECISIONS = ("exact", "locality")


def place_fields(latitude: float, longitude: float, precision_level: str | None = "exact") -> dict[str, str | None]:
    """Canonical country + city for a coordinate, from the offline gazetteer.

    These are what the Country and City filters match on: an ISO code and the
    gazetteer's own city (its id, English name, Simplified Chinese name), so
    "NYC" typed by a model and a GPS fix in Manhattan land on the same option.
    All None when the gazetteer is unavailable or nothing is near."""
    from ..discover import load_reverse_geocoder
    from ..geo_resolver import simplified

    empty: dict[str, str | None] = dict.fromkeys(_PLACE_COLUMNS)
    geocoder = load_reverse_geocoder()
    if geocoder is None:
        return empty
    place = geocoder.lookup(latitude, longitude)
    if place is None:
        return empty
    fields = {**empty, "country_code": place.get("country_iso")}
    if place.get("tier") == "locality" and (precision_level or "exact") in _CITY_PRECISIONS:
        fields.update(
            city_key=place["key"],
            city_en=place["en"],
            city_zh=simplified(place["zh"]),
        )
    return fields


def _country_for(row: sqlite3.Row | tuple, fields: dict[str, str | None]) -> str | None:
    """An AI row's country came from what the model said about the picture,
    which is better evidence than its coordinates (a point at a country's
    centroid, or in Rome for Vatican City). Coordinates decide otherwise."""
    source, existing = row[-2], row[-1]
    if source == "ai" and existing:
        return existing
    return fields["country_code"]


def _city_picked(source: str, place_id: str | None) -> dict[str, str | None]:
    """The city the user put the photo in by name is its city, whatever
    bigger one its coordinates are next to."""
    if source != "manual" or not place_id:
        return {}
    from ..place_search import city_fields

    return city_fields(place_id) or {}


def _write_place_fields(connection: sqlite3.Connection, location_id: int) -> None:
    """Fill country/city for one row from its coordinates."""
    row = connection.execute(
        "SELECT latitude, longitude, precision_level, place_id, source, country_code FROM asset_locations WHERE location_id = ?",
        (location_id,),
    ).fetchone()
    if row is None:
        return
    fields = {**place_fields(float(row[0]), float(row[1]), row[2]), **_city_picked(row[4], row[3])}
    connection.execute(
        "UPDATE asset_locations SET country_code = ?, city_key = ?, city_en = ?, city_zh = ? WHERE location_id = ?",
        (_country_for(row, fields), fields["city_key"], fields["city_en"], fields["city_zh"], location_id),
    )


def backfill_place_fields(connection: sqlite3.Connection) -> int:
    """Redo country/city on every location row from the current place data.
    Returns how many rows were looked at; does nothing when the gazetteer
    is unavailable."""
    from ..discover import load_reverse_geocoder

    if load_reverse_geocoder() is None:
        return 0
    cache: dict[tuple[float, float, str], dict[str, str | None]] = {}
    rows = connection.execute(
        "SELECT location_id, latitude, longitude, precision_level, place_id, source, country_code FROM asset_locations"
    ).fetchall()
    for row in rows:
        precision = row[3] or "exact"
        key = (round(float(row[1]), 3), round(float(row[2]), 3), precision)
        fields = cache.get(key)
        if fields is None:
            fields = cache[key] = place_fields(key[0], key[1], precision)
        fields = {**fields, **_city_picked(row[5], row[4])}
        connection.execute(
            "UPDATE asset_locations SET country_code = ?, city_key = ?, city_en = ?, city_zh = ? WHERE location_id = ?",
            (_country_for(row, fields), fields["city_key"], fields["city_en"], fields["city_zh"], row[0]),
        )
    return len(rows)


def refresh_place_fields(connection: sqlite3.Connection) -> bool:
    """Part of opening a catalog: when the place data is newer than what the
    catalog was filled with, redo every row. Returns True when it did."""
    from ..discover import load_reverse_geocoder

    row = connection.execute("SELECT place_data_version FROM catalog_info WHERE catalog_id = 1").fetchone()
    if row is not None and row[0] == PLACE_DATA_VERSION:
        return False
    # No locations to redo, as in every new catalog: mark the data current
    # without loading it (seconds on a slow PC). Locations added later are
    # placed with the data of their day as they come in.
    if connection.execute("SELECT 1 FROM asset_locations LIMIT 1").fetchone() is None:
        connection.execute("UPDATE catalog_info SET place_data_version = ? WHERE catalog_id = 1", (PLACE_DATA_VERSION,))
        return False
    if load_reverse_geocoder() is None:
        return False  # keep the old fields; try again when the data is there
    backfill_place_fields(connection)
    connection.execute("UPDATE catalog_info SET place_data_version = ? WHERE catalog_id = 1", (PLACE_DATA_VERSION,))
    return True


def upsert_asset_location_from_metadata(
    connection: sqlite3.Connection,
    asset_id: str,
    metadata: dict,
    *,
    commit: bool = False,
) -> None:
    """Sync the exif-source location with the GPS in an asset's metadata dict.

    Called from the asset upsert paths (import, metadata re-read). A manual
    location always wins and is never touched; an ai location
    is upgraded to exif when real GPS appears. When GPS disappears from the
    file, only a stale exif row is dropped — ai rows don't derive from file
    metadata, so they stay.
    """
    coordinates = _valid_coordinates(metadata.get("gps_latitude"), metadata.get("gps_longitude"))
    existing = connection.execute(
        "SELECT location_id, source FROM asset_locations WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if existing is not None and str(existing["source"]) == "manual":
        return

    if coordinates is None:
        if existing is not None and str(existing["source"]) == "exif":
            delete_asset_location(connection, asset_id)
            if commit:
                connection.commit()
        return

    latitude, longitude = coordinates
    if existing is not None:
        location_id = int(existing["location_id"])
        connection.execute(
            """
            UPDATE asset_locations SET
                latitude = ?, longitude = ?,
                min_latitude = ?, max_latitude = ?, min_longitude = ?, max_longitude = ?,
                source = 'exif', accuracy_m = NULL, precision_level = 'exact',
                confidence = NULL, place_id = NULL, country_code = NULL,
                admin1 = NULL, locality = NULL, landmark = NULL, resolver_version = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE location_id = ?
            """,
            (latitude, longitude, latitude, latitude, longitude, longitude, location_id),
        )
    else:
        cursor = connection.execute(
            """
            INSERT INTO asset_locations (
                asset_id, latitude, longitude,
                min_latitude, max_latitude, min_longitude, max_longitude,
                source, precision_level
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'exif', 'exact')
            """,
            (asset_id, latitude, longitude, latitude, latitude, longitude, longitude),
        )
        location_id = int(cursor.lastrowid or 0)
    connection.execute(
        """
        INSERT OR REPLACE INTO asset_location_rtree (
            location_id, min_longitude, max_longitude, min_latitude, max_latitude
        ) VALUES (?, ?, ?, ?, ?)
        """,
        (location_id, longitude, longitude, latitude, latitude),
    )
    _write_place_fields(connection, location_id)
    if commit:
        connection.commit()


def upsert_ai_asset_location(
    connection: sqlite3.Connection,
    asset_id: str,
    resolved,  # geo_resolver.ResolvedLocation
    *,
    location: dict | None = None,
    resolver_version: str,
    commit: bool = False,
) -> bool:
    """Write an AI-resolved location. Never overwrites manual or exif rows —
    priority manual > exif > ai lives here, not in the schema. Returns True
    when a row was written."""
    existing = connection.execute(
        "SELECT location_id, source FROM asset_locations WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if existing is not None and str(existing["source"]) in ("manual", "exif"):
        return False

    location = location or {}
    values = (
        resolved.latitude, resolved.longitude,
        resolved.min_latitude, resolved.max_latitude,
        resolved.min_longitude, resolved.max_longitude,
        resolved.precision_level, resolved.confidence, resolved.place_id,
        resolved.country_code,
        location.get("admin1"), location.get("locality") or location.get("region"),
        location.get("landmark"), resolver_version,
    )
    if existing is not None:
        location_id = int(existing["location_id"])
        connection.execute(
            """
            UPDATE asset_locations SET
                latitude = ?, longitude = ?,
                min_latitude = ?, max_latitude = ?, min_longitude = ?, max_longitude = ?,
                source = 'ai', accuracy_m = NULL, precision_level = ?,
                confidence = ?, place_id = ?, country_code = ?,
                admin1 = ?, locality = ?, landmark = ?, resolver_version = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE location_id = ?
            """,
            (*values, location_id),
        )
    else:
        cursor = connection.execute(
            """
            INSERT INTO asset_locations (
                asset_id, latitude, longitude,
                min_latitude, max_latitude, min_longitude, max_longitude,
                source, accuracy_m, precision_level, confidence, place_id,
                country_code, admin1, locality, landmark, resolver_version
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ai', NULL, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (asset_id, *values),
        )
        location_id = int(cursor.lastrowid or 0)
    connection.execute(
        """
        INSERT OR REPLACE INTO asset_location_rtree (
            location_id, min_longitude, max_longitude, min_latitude, max_latitude
        ) VALUES (?, ?, ?, ?, ?)
        """,
        (location_id, resolved.min_longitude, resolved.max_longitude,
         resolved.min_latitude, resolved.max_latitude),
    )
    _write_place_fields(connection, location_id)
    if commit:
        connection.commit()
    return True


def set_manual_asset_location(
    connection: sqlite3.Connection,
    asset_id: str,
    latitude: float,
    longitude: float,
    *,
    commit: bool = False,
) -> None:
    """Write a user/agent-provided location. Manual is the top of the source
    priority (manual > exif > ai) so it plainly replaces whatever row exists."""
    coordinates = _valid_coordinates(latitude, longitude)
    if coordinates is None:
        raise ValueError(f"invalid coordinates: {latitude}, {longitude}")
    lat, lon = coordinates
    existing = connection.execute(
        "SELECT location_id FROM asset_locations WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if existing is not None:
        location_id = int(existing["location_id"])
        connection.execute(
            """
            UPDATE asset_locations SET
                latitude = ?, longitude = ?,
                min_latitude = ?, max_latitude = ?, min_longitude = ?, max_longitude = ?,
                source = 'manual', accuracy_m = NULL, precision_level = 'exact',
                confidence = NULL, place_id = NULL, country_code = NULL,
                admin1 = NULL, locality = NULL, landmark = NULL, resolver_version = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE location_id = ?
            """,
            (lat, lon, lat, lat, lon, lon, location_id),
        )
    else:
        cursor = connection.execute(
            """
            INSERT INTO asset_locations (
                asset_id, latitude, longitude,
                min_latitude, max_latitude, min_longitude, max_longitude,
                source, precision_level
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 'exact')
            """,
            (asset_id, lat, lon, lat, lat, lon, lon),
        )
        location_id = int(cursor.lastrowid or 0)
    connection.execute(
        """
        INSERT OR REPLACE INTO asset_location_rtree (
            location_id, min_longitude, max_longitude, min_latitude, max_latitude
        ) VALUES (?, ?, ?, ?, ?)
        """,
        (location_id, lon, lon, lat, lat),
    )
    _write_place_fields(connection, location_id)
    if commit:
        connection.commit()


def delete_asset_location(connection: sqlite3.Connection, asset_id: str) -> None:
    """Remove an asset's location and its R*Tree entry (same transaction).

    Must run before DELETE FROM assets: the FK cascade would clear
    asset_locations but leave the R*Tree row orphaned.
    """
    connection.execute(
        """
        DELETE FROM asset_location_rtree
        WHERE location_id IN (SELECT location_id FROM asset_locations WHERE asset_id = ?)
        """,
        (asset_id,),
    )
    connection.execute("DELETE FROM asset_locations WHERE asset_id = ?", (asset_id,))


# Whose location counts for a photo that has a RAW, of `loc_raw` (the RAW's row)
# and `loc_img` (the photo's own): the RAW's, the authoritative capture
# metadata, unless the user put the photo somewhere else by hand. The same rule
# as facets._LOCATION_OWNER, which has no joins to go by.
_RAW_LOCATES = "loc_raw.location_id IS NOT NULL AND COALESCE(loc_img.source, '') != 'manual'"


def get_asset_location(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    """Effective location for one image asset (_RAW_LOCATES), the same rule as
    list_map_points. No precision floor: the Inspector's jump-to-map wants
    coarse (admin1/country) points too — they fly to a low zoom instead of
    being hidden the way the map markers are."""
    return connection.execute(
        f"""
        SELECT
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.latitude ELSE loc_img.latitude END AS latitude,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.longitude ELSE loc_img.longitude END AS longitude,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.source ELSE loc_img.source END AS source,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.precision_level ELSE loc_img.precision_level END AS precision_level,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.place_id ELSE loc_img.place_id END AS place_id
        FROM assets
        LEFT JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
        LEFT JOIN asset_locations loc_img ON loc_img.asset_id = assets.asset_id
        LEFT JOIN asset_locations loc_raw ON loc_raw.asset_id = registry.raw_asset_id
        WHERE assets.asset_id = ?
          AND (loc_img.location_id IS NOT NULL OR loc_raw.location_id IS NOT NULL)
        LIMIT 1
        """,
        (asset_id,),
    ).fetchone()


def list_map_points(
    connection: sqlite3.Connection,
    *,
    status: str = "all",
    collection_id: str | None = None,
    search: str | None = None,
    filters: dict | None = None,
    base: dict | None = None,
    min_precision: str = "locality",
    limit: int = 100000,
    include_descendants: bool = False,
) -> list[sqlite3.Row]:
    """Lightweight location points for the map, mirroring the gallery scope.

    Applies status/collection, search, and the regular facets, but deliberately
    IGNORES filters.geo: the map must keep showing clusters outside the current
    viewport or the user can't navigate away from their own filter.

    Effective location per asset: one the user set on the image, else the
    paired RAW's (registry.raw_asset_id), else the image's own (_RAW_LOCATES) —
    RAW is the authoritative capture metadata (exports may strip or rewrite
    it). Whole-ROW selection: every column comes from the one chosen location,
    never mixed across the two.

    Collection scope swaps the status clause for folder membership and then
    applies the same search and facets browse_collection does — the map must
    show exactly the set the gallery it mirrors shows (minus the viewport).

    min_precision (default 'locality') drops coarser points: an admin1- or
    country-level AI guess rendered as a precise-looking marker at the state
    centroid reads as "this photo was taken in the middle of California" —
    better absent than wrong. GPS points are 'exact' and never affected.
    """
    filters = dict(filters) if filters else None
    if filters:
        filters.pop("geo", None)

    params: list[object] = []
    if collection_id is not None:
        # Collection scope mirrors browse_collection: membership instead of a
        # status clause (the folder, or its whole subtree), then the same
        # search and facets.
        scope_join = ""
        scope_clause, scope_params = members_subquery(scope_collection_ids(connection, collection_id, include_descendants))
        params.extend(scope_params)
    else:
        scope_join = ""
        # A smart collection's rules carry their own status.
        scope_clause = _status_clause("all" if base else status)

    # Parameter order must mirror the SQL text: scope → precision IN (…) →
    # search → facets → limit.
    rank = _GEO_PRECISION_RANK.get(min_precision, _GEO_PRECISION_RANK["locality"])
    allowed_precision = sorted(name for name, r in _GEO_PRECISION_RANK.items() if r >= rank)
    precision_placeholders = ", ".join("?" for _ in allowed_precision)
    params.extend(allowed_precision)

    # The base set (a smart collection's rules) sits right before the search
    # text in the SQL, so its params go right before the search params.
    base_clause, base_params = _base_clause(None if collection_id is not None else base)
    search_clause, search_params = _search_clause(search)
    search_clause = f"{base_clause} {search_clause}"
    params.extend([*base_params, *search_params])
    facet_clause, facet_params = _facet_clauses(filters)
    params.extend(facet_params)
    params.append(limit)

    return connection.execute(
        f"""
        SELECT
            assets.asset_id,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.latitude ELSE loc_img.latitude END AS latitude,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.longitude ELSE loc_img.longitude END AS longitude,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.source ELSE loc_img.source END AS source,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.accuracy_m ELSE loc_img.accuracy_m END AS accuracy_m,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.precision_level ELSE loc_img.precision_level END AS precision_level,
            CASE WHEN {_RAW_LOCATES} THEN loc_raw.place_id ELSE loc_img.place_id END AS place_id,
            assets.app_rating,
            {shot_here("assets.meta_capture_time")} AS capture_time,
            preview_entries.relative_path AS preview_relative_path
        FROM image_lookup_registry AS registry
        JOIN assets ON assets.asset_id = registry.image_asset_id
        LEFT JOIN asset_locations loc_img ON loc_img.asset_id = assets.asset_id
        LEFT JOIN asset_locations loc_raw ON loc_raw.asset_id = registry.raw_asset_id
        {scope_join}
        LEFT JOIN preview_entries
            ON preview_entries.asset_id = assets.asset_id
           AND preview_entries.kind = 'preview'
           AND preview_entries.status = 'ready'
        WHERE {scope_clause}
          AND (loc_img.location_id IS NOT NULL OR loc_raw.location_id IS NOT NULL)
          AND (CASE WHEN {_RAW_LOCATES}
                    THEN loc_raw.precision_level ELSE loc_img.precision_level END)
              IN ({precision_placeholders})
          {search_clause}
          {facet_clause}
        GROUP BY assets.asset_id
        LIMIT ?
        """,
        params,
    ).fetchall()


def set_asset_location(
    connection: sqlite3.Connection,
    asset_id: str,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
    clear: bool = False,
) -> sqlite3.Row | None:
    """Pin a photo where the user put it, or clear the pin (a cleared
    manual/AI pin falls back to the file's own GPS when it has one). Commits.
    Returns the effective location row afterwards (None when the photo has
    none); raises LookupError for an asset the catalog does not have."""
    row = connection.execute("SELECT metadata_json FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()
    if row is None:
        raise LookupError(f"unknown asset {asset_id}")
    if clear:
        delete_asset_location(connection, asset_id)
        upsert_asset_location_from_metadata(connection, asset_id, json.loads(row["metadata_json"] or "{}"))
    else:
        if latitude is None or longitude is None:
            raise ValueError("latitude and longitude are required unless clearing")
        set_manual_asset_location(connection, asset_id, latitude, longitude)
    connection.commit()
    return get_asset_location(connection, asset_id)


_SNAPSHOT_COLUMNS = (
    "latitude", "longitude", "min_latitude", "max_latitude", "min_longitude", "max_longitude",
    "source", "accuracy_m", "precision_level", "confidence", "place_id",
    "country_code", "admin1", "locality", "landmark", "resolver_version",
)


def _chunks(ids: list[str], size: int = 500):
    for start in range(0, len(ids), size):
        chunk = ids[start:start + size]
        yield chunk, ",".join("?" * len(chunk))


def _insert_location(connection: sqlite3.Connection, asset_id: str, row: dict) -> None:
    """One whole row, in the place of any the photo has, with its R*Tree entry."""
    delete_asset_location(connection, asset_id)
    cursor = connection.execute(
        f"INSERT INTO asset_locations (asset_id, {', '.join(_SNAPSHOT_COLUMNS)}) "
        f"VALUES (?, {', '.join('?' * len(_SNAPSHOT_COLUMNS))})",
        (asset_id, *(row.get(column) for column in _SNAPSHOT_COLUMNS)),
    )
    location_id = int(cursor.lastrowid or 0)
    connection.execute(
        "INSERT INTO asset_location_rtree (location_id, min_longitude, max_longitude, min_latitude, max_latitude) VALUES (?, ?, ?, ?, ?)",
        (location_id, row["min_longitude"], row["max_longitude"], row["min_latitude"], row["max_latitude"]),
    )
    _write_place_fields(connection, location_id)


def copy_manual_location(connection: sqlite3.Connection, from_id: str, to_id: str) -> None:
    """The place set by hand on one photo, as it is, for another that has none."""
    rows = {row["asset_id"]: row for row in connection.execute(
        f"SELECT asset_id, {', '.join(_SNAPSHOT_COLUMNS)} FROM asset_locations WHERE asset_id IN (?, ?) AND source = 'manual'", (from_id, to_id),
    )}
    if from_id in rows and to_id not in rows:
        _insert_location(connection, to_id, {column: rows[from_id][column] for column in _SNAPSHOT_COLUMNS})


def selection_locations(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, int]:
    """What the photos of a selection have for a location (the effective one):
    {"total", "exif", "manual", "ai", "none"}."""
    from .facets import _LOCATION_OWNER

    counts = {"total": 0, "exif": 0, "manual": 0, "ai": 0, "none": 0}
    for chunk, marks in _chunks(list(dict.fromkeys(asset_ids))):
        for source, count in connection.execute(
            f"""
            SELECT COALESCE(loc.source, 'none'), COUNT(*) FROM assets
            LEFT JOIN asset_locations loc ON loc.asset_id = {_LOCATION_OWNER}
            WHERE assets.asset_id IN ({marks}) GROUP BY 1
            """,
            chunk,
        ):
            counts[source] += count
            counts["total"] += count
    return counts


def _with_gps(connection: sqlite3.Connection, asset_ids: list[str]) -> set[str]:
    """Those of these photos that are where a camera's GPS says."""
    from .facets import _LOCATION_OWNER

    found: set[str] = set()
    for chunk, marks in _chunks(asset_ids):
        found.update(str(row[0]) for row in connection.execute(
            f"SELECT assets.asset_id FROM assets JOIN asset_locations loc ON loc.asset_id = {_LOCATION_OWNER} "
            f"WHERE assets.asset_id IN ({marks}) AND loc.source = 'exif'",
            chunk,
        ))
    return found


def _location_snapshot(connection: sqlite3.Connection, asset_ids: list[str]) -> dict:
    """What undo needs to put these photos back: their manual and AI rows and
    the AI's guess. A GPS row comes back from the file's own metadata, and most
    photos had none, so for them the id alone will do."""
    rows: dict[str, dict] = {}
    guesses: dict[str, str] = {}
    for chunk, marks in _chunks(asset_ids):
        for row in connection.execute(
            f"SELECT asset_id, {', '.join(_SNAPSHOT_COLUMNS)} FROM asset_locations WHERE source != 'exif' AND asset_id IN ({marks})", chunk,
        ):
            rows[str(row["asset_id"])] = {column: row[column] for column in _SNAPSHOT_COLUMNS if row[column] is not None}
        for row in connection.execute(
            f"SELECT asset_id, location_json FROM asset_ai_annotations WHERE location_json IS NOT NULL AND asset_id IN ({marks})", chunk,
        ):
            guesses[str(row["asset_id"])] = str(row["location_json"])
    return {"asset_ids": asset_ids, "rows": rows, "guesses": guesses}


def _back_to_file_gps(connection: sqlite3.Connection, asset_ids: list[str]) -> None:
    for chunk, marks in _chunks(asset_ids):
        stored = connection.execute(f"SELECT asset_id, metadata_json FROM assets WHERE asset_id IN ({marks})", chunk).fetchall()
        for row in stored:
            delete_asset_location(connection, str(row["asset_id"]))
            upsert_asset_location_from_metadata(connection, str(row["asset_id"]), json.loads(row["metadata_json"] or "{}"))


def set_asset_locations(
    connection: sqlite3.Connection,
    asset_ids: list[str],
    *,
    place_id: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    keep_gps: bool = False,
) -> dict:
    """Put photos at one place, picked by name (place_search) or given as
    coordinates, as one change. `keep_gps` leaves those with a camera's GPS
    where they are. A merged RAW+JPG pair is one photo: both get the location.
    Returns {"updated", "kept", "undo"}; `undo` is undo_asset_locations'."""
    from ..place_search import resolve_place
    from .raw_pairs import expand_ids

    if place_id is not None:
        place = resolve_place(place_id)
        if place is None:
            raise ValueError(f"unknown place {place_id}")
        location = {
            "latitude": place.latitude, "longitude": place.longitude,
            "min_latitude": place.min_latitude, "max_latitude": place.max_latitude,
            "min_longitude": place.min_longitude, "max_longitude": place.max_longitude,
            "precision_level": place.precision_level, "place_id": place.place_id,
        }
    else:
        coordinates = _valid_coordinates(latitude, longitude)
        if coordinates is None:
            raise ValueError(f"invalid coordinates: {latitude}, {longitude}")
        lat, lon = coordinates
        location = {
            "latitude": lat, "longitude": lon, "min_latitude": lat, "max_latitude": lat,
            "min_longitude": lon, "max_longitude": lon, "precision_level": "exact",
        }
    known = _known_assets(connection, asset_ids)
    kept = _with_gps(connection, known) if keep_gps else set()
    photos = [asset_id for asset_id in known if asset_id not in kept]
    targets = expand_ids(connection, photos)
    undo = _location_snapshot(connection, targets)
    undo["guesses"] = {}  # the AI's guess stays, under the location that outranks it
    for asset_id in targets:
        _insert_location(connection, asset_id, {**location, "source": "manual"})
    connection.commit()
    return {"updated": len(photos), "kept": len(kept), "undo": undo}


def _known_assets(connection: sqlite3.Connection, asset_ids: list[str]) -> list[str]:
    wanted = list(dict.fromkeys(str(asset_id) for asset_id in asset_ids if asset_id))
    present: set[str] = set()
    for chunk, marks in _chunks(wanted):
        present.update(str(row[0]) for row in connection.execute(f"SELECT asset_id FROM assets WHERE asset_id IN ({marks})", chunk))
    return [asset_id for asset_id in wanted if asset_id in present]


def clear_asset_locations(connection: sqlite3.Connection, asset_ids: list[str]) -> dict:
    """Take away the locations that aren't a camera's: the ones set by hand and
    the AI's, its guess too, or opening the map would place the photo by it
    again (resolve_ai_locations). A file's own GPS comes back. Returns
    {"updated", "undo"}, `updated` the photos that had one to take away."""
    from .raw_pairs import expand_ids

    known = _known_assets(connection, asset_ids)
    targets = expand_ids(connection, known)
    undo = _location_snapshot(connection, targets)
    # A guess under a camera's GPS shows nowhere: it can stay.
    hidden = _with_gps(connection, targets)
    changed = [
        asset_id for asset_id in targets
        if asset_id in undo["rows"] or (asset_id in undo["guesses"] and asset_id not in hidden)
    ]
    undo["asset_ids"] = changed
    _back_to_file_gps(connection, changed)
    for chunk, marks in _chunks(changed):
        connection.execute(
            f"UPDATE asset_ai_annotations SET location_json = NULL, updated_at = CURRENT_TIMESTAMP "
            f"WHERE location_json IS NOT NULL AND asset_id IN ({marks})", chunk,
        )
    connection.commit()
    shown = set(known)
    return {"updated": sum(asset_id in shown for asset_id in changed), "undo": undo}


def undo_asset_locations(connection: sqlite3.Connection, undo: dict) -> dict[str, int]:
    """Put back what set_asset_locations or clear_asset_locations changed."""
    asset_ids = _known_assets(connection, undo.get("asset_ids") or [])
    rows, guesses = undo.get("rows") or {}, undo.get("guesses") or {}
    _back_to_file_gps(connection, [asset_id for asset_id in asset_ids if asset_id not in rows])
    for asset_id in asset_ids:
        if asset_id in rows:
            _insert_location(connection, asset_id, rows[asset_id])
        if asset_id in guesses:
            connection.execute("UPDATE asset_ai_annotations SET location_json = ? WHERE asset_id = ?", (guesses[asset_id], asset_id))
    connection.commit()
    return {"updated": len(asset_ids)}


def location_detail(connection: sqlite3.Connection, asset_id: str) -> dict | None:
    """The effective location as the Inspector shows it. Only one set by hand
    is named: a GPS fix shows its coordinates, an AI one its own words."""
    row = get_asset_location(connection, asset_id)
    if row is None:
        return None
    detail = {key: row[key] for key in ("source", "latitude", "longitude", "precision_level")}
    if detail["source"] == "manual":
        from ..place_search import describe_location

        detail["place"] = describe_location(row["place_id"], row["latitude"], row["longitude"])
    return detail


def manual_location_of_file(connection: sqlite3.Connection, path: str) -> dict[str, float] | None:
    """Where the user put the photo of this file, for the GPS of a copy made
    from it (the file itself never gets it). None for any other location: a
    camera's is in the file already, and an AI's is a guess."""
    row = connection.execute("SELECT asset_id FROM assets WHERE canonical_path = ?", (path,)).fetchone()
    location = get_asset_location(connection, str(row["asset_id"])) if row else None
    if location is None or location["source"] != "manual":
        return None
    return {"latitude": location["latitude"], "longitude": location["longitude"]}


def resolve_ai_locations(connection: sqlite3.Connection) -> dict[str, int | str]:
    """Place every AI annotation's location (a place name) on the map through
    the gazetteer; a GPS or manual location wins over it, and an AI pin whose
    place no longer resolves is removed. Commits. Returns the counts, or
    {"error", "scanned": 0} without the gazetteer file."""
    if load_gazetteer() is None:
        return {"error": "gazetteer data file missing", "scanned": 0}
    stats: dict[str, int | str] = {"scanned": 0, "resolved": 0, "kept_gps_or_manual": 0, "unresolved": 0, "cleared_stale": 0}
    rows = connection.execute(
        "SELECT asset_id, location_json FROM asset_ai_annotations "
        "WHERE location_json IS NOT NULL AND location_json != 'null'"
    ).fetchall()
    for row in rows:
        stats["scanned"] = int(stats["scanned"]) + 1
        try:
            location = json.loads(row["location_json"])
        except ValueError:
            location = None
        resolved = resolve_location(location)
        asset_id = str(row["asset_id"])
        if resolved is not None:
            if upsert_ai_asset_location(connection, asset_id, resolved, location=location, resolver_version=GEO_RESOLVER_VERSION):
                stats["resolved"] = int(stats["resolved"]) + 1
            else:
                stats["kept_gps_or_manual"] = int(stats["kept_gps_or_manual"]) + 1
        else:
            existing = connection.execute("SELECT source FROM asset_locations WHERE asset_id = ?", (asset_id,)).fetchone()
            if existing is not None and str(existing["source"]) == "ai":
                delete_asset_location(connection, asset_id)
                stats["cleared_stale"] = int(stats["cleared_stale"]) + 1
            else:
                stats["unresolved"] = int(stats["unresolved"]) + 1
    connection.commit()
    return stats
