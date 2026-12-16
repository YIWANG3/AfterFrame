"""Copy Files To… / Move Files To… on a collection or a gallery selection
(db/transfer.py): the files the photos are, a paired RAW with its photo, and a
move's records following the files."""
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
from media_workspace.db.transfer import asset_files, collection_files, relink_moved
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

    def test_tree_keeps_direct_membership_and_empty_folders_and_resolves_smart_rules(self) -> None:
        shoot = create_collection(self.connection, "shoot")["collection_id"]
        picks = create_collection(self.connection, "picks", parent_id=shoot)["collection_id"]
        create_collection(self.connection, "empty", parent_id=picks)
        photo, raw = self.asset_id("DSC_0001.JPG"), self.asset_id("DSC_0001.dng")
        add_collection_items(self.connection, shoot, [photo, raw])
        add_collection_items(self.connection, picks, [photo])
        root, child, empty = self.run_cli("collection-files", "--tree", "--collection-id", shoot)
        self.assertIsNone(root["parent"])
        self.assertEqual(child["parent"], shoot)
        self.assertEqual(empty["parent"], picks)
        self.assertEqual(empty["photos"], [])
        self.assertEqual(root["photos"], child["photos"])
        [pair] = child["photos"]
        self.assertEqual(Path(pair["raw"]).name, "DSC_0001.dng")
        self.assertEqual(Path(pair["path"]).name, "DSC_0001.JPG")
        smart = create_collection(self.connection, "Smart", "smart", json.dumps({"version": 1, "search": "solo"}))
        [node] = self.run_cli("collection-files", "--tree", "--collection-id", smart["collection_id"])
        self.assertEqual([Path(p["path"]).name for p in node["photos"]], ["solo.jpg"])

    def test_a_missing_original_is_listed_as_missing(self) -> None:
        shoot = create_collection(self.connection, "shoot")
        add_collection_items(self.connection, shoot["collection_id"], [self.asset_id("solo.jpg")])
        (self.shoot / "solo.jpg").unlink()
        [entry] = collection_files(self.connection, shoot["collection_id"])
        self.assertFalse(entry["exists"])

    def test_a_selection_lists_its_photos_with_their_raws(self) -> None:
        photo, raw, solo = self.asset_id("DSC_0001.JPG"), self.asset_id("DSC_0001.dng"), self.asset_id("solo.jpg")
        # Selected out of order, twice over, with the pair's RAW and an id the library doesn't have.
        files = asset_files(self.connection, [solo, raw, photo, solo, "no-such-photo"])
        self.assertEqual([(entry["asset_id"], Path(entry["path"]).name) for entry in files], [(photo, "DSC_0001.JPG"), (solo, "solo.jpg")])
        self.assertEqual(files[0]["raw"], {"asset_id": raw, "path": str(self.shoot / "DSC_0001.dng"), "exists": True})
        self.assertIsNone(files[1]["raw"])

        # The photo alone brings its RAW; the RAW alone goes by itself.
        [pair] = asset_files(self.connection, [photo])
        self.assertEqual(pair["raw"]["asset_id"], raw)
        [alone] = asset_files(self.connection, [raw])
        self.assertEqual((alone["asset_id"], alone["raw"]), (raw, None))
        self.assertEqual(asset_files(self.connection, []), [])

    def test_a_large_selection_is_listed_whole(self) -> None:
        # More ids than one query takes: the photos come back once each, in path order.
        extra = self.root / "Many"
        extra.mkdir()
        for i in range(3):
            shutil.copyfile(JPG, extra / f"m{i}.jpg")
        resolve_image_batch(self.connection, [extra])
        ids = [str(row[0]) for row in self.connection.execute("SELECT asset_id FROM assets ORDER BY asset_id DESC")]
        padded = [f"unknown-{i}" for i in range(1200)] + ids
        names = [Path(entry["path"]).name for entry in asset_files(self.connection, padded)]
        self.assertEqual(names, ["m0.jpg", "m1.jpg", "m2.jpg", "DSC_0001.JPG", "solo.jpg"])

    def test_the_cli_lists_a_selection(self) -> None:
        listed = self.run_cli("asset-files", "--asset-id", self.asset_id("solo.jpg"), "--asset-id", self.asset_id("DSC_0001.JPG"))
        self.assertEqual([Path(entry["path"]).name for entry in listed], ["DSC_0001.JPG", "solo.jpg"])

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
