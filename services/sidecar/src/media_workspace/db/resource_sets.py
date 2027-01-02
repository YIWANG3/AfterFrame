"""Version stacks: attach/create/reassign + repair algorithms.

Split from the monolithic db.py (review P3-5); one module per domain.
"""
from __future__ import annotations

import re
import sqlite3
from collections.abc import Collection
from functools import wraps
from hashlib import sha1
from pathlib import Path
from uuid import uuid4

from .. import formats
from .core import _json, _preview_cache_key, set_record_of
from .edit_recipes import _named, known_originals
from .raw_links import TWINS_SQL


def link_id(parent_asset_id: str, child_asset_id: str, relation_type: str) -> str:
    digest = sha1(f"{parent_asset_id}:{child_asset_id}:{relation_type}".encode()).hexdigest()[:20]
    return f"link_{digest}"


def _resource_set_id() -> str:
    return f"set_{uuid4().hex[:20]}"


def get_resource_set_for_asset(connection: sqlite3.Connection, asset_id: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT rs.set_id, rs.primary_asset_id, rs.raw_asset_id, rsi.role, rsi.version_kind, rsi.parent_asset_id, rsi.sort_order
        FROM resource_set_items AS rsi
        JOIN resource_sets AS rs ON rs.set_id = rsi.set_id
        WHERE rsi.asset_id = ?
        """,
        (asset_id,),
    ).fetchone()


def _next_resource_sort_order(connection: sqlite3.Connection, set_id: str) -> int:
    row = connection.execute(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort_order FROM resource_set_items WHERE set_id = ?",
        (set_id,),
    ).fetchone()
    return int(row["next_sort_order"]) if row is not None else 0


def add_asset_to_resource_set(
    connection: sqlite3.Connection,
    set_id: str,
    asset_id: str,
    *,
    role: str,
    version_kind: str | None = None,
    parent_asset_id: str | None = None,
    sort_order: int | None = None,
    commit: bool = True,
) -> None:
    if sort_order is None:
        sort_order = _next_resource_sort_order(connection, set_id)
    connection.execute(
        """
        INSERT INTO resource_set_items (set_id, asset_id, role, version_kind, parent_asset_id, sort_order)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(set_id, asset_id) DO UPDATE SET
            role = excluded.role,
            version_kind = excluded.version_kind,
            parent_asset_id = excluded.parent_asset_id,
            sort_order = excluded.sort_order
        """,
        (set_id, asset_id, role, version_kind, parent_asset_id, sort_order),
    )
    if commit:
        connection.commit()


def _atomic_resource_set_write(operation):
    @wraps(operation)
    def wrapped(connection, *args, commit=True, **kwargs):
        # Import and startup repair use separate connections. Lock BEFORE the
        # membership lookup, or both can observe no set and create different
        # sets for the same photo, multiplying gallery rows through the JOIN.
        owns_transaction = not connection.in_transaction
        if owns_transaction:
            connection.execute("BEGIN IMMEDIATE")
        try:
            result = operation(connection, *args, commit=False, **kwargs)
            if commit:
                connection.commit()
            return result
        except Exception:
            if owns_transaction:
                connection.rollback()
            raise
    return wrapped


@_atomic_resource_set_write
def create_resource_set(
    connection: sqlite3.Connection,
    primary_asset_id: str,
    *,
    commit: bool = True,
) -> str:
    existing = get_resource_set_for_asset(connection, primary_asset_id)
    if existing:
        return str(existing["set_id"])

    set_id = _resource_set_id()
    connection.execute(
        """
        INSERT INTO resource_sets (set_id, primary_asset_id)
        VALUES (?, ?)
        """,
        (set_id, primary_asset_id),
    )
    add_asset_to_resource_set(connection, set_id, primary_asset_id, role="primary", version_kind="main", parent_asset_id=None, sort_order=1, commit=False)
    if commit:
        connection.commit()
    return set_id


@_atomic_resource_set_write
def attach_asset_to_resource_set(
    connection: sqlite3.Connection,
    asset_id: str,
    *,
    origin_asset_id: str | None = None,
    version_kind: str = "version",
    commit: bool = True,
) -> str:
    existing = get_resource_set_for_asset(connection, asset_id)
    if existing:
        return str(existing["set_id"])

    # Has explicit origin (e.g. AI repaint, crop) → join origin's set
    if origin_asset_id:
        origin_set = get_resource_set_for_asset(connection, origin_asset_id)
        if origin_set:
            target_set = str(origin_set["set_id"])
        else:
            # Origin has no set yet → create one with origin as primary
            target_set = create_resource_set(
                connection, origin_asset_id, commit=False,
            )
        add_asset_to_resource_set(
            connection, target_set, asset_id,
            role="version", version_kind=version_kind,
            parent_asset_id=origin_asset_id, commit=False,
        )
        if commit:
            connection.commit()
        return target_set

    # Independent import with no origin → create own set
    target_set = create_resource_set(connection, asset_id, commit=False)
    if commit:
        connection.commit()
    return target_set


def list_image_assets_missing_resource_set(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT
            assets.asset_id,
            assets.stem,
            assets.canonical_path,
            registry.raw_asset_id
        FROM assets
        LEFT JOIN resource_set_items AS rsi
            ON rsi.asset_id = assets.asset_id
        LEFT JOIN image_lookup_registry AS registry
            ON registry.image_asset_id = assets.asset_id
        WHERE assets.asset_type = 'image'
          AND rsi.set_id IS NULL
        ORDER BY assets.created_at, assets.canonical_path
        """
    ).fetchall()


