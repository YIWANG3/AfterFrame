"""Asset/registry upserts, raw-candidate loaders, preview entries, roots.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import json
import os
import sqlite3
from contextlib import suppress
from hashlib import sha1, sha256
from pathlib import Path
from typing import Any, NamedTuple

from ..models import ImageCandidate, MatchDecision, RawMetadata
from ..source_presence import probe
from .collection_scope import members_subquery, scope_collection_ids
from .core import RESOLVER_VERSION, _json, _preview_cache_key, hold, set_record_of
from .files import asset_id_at, canonical_path_of
from .locations import upsert_asset_location_from_metadata
from .raw_links import NOT_SOURCE_OF
from .raw_pairs import HIDDEN_RAW_CLAUSE, keep_both_apart
from .raw_sources import (
    candidates_of,
    in_a_source,
    is_as_read,
    is_matched_at,
    match_at,
    match_from,
    match_from_another_copy,
    matched_from_a_copy,
    part_candidate,
    part_from_copies,
    read_candidate_again,
)
from .resource_sets import get_resource_set_for_asset, link_assets, repaint_jobs, repaint_origin
from .visual import measure_again


class _AssetFile(NamedTuple):
    """What the assets row records about the file itself."""

    asset_id: str
    path: str
    stem: str
    normalized_stem: str
    stem_key: str
    extension: str
    fingerprint: str
    file_size: int
    modified_time: str

    @classmethod
    def of(cls, asset_id: str, metadata: RawMetadata | ImageCandidate) -> _AssetFile:
        return cls(
            asset_id, str(metadata.path), metadata.stem, metadata.normalized_stem, metadata.stem_key,
            metadata.extension, metadata.fingerprint, metadata.file_size, metadata.modified_time,
        )


def _file_metadata_fields(metadata: RawMetadata | ImageCandidate) -> dict[str, Any]:
    """The metadata_json keys a RAW and a photo share — what browse and the
    inspector read (EXIF, GPS, dimensions, the matcher's stems, file stats)."""
    return {
        "capture_time": metadata.capture_time,
        "rating": metadata.rating,
        "camera_make": metadata.camera_make,
        "camera_model": metadata.camera_model,
        "lens_model": metadata.lens_model,
        "lens_make": metadata.lens_make,
        "software": metadata.software,
        "iso": metadata.iso,
        "aperture": metadata.aperture,
        "shutter_speed": metadata.shutter_speed,
        "focal_length": metadata.focal_length,
        "flash": metadata.flash,
        "white_balance": metadata.white_balance,
        "color_space": metadata.color_space,
        "lens_specification": metadata.lens_specification,
        "gps_latitude": metadata.gps_latitude,
        "gps_longitude": metadata.gps_longitude,
        "width": metadata.width,
        "height": metadata.height,
        "normalized_stem": metadata.normalized_stem,
        "stem_key": metadata.stem_key,
        "file_size": metadata.file_size,
        "modified_time": metadata.modified_time,
        "sidecar_modified_time": metadata.sidecar_modified_time,
        # Matching by camera body and shot (reverse_lookup.metadata_score).
        # Absent, not null, in what a version before it stored: that file
        # is read again (load_raw_cache_index, stored_image_candidate).
        "capture_ids": metadata.capture_ids,
    }


def _upsert_asset_row(
    connection: sqlite3.Connection,
    asset_type: str,
    file: _AssetFile,
    asset_metadata: dict[str, Any],
    *,
    app_rating: int | None = None,
) -> None:
    """The assets row and its primary asset_files row, for any media type.

    A re-import refreshes the file's stats and metadata and marks it present
    again. `app_rating` is the file's own stars (embedded, or its XMP
    sidecar's; videos carry none): a first import starts from them. A
    re-import follows them only while nobody gave the photo a rating
    (rating_origin is NULL: neither the user, 'user', nor a linked catalog,
    its source id) and the app's rating still is what the file said last
    time (metadata_json.rating). One the user set or cleared in the app
    stays, also where it is the same as the file's.

    A record of another kind becomes this one: a JPG read as part of a RAW
    source is a 'raw' until it is imported. Look-alikes are compared within a
    kind, so it is measured again. One of the library was left so by a version
    up to 0.6.3, and never paired: what the user wrote on it and on its RAW
    since stays."""
    from .maintenance import is_of_another

    if connection.execute(
        "SELECT 1 FROM assets WHERE asset_id = ? AND asset_type != ?", (file.asset_id, asset_type)
    ).fetchone() is not None:
        measure_again(connection, [file.asset_id])
        keep_both_apart(connection, file.asset_id)
    part_from_copies(connection, file.asset_id, file.path, file.fingerprint)
    known = asset_id_at(connection, file.path)
    connection.execute(
        """
        INSERT INTO assets (
            asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,
            fingerprint, file_size, modified_time, metadata_json, app_rating
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(asset_id) DO UPDATE SET
            asset_type = excluded.asset_type,
            canonical_path = excluded.canonical_path,
            stem = excluded.stem,
            normalized_stem = excluded.normalized_stem,
            stem_key = excluded.stem_key,
            extension = excluded.extension,
            fingerprint = excluded.fingerprint,
            file_size = excluded.file_size,
            modified_time = excluded.modified_time,
            metadata_json = excluded.metadata_json,
            app_rating = CASE
                WHEN assets.rating_origin IS NOT NULL THEN assets.app_rating
                WHEN assets.app_rating IS json_extract(assets.metadata_json, '$.rating') THEN excluded.app_rating
                ELSE assets.app_rating
            END,
            exists_on_disk = 1,
            updated_at = CURRENT_TIMESTAMP
        """,
        (
            file.asset_id,
            asset_type,
            file.path,
            file.stem,
            file.normalized_stem,
            file.stem_key,
            file.extension,
            file.fingerprint,
            file.file_size,
            file.modified_time,
            _json(asset_metadata),
            app_rating,
        ),
    )
    if known is not None and known != file.asset_id and is_of_another(connection, known, file.path):
        # Of a source's copy of another photo, a photo of its own. That one is
        # matched from a third copy, where there is one: with the source of
        # that alone left, or with this one written over, it still is.
        same = is_as_read(connection, known, file.path)
        if is_matched_at(connection, known, file.path):
            match_from_another_copy(connection, known, file.path)
        part_candidate(connection, known, file.asset_id, file.path, same=same)
    set_record_of(connection, file.path, file.asset_id)


def name_after_path(connection: sqlite3.Connection, asset_id: str, path: str) -> None:
    """A record that was given another file is called what that one is."""
    from ..metadata import normalize_stem, stem_key

    file = Path(path)
    names = (file.stem, normalize_stem(file.stem), stem_key(file.stem))
    connection.execute(
        "UPDATE assets SET stem = ?, normalized_stem = ?, stem_key = ?, extension = ? WHERE asset_id = ?",
        (*names, file.suffix.lower(), asset_id),
    )
    connection.execute(
        "UPDATE raw_metadata_cache SET stem = ?, normalized_stem = ?, stem_key = ? WHERE raw_asset_id = ? AND path = ?",
        (*names, asset_id, path),
    )


def _record_to_import(connection: sqlite3.Connection, path: str, fingerprint: str) -> str | None:
    """The record an import of the file at `path` goes on with, whatever kind
    it has now. None when the import makes one.

    The one the library shows the file as, where it does. Else the one a RAW
    source made, which becomes the photo's; but the same bytes are one record
    to a source, wherever they are, and a photo of the library is one file:
    where it is another photo's, the import makes one. Not where that photo's
    file is gone, and this is it under another name. One that was a photo here
    is so again, whatever was written to the file since."""
    from ..metadata import quick_fingerprint
    from .maintenance import is_of_another, is_only_a_sources

    shown = connection.execute("SELECT image_asset_id FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()
    if shown is not None:
        return shown[0]
    known = asset_id_at(connection, path)
    if known is None:
        return None
    photos = [str(row[0]) for row in connection.execute("SELECT image_path FROM image_lookup_registry WHERE image_asset_id = ?", (known,))]
    if not photos:
        if is_of_another(connection, known, path):
            return None
        at = connection.execute("SELECT path FROM raw_metadata_cache WHERE raw_asset_id = ?", (known,)).fetchone()
        if at is None:
            return known
        if is_as_read(connection, known, path):
            if at[0] != path and in_a_source(connection, path):
                match_at(connection, known, path)
        elif is_only_a_sources(connection, known) and (at[0] != path or matched_from_a_copy(connection, known, path)):
            return None  # another was written over it since: the record is the copy's
        return known
    if len(photos) == 1 and probe(photos)[photos[0]][0] == "missing":
        was = connection.execute("SELECT fingerprint FROM assets WHERE asset_id = ?", (known,)).fetchone()[0]
        if was in (fingerprint, quick_fingerprint(Path(path), mode="head-only")):  # an import's, or a source's
            connection.execute("UPDATE image_lookup_registry SET image_path = ? WHERE image_path = ?", (path, photos[0]))
            connection.execute("DELETE FROM asset_files WHERE path = ?", (photos[0],))
            match_at(connection, known, path)
            return known
    return None


def _source_record(connection: sqlite3.Connection, metadata: RawMetadata) -> tuple[str, bool]:
    """Which record a file of a RAW source goes by, and whether it is a
    photo's. The scan leaves a photo's as it is, and where it is: the import
    read all there is in the file, the scan only what matching needs, and of a
    copy. The same bytes are one record to a source, wherever they are."""
    from .maintenance import is_of_another

    path = str(metadata.path)
    shown = connection.execute("SELECT image_asset_id FROM image_lookup_registry WHERE image_path = ?", (path,)).fetchone()
    if shown is not None:
        return shown[0], True
    known = asset_id_at(connection, path)
    if known is not None and not is_of_another(connection, known, path):
        at = connection.execute("SELECT path FROM raw_metadata_cache WHERE raw_asset_id = ?", (known,)).fetchone()
        if at is None or path in (at[0], canonical_path_of(connection, known)) or is_as_read(connection, known, path):
            return known, connection.execute("SELECT asset_type FROM assets WHERE asset_id = ?", (known,)).fetchone()[0] != "raw"
    if not _is_a_copy(connection, metadata):  # the other file was written over since, and this is a copy of what it was
        return _unused_id(connection, metadata.asset_id, metadata.fingerprint, path), False
    return metadata.asset_id, is_of_another(connection, metadata.asset_id, path)


def _is_a_copy(connection: sqlite3.Connection, metadata: RawMetadata) -> bool:
    """Whether this file, read by a source, is one with the file that has the
    id its head makes, if any: that was the other's when it got its record. It
    can have been written over since, by something of its size as well."""
    from ..metadata import quick_fingerprint

    other = connection.execute(
        "SELECT file_size, modified_time, fingerprint FROM assets WHERE asset_id = ?", (metadata.asset_id,),
    ).fetchone()
    if other is None:
        return True
    if other["file_size"] != metadata.file_size:
        return False
    if other["modified_time"] == metadata.modified_time or other["fingerprint"] == metadata.fingerprint:
        return True
    with suppress(OSError):
        return bool(other["fingerprint"] == quick_fingerprint(metadata.path))
    return False


def _matched_from_its_own(connection: sqlite3.Connection, asset_id: str, path: str) -> bool:
    """Whether RAWs are matched from this photo where the library has it, and
    `path` is a copy. A source of copies doesn't take it from there: imported,
    they are photos of their own."""
    row = connection.execute(
        "SELECT cache.path FROM raw_metadata_cache AS cache JOIN image_lookup_registry AS registry "
        "ON registry.image_path = cache.path AND registry.image_asset_id = cache.raw_asset_id WHERE cache.raw_asset_id = ? AND cache.path != ?",
        (asset_id, path),
    ).fetchone()
    return row is not None and probe([row[0]])[row[0]][0] == "present"


def _read_in_part(connection: sqlite3.Connection, metadata: RawMetadata) -> sqlite3.Row | None:
    """The record of a photo that a source's scan made (up to 0.6.3, a JPG's),
    where that read no more of the file than matching needs."""
    return connection.execute(
        "SELECT asset_type, json_extract(metadata_json, '$.sidecar_modified_time') AS sidecar FROM assets "
        "WHERE asset_id = ? AND canonical_path = ? "
        "AND CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, '$.enrichment_status') END = 'pending'",
        (metadata.asset_id, str(metadata.path)),
    ).fetchone()


def _unused_id(connection: sqlite3.Connection, asset_id: str, fingerprint: str, path: str) -> str:
    """`asset_id`, made of a new file's bytes and path, for its record; or
    another where a photo that was at `path` has that one, and is elsewhere
    now (relinked): with the same bytes back here, they are two photos."""
    from ..metadata import stable_asset_id

    kind, times = asset_id.split("_")[0], 1
    while canonical_path_of(connection, asset_id) not in (None, path):
        times += 1
        asset_id = stable_asset_id(kind, fingerprint, f"{path}#{times}")
    return asset_id


def upsert_raw_asset(
    connection: sqlite3.Connection, metadata: RawMetadata, commit: bool = True, register_source: bool = True,
) -> None:
    """Index a RAW file. A path keeps its asset: when the file already has
    one (imported as a photo, or added as a source), that asset is updated
    rather than a second one made, whatever the fingerprint says. The two
    entry points fingerprint differently (head-only vs head-tail), and
    Lightroom writing XMP into a DNG changes its bytes; a second asset for
    the same file broke the import that met it (UNIQUE raw_metadata_cache.path)
    and orphaned the first one's ratings. metadata.asset_id is updated.

    `register_source`: only Add RAW Sources makes a file a matching candidate
    for exports (raw_metadata_cache); importing a folder indexes its RAWs as
    photos and leaves that registration, either way: of a file written over
    since, it goes by what is read now. A source's folder can hold JPGs as
    well, and photos of the library: those keep the record they have
    (_source_record)."""
    hold(connection)  # a photo can be removed meanwhile
    of_photo = False
    if register_source:
        metadata.asset_id, of_photo = _source_record(connection, metadata)
    else:
        path = str(metadata.path)
        metadata.asset_id = (
            _record_to_import(connection, path, metadata.fingerprint)
            or _unused_id(connection, metadata.asset_id, metadata.fingerprint, path)
        )
    asset_metadata = {
        **_file_metadata_fields(metadata),
        "metadata_level": metadata.metadata_level,
        "fingerprint_level": metadata.fingerprint_level,
        "enrichment_status": metadata.enrichment_status,
    }
    in_part = _read_in_part(connection, metadata) if of_photo and metadata.enrichment_status == "done" else None
    if in_part is not None:
        # The rest of it. What makes the next import read the file stays (source_twins).
        if in_part["sidecar"] is not None:
            asset_metadata["sidecar_modified_time"] = in_part["sidecar"]
        _upsert_asset_row(
            connection, in_part["asset_type"], _AssetFile.of(metadata.asset_id, metadata), asset_metadata, app_rating=metadata.rating,
        )
        upsert_asset_location_from_metadata(connection, metadata.asset_id, asset_metadata)
    elif of_photo:
        set_record_of(connection, str(metadata.path), metadata.asset_id)
        connection.execute(
            "UPDATE assets SET exists_on_disk = 1 WHERE asset_id = ? AND canonical_path = ? AND exists_on_disk != 1",
            (metadata.asset_id, str(metadata.path)),
        )
        # Read before matching read these: the next scan would read it again.
        connection.execute(
            "UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_ids', json(?)) "
            "WHERE asset_id = ? AND json_valid(metadata_json) AND json_type(metadata_json, '$.capture_ids') IS NULL",
            (_json(metadata.capture_ids), metadata.asset_id),
        )
    else:
        _upsert_asset_row(connection, "raw", _AssetFile.of(metadata.asset_id, metadata), asset_metadata, app_rating=metadata.rating)
        upsert_asset_location_from_metadata(connection, metadata.asset_id, asset_metadata)
    if not register_source:
        read_candidate_again(connection, metadata.asset_id, metadata)
    if not register_source or (of_photo and _matched_from_its_own(connection, metadata.asset_id, str(metadata.path))):
        if commit:
            connection.commit()
        return
    # A catalog from before assets kept their path may hold this path under
    # another id; the path is unique, so that row goes.
    connection.execute(
        "DELETE FROM raw_metadata_cache WHERE path = ? AND raw_asset_id != ?",
        (str(metadata.path), metadata.asset_id),
    )
    connection.execute(
        """
        INSERT INTO raw_metadata_cache (
            raw_asset_id, path, stem, normalized_stem, stem_key, capture_time, camera_model,
            lens_model, width, height, aspect_ratio, file_size, modified_time, fingerprint,
            metadata_level, fingerprint_level, enrichment_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(raw_asset_id) DO UPDATE SET
            path = excluded.path,
            stem = excluded.stem,
            normalized_stem = excluded.normalized_stem,
            stem_key = excluded.stem_key,
            capture_time = excluded.capture_time,
            camera_model = excluded.camera_model,
            lens_model = excluded.lens_model,
            width = excluded.width,
            height = excluded.height,
            aspect_ratio = excluded.aspect_ratio,
            file_size = excluded.file_size,
            modified_time = excluded.modified_time,
            fingerprint = excluded.fingerprint,
            metadata_level = excluded.metadata_level,
            fingerprint_level = excluded.fingerprint_level,
            enrichment_status = excluded.enrichment_status,
            cached_at = CURRENT_TIMESTAMP
        """,
        (
            metadata.asset_id,
            str(metadata.path),
            metadata.stem,
            metadata.normalized_stem,
            metadata.stem_key,
            metadata.capture_time,
            metadata.camera_model,
            metadata.lens_model,
            metadata.width,
            metadata.height,
            metadata.aspect_ratio,
            metadata.file_size,
            metadata.modified_time,
            metadata.fingerprint,
            metadata.metadata_level,
            metadata.fingerprint_level,
            metadata.enrichment_status,
        ),
    )
    if commit:
        connection.commit()


def upsert_clip_asset(
    connection: sqlite3.Connection,
    *,
    path: str,
    asset_id: str,
    stem: str,
    normalized_stem: str,
    stem_key: str,
    extension: str,
    fingerprint: str,
    file_size: int,
    modified_time: str,
    metadata: dict,
    asset_type: str,
    rating: int | None = None,
    sidecar_modified_time: str | None = None,
    commit: bool = True,
) -> str:
    """`rating` and `sidecar_modified_time` are the clip's XMP sidecar's: the
    only place Lightroom can put a video's stars."""
    existing = connection.execute(
        "SELECT asset_id FROM asset_files WHERE path = ?",
        (path,),
    ).fetchone()
    asset_id = str(existing["asset_id"]) if existing else asset_id
    # Mirror the export metadata keys browse/inspector already read
    # (width/height/capture_time/normalized_stem/stem_key/…) and add the
    # video-specific ones (duration/fps/codec/has_audio).
    asset_metadata = {
        "capture_time": metadata.get("creationDate"),
        "width": metadata.get("width"),
        "height": metadata.get("height"),
        "duration": metadata.get("duration"),
        "fps": metadata.get("fps"),
        "codec": metadata.get("codec"),
        "has_audio": metadata.get("hasAudio"),
        "rating": rating,
        "normalized_stem": normalized_stem,
        "stem_key": stem_key,
        "file_size": file_size,
        "modified_time": modified_time,
        "sidecar_modified_time": sidecar_modified_time,
    }
    if asset_type == "audio":
        asset_metadata.update(
            title=metadata.get("title"), artist=metadata.get("artist"), has_audio=True, has_cover=bool(metadata.get("has_cover"))
        )
    _upsert_asset_row(
        connection, asset_type,
        _AssetFile(asset_id, path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time),
        asset_metadata,
        app_rating=rating,
    )
    if commit:
        connection.commit()
    return asset_id


def upsert_image_asset(connection: sqlite3.Connection, export: ImageCandidate, commit: bool = True) -> str:
    path = str(export.path)
    hold(connection)  # as upsert_raw_asset
    asset_id = (
        _record_to_import(connection, path, export.fingerprint)
        or _unused_id(connection, export.asset_id, export.fingerprint, path)
    )
    asset_metadata = _file_metadata_fields(export)
    _upsert_asset_row(connection, "image", _AssetFile.of(asset_id, export), asset_metadata, app_rating=export.rating)
    read_candidate_again(connection, asset_id, export)
    upsert_asset_location_from_metadata(connection, asset_id, asset_metadata)
    if commit:
        connection.commit()
    return asset_id


def upsert_registry(connection: sqlite3.Connection, decision: MatchDecision, commit: bool = True) -> None:
    connection.execute(
        """
        INSERT INTO image_lookup_registry (
            image_path, image_asset_id, raw_asset_id, match_status, score, resolver_version,
            feature_vector_json, candidate_json, confirmed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IN ('auto_bound', 'manual_confirmed') THEN CURRENT_TIMESTAMP END)
        ON CONFLICT(image_path) DO UPDATE SET
            image_asset_id = excluded.image_asset_id,
            raw_asset_id = excluded.raw_asset_id,
            match_status = excluded.match_status,
            score = excluded.score,
            resolver_version = excluded.resolver_version,
            feature_vector_json = excluded.feature_vector_json,
            candidate_json = excluded.candidate_json,
            confirmed_at = CASE
                WHEN excluded.match_status IN ('auto_bound', 'manual_confirmed') THEN CURRENT_TIMESTAMP
                ELSE image_lookup_registry.confirmed_at
            END,
            updated_at = CURRENT_TIMESTAMP
        """,
        (
            str(decision.image_path),
            decision.image_asset_id,
            decision.raw_asset_id,
            decision.status,
            decision.score,
            RESOLVER_VERSION,
            _json(decision.feature_vector),
            _json(decision.ranked_candidates),
            decision.status,
        ),
    )
    if decision.raw_asset_id and decision.status in {"auto_bound", "manual_confirmed"}:
        link_assets(
            connection,
            parent_asset_id=decision.raw_asset_id,
            child_asset_id=decision.image_asset_id,
            relation_type="source_of",
            confidence=decision.score,
            confirmed_by="system" if decision.status == "auto_bound" else "user",
        )
    if commit:
        connection.commit()


def get_registry(connection: sqlite3.Connection, image_path: Path, *, resolved: bool = False) -> sqlite3.Row | None:
    key = str(image_path) if resolved else str(image_path.resolve())
    return connection.execute(
        "SELECT * FROM image_lookup_registry WHERE image_path = ?",
        (key,),
    ).fetchone()


def load_raw_cache(connection: sqlite3.Connection, limit: int = 200) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()


def load_raw_candidates(connection: sqlite3.Connection, stem_key: str, limit: int = 200) -> list[sqlite3.Row]:
    rows = connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE stem_key = ?
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (stem_key, limit),
    ).fetchall()
    if rows:
        return rows
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE normalized_stem LIKE ?
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (f"{stem_key}%", limit),
    ).fetchall()


