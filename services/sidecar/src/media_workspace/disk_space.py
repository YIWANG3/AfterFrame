"""Back pressure at committed job boundaries. Never probe a missing volume's parent."""

from __future__ import annotations

import os
import shutil
import time
from collections.abc import Callable
from pathlib import Path

from .db import get_job, update_job

GB = 1_000_000_000


def background_reserve(total: int) -> int:
    # Match electron/diskSpace.js. A 10 TB NAS shouldn't need 200 GB free.
    # On small volumes even an empty drive may not have 2 GB.
    return min((total + 9) // 10, 8 * GB, max(2 * GB, (total + 49) // 50))


def space_issue(directory: Path) -> str | None:
    try:
        # An isolated app can simulate a full volume without filling the host.
        marker = os.environ.get("AFTERFRAME_E2E_LOW_SPACE_FILE")
        if marker and os.environ.get("NODE_ENV") == "test" and Path(marker).exists():
            return "low"
        usage = shutil.disk_usage(directory)
    except OSError:
        return "unavailable"
    if usage.total <= 0:
        return "unavailable"
    return "low" if usage.free < background_reserve(usage.total) else None


class JobSpace:
    """Keep the running worker, its queue position and its in-memory cursor.

    A user pause stops the people worker. A space wait instead keeps the job
    running (also for import serialization) and only suspends new writes.
    """

    def __init__(self, connection, job_id: str, check_cancel: Callable[[], None]) -> None:
        self.connection = connection
        self.job_id = job_id
        self.check_cancel = check_cancel
        database = connection.execute("PRAGMA database_list").fetchone()[2]
        self.catalog_dir = Path(database).parent if database else None
        self.next_check: dict[Path, float] = {}

    def check_catalog(self) -> None:
        if self.catalog_dir and not self.connection.in_transaction:
            self.check(self.catalog_dir)

    def check(self, directory: Path) -> None:
        # Once a second per target even where a batch reports every photo.
        if time.monotonic() < self.next_check.get(directory, 0):
            return
        issue = space_issue(directory)
        if issue:
            self._wait(directory, issue)
        self.next_check[directory] = time.monotonic() + 1

    def _wait(self, directory: Path, issue: str) -> None:
        job = get_job(self.connection, self.job_id) or {}
        result = job.get("result") or {}
        if not isinstance(result, dict):
            result = {}
        shown = None
        heartbeat = 0.0
        reason: str | None = issue
        while reason:
            self.check_cancel()
            if reason != shown or time.monotonic() >= heartbeat:
                # No open write transaction while waiting. The stale-job
                # reaper needs a heartbeat even if the user is away.
                update_job(self.connection, self.job_id, result={
                    **result, "space_wait": {"reason": reason, "path": str(directory)},
                })
                shown = reason
                heartbeat = time.monotonic() + 60
            time.sleep(1)
            self.check_cancel()
            reason = space_issue(directory)
        update_job(self.connection, self.job_id, result=result)
