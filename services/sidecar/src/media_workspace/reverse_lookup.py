from __future__ import annotations

import dataclasses
import json
import os
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from difflib import SequenceMatcher
from pathlib import Path
from sqlite3 import Row
from typing import Any

from . import exiftool, formats, source_presence
from .audio import probe as probe_audio
from .config import Thresholds
from .db import (
    get_registry,
    load_capture_ids,
    load_raw_cache,
    load_raw_candidates,
    load_raw_candidates_by_camera,
    load_raw_candidates_by_camera_token,
    load_raw_candidates_by_capture_window,
    load_raw_candidates_taken_between,
    rejected_raw_sources,
    upsert_catalog_root,
    upsert_clip_asset,
    upsert_image_asset,
    upsert_raw_asset,
    upsert_registry,
)
from .db.maintenance import claim_moved_original
from .db.raw_pairs import pair_asset
from .file_types import in_catalog_pictures, is_ignored_path
from .metadata import (
    camera_stem_token,
    extract_image_candidate,
    extract_raw_metadata,
    iso_mtime,
    normalize_stem,
    quick_fingerprint_from_handle,
    sidecar_path,
    sidecar_rating,
    stable_asset_id,
    stem_alnum_key,
)
from .metadata import (
    stem_key as compute_stem_key,
)
from .models import ImageCandidate, MatchDecision
from .progress import ProgressCallback, report_progress
from .source_readiness import SourceNotReadyError, validate_source_ready
from .video import is_video
from .video import probe as probe_video

# Files indexed per commit. One: the next file's metadata read (ExifTool,
# LibRaw — seconds for a 200 MB RAW on a drive) must not run inside an open
# write transaction, or every other process waiting on the catalog gives up
# after its busy timeout ("database is locked", 0.5.8 report).
RESOLVE_BATCH_COMMIT_SIZE = 1
# An import hands its photos on in batches this size, or whatever it has
# after this long (a slow disk still shows progress).
IMPORT_BATCH_SIZE = 100
IMPORT_BATCH_SECONDS = 8.0
# The files an import couldn't read are counted in full; this many are named.
UNREADABLE_LISTED = 20
RECALL_LIMIT = 200


def _previous_asset_signature(connection, path: Path) -> tuple[str, int, str] | None:
    row = connection.execute(
        """
        SELECT assets.fingerprint, assets.file_size, assets.modified_time
        FROM asset_files
        JOIN assets ON assets.asset_id = asset_files.asset_id
        WHERE asset_files.path = ?
        LIMIT 1
        """,
        (str(path.resolve()),),
    ).fetchone()
    if row is None:
        return None
    return str(row["fingerprint"]), int(row["file_size"]), str(row["modified_time"])


def _content_changed(previous: tuple[str, int, str] | None, fingerprint: str, file_size: int, modified_time: str) -> bool:
    return previous is not None and previous != (str(fingerprint), int(file_size), str(modified_time))


class _UnsetType:
    pass


_UNSET = _UnsetType()
_STAT_WORKERS = 8
_STAT_CHUNK_SIZE = 256
_STAT_PARALLEL_MIN = 16


def _stat_or_none(path: Path) -> os.stat_result | None:
    try:
        return path.stat()
    except OSError:
        return None


def _sidecar_for(path: Path, sidecars_by_dir: dict[Path, dict[str, Path]] | None) -> Path | None:
    """The XMP sidecar beside `path`, answered from the directory listing when
    `path.parent` was already walked — avoiding four negative `stat` round
    trips per photo on a network share where no sidecars exist."""
    if sidecars_by_dir is None or path.parent not in sidecars_by_dir:
        return sidecar_path(path)
    dir_sidecars = sidecars_by_dir[path.parent]
    if not dir_sidecars:
        return None
    lower_map: dict[str, Path] | None = None
    case_insensitive = os.name == "nt" or sys.platform == "darwin"
    for stem in (path.with_suffix(""), path):
        for extension in (".xmp", ".XMP"):
            exact = dir_sidecars.get(stem.name + extension)
            if exact is not None:
                return exact
        if case_insensitive:
            if lower_map is None:
                lower_map = {name.lower(): p for name, p in dir_sidecars.items()}
            matched = lower_map.get((stem.name + ".xmp").lower())
            if matched is not None:
                return matched
    return None


def unchanged_asset_id(
    connection,
    path: Path,
    *,
    stat_result: os.stat_result | None | _UnsetType = _UNSET,
    known_row: Row | None | _UnsetType = _UNSET,
    sidecars_by_dir: dict[Path, dict[str, Path]] | None = None,
) -> str | None:
    """The asset this file is when the catalog holds it as it is on disk:
    present, the same size and mtime, its XMP sidecar as it was (Lightroom
    re-rates a RAW by writing only the sidecar). An import has nothing to
    read in such a file; a watched folder doesn't import it at all
    (watched.changed_media). None for anything else, unreadable files too."""
    if isinstance(known_row, _UnsetType):
        known: Row | None = connection.execute(
            """
            SELECT assets.asset_id, assets.file_size, assets.modified_time, assets.exists_on_disk,
                   json_extract(assets.metadata_json, '$.sidecar_modified_time') AS sidecar_modified_time
            FROM asset_files
            JOIN assets ON assets.asset_id = asset_files.asset_id
            WHERE asset_files.path = ?
            LIMIT 1
            """,
            (str(path),),
        ).fetchone()
    else:
        known = known_row
    if known is None or int(known["exists_on_disk"]) != 1:
        return None
    if isinstance(stat_result, _UnsetType):
        try:
            stat = path.stat()
        except OSError:
            return None
    else:
        if stat_result is None:
            return None
        stat = stat_result
    if int(stat.st_size) != int(known["file_size"] or 0) or iso_mtime(path, stat) != str(known["modified_time"] or ""):
        return None
    sidecar = _sidecar_for(path, sidecars_by_dir)
    if (iso_mtime(sidecar) if sidecar is not None else None) != known["sidecar_modified_time"]:
        return None
    return str(known["asset_id"])


def _parse_time(value: str | None) -> datetime | None:
    """A capture time as the camera's clock showed it. Catalogs from before
    capture times dropped their (wrong) +00:00 hold both forms until
    migrated; comparing the two would raise, so the offset is dropped."""
    if not value:
        return None
    try:
        return datetime.fromisoformat(value).replace(tzinfo=None)
    except ValueError:
        return None


def stem_similarity(image_stem: str, raw_stem: str) -> float:
    return SequenceMatcher(None, image_stem.lower(), raw_stem.lower()).ratio()


