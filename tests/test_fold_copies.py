"""A record whose file was copied elsewhere and imported first, then deleted
(a move between disks, a slow copy), takes its copy's place instead of being
left missing beside a bare new record (#504, db.maintenance.fold_copies)."""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    connect,
    create_collection,
    init_db,
    list_image_assets,
    set_asset_description,
    set_asset_flag,
    set_catalog_path,
)
from media_workspace.db.browse import count_image_assets
from media_workspace.db.maintenance import verify_assets
from media_workspace.db.tags import add_asset_tag
from media_workspace.reverse_lookup import resolve_image_batch

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures"
DNG = FIXTURES / "raw" / "luna-morning.dng"
JPG = FIXTURES / "raw" / "luna-morning.jpg"


class FoldCopiesTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.base = Path(temp_dir.name)
        self.open_catalog("one")

    def open_catalog(self, name: str) -> None:
        """A catalog of its own under `name`, with a Shoot folder."""
        self.root = self.base / name
        self.shoot = self.root / "Shoot"
        self.shoot.mkdir(parents=True)
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)

    # ── helpers ──
    def place(self, source: Path, name: str, folder: Path | None = None) -> Path:
        folder = folder or self.shoot
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / name
        shutil.copyfile(source, target)
        return target

    def imported(self, *paths: Path) -> dict:
        return resolve_image_batch(self.connection, list(paths))

    def id_at(self, path: Path) -> str:
        row = self.connection.execute(
            "SELECT asset_id FROM asset_files WHERE path = ?", (str(path.resolve()),)
        ).fetchone()
        self.assertIsNotNone(row, f"no record at {path}")
        return str(row[0])

    def asset(self, asset_id: str):
        return self.connection.execute(
            "SELECT canonical_path, exists_on_disk, app_rating FROM assets WHERE asset_id = ?", (asset_id,)
        ).fetchone()

    def asset_count(self) -> int:
        return self.connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0]

    def imported_earlier(self, *asset_ids: str) -> None:
        """Imported a while ago: the records of one test are made within a second."""
        for asset_id in asset_ids:
            self.connection.execute(
                "UPDATE assets SET created_at = '2026-01-01 00:00:00' WHERE asset_id = ?", (asset_id,)
            )
        self.connection.commit()

    def original_and_its_copy(self, name: str = "a.jpg") -> tuple[str, Path, Path]:
        """A photo, rated and in a collection; then a copy of it in Backup,
        imported while the original is still there."""
        original = self.place(JPG, name)
        self.imported(self.shoot)
        asset_id = self.id_at(original)
        self.connection.execute("UPDATE assets SET app_rating = 4 WHERE asset_id = ?", (asset_id,))
        self.collection_id = create_collection(self.connection, "Trip")["collection_id"]
        add_collection_items(self.connection, self.collection_id, [asset_id])
        self.imported_earlier(asset_id)
        copy = self.place(JPG, name, self.root / "Backup")
        self.assertEqual(self.imported(copy.parent)["newly_added"], 1)
        return asset_id, original, copy

    # ── folded ──
    def test_the_original_takes_its_copys_place_when_it_goes(self) -> None:
        asset_id, original, copy = self.original_and_its_copy()
        original.unlink()

        result = verify_assets(self.connection, paths=[str(original.resolve())])

        self.assertEqual((result["folded"], result["missing"], result["newly_missing"]), (1, 0, 0))
        self.assertEqual(self.asset_count(), 1)
        self.assertEqual(self.id_at(copy), asset_id)
        row = self.asset(asset_id)
        self.assertEqual(row["canonical_path"], str(copy.resolve()))
        self.assertEqual(row["exists_on_disk"], 1)
        self.assertEqual(row["app_rating"], 4)
        self.assertEqual(
            self.connection.execute(
                "SELECT COUNT(*) FROM collection_items WHERE collection_id = ? AND asset_id = ?",
                (self.collection_id, asset_id),
            ).fetchone()[0],
            1,
        )
        # The gallery reads the registry's path; the copy's removal left no tombstone
        # that would keep its file from being imported again.
        self.assertEqual([r["image_path"] for r in list_image_assets(self.connection, status="all")], [str(copy.resolve())])
        self.assertIsNone(self.connection.execute("SELECT 1 FROM deleted_files WHERE path = ?", (str(copy.resolve()),)).fetchone())
        self.assertEqual(count_image_assets(self.connection, "missing"), 0)

    def test_a_record_left_missing_before_folds_on_the_next_sync(self) -> None:
        # What a build before this left: the original missing beside its copy.
        asset_id, original, copy = self.original_and_its_copy()
        original.unlink()
        self.connection.execute("UPDATE assets SET exists_on_disk = 0 WHERE asset_id = ?", (asset_id,))
        self.connection.commit()

        result = verify_assets(self.connection, under=str(self.root.resolve()))

        self.assertEqual((result["folded"], result["missing"], result["recovered"]), (1, 0, 1))
        self.assertEqual(self.id_at(copy), asset_id)
        self.assertEqual(self.asset_count(), 1)

    def test_a_moved_pair_folds_with_its_copies_even_when_one_half_goes_first(self) -> None:
        self.place(DNG, "DSC_0001.dng")
        jpg = self.place(JPG, "DSC_0001.JPG")
        self.assertEqual(self.imported(self.shoot)["raw_pairs_made"], 1)
        jpg_id = self.id_at(jpg)
        raw_id = self.id_at(self.shoot / "DSC_0001.dng")
        self.imported_earlier(jpg_id, raw_id)
        backup = self.root / "Backup"
        self.place(DNG, "DSC_0001.dng", backup)
        self.place(JPG, "DSC_0001.JPG", backup)
        self.assertEqual(self.imported(backup)["raw_pairs_made"], 1)
        jpg.unlink()
        (self.shoot / "DSC_0001.dng").unlink()

        # The watcher saw the JPG go; the RAW's delete is in a later batch.
        result = verify_assets(self.connection, paths=[str(jpg.resolve())])

        self.assertEqual(result["folded"], 2)
        self.assertEqual(self.asset_count(), 2)
        self.assertEqual(self.id_at(backup / "DSC_0001.JPG"), jpg_id)
        self.assertEqual(self.id_at(backup / "DSC_0001.dng"), raw_id)
        pair = self.connection.execute(
            "SELECT raw_asset_id, state FROM raw_pairs WHERE image_asset_id = ?", (jpg_id,)
        ).fetchone()
        self.assertEqual((pair["raw_asset_id"], pair["state"]), (raw_id, "paired"))
        rows = list_image_assets(self.connection, status="all")
        self.assertEqual([r["image_path"] for r in rows], [str((backup / "DSC_0001.JPG").resolve())])

    def test_a_photo_takes_over_the_pair_its_copy_had(self) -> None:
        # The original JPG had no RAW beside it; its copy came with one.
        jpg = self.place(JPG, "DSC_0001.JPG")
        self.imported(self.shoot)
        jpg_id = self.id_at(jpg)
        self.imported_earlier(jpg_id)
        backup = self.root / "Backup"
        self.place(DNG, "DSC_0001.dng", backup)
        self.place(JPG, "DSC_0001.JPG", backup)
        self.assertEqual(self.imported(backup)["raw_pairs_made"], 1)
        raw_id = self.id_at(backup / "DSC_0001.dng")
        jpg.unlink()

        self.assertEqual(verify_assets(self.connection, paths=[str(jpg.resolve())])["folded"], 1)

        self.assertEqual(self.id_at(backup / "DSC_0001.JPG"), jpg_id)
        pair = self.connection.execute("SELECT raw_asset_id FROM raw_pairs WHERE image_asset_id = ?", (jpg_id,)).fetchone()
        self.assertEqual(pair["raw_asset_id"], raw_id)
        self.assertEqual(len(list_image_assets(self.connection, status="all")), 1)

    # ── left as two ──
    def test_a_copy_the_user_did_something_with_stays_a_photo_of_its_own(self) -> None:
        touches = {
            "rating": lambda c, a: c.execute("UPDATE assets SET app_rating = 2 WHERE asset_id = ?", (a,)),
            "flag": lambda c, a: set_asset_flag(c, [a], "pick", commit=False),
            "description": lambda c, a: set_asset_description(c, [a], "the good one", commit=False),
            "tag": lambda c, a: add_asset_tag(c, a, "keeper"),
            "collection": lambda c, a: add_collection_items(c, create_collection(c, "Picks")["collection_id"], [a]),
        }
        for name, touch in touches.items():
            with self.subTest(name):
                self.open_catalog(name)
                asset_id, original, copy = self.original_and_its_copy()
                copy_id = self.id_at(copy)
                touch(self.connection, copy_id)
                self.connection.commit()
                original.unlink()

                result = verify_assets(self.connection, paths=[str(original.resolve())])

                self.assertEqual((result["folded"], result["newly_missing"]), (0, 1))
                self.assertEqual(self.asset_count(), 2)
                self.assertEqual(self.id_at(copy), copy_id)
                self.assertEqual(self.asset(asset_id)["exists_on_disk"], 0)

    def test_a_copy_that_was_there_first_is_not_folded(self) -> None:
        # The library held the copy before the original: two photos on purpose.
        copy = self.place(JPG, "a.jpg", self.root / "Backup")
        self.imported(copy.parent)
        self.imported_earlier(self.id_at(copy))
        original = self.place(JPG, "a.jpg")
        self.imported(self.shoot)
        original.unlink()

        self.assertEqual(verify_assets(self.connection)["folded"], 0)
        self.assertEqual(self.asset_count(), 2)

    def test_with_two_copies_present_neither_is_folded(self) -> None:
        asset_id, original, _copy = self.original_and_its_copy()
        second = self.place(JPG, "a.jpg", self.root / "Backup 2")
        self.imported(second.parent)
        original.unlink()

        self.assertEqual(verify_assets(self.connection)["folded"], 0)
        self.assertEqual(self.asset_count(), 3)
        self.assertEqual(self.asset(asset_id)["exists_on_disk"], 0)

    def test_a_copy_another_photo_found_its_raw_in_stays(self) -> None:
        raw = self.place(DNG, "DSC_0001.dng")
        self.imported(self.shoot)
        raw_id = self.id_at(raw)
        self.imported_earlier(raw_id)
        copy = self.place(DNG, "DSC_0001.dng", self.root / "Backup")
        self.imported(copy.parent)
        copy_id = self.id_at(copy)
        # An edit elsewhere was matched to the copy as its RAW.
        export = self.place(JPG, "edit.jpg", self.root / "Exports")
        self.imported(export.parent)
        self.connection.execute(
            "UPDATE image_lookup_registry SET raw_asset_id = ? WHERE image_asset_id = ?", (copy_id, self.id_at(export))
        )
        self.connection.commit()
        raw.unlink()

        self.assertEqual(verify_assets(self.connection)["folded"], 0)
        self.assertEqual(self.id_at(copy), copy_id)


if __name__ == "__main__":
    unittest.main()