def load_raw_candidates_by_camera_token(
    connection: sqlite3.Connection,
    token: str,
    limit: int = 200,
) -> list[sqlite3.Row]:
    rows = connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE stem_key = ?
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (token, limit),
    ).fetchall()
    if rows:
        return rows
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE normalized_stem LIKE ?
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (f"{token}%", limit),
    ).fetchall()


def load_raw_candidates_by_capture_window(
    connection: sqlite3.Connection,
    capture_time: str,
    *,
    camera_model: str | None = None,
    limit: int = 200,
) -> list[sqlite3.Row]:
    if camera_model:
        rows = connection.execute(
            """
            SELECT *
            FROM raw_metadata_cache
            WHERE camera_model = ?
              AND capture_time IS NOT NULL
            ORDER BY ABS(julianday(capture_time) - julianday(?)) ASC, cached_at DESC
            LIMIT ?
            """,
            (camera_model, capture_time, limit),
        ).fetchall()
        if rows:
            return rows
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE capture_time IS NOT NULL
        ORDER BY ABS(julianday(capture_time) - julianday(?)) ASC, cached_at DESC
        LIMIT ?
        """,
        (capture_time, limit),
    ).fetchall()


def load_raw_candidates_taken_between(
    connection: sqlite3.Connection, start: str, end: str, *, camera_model: str, limit: int = 50,
) -> list[sqlite3.Row]:
    """RAW sources of `camera_model` taken at `start` or later and before
    `end` (ISO capture times without an offset; one stored with the +00:00
    older catalogs wrote sorts just after its own second, so it falls in the
    same bounds). A range on the capture-time index, not a scan."""
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE capture_time >= ? AND capture_time < ?
          AND lower(camera_model) = lower(?)
        ORDER BY capture_time, cached_at DESC
        LIMIT ?
        """,
        (start, end, camera_model, limit),
    ).fetchall()