def find_image_asset_ids_by_stem(connection: sqlite3.Connection, stem: str) -> list[str]:
    rows = connection.execute(
        """
        SELECT asset_id
        FROM assets
        WHERE asset_type = 'image'
          AND stem = ?
        ORDER BY created_at, canonical_path
        """,
        (stem,),
    ).fetchall()
    return [str(row["asset_id"]) for row in rows]


def list_singleton_primary_resource_sets(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT
            rs.set_id,
            rs.primary_asset_id,
            a.stem,
            a.canonical_path
        FROM resource_sets AS rs
        JOIN assets AS a
            ON a.asset_id = rs.primary_asset_id
        JOIN (
            SELECT set_id, COUNT(*) AS item_count
            FROM resource_set_items
            GROUP BY set_id
        ) AS counts
            ON counts.set_id = rs.set_id
        WHERE counts.item_count = 1
        """
    ).fetchall()


def _is_independent(member: sqlite3.Row | dict) -> bool:
    """Whether a member of a stack was made of no other one, as far as is
    known. An AI repaint always was of one: where it has none, that one has
    left the library since."""
    made_of_one = member["role"] == "version" and member["version_kind"] == "ai_repaint"
    return not member["parent_asset_id"] and not made_of_one


def list_incorrectly_merged_resource_sets(connection: sqlite3.Connection) -> list[dict]:
    """Find resource sets containing multiple independent exports from different directories.

    Returns a list of dicts with set_id, and a list of member info.
    Sets where all members share the same parent directory are NOT returned.
    """
    # Find sets with 2+ export members
    candidate_sets = connection.execute(
        """
        SELECT rsi.set_id, COUNT(*) AS image_count
        FROM resource_set_items AS rsi
        JOIN assets ON assets.asset_id = rsi.asset_id AND assets.asset_type = 'image'
        GROUP BY rsi.set_id
        HAVING image_count > 1
        """
    ).fetchall()

    results = []
    for row in candidate_sets:
        set_id = row["set_id"]
        members = connection.execute(
            """
            SELECT rsi.asset_id, assets.canonical_path, rsi.role, rsi.version_kind, rsi.parent_asset_id
            FROM resource_set_items AS rsi
            JOIN assets ON assets.asset_id = rsi.asset_id AND assets.asset_type = 'image'
            WHERE rsi.set_id = ?
            ORDER BY rsi.sort_order
            """,
            (set_id,),
        ).fetchall()

        # Check: are there members WITHOUT a parent_asset_id (independent imports)
        # from DIFFERENT directories?
        independent_members = [m for m in members if _is_independent(m)]
        if len(independent_members) < 2:
            continue

        dirs = set()
        for m in independent_members:
            parent_dir = str(Path(m["canonical_path"]).parent)
            dirs.add(parent_dir)

        if len(dirs) < 2:
            continue

        results.append({
            "set_id": set_id,
            "members": [
                {
                    "asset_id": m["asset_id"],
                    "canonical_path": m["canonical_path"],
                    "role": m["role"],
                    "version_kind": m["version_kind"],
                    "parent_asset_id": m["parent_asset_id"],
                }
                for m in members
            ],
        })

    return results


def reassign_asset_to_resource_set(
    connection: sqlite3.Connection,
    asset_id: str,
    *,
    origin_asset_id: str,
    version_kind: str = "derived",
    commit: bool = True,
) -> str:
    current = get_resource_set_for_asset(connection, asset_id)
    if current:
        connection.execute(
            "DELETE FROM resource_set_items WHERE set_id = ? AND asset_id = ?",
            (current["set_id"], asset_id),
        )
        remaining = connection.execute(
            "SELECT COUNT(*) AS item_count FROM resource_set_items WHERE set_id = ?",
            (current["set_id"],),
        ).fetchone()
        if remaining is not None and int(remaining["item_count"]) == 0:
            connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (current["set_id"],))

    target_set = attach_asset_to_resource_set(
        connection,
        asset_id,
        origin_asset_id=origin_asset_id,
        version_kind=version_kind,
        commit=False,
    )
    if commit:
        connection.commit()
    return target_set


def split_shared_asset_ids(connection: sqlite3.Connection, commit: bool = True, twins_too: Collection[str] = ()) -> int:
    """Fix assets where multiple registry entries share one asset_id (old format without path).

    For each duplicate group, the first entry keeps the original asset record;
    additional entries get a new asset record with a path-aware stable ID.

    Not one a RAW source made of a JPG (typed 'raw', or of a photo that has a
    record): that is source_twins' to put right, which says which (`twins_too`).
    """
    from ..metadata import stable_asset_id
    from .assets import _unused_id, name_after_path
    from .locations import copy_manual_location
    from .raw_sources import is_matched_at, pass_matches_on

    dupes = connection.execute("""
        SELECT image_asset_id, COUNT(*) AS cnt
        FROM image_lookup_registry
        GROUP BY image_asset_id
        HAVING cnt > 1
    """).fetchall()

    split_count = 0
    twins = {str(row["twin_id"]) for row in connection.execute(TWINS_SQL)} if dupes else set()
    for dupe in dupes:
        old_id = str(dupe["image_asset_id"])
        if old_id in twins and old_id not in twins_too:
            continue
        entries = connection.execute("""
            SELECT image_path, raw_asset_id, match_status, score,
                   resolver_version, feature_vector_json, candidate_json, confirmed_at
            FROM image_lookup_registry
            WHERE image_asset_id = ?
            ORDER BY image_path
        """, (old_id,)).fetchall()

        asset_row = connection.execute("""
            SELECT * FROM assets WHERE asset_id = ?
        """, (old_id,)).fetchone()
        if not asset_row:
            continue
        if old_id not in twins_too and asset_row["asset_type"] == "raw" and formats.kind_of(Path(asset_row["canonical_path"])) == "image":
            continue

        # Keep first entry on original asset, split the rest
        canonical_path = str(asset_row["canonical_path"])
        for entry in entries:
            entry_path = str(entry["image_path"])
            if entry_path == canonical_path:
                continue  # Keep original

            fingerprint = str(asset_row["fingerprint"])
            if old_id in twins:  # the photo has a record, which says something of its own
                new_id = f"image_{uuid4().hex[:24]}"
            else:
                new_id = _unused_id(connection, stable_asset_id("image", fingerprint, entry_path), fingerprint, entry_path)

            # Create new asset record
            connection.execute("""
                INSERT INTO assets (
                    asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key,
                    extension, fingerprint, file_size, modified_time, metadata_json, app_rating, app_flag,
                    rating_origin, flag_origin, user_description
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(asset_id) DO NOTHING
            """, (
                new_id,
                asset_row["asset_type"],
                entry_path,
                asset_row["stem"],
                asset_row["normalized_stem"],
                asset_row["stem_key"],
                asset_row["extension"],
                asset_row["fingerprint"],
                asset_row["file_size"],
                asset_row["modified_time"],
                asset_row["metadata_json"],
                asset_row["app_rating"],
                asset_row["app_flag"],
                asset_row["rating_origin"],
                asset_row["flag_origin"],
                asset_row["user_description"],
            ))
            name_after_path(connection, new_id, entry_path)
            connection.execute("""
                INSERT OR IGNORE INTO asset_tags (asset_id, tag, source, created_at)
                SELECT ?, tag, source, created_at FROM asset_tags WHERE asset_id = ?
            """, (new_id, old_id))
            copy_manual_location(connection, old_id, new_id)

            # Update registry to point to new asset
            connection.execute("""
                UPDATE image_lookup_registry
                SET image_asset_id = ?
                WHERE image_path = ? AND image_asset_id = ?
            """, (new_id, entry_path, old_id))

            # Update asset_files. Where RAWs are matched from this file, what
            # is matched goes along.
            if is_matched_at(connection, old_id, entry_path):
                pass_matches_on(connection, old_id, new_id, entry_path)
            set_record_of(connection, entry_path, new_id)

            # Update resource_set_items: create new membership for the split asset
            rsi = connection.execute("""
                SELECT set_id, role, version_kind, parent_asset_id, sort_order
                FROM resource_set_items WHERE asset_id = ?
            """, (old_id,)).fetchone()
            if rsi:
                parent = str(rsi["parent_asset_id"]) if rsi["parent_asset_id"] else None
                attach_asset_to_resource_set(
                    connection, new_id,
                    origin_asset_id=parent,
                    version_kind=str(rsi["version_kind"]),
                    commit=False,
                )

            # Update collection_items
            connection.execute("""
                INSERT OR IGNORE INTO collection_items (collection_id, asset_id, added_at)
                SELECT collection_id, ?, added_at
                FROM collection_items WHERE asset_id = ?
            """, (new_id, old_id))

            # Share preview_entries (same preview file, different asset_id),
            # under the key upsert_preview_entry uses and only for kinds the
            # asset lacks. A second row per kind (a later regeneration under
            # its own key, or an asset adopted with previews of its own) shows
            # the photo four times in the gallery.
            for entry in connection.execute(
                "SELECT kind, relative_path, width, height, status FROM preview_entries WHERE asset_id = ?",
                (old_id,),
            ).fetchall():
                connection.execute("""
                    INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status)
                    SELECT ?, ?, ?, ?, ?, ?, ?
                    WHERE NOT EXISTS (SELECT 1 FROM preview_entries WHERE asset_id = ? AND kind = ?)
                """, (
                    _preview_cache_key(new_id, entry["kind"]), new_id, entry["kind"], entry["relative_path"],
                    entry["width"], entry["height"], entry["status"], new_id, entry["kind"],
                ))

            split_count += 1

    if commit and split_count:
        connection.commit()
    return split_count


def remove_raw_from_resource_sets(connection: sqlite3.Connection, commit: bool = True) -> int:
    """Remove raw assets from resource sets — raw linkage is via registry, not sets.
    Not a JPG a RAW source left typed 'raw': it is a photo (source_twins)."""
    raws = [(row["asset_id"],) for row in connection.execute(
        "SELECT items.asset_id, assets.canonical_path FROM resource_set_items AS items "
        "JOIN assets ON assets.asset_id = items.asset_id WHERE assets.asset_type = 'raw'"
    ) if formats.kind_of(Path(row["canonical_path"])) != "image"]
    removed = len(raws)
    if removed:
        connection.executemany("DELETE FROM resource_set_items WHERE asset_id = ?", raws)
        connection.execute("UPDATE resource_sets SET raw_asset_id = NULL WHERE raw_asset_id IS NOT NULL")
        # Clean up empty sets
        connection.execute("""
            DELETE FROM resource_sets WHERE set_id NOT IN (
                SELECT DISTINCT set_id FROM resource_set_items
            )
        """)
    if commit and removed:
        connection.commit()
    return removed


def link_assets(
    connection: sqlite3.Connection,
    parent_asset_id: str,
    child_asset_id: str,
    relation_type: str,
    confidence: float,
    confirmed_by: str,
    recipe_json: dict[str, object] | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO asset_links (
            link_id, parent_asset_id, child_asset_id, relation_type, recipe_json,
            confidence, confirmed_by, confirmed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(parent_asset_id, child_asset_id, relation_type) DO UPDATE SET
            recipe_json = excluded.recipe_json,
            confidence = excluded.confidence,
            confirmed_by = excluded.confirmed_by,
            confirmed_at = CURRENT_TIMESTAMP
        """,
        (
            link_id(parent_asset_id, child_asset_id, relation_type),
            parent_asset_id,
            child_asset_id,
            relation_type,
            _json(recipe_json or {}),
            confidence,
            confirmed_by,
        ),
    )


