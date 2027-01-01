"""The way back from Add RAW Sources (#790): the sources listed and removed,
photos unlinked from their RAW (one, several, a collection), an unlink undone,
and photos matched again from scratch."""
from __future__ import annotations

import contextlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    confirm_match,
    connect,
    create_collection,
    create_job,
    get_registry,
    init_db,
    move_collection,
    originals_outside_roots,
    reject_match,
    set_catalog_path,
    upsert_catalog_root,
)
from media_workspace.db.maintenance import relink_asset
from media_workspace.db.raw_links import NOT_SOURCE_OF
from media_workspace.derived import register_image_file
from media_workspace.raw_sources import (
    RawSourcesBusy,
    list_raw_sources,
    rematch_raws,
    remove_raw_source,
    undo_unlink_raws,
    unlink_raws,
)
from media_workspace.reverse_lookup import resolve_image, resolve_image_batch
from media_workspace.scanner import scan_raw_directory

CAMERA = "NIKON Z f"


def _jpeg(name: str) -> bytes:
    """A DSC_ photo names its camera, so its RAW of the same name is certain
    (0.91); any other has only its name to go by (0.88: to confirm)."""
    exif = Image.Exif()
    if name.startswith("DSC_"):
        exif[0x0110] = CAMERA
    out = io.BytesIO()
    Image.new("RGB", (6, 4), (120, 90, sum(name.encode()) % 256)).save(out, "JPEG", exif=exif)
    return out.getvalue()