def load_capture_ids(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Each asset's capture_ids as its last read stored them ({} when it
    found none or predates them)."""
    found: dict[str, dict[str, Any]] = {}
    for start in range(0, len(asset_ids), 500):
        chunk = asset_ids[start:start + 500]
        rows = connection.execute(
            f"""
            SELECT asset_id, json_extract(metadata_json, '$.capture_ids') AS capture_ids
            FROM assets WHERE asset_id IN ({", ".join("?" for _ in chunk)})
            """,
            chunk,
        )
        for row in rows:
            try:
                value = json.loads(row["capture_ids"]) if row["capture_ids"] else {}
            except ValueError:
                value = {}
            found[str(row["asset_id"])] = value if isinstance(value, dict) else {}
    return found


def load_raw_candidates_by_camera(connection: sqlite3.Connection, camera_model: str, limit: int = 200) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE camera_model = ?
        ORDER BY cached_at DESC
        LIMIT ?
        """,
        (camera_model, limit),
    ).fetchall()


def load_raw_cache_index(connection: sqlite3.Connection, root: Path | None = None) -> dict[str, tuple[int, str]]:
    """(size, mtime) of each RAW source whose metadata is current: a scan
    passes over a file that still has them. A source read before matching
    read capture_ids (no such key in its metadata) is left out, so the next
    scan of its folder reads it again."""
    query = """
        SELECT raw_metadata_cache.path, raw_metadata_cache.file_size, raw_metadata_cache.modified_time
        FROM raw_metadata_cache
        JOIN assets ON assets.asset_id = raw_metadata_cache.raw_asset_id
        WHERE CASE WHEN json_valid(assets.metadata_json) THEN json_type(assets.metadata_json, '$.capture_ids') END IS NOT NULL
    """
    params: tuple[str, ...] = ()
    if root is not None:
        query += " AND raw_metadata_cache.path LIKE ?"
        params = (f"{str(root.resolve())}%",)
    rows = connection.execute(query, params).fetchall()
    return {row["path"]: (int(row["file_size"]), str(row["modified_time"])) for row in rows}


