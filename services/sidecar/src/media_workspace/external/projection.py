"""Apply external metadata without taking ownership of a local edit."""
from __future__ import annotations

import sqlite3
from collections import defaultdict
from typing import Any

from ..db import catalog_sources, raw_pairs
from ..db.collections import create_collection, subtree_ids, update_collection
from ..db.tags import TagResolver, ensure_tag
from .snapshot import Snapshot, SourceError

Record = dict[str, Any]


def folders(db: sqlite3.Connection, data: Snapshot, mapping: Record) -> dict[str, str]:
    """Missing local folders stay removed. A locally renamed/moved folder wins."""
    if not data.albums:
        return {}
    nodes = {**data.albums, "": (data.path.stem, "")}
    result: dict[str, str] = {}
    seen: set[str] = set()

    def visit(key: str, depth: int) -> str | None:
        if key in seen:
            return result.get(key)
        if depth > 100:
            raise SourceError("schema")
        seen.add(key)
        name, parent = nodes[key]
        parent_id = visit(parent if parent in nodes else "", depth + 1) if key else None
        if key and not parent_id:
            return None
        if key not in mapping:
            cid = create_collection(db, name, parent_id=parent_id, commit=False, at_end=True)["collection_id"]
            mapping[key] = {"id": cid, "name": name, "parent": parent_id}
        else:
            old = mapping[key]
            cid = old["id"]
            row = catalog_sources.folder_name_and_parent(db, cid)
            if not row:
                return None
            if name != old["name"] and row["name"] == old["name"]:
                update_collection(db, cid, name=name, commit=False)
                old["name"] = name
            if parent_id != old["parent"] and row["parent_collection_id"] == old["parent"] and parent_id not in subtree_ids(db, cid):
                catalog_sources.set_folder_parent(db, cid, parent_id)
                old["parent"] = parent_id
        result[key] = cid
        return cid

    for key in nodes:
        visit(key, 0)
    return result


def _tags(db: sqlite3.Connection, resolver: TagResolver, source: str, aid: str, wanted: set[str]) -> None:
    # Two catalogs can contribute the same tag. An explicit removal stays removed
    # until that spelling actually disappears from the source and is added again.
    old = catalog_sources.given_tags(db, source, aid)
    resolved = {item.tag: item for tag in sorted(wanted) if (item := resolver.resolve(tag))}
    for tag in old - resolved.keys():
        catalog_sources.take_back_tag(db, source, aid, tag)
    for tag in resolved.keys() - old:
        ensure_tag(db, resolved[tag], resolver=resolver)
        catalog_sources.give_tag(db, source, aid, tag)


def _memberships(db: sqlite3.Connection, source: str, aid: str, before: set[str], after: set[str]) -> None:
    for cid in before - after:
        catalog_sources.take_out_of_folder(db, source, aid, cid)
    for cid in after - before:
        catalog_sources.put_in_folder(db, source, aid, cid)


def project(db: sqlite3.Connection, source: str, records: list[Record], mapping: Record, *, apply: bool) -> int:
    # Use one projection per visible asset, including merged RAW+JPG pairs.
    pairs = catalog_sources.photo_of_paired_raw(db)
    covers = pairs if raw_pairs.is_merged(db) else {}
    peers = {**pairs, **{jpg: raw for raw, jpg in pairs.items()}}
    companions = {jpg: raw for raw, jpg in covers.items()}
    groups: dict[str, list[Record]] = defaultdict(list)
    for record in records:
        aid = record.get("asset")
        if aid:
            groups[covers.get(str(aid), str(aid))].append(record)
    resolver = TagResolver(db)
    conflicts = 0
    for cover, group in groups.items():
        primary = min(group, key=lambda r: (r["asset"] != cover, r["key"]))
        versions = [v for r in group for v in r["versions"]]
        main = primary["versions"][0]
        before = {cid for r in group for cid in r.get("members", [])}
        members = {mapping[k]["id"] for v in versions for k in (v["albums"] or []) if k in mapping}
        tags = {tag for v in versions for tag in (v["tags"] or [])}
        targets = [cover, companions[cover]] if cover in companions else [cover]
        rows = [catalog_sources.rating_and_flag(db, aid) for aid in targets]
        conflict = any(
            r["asset"] != primary["asset"] and r["versions"][0][field] not in (None, main[field])
            for r in group for field in ("rating", "flag") if main[field] is not None
        )
        for field in ("rating", "flag"):
            raw_value = main[field]
            if raw_value is None and not main[field + "_empty"]:
                continue  # absent column/layer or unknown encoding
            last = primary.setdefault("last_source", {})
            if field in last and last[field] == raw_value:
                continue  # a local-only change is never a conflict
            value = raw_value or 0
            local = "app_" + field
            origin = field + "_origin"
            if apply:
                last[field] = raw_value
            if not value and field not in primary.get("applied", {}):
                # No prior source rating to clear. Preserve embedded/XMP
                # stars, including those read by the first indexing pass.
                continue
            if any(row[origin] not in (None, source) or
                   (row[origin] == source and field in primary.get("applied", {}) and row[local] != primary["applied"][field])
                   for row in rows):
                if any((row[local] or 0) != value for row in rows):
                    conflict = True
                continue
            if apply:
                for aid, row in zip(targets, rows, strict=True):
                    if row[local] != value or row[origin] != source:
                        catalog_sources.give_rating_or_flag(db, source, aid, field, value)
                primary.setdefault("applied", {})[field] = value
        conflicts += int(conflict)
        if not apply:
            continue
        if all(v["tags"] is not None for v in versions):
            for aid in targets:
                _tags(db, resolver, source, aid, tags)
        if all(v["albums"] is not None for v in versions):
            _memberships(db, source, cover, before, members)
            # Separating a merged pair copies its memberships onto the RAW.
            # Remove a formerly contributed membership even on the other half.
            peer = peers.get(cover)
            if peer and peer not in groups and peer not in targets:
                _memberships(db, source, peer, before, before & members)
            for r in group:
                r["members"] = sorted(members)
    return conflicts
