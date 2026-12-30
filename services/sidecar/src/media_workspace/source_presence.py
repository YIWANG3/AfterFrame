"""Whether photos' originals are there, asked for the cards on screen.

Browse answers from the catalog alone; the grid then asks about the cards in
view (`check-sources`). On a network share each stat is a round trip, 10 to
30 ms and more while the link is busy, and on a share that stopped answering
one stat can block for a minute. So the stats run in parallel, a call has a
time budget, and a volume whose stat ran past it is not asked again for a
while: its files are "unknown" until then, never "missing".

A file is one of:
  present  it answered a stat
  missing  its folder answered, it isn't there
  offline  its volume isn't there (unmounted, or the share isn't answering)
  unknown  no answer within the budget, or it may not be read
"""
from __future__ import annotations

import errno
import ntpath
import os
import sys
import threading
import time
from collections import deque

WORKERS = 16  # 32 at a time was slower than 16 over SMB (1.8 s vs 1.1 s for 180 files)
BUDGET_S = 2.0
STALL_S = 30.0

# A stat that fails with one of these says the volume is in trouble, not that
# the file was deleted.
OFFLINE_ERRNOS = frozenset(
    getattr(errno, name)
    for name in ("ENOTCONN", "ETIMEDOUT", "EHOSTDOWN", "EHOSTUNREACH", "ENETDOWN", "ENETUNREACH", "ESTALE", "EIO")
    if hasattr(errno, name)
)

# volume root → time.monotonic() before which its files aren't asked about.
_stalled: dict[str, float] = {}
_stalled_lock = threading.Lock()


def volume_root(path: str) -> str | None:
    """The root of the removable or network volume a file is on, read from its
    path alone (no I/O): `/Volumes/<name>` on a Mac, a drive other than the
    system drive or a `\\\\server\\share` on Windows, `/media/<user>/<name>`,
    `/run/media/<user>/<name>` or `/mnt/<name>` on Linux. None for a file on
    the system disk."""
    path = str(path or "")
    if not path:
        return None
    if path.startswith("\\\\") or (len(path) > 1 and path[1] == ":"):
        drive, _ = ntpath.splitdrive(path)
        if not drive:
            return None
        if drive.startswith("\\\\"):
            return drive
        system = os.environ.get("SystemDrive", "C:")
        return None if drive.upper() == system.upper() else drive.upper() + "\\"
    parts = path.split("/")
    if len(parts) > 3 and parts[1] == "Volumes" and parts[2]:
        return "/Volumes/" + parts[2]
    if sys.platform.startswith("linux"):
        if len(parts) > 4 and parts[1] == "media" and parts[2] and parts[3]:
            return "/".join(parts[:4])
        if len(parts) > 5 and parts[1] == "run" and parts[2] == "media" and parts[3] and parts[4]:
            return "/".join(parts[:5])
        if len(parts) > 3 and parts[1] == "mnt" and parts[2]:
            return "/".join(parts[:3])
    return None


def is_local_path(path: str) -> bool:
    """On the system disk: reading it costs no network round trip and can't
    hang on a drive that went away."""
    return volume_root(path) is None


def _stalled_roots(now: float) -> set[str]:
    with _stalled_lock:
        for root in [root for root, until in _stalled.items() if until <= now]:
            del _stalled[root]
        return set(_stalled)


def _mark_stalled(roots: set[str], now: float) -> None:
    with _stalled_lock:
        for root in roots:
            _stalled[root] = now + STALL_S


def forget_stalls() -> None:
    """Ask every volume again (tests, and a volume known to be back)."""
    with _stalled_lock:
        _stalled.clear()


# For the end-to-end specs only: how long a stat of a file on a removable or
# network volume takes (AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS, unset in the
# app), standing in for a busy network share.
def _e2e_stat_delay() -> float:
    try:
        return max(0.0, float(os.environ.get("AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS", "0")) / 1000)
    except ValueError:
        return 0.0


def failed_stat_state(path: str, error: OSError, root_present=None) -> str:
    """"offline", "missing" or "unknown", for a file whose stat failed with
    `error`: a file is missing only when its volume answered and it isn't
    there. In a folder that may not be read, there is no telling."""
    if error.errno in OFFLINE_ERRNOS:
        return "offline"
    root = volume_root(path)
    if root is not None and not (root_present or os.path.isdir)(root):
        return "offline"
    return "missing" if isinstance(error, (FileNotFoundError, NotADirectoryError)) else "unknown"


def folder_is_gone(folder: os.PathLike[str] | str) -> bool:
    """The folder was deleted or moved away: its volume is there and says so.
    One on a drive that isn't connected is not gone, nor is one that may not
    be read, or whose share isn't answering."""
    try:
        os.stat(folder)
    except (FileNotFoundError, NotADirectoryError) as error:
        # With its separator: a folder that is itself the volume's root
        # (/Volumes/NAS) is then told from one on the system disk.
        return failed_stat_state(os.path.join(folder, ""), error) == "missing"
    except OSError:
        return False
    return False