def timestamp_score(image_time: str | None, raw_time: str | None) -> float:
    image_dt = _parse_time(image_time)
    raw_dt = _parse_time(raw_time)
    if not image_dt or not raw_dt:
        return 0.0
    delta = abs((image_dt - raw_dt).total_seconds())
    if delta <= 5:
        return 1.0
    if delta <= 60:
        return 0.85
    if delta <= 5 * 60:
        return 0.6
    if delta <= 60 * 60:
        return 0.3
    return 0.0


def camera_score(export: ImageCandidate, raw: Row) -> float:
    if not export.camera_model or not raw["camera_model"]:
        return 0.0
    return 1.0 if export.camera_model.lower() == raw["camera_model"].lower() else 0.0


def lens_score(export: ImageCandidate, raw: Row) -> float:
    if not export.lens_model or not raw["lens_model"]:
        return 0.0
    return 1.0 if export.lens_model.lower() == raw["lens_model"].lower() else 0.0


def aspect_score(export: ImageCandidate, raw: Row) -> float:
    image_ratio = export.aspect_ratio
    raw_ratio = raw["aspect_ratio"]
    if image_ratio is None or raw_ratio is None:
        return 0.0
    delta = abs(image_ratio - raw_ratio)
    if delta <= 0.01:
        return 1.0
    if delta <= 0.05:
        return 0.6
    return 0.0


def exact_stem_key_score(export: ImageCandidate, raw: Row) -> float:
    return 1.0 if export.stem_key == raw["stem_key"] else 0.0


def alnum_stem_key_score(export: ImageCandidate, raw: Row) -> float:
    image_key = stem_alnum_key(export.stem)
    raw_key = stem_alnum_key(raw["stem"])
    if not image_key or not raw_key:
        return 0.0
    return 1.0 if image_key == raw_key else 0.0


def filename_family_veto(export: ImageCandidate, raw: Row) -> bool:
    if not export.stem_key or not raw["stem_key"]:
        return False
    ratio = stem_similarity(export.stem_key, raw["stem_key"])
    return ratio < 0.35 and exact_stem_key_score(export, raw) == 0 and alnum_stem_key_score(export, raw) == 0


def camera_veto(export: ImageCandidate, raw: Row) -> bool:
    if not export.camera_model or not raw["camera_model"]:
        return False
    return export.camera_model.lower() != raw["camera_model"].lower()


def capture_time_veto(export: ImageCandidate, raw: Row) -> bool:
    image_dt = _parse_time(export.capture_time)
    if not image_dt or not raw["capture_time"]:
        return False
    raw_dt = _parse_time(raw["capture_time"])
    if not raw_dt:
        return False
    return abs(image_dt - raw_dt) > timedelta(hours=6)


def veto_reasons(export: ImageCandidate, raw: Row) -> list[str]:
    reasons: list[str] = []
    if filename_family_veto(export, raw):
        reasons.append("filename_family_conflict")
    if camera_veto(export, raw):
        reasons.append("camera_model_conflict")
    if capture_time_veto(export, raw):
        reasons.append("capture_time_window_exceeded")
    return reasons


def score_candidate(export: ImageCandidate, raw: Row) -> tuple[float, dict[str, float]]:
    features = {
        "exact_stem_key": exact_stem_key_score(export, raw),
        "alnum_stem_key": alnum_stem_key_score(export, raw),
        "stem_similarity": stem_similarity(export.stem_key, raw["stem_key"]),
        "capture_time": timestamp_score(export.capture_time, raw["capture_time"]),
        "camera_model": camera_score(export, raw),
        "lens_model": lens_score(export, raw),
        "aspect_ratio": aspect_score(export, raw),
    }
    weights = {
        "exact_stem_key": 0.62,
        "alnum_stem_key": 0.14,
        "stem_similarity": 0.12,
        "capture_time": 0.06,
        "camera_model": 0.03,
        "lens_model": 0.01,
        "aspect_ratio": 0.02,
    }
    total = sum(features[name] * weight for name, weight in weights.items())
    return round(total, 4), features


def recall_candidates(connection, export: ImageCandidate) -> list[Row]:
    rows = load_raw_candidates(connection, export.stem_key, limit=RECALL_LIMIT)
    if rows:
        return rows
    image_camera_token = camera_stem_token(export.stem)
    if image_camera_token:
        rows = load_raw_candidates_by_camera_token(connection, image_camera_token, limit=RECALL_LIMIT)
        if rows:
            return rows
        return []
    if export.capture_time:
        rows = load_raw_candidates_by_capture_window(
            connection,
            export.capture_time,
            camera_model=export.camera_model,
            limit=RECALL_LIMIT,
        )
        if rows:
            return rows
    if export.camera_model:
        rows = load_raw_candidates_by_camera(connection, export.camera_model, limit=RECALL_LIMIT)
        if rows:
            return rows
    return load_raw_cache(connection, limit=RECALL_LIMIT)


# ── Matching by camera body and shot (#416) ──
# A RAW renamed by a rule and kept on another drive shares no name with the
# camera's JPG, but the two carry the same record of the shot: the body's
# serial, its shutter count or ImageUniqueID, the capture time to the
# sub-second (metadata.capture_ids). This route scores that, beside the name
# route above, which it leaves as it is: a candidate's score is the higher of
# the two. docs/raw-source-metadata-matching.md.

# One release writes one capture time into both files; 2 s as RAW+JPG pairs.
CAPTURE_WINDOW = timedelta(seconds=2)
CAPTURE_RECALL_LIMIT = 50
SAME, CONFLICT, UNKNOWN = "same", "conflict", "unknown"
# On the name route's scale: auto-bind at 0.90, confirm from 0.70 (Thresholds).
METADATA_SCORES = {
    "same_shot": 0.98,     # same body, same shot number
    "same_subsec": 0.95,   # same body, same capture time to the sub-second
    "same_shot_no_body": 0.88,
    "same_body": 0.85,     # same body and second, nothing tells shots apart
    "same_time": 0.75,     # same camera model and second
}
# From here the metadata route says it is this very shot: such a candidate
# ranks above any it doesn't say that of, whatever their names score.
METADATA_CERTAIN = METADATA_SCORES["same_subsec"]


def _ids(value: dict[str, Any] | None) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def serial_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """One body or two. A public and an internal serial are different
    numbers for the same body (a Lightroom export of a Sony RAW): unknown."""
    image_serial, raw_serial = image_ids.get("serial"), raw_ids.get("serial")
    if not image_serial or not raw_serial:
        return UNKNOWN
    image_kind, _, image_value = str(image_serial).partition(":")
    raw_kind, _, raw_value = str(raw_serial).partition(":")
    if image_kind != raw_kind:
        return UNKNOWN
    return SAME if image_value == raw_value else CONFLICT


