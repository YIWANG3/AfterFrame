"""A copy of the catalog's database to search in. The catalog itself is only
ever read: the app may have it open, and a newer sidecar opening it would raise
its schema for good."""
from __future__ import annotations

import shutil
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path


class SnapshotError(RuntimeError):
    pass


def _backup(uri: str, target: Path) -> None:
    with closing(sqlite3.connect(uri, uri=True, timeout=10)) as reader, closing(sqlite3.connect(target)) as copy:
        reader.backup(copy)  # one step: a single read transaction


def snapshot(source: Path, target: Path, tries: int = 10) -> None:
    """Copy `source` to `target` as it is at one moment, WAL included.

    With something in the WAL, a read-only connection sees both. Otherwise
    everything is in the file, and a read-only connection would still create or
    touch the WAL's files in the catalog: the file is read as immutable
    instead, and once more if anything touched it meanwhile."""
    wal = source.with_name(source.name + "-wal")

    def state() -> tuple[int, int, int]:
        stat = source.stat()
        return wal.stat().st_size if wal.exists() else 0, stat.st_mtime_ns, stat.st_size

    location = source.resolve().as_uri()
    for _ in range(tries):
        remove(target)
        before = state()
        try:
            if before[0]:  # not checkpointed yet
                _backup(f"{location}?mode=ro", target)
                break
            _backup(f"{location}?immutable=1", target)
            if state() == before:
                break
        except sqlite3.Error:  # the WAL came or went in between
            pass
        time.sleep(0.3)
    else:
        raise SnapshotError(f"图库一直在写入，没能复制出一份完整的副本：{source}")
    with closing(sqlite3.connect(target)) as copy:
        if (found := copy.execute("PRAGMA quick_check(1)").fetchone()[0]) != "ok":
            raise SnapshotError(f"图库副本没有通过完整性检查：{found}")


def clone(source: Path, target: Path) -> None:
    """Another copy of a snapshot; on APFS it takes no room until written to."""
    remove(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if sys.platform == "darwin" and subprocess.run(["/bin/cp", "-c", source, target], capture_output=True).returncode == 0:
        return
    shutil.copyfile(source, target)


def remove(database: Path) -> None:
    for suffix in ("", "-wal", "-shm", "-journal"):
        database.with_name(database.name + suffix).unlink(missing_ok=True)