def split_incorrectly_merged_sets(connection: sqlite3.Connection, commit: bool = True) -> int:
    """Detach independent exports wrongly merged into one set; drop emptied sets.

    Moved from the repair-resource-sets CLI handler — the algorithm belongs
    with the rest of the resource-set logic, not in the dispatcher.
    """
    split_count = 0
    for merged in list_incorrectly_merged_resource_sets(connection):
        set_id = merged["set_id"]
        independent = [m for m in merged["members"] if _is_independent(m)]
        for member in independent[1:]:
            connection.execute(
                "DELETE FROM resource_set_items WHERE set_id = ? AND asset_id = ?",
                (set_id, member["asset_id"]),
            )
            split_count += 1
        remaining = connection.execute(
            "SELECT COUNT(*) AS item_count FROM resource_set_items WHERE set_id = ?",
            (set_id,),
        ).fetchone()
        if remaining is not None and int(remaining["item_count"]) == 0:
            connection.execute("DELETE FROM resource_sets WHERE set_id = ?", (set_id,))
    if split_count and commit:
        connection.commit()
    return split_count


def repaint_jobs(connection: sqlite3.Connection) -> dict[str, sqlite3.Row]:
    """The job each AI repaint is from, by the repaint's asset and not its
    file: the user may have renamed or moved that since."""
    rows = connection.execute(
        """
        SELECT json_extract(result_json, '$.asset_id') AS asset_id,
               json_extract(payload_json, '$.origin_asset_id') AS origin_asset_id,
               json_extract(payload_json, '$.origin_path') AS origin_path,
               job_id, payload_json, result_json, created_at, updated_at
        FROM jobs
        WHERE job_type = 'ai_repaint' AND status = 'succeeded'
        ORDER BY created_at, rowid
        """
    )
    return {row["asset_id"]: row for row in rows}


