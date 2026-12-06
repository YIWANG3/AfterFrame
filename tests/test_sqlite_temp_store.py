"""Every catalog connection keeps SQLite's temporary data in memory
(db.core.connect). A grid page sorted the library through about 8 MB of temp
files on disk each time it was asked, the folder tree through 2 MB: disk
writes with no gain in time (docs/review/2026-12-05-前后台资源争用梳理.md, C1)."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from media_workspace.db import connect

MEMORY = 2  # PRAGMA temp_store: 0 default, 1 file, 2 memory


class TempStoreTest(unittest.TestCase):
    def test_a_catalog_connection_keeps_its_temporary_data_in_memory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            connection = connect(Path(directory) / "catalog.sqlite3")
            try:
                self.assertEqual(connection.execute("PRAGMA temp_store").fetchone()[0], MEMORY)
            finally:
                connection.close()


if __name__ == "__main__":
    unittest.main()
