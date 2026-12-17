"""Per-catalog shortcuts. A key adds an existing tag, never creates one."""
from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import Any

from . import raw_pairs
from .settings import get_app_setting

_KEY = "tag_shortcuts"


def bindings(connection: sqlite3.Connection) -> dict[str, str]:
    try:
        raw = get_app_setting(connection, _KEY)
    except json.JSONDecodeError:
        return {}
    if not isinstance(raw, dict):
        return {}
    return {key: tag for key, tag in raw.items() if key and isinstance(tag, str) and tag}


def _write(connection: sqlite3.Connection, keys: dict[str, str]) -> None:
    connection.execute(
        """INSERT INTO app_settings (setting_key, value_json) VALUES (?, ?)
           ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json""",
        (_KEY, json.dumps(keys, ensure_ascii=False)),
    )


def retarget(connection: sqlite3.Connection, source: str, target: str | None) -> None:
    """Inside the tag edit's transaction. An existing target keeps its own key."""
    if source == target:
        return
    keys = bindings(connection)
    key = next((key for key, tag in keys.items() if tag == source), None)
    if key is not None:
        if target and target not in keys.values():
            keys[key] = target
        else:
            del keys[key]
        _write(connection, keys)


def assign(connection: sqlite3.Connection, tag: str, binding: str | None) -> dict[str, str]:
    with connection:
        if not connection.in_transaction:
            connection.execute("BEGIN IMMEDIATE")
        keys = bindings(connection)
        if binding:
            if not connection.execute("SELECT 1 FROM tags WHERE tag = ?", (tag,)).fetchone():
                raise ValueError("Unknown tag")
            if binding in keys and keys[binding] != tag:
                raise ValueError("Tag shortcut already in use")
        keys = {key: name for key, name in keys.items() if name != tag}
        if binding:
            keys[binding] = tag
        _write(connection, keys)
    return keys


def apply(
    connection: sqlite3.Connection, asset_ids: list[str], tag: str, binding: str, undo_at: str | None = None,
) -> dict[str, Any]:
    """Track just the rows inserted here, including a paired RAW. An existing
    tag keeps its source, and a tag removed and added later survives Undo."""
    from .tags import resolve_tag

    with connection:
        if not connection.in_transaction:
            connection.execute("BEGIN IMMEDIATE")
        if undo_at is not None:
            # The tag may have been renamed since the notification appeared.
            resolved = resolve_tag(connection, tag)
            if resolved is None or resolved.is_new:
                return {"stale": True, "asset_ids": []}
            tag = resolved.tag
        elif bindings(connection).get(binding) != tag or not connection.execute(
            "SELECT 1 FROM tags WHERE tag = ?", (tag,),
        ).fetchone():
            return {"stale": True, "asset_ids": []}
        ids = list(dict.fromkeys(asset_ids))
        raws = {} if undo_at is not None else raw_pairs.merged_raws(connection, ids)
        stamp = undo_at if undo_at is not None else datetime.now(UTC).isoformat()
        changed = []
        for asset_id in dict.fromkeys([*ids, *raws.values()]):
            if undo_at is not None:
                cursor = connection.execute(
                    "DELETE FROM asset_tags WHERE asset_id = ? AND tag = ? AND source = 'user' AND created_at = ?",
                    (asset_id, tag, stamp),
                )
            else:
                cursor = connection.execute(
                    """INSERT OR IGNORE INTO asset_tags (asset_id, tag, source, created_at)
                       SELECT asset_id, ?, 'user', ? FROM assets WHERE asset_id = ?""",
                    (tag, stamp, asset_id),
                )
            if cursor.rowcount:
                changed.append(asset_id)
        touched = set(changed)
        count = sum(asset_id in touched or raws.get(asset_id) in touched for asset_id in ids)
    return {"asset_ids": changed, "count": count, "created_at": stamp}