class Base(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.nas = self.root / "NAS"
        self.exports = self.root / "Exports"
        self.exports.mkdir()
        self.photos: dict[str, str] = {}

    def source(self, folder: Path, *names: str) -> Path:
        folder.mkdir(parents=True, exist_ok=True)
        for name in names:
            (folder / name).write_bytes(f"raw {folder.name} {name}".encode())
        scan_raw_directory(self.connection, folder)
        # What the camera would have written in them.
        self.connection.execute("UPDATE raw_metadata_cache SET camera_model = ? WHERE path LIKE '%DSC@_%' ESCAPE '@'", (CAMERA,))
        self.connection.commit()
        return folder

    def photo(self, name: str) -> str:
        path = self.exports / name
        path.write_bytes(_jpeg(name))
        self.photos[name] = resolve_image(self.connection, path, refresh=True).image_asset_id
        return self.photos[name]

    def import_again(self) -> None:
        resolve_image_batch(self.connection, [self.exports], refresh=True, skip_unchanged=True)

    def link(self, name: str) -> tuple[str, str | None]:
        """(status, the RAW's file) of a photo."""
        row = get_registry(self.connection, self.exports / name)
        raw = self.connection.execute(
            "SELECT canonical_path FROM assets WHERE asset_id = ?", (row["raw_asset_id"],),
        ).fetchone()
        return row["match_status"], str(Path(raw[0]).relative_to(self.root).as_posix()) if raw else None

    def links_of(self, name: str) -> list[str]:
        return sorted(row[0] for row in self.connection.execute(
            "SELECT relation_type FROM asset_links WHERE child_asset_id = ?", (self.photos[name],)
        ))

    def run_cli(self, *argv: str):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
        return json.loads(out.getvalue())


class UnlinkTest(Base):
    def setUp(self) -> None:
        super().setUp()
        self.source(self.nas, "DSC_0001.NEF", "DSC_0002.NEF", "DSC_0003.NEF", "B0023524.CR3", "B0023524.ARW")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg", "DSC_0003.jpg", "B0023524-2.jpg", "alone.jpg"):
            self.photo(name)

    def test_the_photos_start_linked(self):
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "NAS/DSC_0001.NEF"))
        self.assertEqual(self.link("B0023524-2.jpg")[0], "pending_confirmation")
        self.assertEqual(self.link("alone.jpg"), ("unmatched", None))

    def test_one_photo_is_unlinked_and_stays_so(self):
        result = unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])
        self.assertEqual((result["unlinked"], self.link("DSC_0001.jpg")), (1, ("unmatched", None)))
        self.assertEqual(self.links_of("DSC_0001.jpg"), [NOT_SOURCE_OF])
        self.import_again()
        self.assertEqual(self.link("DSC_0001.jpg"), ("unmatched", None))
        # The others are as they were.
        self.assertEqual(self.link("DSC_0002.jpg"), ("auto_bound", "NAS/DSC_0002.NEF"))
        # No file is touched.
        self.assertTrue((self.nas / "DSC_0001.NEF").exists())

    def test_one_left_to_confirm_does_not_move_on_to_its_next_candidate(self):
        unlink_raws(self.connection, asset_ids=[self.photos["B0023524-2.jpg"]])
        self.assertEqual(self.link("B0023524-2.jpg"), ("unmatched", None))

    def test_several_counts_only_those_with_a_raw(self):
        ids = [self.photos[name] for name in ("DSC_0001.jpg", "DSC_0002.jpg", "alone.jpg")]
        count = {"unlinked": 0, "linked": 2, "rematchable": 0, "batch": None}
        self.assertEqual(unlink_raws(self.connection, asset_ids=ids, dry_run=True), count)
        self.assertEqual(self.link("DSC_0001.jpg")[0], "auto_bound")
        self.assertEqual(unlink_raws(self.connection, asset_ids=ids)["unlinked"], 2)
        self.assertEqual(unlink_raws(self.connection, asset_ids=ids, dry_run=True), {**count, "linked": 0, "rematchable": 2})
        self.assertEqual(self.link("DSC_0003.jpg")[0], "auto_bound")

    def test_a_collection_with_the_ones_inside_it(self):
        trip = create_collection(self.connection, "Trip", "manual")["collection_id"]
        day = create_collection(self.connection, "Day 1", "manual")["collection_id"]
        move_collection(self.connection, day, trip)
        add_collection_items(self.connection, trip, [self.photos["DSC_0001.jpg"], self.photos["alone.jpg"]])
        add_collection_items(self.connection, day, [self.photos["DSC_0002.jpg"]])
        self.assertEqual(unlink_raws(self.connection, collection_id=trip, dry_run=True)["linked"], 2)
        self.assertEqual(unlink_raws(self.connection, collection_id=trip)["unlinked"], 2)
        self.assertEqual([self.link(f"DSC_000{n}.jpg")[0] for n in (1, 2, 3)], ["unmatched", "unmatched", "auto_bound"])

    def test_a_smart_collection_holds_no_photos_to_unlink(self):
        smart = create_collection(self.connection, "Rated", "smart", rules_json=json.dumps({"filters": {"rating_min": 5}}))["collection_id"]
        with self.assertRaises(ValueError):
            unlink_raws(self.connection, collection_id=smart)

    def test_undo_puts_each_back_as_it_was(self):
        confirm_match(self.connection, self.exports / "B0023524-2.jpg", self.raw_id("B0023524.ARW"))
        names = ["DSC_0001.jpg", "B0023524-2.jpg"]
        before = [dict(get_registry(self.connection, self.exports / name)) for name in names]
        batch = unlink_raws(self.connection, asset_ids=[self.photos[name] for name in names])["batch"]
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 2})
        after = [dict(get_registry(self.connection, self.exports / name)) for name in names]
        for row in (*before, *after):
            row.pop("updated_at")
        self.assertEqual(after, before)
        self.assertEqual([self.links_of(name) for name in names], [["source_of"], ["source_of"]])
        # Once.
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 0})

    def raw_id(self, name: str) -> str:
        return str(self.connection.execute(
            "SELECT raw_asset_id FROM raw_metadata_cache WHERE path LIKE ?", (f"%{name}",)
        ).fetchone()[0])

    def test_matching_again_finds_the_raw_it_was_unlinked_from(self):
        unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])
        self.assertEqual(
            rematch_raws(self.connection, [self.photos["DSC_0001.jpg"], self.photos["DSC_0002.jpg"]]),
            {"photos": 1, "linked": 1, "pending": 0},
        )
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "NAS/DSC_0001.NEF"))
        self.assertEqual(self.links_of("DSC_0001.jpg"), ["source_of"])

    def test_matching_again_puts_back_what_the_user_had_confirmed(self):
        # Two candidates score alike: matching alone would leave it to confirm.
        confirm_match(self.connection, self.exports / "B0023524-2.jpg", self.raw_id("B0023524.ARW"))
        # And one matching would never find.
        confirm_match(self.connection, self.exports / "alone.jpg", self.raw_id("DSC_0003.NEF"))
        ids = [self.photos["B0023524-2.jpg"], self.photos["alone.jpg"]]
        unlink_raws(self.connection, asset_ids=ids)
        rematch_raws(self.connection, ids)
        self.assertEqual(self.link("alone.jpg"), ("manual_confirmed", "NAS/DSC_0003.NEF"))
        self.assertEqual(self.link("B0023524-2.jpg"), ("manual_confirmed", "NAS/B0023524.ARW"))

    def test_matching_again_offers_what_was_rejected(self):
        photo = self.exports / "B0023524-2.jpg"
        for _ in range(2):
            reject_match(self.connection, photo, get_registry(self.connection, photo)["raw_asset_id"], manual_review=0.7)
        self.assertEqual(self.link(photo.name), ("unmatched", None))
        self.assertEqual(rematch_raws(self.connection, [self.photos[photo.name]]), {"photos": 1, "linked": 1, "pending": 1})

    def test_a_raw_from_another_source_can_still_match(self):
        unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])
        self.source(self.root / "Card", "DSC_0001.NEF")
        self.import_again()
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "Card/DSC_0001.NEF"))

    def test_a_photo_made_from_a_raw_in_the_app_keeps_it(self):
        made = self.exports / "edited.jpg"
        made.write_bytes(_jpeg("edited"))
        register_image_file(self.connection, self.catalog, made, origin_path=self.nas / "DSC_0003.NEF")
        self.photos["edited.jpg"] = str(get_registry(self.connection, made)["image_asset_id"])
        self.assertEqual(self.link("edited.jpg"), ("manual_confirmed", "NAS/DSC_0003.NEF"))
        self.assertEqual(unlink_raws(self.connection, asset_ids=[self.photos["edited.jpg"]])["linked"], 0)
        remove_raw_source(self.connection, self.catalog.root, str(self.nas))
        self.assertEqual(self.link("edited.jpg"), ("manual_confirmed", "NAS/DSC_0003.NEF"))
        self.assertEqual(self.link("DSC_0003.jpg"), ("unmatched", None))

    def test_the_gallery_row_and_the_detail_say_what_can_be_done(self):
        unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])
        rows = {Path(row["image_path"]).name: (row["raw_linked"], row["raw_ruled_out"])
                for row in self.run_cli("browse-images", "--status", "all", "--limit", "50")}
        self.assertEqual(rows["DSC_0001.jpg"], (False, True))
        self.assertEqual(rows["DSC_0002.jpg"], (True, False))
        self.assertEqual(rows["alone.jpg"], (False, False))
        detail = self.run_cli("asset-detail", "--asset-id", self.photos["DSC_0001.jpg"])
        self.assertEqual((detail["raw_linked"], detail["raw_ruled_out"]), (False, True))

    def test_the_commands(self):
        ids = json.dumps({"asset_ids": [self.photos["DSC_0001.jpg"]]})
        batch = self.run_cli("unlink-raws", "--request", ids)["batch"]
        self.assertEqual(self.run_cli("undo-unlink-raws", "--batch", batch), {"restored": 1})
        self.run_cli("unlink-raws", "--request", ids)
        self.assertEqual(self.run_cli("rematch-raws", "--request", ids)["linked"], 1)
        self.assertEqual([source["path"] for source in self.run_cli("raw-sources")], [str(self.nas)])
        self.assertEqual(self.run_cli("remove-raw-source", "--path", str(self.nas))["unlinked"], 4)