def is_candidate_at(connection: sqlite3.Connection, path: str) -> bool:
    return connection.execute("SELECT 1 FROM raw_metadata_cache WHERE path = ?", (path,)).fetchone() is not None


def load_raw_enrichment_candidates(
    connection: sqlite3.Connection,
    roots: list[Path] | None = None,
    limit: int | None = None,
) -> list[sqlite3.Row]:
    query = [
        """
        SELECT *
        FROM raw_metadata_cache
        WHERE (metadata_level != 'full' OR enrichment_status != 'done')
        """
    ]
    params: list[object] = []
    if roots:
        predicates = []
        for root in roots:
            predicates.append("path LIKE ?")
            params.append(f"{str(root.resolve())}%")
        query.append(f"AND ({' OR '.join(predicates)})")
    query.append("ORDER BY cached_at ASC")
    if limit is not None:
        query.append("LIMIT ?")
        params.append(limit)
    return connection.execute("\n".join(query), params).fetchall()


def list_assets_for_preview(
    connection: sqlite3.Connection,
    asset_type: str | None = None,
    kind: str = "preview",
    limit: int | None = None,
    paths: list[Path] | None = None,
    paths_are_files: bool = False,
):
    query = [
        """
        SELECT
            assets.asset_id,
            assets.asset_type,
            assets.canonical_path,
            assets.extension,
            json_extract(assets.metadata_json, '$.width') AS width,
            json_extract(assets.metadata_json, '$.height') AS height,
            assets.metadata_json AS metadata_json,
            preview_entries.relative_path AS existing_relative_path,
            preview_entries.status AS existing_status,
            EXISTS (SELECT 1 FROM asset_colors c WHERE c.asset_id = assets.asset_id) AS has_colors,
            EXISTS (SELECT 1 FROM asset_visual v WHERE v.asset_id = assets.asset_id AND v.phash IS NOT NULL) AS has_visual
        FROM assets
        LEFT JOIN preview_entries
            ON preview_entries.asset_id = assets.asset_id
           AND preview_entries.kind = ?
        WHERE assets.exists_on_disk = 1
        """
    ]
    params: list[object] = [kind]
    if kind != "preview":
        query.append("AND assets.asset_type != 'audio'")
    elif asset_type in (None, "audio"):
        # A track needs a thumbnail only for embedded art. Include old
        # catalogs (no flag yet) and covers just removed by a tag editor.
        query.append("""AND (assets.asset_type != 'audio'
                         OR COALESCE(json_extract(assets.metadata_json, '$.has_cover'), 1)
                         OR preview_entries.status = 'ready')""")
    if asset_type:
        query.append("AND assets.asset_type = ?")
        params.append(asset_type)
    if paths:
        if paths_are_files:
            names = list(dict.fromkeys(str(target_path) for target_path in paths))
            if names:
                chunks = [names[i : i + 500] for i in range(0, len(names), 500)]
                clauses = [f"assets.canonical_path IN ({', '.join('?' * len(chunk))})" for chunk in chunks]
                query.append(f"AND ({' OR '.join(clauses)})")
                for chunk in chunks:
                    params.extend(chunk)
        else:
            path_clauses: list[str] = []
            for target_path in paths:
                resolved = target_path.resolve()
                if resolved.is_dir():
                    path_clauses.append("(assets.canonical_path = ? OR assets.canonical_path LIKE ?)")
                    params.append(str(resolved))
                    params.append(f"{resolved}{os.sep}%")
                else:
                    # As the catalog has it: a folder on the way can be a link by now.
                    names = list(dict.fromkeys((str(target_path), str(resolved))))
                    path_clauses.append(f"assets.canonical_path IN ({', '.join('?' * len(names))})")
                    params.extend(names)
            if path_clauses:
                query.append(f"AND ({' OR '.join(path_clauses)})")
    query.append(
        """
        ORDER BY
            CASE WHEN preview_entries.relative_path IS NULL OR preview_entries.status != 'ready' THEN 0 ELSE 1 END,
            assets.asset_type,
            assets.stem
        """
    )
    if limit is not None:
        query.append("LIMIT ?")
        params.append(limit)
    return connection.execute("\n".join(query), params).fetchall()