def probe(
    paths, *, budget: float = BUDGET_S, workers: int = WORKERS, stalls: bool = True,
) -> dict[str, tuple[str, os.stat_result | None]]:
    """(state, stat result) for each path: present, missing, offline or
    unknown, as the module docstring says. Returns within about `budget`
    seconds whatever the volumes do: a stat still blocked then is left to
    finish in its own daemon thread, and its volume is not asked again for
    STALL_S seconds. Without `stalls`, which verify_all goes without, those
    marks are neither read nor written."""
    paths = [str(path) for path in dict.fromkeys(paths) if path]
    results: dict[str, tuple[str, os.stat_result | None]] = {}
    now = time.monotonic()
    stalled = _stalled_roots(now) if stalls else set()
    todo: deque[str] = deque()
    for path in paths:
        root = volume_root(path)
        if root is None:
            # On the system disk: answered at once, and can't hang.
            try:
                results[path] = ("present", os.stat(path))
            except OSError as error:
                results[path] = (failed_stat_state(path, error), None)
        elif root in stalled:
            results[path] = ("unknown", None)
        else:
            todo.append(path)
    if not todo:
        return results

    answered: dict[str, tuple[str, os.stat_result | None]] = {}
    roots_present: dict[str, bool] = {}
    lock = threading.Lock()
    finished = threading.Event()
    state = {"left": len(todo), "closed": False}

    def root_present(root: str) -> bool:
        if root not in roots_present:
            roots_present[root] = os.path.isdir(root)
        return roots_present[root]

    delay = _e2e_stat_delay()

    def classify(path: str) -> tuple[str, os.stat_result | None]:
        if delay:
            time.sleep(delay)
        try:
            return "present", os.stat(path)
        except OSError as error:
            return failed_stat_state(path, error, root_present), None

    def work() -> None:
        while True:
            with lock:
                if state["closed"] or not todo:
                    return
                path = todo.popleft()
            outcome = classify(path)
            with lock:
                if state["closed"]:
                    return
                answered[path] = outcome
                state["left"] -= 1
                if state["left"] == 0:
                    finished.set()

    for _ in range(max(1, min(workers, len(todo)))):
        threading.Thread(target=work, name="source-presence", daemon=True).start()
    finished.wait(budget)
    with lock:
        state["closed"] = True
        late = [path for path in paths if path not in results and path not in answered]
        results.update(answered)
    for path in late:
        results[path] = ("unknown", None)
    if stalls:
        _mark_stalled({root for root in (volume_root(path) for path in late) if root is not None}, time.monotonic())
    return results


SWEEP_CHUNK = 256


def probe_all(paths, *, chunk: int = SWEEP_CHUNK, budget: float = 2 * BUDGET_S) -> dict[str, tuple[str, os.stat_result | None]]:
    """probe for many files at once (the Missing view, a folder's Sync): a
    chunk at a time, each within its budget. A volume that stops answering
    is skipped for the rest of the sweep (its files "unknown"), so one dead
    share costs one budget, not one per file. Verify Files waits longer:
    verify_all."""
    paths = [str(path) for path in dict.fromkeys(paths) if path]
    results: dict[str, tuple[str, os.stat_result | None]] = {}
    for start in range(0, len(paths), chunk):
        results.update(probe(paths[start:start + chunk], budget=budget))
    return results


# Verify Files is what the user asked for, and runs as a job: a chunk may
# take this long before its stragglers are looked into.
VERIFY_BUDGET_S = 30.0
# How long a volume's root has to say it is there.
ROOT_BUDGET_S = 5.0


def root_answers(root: str, budget: float = ROOT_BUDGET_S) -> bool:
    """Whether a volume's root answers as a folder within `budget` seconds;
    a share that stopped answering can block the asking thread for minutes,
    which is left to finish on its own."""
    answer: dict[str, bool] = {}

    def ask() -> None:
        answer["dir"] = os.path.isdir(root)

    thread = threading.Thread(target=ask, name="source-presence-root", daemon=True)
    thread.start()
    thread.join(budget)
    return answer.get("dir", False)


def verify_all(
    paths, *, chunk: int = SWEEP_CHUNK, budget: float | None = None, progress=None,
) -> dict[str, tuple[str, os.stat_result | None]]:
    """Every file's state, for Verify Files, where a slow volume is waited
    for instead of written off. probe_all gives a chunk a budget and, past
    it, calls that volume's files "unknown" for STALL_S seconds: on a busy
    network share one slow chunk did that to thousands of files, which
    Verify then reported as not connected
    (docs/review/2026-12-05-前后台资源争用梳理.md, A2).

    Here the files that didn't answer within a chunk's budget are asked
    again once their volume's root has answered. A volume whose root
    doesn't answer is offline, and its other files with it without asking
    each; only a file that didn't answer twice stays "unknown". The marks
    probe keeps for browsing are neither read nor written. `progress`, when
    given, is told {processed, total} after each chunk."""
    budget = VERIFY_BUDGET_S if budget is None else budget
    paths = [str(path) for path in dict.fromkeys(paths) if path]
    results: dict[str, tuple[str, os.stat_result | None]] = {}
    down: set[str] = set()
    for start in range(0, len(paths), chunk):
        ask = []
        for path in paths[start:start + chunk]:
            if volume_root(path) in down:
                results[path] = ("offline", None)
            else:
                ask.append(path)
        for _attempt in range(2):
            if not ask:
                break
            answered = probe(ask, budget=budget, stalls=False)
            results.update(answered)
            late = [path for path in ask if answered[path][0] == "unknown"]
            for root in {root for root in (volume_root(path) for path in late) if root is not None}:
                if not root_answers(root):
                    down.add(root)
            for path in late:
                if volume_root(path) in down:
                    results[path] = ("offline", None)
            ask = [path for path in late if volume_root(path) not in down]
        if progress is not None:
            progress({"processed": min(start + chunk, len(paths)), "total": len(paths)})
    return results


def gone(paths) -> set[str]:
    """Of these files, the ones gone for sure: their volume answered and they
    aren't there. One on a drive that isn't connected, that didn't answer in
    time, or that may not be read, is not gone: nothing may be done to its
    record on that basis."""
    return {path for path, (state, _) in probe(paths).items() if state == "missing"}
