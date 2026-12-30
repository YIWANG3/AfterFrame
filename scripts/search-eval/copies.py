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
from typing import BinaryIO

_OURS = ".running"  # locked for as long as the run that made the directory lives


@contextlib.contextmanager
def work_directory(data: Path, *, keep: bool = False) -> Iterator[Path]:
    """A directory of this run's own, removed at the end. Never another run's,
    and nothing that this command didn't make: all that is ever removed is a
    directory whose mark says that it was made here as this very one, once
    nobody holds that."""
    import fcntl

    def remove(left: Path, made: os.stat_result) -> None:
        """Out of the way first, to where nobody else puts anything: what goes
        by the name now may be another's, and is then put back."""
        aside = Path(tempfile.mkdtemp(prefix="gone-", dir=data))
        try:
            left.rename(aside / left.name)
        except OSError:  # gone
            aside.rmdir()
            return
        if os.path.samestat(os.lstat(aside / left.name), made):
            # Its mark last: what a run leaves that is killed in the middle of
            # this, the next one still knows for its own.
            for entry in list(os.scandir(aside / left.name)):
                if entry.name == _OURS:
                    continue
                if entry.is_dir(follow_symlinks=False):
                    shutil.rmtree(entry.path)
                else:
                    os.unlink(entry.path)
            shutil.rmtree(aside)
        elif os.path.lexists(left):
            print(f"{left.name} 不是评测建的，移到了 {aside}")  # and there is yet another
        else:
            (aside / left.name).rename(left)
            aside.rmdir()

    def signed(path: Path, number: int) -> bytes:
        return f"npm run eval:search {path.name} {number}\n".encode()

    def abandoned(left: Path) -> tuple[BinaryIO, os.stat_result] | None:
        """Its mark, locked, if a run that was killed left it. Looked at
        through what was opened: another may stand there a moment later."""
        try:
            directory = os.open(left, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                made = os.fstat(directory)
                mark = open(os.open(_OURS, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory), "rb")
            finally:
                os.close(directory)
        except OSError:  # not a directory, no mark in it, or gone
            return None
        try:
            fcntl.flock(mark, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if mark.read(1000) == signed(left, made.st_ino) and os.path.samestat(made, os.lstat(left)):
                return mark, made
        except OSError:  # held by its run, or gone
            pass
        mark.close()
        return None

    # And what a run that was killed was just removing.
    for left in [*data.glob("work-*"), *data.glob("gone-*/work-*")]:
        if found := abandoned(left):
            remove(left, found[1])
            found[0].close()
            if left.parent != data:
                with contextlib.suppress(OSError):  # something else is in it
                    left.parent.rmdir()
    work = Path(tempfile.mkdtemp(prefix="work-", dir=data))
    # Locked before it has its name, so that no other run ever finds it open.
    made = os.lstat(work)
    held = (work / f"{_OURS}.new").open("wb")
    fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
    held.write(signed(work, made.st_ino))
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
            remove(work, made)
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