def list_assets_for_annotation(
    connection: sqlite3.Connection,
    *,
    asset_type: str | None = "image",
    only_missing: bool = True,
    asset_ids: list[str] | None = None,
    collection_id: str | list[str] | None = None,
    limit: int | None = None,
    include_descendants: bool = False,
    import_job_ids: list[str] | None = None,
) -> list[sqlite3.Row]:
    """Assets eligible for AI annotation, with their best preview path.

    - only_missing=True restricts to assets that have NO annotation row yet
      (the default for "annotate all" / "annotate un-annotated").
    - asset_ids scopes to an explicit selection (multi-select right-click).
    - collection_id scopes to a folder/collection, or to several (a photo in
      two of them comes once); include_descendants takes the folders under
      them too.
    - import_job_ids scopes to the photos those imports added (annotating
      on import: import_followups.import_scope).
    Returns rows with asset_id, canonical_path, extension, and ready preview
    relative paths (preview-hd preferred) for the batch encoder.
    """
    joins = [
        "LEFT JOIN preview_entries AS hd ON hd.asset_id = assets.asset_id AND hd.kind = 'preview-hd' AND hd.status = 'ready'",
        "LEFT JOIN preview_entries AS sd ON sd.asset_id = assets.asset_id AND sd.kind = 'preview' AND sd.status = 'ready'",
        "LEFT JOIN asset_ai_annotations AS anno ON anno.asset_id = assets.asset_id",
    ]
    where = ["assets.exists_on_disk = 1"]
    params: list[object] = []

    if collection_id:
        roots = [collection_id] if isinstance(collection_id, str) else collection_id
        scope = dict.fromkeys(found for root in roots for found in scope_collection_ids(connection, root, include_descendants))
        members_sql, members_params = members_subquery(list(scope))
        where.append(members_sql)
        params.extend(members_params)
    # "image" (the default) means what the gallery shows as photos: images,
    # videos (the multi-frame path) and RAWs imported as photos of their own.
    # A RAW that is only a JPG's "Add RAW Sources" source is not one (no
    # registry row of its own), nor the RAW of a merged RAW+JPG pair: its JPG
    # is the photo. Only an explicit "raw" narrows to raw.
    if asset_type == "raw":
        where.append("assets.asset_type = 'raw'")
    else:
        where.append(
            "(assets.asset_type IN ('image', 'video') OR (assets.asset_type = 'raw'"
            " AND EXISTS (SELECT 1 FROM image_lookup_registry AS reg_raw WHERE reg_raw.image_asset_id = assets.asset_id)"
            f" AND {HIDDEN_RAW_CLAUSE}))"
        )
    if only_missing:
        where.append("anno.asset_id IS NULL")
    if asset_ids:
        placeholders = ",".join("?" for _ in asset_ids)
        where.append(f"assets.asset_id IN ({placeholders})")
        params.extend(asset_ids)
    if import_job_ids is not None:
        from .import_followups import import_scope

        scope_sql, scope_params = import_scope(connection, import_job_ids)
        where.append(scope_sql)
        params.extend(scope_params)

    sql = f"""
        SELECT
            assets.asset_id,
            assets.asset_type,
            assets.canonical_path,
            assets.extension,
            hd.relative_path AS preview_hd_relative_path,
            sd.relative_path AS preview_relative_path
        FROM assets
        {' '.join(joins)}
        WHERE {' AND '.join(where)}
        ORDER BY assets.asset_type, assets.stem
    """
    if limit is not None:
        sql += "\n        LIMIT ?"
        params.append(limit)
    return connection.execute(sql, params).fetchall()