def repaint_origin(
    connection: sqlite3.Connection, jobs: dict[str, sqlite3.Row], asset_id: str, stacked_under: str | None = None
) -> str | None:
    """The photo an AI repaint was made of. Its job says so (`jobs`,
    repaint_jobs): the photo of the id it was asked for by, or the one at its
    path, as a photo that was written over and then removed comes back with
    another id.

    A job of an older version of the app has the path alone, where another
    photo may be by now. So `stacked_under`, the photo the repaint's stack has
    it under, comes before that; but not before a RAW, which is in no stack:
    what one says there was read off a name.

    Of a photo that has left the library: what that was made of, where it was
    a repaint itself, else the id it had. None: nobody knows."""
    job = jobs.get(asset_id)
    if job is None:
        return stacked_under
    asked = job["origin_asset_id"]
    photo = next(iter(_named(connection, {"assetId": asked, "path": job["origin_path"]})), None)
    if photo and (asked or connection.execute("SELECT 1 FROM assets WHERE asset_id = ? AND asset_type = 'raw'", (photo,)).fetchone()):
        return photo
    known = stacked_under or photo
    if known or not asked:
        return known
    return repaint_origin(connection, jobs, asked) if asked in jobs else asked


# As the editor calls a new version (copyName.js), to the letter: people call photos "version"
# something themselves.
_NEW_VERSION = re.compile(r"_version(?: \d+)?$")


