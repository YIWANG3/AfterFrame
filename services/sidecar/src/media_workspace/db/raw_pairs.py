"""Same-shot RAW+JPG pairs (docs/raw-jpg-pairing-plan.md).

A camera that writes RAW+JPG leaves two files with one name side by side.
Every such pair is recorded here as it is imported; whether the library
shows it as one photo is the catalog's `raw_pairs` setting ("merge", the
default, or "separate"), so the choice can change any time without
re-importing.

While a pair is merged:
- its RAW is hidden from every view (HIDDEN_RAW_CLAUSE);
- writes to the JPG reach the RAW too (expand_ids), so both carry the same
  rating, flag, tags and description, and "separate" shows both as they were;
- folder membership belongs to the JPG alone: the RAW is in no folder, and
  goes back into the JPG's folders when the pair is shown separately again.

This is not "Add RAW Sources" (image_lookup_registry.raw_asset_id): that
finds the RAW an edited export was made from, and the two stay two photos.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path

from .. import formats

SETTING_KEY = "raw_pairs"
MODES = ("merge", "separate")
DEFAULT_MODE = "merge"
# The camera writes both files of a shot in the same second; two cameras that
# number alike (DSC_0001 from each) rarely shoot within it.
MAX_CAPTURE_GAP_SECONDS = 2.0
# The JPG side: what a camera writes beside its RAW.
COVER_FAMILIES = frozenset({"jpeg", "heif"})

_MERGE_ON = (
    "COALESCE((SELECT json_extract(value_json, '$.mode') FROM app_settings"
    f" WHERE setting_key = '{SETTING_KEY}'), '{DEFAULT_MODE}') = 'merge'"
)

# Leaves out the RAW of a merged pair. Needs the `assets` alias; one indexed
# lookup per row, the setting read once per query.
HIDDEN_RAW_CLAUSE = (
    "NOT EXISTS (SELECT 1 FROM raw_pairs AS rp_hidden WHERE rp_hidden.raw_asset_id = assets.asset_id"
    f" AND rp_hidden.state = 'paired' AND {_MERGE_ON})"
)

# The RAW merged into this photo, or NULL. Needs the `assets` alias.
MERGED_RAW_ID_SQL = (
    "(SELECT rp_merged.raw_asset_id FROM raw_pairs AS rp_merged WHERE rp_merged.image_asset_id = assets.asset_id"
    f" AND rp_merged.state = 'paired' AND {_MERGE_ON})"
)

# The photos that have one of these RAWs merged into them (then a subquery).
MERGED_INTO_SQL = f"SELECT image_asset_id FROM raw_pairs WHERE state = 'paired' AND {_MERGE_ON} AND raw_asset_id IN"


# ── the setting ─────────────────────────────────────────────────────────────

def _setting(connection: sqlite3.Connection) -> dict:
    row = connection.execute("SELECT value_json FROM app_settings WHERE setting_key = ?", (SETTING_KEY,)).fetchone()
    if row is None:
        return {}
    try:
        value = json.loads(row[0] or "{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _write_setting(connection: sqlite3.Connection, value: dict) -> None:
    connection.execute(
        """
        INSERT INTO app_settings (setting_key, value_json) VALUES (?, ?)
        ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json, updated_at = CURRENT_TIMESTAMP
        """,
        (SETTING_KEY, json.dumps(value)),
    )


def get_mode(connection: sqlite3.Connection) -> str:
    mode = _setting(connection).get("mode")
    return mode if mode in MODES else DEFAULT_MODE


def is_merged(connection: sqlite3.Connection) -> bool:
    return get_mode(connection) == "merge"


def status(connection: sqlite3.Connection) -> dict:
    """What the settings and the one-time notice need: the mode, how many
    pairs the library has, and whether the user has been told about them."""
    setting = _setting(connection)
    pairs = connection.execute("SELECT COUNT(*) FROM raw_pairs WHERE state = 'paired'").fetchone()[0]
    return {"mode": get_mode(connection), "pairs": int(pairs), "noticed": bool(setting.get("noticed"))}


def mark_noticed(connection: sqlite3.Connection, *, commit: bool = True) -> None:
    _write_setting(connection, {**_setting(connection), "noticed": True})
    if commit:
        connection.commit()


def set_mode(connection: sqlite3.Connection, mode: str, *, commit: bool = True) -> dict:
    """Show the pairs as one photo ("merge") or as two ("separate"). Merging
    brings each pair's two values together first (reconcile); separating
    gives each RAW its JPG's folders back. Choosing is also noticing."""
    if mode not in MODES:
        raise ValueError(f"unknown raw pair mode: {mode}")
    previous = get_mode(connection)
    _write_setting(connection, {**_setting(connection), "mode": mode, "noticed": True})
    if mode != previous:
        for image_id, raw_id in _paired_rows(connection):
            if mode == "merge":
                reconcile(connection, image_id, raw_id)
            else:
                _copy_folders(connection, image_id, raw_id)
    if commit:
        connection.commit()
    return status(connection)


