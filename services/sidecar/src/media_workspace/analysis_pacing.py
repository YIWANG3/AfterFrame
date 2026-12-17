"""Briefly share CPU and disk with the foreground photo viewer."""
from __future__ import annotations

import os
import threading
import time


class AnalysisPacer:
    """One per detached job. Losing the app or pipe restores normal throughput."""

    def __init__(self) -> None:
        self.until = 0.0
        if os.environ.get("AFTERFRAME_BROWSE_PIPE") == "1":
            # An unbuffered read blocks without polling or holding the GIL.
            # Never use Python's buffered stdin lock from a daemon at shutdown.
            threading.Thread(target=self._listen, daemon=True).start()

    def _listen(self) -> None:
        try:
            while os.read(0, 4096):
                self.until = time.monotonic() + 0.5
        except OSError:
            pass

    def before_photo(self) -> None:
        # At a commit boundary only. Never suspend a job indefinitely, even
        # during a slideshow, or hold a write lock while waiting.
        if self.until and time.monotonic() < self.until:
            time.sleep(0.025)
