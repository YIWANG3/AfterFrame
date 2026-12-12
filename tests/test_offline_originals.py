"""A photo on a drive or share that isn't connected is not missing (#518 P0).

Offline used to read as missing: Verify Files and the Missing view flagged it,
and worse, folded its record onto a copy of the same bytes imported from
elsewhere (fold_copies), as an import did (claim_moved_original) — its
rating, tags and folders moved to the copy while the NAS was merely down, and
the NAS file came back as a bare new photo. A photo removed from the library
while offline got no tombstone, so the share's catch-up brought it back.

Here the drive is a folder that source_presence.volume_root calls a volume
root (as it does /Volumes/<name>); unplugging it is renaming it away."""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from media_workspace import source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.db import asset_detail, connect, init_db, set_catalog_path
from media_workspace.db.maintenance import delete_image_asset_from_catalog, verify_assets
from media_workspace.reverse_lookup import resolve_image_batch
from media_workspace.watched import scan_new_media

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures"
JPG = FIXTURES / "raw" / "luna-morning.jpg"


class OfflineOriginalsTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.base = Path(temp_dir.name).resolve()
        self.drive = self.base / "NAS"
        self.shoot = self.drive / "Shoot"
        self.shoot.mkdir(parents=True)
        self.local = self.base / "Local"
        self.local.mkdir()
        real_root = source_presence.volume_root
        drive = str(self.drive)
        patcher = mock.patch.object(
            source_presence, "volume_root",
            lambda path: drive if str(path or "").startswith(drive + os.sep) else real_root(path),
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        source_presence.forget_stalls()
        self.addCleanup(source_presence.forget_stalls)
        self.catalog = ensure_catalog(self.base / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)

    # ── helpers ──
    def place(self, folder: Path, name: str = "a.jpg") -> Path:
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / name
        shutil.copyfile(JPG, target)
        return target

    def imported(self, *paths: Path) -> dict:
        return resolve_image_batch(self.connection, list(paths))

    def id_at(self, path: Path) -> str:
        row = self.connection.execute("SELECT asset_id FROM asset_files WHERE path = ?", (str(path),)).fetchone()
        self.assertIsNotNone(row, f"no record at {path}")
        return str(row[0])

    def asset(self, asset_id: str):
        return self.connection.execute(
            "SELECT canonical_path, exists_on_disk, app_rating FROM assets WHERE asset_id = ?", (asset_id,)
        ).fetchone()

    def asset_count(self) -> int:
        return self.connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0]

    def rated_photo_on_the_drive(self) -> tuple[str, Path]:
        original = self.place(self.shoot)
        self.imported(self.shoot)
        asset_id = self.id_at(original)
        self.connection.execute(
            "UPDATE assets SET app_rating = 4, created_at = '2026-01-01 00:00:00' WHERE asset_id = ?", (asset_id,)
        )
        self.connection.commit()
        return asset_id, original

    def unplug(self) -> None:
        self.drive.rename(self.base / "NAS-away")

    def plug_back(self) -> None:
        (self.base / "NAS-away").rename(self.drive)

    # ── Verify Files ──
    def test_verify_leaves_the_photos_of_a_drive_that_is_not_connected_as_they_were(self) -> None:
        asset_id, original = self.rated_photo_on_the_drive()
        self.unplug()
        result = verify_assets(self.connection)
        self.assertEqual((result["checked"], result["offline"], result["missing"], result["newly_missing"]), (1, 1, 0, 0))
        self.assertEqual(self.asset(asset_id)["exists_on_disk"], 1)
        # Back, and then really gone: missing.
        self.plug_back()
        original.unlink()
        result = verify_assets(self.connection)
        self.assertEqual((result["offline"], result["missing"], result["newly_missing"]), (0, 1, 1))
        self.assertEqual(self.asset(asset_id)["exists_on_disk"], 0)

    def test_verify_does_not_fold_a_photo_onto_its_copy_while_its_drive_is_not_connected(self) -> None:
        asset_id, original = self.rated_photo_on_the_drive()
        copy = self.place(self.local)
        self.assertEqual(self.imported(self.local)["newly_added"], 1)
        copy_id = self.id_at(copy)
        self.unplug()

        result = verify_assets(self.connection)

        self.assertEqual(result["folded"], 0)
        self.assertEqual(self.asset_count(), 2)
        self.assertEqual(self.asset(asset_id)["canonical_path"], str(original))
        self.assertEqual(self.asset(asset_id)["app_rating"], 4)
        self.assertEqual(self.id_at(copy), copy_id)
        # The drive back and the original really gone: the record takes its copy's place, as before.
        self.plug_back()
        original.unlink()
        self.assertEqual(verify_assets(self.connection)["folded"], 1)
        self.assertEqual(self.id_at(copy), asset_id)

    # ── import ──
    def test_importing_a_copy_does_not_claim_a_photo_whose_drive_is_not_connected(self) -> None:
        asset_id, original = self.rated_photo_on_the_drive()
        self.unplug()
        copy = self.place(self.local)

        result = self.imported(self.local)

        self.assertEqual((result["newly_added"], result.get("claimed_moved", 0)), (1, 0))
        self.assertNotEqual(self.id_at(copy), asset_id)
        self.assertEqual(self.asset(asset_id)["canonical_path"], str(original))
        self.assertEqual(self.asset(asset_id)["app_rating"], 4)

    # ── Remove from Library ──
    def test_a_photo_removed_while_its_drive_is_not_connected_does_not_come_back_with_it(self) -> None:
        asset_id, original = self.rated_photo_on_the_drive()
        size, mtime = original.stat().st_size, original.stat().st_mtime
        self.unplug()

        delete_image_asset_from_catalog(self.connection, self.catalog.root, asset_id)

        row = self.connection.execute("SELECT file_size, mtime FROM deleted_files WHERE path = ?", (str(original),)).fetchone()
        self.assertIsNotNone(row, "no tombstone for the photo on the unplugged drive")
        self.assertEqual(int(row["file_size"]), size)
        self.assertAlmostEqual(float(row["mtime"]), mtime, delta=0.01)
        self.plug_back()
        scan = scan_new_media(self.connection, [self.shoot])
        self.assertEqual((scan["new_files"], scan["tombstoned"]), ([], 1))

    def test_a_photo_removed_after_its_file_was_deleted_leaves_no_tombstone(self) -> None:
        asset_id, original = self.rated_photo_on_the_drive()
        original.unlink()
        delete_image_asset_from_catalog(self.connection, self.catalog.root, asset_id)
        self.assertIsNone(self.connection.execute("SELECT 1 FROM deleted_files WHERE path = ?", (str(original),)).fetchone())

    # ── the Inspector ──
    def test_the_detail_says_not_connected_rather_than_missing(self) -> None:
        asset_id, _ = self.rated_photo_on_the_drive()
        detail = asset_detail(self.connection, self.catalog.root, asset_id=asset_id)
        self.assertEqual((detail["exists_on_disk"], detail["source_offline"]), (True, False))
        self.unplug()
        detail = asset_detail(self.connection, self.catalog.root, asset_id=asset_id)
        self.assertEqual((detail["exists_on_disk"], detail["source_offline"]), (False, True))


if __name__ == "__main__":
    unittest.main()