def shot_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """One shot or two, by the numbers the body gives each shot. Lightroom's
    aux:ImageNumber is the shutter count for some makes only: agreeing with
    it says one shot, differing from it says nothing."""
    same = False
    for key in ("unique_id", "shot_count"):
        image_value, raw_value = image_ids.get(key), raw_ids.get(key)
        if image_value is None or raw_value is None:
            continue
        if image_value != raw_value:
            return CONFLICT
        same = True
    for one, other in ((image_ids, raw_ids), (raw_ids, image_ids)):
        number = one.get("aux_image_number")
        if number is not None and number == other.get("shot_count"):
            same = True
    return SAME if same else UNKNOWN


def subsec_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """The capture time's fraction of a second, to the digits both wrote."""
    image_subsec, raw_subsec = image_ids.get("subsec"), raw_ids.get("subsec")
    if not image_subsec or not raw_subsec:
        return UNKNOWN
    digits = min(len(str(image_subsec)), len(str(raw_subsec)))
    return SAME if str(image_subsec)[:digits] == str(raw_subsec)[:digits] else CONFLICT


def taken_together(export: ImageCandidate, raw: Row) -> bool:
    """Same camera model, within CAPTURE_WINDOW: the metadata route looks no
    further at anything else."""
    if not export.camera_model or not raw["camera_model"] or camera_veto(export, raw):
        return False
    image_dt, raw_dt = _parse_time(export.capture_time), _parse_time(raw["capture_time"])
    return image_dt is not None and raw_dt is not None and abs(image_dt - raw_dt) <= CAPTURE_WINDOW


def metadata_score(
    export: ImageCandidate, raw: Row, raw_ids: dict[str, Any] | None,
) -> tuple[float | None, dict[str, float]]:
    """How surely `raw` is the shot `export` came from, by what the camera
    recorded; None when this route has nothing to say: another camera model,
    more than CAPTURE_WINDOW apart, or another body or shot."""
    if not taken_together(export, raw):
        return None, {}
    image_ids, source_ids = _ids(export.capture_ids), _ids(raw_ids)
    body = serial_relation(image_ids, source_ids)
    shot = shot_relation(image_ids, source_ids)
    subsec = subsec_relation(image_ids, source_ids)
    if CONFLICT in (body, shot, subsec):
        return None, {}
    if body == SAME and shot == SAME:
        level = "same_shot"
    elif body == SAME and subsec == SAME:
        level = "same_subsec"
    elif shot == SAME:
        level = "same_shot_no_body"
    elif body == SAME:
        level = "same_body"
    else:
        level = "same_time"
    score = METADATA_SCORES[level]
    return score, {
        "metadata": score,
        "same_body": 1.0 if body == SAME else 0.0,
        "same_shot": 1.0 if shot == SAME else 0.0,
        "same_subsec": 1.0 if subsec == SAME else 0.0,
    }


def recall_by_capture(connection, export: ImageCandidate) -> list[Row]:
    """RAW sources of the photo's camera model taken within CAPTURE_WINDOW
    of it, whatever their names and the photo's."""
    taken = _parse_time(export.capture_time)
    if taken is None or not export.camera_model:
        return []
    return load_raw_candidates_taken_between(
        connection,
        (taken - CAPTURE_WINDOW).isoformat(),
        (taken + CAPTURE_WINDOW + timedelta(seconds=1)).isoformat(),
        camera_model=export.camera_model,
        limit=CAPTURE_RECALL_LIMIT,
    )