def _infer_origin_stem(stem: str) -> tuple[str | None, str]:
    """The stem a derived file was made from, and how, read off its name:
    `IMG_1_edited_crop` came from `IMG_1` as a crop. (None, "import") when
    the name carries no marker."""
    inferred_kind = "import"
    current = stem
    changed = False
    while True:
        next_value = current
        if "_ai-repaint" in current:
            next_value = current.split("_ai-repaint", 1)[0]
            inferred_kind = "ai_repaint"
        elif "_edited" in current:
            next_value = current.split("_edited", 1)[0]
            if inferred_kind == "import":
                inferred_kind = "crop"
        elif "_crop" in current:
            next_value = current.split("_crop", 1)[0]
            if inferred_kind == "import":
                inferred_kind = "crop"
        elif not changed and _NEW_VERSION.search(current):  # else it was made of the new version
            next_value = _NEW_VERSION.sub("", current)
            if inferred_kind == "import":
                inferred_kind = "derived"
        if next_value == current:
            break
        current = next_value
        changed = True
    return (current if changed and current else None, inferred_kind)


def _origin_for(
    connection: sqlite3.Connection, stem: str, asset_id: str, originals: dict[str, str | None], repaints: dict[str, sqlite3.Row]
) -> tuple[str | None, str]:
    """(origin asset, version kind) of a file, when that origin is in the
    catalog: what its recipe says it was made from (`originals`,
    known_originals), or the job of an AI repaint (`repaints`, repaint_jobs),
    else what its name points at. A name is no guide where the original is
    known: IMG_1_edited.jpg made of IMG_1.CR3 is no version of another
    IMG_1.jpg. A RAW's output heads a stack of its own (register_image_file)."""
    if asset_id in originals or asset_id in repaints:
        known, version_kind = (
            (originals[asset_id], "derived") if asset_id in originals else (repaint_origin(connection, repaints, asset_id), "ai_repaint")
        )
        photo = connection.execute(
            "SELECT asset_id FROM assets WHERE asset_id = ? AND asset_type = 'image'", (known,)
        ).fetchone()
        return (str(photo["asset_id"]) if photo else None), version_kind
    origin_stem, version_kind = _infer_origin_stem(stem)
    if not origin_stem:
        return None, version_kind
    candidate_ids = [candidate for candidate in find_image_asset_ids_by_stem(connection, origin_stem) if candidate != asset_id]
    return (candidate_ids[0] if candidate_ids else None), version_kind


