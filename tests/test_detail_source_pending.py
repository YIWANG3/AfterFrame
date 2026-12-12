"""The Inspector's detail doesn't wait on a network share
(docs/review/2026-12-05-前后台资源争用梳理.md, B5).

asset_detail statted the photo's original on every click: on a share that
is a round trip, 0.5 to 0.8 s while the link was busy and up to 2 s. For the
app's Inspector (live_source=False) an original off the system disk is
answered from the catalog with `source_pending`, and the app asks
check-sources about it, as it does for the cards in view. One on the system
disk is still statted: that costs nothing and can't hang. The agents' tools
keep the live stat.

Here the share is a folder that source_presence.volume_root calls a volume
root (as it does /Volumes/<name>)."""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from media_workspace import cli, source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.db import asset_detail, connect, init_db, set_catalog_path
from media_workspace.db import detail as detail_module
from media_workspace.reverse_lookup import resolve_image_batch

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures"
JPG = FIXTURES / "raw" / "luna-morning.jpg"


class DetailSourcePendingTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.base = Path(temp_dir.name).resolve()
        self.drive = self.base / "NAS"
        drive = str(self.drive)
        real_root = source_presence.volume_root
        patcher = mock.patch.object(
            source_presence, "volume_root",
            lambda path: drive if str(path or "").startswith(drive + os.sep) else real_root(path),
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        self.catalog = ensure_catalog(self.base / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)

    def photo(self, folder: Path) -> tuple[str, Path]:
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / "a.jpg"
        shutil.copyfile(JPG, path)
        resolve_image_batch(self.connection, [path])
        row = self.connection.execute("SELECT asset_id FROM asset_files WHERE path = ?", (str(path),)).fetchone()
        return str(row[0]), path

    def test_the_inspector_gets_an_original_on_a_share_from_the_catalog_without_a_stat(self) -> None:
        asset_id, original = self.photo(self.drive / "Shoot")
        original.unlink()  # gone, but nobody has looked yet
        with mock.patch.object(detail_module, "probe", side_effect=AssertionError("statted the share")):
            detail = asset_detail(self.connection, self.catalog.root, asset_id=asset_id, live_source=False)
        assert detail is not None
        self.assertFalse(detail["source_local"])
        self.assertEqual((detail["exists_on_disk"], detail["source_offline"], detail["source_pending"]), (True, False, True))

    def test_the_agents_and_a_photo_on_the_system_disk_get_the_live_stat(self) -> None:
        on_share, shared = self.photo(self.drive / "Shoot")
        shared.unlink()
        detail = asset_detail(self.connection, self.catalog.root, asset_id=on_share)
        assert detail is not None
        self.assertFalse(detail["source_local"])
        self.assertEqual((detail["exists_on_disk"], detail["source_pending"]), (False, False))

        local, original = self.photo(self.base / "Local")
        original.unlink()
        detail = asset_detail(self.connection, self.catalog.root, asset_id=local, live_source=False)
        assert detail is not None
        self.assertTrue(detail["source_local"])
        self.assertEqual((detail["exists_on_disk"], detail["source_pending"]), (False, False))

    def test_the_command_takes_the_inspectors_flag(self) -> None:
        asset_id, _ = self.photo(self.drive / "Shoot")
        for flag, pending in (([], False), (["--catalog-source"], True)):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = cli.main(["--catalog", str(self.catalog.root), "asset-detail", "--asset-id", asset_id, *flag])
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out.getvalue())["source_pending"], pending)


if __name__ == "__main__":
    unittest.main()
