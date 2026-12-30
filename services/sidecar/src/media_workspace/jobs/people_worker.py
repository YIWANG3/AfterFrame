"""The people-worker processes a people scan hands its photos to: how many, and
sending, answering and closing. Knows nothing of the catalog or of what is in
a request; people_index_job.py does."""
from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
from collections import deque
from typing import Any

from ..processes import no_window

# People workers that analyze photos at once. Each is one Core ML process
# (the model, about 125 MB on disk, is loaded in each) taking about one core:
# two ran at 1.82 times the photos a second of one (import-pipeline-redesign
# §1.3). A quarter of the cores and a worker per 6 GB, up to three: one on
# an 8 GB Mac, three on a 12-core 18 GB one. PEOPLE_WORKERS overrides it.
PEOPLE_WORKERS_MAX = 3


def people_worker_count() -> int:
    override = os.environ.get("PEOPLE_WORKERS", "").strip()
    if override.isdigit() and int(override) > 0:
        return int(override)
    sysconf = getattr(os, "sysconf", None)  # Windows has none
    try:
        memory_gb = sysconf("SC_PAGE_SIZE") * sysconf("SC_PHYS_PAGES") / 2**30 if sysconf else 8.0
    except (OSError, ValueError):
        memory_gb = 8.0
    return max(1, min(PEOPLE_WORKERS_MAX, (os.cpu_count() or 4) // 4, int(memory_gb // 6)))


def _drain_stderr(stream: Any, tail: deque[str]) -> None:
    # Read a worker's stderr while it runs: frameworks print there (the people
    # worker sends their stdout chatter there too), and a pipe nobody reads
    # fills up and blocks the worker mid-response. The last lines explain a crash.
    with stream:
        for line in stream:
            tail.append(line.rstrip("\n"))


class _PeopleWorker:
    """One `people-worker --serve` process: a request at a time on stdin, its
    answers read by a thread into the job's shared queue (a pipe can't be
    waited on alongside others on Windows), its stderr drained by another."""

    def __init__(self, argv: list[str], answers: queue.Queue) -> None:
        self.process = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",  # stray bytes on stderr mustn't stop the drain
            bufsize=1,
            **no_window(),
        )
        self.stderr_tail: deque[str] = deque(maxlen=50)
        self.busy: dict[str, Any] | None = None
        self._answers = answers
        self._drain = threading.Thread(target=_drain_stderr, args=(self.process.stderr, self.stderr_tail), daemon=True)
        self._drain.start()
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        stdout = self.process.stdout
        assert stdout is not None
        try:
            for line in stdout:
                self._answers.put((self, line))
        except (OSError, ValueError):
            pass
        self._answers.put((self, None))  # closed: it died, or was told to stop

    def send(self, request: dict[str, Any]) -> None:
        stdin = self.process.stdin
        assert stdin is not None
        stdin.write(json.dumps(request, separators=(",", ":")) + "\n")
        stdin.flush()

    def died(self) -> str:
        self._drain.join(timeout=5)
        return "\n".join(self.stderr_tail).strip()

    def close(self) -> None:
        worker = self.process
        if worker.stdin is not None and not worker.stdin.closed:
            try:
                worker.stdin.close()
            except OSError:
                pass
        if worker.poll() is None:
            try:
                worker.wait(timeout=1)
            except subprocess.TimeoutExpired:
                worker.terminate()
                try:
                    worker.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait(timeout=5)
        self._reader.join(timeout=1)
        if worker.stdout is not None and not worker.stdout.closed:
            worker.stdout.close()
        # The drain thread closes stderr when the worker's end closes.
        self._drain.join(timeout=1)


class PeopleWorkerPool:
    """Up to `size` workers, one photo each at a time. A worker is started
    only for a photo that has none free."""

    def __init__(self, argv: list[str], size: int) -> None:
        self._argv = argv
        self._size = size
        self._answers: queue.Queue = queue.Queue()
        self._live: list[_PeopleWorker] = []
        self._started: list[_PeopleWorker] = []  # all of them, to close
        self._idle: list[_PeopleWorker] = []
        self.in_flight = 0

    def has_room(self) -> bool:
        return bool(self._idle) or len(self._live) < self._size

    def send(self, photo: dict[str, Any], request: dict[str, Any]) -> None:
        """`photo` comes back with the answer to `request`."""
        if self._idle:
            worker = self._idle.pop()
        else:
            worker = _PeopleWorker(self._argv, self._answers)
            self._live.append(worker)
            self._started.append(worker)
        worker.busy = photo
        worker.send(request)
        self.in_flight += 1

    def answer(self) -> tuple[dict[str, Any], dict[str, Any]] | None:
        """Wait for a worker: its photo and what it answered, or None when it
        was an idle one that went away (the next photo starts another)."""
        worker, line = self._answers.get()
        if worker.busy is None:
            if line is None and worker in self._live:
                self._live.remove(worker)
                if worker in self._idle:
                    self._idle.remove(worker)
            return None
        photo, worker.busy = worker.busy, None
        self.in_flight -= 1
        if line is None:
            raise RuntimeError(worker.died() or "People Worker stopped before returning a response")
        response = json.loads(line)
        self._idle.append(worker)
        return photo, response

    def close(self) -> None:
        for worker in self._started:
            worker.close()