def annotation_scope(rows: list[sqlite3.Row]) -> str:
    """Bind approval to the exact eligible photos, even if a folder changes."""
    ids = sorted(row["asset_id"] for row in rows)
    return sha256(json.dumps(ids, separators=(",", ":")).encode()).hexdigest()


def count_assets_for_annotation(
    connection: sqlite3.Connection,
    *,
    asset_type: str | None = "image",
    only_missing: bool = True,
    asset_ids: list[str] | None = None,
    collection_id: str | list[str] | None = None,
    include_descendants: bool = False,
    import_job_ids: list[str] | None = None,
) -> int:
    """How many assets a batch-annotation job would process (for UI counts)."""
    rows = list_assets_for_annotation(
        connection,
        asset_type=asset_type,
        only_missing=only_missing,
        asset_ids=asset_ids,
        collection_id=collection_id,
        include_descendants=include_descendants,
        import_job_ids=import_job_ids,
    )
    return len(rows)


def upsert_preview_entry(
    connection: sqlite3.Connection,
    asset_id: str,
    kind: str,
    relative_path: str,
    width: int | None,
    height: int | None,
    status: str,
    commit: bool = True,
) -> None:
    connection.execute(
        """
        INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
            relative_path = excluded.relative_path,
            width = excluded.width,
            height = excluded.height,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        """,
        (_preview_cache_key(asset_id, kind), asset_id, kind, relative_path, width, height, status),
    )
    if commit:
        connection.commit()


# A preview of the picture its file had before it was written anew.
STALE_PREVIEW = "stale"


def mark_previews_stale(connection: sqlite3.Connection, asset_id: str) -> None:
    """In the transaction that takes in the new file's size and time (no
    commit here): making the previews comes after it, and a process stopped in
    between left the old picture's as if they were the file's, for good. The
    next pass makes a stale one anew (PreviewService.generate_batch)."""
    connection.execute("UPDATE preview_entries SET status = ? WHERE asset_id = ?", (STALE_PREVIEW, asset_id))


def dedupe_preview_entries(connection: sqlite3.Connection, commit: bool = True) -> int:
    """One preview row per (asset, kind); returns how many rows it removed.

    split_shared_asset_ids used to share the original's previews under its
    own key, so the first regeneration added a second row and the browse join
    showed the photo four times. Keeps a ready row, the one regeneration
    writes when there is one. The files stay: a shared row points at another
    asset's preview."""
    groups = connection.execute(
        "SELECT asset_id, kind FROM preview_entries GROUP BY asset_id, kind HAVING COUNT(*) > 1"
    ).fetchall()
    removed = 0
    for asset_id, kind in groups:
        own_key = _preview_cache_key(asset_id, kind)
        rows = connection.execute(
            "SELECT cache_key, status, updated_at FROM preview_entries WHERE asset_id = ? AND kind = ?",
            (asset_id, kind),
        ).fetchall()
        keep = max(rows, key=lambda r: (r["status"] == "ready", r["cache_key"] == own_key, r["updated_at"]))
        removed += connection.execute(
            "DELETE FROM preview_entries WHERE asset_id = ? AND kind = ? AND cache_key != ?",
            (asset_id, kind, keep["cache_key"]),
        ).rowcount
    if commit and removed:
        connection.commit()
    return removed


def upsert_catalog_root(connection: sqlite3.Connection, root_type: str, path: Path, commit: bool = True) -> None:
    digest = sha1(f"{root_type}:{path.resolve()}".encode()).hexdigest()[:20]
    was = connection.execute("SELECT root_type FROM catalog_roots WHERE path = ?", (str(path.resolve()),)).fetchone()
    if was is not None and (was[0], root_type) == ("raw", "image"):
        match_from(connection, str(path.resolve()))
    connection.execute(
        """
        INSERT INTO catalog_roots (root_id, root_type, path)
        VALUES (?, ?, ?)
        ON CONFLICT(path) DO UPDATE SET
            root_type = excluded.root_type,
            is_active = 1,
            updated_at = CURRENT_TIMESTAMP
        """,
        (f"root_{digest}", root_type, str(path.resolve())),
    )
    if commit:
        connection.commit()


