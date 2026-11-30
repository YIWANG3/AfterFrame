"""Copy Files To… / Move Files To… on a collection (db/transfer.py): the files
a collection's photos are, a paired RAW with its photo, and a move's records
following the files."""
from __future__ import annotations

import contextlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import add_collection_items, connect, create_collection, init_db, set_catalog_path
from media_workspace.db.transfer import collection_files, relink_moved
from media_workspace.reverse_lookup import resolve_image_batch

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures"
DNG = FIXTURES / "raw" / "luna-morning.dng"
JPG = FIXTURES / "raw" / "luna-morning.jpg"


class TransferFilesTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name).resolve()
        self.shoot = self.root / "Shoot"
        self.shoot.mkdir()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        # A RAW+JPG pair and a photo of its own.
        shutil.copyfile(DNG, self.shoot / "DSC_0001.dng")
        shutil.copyfile(JPG, self.shoot / "DSC_0001.JPG")
        shutil.copyfile(JPG, self.shoot / "solo.jpg")
        resolve_image_batch(self.connection, [self.shoot])

    def asset_id(self, name: str) -> str:
        rows = self.connection.execute("SELECT asset_id, canonical_path FROM assets").fetchall()
        matches = [str(row[0]) for row in rows if Path(str(row[1])).name == name]
        self.assertEqual(len(matches), 1, f"{name}: {matches}")
        return matches[0]

    def run_cli(self, *argv: str):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
        self.connection.rollback()  # see the CLI's writes
        return json.loads(out.getvalue())

    def test_a_pair_is_one_entry_with_its_raw_and_the_raw_is_not_listed_twice(self) -> None:
        shoot = create_collection(self.connection, "shoot")
        picks = create_collection(self.connection, "picks", parent_id=shoot["collection_id"])
        add_collection_items(self.connection, shoot["collection_id"], [self.asset_id("DSC_0001.JPG"), self.asset_id("DSC_0001.dng")])
        # In the collection under it: counted as the collection's too.
        add_collection_items(self.connection, picks["collection_id"], [self.asset_id("solo.jpg")])

        files = collection_files(self.connection, shoot["collection_id"])
        self.assertEqual([Path(entry["path"]).name for entry in files], ["DSC_0001.JPG", "solo.jpg"])
        pair, solo = files
        self.assertEqual(pair["asset_id"], self.asset_id("DSC_0001.JPG"))
        self.assertEqual(Path(pair["raw"]["path"]).name, "DSC_0001.dng")
        self.assertEqual(pair["raw"]["asset_id"], self.asset_id("DSC_0001.dng"))
        self.assertTrue(pair["exists"] and pair["raw"]["exists"])
        self.assertIsNone(solo["raw"])

        # The collection under it alone has only its own photo.
        self.assertEqual([Path(entry["path"]).name for entry in collection_files(self.connection, picks["collection_id"])], ["solo.jpg"])

    def test_a_missing_original_is_listed_as_missing(self) -> None:
        shoot = create_collection(self.connection, "shoot")
        add_collection_items(self.connection, shoot["collection_id"], [self.asset_id("solo.jpg")])
        (self.shoot / "solo.jpg").unlink()
        [entry] = collection_files(self.connection, shoot["collection_id"])
        self.assertFalse(entry["exists"])

    def test_moved_files_keep_their_records(self) -> None:
        photo, raw, solo = self.asset_id("DSC_0001.JPG"), self.asset_id("DSC_0001.dng"), self.asset_id("solo.jpg")
        shoot = create_collection(self.connection, "shoot")
        add_collection_items(self.connection, shoot["collection_id"], [photo, solo])
        target = self.root / "Delivered"
        target.mkdir()
        for name in ("DSC_0001.JPG", "DSC_0001.dng"):
            (self.shoot / name).rename(target / name)

        result = self.run_cli("relink-moved", "--moves-json", json.dumps([
            {"asset_id": photo, "new_path": str(target / "DSC_0001.JPG")},
            {"asset_id": raw, "new_path": str(target / "DSC_0001.dng")},
            # Not moved: its file is not there.
            {"asset_id": solo, "new_path": str(target / "solo.jpg")},
        ]))
        self.assertEqual(result["relinked"], 2)
        self.assertEqual([(entry["asset_id"], "error" in entry) for entry in result["failed"]], [(solo, True)])

        # Same records, new paths; still in the collection, still a pair.
        listed = self.run_cli("collection-files", "--collection-id", shoot["collection_id"])
        pair = next(entry for entry in listed if entry["asset_id"] == photo)
        self.assertEqual(pair["path"], str(target / "DSC_0001.JPG"))
        self.assertEqual(pair["raw"], {"asset_id": raw, "path": str(target / "DSC_0001.dng"), "exists": True})
        registry = self.connection.execute(
            "SELECT image_path FROM image_lookup_registry WHERE image_asset_id = ?", (photo,)
        ).fetchone()[0]
        self.assertEqual(registry, str(target / "DSC_0001.JPG"))

    def test_moves_must_be_a_list(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            cli.main(["--catalog", str(self.catalog.root), "relink-moved", "--moves-json", "{}"])

    def test_an_empty_move_list_relinks_nothing(self) -> None:
        self.assertEqual(relink_moved(self.connection, []), {"relinked": 0, "failed": []})


if __name__ == "__main__":
    unittest.main()