def rank_candidates(
    connection, export: ImageCandidate, *, rejected: set[str] | frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    """Every RAW source either route accepts, best first. The name route
    scores what name recall found, as it always has; the metadata route
    scores those and what capture-time recall found. A candidate's score is
    the higher of its two, but one the metadata route is certain of (the
    same body's same shot) comes first: a name another body's RAW shares
    doesn't outrank it. When the metadata route's best score is more than
    one candidate's (a burst no number tells apart, two bodies without a
    serial, two copies of one RAW), it can't tell which, and says nothing
    for any of them: the names decide, as before."""
    name_rows = recall_candidates(connection, export)
    by_name = {str(row["raw_asset_id"]) for row in name_rows}
    rows: dict[str, Row] = {}
    for row in [*name_rows, *recall_by_capture(connection, export)]:
        # One the user ruled out (`rejected`) isn't a candidate at all: not
        # even to tie with the one that is the shot.
        if str(row["raw_asset_id"]) not in rejected:
            rows.setdefault(str(row["raw_asset_id"]), row)
    # Only what was taken with the photo needs its capture_ids: name recall
    # brings up to RECALL_LIMIT rows, most of them from other times.
    together = [raw_asset_id for raw_asset_id, row in rows.items() if taken_together(export, row)]
    raw_ids = load_capture_ids(connection, together)
    scored: list[tuple[Row, float | None, dict[str, float], float | None, dict[str, float]]] = []
    for raw_asset_id, row in rows.items():
        name_score: float | None = None
        name_features: dict[str, float] = {}
        if raw_asset_id in by_name and not veto_reasons(export, row):
            name_score, name_features = score_candidate(export, row)
        meta_score, meta_features = (
            metadata_score(export, row, raw_ids.get(raw_asset_id)) if raw_asset_id in raw_ids else (None, {})
        )
        scored.append((row, name_score, name_features, meta_score, meta_features))
    meta_scores = [meta for _, _, _, meta, _ in scored if meta is not None]
    if meta_scores and meta_scores.count(max(meta_scores)) > 1:
        scored = [(row, name, name_features, None, {}) for row, name, name_features, _, _ in scored]
    scored = [
        # A metadata-only candidate shows its name features too, for the record.
        (row, name, name_features or score_candidate(export, row)[1], meta, meta_features)
        for row, name, name_features, meta, meta_features in scored
        if name is not None or meta is not None
    ]
    ranked: list[tuple[bool, dict[str, Any]]] = [
        (
            meta is not None and meta >= METADATA_CERTAIN,
            {
                "raw_asset_id": row["raw_asset_id"],
                "path": row["path"],
                "stem_key": row["stem_key"],
                "score": max(score for score in (name, meta) if score is not None),
                "feature_vector": {**name_features, **meta_features},
                "decision_stage": "scored",
            },
        )
        for row, name, name_features, meta, meta_features in scored
    ]
    ranked.sort(key=lambda entry: (entry[0], entry[1]["score"]), reverse=True)
    return [candidate for _, candidate in ranked]


def resolve_image(
    connection,
    image_path: Path,
    thresholds: Thresholds | None = None,
    refresh: bool = False,
    *,
    persist_root: bool = True,
    commit: bool = True,
) -> MatchDecision:
    export = extract_image_candidate(image_path)
    claimed = claim_moved_original(connection, "image", export.path, export.fingerprint) is not None
    previous_signature = _previous_asset_signature(connection, image_path)
    content_changed = _content_changed(
        previous_signature, export.fingerprint, export.file_size, export.modified_time
    )
    if persist_root:
        upsert_catalog_root(connection, "image", export.path.parent, commit=commit)
    image_asset_id = upsert_image_asset(connection, export, commit=False)
    return _match_image(
        connection, export, image_asset_id, thresholds or Thresholds(), refresh,
        commit=commit, content_changed=content_changed, claimed=claimed,
    )


# What matching reads off a photo besides its name (score_candidate,
# recall_candidates). A photo whose stored metadata lacks one of these keys
# (a catalog from before it recorded it) is read again rather than matched
# without it.
_MATCHED_METADATA = ("capture_time", "camera_model", "lens_model", "width", "height", "capture_ids")
# The file itself: the assets row's columns, or the path's name.
_FILE_FIELDS = {
    "asset_id", "path", "stem", "normalized_stem", "stem_key", "extension",
    "fingerprint", "file_size", "modified_time",
}
# The rest is what a read found, which upsert_image_asset stores in
# metadata_json under the same names.
_STORED_FIELDS = tuple(field.name for field in dataclasses.fields(ImageCandidate) if field.name not in _FILE_FIELDS)


def stored_image_candidate(connection, path: Path, asset_id: str) -> ImageCandidate | None:
    """The photo at `path` as the catalog holds it, to match it again without
    reading the file: what its last read stored (the assets row and
    metadata_json). Its stems come from its name, as they do when the file
    is read, so a change to how stems are keyed applies to it all the same.
    None when the asset is not a photo or its metadata lacks what matching
    reads: that file is read."""
    row = connection.execute(
        "SELECT asset_type, fingerprint, file_size, modified_time, metadata_json FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if row is None or row["asset_type"] != "image":
        return None
    try:
        stored = json.loads(row["metadata_json"] or "{}")
    except ValueError:
        return None
    if not isinstance(stored, dict) or any(key not in stored for key in _MATCHED_METADATA):
        return None
    return ImageCandidate(
        asset_id=asset_id,
        path=path,
        stem=path.stem,
        normalized_stem=normalize_stem(path.stem),
        stem_key=compute_stem_key(path.stem),
        extension=path.suffix.lower(),
        fingerprint=str(row["fingerprint"]),
        file_size=int(row["file_size"]),
        modified_time=str(row["modified_time"]),
        **{name: stored.get(name) for name in _STORED_FIELDS},
    )


def rematch_unchanged_image(
    connection,
    image_path: Path,
    asset_id: str,
    thresholds: Thresholds | None = None,
    refresh: bool = False,
    *,
    commit: bool = True,
    resolved: bool = False,
    has_raw_sources: bool | None = None,
) -> MatchDecision | None:
    """Match a photo the catalog holds as it is on disk (unchanged_asset_id)
    against the RAW sources again, from what the catalog stores about it
    (stored_image_candidate) instead of reading it: no ExifTool, no
    fingerprint, the same decision resolve_image makes, so a RAW source
    added since the photo was imported still binds it. None when the
    catalog doesn't hold what matching reads; resolve_image reads it."""
    path = image_path if resolved else image_path.resolve()
    export = stored_image_candidate(connection, path, asset_id)
    if export is None:
        return None
    return _match_image(
        connection, export, asset_id, thresholds or Thresholds(), refresh,
        commit=commit, content_changed=False, claimed=False,
        resolved=True, has_raw_sources=has_raw_sources,
    )


def _match_image(
    connection,
    export: ImageCandidate,
    image_asset_id: str,
    thresholds: Thresholds,
    refresh: bool,
    *,
    commit: bool,
    content_changed: bool,
    claimed: bool,
    resolved: bool = False,
    has_raw_sources: bool | None = None,
) -> MatchDecision:
    """Score the photo against the RAW sources and record the decision. A
    manually confirmed match stands, and so does an automatic one unless
    `refresh`."""
    existing = get_registry(connection, export.path, resolved=resolved)
    preexisting = existing is not None

    def _decision_from_registry(row: Row) -> MatchDecision:
        # The registry already holds the answer: hand it back as-is.
        if commit:
            connection.commit()
        return MatchDecision(
            image_asset_id=row["image_asset_id"],
            image_path=export.path,
            status=row["match_status"],
            score=float(row["score"]),
            raw_asset_id=row["raw_asset_id"],
            feature_vector=json.loads(row["feature_vector_json"]),
            ranked_candidates=json.loads(row["candidate_json"]),
            preexisting=preexisting,
            content_changed=content_changed,
            claimed=claimed,
        )

    if existing and existing["match_status"] == "manual_confirmed":
        return _decision_from_registry(existing)

    if existing and not refresh and existing["match_status"] == "auto_bound":
        return _decision_from_registry(existing)

    if (
        has_raw_sources is False
        and not content_changed
        and not claimed
        and existing is not None
        and existing["match_status"] == "unmatched"
        and existing["raw_asset_id"] is None
        and float(existing["score"] or 0.0) == 0.0
        and existing["candidate_json"] == "[]"
        and existing["feature_vector_json"] == "{}"
    ):
        return _decision_from_registry(existing)

    # What the user said is not this photo's RAW is never offered again.
    ranked = (
        []
        if has_raw_sources is False
        else rank_candidates(connection, export, rejected=rejected_raw_sources(connection, image_asset_id))
    )
    top = ranked[0] if ranked else None
    if top and top["score"] >= thresholds.auto_bind:
        status = "auto_bound"
        raw_asset_id = str(top["raw_asset_id"])
        score = float(top["score"])
        feature_vector = dict(top["feature_vector"])
    elif top and top["score"] >= thresholds.manual_review:
        status = "pending_confirmation"
        raw_asset_id = str(top["raw_asset_id"])
        score = float(top["score"])
        feature_vector = dict(top["feature_vector"])
    else:
        status = "unmatched"
        raw_asset_id = None
        score = float(top["score"]) if top else 0.0
        feature_vector = dict(top["feature_vector"]) if top else {}

    decision = MatchDecision(
        image_asset_id=image_asset_id,
        image_path=export.path,
        status=status,
        score=score,
        raw_asset_id=raw_asset_id,
        feature_vector=feature_vector,
        ranked_candidates=ranked[:5],
        preexisting=preexisting,
        content_changed=content_changed,
        claimed=claimed,
    )
    upsert_registry(connection, decision, commit=False)
    if commit:
        connection.commit()
    return decision


def _load_tombstones(connection) -> dict[str, tuple[int, float]]:
    return {
        str(row["path"]): (int(row["file_size"]), float(row["mtime"]))
        for row in connection.execute("SELECT path, file_size, mtime FROM deleted_files")
    }


def _is_tombstoned(connection, tombstones: dict[str, tuple[int, float]], path: Path) -> bool:
    """True if `path` is a file the user removed from the catalog and hasn't been
    rewritten since (suppress the auto re-import). If the path has a tombstone but
    its size/mtime changed — e.g. an editor re-exported over it — the tombstone is
    stale: drop it and let the file back in."""
    key = str(path)
    record = tombstones.get(key)
    if record is None:
        return False
    size, mtime = record
    try:
        stat = path.stat()
    except OSError:
        stat = None
    if stat is not None and stat.st_size == size and abs(stat.st_mtime - mtime) < 2:
        return True
    tombstones.pop(key, None)
    connection.execute("DELETE FROM deleted_files WHERE path = ?", (key,))
    return False


@dataclasses.dataclass
class ImportSources:
    """Roots that finished or failed. A skipped offline watch is neither."""

    completed: list[Path] = dataclasses.field(default_factory=list)
    failed: list[Path] = dataclasses.field(default_factory=list)


def resolve_image_batch(
    connection,
    image_dirs: list[Path],
    thresholds: Thresholds | None = None,
    refresh: bool = False,
    progress_callback: ProgressCallback | None = None,
    respect_tombstones: bool = False,
    validate_sources: bool = False,
    persist_roots: bool = True,
    batch_callback=None,
    skip_unchanged: bool = False,
    require_sources: bool = False,
    sources: ImportSources | None = None,
    rescan: bool = False,
) -> dict[str, Any]:
    """Index every media file under `image_dirs`. With `batch_callback`, the
    files are committed and handed on in batches as they are indexed
    (`batch_callback(paths, changed_paths)`), so an import can finish each
    batch (its previews) and show it before indexing the next.

    With `skip_unchanged` (importing a folder again), a file the catalog
    holds as it is on disk (unchanged_asset_id) is not read again: ExifTool
    and the fingerprint were most of a re-import, and grow with the folder
    (a large one on a network drive took minutes). A photo is still matched
    against the RAW sources, as `refresh` says, from the metadata the
    catalog holds (rematch_unchanged_image), so a RAW source added since
    binds it just as reading it would. RAWs and videos are not matched. The
    file still counts as already in the catalog, is paired as before, and
    goes on with its batch, so a missing thumbnail is still repaired.

    A caller that supplies `sources` wants independent sources (#518):
    record a missing or disconnected root and continue with the others. Other
    callers still fail fast. A watched root already absent at the start is
    silently skipped unless `require_sources` is set.

    `rescan`: these are folders the library already knows (Add RAW Sources
    and Run Import go over all of them), not ones the user just picked. One
    that was deleted since is passed over without a word, and a file the user
    took out of the library stays out (#789). One on a drive that isn't
    connected is still reported."""
    thresholds = thresholds or Thresholds()
    counts: dict[str, int] = {
        "auto_bound": 0,
        "manual_confirmed": 0,
        "pending_confirmation": 0,
        "unmatched": 0,
    }
    processed = 0
    already_in_catalog = 0
    claimed_moved = 0
    skipped_deleted = 0
    deferred_files = 0
    raw_pairs_made = 0
    changed_paths: list[str] = []
    unreadable: list[str] = []
    # Auto imports (watched dirs / catch-up) respect tombstones. A manual import
    # is an explicit "bring this back" — clear any tombstone for the files it
    # touches so a later delete behaves predictably.
    tombstones = _load_tombstones(connection)
    batch: list[Path] = []
    batch_changed: list[Path] = []
    last_flush = time.monotonic()

    def flush() -> None:
        nonlocal last_flush
        connection.commit()
        if batch_callback and batch:
            batch_callback(list(batch), list(batch_changed))
        batch.clear()
        batch_changed.clear()
        last_flush = time.monotonic()

    # One walk of each folder: the total is its length (counting first walked
    # it twice, a stat a file each time, which a network drive feels).
    skipped = new_skip_counts()
    # os.path.exists, not Path.exists: a dropped share answers "Socket is not
    # connected", which Path.exists raises.
    absent = {root: None for root in image_dirs if not os.path.exists(root)}
    if rescan:
        gone = {root for root in absent if source_presence.folder_is_gone(root)}
        image_dirs = [root for root in image_dirs if root not in gone]
        absent = {root: None for root in absent if root not in gone}
    if require_sources and absent and sources is None:
        raise ImportSourceUnavailable(next(iter(absent)))
    sidecars_by_dir: dict[Path, dict[str, Path]] = {}
    symlinks: set[Path] = set()
    walks = []
    for image_dir in image_dirs:
        if image_dir in absent:
            if require_sources and sources is not None:
                sources.failed.append(image_dir)
            continue
        try:
            files = list(iter_image_files(
                [image_dir], skipped, strict=True, sidecars_by_dir=sidecars_by_dir, symlinks=symlinks,
            ))
        except (ImportSourceUnavailable, OSError):
            if sources is None:
                raise
            sources.failed.append(image_dir)
            continue
        walks.append((image_dir, files))
    total = sum(len(files) for _, files in walks)
    report_progress(progress_callback, phase="resolve_images", processed=0, total=total, status_counts=counts)

    known_rows: dict[str, Row] | None = None
    if skip_unchanged:
        known_rows = {
            str(row["path"]): row
            for row in connection.execute(
                """
                SELECT asset_files.path, assets.asset_id, assets.file_size, assets.modified_time,
                       assets.exists_on_disk,
                       json_extract(assets.metadata_json, '$.sidecar_modified_time') AS sidecar_modified_time
                FROM asset_files
                JOIN assets ON assets.asset_id = asset_files.asset_id
                WHERE assets.exists_on_disk = 1
                """
            )
        }
    has_raw_sources = connection.execute("SELECT 1 FROM raw_metadata_cache LIMIT 1").fetchone() is not None
    has_raw_assets = connection.execute("SELECT 1 FROM assets WHERE asset_type = 'raw' LIMIT 1").fetchone() is not None

    # Whether each file is as the catalog holds it, asked once: by ExifTool's
    # read-ahead (an unchanged file isn't read) or else by the loop.
    unchanged: dict[Path, str | None] = {}
    stat_pool: ThreadPoolExecutor | None = None
    stat_cache: dict[Path, os.stat_result | None] = {}
    active_files: list[Path] = []
    file_positions: dict[Path, int] = {}
    next_stat_idx = 0

    def prefetch_stat(path: Path) -> os.stat_result | None | _UnsetType:
        nonlocal next_stat_idx, stat_pool
        if not known_rows:
            return _UNSET
        if path in stat_cache:
            return stat_cache.pop(path)
        start = max(next_stat_idx, file_positions.get(path, next_stat_idx))
        if start >= len(active_files):
            return _UNSET
        end = min(len(active_files), start + _STAT_CHUNK_SIZE)
        to_stat = [candidate for candidate in active_files[start:end] if str(candidate) in known_rows]
        next_stat_idx = end
        if len(to_stat) >= _STAT_PARALLEL_MIN:
            if stat_pool is None:
                stat_pool = ThreadPoolExecutor(max_workers=_STAT_WORKERS, thread_name_prefix="unchanged-stat")
            for candidate, stat_res in zip(to_stat, stat_pool.map(_stat_or_none, to_stat), strict=True):
                stat_cache[candidate] = stat_res
            return stat_cache.pop(path, _UNSET)
        return _UNSET

    def check_unchanged(path: Path) -> str | None:
        if not skip_unchanged:
            return None
        row = known_rows.get(str(path)) if known_rows is not None else _UNSET
        if row is None:
            return None
        stat_res = prefetch_stat(path) if row is not _UNSET else _UNSET
        return unchanged_asset_id(
            connection,
            path,
            stat_result=stat_res,
            known_row=row,
            sidecars_by_dir=sidecars_by_dir,
        )

    def resolved_file(path: Path) -> Path:
        # Walked non-symlink files live under image_dir.resolve() and are
        # already canonical; skipping resolve() avoids per-file SMB round trips.
        if path not in symlinks and path.parent in sidecars_by_dir:
            return path
        return path.resolve()

    def wanted(path: Path) -> bool:
        if is_video(path):
            return False
        if skip_unchanged:
            unchanged[path] = check_unchanged(path)
            return unchanged[path] is None
        return True

    try:
        for image_dir, files in walks:
            changed_start = len(changed_paths)
            try:
                active_files = files
                file_positions = {p: idx for idx, p in enumerate(files)} if known_rows else {}
                next_stat_idx = 0
                stat_cache.clear()
                # A folder is a root whatever it holds; a lone file only when it is
                # one the catalog imports (a dropped .docx was registered as a root).
                if persist_roots and (image_dir.is_dir() or image_dir.suffix.lower() in MEDIA_EXTENSIONS):
                    upsert_catalog_root(connection, "image", image_dir.resolve(), commit=False)
                # Metadata is read one file at a time below; ExifTool reads the next
                # few meanwhile.
                for path in exiftool.read_ahead(files, wanted=wanted):
                    if respect_tombstones or validate_sources or rescan:
                        if _is_tombstoned(connection, tombstones, path):
                            processed += 1
                            skipped_deleted += 1
                            report_progress(progress_callback, phase="resolve_images", processed=processed, total=total, status_counts=counts)
                            continue
                    elif str(path) in tombstones:
                        tombstones.pop(str(path), None)
                        connection.execute("DELETE FROM deleted_files WHERE path = ?", (str(path),))
                    kind = formats.kind_of(path)
                    known_asset_id = unchanged.pop(path) if path in unchanged else (
                        check_unchanged(path) if skip_unchanged else None
                    )
                    resolved = resolved_file(path)
                    decision: MatchDecision | None = None
                    if known_asset_id is not None and kind == "image":
                        decision = rematch_unchanged_image(
                            connection,
                            resolved,
                            known_asset_id,
                            thresholds=thresholds,
                            refresh=refresh,
                            commit=False,
                            resolved=True,
                            has_raw_sources=has_raw_sources,
                        )
                        if decision is None:
                            # The catalog doesn't hold what matching reads: read it.
                            known_asset_id = None
                    if known_asset_id is not None and decision is None:
                        if kind in ("image", "raw") and (has_raw_assets or kind == "raw") and pair_asset(connection, known_asset_id):
                            raw_pairs_made += 1
                        registry = get_registry(connection, resolved, resolved=True)
                        if registry is not None:
                            counts.setdefault(registry["match_status"], 0)
                            counts[registry["match_status"]] += 1
                        already_in_catalog += 1
                        batch.append(resolved)
                        processed += 1
                        if batch_callback and (len(batch) >= IMPORT_BATCH_SIZE or time.monotonic() - last_flush >= IMPORT_BATCH_SECONDS):
                            flush()
                        report_progress(progress_callback, phase="resolve_images", processed=processed, total=total, status_counts=counts)
                        continue
                    if decision is None:
                        # Only check source completeness when the file will actually
                        # be read (new, modified, or missing-then-returned): opening
                        # every unchanged JPEG to check its EOI turns a watched-folder
                        # re-scan over SMB from seconds into tens of minutes.
                        if respect_tombstones or validate_sources:
                            try:
                                validate_source_ready(path)
                            except SourceNotReadyError:
                                # Do not index a first-time partial auto-export: without a
                                # preview, the gallery would otherwise render the partial
                                # original. A later watcher change retries once writing resumes.
                                processed += 1
                                deferred_files += 1
                                report_progress(progress_callback, phase="resolve_images", processed=processed, total=total, status_counts=counts)
                                continue
                        try:
                            decision = _index_file(connection, path, kind, thresholds=thresholds, refresh=refresh)
                        except OSError as error:
                            # The folder lists it but it can't be read: no permission,
                            # gone since the walk, or a name a network drive lists
                            # and won't open (a decomposed "ã" over SMB). It is left
                            # out and named in the summary, and the import goes on.
                            # A disconnected drive ends this source, even if the
                            # mount point itself still answers a stat.
                            if _drive_went(image_dir, error):
                                raise ImportSourceUnavailable(image_dir) from error
                            unreadable.append(str(path))
                            processed += 1
                            report_progress(progress_callback, phase="resolve_images", processed=processed, total=total, status_counts=counts)
                            continue
                        if kind == "raw":
                            has_raw_assets = True
                            has_raw_sources = True
                    if kind in ("image", "raw") and (has_raw_assets or kind == "raw") and pair_asset(connection, decision.image_asset_id):
                        raw_pairs_made += 1
                    counts.setdefault(decision.status, 0)
                    counts[decision.status] += 1
                    # A claimed file was not in the catalog under this path, but it
                    # is not new either: its record came along.
                    if decision.claimed:
                        claimed_moved += 1
                    elif decision.preexisting:
                        already_in_catalog += 1
                    if decision.content_changed:
                        changed_paths.append(str(resolved))
                        batch_changed.append(resolved)
                    batch.append(resolved)
                    processed += 1
                    if batch_callback and (len(batch) >= IMPORT_BATCH_SIZE or time.monotonic() - last_flush >= IMPORT_BATCH_SECONDS):
                        flush()
                    elif processed % RESOLVE_BATCH_COMMIT_SIZE == 0:
                        connection.commit()
                    report_progress(progress_callback, phase="resolve_images", processed=processed, total=total, status_counts=counts)
            except (ImportSourceUnavailable, OSError) as error:
                if sources is None:
                    raise
                # An OS error outside _index_file (e.g. ExifTool read-ahead)
                # must belong to this source. Never swallow a cache write error.
                if isinstance(error, OSError) and not (
                    error.filename and Path(error.filename).is_relative_to(image_dir)
                ):
                    raise
                sources.failed.append(image_dir)
                # Keep indexed records, but don't chase a detached volume for
                # previews. The pending batch can also contain earlier roots.
                interrupted = set(files)
                batch[:] = [p for p in batch if p not in interrupted]
                batch_changed[:] = [p for p in batch_changed if p not in interrupted]
                del changed_paths[changed_start:]
                unchanged.clear()
                connection.commit()
            else:
                if sources is not None:
                    sources.completed.append(image_dir)
    finally:
        if stat_pool is not None:
            stat_pool.shutdown(wait=False, cancel_futures=True)

    flush()

    return {
        "processed": processed,
        "total": total,
        "status_counts": {key: value for key, value in counts.items() if value > 0},
        "already_in_catalog": already_in_catalog,
        "newly_added": processed - already_in_catalog - claimed_moved - skipped_deleted - deferred_files - len(unreadable),
        "claimed_moved": claimed_moved,
        "skipped_deleted": skipped_deleted,
        "deferred_files": deferred_files,
        "unreadable": {"count": len(unreadable), "paths": unreadable[:UNREADABLE_LISTED]},
        "raw_pairs_made": raw_pairs_made,
        "skipped_unsupported": skip_summary(skipped["unsupported"]),
        "skipped_companion": skip_summary(skipped["companion"]),
        "changed_paths": list(dict.fromkeys(changed_paths)),
    }


def _index_file(connection, path: Path, kind: str | None, *, thresholds: Thresholds, refresh: bool) -> MatchDecision:
    """Read one file of an import into the catalog. What it wrote is undone
    if it fails part way, so a file left out leaves nothing behind; the
    import's own commit (by batch) decides the rest.

    No transaction is opened for it: one begun before the file's first write
    would read from a snapshot that another process's commit (the resident
    sidecar's cancel-job) makes stale, and in WAL mode its first write then
    fails at once with "database is locked". The import's transaction begins
    with its first write, as it always did; a file that finds one open takes
    a savepoint in it, and a file that doesn't has only its own writes to
    roll back."""
    nested = connection.in_transaction
    if nested:
        connection.execute("SAVEPOINT import_file")
    try:
        if kind in ("video", "audio"):
            decision = index_clip_file(connection, path.resolve(), kind, commit=False)
        elif kind == "raw":
            decision = index_raw_file(connection, path.resolve(), commit=False)
        else:
            decision = resolve_image(
                connection,
                path.resolve(),
                thresholds=thresholds,
                refresh=refresh,
                persist_root=False,
                commit=False,
            )
    except BaseException:
        # SQLite may have ended the transaction itself (a full disk): then
        # there is nothing to undo, and the error is the one to see.
        if connection.in_transaction:
            if nested:
                connection.execute("ROLLBACK TO SAVEPOINT import_file")
                connection.execute("RELEASE SAVEPOINT import_file")
            else:
                connection.rollback()
        raise
    if nested:
        connection.execute("RELEASE SAVEPOINT import_file")
    return decision


def is_raw(path: Path) -> bool:
    return formats.kind_of(path) == "raw"


def index_raw_file(connection, path: Path, commit: bool = True) -> MatchDecision:
    """Index a RAW as a browseable asset_type='raw' entry — EXIF + dims, no RAW
    matching. The original RAW can't be displayed by the renderer, so its preview
    (rendered by macOS) is the stand-in everywhere; see the preview pipeline.
    Mirrors index_clip_file: rides the registry-based browse as 'unmatched'."""
    resolved = path.resolve()
    # Its size is LibRaw's, cropped to the image the camera delivers.
    metadata = extract_raw_metadata(resolved, fingerprint_mode="head-tail", metadata_profile="full")
    claimed = claim_moved_original(connection, "raw", resolved, metadata.fingerprint) is not None
    previous_signature = _previous_asset_signature(connection, resolved)
    existing = connection.execute(
        "SELECT asset_id FROM asset_files WHERE path = ?", (str(resolved),)
    ).fetchone()
    preexisting = existing is not None
    # A photo is one file, so key it by path like images and videos. Keyed by
    # content alone, byte-identical copies (a re-downloaded "x (1).3FR") were
    # one asset whose size and mtime matched only one of them: the other card
    # read as changed on disk, and the gallery repaired and re-rendered both
    # in a loop. A path that already is a RAW asset keeps it (upsert_raw_asset).
    metadata.asset_id = stable_asset_id("raw", metadata.fingerprint, str(resolved))
    # Imported RAW is a browseable photo in its own right, NOT a reverse-lookup
    # source: a sibling JPG imported the same way won't bind it as its "raw
    # source". Only the dedicated "Add RAW source" flow registers RAW as a
    # matchable source, and importing the folder again leaves that alone.
    upsert_raw_asset(connection, metadata, commit=False, register_source=False)
    decision = MatchDecision(
        image_asset_id=metadata.asset_id,
        image_path=resolved,
        status="unmatched",
        score=0.0,
        raw_asset_id=None,
        feature_vector={},
        preexisting=preexisting,
        content_changed=_content_changed(
            previous_signature, metadata.fingerprint, metadata.file_size, metadata.modified_time
        ),
        claimed=claimed,
    )
    upsert_registry(connection, decision, commit=commit)
    return decision


def index_clip_file(connection, path: Path, kind: str, commit: bool = True) -> MatchDecision:
    """Audio and video use the same file identity and never take a RAW partner."""
    resolved = path.resolve()
    stat = resolved.stat()
    with resolved.open("rb") as handle:
        fingerprint = quick_fingerprint_from_handle(handle, stat.st_size, mode="head-tail")
    claimed = claim_moved_original(connection, kind, resolved, fingerprint) is not None
    previous_signature = _previous_asset_signature(connection, resolved)
    existing = connection.execute(
        "SELECT asset_id FROM asset_files WHERE path = ?", (str(resolved),)
    ).fetchone()
    preexisting = existing is not None
    asset_id = str(existing["asset_id"]) if existing else stable_asset_id(kind, fingerprint, str(resolved))
    metadata = probe_audio(resolved) if kind == "audio" else probe_video(resolved) or {}
    # Lightroom can't write stars into a clip, so a rated video has a sidecar.
    sidecar = sidecar_path(resolved) if kind == "video" else None
    upsert_clip_asset(
        connection,
        asset_type=kind,
        path=str(resolved),
        asset_id=asset_id,
        stem=resolved.stem,
        normalized_stem=normalize_stem(resolved.stem),
        stem_key=compute_stem_key(resolved.stem),
        extension=resolved.suffix.lower(),
        fingerprint=fingerprint,
        file_size=stat.st_size,
        modified_time=iso_mtime(resolved, stat),
        metadata=metadata,
        rating=sidecar_rating(sidecar) if sidecar is not None else None,
        sidecar_modified_time=iso_mtime(sidecar) if sidecar is not None else None,
        commit=commit,
    )
    # Register as 'unmatched' (no RAW) so videos ride the registry-based browse /
    # collection / detail queries exactly like un-paired exports.
    decision = MatchDecision(
        image_asset_id=asset_id,
        image_path=resolved,
        status="unmatched",
        score=0.0,
        raw_asset_id=None,
        feature_vector={},
        preexisting=preexisting,
        content_changed=_content_changed(
            previous_signature, fingerprint, stat.st_size, iso_mtime(resolved, stat)
        ),
        claimed=claimed,
    )
    upsert_registry(connection, decision, commit=commit)
    return decision


# Image exports, RAWs, videos and audio share the "import an image folder" scan; the
# batch loop branches by kind (videos skip RAW matching). The registry says
# what counts.
MEDIA_EXTENSIONS = formats.IMPORTABLE_HERE


def new_skip_counts() -> dict[str, Counter[str]]:
    """What an import walk leaves out, by extension: `unsupported` (the user
    is told) and `companion` (sidecars of photos, kept quiet about)."""
    return {"unsupported": Counter(), "companion": Counter()}


def skip_summary(counts: Counter[str]) -> dict[str, Any]:
    return {"count": sum(counts.values()), "by_extension": dict(counts.most_common())}


class ImportSourceUnavailable(RuntimeError):
    """A folder (or file) an import was given isn't there: the drive or
    network share it is on isn't connected, or it was moved; or the drive
    went while the import walked or read it. The user can import that
    source again without rereading unchanged files. The app translates
    the error code and names the folder."""

    CODE = "import_source_unavailable"

    def __init__(self, path) -> None:
        self.path = str(path)
        super().__init__(f"{self.CODE}: {self.path}")


def _drive_went(folder: Path, error: OSError) -> bool:
    """Whether a listing under `folder` failed because its drive went: a
    dropped network share answers "Socket is not connected" (or times out),
    an unmounted drive takes the folder with it. Anything else (a subfolder
    without permission, a name a share lists and won't open) is that
    subfolder's own."""
    return error.errno in source_presence.OFFLINE_ERRNOS or not os.path.exists(folder)


def iter_image_files(
    image_paths: list[Path],
    skipped: dict[str, Counter[str]] | None = None,
    *,
    strict: bool = False,
    sidecars_by_dir: dict[Path, dict[str, Path]] | None = None,
    symlinks: set[Path] | None = None,
):
    """The files an import of `image_paths` (folders or files) takes, in
    order. Hidden and system files are passed over silently; every other file
    outside the registry is counted in `skipped` (new_skip_counts()) when one
    is given, so the import can say what it left out.

    With `strict` (an import), a folder whose drive goes while it is walked
    ends the walk with ImportSourceUnavailable, where the rest of it was left
    out and the import went on with what it had listed. An unreadable
    subfolder is still passed over when its drive is available."""
    def take(path: Path) -> bool:
        if path.suffix.lower() in MEDIA_EXTENSIONS:
            return True
        if skipped is not None and not path.name.startswith("."):
            bucket = "companion" if formats.is_companion(path) else "unsupported"
            skipped[bucket][path.suffix.lower()] += 1
        return False

    for image_path in image_paths:
        image_path = image_path.resolve()
        if is_ignored_path(image_path):
            continue
        if image_path.is_file():
            if take(image_path):
                yield image_path
            continue
        for path in _files_under(image_path, strict=strict, sidecars_by_dir=sidecars_by_dir, symlinks=symlinks):
            if not is_ignored_path(path) and take(path):
                yield path


def _files_under(
    folder: Path,
    *,
    strict: bool = False,
    sidecars_by_dir: dict[Path, dict[str, Path]] | None = None,
    symlinks: set[Path] | None = None,
) -> list[Path]:
    """Every file under `folder`, sorted as `sorted(folder.rglob("*"))` would
    sort them, told apart from folders by the listing itself. Asking each
    path (rglob + is_file) cost a stat a file: on a network drive that is a
    round trip each, about 10 ms over SMB, so 22,000 photos spent four
    minutes at 0% before the import indexed one. Like rglob, a symlinked
    folder is not walked into, a symlinked file counts, and a folder that
    can't be listed is passed over; with `strict`, not when its drive went
    (iter_image_files). A catalog's own pictures are not listed at all: there
    is a preview for each of its photos."""
    files: list[Path] = []
    pending = [folder]
    while pending:
        current = pending.pop()
        try:
            with os.scandir(current) as entries:
                listed = list(entries)
        except OSError as error:
            if strict and (current == folder or _drive_went(folder, error)):
                raise ImportSourceUnavailable(folder) from error
            continue
        dir_sidecars: dict[str, Path] | None = {} if sidecars_by_dir is not None else None
        for entry in listed:
            try:
                if entry.is_dir(follow_symlinks=False):
                    if not in_catalog_pictures(Path(entry.path)):
                        pending.append(Path(entry.path))
                elif entry.is_file():
                    entry_path = Path(entry.path)
                    files.append(entry_path)
                    if symlinks is not None and entry.is_symlink():
                        symlinks.add(entry_path)
                    if dir_sidecars is not None and entry.name.lower().endswith(".xmp"):
                        dir_sidecars[entry.name] = entry_path
            except OSError as error:
                if strict and _drive_went(folder, error):
                    raise ImportSourceUnavailable(folder) from error
                continue
        if sidecars_by_dir is not None and dir_sidecars is not None:
            sidecars_by_dir[current] = dir_sidecars
    return sorted(files)