def list_catalog_roots(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT root_id, root_type, path, is_active, created_at, updated_at
        FROM catalog_roots
        WHERE is_active = 1
        ORDER BY root_type, path
        """
    ).fetchall()


# The files of the library's photos: where the gallery has each one, where its own record and
# its RAW's are (of a RAW in two folders, that can be the other copy), and those of another
# catalog; and the RAWs photos are matched to. Not every record is of one: a RAW whose source
# was removed keeps its record while a photo remembers that it was ruled out.
_ORIGINALS_SQL = """
    SELECT image_path FROM image_lookup_registry
    UNION SELECT path FROM raw_metadata_cache
    UNION SELECT canonical_path FROM assets WHERE asset_id IN (
        SELECT image_asset_id FROM image_lookup_registry
        UNION ALL SELECT raw_asset_id FROM image_lookup_registry WHERE raw_asset_id IS NOT NULL
        UNION ALL SELECT asset_id FROM catalog_source_items WHERE asset_id IS NOT NULL
    )
"""


def originals_outside_roots(connection: sqlite3.Connection) -> list[str]:
    """The library's originals that no folder on the import's list holds: those
    linked again or moved to somewhere else, and those of another catalog.
    The app shows files under a folder on that list, and these besides, each
    by itself: the folder one is in now is not the library's to read, nor to
    import. By the paths alone; no disk is looked at.

    What is on a drive that was imported whole (D:\\) is listed too: the app
    opens no whole drive (electron/media/allowlist.js)."""
    roots = {str(row["path"]) for row in list_catalog_roots(connection)}
    held: dict[str, bool] = {}

    def is_held(folder: str) -> bool:
        if folder not in held:
            parent = os.path.dirname(folder)
            held[folder] = parent != folder and (folder in roots or is_held(parent))
        return held[folder]

    paths = (str(row[0]) for row in connection.execute(_ORIGINALS_SQL))
    return [path for path in paths if path not in roots and not is_held(os.path.dirname(path))]


def list_repaint_history(connection: sqlite3.Connection, asset_path: str, *, catalog_root: Path | None = None) -> list[dict]:
    """Every AI repaint of the photo at *asset_path*, the newest first: those
    their jobs say were made of it, and those in its resource set. The set
    also has the copies saved of the photo and what was made of those, so
    `parent_asset_id` says what each was made of (repaint_origin): that may
    have left the library. None where it is not known.

    With *catalog_root*, each record carries `preview_path`: the version's
    512 px catalog preview, so a list of versions can show what each one
    looks like without opening the full file."""
    photo = connection.execute(
        """
        SELECT asset_id FROM asset_files WHERE path = ?
        """,
        (asset_path,),
    ).fetchone()
    if not photo:
        return []

    # A photo that was removed and added again may not be in the set of its
    # repaints, and a RAW is in none: of that, those of the RAW itself.
    photo_id = photo["asset_id"]
    resource_set = get_resource_set_for_asset(connection, photo_id)
    set_id = resource_set["set_id"] if resource_set else None
    jobs = repaint_jobs(connection)
    of_photo = {photo_id}
    asked_for = []
    for asset_id, asked in jobs.items():
        if asked["origin_asset_id"] in of_photo or asked["origin_path"] == asset_path:
            asked_for.append(asset_id)
            if set_id:
                of_photo.add(asset_id)
    repaints = connection.execute(
        """
        SELECT assets.asset_id, assets.canonical_path, rsi.set_id, rsi.parent_asset_id,
               pe.relative_path AS preview_relative_path
        FROM assets
        LEFT JOIN resource_set_items rsi ON rsi.asset_id = assets.asset_id
        LEFT JOIN preview_entries pe ON pe.asset_id = assets.asset_id AND pe.kind = 'preview'
        WHERE assets.asset_id IN (
            SELECT asset_id FROM resource_set_items WHERE set_id = ? AND version_kind = 'ai_repaint'
            UNION SELECT value FROM json_each(?)
        )
        ORDER BY assets.created_at, assets.rowid
        """,
        (set_id, json.dumps(asked_for)),
    ).fetchall()

    results = []
    listed = {photo_id}
    for repaint in repaints:
        made_of = repaint_origin(connection, jobs, repaint["asset_id"], repaint["parent_asset_id"])
        if made_of not in listed and (set_id is None or repaint["set_id"] != set_id):
            continue
        listed.add(repaint["asset_id"])
        preview_relative = repaint["preview_relative_path"]
        entry: dict = {
            "asset_id": repaint["asset_id"],
            "output_path": repaint["canonical_path"],
            "preview_path": str((catalog_root / preview_relative).resolve()) if catalog_root and preview_relative else None,
            "parent_asset_id": made_of,
        }
        job = jobs.get(repaint["asset_id"])
        if job:  # what it was made with
            payload = json.loads(job["payload_json"])
            result = json.loads(job["result_json"])
            entry.update({
                "job_id": job["job_id"],
                "input_path": payload.get("input_path"),
                "prompt": result.get("prompt") or payload.get("prompt", ""),
                "provider": result.get("provider") or payload.get("provider"),
                "model": result.get("model"),
                "temperature": payload.get("temperature"),
                "aspect_ratio": payload.get("aspect_ratio"),
                "resolution": payload.get("image_size"),
                "created_at": job["created_at"],
                "finished_at": job["updated_at"],  # nothing writes a job that is done
            })
        results.append(entry)
    return results[::-1]


def rejected_raw_sources(connection: sqlite3.Connection, image_asset_id: str) -> set[str]:
    return {
        str(row[0])
        for row in connection.execute(
            "SELECT parent_asset_id FROM asset_links WHERE child_asset_id = ? AND relation_type = ?",
            (image_asset_id, NOT_SOURCE_OF),
        )
    }


def confirm_match(connection: sqlite3.Connection, image_path: Path, raw_asset_id: str) -> None:
    registry = get_registry(connection, image_path)
    if registry is None:
        raise ValueError(f"no registry entry for {image_path}")
    if raw_asset_id == registry["image_asset_id"]:
        raise ValueError("a photo is not made from itself")

    # Confirmed after all: no longer one the user ruled out.
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = ?",
        (raw_asset_id, registry["image_asset_id"], NOT_SOURCE_OF),
    )
    connection.execute(
        """
        UPDATE image_lookup_registry
        SET raw_asset_id = ?, match_status = 'manual_confirmed', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE image_path = ?
        """,
        (raw_asset_id, str(image_path.resolve())),
    )
    link_assets(
        connection,
        parent_asset_id=raw_asset_id,
        child_asset_id=registry["image_asset_id"],
        relation_type="source_of",
        confidence=max(float(registry["score"]), 0.7),
        confirmed_by="user",
    )
    connection.commit()


def reject_match(
    connection: sqlite3.Connection, image_path: Path, raw_asset_id: str, *, manual_review: float,
) -> dict[str, Any]:
    """The user says `raw_asset_id` is not the RAW the photo came from. That
    is remembered (an asset link, NOT_SOURCE_OF), so matching again doesn't
    offer it; a link that bound the two goes. The photo moves on to the next
    candidate it scored that is still worth confirming (`manual_review` and
    up), or to none. Returns its new status and RAW."""
    registry = get_registry(connection, image_path)
    if registry is None:
        raise ValueError(f"no registry entry for {image_path}")
    image_asset_id = str(registry["image_asset_id"])
    link_assets(
        connection,
        parent_asset_id=raw_asset_id,
        child_asset_id=image_asset_id,
        relation_type=NOT_SOURCE_OF,
        confidence=1.0,
        confirmed_by="user",
    )
    connection.execute(
        "DELETE FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ? AND relation_type = 'source_of'",
        (raw_asset_id, image_asset_id),
    )
    rejected = rejected_raw_sources(connection, image_asset_id)
    remaining = [
        c for c in candidates_of(connection, image_asset_id, registry["candidate_json"])
        if str(c.get("raw_asset_id")) not in rejected
        # Its source may have been removed since it was scored (raw_sources.py).
        and connection.execute(
            "SELECT 1 FROM raw_metadata_cache WHERE raw_asset_id = ?", (str(c.get("raw_asset_id")),),
        ).fetchone()
    ]
    following = remaining[0] if remaining and float(remaining[0].get("score") or 0) >= manual_review else None
    status = "pending_confirmation" if following else "unmatched"
    next_raw = str(following["raw_asset_id"]) if following else None
    connection.execute(
        """
        UPDATE image_lookup_registry
        SET raw_asset_id = ?, match_status = ?, score = ?, feature_vector_json = ?, candidate_json = ?,
            confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE image_path = ?
        """,
        (
            next_raw,
            status,
            float(remaining[0].get("score") or 0) if remaining else 0.0,
            _json((remaining[0].get("feature_vector") or {}) if remaining else {}),
            _json(remaining),
            str(image_path.resolve()),
        ),
    )
    connection.commit()
    return {"status": status, "raw_asset_id": next_raw}


def list_pending(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT image_path, image_asset_id, score, candidate_json
        FROM image_lookup_registry
        WHERE match_status = 'pending_confirmation'
        ORDER BY updated_at DESC
        """
    ).fetchall()