# ── finding pairs ───────────────────────────────────────────────────────────

def _side(row: sqlite3.Row) -> str | None:
    """'raw', 'cover' or None for a photo that is neither. A picture a RAW
    source left typed 'raw' is none of the RAWs (source_twins)."""
    fmt = formats.format_for(str(row["canonical_path"]))
    if fmt is not None and fmt.family in COVER_FAMILIES:
        return "cover"
    return "raw" if row["asset_type"] == "raw" and (fmt is None or fmt.kind != "image") else None


def _capture(value: object) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value)).replace(tzinfo=None)
    except ValueError:
        return None


_CANDIDATE_SQL = """
    SELECT assets.asset_id, assets.asset_type, assets.canonical_path, assets.stem, assets.meta_capture_time
    FROM assets
    JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
    WHERE assets.stem_key = ? AND assets.asset_type IN ('image', 'raw')
"""


def find_pair(connection: sqlite3.Connection, asset_id: str) -> tuple[str, str] | None:
    """(JPG, RAW) of this photo and its other half, if it has exactly one:
    same folder, same name but for the case and the extension, one RAW and
    one JPG/HEIF, shot within MAX_CAPTURE_GAP_SECONDS when both say when.
    None for a photo already in a pair, or in one split."""
    row = connection.execute(
        "SELECT asset_id, asset_type, canonical_path, stem, stem_key, meta_capture_time FROM assets WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    if row is None or _side(row) is None:
        return None
    folder = Path(str(row["canonical_path"])).parent
    name = str(row["stem"]).casefold()
    raws: list[sqlite3.Row] = []
    covers: list[sqlite3.Row] = []
    for candidate in connection.execute(_CANDIDATE_SQL, (row["stem_key"],)):
        if str(candidate["stem"]).casefold() != name or Path(str(candidate["canonical_path"])).parent != folder:
            continue
        side = _side(candidate)
        if side == "raw":
            raws.append(candidate)
        elif side == "cover":
            covers.append(candidate)
    if len(raws) != 1 or len(covers) != 1:
        return None
    raw, cover = raws[0], covers[0]
    taken = connection.execute(
        "SELECT 1 FROM raw_pairs WHERE image_asset_id IN (?, ?) OR raw_asset_id IN (?, ?)",
        (cover["asset_id"], raw["asset_id"], cover["asset_id"], raw["asset_id"]),
    ).fetchone()
    if taken is not None:
        return None
    raw_time, cover_time = _capture(raw["meta_capture_time"]), _capture(cover["meta_capture_time"])
    if raw_time and cover_time and abs((raw_time - cover_time).total_seconds()) > MAX_CAPTURE_GAP_SECONDS:
        return None
    return str(cover["asset_id"]), str(raw["asset_id"])


def pair_asset(connection: sqlite3.Connection, asset_id: str, *, keep_both: bool = False) -> bool:
    """Pair this photo with its other half, if it has one (find_pair). True
    when a pair was made. Does not commit.

    `keep_both`: where the user wrote one thing on one and another on the
    other, they stay two photos, whatever is imported, rather than the JPG's
    standing (reconcile). For those a version up to 0.6.3 kept from being a
    pair: the repair asks for it, and a JPG it could not put right gets it
    from any import."""
    pair = find_pair(connection, asset_id)
    if pair is None:
        return False
    if (keep_both or _left_by_a_source(connection, pair[0])) and _keep_apart(connection, pair):
        return False
    connection.execute("INSERT INTO raw_pairs (image_asset_id, raw_asset_id) VALUES (?, ?)", pair)
    if is_merged(connection):
        reconcile(connection, *pair)
    return True


def keep_both_apart(connection: sqlite3.Connection, asset_id: str) -> None:
    """Before a JPG a source left typed 'raw' (_left_by_a_source) is made an
    ordinary photo: it and its RAW stay two, where the user wrote one thing on
    one and another on the other."""
    pair = find_pair(connection, asset_id)
    if pair is not None:
        _keep_apart(connection, pair)


def _keep_apart(connection: sqlite3.Connection, pair: tuple[str, str]) -> bool:
    if values_differ(connection, *pair):
        connection.execute("INSERT INTO raw_pairs (image_asset_id, raw_asset_id, state) VALUES (?, ?, 'split')", pair)
        return True
    # Whose they are decides which the two will share (reconcile).
    connection.execute(f"UPDATE assets SET rating_origin = {RATING_ORIGIN}, flag_origin = {FLAG_ORIGIN} WHERE asset_id IN (?, ?)", pair)
    return False


def _left_by_a_source(connection: sqlite3.Connection, asset_id: str) -> bool:
    """Whether this JPG of the library is as the scan of a RAW source left it
    up to 0.6.3: typed 'raw', or recorded twice."""
    return connection.execute(
        "SELECT 1 FROM assets WHERE asset_id = ? AND asset_type = 'raw' UNION ALL "
        "SELECT 1 FROM assets AS photo JOIN assets AS other ON other.stem_key = photo.stem_key "
        "AND other.canonical_path = photo.canonical_path AND other.asset_id != photo.asset_id WHERE photo.asset_id = ?",
        (asset_id, asset_id),
    ).fetchone() is not None


# Whose a record's stars and its flag are, for a query on `assets`. Up to 0.6.3
# a record made of one that several files had (split_shared_asset_ids) had them
# without that. They are the user's, where no file says so many stars: its own,
# or its other half's, which a pair shares (reconcile). No file has a flag.
RATING_ORIGIN = """
    CASE WHEN assets.rating_origin IS NULL AND assets.app_rating IS NOT NULL
        AND assets.app_rating IS NOT json_extract(assets.metadata_json, '$.rating')
        AND NOT EXISTS (
            SELECT 1 FROM assets AS half WHERE json_extract(half.metadata_json, '$.rating') = assets.app_rating AND half.asset_id IN (
                SELECT raw_asset_id FROM raw_pairs WHERE image_asset_id = assets.asset_id
                UNION SELECT image_asset_id FROM raw_pairs WHERE raw_asset_id = assets.asset_id
            )
        )
    THEN 'user' ELSE assets.rating_origin END
"""
FLAG_ORIGIN = "CASE WHEN assets.flag_origin IS NULL AND assets.app_flag IS NOT NULL THEN 'user' ELSE assets.flag_origin END"


def values_differ(connection: sqlite3.Connection, asset_id: str, other_id: str) -> bool:
    """Whether the user gave these two records a different rating, flag,
    description or place. One they cleared is their word too."""
    places = {
        tuple(row) for row in connection.execute(
            "SELECT latitude, longitude, place_id FROM asset_locations WHERE asset_id IN (?, ?) AND source = 'manual'", (asset_id, other_id),
        )
    }
    one, other = (
        connection.execute(
            f"SELECT app_rating, {RATING_ORIGIN} AS rating_origin, app_flag, {FLAG_ORIGIN} AS flag_origin, user_description FROM assets WHERE asset_id = ?", (which,)
        ).fetchone() for which in (asset_id, other_id)
    )
    return len(places) > 1 or any(
        one[origin] == other[origin] == "user" and (one[value] or 0) != (other[value] or 0)
        for value, origin in (("app_rating", "rating_origin"), ("app_flag", "flag_origin"))
    ) or (None not in (one["user_description"], other["user_description"]) and one["user_description"] != other["user_description"])


def pair_all(connection: sqlite3.Connection) -> int:
    """Pair every photo in the library that has an unpaired other half (the
    upgrade to schema 15, and a catch-up). Only the RAW side is walked: a
    pair always has one. A JPG a RAW source's scan left typed 'raw', or
    recorded twice, waits until that is put right (source_twins), after the
    upgrades. Returns how many pairs there are, with those that wait. Does not
    commit."""
    found = 0
    rows = connection.execute(
        """
        SELECT assets.asset_id FROM assets
        JOIN image_lookup_registry AS registry ON registry.image_asset_id = assets.asset_id
        WHERE assets.asset_type = 'raw'
          AND assets.asset_id NOT IN (SELECT raw_asset_id FROM raw_pairs)
        """
    ).fetchall()
    for row in rows:
        pair = find_pair(connection, str(row[0]))
        if pair is not None:
            found += _left_by_a_source(connection, pair[0]) or pair_asset(connection, pair[0])
    return found


# ── keeping a merged pair one photo ─────────────────────────────────────────

def _paired_rows(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    return [
        (str(row[0]), str(row[1]))
        for row in connection.execute("SELECT image_asset_id, raw_asset_id FROM raw_pairs WHERE state = 'paired'")
    ]


def _copy_folders(connection: sqlite3.Connection, source_id: str, target_id: str) -> None:
    connection.execute(
        """
        INSERT OR IGNORE INTO collection_items (collection_id, asset_id, added_at, catalog_source)
        SELECT collection_id, ?, added_at, catalog_source FROM collection_items WHERE asset_id = ?
        """,
        (target_id, source_id),
    )


def reconcile(connection: sqlite3.Connection, image_id: str, raw_id: str) -> None:
    """Make a pair one photo's worth of values: a rating, flag or description
    only one of the two has goes to both; where both have one, the JPG's (the
    photo the user sees) wins. Tags are pooled. The RAW's folders become the
    JPG's, and the RAW leaves them. Does not commit."""
    rows = {
        str(row["asset_id"]): row
        for row in connection.execute(
            "SELECT asset_id, app_rating, app_flag, user_description, rating_origin, flag_origin FROM assets WHERE asset_id IN (?, ?)",
            (image_id, raw_id),
        )
    }
    cover, raw = rows.get(image_id), rows.get(raw_id)
    if cover is None or raw is None:
        return
    values = {}
    for column in ("app_rating", "app_flag", "user_description"):
        chosen = cover if cover[column] not in (None, 0, "") else raw
        if chosen[column] in (None, 0, "") and cover[column] is not None:
            chosen = cover
        if column in ("app_rating", "app_flag"):
            origin = column[4:] + "_origin"
            # An explicit local clear also beats an embedded value on the
            # other half. Keep the chosen value and its owner together.
            chosen = next((side for side in (cover, raw) if side[origin] == "user"),
                          next((side for side in (cover, raw) if side[origin]), chosen))
            values[origin] = chosen[origin]
        values[column] = chosen[column]
    connection.execute(
        "UPDATE assets SET app_rating = ?, app_flag = ?, user_description = ?, rating_origin = ?, flag_origin = ?, updated_at = CURRENT_TIMESTAMP"
        " WHERE asset_id IN (?, ?)",
        (values["app_rating"], values["app_flag"], values["user_description"], values["rating_origin"], values["flag_origin"], image_id, raw_id),
    )
    for source_id, target_id in ((raw_id, image_id), (image_id, raw_id)):
        connection.execute(
            """
            INSERT OR IGNORE INTO asset_tags (asset_id, tag, source, created_at)
            SELECT ?, tag, source, created_at FROM asset_tags WHERE asset_id = ?
            """,
            (target_id, source_id),
        )
    _copy_folders(connection, raw_id, image_id)
    connection.execute("DELETE FROM collection_items WHERE asset_id = ?", (raw_id,))


def merged_raws(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, str]:
    """{photo: the RAW merged into it} for those of these photos that have one."""
    ids = [str(asset_id) for asset_id in asset_ids if asset_id]
    if not ids or not is_merged(connection):
        return {}
    found: dict[str, str] = {}
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        marks = ",".join("?" * len(chunk))
        for row in connection.execute(
            f"SELECT image_asset_id, raw_asset_id FROM raw_pairs WHERE state = 'paired' AND image_asset_id IN ({marks})",
            chunk,
        ):
            found[str(row[0])] = str(row[1])
    return found


def expand_ids(connection: sqlite3.Connection, asset_ids: list[str]) -> list[str]:
    """These photos and, for each merged pair among them, its RAW: what a
    write to the photos the user sees has to reach."""
    raws = merged_raws(connection, asset_ids)
    expanded = list(dict.fromkeys(asset_ids))
    seen = set(expanded)
    for asset_id in asset_ids:
        raw_id = raws.get(asset_id)
        if raw_id and raw_id not in seen:
            expanded.append(raw_id)
            seen.add(raw_id)
    return expanded


def hidden_raw_ids(connection: sqlite3.Connection, asset_ids: list[str]) -> set[str]:
    """Those of these photos that are the hidden RAW of a merged pair."""
    ids = [str(asset_id) for asset_id in asset_ids if asset_id]
    if not ids or not is_merged(connection):
        return set()
    hidden: set[str] = set()
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        marks = ",".join("?" * len(chunk))
        hidden.update(
            str(row[0]) for row in connection.execute(
                f"SELECT raw_asset_id FROM raw_pairs WHERE state = 'paired' AND raw_asset_id IN ({marks})", chunk,
            )
        )
    return hidden


def files_of(connection: sqlite3.Connection, asset_ids: list[str]) -> dict[str, list[dict]]:
    """The files of each of these photos that is in the catalog, as the user
    sees it: its own and, of a merged pair, the RAW's. The RAW by itself is no
    photo then, though it may have been one when somebody was asked about it."""
    hidden = hidden_raw_ids(connection, asset_ids)
    asset_ids = [asset_id for asset_id in asset_ids if asset_id not in hidden]
    raws = merged_raws(connection, asset_ids)
    ids = expand_ids(connection, asset_ids)
    paths: dict[str, str] = {}
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        paths.update((str(row[0]), str(row[1])) for row in connection.execute(
            f"SELECT asset_id, canonical_path FROM assets WHERE asset_id IN ({','.join('?' * len(chunk))})", chunk))
    return {asset_id: [{"asset_id": own, "path": paths[own], "raw": own != asset_id} for own in (asset_id, raws.get(asset_id)) if own in paths]
            for asset_id in dict.fromkeys(asset_ids) if asset_id in paths}


def forget_assets(connection: sqlite3.Connection, asset_ids: list[str]) -> None:
    """Drop the pairs these photos were in (they are leaving the catalog)."""
    for asset_id in asset_ids:
        connection.execute(
            "DELETE FROM raw_pairs WHERE image_asset_id = ? OR raw_asset_id = ?", (asset_id, asset_id),
        )
