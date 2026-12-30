"""Where a run keeps its copies of the catalog, and what is taken out of them
before the pictures are asked."""
from __future__ import annotations

import contextlib
import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
from collections.abc import Iterable, Iterator
from pathlib import Path

_OURS = ".running"  # locked for as long as the run that made the directory lives


@contextlib.contextmanager
def work_directory(data: Path, *, keep: bool = False) -> Iterator[Path]:
    """A directory of this run's own, removed at the end. Never another run's,
    and nothing that this command didn't make: all that is ever removed is a
    directory whose mark says that it was made here as this very one, once
    nobody holds that."""
    import fcntl

    def signed(path: Path) -> str:
        return f"npm run eval:search {path.name} {path.stat().st_ino}\n"

    def hold(path: Path, mode: str) -> object | None:
        held = path.open(mode)
        try:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            held.close()
            return None
        return held

    for left in data.glob("work-*"):  # by a run that was killed
        mark = left / _OURS
        if left.is_symlink() or not left.is_dir() or mark.is_symlink() or not mark.is_file():
            continue
        if mark.stat().st_size < 1000 and mark.read_bytes() == signed(left).encode() and (held := hold(mark, "r")):
            shutil.rmtree(left)
            held.close()
    work = Path(tempfile.mkdtemp(prefix="work-", dir=data))
    # Locked before it has its name, so that no other run ever finds it open.
    held = hold(work / f"{_OURS}.new", "w")
    held.write(signed(work))
    held.flush()
    os.rename(work / f"{_OURS}.new", work / _OURS)
    try:
        yield work
    finally:
        mark = work / _OURS
        ours = not work.is_symlink() and mark.is_file() and mark.stat().st_ino == os.fstat(held.fileno()).st_ino
        if ours and keep:
            kept = work.with_name(work.name.replace("work-", "kept-", 1))
            mark.unlink()
            work.rename(kept)
            print(f"副本留在 {kept}")
        elif ours:
            shutil.rmtree(work)
        held.close()


def half_of(asset_ids: Iterable[str]) -> list[str]:
    """Every other one, whichever photos came since."""
    return [asset_id for asset_id in asset_ids if hashlib.sha1(asset_id.encode()).digest()[0] % 2]


def take_notes_off(database: Path, asset_ids: Iterable[str]) -> None:
    """As if nobody had said yet what these photos show: no tags, no
    description, by the AI or by hand, and no place that the AI told."""
    with contextlib.closing(sqlite3.connect(database)) as db, db:
        db.execute("CREATE TEMP TABLE bare (asset_id TEXT PRIMARY KEY)")
        db.executemany("INSERT INTO bare VALUES (?)", ((asset_id,) for asset_id in asset_ids))
        among = "asset_id IN (SELECT asset_id FROM bare)"
        for what in ("asset_ai_annotations WHERE", "asset_tags WHERE", "asset_locations WHERE source = 'ai' AND"):
            db.execute(f"DELETE FROM {what} {among}")
        db.execute(f"UPDATE assets SET user_description = NULL, metadata_json = json_remove(metadata_json, '$.title', '$.artist') WHERE {among}")


def leave_the_pictures(database: Path) -> None:
    """No photo has a word to its name, not even in that of its file: what is
    found is found for what it shows. The questions are made of the words."""
    with contextlib.closing(sqlite3.connect(database)) as db, db:
        for table in ("asset_ai_annotations", "asset_tags", "asset_local_text", "asset_locations", "collection_items", "person_group_faces"):
            db.execute(f"DELETE FROM {table}")
        db.execute("""
            UPDATE assets SET user_description = NULL, stem = 'p' || rowid, canonical_path = '/p' || rowid || extension,
                metadata_json = json_remove(metadata_json, '$.camera_make', '$.camera_model', '$.lens_model', '$.title', '$.artist')""")


def digest(root: Path, paths: Iterable[Path]) -> str:
    """Of what is in the files, under their names."""
    found = hashlib.sha256()
    for path in sorted(paths):
        found.update(f"{path.relative_to(root).as_posix()}\0{path.stat().st_size}\0".encode())
        with path.open("rb") as file:
            while piece := file.read(1 << 22):
                found.update(piece)
    return found.hexdigest()[:16]


def digest_of(value: object) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]