def get_duplicate_assets(connection: sqlite3.Connection, asset_id: str) -> list[sqlite3.Row]:
    """Find other export assets with the same fingerprint (content duplicates)."""
    row = connection.execute(
        "SELECT fingerprint FROM assets WHERE asset_id = ?", (asset_id,)
    ).fetchone()
    if not row or not row["fingerprint"]:
        return []
    return connection.execute(
        """
        SELECT asset_id, canonical_path AS image_path, stem
        FROM assets
        WHERE fingerprint = ? AND asset_id != ? AND asset_type = 'image'
        ORDER BY canonical_path
        """,
        (row["fingerprint"], asset_id),
    ).fetchall()


def set_asset_rating(
    connection: sqlite3.Connection,
    asset_ids: list[str],
    rating: int | None,
    commit: bool = True,
) -> int:
    normalized = None if rating is None else max(0, min(5, int(rating)))
    updated = 0
    for asset_id in asset_ids:
        updated += connection.execute(
            """
            UPDATE assets
            SET app_rating = ?, rating_origin = 'user', updated_at = CURRENT_TIMESTAMP
            WHERE asset_id = ?
            """,
            (normalized, asset_id),
        ).rowcount
    if commit:
        connection.commit()
    return updated


def set_asset_description(
    connection: sqlite3.Connection,
    asset_ids: list[str],
    text: str | None,
    commit: bool = True,
) -> int:
    """The description the user wrote for these photos. Empty is a choice
    too: nothing shows, AI caption or not. None hands the field back to the
    AI's caption."""
    value = None if text is None else text.strip()
    updated = 0
    for asset_id in asset_ids:
        updated += connection.execute(
            "UPDATE assets SET user_description = ?, updated_at = CURRENT_TIMESTAMP WHERE asset_id = ?",
            (value, asset_id),
        ).rowcount
    if commit:
        connection.commit()
    return updated


DISPLAY_SHAPES = ("portrait", "landscape", "square")


def set_display_shape(connection: sqlite3.Connection, asset_id: str, shape: str | None, commit: bool = True) -> None:
    """Record how the photo shows (preview_service.preview_shape); '' when
    its thumbnail couldn't be read, so the catch-up doesn't retry forever."""
    value = shape if shape in DISPLAY_SHAPES else ""
    connection.execute("UPDATE assets SET display_shape = ? WHERE asset_id = ?", (value, asset_id))
    if commit:
        connection.commit()


def list_assets_missing_display_shape(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    """Photos with a thumbnail whose shape was never read (catalogs from
    before it was recorded, thumbnails made by an older build)."""
    return connection.execute(
        """
        SELECT assets.asset_id, preview_entries.relative_path
        FROM assets
        JOIN preview_entries
          ON preview_entries.asset_id = assets.asset_id
         AND preview_entries.kind = 'preview'
         AND preview_entries.status = 'ready'
         AND preview_entries.relative_path != ''
        WHERE assets.display_shape IS NULL
        ORDER BY assets.asset_id
        """
    ).fetchall()


def count_assets_missing_display_shape(connection: sqlite3.Connection) -> int:
    return int(connection.execute(
        """
        SELECT COUNT(*)
        FROM assets
        JOIN preview_entries
          ON preview_entries.asset_id = assets.asset_id
         AND preview_entries.kind = 'preview'
         AND preview_entries.status = 'ready'
         AND preview_entries.relative_path != ''
        WHERE assets.display_shape IS NULL
        """
    ).fetchone()[0])


# A flag's stored value: 1 picked, -1 rejected, 0 none (cleared, like a
# cleared rating — never NULL once the user has touched it).
FLAG_VALUES = {"pick": 1, "reject": -1, "none": 0}


def set_asset_flag(
    connection: sqlite3.Connection,
    asset_ids: list[str],
    flag: str,
    commit: bool = True,
) -> int:
    if flag not in FLAG_VALUES:
        raise ValueError(f"unknown flag: {flag}")
    value = FLAG_VALUES[flag]
    updated = 0
    for asset_id in asset_ids:
        updated += connection.execute(
            """
            UPDATE assets
            SET app_flag = ?, flag_origin = 'user', updated_at = CURRENT_TIMESTAMP
            WHERE asset_id = ?
            """,
            (value, asset_id),
        ).rowcount
    if commit:
        connection.commit()
    return updated


def list_collage_sources(connection: sqlite3.Connection, asset_id: str) -> list[sqlite3.Row]:
    """Source assets composing this collage, in recipe order."""
    return connection.execute(
        """
        SELECT al.child_asset_id AS source_asset_id,
               json_extract(al.recipe_json, '$.sort_order') AS sort_order,
               a.stem, a.canonical_path AS image_path,
               pe.relative_path AS preview_relative_path
        FROM asset_links al
        JOIN assets a ON a.asset_id = al.child_asset_id
        LEFT JOIN preview_entries pe ON pe.asset_id = al.child_asset_id AND pe.kind = 'preview'
        WHERE al.parent_asset_id = ? AND al.relation_type = 'collage_source'
        ORDER BY json_extract(al.recipe_json, '$.sort_order')
        """,
        (asset_id,),
    ).fetchall()


def list_collages_using_asset(connection: sqlite3.Connection, asset_id: str) -> list[sqlite3.Row]:
    """Collages that include this asset as a source."""
    return connection.execute(
        """
        SELECT al.parent_asset_id AS collage_asset_id,
               a.stem, a.canonical_path AS image_path,
               pe.relative_path AS preview_relative_path
        FROM asset_links al
        JOIN assets a ON a.asset_id = al.parent_asset_id
        LEFT JOIN preview_entries pe ON pe.asset_id = al.parent_asset_id AND pe.kind = 'preview'
        WHERE al.child_asset_id = ? AND al.relation_type = 'collage_source'
        """,
        (asset_id,),
    ).fetchall()
