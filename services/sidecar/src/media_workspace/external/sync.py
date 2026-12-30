"""Plan against a snapshot, then import exact files and commit a single sync revision."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

from ..catalog import CatalogPaths
from ..db.jobs import create_job, get_job
from ..db.maintenance import relink_asset
from ..formats import IMPORTABLE_HERE
from ..job_runner import run_import_job
from .managed import copy_original, digest
from .projection import Record, folders, project
from .reader import read
from .snapshot import Snapshot, SourceError


def _asset(db: sqlite3.Connection, path: Path) -> str | None:
    row = db.execute("SELECT asset_id FROM asset_files WHERE path=?", (str(path),)).fetchone()
    return row[0] if row else None


def _index(db: sqlite3.Connection, catalog: CatalogPaths, paths: list[Path]) -> None:
    # Keep command lines and the job history bounded. Never replace a selection
    # with a recursive walk of its common ancestor.
    for start in range(0, len(paths), 400):
        batch = paths[start:start + 400]
        if any(not p.is_file() or p.resolve() != p for p in batch):
            raise SourceError("changed")
        job_id = str(create_job(db, "import", {})["job_id"])
        run_import_job(db, catalog.root, job_id, [], batch, mode="processed_only",
                                generate_hd=False, analyze_colors=False, respect_tombstones=True, persist_roots=False)
        if (get_job(db, job_id) or {}).get("status") != "succeeded":
            raise SourceError("incomplete")


def _source(db: sqlite3.Connection, data: Snapshot) -> tuple[Record, dict[str, Record]]:
    path = str(data.path)
    row = db.execute("SELECT * FROM catalog_sources WHERE path=?", (path,)).fetchone()
    if data.identity:
        match = db.execute("SELECT path FROM catalog_sources WHERE kind=? AND identity=?", (data.kind, data.identity)).fetchone()
        if match and match[0] != path:
            raise SourceError("identity")
    if not row and data.signature and not data.identity:
        if db.execute("SELECT 1 FROM catalog_sources WHERE kind=? AND signature=?", (data.kind, data.signature)).fetchone():
            raise SourceError("identity")
    if not row:
        return {"source_id": uuid4().hex, "revision": "", "albums_json": "{}", "linked": True}, {}
    if data.kind != row["kind"] or data.identity != row["identity"]:
        raise SourceError("identity")
    previous = {key: json.loads(value) for key, value in db.execute(
        "SELECT file_key, data_json FROM catalog_source_items WHERE source_id=?", (row["source_id"],)
    )}
    if not data.identity and previous and data.photos:
        # Lightroom has no dependable catalog UUID across versions. Local IDs
        # alone are too weak to identify a different database at the same path.
        if not any(key in previous and (not key.startswith("local:") or previous[key]["path"] == str(photo.path))
                   for key, photo in data.photos.items()):
            raise SourceError("identity")
    return dict(row), previous


def _inventory(data: Snapshot) -> str:
    """A disconnected drive becoming available changes what was approved."""
    signature = hashlib.sha256()
    for photo in data.photos.values():
        path = photo.path
        try:
            stat = path.stat() if path else None
        except OSError:
            stat = None
        details = (stat.st_size, stat.st_mtime_ns, stat.st_mode) if stat else ()
        signature.update(repr((photo.key, str(path), details)).encode())
    return signature.hexdigest()


def _plan(db: sqlite3.Connection, catalog: CatalogPaths, data: Snapshot, previous: dict[str, Record], request: Record) -> tuple[Record, list[Record]]:
    stats = {"photos": len(data.photos), "versions": sum(len(p.versions) for p in data.photos.values()),
             "albums": len(data.albums), "added": 0, "existing": 0, "changed": 0,
             "offline": 0, "conflicts": 0, "skipped": data.discarded, "managed": 0}
    records: list[Record] = []
    new_paths: set[Path] = set()
    for key, photo in data.photos.items():
        old = previous.get(key, {})
        prior = old.get("asset")
        path = photo.path
        if prior and not db.execute("SELECT 1 FROM assets WHERE asset_id=?", (prior,)).fetchone():
            stats["skipped"] += 1
            continue
        if not path or not path.is_file() or path.suffix.lower() not in IMPORTABLE_HERE:
            stats["offline"] += 1
            continue
        checksum = old.get("checksum")
        if photo.managed:
            if prior:
                local = Path(old["local"])
                if not checksum or not local.is_file() or local.resolve() != local or local.is_relative_to(data.path.parent / "Originals"):
                    stats["conflicts"] += 1
                    continue
                if (request["action"] == "apply" and digest(path) != checksum) or local.samefile(path):
                    stats["conflicts"] += 1
                    continue
                path = local
            else:
                stats["managed"] += 1
                if request["action"] == "preview":
                    continue
                if not request.get("destination"):
                    stats["skipped"] += 1
                    continue
                path, checksum = copy_original(data, key, path, request["destination"], catalog.root)
        elif checksum:
            stats["conflicts"] += 1
            continue
        asset = _asset(db, path)
        move = False
        if prior and prior != asset:
            stored = db.execute("SELECT canonical_path FROM assets WHERE asset_id=?", (prior,)).fetchone()
            if asset or not stored or stored[0] != old.get("local") or Path(stored[0]).exists() or key.startswith("local:"):
                stats["conflicts"] += 1
                continue
            asset, move = prior, True
        if not asset and db.execute("SELECT 1 FROM deleted_files WHERE path=?", (str(path),)).fetchone():
            stats["skipped"] += 1
            continue
        versions = [asdict(v) for v in photo.versions]
        if asset:
            stats["existing"] += 1
            if old.get("versions") != versions or move:
                stats["changed"] += 1
        else:
            new_paths.add(path)
        records.append({**old, "key": key, "path": str(photo.path), "local": str(path), "asset": asset,
                        "versions": versions, "move": move, "checksum": checksum})
    stats["added"] = len(new_paths)
    return stats, records


def _apply(db: sqlite3.Connection, catalog: CatalogPaths, data: Snapshot, source: Record,
           records: list[Record], stats: Record, linked: bool) -> None:
    paths = list(dict.fromkeys(Path(r["local"]) for r in records if not r["asset"]))
    _index(db, catalog, paths)
    sid = source["source_id"]
    with db:
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("SELECT revision FROM catalog_sources WHERE path=?", (str(data.path),)).fetchone()
        if (current[0] if current else "") != source["revision"]:
            raise SourceError("changed")
        confirmed = []
        indexed: set[str] = set()
        for record in records:
            path = Path(record["local"])
            if record.pop("move"):
                result = relink_asset(db, record["asset"], path, commit=False)
                if result["status"] != "relinked":
                    stats["conflicts"] += 1
                    continue
            asset = _asset(db, path)
            if not asset:
                # A decoder can skip an unreadable file while its siblings
                # succeeded. Commit the successes and retry this file later.
                stats["skipped"] += 1
                continue
            if record["asset"] not in (None, asset):
                stats["conflicts"] += 1
                continue
            if not record["asset"]:
                indexed.add(asset)
            record["asset"] = asset
            confirmed.append(record)
        stats["added"] = len(indexed)
        mapping = json.loads(source["albums_json"])
        folders(db, data, mapping)
        db.execute(
            """INSERT INTO catalog_sources(source_id,kind,path,identity,linked,revision,signature,albums_json)
               VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET linked=excluded.linked,
               revision=excluded.revision, signature=excluded.signature, albums_json=excluded.albums_json, updated_at=CURRENT_TIMESTAMP""",
            (sid, data.kind, str(data.path), data.identity, linked, uuid4().hex, data.signature, json.dumps(mapping)),
        )
        stats["conflicts"] += project(db, sid, confirmed, mapping, apply=True)
        db.executemany(
            """INSERT INTO catalog_source_items(source_id,file_key,asset_id,data_json) VALUES(?,?,?,?)
               ON CONFLICT(source_id,file_key) DO UPDATE SET asset_id=excluded.asset_id,data_json=excluded.data_json""",
            ((sid, r["key"], r["asset"], json.dumps(r, ensure_ascii=False)) for r in confirmed),
        )


def run(db: sqlite3.Connection, catalog: CatalogPaths, request: Record) -> Record:
    action = request["action"]
    if action == "list":
        return {"sources": [dict(row) for row in db.execute(
            "SELECT source_id AS id,kind,path,updated_at AS updated FROM catalog_sources WHERE linked=1 ORDER BY updated_at DESC"
        )]}
    if action == "unlink":
        with db:
            db.execute("UPDATE catalog_sources SET linked=0, revision=? WHERE source_id=?", (uuid4().hex, request["id"]))
        return run(db, catalog, {"action": "list"})
    if action not in ("preview", "apply") or (action == "apply" and not request.get("token")):
        raise SourceError("changed")
    if request.get("id"):
        stored = db.execute("SELECT path FROM catalog_sources WHERE source_id=? AND linked=1", (request["id"],)).fetchone()
        if not stored:
            raise SourceError("unavailable")
        path = Path(stored[0])
    else:
        path = Path(request["path"])
    data = read(path, request.get("token"))
    source, previous = _source(db, data)
    revision = source["revision"]
    inventory = _inventory(data)
    if action == "apply" and (request.get("revision") != revision or request.get("inventory") != inventory):
        raise SourceError("changed")
    stats, records = _plan(db, catalog, data, previous, request)
    if action == "apply":
        _apply(db, catalog, data, source, records, stats, bool(request.get("linked", True)))
    else:
        stats["conflicts"] += project(db, source["source_id"], records, json.loads(source["albums_json"]), apply=False)
    return {"path": str(data.path), "kind": data.kind, "token": data.token, "revision": revision, "inventory": inventory,
            "linked": bool(source["linked"]), "stats": stats}


def command(db: sqlite3.Connection, catalog: CatalogPaths, request: Record) -> Record:
    try:
        return run(db, catalog, request)
    except SourceError as error:
        return {"error": str(error)}
    except OSError:
        return {"error": "unavailable"}
    except sqlite3.OperationalError as exc:
        return {"error": "busy" if "locked" in str(exc) else "schema"}
    except (sqlite3.DatabaseError, ValueError, TypeError, KeyError, AttributeError):
        return {"error": "schema"}