def _origins_first(origins: dict[str, str]) -> list[str]:
    """The photos to move, each after its origin where that is to move too: a
    photo that left its stack after a version had joined it there would leave
    that one without a main photo. Of photos made from each other in a ring
    (an edit of an edit, saved over the first) one stays, to head the others."""
    moves: dict[str, bool] = {}
    for asset_id in origins:
        chain: list[str] = []
        while asset_id in origins and asset_id not in moves and asset_id not in chain:
            chain.append(asset_id)
            asset_id = origins[asset_id]
        moves.update(dict.fromkeys(reversed(chain), True))
        if asset_id in chain:
            moves[chain[-1]] = False
    return [asset_id for asset_id, move in moves.items() if move]


def repair_resource_sets(connection: sqlite3.Connection) -> dict[str, int]:
    """Put every photo in a version stack, in one commit: split assets that
    share an id (the format before paths), take RAWs out of the stacks,
    split stacks merged across folders, attach the photos that have none
    (under their origin, see _origin_for, else as their own primary), and
    move singleton primaries that have an origin under it."""
    shared_split_count = split_shared_asset_ids(connection)
    raw_removed = remove_raw_from_resource_sets(connection)
    split_count = split_incorrectly_merged_sets(connection)

    originals = known_originals(connection)
    repaints = repaint_jobs(connection)
    repaired = primaries_created = versions_attached = 0
    for row in list_image_assets_missing_resource_set(connection):
        asset_id = str(row["asset_id"])
        origin_asset_id, version_kind = _origin_for(connection, str(row["stem"]), asset_id, originals, repaints)
        if origin_asset_id:
            attach_asset_to_resource_set(connection, asset_id, origin_asset_id=origin_asset_id, version_kind=version_kind, commit=False)
            versions_attached += 1
        else:
            attach_asset_to_resource_set(connection, asset_id, origin_asset_id=None, version_kind="import", commit=False)
            primaries_created += 1
        repaired += 1

    repaired_singletons = 0
    origins: dict[str, tuple[str, str]] = {}
    for row in list_singleton_primary_resource_sets(connection):
        primary_asset_id = str(row["primary_asset_id"])
        origin_asset_id, version_kind = _origin_for(connection, str(row["stem"]), primary_asset_id, originals, repaints)
        if origin_asset_id:
            origins[primary_asset_id] = (origin_asset_id, version_kind)
    for primary_asset_id in _origins_first({asset_id: origin for asset_id, (origin, _) in origins.items()}):
        origin_asset_id, version_kind = origins[primary_asset_id]
        reassign_asset_to_resource_set(connection, primary_asset_id, origin_asset_id=origin_asset_id, version_kind=version_kind, commit=False)
        repaired_singletons += 1
        versions_attached += 1
        repaired += 1
    connection.commit()
    return {
        "shared_assets_split": shared_split_count,
        "raw_removed_from_sets": raw_removed,
        "split_merged_sets": split_count,
        "repaired": repaired,
        "primaries_created": primaries_created,
        "versions_attached": versions_attached,
        "singleton_versions_reassigned": repaired_singletons,
    }