class SourcesTest(Base):
    def raw_assets(self) -> list[str]:
        return sorted(str(Path(row[0]).relative_to(self.root).as_posix()) for row in self.connection.execute(
            "SELECT canonical_path FROM assets WHERE asset_type = 'raw'"
        ))

    def roots(self) -> dict[str, str]:
        return {Path(row[0]).name: row[1] for row in self.connection.execute("SELECT path, root_type FROM catalog_roots")}

    def test_each_source_with_its_counts(self):
        self.source(self.nas, "DSC_0001.NEF", "DSC_0002.NEF", "DSC_0009.NEF")
        gone = self.source(self.root / "Card", "IMG_0001.CR3")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        shutil.rmtree(gone)
        self.assertEqual(list_raw_sources(self.connection), [
            {"path": str(gone), "state": "missing", "raws": 1, "photos": 0, "unlinks": 0, "inside": None},
            {"path": str(self.nas), "state": "present", "raws": 3, "photos": 2, "unlinks": 2, "inside": None},
        ])

    def test_removing_the_wrong_folder_and_adding_the_right_one(self):
        wrong = self.source(self.root / "Wrong", "DSC_0001.NEF", "DSC_0002.NEF")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        self.assertEqual(
            remove_raw_source(self.connection, self.catalog.root, str(wrong)),
            {"path": str(wrong), "raws": 2, "unlinked": 2, "relinked": 0},
        )
        self.assertEqual((list_raw_sources(self.connection), self.raw_assets(), self.roots()), ([], [], {"Exports": "image"}))
        self.assertEqual(self.link("DSC_0001.jpg"), ("unmatched", None))
        self.assertTrue((wrong / "DSC_0001.NEF").exists())
        self.assertEqual(self.connection.execute("SELECT count(*) FROM deleted_files").fetchone()[0], 0)
        self.source(self.root / "Right", "DSC_0001.NEF")
        self.import_again()
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "Right/DSC_0001.NEF"))
        # Nothing is held against the folder itself: added again, it matches.
        self.source(wrong)
        self.import_again()
        self.assertEqual(self.link("DSC_0002.jpg"), ("auto_bound", "Wrong/DSC_0002.NEF"))

    def test_the_photos_move_to_a_source_that_is_left(self):
        self.source(self.nas, "DSC_0001.NEF")
        self.photo("DSC_0001.jpg")
        self.source(self.root / "Copy", "DSC_0001.NEF")
        result = remove_raw_source(self.connection, self.catalog.root, str(self.nas))
        self.assertEqual((result["unlinked"], result["relinked"]), (1, 1))
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "Copy/DSC_0001.NEF"))

    def test_a_copy_of_the_same_raw_in_another_source_keeps_the_link(self):
        # The card's backup and the NAS: the same bytes are one RAW, at the
        # path it was read at last.
        self.source(self.nas, "DSC_0001.NEF", "DSC_0002.NEF")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        backup = self.root / "Backup"
        backup.mkdir()
        shutil.copy(self.nas / "DSC_0001.NEF", backup / "DSC_0001.NEF")
        shutil.copy(self.nas / "DSC_0002.NEF", backup / "DSC_0002.NEF")
        self.source(backup)
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "Backup/DSC_0001.NEF"))
        # One of the two is gone from the NAS since.
        (self.nas / "DSC_0002.NEF").unlink()
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(backup))["unlinked"], 1)
        self.assertEqual(self.link("DSC_0001.jpg"), ("auto_bound", "NAS/DSC_0001.NEF"))
        self.assertEqual(self.link("DSC_0002.jpg"), ("unmatched", None))
        self.assertEqual([(s["path"], s["raws"], s["photos"]) for s in list_raw_sources(self.connection)], [(str(self.nas), 1, 1)])

    def test_a_source_inside_another(self):
        self.source(self.nas, "DSC_0001.NEF")
        inner = self.source(self.nas / "2026", "DSC_0002.NEF")
        self.source(self.nas)
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        listed = {source["path"]: (source["photos"], source["unlinks"], source["inside"]) for source in list_raw_sources(self.connection)}
        self.assertEqual(listed, {str(self.nas): (2, 1, None), str(inner): (1, 0, str(self.nas))})
        # Still matched from the one around it.
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(inner))["unlinked"], 0)
        self.assertEqual(self.link("DSC_0002.jpg"), ("auto_bound", "NAS/2026/DSC_0002.NEF"))
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.nas))["unlinked"], 2)

    def test_removing_the_outer_one_keeps_what_the_inner_one_holds(self):
        self.source(self.nas, "DSC_0001.NEF")
        self.source(self.nas / "2026", "DSC_0002.NEF")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.nas))["raws"], 1)
        self.assertEqual(self.link("DSC_0002.jpg"), ("auto_bound", "NAS/2026/DSC_0002.NEF"))
        self.assertEqual(self.raw_assets(), ["NAS/2026/DSC_0002.NEF"])

    def test_a_folder_imported_as_photos_too_stays_in_the_library(self):
        # The folder is on the import's list once: as photos now, its RAWs
        # still matched from.
        self.source(self.exports, "DSC_0001.NEF")
        self.photo("DSC_0001.jpg")
        resolve_image_batch(self.connection, [self.exports], refresh=True)
        self.assertEqual(self.roots(), {"Exports": "image"})
        self.assertEqual([(source["path"], source["raws"]) for source in list_raw_sources(self.connection)], [(str(self.exports), 1)])
        remove_raw_source(self.connection, self.catalog.root, str(self.exports))
        self.assertEqual((list_raw_sources(self.connection), self.roots()), ([], {"Exports": "image"}))
        # The RAW is a photo of the library's own.
        self.assertEqual(self.raw_assets(), ["Exports/DSC_0001.NEF"])
        self.assertEqual(self.link("DSC_0001.jpg"), ("unmatched", None))

    def test_a_source_that_holds_photos_becomes_theirs(self):
        self.photo("DSC_0001.jpg")
        self.source(self.exports, "DSC_0001.NEF")
        self.assertEqual(self.roots(), {"Exports": "raw"})
        remove_raw_source(self.connection, self.catalog.root, str(self.exports))
        self.assertEqual(self.roots(), {"Exports": "image"})

    def test_what_the_user_ruled_out_stands_when_the_folder_comes_back(self):
        self.source(self.nas, "DSC_0001.NEF", "DSC_0002.NEF")
        for name in ("DSC_0001.jpg", "DSC_0002.jpg"):
            self.photo(name)
        batch = unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])["batch"]
        remove_raw_source(self.connection, self.catalog.root, str(self.nas))
        # Its source is gone: that unlink can't be undone.
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 0})
        self.assertEqual(rematch_raws(self.connection, [self.photos["DSC_0002.jpg"]])["linked"], 0)
        self.source(self.nas)
        self.import_again()
        self.assertEqual(self.link("DSC_0001.jpg"), ("unmatched", None))
        self.assertEqual(self.link("DSC_0002.jpg"), ("auto_bound", "NAS/DSC_0002.NEF"))

    def test_a_raw_that_is_kept_only_as_ruled_out_is_not_one_the_app_may_show(self):
        self.source(self.nas, "DSC_0001.NEF")
        self.photo("DSC_0001.jpg")
        unlink_raws(self.connection, asset_ids=[self.photos["DSC_0001.jpg"]])
        remove_raw_source(self.connection, self.catalog.root, str(self.nas))
        self.assertEqual(self.raw_assets(), ["NAS/DSC_0001.NEF"])
        self.assertEqual(originals_outside_roots(self.connection), [])

    def test_a_raw_photo_is_shown_from_where_the_gallery_has_it_when_a_copy_of_it_is_added(self):
        self.source(self.nas, "DSC_0001.NEF")
        resolve_image_batch(self.connection, [self.nas], refresh=True)
        moved = self.root / "Elsewhere" / "DSC_0001.NEF"
        moved.parent.mkdir()
        shutil.move(self.nas / "DSC_0001.NEF", moved)
        raw_id = self.connection.execute("SELECT asset_id FROM assets WHERE asset_type = 'raw'").fetchone()[0]
        self.assertEqual(relink_asset(self.connection, raw_id, moved)["status"], "relinked")
        backup = self.root / "Backup"
        backup.mkdir()
        shutil.copy(moved, backup)
        self.source(backup)
        # The copy is a source of its own; the photo's record stays with its file.
        self.assertEqual(self.raw_assets(), ["Backup/DSC_0001.NEF", "Elsewhere/DSC_0001.NEF"])
        self.assertEqual(get_registry(self.connection, moved)["image_asset_id"], raw_id)
        self.assertEqual(
            self.connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (raw_id,)).fetchone()[0], str(moved),
        )
        self.assertEqual(originals_outside_roots(self.connection), [str(moved)])

    def test_a_candidate_whose_source_is_gone_is_not_the_next_one(self):
        self.source(self.nas, "B0023524.CR3")
        self.photo("B0023524-2.jpg")
        self.source(self.root / "Card", "B0023524.ARW")
        self.import_again()
        photo = self.exports / "B0023524-2.jpg"
        first = get_registry(self.connection, photo)["raw_asset_id"]
        folder = Path(self.connection.execute("SELECT canonical_path FROM assets WHERE asset_id = ?", (first,)).fetchone()[0]).parent
        other = self.nas if folder != self.nas else self.root / "Card"
        remove_raw_source(self.connection, self.catalog.root, str(other))
        self.assertEqual(len(json.loads(get_registry(self.connection, photo)["candidate_json"])), 1)
        self.assertEqual(reject_match(self.connection, photo, first, manual_review=0.7), {"status": "unmatched", "raw_asset_id": None})

    def test_not_while_an_import_runs(self):
        self.source(self.nas, "DSC_0001.NEF")
        self.photo("DSC_0001.jpg")
        # An import, or the reading of RAW metadata after it.
        for job_type in ("import", "enrichment"):
            job_id = create_job(self.connection, job_type, {}, status="running")["job_id"]
            with self.assertRaises(RawSourcesBusy):
                remove_raw_source(self.connection, self.catalog.root, str(self.nas))
            self.assertTrue(self.run_cli("remove-raw-source", "--path", str(self.nas))["busy"])
            self.connection.execute("UPDATE jobs SET status = 'succeeded' WHERE job_id = ?", (job_id,))
            self.connection.commit()
        self.assertEqual(self.link("DSC_0001.jpg")[0], "auto_bound")
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.nas))["unlinked"], 1)

    def test_a_folder_that_is_no_source(self):
        upsert_catalog_root(self.connection, "image", self.exports)
        with self.assertRaises(ValueError):
            remove_raw_source(self.connection, self.catalog.root, str(self.exports))


if __name__ == "__main__":
    unittest.main()
