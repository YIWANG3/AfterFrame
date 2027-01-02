"""One folder used both ways: imported as photos and added as a RAW source.

Its RAWs never showed, its JPGs were kept as RAWs or recorded a second time,
and the ratings, tags and collections given to them stayed on a record nothing
shows (docs/raw-source-management.md)."""
from __future__ import annotations

import itertools
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Callable
from contextlib import closing, nullcontext, redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from media_workspace import cli, raw_decode, raw_sources, reverse_lookup, scanner
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    assets,
    connect,
    core,
    create_collection,
    create_job,
    get_job,
    get_registry,
    init_db,
    list_image_assets,
    maintenance,
    people,
    set_asset_flag,
    set_asset_rating,
    set_catalog_path,
    source_twins,
)
from media_workspace.db import raw_sources as db_raw_sources
from media_workspace.db.assets import confirm_match, set_asset_description
from media_workspace.db.browse import count_summary_views
from media_workspace.db.core import _preview_cache_key
from media_workspace.db.detail import asset_detail
from media_workspace.db.locations import set_asset_locations, set_manual_asset_location
from media_workspace.db.maintenance import delete_image_asset_from_catalog, relink_asset, remove_photos
from media_workspace.db.people import replace_asset_faces, upsert_face_model
from media_workspace.db.raw_pairs import files_of, get_mode, set_mode
from media_workspace.db.resource_sets import attach_asset_to_resource_set, get_resource_set_for_asset, link_assets, link_id
from media_workspace.db.tags import add_asset_tags, get_asset_tags
from media_workspace.jobs.import_job import run_import_job
from media_workspace.metadata import extract_image_candidate, iso_mtime, quick_fingerprint, stable_asset_id
from media_workspace.preview_service import PreviewService
from media_workspace.raw_sources import list_raw_sources, rematch_raws, remove_raw_source, undo_unlink_raws, unlink_raws
from media_workspace.reverse_lookup import resolve_image_batch
from media_workspace.scanner import enrich_raw_assets
from media_workspace.watched import changed_media, scan_new_media

KYOTO = "wd:Q34600"


def jpeg(path: Path, shade: int = 90) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (60, 40), (shade % 256, 90, 160)).save(path, "JPEG")
    return path


def raw(path: Path, text: str | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"raw {text or path.name}".encode())
    return path


class Base(unittest.TestCase):
    def setUp(self) -> None:
        # These RAWs have no picture in them: no LibRaw process for each.
        decode = patch.object(raw_decode, "decode_in_child", side_effect=RuntimeError("not a RAW"))
        decode.start()
        self.addCleanup(decode.stop)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.trip = self.root / "Trip"
        self.pair_jpg = jpeg(self.trip / "IMG_0001.JPG", 10)
        self.pair_raw = raw(self.trip / "IMG_0001.CR3")
        self.lone_jpg = jpeg(self.trip / "IMG_0002.JPG", 70)
        self.lone_raw = raw(self.trip / "IMG_0003.CR3")
        self.files = [self.pair_jpg, self.pair_raw, self.lone_jpg, self.lone_raw]

    def run_import(self, raw_dirs: list[Path], image_dirs: list[Path], mode: str, **kwargs) -> dict:
        job = create_job(self.connection, "import", payload={})
        run_import_job(self.connection, self.catalog.root, job["job_id"], raw_dirs, image_dirs, mode=mode, generate_hd=False, **kwargs)
        done = get_job(self.connection, job["job_id"])
        self.assertEqual(done["status"], "succeeded")
        return {phase["key"]: phase["result"] for phase in done["result"]["phase_results"]}

    def import_folder(self, *folders: Path) -> dict:
        """The App's import of folders just picked."""
        phases = self.run_import([], list(folders or (self.trip,)), "processed_only")
        return next(result for result in phases.values() if "newly_added" in result)

    def add_source(self, folder: Path | None = None, library: tuple[Path, ...] | None = None) -> None:
        """The App's Add RAW Sources: the source read, then the folders of the
        library gone over again."""
        folders = [self.trip] if library is None else list(library)
        mode = "source_with_media" if folders else "source_only"
        self.run_import([folder or self.trip], folders, mode, rescan="images")

    def record(self, path: Path):
        """The record the library shows a file as."""
        return self.connection.execute(
            """
            SELECT assets.* FROM image_lookup_registry AS registry JOIN assets ON assets.asset_id = registry.image_asset_id
            WHERE registry.image_path = ?
            """,
            (str(path),),
        ).fetchone()

    def id_of(self, path: Path) -> str:
        return str(self.record(path)["asset_id"])

    def holder(self, path: Path) -> str | None:
        row = self.connection.execute("SELECT asset_id FROM asset_files WHERE path = ?", (str(path),)).fetchone()
        return str(row[0]) if row else None

    def shown(self) -> list[str]:
        """The gallery's cards, by file."""
        return sorted(Path(row["image_path"]).name for row in list_image_assets(self.connection, status="all"))

    def sources(self) -> dict[str, str]:
        """What RAWs are matched from: by name, or by folder and name where
        several have one."""
        rows = {Path(row[0]): str(row[1]) for row in self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache")}
        names = [path.name for path in rows]
        return {path.name if names.count(path.name) == 1 else path.relative_to(self.root).as_posix(): raw_id for path, raw_id in rows.items()}

    def count(self, table: str) -> int:
        return int(self.connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])

    def collections_of(self, asset_id: str) -> list[str]:
        return sorted(
            str(row[0]) for row in self.connection.execute("SELECT collection_id FROM collection_items WHERE asset_id = ?", (asset_id,))
        )

    def match_of(self, path: Path) -> tuple[str | None, str]:
        row = get_registry(self.connection, path)
        return row["raw_asset_id"], row["match_status"]

    def assert_one_record_a_file(self, files: list[Path]) -> None:
        for path in files:
            row = self.record(path)
            self.assertIsNotNone(row, f"{path.name} is not in the library")
            self.assertEqual(row["canonical_path"], str(path))
            self.assertEqual(row["asset_type"], "raw" if path.suffix in (".CR3", ".DNG", ".NEF") else "image", path.name)
            self.assertEqual(self.holder(path), row["asset_id"], path.name)
        self.assertEqual(self.count("assets"), len(files))
        self.assertEqual(self.connection.execute(
            "SELECT COUNT(*) FROM image_lookup_registry WHERE raw_asset_id = image_asset_id"
        ).fetchone()[0], 0, "a photo is linked to itself")
        self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])


class ImportAfterSourceTest(Base):
    def test_every_file_of_the_folder_comes_in(self) -> None:
        self.add_source(library=())
        self.assertEqual(self.shown(), [])
        result = self.import_folder()
        self.assertEqual((result["newly_added"], result["already_in_catalog"]), (4, 0))
        self.assert_one_record_a_file(self.files)
        # The RAW+JPG pair is one photo, as on any import.
        self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])
        self.assertEqual(result["raw_pairs_made"], 1)
        self.assertEqual(self.sources(), {path.name: self.id_of(path) for path in self.files})

    def test_importing_it_once_more_reads_nothing_again(self) -> None:
        self.add_source(library=())
        self.import_folder()
        ids = {path: self.id_of(path) for path in self.files}
        with patch("media_workspace.reverse_lookup._index_file", side_effect=AssertionError("read again")):
            result = self.import_folder()
        self.assertEqual((result["newly_added"], result["already_in_catalog"]), (0, 4))
        self.assertEqual({path: self.id_of(path) for path in self.files}, ids)

    def test_a_file_rewritten_since_the_source_was_read_is_drawn_again(self) -> None:
        self.add_source(library=())
        raw(self.lone_raw, "developed again")
        jpeg(self.lone_jpg, 200)
        os.utime(self.lone_jpg, (1_700_000_000, 1_700_000_000))
        # And where the scan has taken that in, and left the old picture's thumbnail.
        raw(self.pair_raw, "developed again")
        record = self.holder(self.lone_jpg)
        drawn = jpeg(PreviewService(self.catalog).output_path(record, "preview"), 70)
        self.connection.execute(
            "INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', ?, 60, 40, 'ready')",
            (_preview_cache_key(record, "preview"), record, str(drawn.relative_to(self.catalog.root))),
        )
        self.add_source(library=())
        result = self.import_folder()
        self.assertEqual(result["newly_added"], 4)
        shown, = self.connection.execute("SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = 'preview' AND status = 'ready'", (self.id_of(self.lone_jpg),)).fetchone()
        with Image.open(self.catalog.root / shown) as picture:
            self.assertAlmostEqual(picture.convert("RGB").getpixel((5, 5))[0], 200, delta=12)
        self.assertLessEqual({str(path) for path in (self.lone_jpg, self.lone_raw, self.pair_raw)}, set(result["changed_paths"]))

    def test_the_bytes_of_a_photo_that_moved_back_at_its_old_path_are_a_photo_of_their_own(self) -> None:
        self.import_folder()
        moved = {path: self.root / "Moved" / path.name for path in (self.lone_jpg, self.lone_raw)}
        ids = {path: self.id_of(path) for path in moved}
        for path, target in moved.items():
            target.parent.mkdir(exist_ok=True)
            path.rename(target)
            self.assertEqual(relink_asset(self.connection, ids[path], target)["status"], "relinked")
            path.write_bytes(target.read_bytes())
        for add in (self.import_folder, self.add_source, self.import_folder):
            add()
            self.assertEqual({path: self.id_of(target) for path, target in moved.items()}, ids)
            self.assert_one_record_a_file([*self.files, *moved.values()])

    def test_a_photo_renamed_keeps_what_it_was_given_though_the_source_is_read_first(self) -> None:
        self.assert_kept_when_renamed(self.import_folder)

    def test_a_photo_a_source_had_first_keeps_what_it_was_given_when_renamed(self) -> None:
        self.assert_kept_when_renamed(self.add_source)

    def assert_kept_when_renamed(self, first: Callable[[], object]) -> None:
        first()
        self.import_folder()
        album = str(create_collection(self.connection, "Best")["collection_id"])
        renamed = {path: path.with_name(f"New {path.name}") for path in (self.lone_jpg, self.lone_raw)}
        ids = {path: self.id_of(path) for path in renamed}
        set_asset_rating(self.connection, list(ids.values()), 4)
        add_asset_tags(self.connection, list(ids.values()), ["harbour"])
        add_collection_items(self.connection, album, list(ids.values()))
        for path, target in renamed.items():
            path.rename(target)
        self.add_source(library=())
        self.import_folder()
        for path, target in renamed.items():
            self.assertEqual((self.id_of(target), self.record(target)["app_rating"]), (ids[path], 4))
            self.assertEqual(get_asset_tags(self.connection, ids[path]), ["harbour"])
            self.assertIn(album, self.collections_of(ids[path]))
            self.assertIsNone(self.record(path))
            self.assertEqual(self.sources()[target.name], ids[path])
        self.assert_one_record_a_file([self.pair_jpg, self.pair_raw, *renamed.values()])

    def test_a_photo_confirmed_by_hand_as_made_from_its_copy_stays_so_when_renamed(self) -> None:
        # The copy is only a source's, or a photo too. A source can read the
        # photo at its new place first, and have the two matched from there.
        for shade, (also_imported, read) in enumerate(itertools.product((False, True), ("", "read", "matched"))):
            with self.subTest(also_imported=also_imported, read=read):
                photo, copy = (self.root / f"{also_imported} {read}" / folder / name for folder, name in (("A", "Holiday.JPG"), ("B", "IMG_1234.JPG")))
                jpeg(photo, 21 + 35 * shade)
                copy.parent.mkdir()
                shutil.copy2(photo, copy)
                self.import_folder(photo.parent)
                self.add_source(copy.parent, library=())
                if also_imported:
                    self.import_folder(copy.parent)
                ids = self.id_of(photo), self.holder(copy)
                self.connection.execute(
                    "UPDATE image_lookup_registry SET candidate_json = json_array(json_object('raw_asset_id', ?, 'path', ?, 'score', 0.9)) WHERE image_path = ?",
                    (ids[1], str(copy), str(photo)),
                )
                confirm_match(self.connection, photo, ids[1])
                renamed = photo.rename(photo.with_name("Vacation.JPG"))
                if read:
                    self.add_source(photo.parent, library=())
                if read == "matched" and not also_imported:
                    self.assertEqual(self.holder(renamed), ids[1])
                    self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(renamed), ids[1]))
                self.import_folder(photo.parent)
                self.assertEqual((self.id_of(renamed), self.holder(copy)), ids)
                self.assertEqual(self.match_of(renamed), (ids[1], "manual_confirmed"))
                link = self.connection.execute("SELECT confirmed_by FROM asset_links WHERE relation_type = 'source_of' AND parent_asset_id = ? AND child_asset_id = ?", (ids[1], ids[0]))
                self.assertEqual([row[0] for row in link], ["user"])
                self.assertTrue(db_raw_sources.is_matched_at(self.connection, ids[1], str(copy)))

    def test_a_file_of_a_source_renamed_before_it_is_imported_is_still_a_candidate(self) -> None:
        self.add_source(library=())
        renamed = self.trip / "DSC_4600.JPG"
        self.lone_jpg.rename(renamed)
        self.add_source(library=())
        self.import_folder()
        self.assertEqual(self.sources()["DSC_4600.JPG"], self.id_of(renamed))
        export = jpeg(self.root / "Exports" / "DSC_4600-2.jpg", 75)
        self.import_folder(export.parent)
        self.assertEqual(get_registry(self.connection, export)["raw_asset_id"], self.id_of(renamed))

    def test_copies_of_a_photo_that_only_sources_have_are_one_record(self) -> None:
        self.add_source(library=())
        self.import_folder()
        copies = [self.root / name / self.lone_raw.name for name in ("B", "C")]
        for copy in copies:
            copy.parent.mkdir()
            copy.write_bytes(self.lone_raw.read_bytes())
            self.add_source(copy.parent, library=())
        photo = self.id_of(self.lone_raw)
        self.assertEqual({self.holder(copy) for copy in copies}, {photo})
        self.assertEqual(self.record(self.lone_raw)["canonical_path"], str(self.lone_raw))
        export = jpeg(self.root / "Exports" / "x.jpg", 75)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, photo)
        # The other sources have it still.
        for folder in (copies[1].parent, copies[0].parent):
            remove_raw_source(self.connection, self.catalog.root, str(folder))
            match = get_registry(self.connection, export)
            self.assertEqual((match["raw_asset_id"], match["match_status"]), (photo, "manual_confirmed"))
            self.assertEqual(self.record(self.lone_raw)["canonical_path"], str(self.lone_raw))
        self.assertEqual(self.sources()["IMG_0003.CR3"], photo)

    def test_importing_one_of_the_copies_sources_have_keeps_what_is_matched_to_it(self) -> None:
        copies = [self.root / name / "A.CR3" for name in ("B", "C")]
        for copy in copies:
            raw(copy, "the same")
            self.add_source(copy.parent, library=())
        held, = {self.holder(copy) for copy in copies}
        export = jpeg(self.root / "Exports" / "x.jpg", 75)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, held)
        self.import_folder(copies[0].parent)
        self.assertEqual(self.id_of(copies[0]), held)
        remove_raw_source(self.connection, self.catalog.root, str(copies[1].parent))
        match = get_registry(self.connection, export)
        self.assertEqual((match["raw_asset_id"], match["match_status"]), (held, "manual_confirmed"))

    def test_a_photo_moved_to_where_a_source_had_a_copy_of_another_leaves_that_one_alone(self) -> None:
        for name, make in (("A.CR3", raw), ("A.JPG", lambda path: jpeg(path, 120))):
            with self.subTest(name):
                photo, copy = make(self.root / "One" / name), self.root / "NAS" / name
                copy.parent.mkdir(exist_ok=True)
                copy.write_bytes(photo.read_bytes())
                self.add_source(photo.parent, library=())
                moved = self.lone_raw if make is raw else self.lone_jpg
                self.import_folder(photo.parent, self.trip)
                self.add_source(copy.parent, library=())
                ids = self.id_of(photo), self.id_of(moved)
                self.assertEqual(self.holder(copy), ids[0])
                for asset_id, stars in zip(ids, (5, 2), strict=True):
                    set_asset_rating(self.connection, [asset_id], stars)
                remove_raw_source(self.connection, self.catalog.root, str(photo.parent))
                self.assertEqual(self.sources()[name], ids[0])
                copy.unlink()
                moved.rename(copy)
                self.import_folder(copy.parent, photo.parent)
                self.assertEqual((self.id_of(photo), self.id_of(copy)), ids)
                self.assertEqual([self.record(path)["app_rating"] for path in (photo, copy)], [5, 2])
                rows = self.connection.execute("SELECT COUNT(*) FROM raw_metadata_cache WHERE raw_asset_id = ?", (ids[1],))
                self.assertEqual(rows.fetchone()[0], 0, "matched from as the picture that was there")

    def test_another_picture_where_a_source_had_a_copy_is_a_photo_of_its_own(self) -> None:
        # Also where the photo it was a copy of is gone.
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.add_source(library=())
        self.add_source(copy.parent, library=())
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        self.assertEqual(self.holder(copy), photo)
        set_asset_rating(self.connection, [photo], 5)
        size = copy.stat().st_size
        jpeg(copy, 180)
        self.assertEqual(copy.stat().st_size, size)
        self.lone_jpg.unlink()
        self.import_folder(copy.parent)
        self.assertNotEqual(self.id_of(copy), photo)
        self.assertEqual((self.record(copy)["app_rating"], self.record(self.lone_jpg)["app_rating"]), (None, 5))
        # What the source read was the picture before: the next scan reads this one.
        self.assertNotIn(self.id_of(copy), [row[0] for row in self.connection.execute("SELECT raw_asset_id FROM raw_metadata_cache")])

    def test_the_bytes_of_a_copy_that_was_renamed_back_at_its_old_path_are_read(self) -> None:
        # The file's row goes by the record it has now, not by its first.
        copy = self.root / "Trip" / "Backup" / self.lone_jpg.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.add_source(library=())
        self.import_folder(self.trip)
        moved = self.root / "Moved.JPG"
        photo = self.id_of(self.lone_jpg)
        self.lone_jpg.rename(moved)
        relink_asset(self.connection, photo, moved)
        self.lone_jpg.write_bytes(moved.read_bytes())
        self.add_source(library=())
        self.import_folder()
        self.assert_one_record_a_file([*self.files, copy, moved])

    def test_a_file_back_at_the_place_its_record_had_first_is_read(self) -> None:
        # The record's row for the other file still has the id made of this one.
        self.add_source(library=())
        moved = {path: self.root / "Moved" / path.name for path in (self.lone_raw, self.lone_jpg)}
        records = {path: self.holder(path) for path in moved}
        for path, target in moved.items():
            target.parent.mkdir(exist_ok=True)
            path.rename(target)
            self.assertEqual(relink_asset(self.connection, records[path], target, force=True)["status"], "relinked")
            path.write_bytes(target.read_bytes())
        self.add_source(library=())
        self.assertEqual({path: (self.holder(path), self.holder(target)) for path, target in moved.items()}, {path: (i, i) for path, i in records.items()})
        self.import_folder()
        self.import_folder(self.root / "Moved")
        self.assertEqual({path: self.id_of(path) for path in moved}, records)
        self.assert_one_record_a_file([*self.files, *moved.values()])

    def test_places_given_up_and_taken_again_do_not_get_in_each_others_way(self) -> None:
        here, there, elsewhere = (self.root / "Moves" / name for name in ("here.CR3", "there.CR3", "elsewhere.CR3"))
        other = raw(self.root / "Other" / "other.CR3")
        raw(here, "one")
        for folder in (here.parent, other.parent):
            self.add_source(folder, library=())
            self.import_folder(folder)

        def move(source: Path, target: Path, *, back: bool) -> str:
            photo = self.id_of(source)
            source.rename(target)
            self.assertEqual(relink_asset(self.connection, photo, target)["status"], "relinked")
            if back:
                source.write_bytes(target.read_bytes())
                self.add_source(source.parent, library=())
            return photo

        first = move(here, there, back=True)
        move(there, elsewhere, back=False)
        second = move(other, there, back=True)
        self.assertEqual((self.id_of(elsewhere), self.id_of(there)), (first, second))
        self.import_folder(here.parent, other.parent)
        self.assertEqual((self.id_of(elsewhere), self.id_of(there)), (first, second))

    def copies_matched(self, name: str) -> tuple[Path, Path, Path]:
        """A file of the folder, a copy of it elsewhere, and an export made of it."""
        original = self.trip / name
        copy = self.root / "NAS" / name
        copy.parent.mkdir(exist_ok=True)
        copy.write_bytes(original.read_bytes())
        raw(copy.parent / "IMG_0009.CR3")
        return original, copy, jpeg(self.root / "Exports" / f"{original.stem}-2.jpg", 150)

    def test_copies_imported_one_after_the_other_are_both_matched_from(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.add_source(copy.parent, library=())
        self.import_folder()
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.import_folder(copy.parent)
        ids = [self.id_of(path) for path in (original, copy)]
        self.assertEqual(len(set(ids)), 2)
        rows = self.connection.execute("SELECT raw_asset_id, path FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*' ORDER BY path DESC")
        self.assertEqual([tuple(row) for row in rows], [(ids[0], str(original)), (ids[1], str(copy))])
        self.assertEqual(self.match_of(export), (ids[0], "manual_confirmed"))
        # The one in Trip is the pair's JPG, which is matched to its RAW.
        self.assertEqual([source["unlinks"] for source in list_raw_sources(self.connection)], [0, 1])
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.trip))["unlinked"], 1)
        self.assertEqual(self.match_of(export), (ids[1], "manual_confirmed"))
        self.assertEqual([source["unlinks"] for source in list_raw_sources(self.connection)], [1])
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(copy.parent))["unlinked"], 1)
        self.assertEqual(self.match_of(export), (None, "unmatched"))
        links = self.connection.execute("SELECT COUNT(*) FROM asset_links WHERE relation_type = 'source_of'").fetchone()[0]
        self.assertEqual((links, self.sources()), (0, {}))

    def test_what_waits_to_be_confirmed_goes_to_the_photo_it_is_read_from(self) -> None:
        # The record is the copy's in the library, and read from the other one.
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(copy.parent, library=())
        self.import_folder(copy.parent, export.parent)
        self.add_source(library=())
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        held = self.id_of(copy)
        self.assertEqual(self.sources()["IMG_0003.CR3"], held)
        self.connection.execute(
            "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'pending_confirmation', candidate_json = ? WHERE image_path = ?",
            (held, json.dumps([{"raw_asset_id": held, "path": str(original), "score": 0.8}]), str(export)),
        )
        self.import_folder()
        entry, = json.loads(get_registry(self.connection, export)["candidate_json"])
        self.assertEqual((entry["raw_asset_id"], entry["path"]), (self.id_of(original), str(original)))
        self.assertEqual(self.match_of(export), (self.id_of(original), "pending_confirmation"))
        self.assertNotEqual(self.id_of(original), held)

    def test_a_source_of_copies_added_later_takes_nothing_with_it_when_it_goes(self) -> None:
        for name in ("IMG_0003.CR3", "IMG_0002.JPG"):
            with self.subTest(name):
                original, copy, export = self.copies_matched(name)
                self.add_source(library=())
                self.import_folder(self.trip, export.parent)
                photo = self.id_of(original)
                confirm_match(self.connection, export, photo)
                self.add_source(copy.parent)
                self.assertEqual((self.holder(copy), self.sources()[name]), (photo, photo))
                self.import_folder(copy.parent)
                unlinks = {Path(source["path"]).name: source["unlinks"] for source in list_raw_sources(self.connection)}
                self.assertEqual(unlinks["NAS"], 0)
                self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(copy.parent))["unlinked"], 0)
                self.assertEqual(self.match_of(export), (photo, "manual_confirmed"))
                shutil.rmtree(copy.parent)
                shutil.rmtree(export.parent)
                remove_photos(self.connection, self.catalog.root, [self.id_of(copy), self.id_of(export)])

    def test_a_copy_is_matched_from_where_the_photo_itself_is_gone(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder(self.trip, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        original.unlink()
        self.add_source(copy.parent, library=())
        self.assertEqual([row[0] for row in self.connection.execute("SELECT path FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'")], [str(copy)])

    def test_a_photo_found_under_a_new_name_is_matched_at_the_copies_other_sources_have(self) -> None:
        for name in ("IMG_0003.CR3", "IMG_0002.JPG"):
            with self.subTest(name):
                original, copy, export = self.copies_matched(name)
                self.import_folder()
                photo = self.id_of(original)
                self.add_source(copy.parent, library=())
                moved = self.root / f"Moved {name[:-4]}" / name
                raw(moved.parent / "IMG_0009.CR3", "another")
                original.rename(moved)
                self.add_source(moved.parent, library=())
                read = self.holder(moved)
                self.assertEqual(self.holder(copy), read)
                self.import_folder(export.parent)
                confirm_match(self.connection, export, read)
                self.import_folder(moved.parent)
                self.assertEqual((self.id_of(moved), self.holder(copy)), (photo, photo))
                remove_raw_source(self.connection, self.catalog.root, str(moved.parent))
                self.assertEqual(self.match_of(export), (photo, "manual_confirmed"))
                self.assertEqual(self.sources()[name], photo)
                self.assertEqual(self.record(moved)["canonical_path"], str(moved))
                shutil.rmtree(copy.parent)
                shutil.rmtree(export.parent)

    def alike(self, *shades: str) -> list[Path]:
        """Uncompressed RAWs: one size, and one head of 64 KB, whatever is in them."""
        files = []
        for folder, shade in zip("AB", shades, strict=False):
            path = raw(self.root / folder / "IMG_0007.DNG")
            path.write_bytes(b"a header" + bytes(66_000) + shade.encode() * 70_000)
            raw(path.parent / f"{folder}.CR3")
            files.append(path)
        return files

    def test_two_pictures_with_one_head_and_one_size_are_two(self) -> None:
        for shades, read_whole, same in (("xy", True, False), ("xy", False, False), ("xx", True, True), ("xx", False, True)):
            with self.subTest(shades, read_whole=read_whole):
                one, other = self.alike(*shades)
                export = jpeg(self.root / "Exports" / "IMG_0007-2.jpg", 150)
                # Each a photo before either folder is a source; or one that only a source has.
                self.import_folder(*([one.parent, other.parent] if read_whole else [one.parent]))
                for path in (one, other):
                    self.add_source(path.parent, library=())
                ids = [self.holder(path) for path in (one, other)]
                self.assertEqual(len(set(ids)), 2)
                self.import_folder(export.parent)
                candidates = {entry["raw_asset_id"] for entry in json.loads(get_registry(self.connection, export)["candidate_json"])}
                self.assertEqual(len(candidates), 2 if read_whole and not same else 1)
                confirm_match(self.connection, export, ids[0])
                unlinks = next(source["unlinks"] for source in list_raw_sources(self.connection) if Path(source["path"]) == one.parent)
                self.assertEqual(unlinks, 0 if read_whole and same else 1)  # not sure of until both files are read
                remove_raw_source(self.connection, self.catalog.root, str(one.parent))
                self.assertEqual(self.match_of(export) == (ids[1], "manual_confirmed"), same)
                remove_raw_source(self.connection, self.catalog.root, str(other.parent))
                photos = [self.id_of(path) for path in (one, other, export) if self.record(path) is not None]
                remove_photos(self.connection, self.catalog.root, photos)
                for folder in (one.parent, other.parent, export.parent):
                    shutil.rmtree(folder)

    def test_a_copy_that_can_not_be_read_is_not_taken_for_one(self) -> None:
        one, other = self.alike("x", "x")
        export = jpeg(self.root / "Exports" / "IMG_0007-2.jpg", 150)
        self.import_folder(one.parent)
        for path in (one, other):
            self.add_source(path.parent, library=())
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(one))
        one.unlink()
        remove_raw_source(self.connection, self.catalog.root, str(one.parent))
        self.assertNotEqual(self.match_of(export)[1], "manual_confirmed")

    def test_a_new_photo_at_the_old_name_of_one_that_moved_is_not_taken_out_with_it(self) -> None:
        self.add_source(library=())
        self.import_folder()
        renamed = self.lone_jpg.with_name("New.JPG")
        self.lone_jpg.rename(renamed)
        self.add_source(library=())
        self.import_folder()
        jpeg(self.lone_jpg, 200)
        remove_photos(self.connection, self.catalog.root, [self.id_of(renamed)])
        self.assertEqual([Path(path) for path in scan_new_media(self.connection, [self.trip])["new_files"]], [self.lone_jpg])

    def test_one_of_the_copies_imported_by_itself_is_matched_from_where_it_is(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.add_source(copy.parent, library=())
        self.import_folder(original, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.import_folder(copy.parent)
        rows = self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'")
        self.assertEqual(dict(rows.fetchall()), {str(path): self.id_of(path) for path in (original, copy)})
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(copy.parent))["unlinked"], 0)
        self.assertEqual(self.match_of(export), (self.id_of(original), "manual_confirmed"))

    def test_a_photo_gone_and_found_again_at_a_copy_is_matched_from_there(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder(self.trip, export.parent)
        photo = self.id_of(original)
        confirm_match(self.connection, export, photo)
        (copy.parent / "IMG_0009.CR3").unlink()
        self.add_source(copy.parent, library=())
        original.unlink()
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(copy), self.sources()["IMG_0003.CR3"]), (photo, photo))
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.match_of(export), (photo, "manual_confirmed"))

    def test_a_photo_moved_over_a_copy_of_a_raw_is_not_that_raw(self) -> None:
        other, copy = (raw(self.root / folder / "IMG_0009.CR3") for folder in ("Card", "NAS"))
        export = jpeg(self.root / "Exports" / "IMG_0009-2.jpg", 150)
        self.import_folder()
        photo = self.id_of(self.lone_raw)
        set_asset_rating(self.connection, [photo], 5)
        for folder in (other.parent, copy.parent):
            self.add_source(folder, library=())
        held = self.holder(copy)
        self.assertEqual(self.holder(other), held)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, held)
        os.replace(self.lone_raw, copy)
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(copy), self.record(copy)["app_rating"]), (photo, 5))
        self.assertEqual((self.match_of(export), self.holder(other)), ((held, "manual_confirmed"), held))
        self.assertEqual(self.connection.execute("SELECT path FROM raw_metadata_cache WHERE raw_asset_id = ?", (held,)).fetchone()[0], str(other))
        self.import_folder(other.parent)
        self.assertEqual((self.id_of(other), self.match_of(export)), (held, (held, "manual_confirmed")))

    def test_where_no_copy_of_it_is_left_the_place_is_what_is_matched(self) -> None:
        other, copy = (raw(self.root / folder / "IMG_0009.CR3") for folder in ("Card", "NAS"))
        self.import_folder()
        photo = self.id_of(self.lone_raw)
        for folder in (other.parent, copy.parent):
            self.add_source(folder, library=())
        other.write_bytes(b"no RAW any more.")
        export = jpeg(self.root / "Exports" / "IMG_0009-2.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(copy))
        os.replace(self.lone_raw, copy)
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(copy), self.match_of(export)), (photo, (photo, "manual_confirmed")))

    def test_one_of_two_copies_that_moved_is_found_where_a_source_read_the_other(self) -> None:
        backup = self.root / "Backup" / "Harbour.JPG"
        backup.parent.mkdir()
        backup.write_bytes(self.lone_jpg.read_bytes())
        self.add_source(library=())
        self.import_folder(self.trip, backup.parent)
        photo, moved = self.id_of(self.lone_jpg), self.id_of(backup)
        set_asset_rating(self.connection, [moved], 4)
        there = self.root / "NAS" / backup.name
        there.parent.mkdir()
        backup.rename(there)
        self.add_source(there.parent, library=())
        self.assertEqual(self.holder(there), photo)
        export = jpeg(self.root / "Exports" / "IMG_0002-2.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, photo)
        self.import_folder(there.parent)
        self.assertEqual((self.id_of(there), self.record(there)["app_rating"]), (moved, 4))
        self.assertEqual(self.id_of(self.lone_jpg), photo)
        self.assertEqual([self.sources().get(path.name) for path in (self.lone_jpg, there)], [photo, moved])
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.match_of(export), (moved, "manual_confirmed"))

    def test_a_raw_written_over_and_imported_again_is_one_with_its_new_copy(self) -> None:
        for name in ("IMG_0003.CR3", "IMG_0002.JPG"):
            with self.subTest(name):
                original, copy, export = self.copies_matched(name)
                self.add_source(library=())
                self.import_folder(self.trip, export.parent)
                confirm_match(self.connection, export, self.id_of(original))
                if original == self.lone_raw:
                    raw(original, "what Lightroom writes in it too")
                else:
                    jpeg(original, 222)
                self.import_folder()
                copy = copy.with_name(f"Again{copy.suffix}")
                copy.write_bytes(original.read_bytes())
                self.import_folder(copy.parent)
                self.add_source(copy.parent, library=())
                unlinks = {Path(source["path"]).name: source["unlinks"] for source in list_raw_sources(self.connection)}
                removed = remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                self.assertEqual((unlinks["Trip"], removed["unlinked"]), (1, 1))  # the pair's JPG
                self.assertEqual(self.match_of(export), (self.id_of(copy), "manual_confirmed"))
                shutil.rmtree(copy.parent)

    def test_what_was_ruled_out_stays_so_when_its_source_comes_back(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        folders = (self.trip, copy.parent)
        for folder in folders:
            self.add_source(folder, library=())
        self.import_folder(*folders)
        export = export.rename(export.with_name("IMG_0003.jpg"))
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])
        for folder in folders:
            remove_raw_source(self.connection, self.catalog.root, str(folder))
        for folder in folders:
            self.add_source(folder, library=(export.parent,))
            resolve_image_batch(self.connection, [export], refresh=True)
            self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_an_unlink_of_a_raw_with_two_records_is_undone_once(self) -> None:
        self.assert_back_from_two_records(lambda _, batch: self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 1}))

    def test_so_is_it_by_matching_again(self) -> None:
        self.assert_back_from_two_records(lambda export, _: self.assertEqual(rematch_raws(self.connection, [export])["linked"], 1))

    def assert_back_from_two_records(self, back: Callable[[str, str], None]) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(copy.parent, library=())
        self.import_folder(copy.parent, export.parent)
        self.add_source(library=())
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        held = self.sources()["IMG_0003.CR3"]
        confirm_match(self.connection, export, held)
        batch = unlink_raws(self.connection, asset_ids=[self.id_of(export)])["batch"]
        self.import_folder()  # the one it is matched from is a photo of its own
        self.assertNotEqual(self.id_of(original), held)
        back(self.id_of(export), batch)
        self.assertEqual(self.match_of(export), (self.id_of(original), "manual_confirmed"))
        self.assertEqual(assets.rejected_raw_sources(self.connection, self.id_of(export)), set())

    def test_what_is_at_a_gone_candidates_place_now_is_no_candidate(self) -> None:
        self.add_source(library=())
        gone = jpeg(self.root / "Card" / self.lone_jpg.name, 20)
        self.add_source(gone.parent, library=())
        self.import_folder(self.trip, gone.parent)
        export, other = (jpeg(self.root / "Exports" / name, shade) for name, shade in (("IMG_0002-2.jpg", 150), ("x.jpg", 170)))
        self.import_folder(export.parent)
        entries = [{"raw_asset_id": self.id_of(path), "path": str(path), "score": 0.8} for path in (self.lone_jpg, gone)]
        self.connection.execute(
            "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'pending_confirmation', candidate_json = ? WHERE image_path = ?",
            (entries[0]["raw_asset_id"], json.dumps(entries), str(export)),
        )
        remove_photos(self.connection, self.catalog.root, [self.id_of(gone)])
        for path in (other, export):  # another picture; the export itself
            with self.subTest(path.name):
                photo = self.id_of(path)
                os.replace(path, gone)
                self.assertEqual(relink_asset(self.connection, photo, gone, force=True)["status"], "relinked")
                detail = asset_detail(self.connection, self.catalog.root, asset_id=self.id_of(gone if path == export else export))
                self.assertEqual([entry["raw_asset_id"] for entry in detail["candidates"]], [entries[0]["raw_asset_id"]])
                if path == other:
                    remove_photos(self.connection, self.catalog.root, [photo])
        with self.assertRaisesRegex(ValueError, "itself"):
            confirm_match(self.connection, gone, self.id_of(gone))

    def test_a_raw_ruled_out_is_ruled_out_by_every_name(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder()
        export = export.rename(export.with_name("IMG_0003.jpg"))
        self.import_folder(export.parent)
        self.assertEqual(self.match_of(export)[0], self.id_of(original))
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])
        copy = copy.rename(copy.with_name("IMG_0777.CR3"))
        self.add_source(copy.parent, library=())
        self.import_folder(copy.parent)
        renamed = export.rename(export.with_name("IMG_0777.jpg"))
        self.import_folder(export.parent)
        self.assertEqual(self.match_of(renamed), (None, "unmatched"))

    def test_what_an_unlink_was_goes_over_to_a_copy_too(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        for folder in (self.trip, copy.parent):
            self.add_source(folder, library=())
        self.import_folder(self.trip, copy.parent)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.connection.execute("UPDATE image_lookup_registry SET match_status = 'pending_confirmation' WHERE image_path = ?", (str(export),))
        batch = unlink_raws(self.connection, asset_ids=[self.id_of(export)])["batch"]
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 1})
        self.assertEqual(self.match_of(export), (self.id_of(copy), "pending_confirmation"))
        detail = asset_detail(self.connection, self.catalog.root, asset_id=self.id_of(export))
        self.assertEqual([entry["raw_asset_id"] for entry in detail["candidates"]], [self.id_of(copy)])
        self.assertEqual(assets.rejected_raw_sources(self.connection, self.id_of(export)), set())

    def test_an_unlink_of_a_raw_that_was_never_in_a_source_is_undone(self) -> None:
        # Matched by hand, or saved from it. Unlinked from one of a source
        # before, which goes meanwhile: that is another unlink.
        export = jpeg(self.root / "Exports" / "client.jpg", 150)
        other = raw(self.root / "Card" / "IMG_0500.CR3", "another")
        self.import_folder(self.trip, export.parent)
        self.add_source(other.parent, library=())
        photo, raw_id = self.id_of(export), self.id_of(self.pair_raw)
        confirm_match(self.connection, export, self.holder(other))
        unlink_raws(self.connection, asset_ids=[photo])
        for back in ("undo", "match again"):
            with self.subTest(back):
                confirm_match(self.connection, export, raw_id)
                batch = unlink_raws(self.connection, asset_ids=[photo])["batch"]
                self.assertEqual(self.match_of(export), (None, "unmatched"))
                if back == "undo":
                    remove_raw_source(self.connection, self.catalog.root, str(other.parent))
                    self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 1})
                else:
                    self.assertEqual(rematch_raws(self.connection, [photo])["linked"], 1)
                self.assertEqual(self.match_of(export), (raw_id, "manual_confirmed"))

    def test_an_unlink_is_not_undone_once_no_source_has_the_raw(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        folders = (self.trip, copy.parent)
        for folder in folders:
            self.add_source(folder, library=())
        self.import_folder(*folders)
        self.import_folder(export.parent)
        raws = {self.id_of(original), self.id_of(copy)}
        confirm_match(self.connection, export, self.id_of(original))
        batch = unlink_raws(self.connection, asset_ids=[self.id_of(export)])["batch"]
        for folder in folders:
            remove_raw_source(self.connection, self.catalog.root, str(folder))
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 0})
        self.assertEqual(assets.rejected_raw_sources(self.connection, self.id_of(export)), raws)
        # Nor when the source is added again: that is another beginning.
        for folder in folders:
            self.add_source(folder, library=())
        self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 0})

    def test_of_three_copies_the_last_source_has_the_match(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        last = raw(self.root / "Zip" / copy.name)
        for path in (last, copy, original):
            self.add_source(path.parent, library=())
        self.import_folder(self.trip)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.import_folder(copy.parent)
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(copy.parent))["unlinked"], 0)
        self.assertEqual(self.match_of(export), (self.holder(last), "manual_confirmed"))
        self.assertEqual([entry["path"] for entry in list_raw_sources(self.connection) if entry["photos"]], [str(last.parent)])

    def test_a_photo_written_over_is_not_what_sources_have_copies_of(self) -> None:
        # Matched from the copy, its own source gone; then from where it is. Read
        # again by the import, or by its source first.
        for removed, scanned in itertools.product((True, False), (False, True)):
            with self.subTest(removed=removed, scanned=scanned):
                original, copy, export = self.copies_matched("IMG_0003.CR3")
                raw(original, f"as it was {removed} {scanned}")
                copy.write_bytes(original.read_bytes())
                self.add_source(library=())
                self.import_folder()
                self.add_source(copy.parent, library=())
                photo = self.id_of(original)
                self.assertEqual(self.holder(copy), photo)
                self.import_folder(export.parent)
                if removed:
                    remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                confirm_match(self.connection, export, photo)
                raw(original, f"developed again, and longer {removed} {scanned}")
                for read in (lambda: self.add_source(library=()), self.import_folder) if scanned else (self.import_folder,):
                    read()
                    left = self.holder(copy)
                    self.assertNotEqual(left, photo)
                    rows = dict(self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'").fetchall())
                    self.assertEqual(rows, {str(copy): left} if removed and not scanned else {str(copy): left, str(original): photo})
                    # What is matched stays with what it was matched to.
                    self.assertEqual(self.match_of(export), (left if removed else photo, "manual_confirmed"))
                # A third copy, of what is matched from, under another name.
                third = self.root / f"Zip {removed} {scanned}" / "DSC_7000.CR3"
                third.parent.mkdir()
                third.write_bytes((copy if removed else original).read_bytes())
                self.import_folder(third.parent)
                self.add_source(third.parent, library=())
                remove_raw_source(self.connection, self.catalog.root, str(copy.parent if removed else self.trip))
                self.assertEqual(self.match_of(export), (self.id_of(third), "manual_confirmed"))
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])
                for folder in [row["path"] for row in list_raw_sources(self.connection)]:
                    remove_raw_source(self.connection, self.catalog.root, folder)
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])

    def test_nor_is_the_copy_matched_where_the_photo_was_ruled_out(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder()
        self.add_source(copy.parent, library=())
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])
        raw(original, "developed again, and longer")
        self.import_folder()
        raw_sources._match_again(self.connection, [(self.id_of(export), str(export))], read_files=True)
        self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_the_copies_of_a_photo_written_over_that_are_gone_or_others_are_forgotten(self) -> None:
        original, copy, _export = self.copies_matched("IMG_0003.CR3")
        others = [raw(self.root / name / copy.name) for name in ("Gone", "Other")]
        self.add_source(library=())
        self.import_folder()
        for path in (*others, copy):
            self.add_source(path.parent, library=())
        photo = self.id_of(original)
        self.assertEqual({self.holder(path) for path in (*others, copy)}, {photo})
        others[0].unlink()
        raw(others[1], "another")
        raw(original, "developed again, and longer")
        self.import_folder()
        self.assertEqual([self.holder(path) for path in others], [None, None])
        self.assertNotIn(self.holder(copy), (None, photo))
        self.add_source(others[1].parent, library=())
        self.assertNotIn(self.holder(others[1]), (None, photo, self.holder(copy)))

    def test_a_copy_written_over_in_a_source_leaves_the_match_with_the_raw(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        for folder in (copy.parent, self.trip):
            self.add_source(folder, library=())
        self.import_folder(export.parent)
        held = self.holder(original)
        self.assertEqual(self.holder(copy), held)
        confirm_match(self.connection, export, held)
        raw(copy, "developed again, and longer")
        self.add_source(copy.parent, library=())
        paths = dict(self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'").fetchall())
        self.assertEqual(paths, {str(original): held, str(copy): self.holder(copy)})
        self.assertNotEqual(self.holder(copy), held)
        self.assertEqual(self.match_of(export), (held, "manual_confirmed"))

    def test_a_copy_written_over_with_another_photo_doesnt_take_what_is_matched_to_that(self) -> None:
        one, two = raw(self.root / "A" / "IMG_0012.CR3"), raw(self.root / "D" / "IMG_0011.CR3", "another, and longer")
        backup = self.root / "Backup" / one.name
        backup.parent.mkdir()
        shutil.copy2(one, backup)
        for path in (one, two):
            self.add_source(path.parent, library=())
            self.import_folder(path.parent)
        one.unlink()
        self.add_source(backup.parent, library=())
        export = jpeg(self.root / "Exports" / "IMG_0011.JPG", 75)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(two))
        shutil.copy2(two, backup)
        self.add_source(backup.parent, library=())
        self.assertEqual(self.sources()["IMG_0011.CR3"], self.id_of(two))
        remove_raw_source(self.connection, self.catalog.root, str(backup.parent))
        self.assertEqual(self.match_of(export), (self.id_of(two), "manual_confirmed"))

    def test_of_three_copies_one_is_written_over_and_the_last_has_the_match(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        last = raw(self.root / "Zip" / copy.name)
        self.add_source(library=())
        self.import_folder()
        for path in (last, copy):
            self.add_source(path.parent, library=())
        self.import_folder(export.parent)
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        confirm_match(self.connection, export, self.id_of(original))
        raw(copy, "developed again, and longer")
        self.import_folder(copy.parent)
        self.assertEqual({entry["path"]: entry["photos"] for entry in list_raw_sources(self.connection)}[str(last.parent)], 1)
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(last.parent))["unlinked"], 1)
        self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_a_source_that_was_removed_does_not_come_back_by_an_import(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        os.utime(copy, (1_700_000_000, 1_700_000_000))
        self.add_source(library=())
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(original))
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.add_source(copy.parent, library=())
        self.import_folder()
        self.assertEqual([entry["path"] for entry in list_raw_sources(self.connection)], [str(copy.parent)])
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        self.assertEqual((list_raw_sources(self.connection), self.sources()), ([], {}))

    def test_a_folder_of_photos_is_a_source_where_a_file_is_matched_from(self) -> None:
        for name in ("Both/a.CR3", "Both/b.CR3", "Both/Card/b.CR3", "Photos/c.CR3", "Photos/Card/d.CR3", "Photos 2/e.CR3"):
            raw(self.root / name)
        for folder in ("Both", "Both/Card", "Photos/Card"):
            self.add_source(self.root / folder, library=())
        for folder in ("Both", "Photos", "Photos 2"):
            self.import_folder(self.root / folder)
        self.assertEqual({Path(row["path"]).relative_to(self.root).as_posix() for row in list_raw_sources(self.connection)}, {"Both", "Both/Card", "Photos/Card"})
        for picked in ("Both/a.CR3", "Photos/c.CR3"):  # by hand: these are on the list of folders too
            self.import_folder(self.root / picked)
            self.assertIn(str(self.root / picked), {row["path"] for row in db_raw_sources.active_roots(self.connection)})
        found = {name for name in ("Both/a.CR3", "Both/new.CR3", "Both/Card/b.CR3", "Photos/c.CR3", "Photos/Card/d.CR3", "Photos 2/e.CR3", "Elsewhere/f.CR3")
                 if db_raw_sources.in_a_source(self.connection, str(self.root / name))}
        self.assertEqual(found, {"Both/a.CR3", "Both/new.CR3", "Both/Card/b.CR3", "Photos/Card/d.CR3"})

    def test_a_copy_of_what_was_ruled_out_is_too_where_its_source_is_gone(self) -> None:
        for imported in (True, False):
            with self.subTest(imported=imported):
                original, copy, export = self.copies_matched("IMG_0003.CR3")
                self.import_folder(self.trip, *([copy.parent] if imported else []))
                self.add_source(self.trip, library=())
                self.import_folder(export.parent)
                self.assertEqual(self.match_of(export), (self.id_of(original), "pending_confirmation"))
                confirm_match(self.connection, export, self.id_of(original))
                unlink_raws(self.connection, asset_ids=[self.id_of(export)])
                remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                self.add_source(copy.parent, library=(export.parent,))
                self.assertIn(copy.name, self.sources())
                raw_sources._match_again(self.connection, [(self.id_of(export), str(export))], read_files=True)
                self.assertEqual(self.match_of(export), (None, "unmatched"))
                rematch_raws(self.connection, [self.id_of(export)])
                self.assertEqual(self.match_of(export), (self.holder(copy), "pending_confirmation"))
                remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])

    def left_behind_with_a_copy(self) -> tuple[str, Path]:
        """A photo 0.6.3 took out with the RAW it was matched to, five stars on
        it, and a copy of it. Both folders are sources."""
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        shutil.copy2(self.lone_jpg, copy)
        for folder in (copy.parent, self.trip):
            self.add_source(folder, library=())
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [photo], 5)
        self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(self.lone_jpg),))
        self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (photo,))
        self.connection.commit()
        return photo, copy

    def test_a_copy_does_not_take_what_was_a_photo(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        self.add_source(copy.parent, library=())  # read after it
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.import_folder(copy.parent)
        self.assertNotEqual(self.id_of(copy), photo)
        self.assertIsNone(self.record(copy)["app_rating"])
        self.assertEqual(self.sources(), {copy.name: self.id_of(copy)})
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
        self.assertEqual([row["path"] for row in list_raw_sources(self.connection)], [str(copy.parent)])

    def test_but_it_is_what_was_a_photo_where_that_is_gone(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        self.lone_jpg.unlink()
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(copy), self.record(copy)["app_rating"]), (photo, 5))

    def test_a_copy_written_over_and_read_again_leaves_what_was_a_photo(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        Image.new("RGB", (80, 50), (220, 90, 160)).save(copy, "JPEG")
        self.add_source(copy.parent, library=())
        self.assertNotEqual(self.holder(copy), photo)
        self.assertEqual(self.holder(self.lone_jpg), photo)
        self.assertEqual(self.sources(), {
            f"Trip/{self.lone_jpg.name}": photo, f"NAS/{copy.name}": self.holder(copy), **{path.name: self.holder(path) for path in self.files if path != self.lone_jpg},
        })
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))

    def test_what_was_a_photo_is_one_again_though_it_was_written_over(self) -> None:
        for scanned in (False, True):
            with self.subTest(scanned=scanned):
                photo, copy = self.left_behind_with_a_copy()
                self.add_source(copy.parent, library=())  # matched from there
                self.assertEqual(self.sources()[copy.name], photo)
                Image.new("RGB", (70 + 20 * scanned, 50), (200, 90, 160)).save(self.lone_jpg, "JPEG")
                if scanned:
                    self.add_source(library=())
                self.import_folder()
                self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
                self.assertNotIn(self.holder(copy), (None, photo))
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])
                shutil.rmtree(copy.parent)
                for folder in [row["path"] for row in list_raw_sources(self.connection)]:
                    remove_raw_source(self.connection, self.catalog.root, folder)
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])

    def test_a_photo_moved_over_a_copy_of_what_was_a_photo_is_itself(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        other = self.root / "Card" / "Harbour.JPG"
        other.parent.mkdir()
        shutil.copy2(self.lone_jpg, other)
        self.import_folder(other.parent)
        mine = self.id_of(other)
        self.assertNotEqual(mine, photo)
        set_asset_rating(self.connection, [mine], 3)
        os.replace(other, copy)
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(copy), self.record(copy)["app_rating"]), (mine, 3))
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))

    def test_a_photo_moved_over_what_was_a_photo_is_that_one(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        other = jpeg(self.root / "Card" / "Harbour.JPG", 140)
        self.import_folder(other.parent)
        set_asset_rating(self.connection, [self.id_of(other)], 2)
        os.replace(other, self.lone_jpg)
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
        self.assertNotIn(self.holder(copy), (None, photo))

    def test_another_picture_at_a_copy_is_not_what_was_a_photo(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        for matched in (self.trip, copy.parent):
            with self.subTest(matched.name):
                self.add_source(matched, library=())
                away = self.lone_jpg.rename(self.root / "away.JPG")
                Image.new("RGB", (80, 50 + len(matched.name)), (220, 90, 160)).save(copy, "JPEG")
                self.import_folder(copy.parent)
                self.assertNotEqual(self.id_of(copy), photo)
                self.assertIsNone(self.record(copy)["app_rating"])
                self.assertNotEqual(self.sources().get(copy.relative_to(self.root).as_posix()), photo)
                away.rename(self.lone_jpg)
                self.import_folder()
                self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])
                # Once more, with that one left behind and the copy read last.
                remove_photos(self.connection, self.catalog.root, [self.id_of(copy)])
                shutil.copy2(self.lone_jpg, copy)
                self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(self.lone_jpg),))
                self.connection.commit()

    def test_what_is_matched_stays_with_the_copy_where_a_sources_file_is_written_over(self) -> None:
        backup, there = (raw(self.root / name, "the shot") for name in ("Backup/backup.CR3", "NAS/IMG_1000.CR3"))
        for path in (backup, there):
            self.add_source(path.parent, library=())
        export = jpeg(self.root / "Exports" / "IMG_1000.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(there))
        raw(there, "another shot, and longer")
        self.add_source(there.parent, library=())
        self.assertNotEqual(self.holder(there), self.holder(backup))
        self.assertEqual(self.sources(), {path.name: self.holder(path) for path in (backup, there)})
        result = remove_raw_source(self.connection, self.catalog.root, str(there.parent))
        self.assertEqual((result["unlinked"], self.match_of(export)), (0, (self.holder(backup), "manual_confirmed")))

    def test_an_unlink_is_not_undone_once_the_last_copy_is_taken_out(self) -> None:
        for back in ("undo", "match again"):
            with self.subTest(back):
                original, copy, export = self.copies_matched("IMG_0003.CR3")
                for folder in (self.trip, copy.parent):
                    self.add_source(folder, library=())
                self.import_folder(self.trip, copy.parent, export.parent)
                confirm_match(self.connection, export, self.id_of(original))
                batch = unlink_raws(self.connection, asset_ids=[self.id_of(export)])["batch"]
                remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                remove_photos(self.connection, self.catalog.root, [self.id_of(path) for path in (copy, copy.parent / "IMG_0009.CR3")])
                self.assertEqual(self.sources(), {})
                if back == "undo":
                    self.assertEqual(undo_unlink_raws(self.connection, batch), {"restored": 0})
                else:
                    self.assertEqual(rematch_raws(self.connection, [self.id_of(export)])["linked"], 0)
                self.assertEqual(self.match_of(export), (None, "unmatched"))
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])

    def test_another_shot_at_a_sources_file_is_not_the_raw_that_is_away(self) -> None:
        """The drive the RAW is matched from is off, or its file is gone."""
        for imported in (False, True):
            with self.subTest(imported=imported):
                there, away = (raw(self.root / f"{name} {imported}" / "IMG_1000.CR3", f"the shot {imported}") for name in ("NAS", "Drive"))
                for path in (there, away):
                    self.add_source(path.parent, library=())
                export = jpeg(self.root / "Exports" / f"IMG_1000 {imported}.jpg", 150)
                self.import_folder(export.parent)
                shot = self.holder(away)
                confirm_match(self.connection, export, shot)
                away.parent.rename(self.root / f"off {imported}")
                raw(there, "another shot, and longer")
                if imported:
                    self.import_folder(there.parent)
                else:
                    self.add_source(there.parent, library=())
                self.assertNotIn(self.holder(there), (None, shot))
                self.assertEqual(self.match_of(export), (shot, "manual_confirmed"))

    def test_what_was_a_photo_is_found_at_a_copy_by_what_is_in_it(self) -> None:
        for same in (True, False):
            with self.subTest(same=same):
                photo, copy = self.left_behind_with_a_copy()
                self.connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (photo,))
                self.connection.commit()
                away = self.lone_jpg.rename(self.root / "away.JPG")
                if not same:
                    Image.new("RGB", (80, 50), (220, 90, 160)).save(copy, "JPEG")
                self.import_folder(copy.parent)
                self.assertEqual((self.id_of(copy) == photo, self.record(copy)["app_rating"]), (same, 5 if same else None))
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])
                copy.unlink()
                copy.parent.rmdir()
                away.rename(self.lone_jpg)

    def test_a_folder_with_many_files_picked_by_hand(self) -> None:
        card = self.root / "Card"
        copies = [raw(card / name, "the shot") for name in ("a.CR3", "z.CR3")]
        self.connection.executemany(
            "INSERT INTO catalog_roots (root_type, path) VALUES ('image', ?)", [(str(card / f"IMG_{n}.JPG"),) for n in range(1100)],
        )
        self.add_source(card, library=())
        result = self.import_folder(card)
        self.assertEqual(result["newly_added"], 2)
        self.assertEqual(self.sources(), {path.name: self.id_of(path) for path in copies})

    def test_a_source_that_was_removed_stays_so_whatever_is_imported_first(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(original))
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])  # its record stays
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.add_source(copy.parent, library=())
        for folder in (copy.parent, self.trip):
            self.import_folder(folder)
            self.assertEqual([row["path"] for row in list_raw_sources(self.connection)], [str(copy.parent)])

    def test_a_card_and_its_backup_are_both_sources_still_once_one_is_imported(self) -> None:
        card, backup = self.root / "Card", self.root / "Backup"
        for name in ("IMG_0005.CR3", "IMG_0006.CR3"):
            for folder in (card, backup):
                raw(folder / name)
        for folder in (card, backup):
            self.add_source(folder, library=())
        self.import_folder(card)
        export = jpeg(self.root / "Exports" / "IMG_0005-2.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(card / "IMG_0005.CR3"))
        self.assertEqual([row["path"] for row in list_raw_sources(self.connection)], [str(backup), str(card)])
        remove_raw_source(self.connection, self.catalog.root, str(backup))
        self.assertEqual(self.match_of(export), (self.id_of(card / "IMG_0005.CR3"), "manual_confirmed"))

    def test_what_was_a_photo_is_found_again_where_it_was_once_its_source_is_gone(self) -> None:
        photo, copy = self.left_behind_with_a_copy()
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.sources(), {copy.name: photo})
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
        self.assertEqual([row["path"] for row in list_raw_sources(self.connection)], [str(copy.parent)])
        self.import_folder(copy.parent)
        self.assertEqual((self.id_of(self.lone_jpg), self.record(copy)["app_rating"]), (photo, None))

    def test_each_unlink_is_undone_on_its_own(self) -> None:
        _, _, export = self.copies_matched("IMG_0003.CR3")
        other = raw(self.root / "Card" / "IMG_0008.CR3", "another shot")
        for folder in (self.trip, other.parent):
            self.add_source(folder, library=())
        self.import_folder(export.parent)
        batches = []
        for path in (self.lone_raw, other):
            confirm_match(self.connection, export, self.holder(path))
            batches.append(unlink_raws(self.connection, asset_ids=[self.id_of(export)])["batch"])
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.add_source(library=())
        self.assertEqual([undo_unlink_raws(self.connection, batch) for batch in batches], [{"restored": 0}, {"restored": 1}])
        self.assertEqual(self.match_of(export), (self.holder(other), "manual_confirmed"))

    def test_a_copy_of_what_a_sources_file_was_is_a_raw_of_its_own(self) -> None:
        for text in ("developed again, and longer", "img_0003.cr3"):
            with self.subTest(text):
                self.lone_raw.write_bytes(b"raw IMG_0003.CR3")
                self.add_source(library=())
                copy = raw(self.root / text / self.lone_raw.name)
                raw(self.lone_raw, text)
                for folder in (self.trip, copy.parent):
                    self.add_source(folder, library=())
                rows = self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'").fetchall()
                self.assertEqual(dict(rows), {str(path): self.holder(path) for path in (self.lone_raw, copy)})
                self.assertEqual(len({row[1] for row in rows}), 2)
                for folder in (self.trip, copy.parent):
                    remove_raw_source(self.connection, self.catalog.root, str(folder))

    def test_of_several_copies_one_that_is_there_is_matched_from(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        others = [raw(self.root / folder / copy.name) for folder in ("Backup", "Zip")]
        for path in (*others, copy, original):
            self.add_source(path.parent, library=())
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(original))
        copies = raw_sources.copies_in(self.connection, str(self.trip), [str(path.parent) for path in (*others, copy)])
        self.assertEqual({path for _, path in copies}, {str(path) for path in (*others, copy)})
        for gone in (copies[0][1], copies[-1][1]):
            Path(gone).unlink()
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.match_of(export), (self.holder(Path(copies[1][1])), "manual_confirmed"))
        self.assertEqual(self.connection.execute("SELECT path FROM raw_metadata_cache WHERE raw_asset_id = ?", (copies[1][0],)).fetchone()[0], copies[1][1])

    def test_a_copy_takes_the_place_of_a_candidate_that_goes(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        other = raw(self.root / "Card" / "IMG_0003.CR3", "another shot")
        for folder in (self.trip, copy.parent, other.parent):
            self.add_source(folder, library=())
        self.import_folder(self.trip, copy.parent)
        self.import_folder(export.parent)
        entries = [{"raw_asset_id": self.holder(path), "path": str(path), "score": 0.8} for path in (other, original)]
        unlinked = jpeg(self.root / "Exports" / "x.jpg", 160)
        self.import_folder(export.parent)
        for path, mine in ((export, entries), (unlinked, entries), (copy, [entries[1]])):
            self.connection.execute(
                "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'pending_confirmation', candidate_json = ? WHERE image_path = ?",
                (self.holder(other), json.dumps(mine), str(path)),
            )
        self.connection.execute("UPDATE image_lookup_registry SET candidate_json = '[{' WHERE image_path = ?", (str(self.pair_jpg),))  # can't be read
        batch = unlink_raws(self.connection, asset_ids=[self.id_of(unlinked)])["batch"]
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        undo_unlink_raws(self.connection, batch)

        def candidates(path: Path) -> list[str]:
            return [entry["raw_asset_id"] for entry in json.loads(get_registry(self.connection, path)["candidate_json"])]

        self.assertEqual(candidates(export), [self.holder(other), self.id_of(copy)])
        self.assertEqual(candidates(copy), [])  # not itself
        # What the unlink had of it is no candidate any more.
        self.assertEqual(candidates(unlinked), [self.holder(other)])

    def meanwhile(self, module, name: str, photo: Path) -> None:
        """Another process takes this photo out of the library, if it may,
        once the disk has been looked at."""
        look = getattr(module, name)
        asset_id = self.id_of(photo)
        self.taken = []
        asked = []

        def looked(paths, *args, **kwargs):
            states = look(paths, *args, **kwargs)
            if str(photo) in [str(path) for path in paths] and not asked:
                asked.append(photo)
                with closing(connect(self.catalog.db_path)) as other:
                    other.execute("PRAGMA busy_timeout=0")
                    try:
                        remove_photos(other, self.catalog.root, [asset_id])
                        self.taken.append(True)
                    except sqlite3.OperationalError as error:
                        self.assertIn("locked", str(error))
                        self.taken.append(False)
            return states

        patcher = patch.object(module, name, side_effect=looked)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_photo_taken_out_while_it_is_found_again(self) -> None:
        self.import_folder()
        renamed = self.lone_jpg.with_name("Harbour.JPG")
        self.lone_jpg.rename(renamed)
        self.add_source(library=())
        self.connection.commit()
        self.meanwhile(maintenance, "probe", self.lone_jpg)
        self.assertIsNone(maintenance.claim_moved_original(self.connection, "image", renamed, quick_fingerprint(renamed)))
        self.assertEqual(self.taken, [True])
        self.import_folder()
        self.assertEqual((self.record(self.lone_jpg), self.id_of(renamed)), (None, self.holder(renamed)))

    def test_nobody_else_writes_while_a_photo_is_found_again(self) -> None:
        self.import_folder()
        photo, renamed = self.id_of(self.lone_jpg), self.lone_jpg.with_name("Harbour.JPG")
        self.lone_jpg.rename(renamed)
        self.connection.commit()
        look = maintenance.canonical_path_of

        def looked(connection, asset_id):
            with closing(connect(self.catalog.db_path)) as other:
                other.execute("PRAGMA busy_timeout=0")
                with self.assertRaisesRegex(sqlite3.OperationalError, "locked"):
                    remove_photos(other, self.catalog.root, [photo])
            return look(connection, asset_id)

        with patch.object(maintenance, "canonical_path_of", side_effect=looked) as asked:
            self.assertEqual(maintenance.claim_moved_original(self.connection, "image", renamed, quick_fingerprint(renamed)), photo)
        asked.assert_called()

    def test_a_copy_imported_while_the_source_of_the_first_is_removed(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        for folder in (copy.parent, self.trip):
            self.add_source(folder, library=())
        self.import_folder(self.trip, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.connection.commit()
        find, done = raw_sources.copies_in, []

        def found(*args):
            copies = find(*args)
            if not done:
                done.append(copies)
                with closing(connect(self.catalog.db_path)) as other:
                    resolve_image_batch(other, [copy], refresh=True)
            return copies

        with patch.object(raw_sources, "copies_in", side_effect=found):
            remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(done, [[(self.id_of(original), str(copy))]])
        self.assertEqual(self.sources()["IMG_0003.CR3"], self.id_of(copy))

    def test_a_copy_imported_while_the_files_are_compared_has_the_match(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        for folder in (copy.parent, self.trip):
            self.add_source(folder, library=())
        self.import_folder(self.trip, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.connection.commit()
        look, done = raw_sources._photos_left, []

        def left(*args):
            found = look(*args)
            if not done:
                done.append(found)
                with closing(connect(self.catalog.db_path)) as other:
                    resolve_image_batch(other, [copy], refresh=True)
            return found

        with patch.object(raw_sources, "_photos_left", side_effect=left):
            remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(done, [{}])
        self.assertEqual(self.match_of(export), (self.id_of(copy), "manual_confirmed"))

    def test_a_source_is_removed_though_another_never_stops_writing(self) -> None:
        """What is left is asked for three times. What changed after that is
        seen with the lock: a copy was taken out of the library, or came in."""
        for imported in (True, False):
            with self.subTest(copy_was_imported=imported):
                original, copy, export = self.copies_matched("IMG_0003.CR3")
                for folder in (copy.parent, self.trip):
                    self.add_source(folder, library=())
                self.import_folder(self.trip, export.parent, *([copy.parent] if imported else []))
                confirm_match(self.connection, export, self.id_of(original))
                look, asked = raw_sources._photos_left, []

                def left(*args, look=look, asked=asked, copy=copy, imported=imported):
                    found = look(*args)
                    asked.append(found)
                    set_asset_rating(other, [self.id_of(self.lone_jpg)], len(asked))
                    if len(asked) == 3 and imported:
                        remove_photos(other, self.catalog.root, [self.id_of(copy)])
                    elif len(asked) == 3:
                        resolve_image_batch(other, [copy], refresh=True)
                    return found

                with closing(connect(self.catalog.db_path)) as other, patch.object(raw_sources, "_photos_left", side_effect=left):
                    remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                self.assertEqual(len(asked), 3)
                self.assertEqual(self.sources().get(copy.name), None if imported else self.id_of(copy))
                self.assertNotEqual(self.match_of(export)[1], "manual_confirmed")
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])
                for row in list_raw_sources(self.connection):
                    remove_raw_source(self.connection, self.catalog.root, row["path"])
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])

    def test_a_photo_matched_to_one_copy_is_one_copy_itself(self) -> None:
        original, *copies = (self.root / folder / "Harbour.JPG" for folder in ("Card", "Desk", "Shelf"))
        jpeg(original, 33)
        raw(original.with_suffix(".CR3"))
        for copy in copies:
            copy.parent.mkdir()
            shutil.copy2(original, copy)
        for path in (original, *copies):
            self.import_folder(path.parent)
        self.add_source(original.parent, library=())
        confirm_match(self.connection, copies[0], self.id_of(original))
        for copy in copies:
            self.add_source(copy.parent, library=())
        self.assertEqual(self.match_of(copies[0]), (self.id_of(original), "manual_confirmed"))
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(original.parent))["unlinked"], 0)
        self.assertEqual(self.match_of(copies[0]), (self.id_of(copies[1]), "manual_confirmed"))
        link = self.connection.execute("SELECT parent_asset_id, child_asset_id, confirmed_by FROM asset_links WHERE relation_type = 'source_of'").fetchall()
        self.assertEqual([tuple(row) for row in link], [(self.id_of(copies[1]), self.id_of(copies[0]), "user")])

    def test_one_of_very_many_sources(self) -> None:
        self.add_source()
        others = [str(self.root / f"Source {number}") for number in range(1100)]
        counts = db_raw_sources.source_counts(self.connection, str(self.trip), others)
        self.assertEqual(counts["raws"], 4)
        self.assertEqual(db_raw_sources.source_counts(self.connection, others[0], [*others[1:], str(self.trip)])["raws"], 0)
        self.assertEqual(db_raw_sources.raws_outside(self.connection, [*others, str(self.trip)]), [])
        with patch.object(raw_sources, "_source_roots", return_value=[*others, str(self.trip)]):
            self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.trip))["raws"], 4)
        self.assertEqual(self.sources(), {})

    def test_a_photo_taken_out_while_its_copy_is_imported(self) -> None:
        self.add_source(library=())
        self.import_folder()
        copy = self.root / "NAS" / "Harbour.JPG"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.add_source(copy.parent, library=())
        self.lone_jpg.unlink()
        self.connection.commit()
        self.meanwhile(assets, "probe", self.lone_jpg)
        made = assets.upsert_image_asset(self.connection, extract_image_candidate(copy))
        self.assertEqual(len(self.taken), 1)
        self.assertEqual(self.holder(copy), made)

    def test_a_source_removed_while_it_is_to_be_matched_from(self) -> None:
        original, copy, _ = self.copies_matched("IMG_0003.CR3")
        for folder in (self.trip, copy.parent):
            self.add_source(folder, library=())
        held = self.holder(original)
        self.connection.commit()
        look, done = db_raw_sources.probe_all, []

        def looked(paths, *args, **kwargs):
            if not done:
                done.append(paths)
                with closing(connect(self.catalog.db_path)) as other:
                    remove_raw_source(other, self.catalog.root, str(self.trip))
            return look(paths, *args, **kwargs)

        with patch.object(db_raw_sources, "probe_all", side_effect=looked):
            db_raw_sources.match_from(self.connection, str(self.trip))
        self.connection.commit()
        self.assertIn([str(original)], done)
        self.assertEqual([tuple(row) for row in self.connection.execute("SELECT raw_asset_id, path FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'")], [(held, str(copy))])

    def test_a_photo_taken_out_while_the_source_of_its_copy_is_removed(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        for folder in (self.trip, copy.parent):
            self.add_source(folder, library=())
        self.import_folder(self.trip, copy.parent)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.connection.commit()
        self.meanwhile(raw_sources, "probe_all", copy)
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.taken, [True])
        self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_a_raw_imported_while_what_its_source_leaves_is_cleared_stays(self) -> None:
        self.add_source(library=())
        unused = raw_sources.unused_gone_raws

        def meanwhile(connection, raw_ids):
            with closing(connect(self.catalog.db_path)) as other:
                other.execute("PRAGMA busy_timeout=0")
                with self.assertRaisesRegex(sqlite3.OperationalError, "locked"):
                    resolve_image_batch(other, [self.lone_raw], refresh=True)
            return unused(connection, raw_ids)

        ids = raw_sources.gone_raw_ids

        def before(connection):
            if not connection.in_transaction:  # the source is removed by now
                with closing(connect(self.catalog.db_path)) as other:
                    resolve_image_batch(other, [self.lone_jpg], refresh=True)
            return ids(connection)

        with patch.object(raw_sources, "gone_raw_ids", before), patch.object(raw_sources, "unused_gone_raws", meanwhile):
            remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.id_of(self.lone_jpg), self.holder(self.lone_jpg))
        self.assertEqual(self.count("assets"), 1)

    def test_a_raw_read_again_where_it_went_is_matched_from_there(self) -> None:
        self.add_source(library=())
        moved = self.root / "NAS" / self.lone_raw.name
        moved.parent.mkdir()
        self.lone_raw.rename(moved)
        self.add_source(moved.parent, library=(self.trip,))
        paths = self.connection.execute("SELECT path FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'").fetchall()
        self.assertEqual([row[0] for row in paths], [str(moved)])

    def test_a_raw_written_over_leaves_its_record_to_the_copy_a_source_has(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        cases = itertools.product(
            ((self.trip,), (original,)),  # the folder, or the one file
            ("developed again, and longer", "img_0003.cr3"), ((self.trip, copy.parent), (copy.parent, self.trip)),
        )
        for photos, text, folders in cases:
            with self.subTest(photos=photos, text=text, folders=folders):
                for folder in folders:
                    self.add_source(folder, library=())
                self.import_folder(export.parent)
                held = self.holder(copy)
                confirm_match(self.connection, export, held)
                raw(original, text)
                self.import_folder(*photos)
                self.assertNotEqual(self.id_of(original), held)
                self.assertEqual(self.sources()["IMG_0003.CR3"], held)
                remove_raw_source(self.connection, self.catalog.root, str(self.trip))
                self.assertEqual((self.match_of(export), self.holder(copy)), ((held, "manual_confirmed"), held))
                remove_photos(self.connection, self.catalog.root, [row[0] for row in self.connection.execute("SELECT image_asset_id FROM image_lookup_registry").fetchall()])
                original.write_bytes(copy.read_bytes())

    def test_a_copy_of_a_photo_written_over_since_is_a_raw_of_its_own(self) -> None:
        self.assert_apart_once_written_over("developed again, and longer")

    def test_so_is_one_of_the_same_size(self) -> None:
        self.assert_apart_once_written_over("img_0003.cr3")

    def assert_apart_once_written_over(self, text: str) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder()
        raw(original, text)
        self.import_folder()
        self.add_source(copy.parent, library=())
        self.assertNotEqual(self.holder(copy), self.id_of(original))
        another = self.root / "Backup" / copy.name
        another.parent.mkdir()
        shutil.copy2(copy, another)
        self.add_source(another.parent, library=())
        rows = self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003*'").fetchall()
        self.assertEqual(dict(rows), {str(path): self.holder(path) for path in (original, copy, another)})
        self.assertEqual(len({row[1] for row in rows}), 3)
        # Nothing has read either copy to the end: not sure of until one goes.
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.holder(copy))
        self.assertEqual({Path(source["path"]).name: source["unlinks"] for source in list_raw_sources(self.connection)}, {"Trip": 1, "NAS": 1, "Backup": 0})  # Trip: the pair's JPG
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        self.assertEqual(self.match_of(export), (self.holder(another), "manual_confirmed"))

    def test_a_source_read_before_the_photo_it_has_a_copy_of_is_imported_again(self) -> None:
        # The folder above both: the photo was written over, and the library
        # says what it was. Its copy, read after it, is still that.
        above = self.root / "Above"
        for name in ("IMG_0001.CR3", "Z_0001.CR3"):  # either can be read first
            original, copy = above / "B" / name, above / "M" / "IMG_0007.CR3"
            export = jpeg(self.root / "Exports" / "IMG_0007-2.jpg", 150)
            with self.subTest(name):
                raw(original, f"what it was {name}")
                copy.parent.mkdir(exist_ok=True)
                shutil.copy2(original, copy)
                self.add_source(original.parent, library=())
                self.import_folder(original.parent, export.parent)
                raw(original, "another picture altogether")
                self.add_source(above, library=(original.parent, export.parent))
                self.assertNotEqual(self.holder(copy), self.id_of(original))
                self.assertEqual(self.sources()[copy.name], self.holder(copy))
                self.assertEqual(self.sources()[name], self.id_of(original))
                self.assertEqual(self.match_of(export)[0], self.holder(copy))
                original.unlink()

    def test_two_pictures_with_one_head_are_both_matched_from_once_imported(self) -> None:
        for apart in (True, False):
            with self.subTest(apart=apart):
                one, other = self.alike("x", "y")
                if not apart:
                    other = other.rename(one.with_name("IMG_0008.DNG"))
                for folder in {one.parent, other.parent}:
                    self.add_source(folder, library=())
                self.import_folder(one.parent, other.parent)
                rows = dict(self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*.DNG'").fetchall())
                self.assertEqual(rows, {str(path): self.id_of(path) for path in (one, other)})
                self.assertEqual(len(set(rows.values())), 2)
                remove_photos(self.connection, self.catalog.root, list(rows.values()))
                shutil.rmtree(one.parent)

    def test_a_raw_that_was_away_while_a_copy_of_it_was_read_keeps_its_matches(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder(self.trip, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        away = original.rename(self.root / "away")
        third = self.root / "Archive" / "IMG_0044.CR3"
        third.parent.mkdir()
        shutil.copy2(copy, third)
        for folder in (third.parent, copy.parent):
            self.add_source(folder, library=())
        self.assertEqual(self.sources()[copy.name], self.id_of(original))
        away.rename(original)
        self.import_folder(copy.parent)
        rows = self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0003.CR3'").fetchall()
        self.assertEqual(dict(rows), {str(path): self.id_of(path) for path in (original, copy)})
        self.assertEqual(self.match_of(export), (self.id_of(original), "manual_confirmed"))
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(copy.parent))["unlinked"], 0)
        self.assertEqual(self.match_of(export), (self.id_of(original), "manual_confirmed"))

    def test_a_copy_that_is_back_to_what_it_was_takes_the_match(self) -> None:
        # The library read it while it was another picture, the source since.
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.import_folder(self.trip, copy.parent, export.parent)
        for folder in (self.trip, copy.parent):
            self.add_source(folder, library=())
        confirm_match(self.connection, export, self.id_of(original))
        was = copy.read_bytes()
        raw(copy, "another picture altogether, and longer than the one it was")
        self.import_folder(copy.parent)
        copy.write_bytes(was)
        self.add_source(copy.parent, library=())
        self.assertEqual(self.sources()["NAS/IMG_0003.CR3"], self.id_of(copy))
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.match_of(export), (self.id_of(copy), "manual_confirmed"))

    def test_a_copy_that_is_another_picture_by_now_does_not_take_the_match(self) -> None:
        # One file when they were imported, and alike since as far as a source
        # reads them.
        one, other = self.alike("x", "x")
        export = jpeg(self.root / "Exports" / "export.jpg", 150)
        self.import_folder(one.parent, other.parent, export.parent)
        for folder in (one.parent, other.parent):
            self.add_source(folder, library=())
        confirm_match(self.connection, export, self.id_of(one))
        other.write_bytes(other.read_bytes()[:-1] + b"y")
        self.add_source(other.parent, library=())
        remove_raw_source(self.connection, self.catalog.root, str(one.parent))
        self.assertNotEqual(self.match_of(export)[1], "manual_confirmed")

    def test_a_source_goes_whatever_the_candidates_of_a_photo_are(self) -> None:
        self.import_folder()
        self.add_source(library=())
        self.connection.execute("UPDATE image_lookup_registry SET candidate_json = '[null, 7]' WHERE image_path = ?", (str(self.lone_jpg),))
        self.connection.commit()
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(list_raw_sources(self.connection), [])

    def test_the_raw_shown_for_an_export_is_one_that_is_there(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder(self.trip, export.parent)
        confirm_match(self.connection, export, self.id_of(original))
        self.assertEqual(asset_detail(self.connection, self.catalog.root, asset_id=self.id_of(export))["raw_path"], str(original))
        original.unlink()
        self.add_source(copy.parent, library=())
        self.assertEqual(asset_detail(self.connection, self.catalog.root, asset_id=self.id_of(export))["raw_path"], str(copy))
        shown, = (row for row in list_image_assets(self.connection, status="all") if row["asset_id"] == self.id_of(export))
        self.assertEqual(shown["raw_path"], str(copy))

    def test_a_match_that_goes_over_to_a_copy_can_still_be_confirmed_and_taken_off(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.import_folder(self.trip, copy.parent)
        for folder in (self.trip, copy.parent):
            self.add_source(folder, library=())
        self.import_folder(export.parent)
        first = self.match_of(export)[0]
        ids = {self.id_of(path): path for path in (original, copy)}
        left, = ids.keys() - {first}
        self.connection.execute("UPDATE image_lookup_registry SET score = 1.0 WHERE image_path = ?", (str(export),))
        confirm_match(self.connection, export, first)
        remove_raw_source(self.connection, self.catalog.root, str(ids[first].parent))
        row = get_registry(self.connection, export)
        self.assertEqual((row["raw_asset_id"], row["match_status"]), (left, "manual_confirmed"))
        self.assertEqual([(entry["raw_asset_id"], entry["path"]) for entry in json.loads(row["candidate_json"])], [(left, str(ids[left]))])
        remove_raw_source(self.connection, self.catalog.root, str(ids[left].parent))
        self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_a_source_that_was_removed_is_not_one_again_when_its_folder_is_imported(self) -> None:
        _original, copy, _export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.import_folder()
        self.add_source(copy.parent, library=())
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        self.import_folder(copy.parent)
        self.assertEqual([Path(source["path"]) for source in list_raw_sources(self.connection)], [self.trip])

    def test_a_copy_read_in_part_does_not_take_the_place_of_the_one_matched_to(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.import_folder(self.trip, copy.parent, export.parent)
        for path in (original, copy):
            self.add_source(path.parent, library=())
        ids = {path: self.id_of(path) for path in (original, copy)}
        for first, last in ((original, copy), (copy, original)):
            self.connection.execute("UPDATE raw_metadata_cache SET enrichment_status = 'done', width = 60, height = 40, aspect_ratio = 1.5, cached_at = '2027-01-01' WHERE raw_asset_id = ?", (ids[first],))
            self.connection.execute("UPDATE raw_metadata_cache SET enrichment_status = 'pending', width = NULL, height = NULL, aspect_ratio = NULL, cached_at = '2027-01-02' WHERE raw_asset_id = ?", (ids[last],))
            ranked = reverse_lookup.rank_candidates(self.connection, extract_image_candidate(export))
            self.assertEqual([entry["raw_asset_id"] for entry in ranked], [ids[first]])
            # Both read, it is the one a source has read last, as it was.
            self.connection.execute("UPDATE raw_metadata_cache SET enrichment_status = 'done'")
            ranked = reverse_lookup.rank_candidates(self.connection, extract_image_candidate(export))
            self.assertEqual([entry["raw_asset_id"] for entry in ranked], [ids[last]])

    def test_two_photos_of_the_same_bytes_are_one_to_choose(self) -> None:
        original, copy, export = self.copies_matched("IMG_0003.CR3")
        self.add_source(library=())
        self.add_source(copy.parent, library=())
        self.import_folder(self.trip, copy.parent)
        self.import_folder(export.parent)
        found = self.match_of(export)[0]
        self.assertIn(found, (self.id_of(original), self.id_of(copy)))
        self.assertEqual(len(json.loads(get_registry(self.connection, export)["candidate_json"])), 1)
        unlink_raws(self.connection, asset_ids=[self.id_of(export)])
        resolve_image_batch(self.connection, [export], refresh=True)
        self.assertEqual(self.match_of(export), (None, "unmatched"))
        # Ruled out is the picture, wherever it is matched from after this.
        where = next(path for path in (original, copy) if self.id_of(path) == found)
        remove_raw_source(self.connection, self.catalog.root, str(where.parent))
        resolve_image_batch(self.connection, [export], refresh=True)
        self.assertEqual(self.match_of(export), (None, "unmatched"))

    def test_a_raw_found_again_under_its_new_name_is_still_one_to_confirm(self) -> None:
        self.assert_to_confirm_under_its_new_name(second=False)

    def test_so_is_one_that_was_second_to_another(self) -> None:
        self.assert_to_confirm_under_its_new_name(second=True)

    def assert_to_confirm_under_its_new_name(self, *, second: bool) -> None:
        self.import_folder()
        photo, moved = self.id_of(self.lone_raw), self.root / "Moved" / "IMG_0003.CR3"
        moved.parent.mkdir()
        self.lone_raw.rename(moved)
        self.add_source(moved.parent, library=())
        others = []
        if second:
            other = raw(self.root / "NAS" / "IMG_0003.CR3", "another shot")
            self.add_source(other.parent, library=())
            others = [self.holder(other)]
        export = jpeg(self.root / "Exports" / "IMG_0003-2.jpg", 150)
        self.import_folder(export.parent)
        read = self.holder(moved)
        self.assertNotEqual(read, photo)
        self.connection.execute(
            "UPDATE image_lookup_registry SET match_status = 'pending_confirmation', raw_asset_id = ? WHERE image_path = ?", ((others or [read])[0], str(export)),
        )
        self.connection.commit()
        self.import_folder(moved.parent)
        self.assertEqual(self.id_of(moved), photo)
        printed = StringIO()
        with redirect_stdout(printed):
            cli.main(["list-pending", "--catalog", str(self.catalog.root)])
        pending, = json.loads(printed.getvalue())
        self.assertEqual({entry["raw_asset_id"] for entry in pending["candidates"]}, {photo, *others})
        detail = asset_detail(self.connection, self.catalog.root, asset_id=self.id_of(export))
        self.assertEqual({entry["raw_asset_id"] for entry in detail["candidates"]}, {photo, *others})
        confirm_match(self.connection, export, next(entry["raw_asset_id"] for entry in pending["candidates"] if entry["raw_asset_id"] not in others))
        self.assertEqual(self.match_of(export), (photo, "manual_confirmed"))

    def test_a_photo_moved_away_and_back_is_read(self) -> None:
        self.assert_read_when_back(self.import_folder)

    def test_a_photo_a_source_had_first_is_read_when_moved_away_and_back(self) -> None:
        self.assert_read_when_back(self.add_source)

    def assert_read_when_back(self, first: Callable[[], object]) -> None:
        first()
        self.import_folder()
        moved = {path: self.root / "Moved" / path.name for path in (self.lone_raw, self.lone_jpg)}
        ids = {path: self.id_of(path) for path in moved}
        set_asset_rating(self.connection, list(ids.values()), 4)
        for path, target in moved.items():
            target.parent.mkdir(exist_ok=True)
            path.rename(target)
            self.assertEqual(relink_asset(self.connection, ids[path], target)["status"], "relinked")
            target.rename(path)
        self.add_source(library=())
        self.import_folder()
        self.assertEqual({path: (self.id_of(path), self.record(path)["app_rating"]) for path in moved}, {path: (i, 4) for path, i in ids.items()})
        self.assert_one_record_a_file(self.files)

    def test_a_raw_renamed_while_an_older_version_read_it_is_one_photo(self) -> None:
        # Its scan gave the record the new name, and left the library the old one.
        self.import_folder()
        photo, renamed = self.id_of(self.lone_raw), self.trip / "Harbour.CR3"
        set_asset_rating(self.connection, [photo], 4)
        self.lone_raw.rename(renamed)
        self.connection.execute("UPDATE assets SET canonical_path = ?, fingerprint = ? WHERE asset_id = ?", (str(renamed), quick_fingerprint(renamed, mode="head-only"), photo))
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('x', ?, ?, 'primary')", (photo, str(renamed)))
        self.connection.commit()
        self.import_folder()
        self.assertEqual((self.id_of(renamed), self.record(renamed)["app_rating"], self.record(self.lone_raw)), (photo, 4, None))
        self.assertEqual(self.shown(), ["Harbour.CR3", "IMG_0001.JPG", "IMG_0002.JPG"])

    def test_a_photo_is_not_its_own_source_by_way_of_a_copy(self) -> None:
        self.import_folder()
        lone = self.id_of(self.lone_jpg)
        # Where the source had the copy before the photo got the record.
        self.add_source(library=())
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(self.root / "NAS" / "IMG_0002.JPG"), lone))
        self.connection.commit()
        resolve_image_batch(self.connection, [self.lone_jpg], refresh=True)
        match = get_registry(self.connection, self.lone_jpg)
        self.assertEqual((match["match_status"], match["raw_asset_id"], match["candidate_json"]), ("unmatched", None, "[]"))

    def test_a_source_that_was_never_imported_stays_out_of_the_library(self) -> None:
        nas = self.root / "NAS"
        raw(nas / "IMG_0003.CR3", "another")
        jpeg(nas / "IMG_0009.JPG", 200)
        self.import_folder()
        self.add_source(nas)
        self.import_folder()
        self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])
        self.assertIsNone(self.record(nas / "IMG_0009.JPG"))

    def test_copies_of_one_file_are_each_a_photo(self) -> None:
        # To a source the same bytes are one record, wherever they are.
        backup = self.root / "Trip" / "Backup"
        copies = []
        for path in (self.lone_jpg, self.lone_raw):
            copy = backup / path.name
            copy.parent.mkdir(exist_ok=True)
            copy.write_bytes(path.read_bytes())
            os.utime(copy, (1_700_000_000, 1_700_000_000))
            copies.append(copy)
        self.add_source(library=())
        self.import_folder()
        self.assert_one_record_a_file([*self.files, *copies])
        self.add_source()
        self.assert_one_record_a_file([*self.files, *copies])
        self.assertEqual(len(self.shown()), 5)

    def test_a_photo_taken_out_of_the_library_stays_out_when_its_folder_becomes_a_source(self) -> None:
        self.import_folder()
        for path in (self.lone_jpg, self.lone_raw):
            delete_image_asset_from_catalog(self.connection, self.catalog.root, self.id_of(path))
        self.add_source()
        self.assertEqual(self.shown(), ["IMG_0001.JPG"])
        # Nor does a watched folder take it for a new one.
        self.assertEqual(scan_new_media(self.connection, [self.trip])["new_files"], [])
        self.assertEqual(changed_media(self.connection, [str(self.lone_raw)])["changed"], [])
        # Picking the folder again is asking for them.
        self.import_folder()
        self.assert_one_record_a_file(self.files)


class SourceAfterImportTest(Base):
    def setUp(self) -> None:
        super().setUp()
        self.import_folder()
        self.ids = {path: self.id_of(path) for path in self.files}
        self.album = str(create_collection(self.connection, "Best")["collection_id"])

    def test_the_photos_keep_their_records_and_what_was_given_to_them(self) -> None:
        jpg = self.ids[self.pair_jpg]
        set_asset_rating(self.connection, [jpg], 4)
        set_asset_flag(self.connection, [jpg], "pick")
        add_asset_tags(self.connection, [jpg], ["harbour"])
        add_collection_items(self.connection, self.album, [jpg])
        before = {path: dict(self.record(path)) for path in self.files}
        for _ in range(2):
            self.add_source()
            enrich_raw_assets(self.connection)
            self.assertEqual({path: self.id_of(path) for path in self.files}, self.ids)
            self.assert_one_record_a_file(self.files)
            for path in self.files:
                # What the import read in them stays: the scan reads much less.
                after = dict(self.record(path))
                for column in ("metadata_json", "fingerprint", "app_rating", "app_flag", "canonical_path"):
                    self.assertEqual(after[column], before[path][column], (path.name, column))
            self.assertEqual(get_asset_tags(self.connection, jpg), ["harbour"])
            self.assertEqual(self.collections_of(jpg), [self.album])
            self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])
            self.assertEqual(self.sources(), {path.name: self.ids[path] for path in self.files})

    def test_a_photo_is_not_its_own_source_and_finds_its_raw(self) -> None:
        self.add_source()
        self.assertEqual(get_registry(self.connection, self.lone_jpg)["match_status"], "unmatched")
        self.assertEqual(get_registry(self.connection, self.lone_jpg)["candidate_json"], "[]")
        # An export kept elsewhere still finds the picture it was made from.
        export = jpeg(self.root / "Exports" / "IMG_0002-2.jpg", 75)
        self.import_folder(export.parent)
        self.assertEqual(get_registry(self.connection, export)["raw_asset_id"], self.ids[self.lone_jpg])

    def test_a_photo_that_was_missing_is_there_again(self) -> None:
        self.connection.execute("UPDATE assets SET exists_on_disk = 0")
        self.connection.commit()
        self.add_source(library=())
        self.assertEqual({self.record(path)["exists_on_disk"] for path in self.files}, {1})

    def test_the_source_removed_again_leaves_the_photos(self) -> None:
        jpg = self.ids[self.pair_jpg]
        set_asset_rating(self.connection, [jpg], 4)
        self.add_source()
        source, = list_raw_sources(self.connection)
        self.assertEqual(source["raws"], 4)
        remove_raw_source(self.connection, self.catalog.root, str(self.trip))
        self.assertEqual(self.sources(), {})
        self.assertEqual({path: self.id_of(path) for path in self.files}, self.ids)
        self.assert_one_record_a_file(self.files)
        self.assertEqual(self.record(self.pair_jpg)["app_rating"], 4)

    def test_a_raw_taken_out_of_the_library_leaves_the_photos_linked_to_it(self) -> None:
        set_mode(self.connection, "separate")
        self.add_source()
        export = jpeg(self.root / "Exports" / "IMG_0003-2.jpg", 75)
        self.import_folder(export.parent)
        for path, raw_path in ((self.pair_jpg, self.pair_raw), (export, self.lone_raw)):
            self.assertEqual(get_registry(self.connection, path)["raw_asset_id"], self.ids[raw_path])
        remove_photos(self.connection, self.catalog.root, [self.ids[self.pair_raw], self.ids[self.lone_raw]])
        self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003-2.jpg"])
        for path in (self.pair_jpg, export):
            linked = get_registry(self.connection, path)
            self.assertEqual((linked["raw_asset_id"], linked["match_status"], linked["candidate_json"]), (None, "unmatched", "[]"))
        self.assertEqual(scan_new_media(self.connection, [self.trip])["new_files"], [])

    def test_a_file_that_came_in_meanwhile_is_not_claimed_for_one_that_moved(self) -> None:
        copy = self.root / "Backup" / self.lone_jpg.name
        copy.parent.mkdir()
        shutil.copy2(self.lone_jpg, copy)
        self.add_source(copy.parent, library=())
        other = connect(self.catalog.db_path)
        self.addCleanup(other.close)
        hold, came_in = maintenance.hold, []

        def meanwhile(connection):
            if not came_in:
                # It found the photo still there, and made this one of its own.
                with patch.object(reverse_lookup, "claim_moved_original", return_value=None):
                    came_in.append(reverse_lookup.resolve_image_batch(other, [copy.parent])["newly_added"])
                other.commit()
            hold(connection)

        self.lone_jpg.unlink()
        with patch.object(maintenance, "hold", side_effect=meanwhile):
            claimed = maintenance.claim_moved_original(self.connection, "image", copy, quick_fingerprint(copy))
        self.connection.commit()
        self.assertEqual((claimed, came_in), (None, [1]))
        self.assertEqual(self.id_of(self.lone_jpg), self.ids[self.lone_jpg])
        self.assertNotEqual(self.id_of(copy), self.ids[self.lone_jpg])

    def test_a_photo_is_not_removed_while_a_scan_writes_it(self) -> None:
        other = connect(self.catalog.db_path)
        self.addCleanup(other.close)
        other.execute("PRAGMA busy_timeout=0")
        find = assets._source_record

        def meanwhile(connection, metadata):
            found = find(connection, metadata)
            with self.assertRaisesRegex(sqlite3.OperationalError, "locked"):
                other.execute("DELETE FROM image_lookup_registry")
            return found

        with patch.object(assets, "_source_record", side_effect=meanwhile) as asked:
            self.add_source(library=())
        self.assertEqual(asked.call_count, 4)
        self.assert_one_record_a_file(self.files)

    def test_a_copy_in_a_source_elsewhere_leaves_the_photo_where_it_is(self) -> None:
        # The record a source makes is named after the bytes alone: one that
        # became a photo of the library must not move to a copy of it.
        other = self.root / "Other"
        photos = [jpeg(other / "A.JPG", 33), raw(other / "B.CR3")]
        self.add_source(other, library=())
        self.import_folder(other)
        nas = self.root / "NAS"
        for path in photos:
            nas.mkdir(exist_ok=True)
            (nas / path.name).write_bytes(path.read_bytes())
        for _ in range(2):
            self.add_source(nas)
            for path in photos:
                self.assertEqual(self.record(path)["canonical_path"], str(path))
                self.assertEqual(self.holder(path), self.id_of(path))
                self.assertIsNone(self.record(nas / path.name))


    def test_a_source_removed_leaves_what_is_matched_to_its_copy(self) -> None:
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        raw(copy.parent / "IMG_0009.CR3")
        self.add_source()
        export = jpeg(self.root / "Exports" / "harbour.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, self.ids[self.lone_jpg])
        self.add_source(copy.parent)
        own = get_registry(self.connection, self.lone_jpg)
        self.assertEqual((own["raw_asset_id"], own["match_status"], own["candidate_json"]), (None, "unmatched", "[]"))
        # The one of the pair, which is matched to its RAW; and this one: that
        # the source has a copy is not sure before both files are read.
        self.assertEqual({Path(source["path"]).name: source["unlinks"] for source in list_raw_sources(self.connection)}, {"Trip": 2, "NAS": 0})
        self.assertEqual(remove_raw_source(self.connection, self.catalog.root, str(self.trip))["unlinked"], 1)
        match = get_registry(self.connection, export)
        self.assertEqual((match["raw_asset_id"], match["match_status"]), (self.holder(copy), "manual_confirmed"))
        link, = self.connection.execute("SELECT link_id, confirmed_by FROM asset_links WHERE child_asset_id = ?", (self.id_of(export),)).fetchall()
        self.assertEqual(tuple(link), (link_id(self.holder(copy), self.id_of(export), "source_of"), "user"))

    def test_a_file_relinked_while_its_metadata_is_read_is_not_back_at_its_old_place(self) -> None:
        self.add_source(library=())
        self.connection.execute("UPDATE raw_metadata_cache SET enrichment_status = 'pending'")
        self.connection.commit()
        moved = self.lone_jpg.with_name("IMG_0002-2.JPG")
        read = scanner.extract_raw_metadata

        def meanwhile(path, **kwargs):
            metadata = read(path, **kwargs)
            if path == self.lone_jpg:
                path.rename(moved)
                relink_asset(self.connection, self.ids[self.lone_jpg], moved)
            return metadata

        with patch.object(scanner, "extract_raw_metadata", meanwhile):
            done = enrich_raw_assets(self.connection, [self.trip], workers=1)
        self.assertEqual((done["enriched"], done["failed"]), (3, 0))
        self.assertEqual(self.sources()[moved.name], self.ids[self.lone_jpg])
        self.assertNotIn(self.lone_jpg.name, self.sources())
        self.assertIsNone(self.holder(self.lone_jpg))
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM raw_metadata_cache WHERE enrichment_status = 'done'").fetchone()[0], 3)


class MixedFolderTest(Base):
    """One folder, or one above several, where part of the files is in the
    library: what is imported and what is a source goes file by file."""

    ORDERS = ("import first", "source first")

    def setUp(self) -> None:
        super().setUp()
        shutil.rmtree(self.trip)

    def both(self, order: str, source: Path, imported: Path, rated: Path) -> None:
        """In a new library, add the one and import the other, and the source
        once more after."""
        self.catalog = ensure_catalog(source / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        if order == "source first":
            self.add_source(source, library=())
            self.assertEqual(self.shown(), [])
        self.import_folder(imported)
        set_asset_rating(self.connection, [self.id_of(rated)], 5)
        self.was = self.records()
        self.add_source(source, library=(imported,))

    def records(self) -> dict[str, tuple]:
        return {row[0]: tuple(row)[1:] for row in self.connection.execute(
            "SELECT registry.image_path, assets.asset_id, assets.asset_type, assets.app_rating "
            "FROM image_lookup_registry AS registry JOIN assets ON assets.asset_id = registry.image_asset_id"
        )}

    def check(self, library: list[Path], matches: dict[Path, Path | None]) -> None:
        """Just these are in the library, each with one record of its own kind,
        those of before as they were; and matched to these."""
        now = self.records()
        self.assertEqual(sorted(now), sorted(map(str, library)))
        self.assertEqual({path: now[path] for path in self.was}, self.was)
        self.assertEqual({path: row[1] for path, row in now.items()}, {str(path): "image" if path.suffix == ".JPG" else "raw" for path in library})
        self.assertEqual({str(path): self.holder(path) for path in library}, {path: row[0] for path, row in now.items()})
        self.assertEqual(len({row[0] for row in now.values()}), len(library))
        # Nothing else is a photo with a second record: no look-alikes of itself.
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM assets GROUP BY canonical_path HAVING COUNT(*) > 1").fetchall(), [])
        at = {raw_id: path for path, raw_id in self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache")}
        self.assertEqual({path: at.get(self.match_of(path)[0]) for path in matches}, {path: None if found is None else str(found) for path, found in matches.items()})

    def test_the_folder_above_of_which_one_is_in_the_library(self) -> None:
        for order in self.ORDERS:
            with self.subTest(order):
                shoot = self.root / order
                files = [make(shoot / day / f"IMG_0{day}0{n}{ext}") for day in ("1", "2") for n in (1, 2) for make, ext in ((jpeg, ".JPG"), (raw, ".NEF"))]
                one, one_raw, two, two_raw = files[:4]
                self.both(order, shoot, shoot / "1", one)
                self.check([one, one_raw, two, two_raw], {one: one_raw, two: two_raw})

    def test_files_put_in_the_folder_since(self) -> None:
        """Adding a source goes over the library's folders again, and what is
        new in those comes in: RAWs too, as from a folder that isn't a source."""
        for order in self.ORDERS:
            with self.subTest(order):
                trip = self.root / order
                one, one_raw = jpeg(trip / "IMG_0001.JPG", 10), raw(trip / "IMG_0001.NEF")
                self.both(order, trip, trip, one)
                two, two_raw = jpeg(trip / "IMG_0002.JPG", 90), raw(trip / "IMG_0002.NEF")
                alone, raw_alone = jpeg(trip / "IMG_0003.JPG", 170), raw(trip / "IMG_0004.NEF")
                self.add_source(trip, library=(trip,))
                self.check([one, one_raw, two, two_raw, alone, raw_alone], {one: one_raw, two: two_raw, alone: None})

    def test_raws_and_jpgs_in_folders_of_their_own(self) -> None:
        for order, whole in itertools.product(self.ORDERS, (False, True)):
            with self.subTest(order, whole=whole):
                shoot = self.root / f"{order} {whole}"
                one, two, no_raw = (jpeg(shoot / "JPG" / f"IMG_000{n}.JPG", n * 60) for n in (1, 2, 4))
                one_raw, two_raw, no_jpg = (raw(shoot / "RAW" / f"IMG_000{n}.NEF") for n in (1, 2, 3))
                self.both(order, shoot, shoot if whole else shoot / "JPG", one)
                self.check([one, two, no_raw, *([one_raw, two_raw, no_jpg] if whole else [])], {one: one_raw, two: two_raw, no_raw: None})

    def test_some_raws_have_a_sidecar(self) -> None:
        """0.6.3 took just those into the library where the source was first."""
        for order in self.ORDERS:
            with self.subTest(order):
                trip = self.root / order
                one, one_raw, two, two_raw = (make(trip / f"IMG_000{n}{ext}") for n in (1, 2) for make, ext in ((jpeg, ".JPG"), (raw, ".NEF")))
                more = [raw(trip / f"IMG_000{n}.NEF") for n in (3, 4)]
                for path in (one_raw, more[0]):
                    path.with_suffix(".xmp").write_text(
                        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
                        '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/></rdf:RDF></x:xmpmeta>'
                    )
                self.both(order, trip, trip, more[1])
                self.check([one, one_raw, two, two_raw, *more], {one: one_raw, two: two_raw})
                self.assertEqual([self.record(path)["app_rating"] for path in more], [4, 5])

    def test_exports_elsewhere_are_made_from_the_raw_and_not_the_jpg_beside_it(self) -> None:
        for order, ext in itertools.product(self.ORDERS, (".NEF", ".CR3")):
            with self.subTest(order, ext=ext):
                card, exports = self.root / f"{order} {ext}" / "Card", self.root / f"{order} {ext}" / "Exports"
                raws = {n: raw(card / f"IMG_000{n}{ext}", f"{order} {ext} {n}") for n in (1, 2, 3)}
                beside = {n: jpeg(card / f"IMG_000{n}.JPG", n * 50) for n in (1, 2, 4)}
                made = {n: jpeg(exports / f"IMG_000{n}.JPG", n * 50 + 20) for n in (1, 2, 3, 4)}
                self.both(order, card, exports, made[1])
                # The one without a RAW there is made from the camera's JPG.
                self.check(list(made.values()), {made[n]: raws.get(n) or beside[n] for n in made})


class WatchedFolderTest(Base):
    def test_a_file_known_only_as_a_source_is_new_to_a_watched_folder(self) -> None:
        self.add_source(library=())
        found = scan_new_media(self.connection, [self.trip])
        self.assertEqual(sorted(found["new_files"]), sorted(str(path) for path in self.files))
        self.assertEqual(changed_media(self.connection, [str(self.lone_raw)])["changed"], [str(self.lone_raw)])
        resolve_image_batch(self.connection, self.files, refresh=True, respect_tombstones=True, skip_unchanged=True)
        self.assert_one_record_a_file(self.files)
        self.assertEqual(scan_new_media(self.connection, [self.trip])["new_files"], [])
        self.assertEqual(changed_media(self.connection, [str(self.lone_raw)])["changed"], [])


class RepairTest(Base):
    """A catalog as 0.6.3 left it, opened by this version."""

    def setUp(self) -> None:
        super().setUp()
        self.album = str(create_collection(self.connection, "Best")["collection_id"])

    def second_record(self, path: Path, asset_id: str | None = None, *, register: bool = True) -> str:
        """What 0.6.3's scan of a RAW source, then its import, did to a JPG of
        the library: another record, typed 'raw', that has the file."""
        photo = dict(self.connection.execute("SELECT * FROM assets WHERE canonical_path = ?", (str(path),)).fetchone())
        head = quick_fingerprint(path, mode="head-only")
        twin = asset_id or f"raw_{head[:24]}"
        columns = ("canonical_path", "stem", "normalized_stem", "stem_key", "extension", "fingerprint", "file_size", "modified_time", "metadata_json")
        self.connection.execute(
            f"INSERT OR IGNORE INTO assets (asset_id, asset_type, {', '.join(columns)}) VALUES (?, 'raw', {', '.join('?' * len(columns))})",
            (twin, *(photo[column] for column in columns)),
        )
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(path)))
        self.connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ? OR path = ?", (twin, str(path)))
        self.connection.execute(
            """
            INSERT INTO raw_metadata_cache (raw_asset_id, path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint)
            SELECT asset_id, canonical_path, stem, normalized_stem, stem_key, file_size, modified_time, ? FROM assets WHERE asset_id = ?
            """,
            (head, twin),
        )
        if register:
            # Its own record was the best match there is.
            self.connection.execute(
                """
                UPDATE image_lookup_registry SET image_asset_id = ?, raw_asset_id = ?, match_status = 'auto_bound', score = 0.94,
                    candidate_json = json_array(json_object('raw_asset_id', ?, 'score', 0.94))
                WHERE image_path = ?
                """,
                (twin, twin, twin, str(path)),
            )
            link_assets(self.connection, twin, twin, "source_of", 0.94, "system")
        self.connection.commit()
        return twin

    def test_a_second_record_that_an_opening_or_an_import_made(self) -> None:
        """0.6.3 split a second record that was two files' on opening, and made
        one of its own of a photo found under a new name whose source was gone."""
        for what in ("split", "split, and imported", "imported"):
            with self.subTest(what):
                first, second = (self.root / what / folder / "IMG_0011.JPG" for folder in ("Card", "Backup"))
                jpeg(first, 30 + 20 * len(what))
                second.parent.mkdir()
                shutil.copy2(first, second)
                self.import_folder(first.parent, second.parent)
                photos = [self.id_of(path) for path in (first, second)]
                for photo, rating in zip(photos, (5, 3), strict=True):
                    set_asset_rating(self.connection, [photo], rating)
                add_asset_tags(self.connection, [photos[0]], ["harbour"])
                twin = self.second_record(second)
                head = quick_fingerprint(first, mode="head-only")
                made = self.second_record(first, stable_asset_id("image", head, str(first)))
                self.connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (made,))
                self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ? WHERE image_asset_id = ?", (twin, made))
                if what == "split":
                    self.connection.execute(
                        "UPDATE assets SET fingerprint = ?, metadata_json = json_set(metadata_json, '$.fingerprint_level', 'head-only', '$.enrichment_status', 'done') "
                        "WHERE asset_id IN (?, ?)", (head, twin, made),
                    )
                if what == "imported":
                    self.connection.execute("UPDATE assets SET asset_type = 'image' WHERE asset_id = ?", (made,))
                add_asset_tags(self.connection, [made], ["since"])
                job = create_job(self.connection, "repaint", payload={"assetId": made})["job_id"]
                self.reopen()
                self.assertEqual([self.id_of(path) for path in (first, second)], photos)
                self.assertEqual([self.holder(path) for path in (first, second)], photos)
                self.assertEqual([self.record(path)["app_rating"] for path in (first, second)], [5, 3])
                self.assertEqual([self.record(path)["asset_type"] for path in (first, second)], ["image", "image"])
                self.assertEqual(sorted(get_asset_tags(self.connection, photos[0])), ["harbour", "since"])
                self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM assets WHERE asset_id IN (?, ?)", (twin, made)).fetchone()[0], 0)
                self.assertEqual(get_job(self.connection, job)["payload"]["assetId"], photos[0])
                # Neither is made from the other.
                self.assertEqual([self.match_of(path) for path in (first, second)], [(None, "unmatched")] * 2)
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])
                remove_photos(self.connection, self.catalog.root, photos)

    def test_a_second_record_imported_since_is_a_sources_again(self) -> None:
        """The two said different things, so it stayed, and became a photo."""
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [photo], 5)
        twin = self.second_record(self.lone_jpg)
        set_asset_rating(self.connection, [twin], 3)
        shutil.copy2(self.lone_jpg, copy)
        self.add_source(copy.parent, library=())
        self.reopen()
        self.import_folder()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["asset_type"]), (twin, "image"))
        set_asset_rating(self.connection, [twin], 5)
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(copy), twin))
        self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
        self.assertEqual(self.holder(copy), twin)
        self.assertEqual(tuple(self.connection.execute("SELECT asset_type, app_rating FROM assets WHERE asset_id = ?", (twin,)).fetchone()), ("raw", None))
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        self.assertIsNone(self.connection.execute("SELECT 1 FROM assets WHERE asset_id = ?", (twin,)).fetchone())

    def test_a_copy_confirmed_by_hand_stays_the_original(self) -> None:
        copy = self.root / "Backup" / "Harbour.JPG"
        copy.parent.mkdir()
        shutil.copy2(self.lone_jpg, copy)
        self.import_folder(self.trip, copy.parent)
        self.add_source(copy.parent, library=())
        photo, other = self.id_of(self.lone_jpg), self.id_of(copy)
        self.second_record(self.lone_jpg, register=False)
        confirm_match(self.connection, self.lone_jpg, other)
        self.reopen()
        self.assertEqual(self.holder(self.lone_jpg), photo)
        self.assertEqual(self.match_of(self.lone_jpg), (other, "manual_confirmed"))

    def test_a_copy_with_the_same_record_confirmed_by_hand_stays_the_original(self) -> None:
        """The source with the copy was read last: one record for both files,
        matched from the copy."""
        for shade, (by, imported_since, read_since) in enumerate(itertools.product(("user", "system"), (False, True), (False, True))):
            with self.subTest(by, imported_since=imported_since, read_since=read_since):
                path, copy = (self.root / f"{by} {imported_since} {read_since}" / folder / "Harbour.JPG" for folder in ("Trip", "Backup"))
                jpeg(path, 30 + 25 * shade)
                copy.parent.mkdir()
                shutil.copy2(path, copy)
                self.import_folder(path.parent)
                photo, twin = self.id_of(path), self.second_record(path, register=imported_since)
                self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copy), twin))
                self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES (?, ?, ?, 'primary')", (str(shade), twin, str(copy)))
                # Its own folder can have been read again after it was confirmed.
                self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(path if read_since else copy), twin))
                shown = self.id_of(path)
                link_assets(self.connection, twin, shown, "source_of", 0.94, by)
                self.connection.execute(
                    "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = ?, score = 0.94, "
                    "candidate_json = json_array(json_object('raw_asset_id', ?, 'path', ?, 'score', 0.94)) WHERE image_path = ?",
                    (twin, "manual_confirmed" if by == "user" else "auto_bound", twin, str(copy), str(path)),
                )
                self.reopen()
                if by == "system" and read_since:
                    self.assertEqual((self.holder(path), self.match_of(path)), (photo, (None, "unmatched")))
                    continue
                self.assertEqual([self.holder(path) for path in (path, copy)], [photo, twin])
                self.assertEqual(self.match_of(path), (twin, "manual_confirmed") if by == "user" else (None, "unmatched"))
                links = self.connection.execute("SELECT parent_asset_id, child_asset_id, confirmed_by FROM asset_links WHERE parent_asset_id = ?", (twin,))
                self.assertEqual([tuple(row) for row in links], [(twin, photo, "user")] if by == "user" else [])

    def copies_with_one_record(self, at: int, shown: tuple[bool, ...], name: str) -> tuple[list[Path], list[str], str]:
        """Photos of the same bytes, each with a record of its own, that
        sources read as one: where that is called and matched from, and which
        of them the library shows as it since."""
        paths = [self.root / name / str(number) / "Harbour.JPG" for number in range(len(shown))]
        for path in paths:
            path.parent.mkdir(parents=True)
            shutil.copy2(paths[0], path) if path != paths[0] else jpeg(path, 7 * len(name))
            self.import_folder(path.parent)
        photos = [self.id_of(path) for path in paths]
        self.assertEqual(len(set(photos)), len(paths))
        for path, as_it in zip(paths, shown, strict=True):
            twin = self.second_record(path, register=as_it)
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(paths[at]), twin))
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(paths[at]), twin))
        self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = NULL, match_status = 'unmatched', candidate_json = '[]'")
        self.connection.execute("DELETE FROM asset_links")
        return paths, photos, twin

    def test_a_copy_shown_as_itself_all_along_gets_nothing_the_other_was_given(self) -> None:
        for at, its_own in itertools.product((0, 1), (None, 2)):
            with self.subTest(at=at, its_own=its_own):
                _, photos, twin = self.copies_with_one_record(at, (True, False), f"{at} {its_own}")
                set_asset_rating(self.connection, [twin], 5)
                add_asset_tags(self.connection, [twin], ["Harbour"])
                set_manual_asset_location(self.connection, twin, latitude=48.0, longitude=2.0)
                add_collection_items(self.connection, self.album, [twin])
                if its_own:
                    set_asset_rating(self.connection, [photos[1]], its_own)
                self.reopen()
                for photo, rating, had in zip(photos, (5, its_own), (1, 0), strict=True):
                    self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (photo,)).fetchone()[0], rating)
                    for table in ("asset_tags", "asset_locations", "collection_items"):
                        self.assertEqual(self.connection.execute(f"SELECT COUNT(*) FROM {table} WHERE asset_id = ?", (photo,)).fetchone()[0], had, table)

    def test_copies_shown_as_one_record_both_have_what_that_was_given(self) -> None:
        _, photos, twin = self.copies_with_one_record(0, (True, True), "both")
        set_asset_rating(self.connection, [twin], 5)
        set_manual_asset_location(self.connection, twin, latitude=48.0, longitude=2.0)
        self.reopen()
        for photo in photos:
            self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (photo,)).fetchone()[0], 5)
            self.assertEqual(self.connection.execute("SELECT latitude FROM asset_locations WHERE asset_id = ? AND source = 'manual'", (photo,)).fetchone()[0], 48.0)

    def stars(self, path: Path) -> tuple[int | None, int | None]:
        return tuple(self.connection.execute("SELECT app_rating, app_flag FROM assets WHERE asset_id = ?", (self.id_of(path),)).fetchone())

    def test_copies_shown_as_one_record_that_stays_are_photos_of_their_own(self) -> None:
        # What was said of the two records of one of them differs, or of both,
        # so that stays as it is. The other is another photo all the same.
        for at, room, both in itertools.product((0, 1), (True, False), (True, False)):
            with self.subTest(at=at, room=room, both=both):
                paths, photos, twin = self.copies_with_one_record(at, (True, True), f"{at} {room} {both} copies")
                set_asset_rating(self.connection, photos if both else photos[:1], 2)
                set_asset_rating(self.connection, [twin], 5)
                kind = ("raw", "image")[at]  # imported again since
                self.connection.execute("UPDATE assets SET asset_type = ? WHERE asset_id = ?", (kind, twin))
                # And the user said the one is made from the other.
                self.connection.execute(
                    "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed', score = 0.9, "
                    "candidate_json = json_array(json_object('raw_asset_id', ?, 'path', ?, 'score', 0.9)) WHERE image_path = ?", (twin, twin, str(paths[0]), str(paths[1])),
                )
                link_assets(self.connection, twin, twin, "source_of", 0.9, "user")
                if not room:
                    with patch.object(source_twins, "backup_before_repair", side_effect=OSError("disk full")), self.assertLogs(source_twins.log, "WARNING"):
                        self.reopen()
                    self.assertEqual([self.id_of(path) for path in paths], [twin, twin])
                    self.assertEqual(remove_photos(self.connection, self.catalog.root, [twin], files={twin: [str(paths[at])]})["kept"], [twin])
                self.reopen()
                self.assertEqual([self.stars(path) for path in paths], [(5, None), (5, None)])
                self.assertEqual([self.id_of(path) == photo for path, photo in zip(paths, photos, strict=True)], [False, not both])
                self.assertEqual([self.record(path)["canonical_path"] for path in paths], [str(path) for path in paths])
                self.assertEqual(self.record(paths[0])["asset_type"], kind)
                self.assertEqual(self.match_of(paths[1]), (self.id_of(paths[0]), "manual_confirmed"))
                self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (photos[0],)).fetchone()[0], 2)
                before = self.everything()
                self.reopen()
                self.assertEqual(self.everything(), before)
                gone = self.id_of(paths[1])
                self.assertEqual(len(remove_photos(self.connection, self.catalog.root, [gone], files={gone: [str(paths[1])]})["removed"]), 1)
                shown = {row[0] for row in self.connection.execute("SELECT image_path FROM image_lookup_registry")}
                self.assertEqual(shown & {str(path) for path in paths}, {str(paths[0])})
                self.assertEqual(self.stars(paths[0]), (5, None))

    def test_a_record_that_stays_is_called_what_the_library_shows_it_as(self) -> None:
        # A source read a copy of the file last. To delete the photo's file
        # is not to delete that one.
        paths, photos, twin = self.copies_with_one_record(1, (True, False), "stays")
        self.connection.execute("DELETE FROM image_lookup_registry WHERE image_asset_id = ?", (photos[1],))
        remove_photos(self.connection, self.catalog.root, [photos[1]])
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(paths[1])))
        for asset_id, stars in ((photos[0], 2), (twin, 5)):
            set_asset_rating(self.connection, [asset_id], stars)
        self.reopen()
        self.assertEqual((self.id_of(paths[0]), self.stars(paths[0])), (twin, (5, None)))
        self.assertEqual([file["path"] for file in files_of(self.connection, [twin])[twin]], [str(paths[0])])
        self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (photos[0],)).fetchone()[0], 2)

    def split_as_up_to_0_6_3(self, twin: str, path: Path) -> str:
        """The record that version's opening made of this one, for the file at
        `path`: with its stars and flag, but not whose they are."""
        made = stable_asset_id("image", quick_fingerprint(path, mode="head-only"), str(path))
        columns = "asset_type, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json, app_rating, app_flag"
        self.connection.execute(f"INSERT INTO assets (asset_id, canonical_path, {columns}) SELECT ?, ?, {columns} FROM assets WHERE asset_id = ?", (made, str(path), twin))
        self.connection.execute("UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ?", (made, str(path)))
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (made, str(path)))
        self.connection.commit()
        return made

    def test_stars_and_a_flag_that_an_opening_passed_on_are_the_users(self) -> None:
        for had in (None, 2):
            with self.subTest(had=had):
                paths, photos, twin = self.copies_with_one_record(1, (True, True), f"passed on {had}")
                if had:
                    set_asset_rating(self.connection, [photos[0]], had)
                set_asset_rating(self.connection, [twin], 5)
                set_asset_flag(self.connection, [twin], "pick")
                made = self.split_as_up_to_0_6_3(twin, paths[0])
                self.reopen()
                self.assertEqual([self.stars(path) for path in paths], [(5, 1), (5, 1)])
                self.assertEqual([self.id_of(path) for path in paths], [made if had else photos[0], photos[1]])
                if had:  # two ratings: both are there
                    self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (photos[0],)).fetchone()[0], had)
                else:
                    row = self.connection.execute("SELECT rating_origin, flag_origin FROM assets WHERE asset_id = ?", (photos[0],)).fetchone()
                    self.assertEqual(tuple(row), ("user", "user"))

    def test_stars_passed_on_by_an_opening_stand_beside_those_of_the_raw(self) -> None:
        # The source came first: no record but the one it made.
        for passed_on in (True, False):
            with self.subTest(passed_on=passed_on):
                folder = self.root / f"Passed on {passed_on}"
                photo = jpeg(folder / "IMG_0021.JPG", 33)
                raw(folder / "IMG_0021.CR3", f"its RAW {passed_on}")
                self.import_folder(folder)
                self.connection.execute("DELETE FROM raw_pairs")
                self.connection.execute("UPDATE assets SET asset_type = 'raw', app_rating = 5 WHERE asset_id = ?", (self.id_of(photo),))
                if passed_on:
                    set_asset_rating(self.connection, [self.id_of(photo.with_suffix(".CR3"))], 3)
                self.reopen()
                self.assertEqual(self.stars(photo)[0], 5)
                self.assertEqual(self.stars(photo.with_suffix(".CR3"))[0], 3 if passed_on else 5)
                self.assertEqual(self.record(photo)["rating_origin"], "user")

    def test_stars_passed_on_to_a_raw_stand_over_those_its_jpg_came_with(self) -> None:
        # The user gave them, and nobody gave the JPG any: also once the two
        # are shown as one photo later.
        for mode in ("merge", "separate"):
            with self.subTest(mode):
                set_mode(self.connection, mode)
                folder = self.root / f"Came with two {mode}"
                photo = jpeg(folder / "IMG_0022.JPG", 34)
                beside = raw(folder / "IMG_0022.CR3", f"its RAW {mode}")
                self.import_folder(folder)
                self.connection.execute("DELETE FROM raw_pairs")
                self.connection.execute(
                    "UPDATE assets SET asset_type = 'raw', app_rating = 2, metadata_json = json_set(metadata_json, '$.rating', 2) WHERE asset_id = ?", (self.id_of(photo),),
                )
                self.connection.execute("UPDATE assets SET app_rating = 5, app_flag = 1 WHERE asset_id = ?", (self.id_of(beside),))
                self.reopen()
                self.assertEqual(self.stars(beside), (5, 1))
                set_mode(self.connection, "merge")
                self.assertEqual([self.stars(photo), self.stars(beside)], [(5, 1), (5, 1)])
                self.assertEqual(self.record(photo)["rating_origin"], "user")

    def test_stars_that_a_file_of_the_pair_has_are_not_the_users(self) -> None:
        # Both of it have them. What the user gave the second record is no
        # other word than theirs.
        self.import_folder()
        raw_id, photo = self.id_of(self.pair_raw), self.id_of(self.pair_jpg)
        for its in (raw_id, photo):
            with self.subTest(raw=its == raw_id):
                self.connection.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.rating', CASE asset_id WHEN ? THEN 3 END)", (its,))
                self.connection.execute("UPDATE assets SET app_rating = 3, rating_origin = NULL WHERE asset_id IN (?, ?)", (raw_id, photo))
                twin = self.second_record(self.pair_jpg)
                self.connection.execute("UPDATE assets SET metadata_json = json_remove(metadata_json, '$.rating') WHERE asset_id = ?", (twin,))  # no scan reads it
                set_asset_rating(self.connection, [twin], 5)
                self.reopen()
                self.assertEqual((self.id_of(self.pair_jpg), self.stars(self.pair_jpg)[0]), (photo, 5))

    def test_one_of_two_copies_confirmed_by_hand_as_made_from_the_other_stays_so(self) -> None:
        # Where the source read last is the photo's own, the other is where it
        # was when the user confirmed it.
        for at, shown in itertools.product((0, 1), ((False, False), (True, False), (True, True), (False, True))):
            with self.subTest(at=at, shown=shown):
                paths, photos, twin = self.copies_with_one_record(at, shown, f"{at} {shown}")
                self.connection.execute(
                    "UPDATE image_lookup_registry SET candidate_json = json_array(json_object('raw_asset_id', ?, 'path', ?, 'score', 0.9)), score = 0.9 "
                    "WHERE image_path = ?", (twin, str(paths[0]), str(paths[1])),
                )
                self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed' WHERE image_path = ?", (twin, str(paths[1])))
                link_assets(self.connection, twin, self.id_of(paths[1]), "source_of", 0.9, "user")
                self.reopen()
                self.assertEqual([self.holder(path) for path in paths], photos)
                self.assertEqual(self.match_of(paths[1]), (photos[0], "manual_confirmed"))
                links = self.connection.execute("SELECT parent_asset_id, child_asset_id, confirmed_by FROM asset_links WHERE relation_type = 'source_of'")
                self.assertEqual([tuple(row) for row in links], [(photos[0], photos[1], "user")])
                candidates = json.loads(get_registry(self.connection, paths[1])["candidate_json"])
                self.assertEqual([(entry["raw_asset_id"], entry["path"]) for entry in candidates], [(photos[0], str(paths[0]))])
                self.connection.execute("DELETE FROM asset_links")

    def test_dngs_beside_their_jpgs_with_the_two_shown_apart(self) -> None:
        """What a user with 15,379 files did, who got 4,347 photos so far and
        3,023 look-alikes: RAW+JPG pairs not merged, one folder imported and
        added as a RAW source. In either order, and where 0.6.3 had it."""
        set_mode(self.connection, "separate")
        for order in ("import first", "source first"):
            for left_by_an_older_version in (False, True):
                with self.subTest(order, left_by_an_older_version=left_by_an_older_version):
                    folder = self.root / f"{order} {left_by_an_older_version}"
                    shade = 20 * len(folder.name)
                    jpgs = [jpeg(folder / name, shade + at * 9) for at, name in enumerate(("IMG_0001.JPG", "IMG_0002.JPG"))]
                    raws = [raw(folder / name, f"{folder.name} {name}") for name in ("IMG_0001.DNG", "IMG_0003.DNG")]
                    if order == "import first":
                        self.import_folder(folder)
                        set_asset_rating(self.connection, [self.id_of(jpgs[0])], 5)
                        if left_by_an_older_version:
                            shown = [self.second_record(path) for path in jpgs]
                        else:
                            self.add_source(folder, library=(folder,))
                    else:
                        self.add_source(folder, library=())
                        if left_by_an_older_version:
                            # The JPGs came in as the source's RAWs, and the RAWs not at all.
                            shown = [self.holder(path) for path in jpgs]
                            self.connection.executemany(
                                "INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version) VALUES (?, ?, 'unmatched', 0, 'x')",
                                [(str(path), raw_id) for path, raw_id in zip(jpgs, shown, strict=True)],
                            )
                        else:
                            self.import_folder(folder)
                        set_asset_rating(self.connection, [self.id_of(jpgs[0])], 5)
                    if left_by_an_older_version:
                        self.look_alikes({shown[0]: "pair", self.holder(raws[0]): "pair"})
                        self.assertGreater(count_summary_views(self.connection)["lookalike_count"], 0)
                        self.reopen()
                    self.assertEqual(count_summary_views(self.connection)["lookalike_count"], 0)
                    self.import_folder(folder)  # brings in the RAWs that were left out
                    self.assert_one_record_a_file([*jpgs, *raws])
                    self.assertEqual(self.record(jpgs[0])["app_rating"], 5)
                    self.assertEqual(self.shown(), ["IMG_0001.DNG", "IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.DNG"])
                    self.add_source(folder, library=(folder,))
                    self.assert_one_record_a_file([*jpgs, *raws])
                    self.assertEqual(self.match_of(jpgs[0])[0], self.id_of(raws[0]))
                    self.assertEqual(count_summary_views(self.connection)["lookalike_count"], 0)
                    remove_photos(self.connection, self.catalog.root, [self.id_of(path) for path in (*jpgs, *raws)])

    def reopen(self) -> None:
        """The App opens it."""
        self.connection.commit()
        with redirect_stdout(StringIO()):
            self.assertEqual(cli.main(["split-shared-assets", "--catalog", str(self.catalog.root)]), 0)

    def look_alikes(self, groups: dict[str, str | None]) -> None:
        for asset_id, group in groups.items():
            self.connection.execute(
                "INSERT OR REPLACE INTO asset_visual (asset_id, phash, hash_version, dup_group, embedding, embedding_model) VALUES (?, 1, 'x', ?, x'0000', 'mac')",
                (asset_id, group),
            )
        self.connection.commit()

    def test_what_was_given_to_the_photos_is_back(self) -> None:
        self.import_folder()
        ids = {path: self.id_of(path) for path in self.files}
        jpg, lone = ids[self.pair_jpg], ids[self.lone_jpg]
        set_asset_rating(self.connection, [jpg, ids[self.pair_raw]], 5)
        set_asset_flag(self.connection, [jpg, ids[self.pair_raw]], "pick")
        set_asset_description(self.connection, [jpg], "The harbour at six")
        add_asset_tags(self.connection, [jpg], ["harbour"])
        add_collection_items(self.connection, self.album, [jpg, lone])
        twins = {path: self.second_record(path) for path in (self.pair_jpg, self.lone_jpg)}
        self.look_alikes({twins[self.pair_jpg]: "g1", ids[self.pair_raw]: "g1", ids[self.lone_raw]: "g2", jpg: None})
        self.assertIsNone(self.record(self.pair_jpg)["app_rating"])

        self.reopen()

        self.assertEqual({path: self.id_of(path) for path in self.files}, ids)
        self.assert_one_record_a_file(self.files)
        row = self.record(self.pair_jpg)
        self.assertEqual((row["app_rating"], row["app_flag"], row["user_description"]), (5, 1, "The harbour at six"))
        self.assertEqual(get_asset_tags(self.connection, jpg), ["harbour"])
        self.assertEqual(self.collections_of(jpg), [self.album])
        self.assertEqual(self.collections_of(lone), [self.album])
        self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])
        self.assertEqual(self.sources(), {"IMG_0001.JPG": jpg, "IMG_0002.JPG": lone})
        match = get_registry(self.connection, self.lone_jpg)
        self.assertEqual((match["match_status"], match["raw_asset_id"], match["candidate_json"]), ("unmatched", None, "[]"))
        self.assertEqual(self.count("asset_links"), 0)
        # The RAW that was grouped with the second record is measured again,
        # its feature print kept; a group it has no part in is left alone.
        visual = {row["asset_id"]: (row["phash"], row["dup_group"], row["embedding"]) for row in self.connection.execute("SELECT * FROM asset_visual")}
        self.assertEqual(visual[ids[self.pair_raw]], (None, None, b"\x00\x00"))
        self.assertEqual(visual[ids[self.lone_raw]], (1, "g2", b"\x00\x00"))
        self.assertNotIn(twins[self.pair_jpg], visual)

        before = [tuple(row) for row in self.connection.execute("SELECT * FROM assets ORDER BY asset_id")]
        self.reopen()
        self.assertEqual([tuple(row) for row in self.connection.execute("SELECT * FROM assets ORDER BY asset_id")], before)
        # And the next import finds nothing to do.
        result = self.import_folder()
        self.assertEqual((result["newly_added"], result["already_in_catalog"]), (0, 4))

    def everything(self) -> dict[str, list[tuple]]:
        """All there is in the catalog, but for what the search makes of it."""
        tables = [
            row[0] for row in self.connection.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
            if not row[0].startswith(("search_", "catalog_info"))
        ]
        return {table: sorted((tuple(row) for row in self.connection.execute(f"SELECT * FROM {table}")), key=repr) for table in tables}

    def backup(self) -> Path:
        return self.catalog.db_path.with_name(f"{self.catalog.db_path.name}.before-raw-source-repair.bak")

    def test_what_was_given_to_either_record_is_kept(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        set_asset_flag(self.connection, [jpg], "pick")
        set_asset_description(self.connection, [jpg, lone], "before")
        set_asset_rating(self.connection, [lone], 3)
        add_asset_tags(self.connection, [jpg], ["harbour"])
        add_collection_items(self.connection, self.album, [jpg])
        since = str(create_collection(self.connection, "Since")["collection_id"])
        twin, other = self.second_record(self.pair_jpg), self.second_record(self.lone_jpg)
        set_asset_rating(self.connection, [twin], 2)
        set_asset_rating(self.connection, [other], 3)  # the same again
        add_asset_tags(self.connection, [twin], ["dusk"])
        add_collection_items(self.connection, since, [twin])

        self.reopen()

        row = self.record(self.pair_jpg)
        self.assertEqual((row["asset_id"], row["app_rating"], row["app_flag"], row["user_description"]), (jpg, 2, 1, "before"))
        self.assertEqual(sorted(get_asset_tags(self.connection, jpg)), ["dusk", "harbour"])
        self.assertEqual(self.collections_of(jpg), sorted([self.album, since]))
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (lone, 3))
        # The RAW shown with the JPG goes by the same rating.
        self.assertEqual(self.record(self.pair_raw)["app_rating"], 2)

    def test_a_photo_with_two_different_things_written_on_it_is_left_alone(self) -> None:
        raw_id = "raw_elsewhere"
        ways = {
            "rating": lambda ids: [set_asset_rating(self.connection, [i], n) for i, n in zip(ids, (5, 2), strict=True)],
            "a cleared rating": lambda ids: [set_asset_rating(self.connection, [i], n) for i, n in zip(ids, (5, None), strict=True)],
            "flag": lambda ids: [set_asset_flag(self.connection, [i], f) for i, f in zip(ids, ("pick", "reject"), strict=True)],
            "description": lambda ids: [set_asset_description(self.connection, [i], t) for i, t in zip(ids, ("before", "since"), strict=True)],
            "place": lambda ids: [set_manual_asset_location(self.connection, i, latitude=n, longitude=n) for i, n in zip(ids, (10.0, 20.0), strict=True)],
            "edit": lambda ids: [self.connection.execute(
                "INSERT INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json) VALUES (?, ?, ?, 'edit_source', ?)",
                (f"e{i}", i, i, f'{{"n": "{i}"}}'),
            ) for i in ids],
            "person": lambda ids: [self.faces(i, [name]) for i, name in zip(ids, ("Anna", "Bea"), strict=True)],
            "a person only one has": lambda ids: [self.faces(i, names) for i, names in zip(ids, ([], ["Anna"]), strict=True)],
            "one of two people": lambda ids: [self.faces(i, names) for i, names in zip(ids, (["Anna", "Bea"], ["Anna", "Cleo"]), strict=True)],
            "RAW": lambda ids: [
                link_assets(self.connection, raw_id, ids[0], "not_source_of", 0.0, "user"),
                self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed' WHERE image_asset_id = ?", (raw_id, ids[1])),
            ],
        }
        photos = {way: jpeg(self.root / "Many" / f"Photo {number}.jpg", 100 + number * 7) for number, way in enumerate(ways)}
        self.import_folder(self.trip, *{path.parent for path in photos.values()})
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        self.connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json) "
            "VALUES (?, 'raw', '/x/y.cr3', 'y', 'y', 'y', '.cr3', 'f', 1, 't', '{}')", (raw_id,),
        )
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('y', ?, '/x/y.cr3', 'primary')", (raw_id,))
        records = {way: (self.id_of(path), self.second_record(path)) for way, path in photos.items()}
        for way, write in ways.items():
            write(records[way])
        self.connection.commit()
        before = self.everything()

        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()

        after = self.everything()
        for table, rows in before.items():
            self.assertEqual(after[table], rows, table)
        self.assertFalse(self.backup().exists(), "a copy of the database for nothing")
        # They don't keep the others from it, and the import takes them as they are.
        lone = self.id_of(self.lone_jpg)
        self.second_record(self.lone_jpg)
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual(self.id_of(self.lone_jpg), lone)
        self.import_folder(self.trip, photos["rating"].parent)
        self.assertEqual({way: self.id_of(path) for way, path in photos.items()}, {way: twin for way, (_, twin) in records.items()})

    def test_two_records_that_differed_are_one_once_they_say_the_same(self) -> None:
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [photo], 4)
        add_asset_tags(self.connection, [photo], ["before"])
        twin = self.second_record(self.lone_jpg)
        set_asset_rating(self.connection, [twin], 5)
        add_asset_tags(self.connection, [twin], ["after"])
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.rating_of(twin), self.rating_of(photo)), (twin, 5, 4))
        self.assertEqual(get_asset_tags(self.connection, photo), ["before"])
        set_asset_rating(self.connection, [twin], 4)
        self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.rating_of(photo)), (photo, 4))
        self.assertEqual(sorted(get_asset_tags(self.connection, photo)), ["after", "before"])

    def test_the_library_as_it_was_is_kept_beside_it(self) -> None:
        self.import_folder()
        self.second_record(self.lone_jpg)
        before = self.everything()
        self.reopen()
        self.assertNotEqual(self.everything(), before)
        repaired, self.connection = self.connection, connect(self.backup())
        try:
            self.assertEqual(self.everything(), before)
        finally:
            self.connection.close()
            self.connection = repaired
        upgrades = [self.backup().with_name(f"{self.catalog.db_path.name}.schema{version}.bak") for version in (17, 18)]
        for path in upgrades:
            path.write_bytes(b"")
        self.second_record(self.lone_jpg)
        self.reopen()  # a copy again, and an upgrade's two stay
        self.assertTrue(all(path.exists() for path in upgrades))
        for path in upgrades:
            path.unlink()
        made = self.backup().stat().st_mtime_ns
        self.reopen()  # nothing to do: no new copy
        self.assertEqual(self.backup().stat().st_mtime_ns, made)
        # The next upgrade's own copy is the newer one.
        upgrade = self.backup().with_name(f"{self.catalog.db_path.name}.schema18.bak")
        upgrade.write_bytes(b"")
        self.connection.execute("PRAGMA user_version = 63")  # gone over whole, and no upgrade
        self.connection.commit()
        init_db(self.connection)
        self.assertTrue(self.backup().exists())
        upgrade.unlink()
        self.connection.execute("UPDATE catalog_info SET schema_version = 18")
        self.connection.execute("PRAGMA user_version = 63")
        self.connection.commit()
        init_db(self.connection)
        self.assertEqual((upgrade.exists(), self.backup().exists()), (True, False))

    def test_without_room_for_the_copy_nothing_is_changed(self) -> None:
        self.import_folder()
        self.second_record(self.lone_jpg)
        before = self.everything()
        with patch.object(source_twins, "backup_before_repair", side_effect=OSError("disk full")) as copy, self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
            self.assertEqual(copy.call_count, 1)
        self.assertEqual(self.everything(), before)
        # Nor is it where the disk is full half way: a record that fails for
        # that is no reason to go on with the next one.
        with patch.object(source_twins, "_merge_versions", side_effect=sqlite3.OperationalError("disk full")) as merge, self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
            self.assertEqual(merge.call_count, 1)
        self.assertEqual(self.everything(), before)
        self.reopen()
        self.assert_one_record_a_file(self.files)
        self.assertTrue(self.backup().exists())

    def test_a_disk_that_is_full_is_what_the_log_says(self) -> None:
        self.import_folder()
        self.second_record(self.lone_jpg)
        before = self.everything()

        def full(connection: sqlite3.Connection, *_args: object) -> None:
            connection.execute("ROLLBACK")  # SQLite does that itself when a write finds no room
            raise sqlite3.OperationalError("database or disk is full")

        with patch.object(source_twins, "_merge_versions", full), self.assertLogs(source_twins.log, "WARNING") as said:
            self.reopen()
        self.assertEqual(self.everything(), before)
        self.assertIn("full", said.output[0])

    def test_what_was_written_on_a_raw_stands_though_the_copy_found_no_room(self) -> None:
        # The RAW came in on its own, and its JPG by way of the source: typed
        # 'raw', and no pair.
        for raw_first in (False, True):
            with self.subTest(raw_first=raw_first):
                self.import_folder()
                ids = [self.id_of(path) for path in (self.pair_raw, self.pair_jpg)]
                self.connection.execute("UPDATE assets SET asset_type = 'raw'")
                self.connection.execute("DELETE FROM raw_pairs")
                for asset_id, stars in zip(ids, (5, 1), strict=True):
                    set_asset_rating(self.connection, [asset_id], stars)
                with patch.object(source_twins, "backup_before_repair", side_effect=OSError("disk full")), self.assertLogs(source_twins.log, "WARNING"):
                    self.reopen()
                written = self.pair_raw if raw_first else self.pair_jpg
                (raw(written, "developed again") if raw_first else jpeg(written, 130))
                self.import_folder(written)
                self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_raw, self.pair_jpg)], [5, 1])
                self.assertEqual(self.pairs(), {("IMG_0001.JPG", "IMG_0001.CR3", "split")})
                self.reopen()
                self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_raw, self.pair_jpg)], [5, 1])
                self.connection.execute("DELETE FROM raw_pairs")
                self.connection.commit()

    def test_a_record_that_can_not_be_put_right_leaves_the_others_to_be(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        twin = self.second_record(self.pair_jpg)
        self.second_record(self.lone_jpg)
        give_back = source_twins.give_back

        def broken(connection, twin_id, photos):
            done = give_back(connection, twin_id, photos)
            if twin_id == twin:
                raise sqlite3.IntegrityError("something else")
            return done

        with patch.object(source_twins, "give_back", side_effect=broken), self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual((self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)), (twin, lone))
        self.reopen()
        self.assertEqual(self.id_of(self.pair_jpg), jpg)

    def test_a_face_that_can_not_be_read_leaves_the_others_to_be(self) -> None:
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        self.faces(jpg, [None])
        twin = self.second_record(self.pair_jpg)
        self.faces(twin, [None])
        self.second_record(self.lone_jpg)
        self.connection.execute("UPDATE asset_faces SET bbox_json = '?' WHERE asset_id = ?", (twin,))
        self.connection.commit()
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual((self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)), (twin, lone))
        before = self.everything()
        with self.assertLogs(source_twins.log, "WARNING"), patch.object(source_twins, "backup_before_repair") as copied:
            self.reopen()
        copied.assert_not_called()
        self.assertEqual(self.everything(), before)

    def test_what_is_left_for_another_time_is_left_by_the_rest_of_the_opening_too(self) -> None:
        # Copies that share the second record, one of a photo it can't be
        # given back to, and a version made of it since.
        copy = self.root / "Backup" / "IMG_0002.JPG"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        edit = jpeg(self.root / "Edits" / "a.jpg", 1)
        self.import_folder(self.trip, copy.parent, edit.parent)
        ids = {path: self.id_of(path) for path in (self.lone_jpg, copy)}
        twin = self.second_record(self.lone_jpg)
        self.second_record(copy)
        self.connection.execute("DELETE FROM resource_sets WHERE primary_asset_id = ?", (self.id_of(edit),))
        attach_asset_to_resource_set(self.connection, self.id_of(edit), origin_asset_id=twin, version_kind="derived")
        set_asset_rating(self.connection, [twin], 5)
        add_asset_tags(self.connection, [twin], ["dusk"])
        # And two copies of a JPG that were one record from the start.
        both = [self.root / name / "Both.jpg" for name in ("D1", "D2")]
        for path in both:
            jpeg(path, 222)
        self.add_source(both[0].parent, library=())
        self.import_folder(both[0].parent)
        shared = self.id_of(both[0])
        self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (shared,))
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('d2', ?, ?, 'primary')", (shared, str(both[1])))
        self.connection.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version) VALUES (?, ?, 'unmatched', 0, 'x')", (str(both[1]), shared))
        self.connection.commit()
        before = self.everything()
        with patch.object(source_twins, "backup_before_repair", side_effect=OSError("disk full")), self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
            self.repair_stacks()
        self.assertEqual(self.everything(), before)
        set_asset_rating(self.connection, [ids[copy]], 2)  # said on its first record
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual(len({self.id_of(path) for path in both}), 2)
        # That one stays, with the version. The other has its photo back.
        self.assertEqual({path: self.id_of(path) for path in ids}, {self.lone_jpg: ids[self.lone_jpg], copy: twin})
        before = self.everything()
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.repair_stacks()
        self.assertEqual(self.everything(), before)
        set_asset_rating(self.connection, [ids[copy]], 5)
        self.reopen()
        self.repair_stacks()
        self.assertEqual({path: self.id_of(path) for path in ids}, ids)
        self.assertEqual([self.record(path)["app_rating"] for path in ids], [5, 5])
        self.assertEqual(get_resource_set_for_asset(self.connection, self.id_of(edit))["parent_asset_id"], ids[copy])

    def repair_stacks(self) -> None:
        """The App's second command of a catalog it opens."""
        with redirect_stdout(StringIO()):
            self.assertEqual(cli.main(["repair-resource-sets", "--catalog", str(self.catalog.root)]), 0)

    def test_a_copy_only_the_source_has_keeps_the_second_record(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        twins = [self.second_record(path) for path in (self.pair_jpg, self.lone_jpg)]
        ids_of_raw = self.id_of(self.pair_raw)
        set_asset_rating(self.connection, [twins[0]], 5)
        add_asset_tags(self.connection, [twins[0]], ["dusk"])
        # The scan went on to a copy of it: the same bytes are one record.
        copy = self.root / "NAS" / "copy.jpg"
        copy.parent.mkdir()
        copy.write_bytes(self.pair_jpg.read_bytes())
        # Of the other one too, and of both one that is gone since.
        more = {twin: [copy.with_name(f"{place} {index}.jpg") for place in ("there", "gone")] for index, twin in enumerate(twins)}
        for twin, (there, gone) in more.items():
            there.write_bytes(copy.read_bytes())
            for path in (there, gone):
                self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES (?, ?, ?, 'primary')", (path.name, twin, str(path)))
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('copy', ?, ?, 'primary')", (twins[0], str(copy)))
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(copy), twins[0]))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copy), twins[0]))
        # An export is matched to it, and it was hashed while it was shown.
        export = jpeg(self.root / "Exports" / "copy-2.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, twins[0])
        self.look_alikes({twins[0]: "g1", ids_of_raw: "g1"})
        self.connection.execute("INSERT OR REPLACE INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', 'previews/t.jpg', 1, 1, 'stale')", (twins[0], twins[0]))
        self.connection.commit()
        matched = get_registry(self.connection, export)
        self.reopen()
        self.assertEqual(dict(get_registry(self.connection, export)), dict(matched))
        self.assertEqual(self.connection.execute("SELECT parent_asset_id, relation_type FROM asset_links WHERE child_asset_id = ?", (self.id_of(export),)).fetchone()[:], (twins[0], "source_of"))
        for table in ("preview_entries", "asset_visual"):
            self.assertIsNone(self.connection.execute(f"SELECT 1 FROM {table} WHERE asset_id = ?", (twins[0],)).fetchone(), table)
        own = get_registry(self.connection, self.pair_jpg)
        self.assertEqual((own["raw_asset_id"], own["match_status"], own["candidate_json"]), (None, "unmatched", "[]"))
        self.assertEqual((self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)), (jpg, lone))
        self.assertEqual((self.record(self.pair_jpg)["app_rating"], get_asset_tags(self.connection, jpg)), (5, ["dusk"]))
        self.assertEqual(self.sources(), {"copy.jpg": twins[0], "IMG_0001.JPG": jpg, "IMG_0002.JPG": lone})
        self.assertEqual(self.holder(copy), twins[0])
        self.assertEqual([[self.holder(path) for path in paths] for paths in more.values()], [[twins[0], None], [lone, None]])
        for there, _gone in more.values():
            there.unlink()
        row = self.connection.execute("SELECT stem, asset_type, app_rating, rating_origin FROM assets WHERE asset_id = ?", (twins[0],)).fetchone()
        self.assertEqual(tuple(row), ("copy", "raw", None, None))
        self.assertEqual(get_asset_tags(self.connection, twins[0]), [])
        self.assertEqual(self.shown(), ["IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3", "copy-2.jpg"])
        before = self.everything()
        self.add_source(copy.parent, library=())
        self.assertEqual(self.sources(), {"copy.jpg": twins[0], "IMG_0001.JPG": jpg, "IMG_0002.JPG": lone})
        self.reopen()
        self.assertEqual(self.everything()["image_lookup_registry"], before["image_lookup_registry"])

    def test_other_commands_do_not_wait_for_it(self) -> None:
        self.import_folder()
        twin = self.second_record(self.lone_jpg)
        pair = source_twins._pair
        other = connect(self.catalog.db_path)
        self.addCleanup(other.close)
        other.execute("PRAGMA busy_timeout=0")

        def meanwhile(connection, photo_ids):
            init_db(other)
            self.assertEqual(other.execute("SELECT image_asset_id FROM image_lookup_registry WHERE image_path = ?", (str(self.lone_jpg),)).fetchone()[0], twin)
            pair(connection, photo_ids)

        with patch.object(source_twins, "_pair", side_effect=meanwhile) as asked:
            self.reopen()
            # Another one that had seen something to do, and waited for this one.
            nothing = source_twins._plan(other)
            self.assertTrue(nothing.is_empty())
            due = nothing._replace(itself=[twin])
            with patch.object(source_twins, "_plan", side_effect=[due, nothing]), patch.object(source_twins, "backup_before_repair") as copied:
                source_twins.repair(other)
            copied.assert_not_called()
            self.assertFalse(other.in_transaction)
            # And the next opening finds nothing either.
            self.reopen()
        self.assertEqual(asked.call_count, 1)
        self.assert_one_record_a_file(self.files)

    def test_two_that_open_it_at_once_put_it_right_once(self) -> None:
        self.import_folder()
        ids = {path: self.id_of(path) for path in self.files}
        for path in (self.pair_jpg, self.lone_jpg):
            set_asset_rating(self.connection, [ids[path]], 4)
            self.second_record(path)
        # Each starts when both have seen what there is to do.
        script = (
            "import sys, time\n"
            "from pathlib import Path\n"
            "from media_workspace import cli\n"
            "from media_workspace.db import source_twins\n"
            "plan, seen = source_twins._plan, []\n"
            "def both(connection):\n"
            "    found = plan(connection)\n"
            "    if not seen:\n"
            "        seen.append(found.is_empty())\n"
            "        Path(sys.argv[2], sys.argv[3]).touch()\n"
            "        until = time.monotonic() + 30\n"
            "        while len(list(Path(sys.argv[2]).iterdir())) < 2 and time.monotonic() < until: time.sleep(0.01)\n"
            "    return found\n"
            "source_twins._plan = both\n"
            "cli.main(['split-shared-assets', '--catalog', sys.argv[1]])\n"
            "print('empty' if seen[0] else 'found')\n"
        )
        seen = self.root / "seen"
        seen.mkdir()
        opened = [
            subprocess.Popen(
                [sys.executable, "-c", script, str(self.catalog.root), str(seen), name],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            ) for name in "ab"
        ]
        said = [process.communicate(timeout=60) for process in opened]
        self.assertEqual([process.returncode for process in opened], [0, 0], said)
        self.assertEqual([out.strip().splitlines()[-1] for out, _ in said], ["found", "found"])
        self.assertNotIn("another time", said[0][1] + said[1][1])
        self.assertEqual({path: self.id_of(path) for path in self.files}, ids)
        self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_jpg, self.lone_jpg)], [4, 4])
        self.assert_one_record_a_file(self.files)
        # The copy is of the library as it was, not as the first one left it.
        kept = connect(self.backup())
        self.addCleanup(kept.close)
        self.assertEqual(kept.execute("SELECT COUNT(*) FROM assets WHERE asset_type = 'raw' AND extension = '.jpg'").fetchone()[0], 2)

    def test_killed_half_way_it_has_not_happened_and_the_next_start_does_it(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [jpg, lone], 4)
        twins = [self.second_record(path) for path in (self.pair_jpg, self.lone_jpg)]
        previews = {name: self.catalog.root / "previews" / f"{name}.jpg" for name in ("first", "since")}
        previews["first"].parent.mkdir(exist_ok=True)
        self.connection.execute("DELETE FROM preview_entries")
        for name, ids in (("first", [jpg, lone]), ("since", twins)):
            previews[name].write_bytes(b"x")
            for asset_id in ids:
                self.connection.execute(
                    "INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', ?, 1, 1, 'ready')",
                    (asset_id, asset_id, f"previews/{name}.jpg"),
                )
        self.connection.commit()
        before = self.everything()
        for stop in ("name_after_path", "_forget_self_matches", "_pair"):
            script = (
                "import os, sys\n"
                "from pathlib import Path\n"
                "from media_workspace.db import connect, init_db, source_twins\n"
                f"source_twins.{stop} = lambda *_: os._exit(9)\n"
                "connection = connect(Path(sys.argv[1]))\n"
                "give_back = source_twins.give_back\n"
                "done = []\n"
                "def one(connection, twin_id, photos):\n"
                "    if done and sys.argv[2] == 'name_after_path': os._exit(9)\n"
                "    done.append(twin_id)\n"
                "    return give_back(connection, twin_id, photos)\n"
                "source_twins.give_back = one\n"
                "init_db(connection)\n"
                "source_twins.repair(connection)\n"
            )
            killed = subprocess.run([sys.executable, "-c", script, str(self.catalog.db_path), stop], capture_output=True, text=True, check=False)
            self.assertEqual(killed.returncode, 9, killed.stderr)
            self.assertEqual(self.everything(), before, stop)
            self.assertTrue(all(preview.exists() for preview in previews.values()))
        self.reopen()
        # Each photo has its own thumbnail; the second record's is gone.
        self.assertEqual({name: preview.exists() for name, preview in previews.items()}, {"first": True, "since": False})
        self.assertEqual([self.id_of(path) for path in (self.pair_jpg, self.lone_jpg)], [jpg, lone])
        self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_jpg, self.lone_jpg)], [4, 4])
        self.assert_one_record_a_file(self.files)

    def test_a_library_that_shows_raws_and_jpgs_apart_still_does(self) -> None:
        self.import_folder()
        set_mode(self.connection, "separate")
        jpg, raw_id, lone = self.id_of(self.pair_jpg), self.id_of(self.pair_raw), self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [jpg], 5)
        set_asset_rating(self.connection, [raw_id], 1)
        add_collection_items(self.connection, self.album, [raw_id])
        twin = self.second_record(self.pair_jpg)
        self.connection.execute("UPDATE raw_pairs SET image_asset_id = ?", (twin,))
        self.connection.commit()
        self.reopen()
        self.assertEqual(self.shown(), ["IMG_0001.CR3", "IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])
        self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_jpg, self.pair_raw)], [5, 1])
        self.assertEqual((self.collections_of(raw_id), self.collections_of(jpg)), ([self.album], []))
        self.assertEqual([tuple(row) for row in self.connection.execute("SELECT image_asset_id, raw_asset_id, state FROM raw_pairs")], [(jpg, raw_id, "paired")])
        self.assertEqual(self.id_of(self.lone_jpg), lone)

    def pairs(self) -> set[tuple[str, str, str]]:
        """(JPG, RAW, state), by file."""
        return {(Path(row[0]).name, Path(row[1]).name, row[2]) for row in self.connection.execute(
            "SELECT image.canonical_path, raw.canonical_path, state FROM raw_pairs "
            "JOIN assets AS image ON image.asset_id = image_asset_id JOIN assets AS raw ON raw.asset_id = raw_asset_id"
        )}

    def test_a_raw_and_its_jpg_that_say_different_things_stay_two_photos(self) -> None:
        ways = {
            "rating": lambda ids: [set_asset_rating(self.connection, [i], n) for i, n in zip(ids, (5, 1), strict=True)],
            "place": lambda ids: [set_manual_asset_location(self.connection, i, latitude=n, longitude=n) for i, n in zip(ids, (10.0, 20.0), strict=True)],
            "on-the-raw": lambda ids: set_asset_locations(self.connection, [ids[1]], place_id=KYOTO),
        }
        files = {way: (jpeg(self.trip / f"{way}.JPG", 100 + len(way)), raw(self.trip / f"{way}.CR3")) for way in ways}
        self.import_folder()
        for mode in ("merge", "separate"):
            with self.subTest(mode):
                set_mode(self.connection, mode)
                for way, write in ways.items():
                    write([self.id_of(path) for path in files[way]])
                set_asset_rating(self.connection, [self.id_of(self.pair_jpg), self.id_of(self.pair_raw)], 4)
                self.connection.execute("DELETE FROM raw_pairs")
                self.connection.execute("UPDATE assets SET asset_type = 'raw'")
                self.connection.commit()
                self.reopen()
                # Nor does an import, or the other way to show them, make one of them.
                self.import_folder()
                set_mode(self.connection, "merge")
                self.assertEqual([self.record(path)["app_rating"] for path in files["rating"]], [5, 1])
                self.assertEqual(self.pairs(), {
                    ("rating.JPG", "rating.CR3", "split"), ("place.JPG", "place.CR3", "split"),
                    ("on-the-raw.JPG", "on-the-raw.CR3", "paired"), ("IMG_0001.JPG", "IMG_0001.CR3", "paired"),
                })
                self.assertEqual(self.record(self.pair_raw)["app_rating"], 4)
                # A place only the RAW has is the photo's, name and all.
                places = [tuple(self.connection.execute(
                    "SELECT source, place_id, precision_level, country_code, locality, latitude, min_latitude FROM asset_locations WHERE asset_id = ?", (self.id_of(path),),
                ).fetchone()) for path in files["on-the-raw"]]
                self.assertEqual(places[0], places[1])
                self.assertEqual(places[0][:2], ("manual", KYOTO))

    def test_so_do_those_of_a_photo_that_is_left_as_it_is_and_of_copies(self) -> None:
        backup = self.root / "Backup"
        copy, copied_raw = backup / "IMG_0002.JPG", raw(backup / "IMG_0002.CR3", "b")
        copy.write_bytes(self.lone_jpg.read_bytes())
        beside = raw(self.trip / "IMG_0002.CR3", "a")
        self.import_folder(self.trip, backup)
        self.connection.execute("DELETE FROM raw_pairs")
        # Recorded twice, with different ratings; its RAW says a third thing.
        set_asset_rating(self.connection, [self.id_of(self.pair_jpg)], 4)
        twin = self.second_record(self.pair_jpg)
        set_asset_rating(self.connection, [twin], 5)
        set_asset_rating(self.connection, [self.id_of(self.pair_raw)], 1)
        # Two copies of a JPG that were one record from the start.
        shared, gone = self.id_of(self.lone_jpg), self.id_of(copy)
        self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (shared,))
        self.connection.execute("UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ?", (shared, str(copy)))
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (shared, str(copy)))
        for table, column in (("resource_set_items", "asset_id"), ("preview_entries", "asset_id"), ("resource_sets", "primary_asset_id"), ("assets", "asset_id")):
            self.connection.execute(f"DELETE FROM {table} WHERE {column} = ?", (gone,))
        set_asset_rating(self.connection, [shared], 3)
        set_asset_rating(self.connection, [self.id_of(copied_raw)], 2)
        self.connection.commit()
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.import_folder(self.trip, backup)
        self.assertEqual([self.record(path)["app_rating"] for path in (self.pair_jpg, self.pair_raw)], [5, 1])
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, beside, copy, copied_raw)], [3, 3, 3, 2])
        self.assertEqual(self.connection.execute("SELECT COUNT(*), SUM(state = 'split') FROM raw_pairs").fetchone()[:], (3, 2))

    def test_a_raw_that_comes_to_a_photo_left_recorded_twice_keeps_its_rating(self) -> None:
        elsewhere = raw(self.root / "Elsewhere" / "IMG_0002.CR3", "b")
        self.import_folder(self.trip, elsewhere.parent)
        twin = self.second_record(self.lone_jpg)
        raw_id = self.id_of(elsewhere)
        for asset_id, stars in ((self.id_of(self.lone_jpg), 5), (raw_id, 1)):
            set_asset_rating(self.connection, [asset_id], stars)
        photo = self.connection.execute("SELECT asset_id FROM assets WHERE canonical_path = ? AND asset_id != ?", (str(self.lone_jpg), twin)).fetchone()[0]
        set_asset_rating(self.connection, [photo], 4)
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        beside = self.trip / elsewhere.name
        elsewhere.rename(beside)
        self.assertEqual(relink_asset(self.connection, raw_id, beside)["status"], "relinked")
        self.import_folder()
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, beside)], [5, 1])
        self.assertIn(("IMG_0002.JPG", "IMG_0002.CR3", "split"), self.pairs())

    def test_a_raw_the_user_confirmed_stays_and_one_ruled_out_stays_out(self) -> None:
        nas = self.root / "NAS"
        for name in ("IMG_0001.CR3", "IMG_0002.CR3"):
            raw(nas / name, f"nas {name}")
        self.import_folder()
        self.add_source(nas, library=())
        nas_raw = {name: self.holder(nas / name) for name in ("IMG_0001.CR3", "IMG_0002.CR3")}
        confirm_match(self.connection, self.pair_jpg, nas_raw["IMG_0001.CR3"])
        lone = self.id_of(self.lone_jpg)
        link_assets(self.connection, nas_raw["IMG_0002.CR3"], lone, "not_source_of", 0.0, "user")
        twins = [self.second_record(path) for path in (self.pair_jpg, self.lone_jpg)]
        for path, twin, name, state in ((self.pair_jpg, twins[0], "IMG_0001.CR3", "manual_confirmed"), (self.lone_jpg, twins[1], "IMG_0002.CR3", "auto_bound")):
            self.connection.execute(
                "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = ?, candidate_json = json_array(json_object('raw_asset_id', ?), json_object('raw_asset_id', ?)) WHERE image_path = ?",
                (nas_raw[name], state, twin, nas_raw[name], str(path)),
            )
            link_assets(self.connection, nas_raw[name], twin, "source_of", 0.9, "system")
        self.connection.commit()
        self.reopen()
        confirmed, ruled_out = (get_registry(self.connection, path) for path in (self.pair_jpg, self.lone_jpg))
        self.assertEqual((confirmed["raw_asset_id"], confirmed["match_status"]), (nas_raw["IMG_0001.CR3"], "manual_confirmed"))
        self.assertEqual((ruled_out["raw_asset_id"], ruled_out["match_status"], ruled_out["candidate_json"]), (None, "unmatched", "[]"))
        self.assertEqual(
            [tuple(row) for row in self.connection.execute("SELECT parent_asset_id, relation_type FROM asset_links WHERE child_asset_id = ?", (lone,))],
            [(nas_raw["IMG_0002.CR3"], "not_source_of")],
        )

    def test_versions_and_links_made_since_follow_the_photo(self) -> None:
        self.import_folder()
        edits = self.root / "Edits"
        first, second, match = (jpeg(edits / name, shade) for name, shade in (("a.jpg", 1), ("b.jpg", 2), ("c.jpg", 3)))
        self.import_folder(edits)
        jpg = self.id_of(self.lone_jpg)
        for path in (first, second):
            self.connection.execute("DELETE FROM resource_sets WHERE primary_asset_id = ?", (self.id_of(path),))
        attach_asset_to_resource_set(self.connection, self.id_of(first), origin_asset_id=jpg, version_kind="derived")
        twin = self.second_record(self.lone_jpg)
        attach_asset_to_resource_set(self.connection, self.id_of(second), origin_asset_id=twin, version_kind="derived")
        link_assets(self.connection, self.id_of(second), twin, "edit_source", 1.0, "user", {"doc": {"sources": {"src": {"assetId": twin}, "other": {"assetId": "raw_y"}}}})
        self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed' WHERE image_path = ?", (twin, str(match)))
        link_assets(self.connection, twin, self.id_of(match), "source_of", 1.0, "user")
        # A linked catalog's last sync, which goes by what it says of the photo.
        self.connection.execute("INSERT INTO catalog_sources (source_id, path, kind, identity, revision, signature, albums_json, linked) VALUES ('s', '/x', 'lightroom', '', '', '', '{}', 1)")
        self.connection.execute("INSERT INTO catalog_source_items (source_id, file_key, asset_id, data_json) VALUES ('s', 'k', ?, ?)", (twin, json.dumps({"asset": twin})))
        for collection, source in (("mine", None), ("theirs", "s")):
            collection = str(create_collection(self.connection, collection)["collection_id"])
            for asset_id, by in ((jpg, "s"), (twin, source)):
                self.connection.execute("INSERT INTO collection_items (collection_id, asset_id, catalog_source) VALUES (?, ?, ?)", (collection, asset_id, by))
        self.connection.commit()

        self.reopen()

        stack = get_resource_set_for_asset(self.connection, jpg)["set_id"]
        self.assertEqual(
            {str(row["asset_id"]): (row["set_id"], row["role"], row["parent_asset_id"]) for row in self.connection.execute("SELECT * FROM resource_set_items WHERE set_id = ?", (stack,))},
            {jpg: (stack, "primary", None), self.id_of(first): (stack, "version", jpg), self.id_of(second): (stack, "version", jpg)},
        )
        self.assertEqual(get_registry(self.connection, match)["raw_asset_id"], jpg)
        self.assertEqual(
            sorted((row["parent_asset_id"], row["child_asset_id"], row["relation_type"]) for row in self.connection.execute("SELECT * FROM asset_links")),
            sorted([(jpg, self.id_of(match), "source_of"), (self.id_of(second), jpg, "edit_source")]),
        )
        recipe = self.connection.execute("SELECT recipe_json FROM asset_links WHERE relation_type = 'edit_source'").fetchone()[0]
        self.assertEqual(json.loads(recipe)["doc"]["sources"], {"src": {"assetId": jpg}, "other": {"assetId": "raw_y"}})
        item = self.connection.execute("SELECT asset_id, data_json FROM catalog_source_items").fetchone()
        self.assertEqual((item["asset_id"], json.loads(item["data_json"])), (jpg, {"asset": jpg}))
        self.assertEqual(
            [tuple(row) for row in self.connection.execute(
                "SELECT name, catalog_source FROM collection_items JOIN collections USING (collection_id) WHERE asset_id = ? ORDER BY name", (jpg,),
            )], [("mine", None), ("theirs", "s")],
        )
        # A link's own id is made of the two it links: saying one again is that one.
        for row in self.connection.execute("SELECT * FROM asset_links").fetchall():
            self.assertEqual(row["link_id"], link_id(row["parent_asset_id"], row["child_asset_id"], row["relation_type"]))
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM resource_sets AS s WHERE NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.set_id = s.set_id)").fetchone()[0], 0)
        self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def faces(self, asset_id: str, names: list[str | None], *, state: str = "confirmed") -> list[str]:
        """Faces of this photo, side by side, each in the group of its name, by the indexing."""
        found = replace_asset_faces(
            self.connection, asset_id=asset_id, model_id="m", model_version="1", input_hash="h",
            faces=[{
                "bounding_box": [0.05 + 0.3 * place, 0.1, 0.25, 0.5], "landmarks": [0.2] * 10, "quality": "standard",
                "confidence": 0.9, "embedding": [1.0] + [0.0] * 511,
            } for place in range(len(names))],
        )
        for face, name in zip(found, names, strict=True):
            if name is None:
                continue
            self.connection.execute(
                "INSERT OR IGNORE INTO person_groups (group_id, model_id, model_version, name, state) VALUES (?, 'm', '1', ?, ?)", (name, name, state),
            )
            self.connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES (?, ?)", (name, face["face_id"]))
        self.connection.commit()
        return [str(face["face_id"]) for face in found]

    def test_people_named_and_analysis_run_since_stay(self) -> None:
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        # One photo had been looked at before: one face named then, one since, one never.
        named, guessed, nobody = self.faces(lone, ["Anna", None, None])
        self.connection.execute("INSERT INTO person_groups (group_id, model_id, model_version) VALUES ('guess', 'm', '1')")
        self.connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES ('guess', ?)", (guessed,))
        twin, other = self.second_record(self.pair_jpg), self.second_record(self.lone_jpg)
        found, = self.faces(twin, ["Anna"])
        again, since, _ = self.faces(other, ["Anna", "Bea", None])
        self.connection.execute("UPDATE person_group_faces SET source = 'user_merged' WHERE face_id = ?", (since,))
        for name, cover in (("Anna", again), ("Bea", since)):
            self.connection.execute("UPDATE person_groups SET cover_face_id = ? WHERE group_id = ?", (cover, name))
        for asset_id, caption in ((jpg, "before"), (twin, "since")):
            self.connection.execute("INSERT INTO asset_ai_annotations (asset_id, provider, model, caption) VALUES (?, 'p', 'm', ?)", (asset_id, caption))
        self.connection.execute(
            "INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time) VALUES (?, 'HARBOUR', 'e', 'en', 'f', 1, 't')", (twin,),
        )
        self.connection.commit()

        self.reopen()

        faces = {str(row["face_id"]): (row["asset_id"], row["group_id"]) for row in self.connection.execute(
            "SELECT f.face_id, f.asset_id, g.group_id FROM asset_faces AS f LEFT JOIN person_group_faces AS g ON g.face_id = f.face_id"
        )}
        self.assertEqual(faces, {found: (jpg, "Anna"), named: (lone, "Anna"), guessed: (lone, "Bea"), nobody: (lone, None)})
        covers = dict(self.connection.execute("SELECT group_id, cover_face_id FROM person_groups WHERE name IS NOT NULL").fetchall())
        self.assertEqual(covers, {"Anna": named, "Bea": guessed})
        self.assertEqual(self.connection.execute("SELECT asset_id, caption FROM asset_ai_annotations").fetchall()[0][:], (jpg, "since"))
        self.assertEqual(self.connection.execute("SELECT asset_id FROM asset_local_text").fetchone()[0], jpg)
        self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_the_cover_of_a_person_stays_their_cover(self) -> None:
        # It may have been picked, though who it is was only guessed.
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        for path, other_is_cover in ((self.lone_jpg, False), (self.pair_jpg, True)):
            with self.subTest(other_is_cover=other_is_cover):
                photo = self.id_of(path)
                own, = self.faces(photo, [None])
                twin = self.second_record(path)
                cover, = self.faces(twin, [None])
                for group, face in ((f"was {photo}", own), (f"since {photo}", cover)):
                    self.connection.execute("INSERT INTO person_groups (group_id, model_id, model_version) VALUES (?, 'm', '1')", (group,))
                    self.connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES (?, ?)", (group, face))
                    if face == cover or other_is_cover:
                        self.connection.execute("UPDATE person_groups SET cover_face_id = ? WHERE group_id = ?", (face, group))
                self.connection.commit()
                self.reopen()
                covers = dict(self.connection.execute("SELECT group_id, cover_face_id FROM person_groups WHERE group_id LIKE ?", (f"%{photo}",)).fetchall())
                if other_is_cover:  # two people's: left alone
                    self.assertEqual((self.id_of(path), covers), (twin, {f"was {photo}": own, f"since {photo}": cover}))
                else:
                    self.assertEqual((self.id_of(path), covers), (photo, {f"was {photo}": None, f"since {photo}": own}))

    def test_a_face_that_is_the_cover_of_someone_else_is_left_alone(self) -> None:
        # It may have been picked, on a group nobody named yet.
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        lone = self.id_of(self.lone_jpg)
        own, = self.faces(lone, [None])
        self.connection.execute("INSERT INTO person_groups (group_id, model_id, model_version, cover_face_id) VALUES ('guess', 'm', '1', ?)", (own,))
        self.connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES ('guess', ?)", (own,))
        self.faces(self.second_record(self.lone_jpg), ["Anna"])
        before = self.everything()
        self.reopen()
        self.assertEqual(self.everything(), before)

    def test_a_person_with_a_name_is_someone_also_when_not_confirmed(self) -> None:
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        self.faces(self.id_of(self.lone_jpg), ["Anna"])
        self.faces(self.second_record(self.lone_jpg), ["Bea"], state="candidate")
        before = self.everything()
        self.reopen()
        self.assertEqual(self.everything(), before)

    def test_two_faces_close_together_are_not_one(self) -> None:
        faces = [("person", [0.1, 0.1, 0.5, 0.5]), ("person", [0.15, 0.1, 0.5, 0.5]), ("cat", [0.1, 0.1, 0.5, 0.5])]
        self.assertEqual(sorted(people._in_the_same_place(faces, [faces[1], faces[2]])), [(1, 0), (2, 1)])
        self.assertEqual(people._in_the_same_place(faces[:1], [("person", [0.5, 0.5, 0.4, 0.4])]), [])

    def rewritten(self, path: Path, twin: str, taken: str | None) -> None:
        """The second record is of what is in the file now."""
        Image.new("RGB", (600, 400), (200, 90, 160)).save(path, "JPEG")
        stat = path.stat()
        self.connection.execute(
            "UPDATE assets SET file_size = ?, modified_time = '2027-01-01T00:00:00', metadata_json = json_object('capture_time', ?, 'camera_model', 'X') WHERE asset_id = ?",
            (stat.st_size, taken, twin),
        )
        self.connection.commit()

    def test_another_photo_at_the_path_of_one_taken_out_is_not_that_photo(self) -> None:
        self.import_folder()
        undrawn = jpeg(self.trip / "Undrawn.jpg", 33)
        self.import_folder()
        before = {path: self.id_of(path) for path in (self.pair_jpg, self.lone_jpg, undrawn)}
        set_asset_rating(self.connection, list(before.values()), 5)
        self.connection.execute("UPDATE assets SET metadata_json = json_object('capture_time', '2026-05-01T10:00:00', 'camera_model', 'X') WHERE asset_type = 'image'")
        twins = {path: self.second_record(path) for path in before}
        self.rewritten(self.pair_jpg, twins[self.pair_jpg], "2026-05-02T10:00:00")
        self.rewritten(self.lone_jpg, twins[self.lone_jpg], "2026-05-01T10:00:00")  # saved over, the same shot
        self.rewritten(undrawn, twins[undrawn], "2026-05-01T10:00:00")
        self.connection.execute("DELETE FROM preview_entries WHERE asset_id = ?", (twins[undrawn],))
        self.connection.execute(
            "INSERT OR REPLACE INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES ('u', ?, 'preview', 'previews/u.jpg', 1, 1, 'ready')", (before[undrawn],),
        )
        for asset_id in (before[self.lone_jpg], twins[self.lone_jpg]):
            self.connection.execute("DELETE FROM preview_entries WHERE asset_id = ?", (asset_id,))
            self.connection.execute(
                "INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', ?, 1, 1, 'ready')",
                (asset_id, asset_id, f"previews/{asset_id}.jpg"),
            )
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual((self.id_of(self.pair_jpg), self.record(self.pair_jpg)["app_rating"]), (twins[self.pair_jpg], None))
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (before[self.lone_jpg], 5))
        # Its own thumbnail is drawn again, and the next import reads the file.
        drawn, = self.connection.execute("SELECT relative_path, status FROM preview_entries WHERE asset_id = ?", (before[self.lone_jpg],)).fetchall()
        self.assertEqual(tuple(drawn), (f"previews/{before[self.lone_jpg]}.jpg", "stale"))
        self.assertEqual(self.id_of(undrawn), before[undrawn])
        self.assertEqual({row[0] for row in self.connection.execute("SELECT status FROM preview_entries WHERE asset_id = ?", (before[undrawn],))}, {"stale"})
        self.assertIn(str(self.lone_jpg), self.import_folder()["changed_paths"])
        self.assertEqual(self.record(self.lone_jpg)["file_size"], self.lone_jpg.stat().st_size)

    def test_another_shot_of_the_same_second_is_not_that_photo(self) -> None:
        ways = {
            "shutter": ({"serial": "p:1", "shot_count": 10}, {"serial": "p:1", "shot_count": 11}),
            "moment": ({"subsec": "10"}, {"subsec": "35"}),
            "body": ({"serial": "p:1"}, {"serial": "p:2"}),
            "same": ({"serial": "p:1", "shot_count": 10, "subsec": "10"}, {"serial": "p:1", "shot_count": 10, "subsec": "1"}),
            "old": ({}, {"serial": "p:1", "shot_count": 10}),
            "no camera": ({}, {}),
            "makers": ({}, {}),
            "moment, one size": ({"subsec": "10"}, {"subsec": "35"}),
            "day, one size": ({"subsec": "10"}, {}),
            "day, an older reader": ({"subsec": "10"}, None),
        }
        files = {way: jpeg(self.trip / f"{way}.jpg", 20 + 40 * index) for index, way in enumerate(ways)}
        self.import_folder()
        ids = {way: self.id_of(path) for way, path in files.items()}
        twins = {way: self.second_record(path) for way, path in files.items()}
        for way, both in ways.items():
            self.rewritten(files[way], twins[way], "2026-05-01T10:00:00")
            for asset_id, numbers in zip((ids[way], twins[way]), both, strict=True):
                self.connection.execute(
                    "UPDATE assets SET metadata_json = json_object('capture_time', '2026-05-01T10:00:00', 'camera_model', 'X', 'capture_ids', json(?)) WHERE asset_id = ?",
                    (json.dumps(numbers), asset_id),
                )
        # Put there with the size and the time of the one before.
        for way in ways:
            if way not in ("moment, one size", "day, one size", "day, an older reader"):
                continue
            self.connection.execute("UPDATE assets SET file_size = 9, modified_time = '2027-01-02T00:00:00' WHERE asset_id IN (?, ?)", (ids[way], twins[way]))
            if way.startswith("day"):
                self.connection.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2026-05-09T10:00:00') WHERE asset_id = ?", (twins[way],))
        # Two that say when, but not with what: their size differs. So do the makers of two of one size.
        for way in ("no camera", "makers"):
            for asset_id, maker in ((ids[way], "Canon"), (twins[way], "Nikon")):
                self.connection.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.camera_model', NULL, '$.camera_make', ?) WHERE asset_id = ?", (maker if way == "makers" else None, asset_id))
        self.connection.execute("UPDATE assets SET file_size = 7 WHERE asset_id IN (?, ?)", (ids["makers"], twins["makers"]))
        self.connection.commit()
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual({way for way, path in files.items() if self.id_of(path) == ids[way]}, {"same", "old", "day, an older reader"})

    def test_what_is_read_of_a_file_later_tells_that_it_is_the_photo(self) -> None:
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [photo], 5)
        said = {"capture_time": "2026-05-01T10:00:00", "camera_model": "X", "capture_ids": {"subsec": "10"}, "rating": 3}
        self.connection.execute("UPDATE assets SET metadata_json = json_patch(metadata_json, ?) WHERE asset_id = ?", (json.dumps(said), photo))
        # Written over since, and the source could not read when it was taken.
        self.lone_jpg.write_bytes(jpeg(self.lone_jpg, 200).read_bytes() + b"more")
        stat = self.lone_jpg.stat()
        twin = self.second_record(self.lone_jpg)
        self.connection.execute(
            "UPDATE assets SET file_size = ?, modified_time = ?, metadata_json = json_object('enrichment_status', 'pending', 'capture_ids', NULL) WHERE asset_id = ?",
            (stat.st_size, iso_mtime(self.lone_jpg), twin),
        )
        self.connection.execute("UPDATE raw_metadata_cache SET file_size = ?, modified_time = ?, enrichment_status = 'pending'", (stat.st_size, iso_mtime(self.lone_jpg)))
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual(self.id_of(self.lone_jpg), twin)
        read = scanner.extract_raw_metadata

        def reads(path, **kwargs):
            metadata = read(path, **kwargs)
            for name, value in said.items():
                setattr(metadata, name, value)
            return metadata

        with patch.object(scanner, "extract_raw_metadata", reads):
            enrich_raw_assets(self.connection, workers=1)
        self.assertEqual([self.record(self.lone_jpg)[name] for name in ("asset_type", "app_rating")], ["raw", 3])
        self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5))
        self.assert_one_record_a_file(self.files)

    def test_a_file_written_over_is_left_to_the_import_to_read(self) -> None:
        self.add_source(library=())
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        self.connection.execute("UPDATE assets SET asset_type = 'raw', metadata_json = json_set(metadata_json, '$.enrichment_status', 'pending') WHERE asset_id = ?", (photo,))
        self.connection.execute("UPDATE raw_metadata_cache SET enrichment_status = 'pending'")
        self.lone_jpg.write_bytes(jpeg(self.lone_jpg, 200).read_bytes() + b"more")
        self.connection.commit()
        enrich_raw_assets(self.connection, workers=1)
        self.assertEqual(self.import_folder()["changed_paths"], [str(self.lone_jpg)])

    def test_of_two_that_do_not_say_when_they_were_taken_the_size_tells(self) -> None:
        # The same bytes, kept elsewhere or touched, have another time.
        other = jpeg(self.trip / "Other.jpg", 30)
        flat = self.trip / "Flat.tif"
        Image.new("RGB", (60, 40), (9, 9, 9)).save(flat)
        self.import_folder()
        ids = {path: self.id_of(path) for path in (self.lone_jpg, self.pair_jpg, other, flat)}
        twins = {path: self.second_record(path) for path in ids}
        # One that does say is not the one that doesn't, or says another.
        self.connection.execute("UPDATE assets SET metadata_json = json_object('capture_time', '2026-05-02T10:00:00') WHERE asset_id = ?", (twins[self.pair_jpg],))
        self.connection.execute("UPDATE assets SET modified_time = '2027-01-01T00:00:00' WHERE asset_type = 'raw'")
        self.connection.execute("UPDATE assets SET file_size = file_size + 1 WHERE asset_id = ?", (twins[other],))
        self.connection.commit()
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual({path: self.id_of(path) for path in ids}, {self.lone_jpg: ids[self.lone_jpg], self.pair_jpg: twins[self.pair_jpg], other: twins[other], flat: twins[flat]})

    def test_the_record_the_library_shows_is_the_photo(self) -> None:
        # A source was read after the file was edited: the second record has
        # the file, and the library shows the first one still.
        self.import_folder()
        ids = {path: self.id_of(path) for path in (self.lone_jpg, self.pair_jpg)}
        set_asset_rating(self.connection, list(ids.values()), 4)
        twins = {}
        for path in ids:
            twins[path] = self.second_record(path, register=False)
            self.rewritten(path, twins[path], "2026-05-01T10:00:00")
        # One of them was shown for a while, and was given something else.
        set_asset_rating(self.connection, [twins[self.pair_jpg]], 2)
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual(self.holder(self.lone_jpg), ids[self.lone_jpg])
        self.assertIsNone(self.connection.execute("SELECT 1 FROM assets WHERE asset_id = ?", (twins[self.lone_jpg],)).fetchone())
        # Left as it is, and the import goes on with what is shown.
        self.assertEqual(self.holder(self.pair_jpg), twins[self.pair_jpg])
        self.connection.execute("UPDATE assets SET file_size = 1")
        self.import_folder()
        self.assertEqual({path: (self.id_of(path), self.record(path)["app_rating"]) for path in ids}, {path: (i, 4) for path, i in ids.items()})

    def test_a_photo_an_older_version_matched_to_itself_is_not(self) -> None:
        # Put right, and then read as a source by 0.6.3 again.
        self.import_folder()
        self.add_source(library=())
        lone = self.id_of(self.lone_jpg)
        self.reopen()
        self.connection.execute(
            "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'pending_confirmation', "
            "candidate_json = json_array(json_object('raw_asset_id', ?)) WHERE image_asset_id = ?", (lone, lone, lone),
        )
        link_assets(self.connection, lone, lone, "source_of", 0.9, "system")
        self.reopen()
        match = get_registry(self.connection, self.lone_jpg)
        self.assertEqual((match["match_status"], match["raw_asset_id"], match["candidate_json"]), ("unmatched", None, "[]"))
        self.assertEqual(self.count("asset_links"), 0)

    def test_a_photo_whose_file_went_with_its_second_record_has_it_back(self) -> None:
        # The source was removed again in 0.6.3, and the record with it.
        self.import_folder()
        lone = self.id_of(self.lone_jpg)
        twin = self.second_record(self.lone_jpg, register=False)
        for table, column in (("raw_metadata_cache", "raw_asset_id"), ("asset_files", "asset_id"), ("assets", "asset_id")):
            self.connection.execute(f"DELETE FROM {table} WHERE {column} = ?", (twin,))
        self.reopen()
        self.assertEqual(self.holder(self.lone_jpg), lone)
        self.assert_one_record_a_file(self.files)

    def test_a_photo_taken_out_of_the_library_is_not_brought_up_by_a_source(self) -> None:
        # Its second record was removed in 0.6.3, and left the first. A source
        # reads the file again.
        self.import_folder()
        lone = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [lone], 5)
        delete_image_asset_from_catalog(self.connection, self.catalog.root, self.second_record(self.lone_jpg))
        self.add_source(library=())
        before = self.everything()
        self.assertNotEqual(self.holder(self.lone_jpg), lone)
        self.reopen()
        self.assertEqual(self.everything(), before)

    LEFT_BEHIND = ("a photo", "a photo written on", "a second record written on", "a second record with faces", "a second record with its rating cleared", "a second record with its flag cleared", "a second record with a tag")

    def left_behind(self, what: str) -> tuple[Path, str]:
        """A JPG that 0.6.3 took out of the library together with the RAW it
        was matched to: its record is still there. One more is a photo of the
        same bytes."""
        copy = self.root / what / "IMG_0002.JPG"
        before = copy.with_name("Harbour.JPG")
        copy.parent.mkdir()
        before.write_bytes(self.lone_jpg.read_bytes())
        self.import_folder(self.trip, copy.parent)
        set_asset_rating(self.connection, [self.id_of(self.lone_jpg)], 5)
        before.rename(copy)
        left = self.id_of(before)
        relink_asset(self.connection, left, copy)
        if "second" in what:
            left = self.second_record(copy)
        if "written" in what:
            set_asset_rating(self.connection, [left], 2)
            set_asset_description(self.connection, [left], "Two")
        if "rating cleared" in what:
            for rating in (3, None):
                set_asset_rating(self.connection, [left], rating)
        if "flag cleared" in what:
            for flag in ("pick", "none"):
                set_asset_flag(self.connection, [left], flag)
        if "tag" in what:
            add_asset_tags(self.connection, [left], ["harbour"])
        if "faces" in what:
            upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
            self.faces(left, ["Anna"])
        self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(copy),))
        self.connection.commit()
        # Nothing else has to name it.
        self.connection.execute("DELETE FROM resource_set_items WHERE asset_id = ?", (left,))
        self.connection.execute("DELETE FROM resource_sets WHERE primary_asset_id = ?", (left,))
        self.connection.commit()
        return copy, left

    def assert_as_it_was(self, what: str, copy: Path, left: str) -> None:
        row = self.record(copy)
        self.assertEqual((row["asset_id"], row["app_rating"], row["user_description"]), (left, 2, "Two") if "written" in what else (left, None, None))
        origins = ("user" if "rating" in what or "written" in what else None, "user" if "flag" in what else None)
        self.assertEqual((row["rating_origin"], row["flag_origin"]), origins)
        self.assertEqual(get_asset_tags(self.connection, left), ["harbour"] if "tag" in what else [])
        faces = self.connection.execute("SELECT COUNT(*) FROM asset_faces WHERE asset_id = ?", (left,)).fetchone()[0]
        self.assertEqual(faces, 1 if "faces" in what else 0)

    def test_a_photo_that_moved_does_not_take_over_one_left_behind(self) -> None:
        for what in self.LEFT_BEHIND:
            with self.subTest(what):
                copy, left = self.left_behind(what)
                moved = self.id_of(self.lone_jpg)
                was = self.lone_jpg.read_bytes()
                self.lone_jpg.unlink()
                self.import_folder(copy.parent)
                self.assert_as_it_was(what, copy, left)
                self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (moved, 5))
                self.lone_jpg.write_bytes(was)
                remove_photos(self.connection, self.catalog.root, [left])

    def test_a_source_removed_leaves_a_photo_left_behind(self) -> None:
        for what in self.LEFT_BEHIND:
            with self.subTest(what):
                copy, left = self.left_behind(what)
                self.add_source(copy.parent, library=())
                remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
                self.assertNotIn(str(copy), [row[0] for row in self.connection.execute("SELECT path FROM raw_metadata_cache")])
                self.import_folder(copy.parent)
                self.assert_as_it_was(what, copy, left)
                remove_photos(self.connection, self.catalog.root, [left])

    def test_of_another_camera_is_another_picture_whatever_its_size(self) -> None:
        for one, other, same in (
            (("Canon", "EOS R6"), ("NIKON CORPORATION", "NIKON D7500"), False), (("", "EOS R6"), (None, "EOS R5"), False),
            (("Canon", "Canon EOS R"), ("Canon", "Canon EOS R5"), False), (("", "EOS R"), ("", "Canon EOS R5"), False),
            (("Canon", "EOS R6"), ("Canon Inc.", "Canon EOS R6"), True), (("Canon", None), (None, "EOS R6"), True),
        ):
            with self.subTest(one=one, other=other):
                path = jpeg(self.root / f"{one}{other}" / "IMG_0009.JPG", 33)
                self.import_folder(path.parent)
                photo = self.id_of(path)
                set_asset_rating(self.connection, [photo], 5)
                twin = self.second_record(path, f"raw_{one}{other}")
                for asset_id, camera in ((photo, one), (twin, other)):
                    self.connection.execute(
                        "UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2026-05-01T10:00:00', '$.camera_make', ?, '$.camera_model', ?) "
                        "WHERE asset_id = ?", (*camera, asset_id),
                    )
                with self.assertNoLogs(source_twins.log, "WARNING") if same else self.assertLogs(source_twins.log, "WARNING"):
                    self.reopen()
                self.assertEqual((self.id_of(path), self.record(path)["app_rating"]), (photo, 5) if same else (twin, None))
                remove_photos(self.connection, self.catalog.root, [self.id_of(path)])

    def test_pictures_of_one_size_that_say_nothing_are_told_apart(self) -> None:
        cases = {
            "how large": ({"width": 32, "height": 256}, None, False), "lying, and upright": ({"width": 40, "height": 60}, None, True),
            "read to the end": ({}, "another", False), "read by a source": ({}, "head", True), "the same": ({}, None, True),
        }
        self.import_folder()
        for (case, (size, fingerprint, one_photo)), time in itertools.product(cases.items(), ("2025", "2026")):
            with self.subTest(case, time=time):
                photo, twin = self.id_of(self.lone_jpg), self.second_record(self.lone_jpg)
                set_asset_rating(self.connection, [photo], 5)
                metadata = {**json.loads(self.record(self.lone_jpg)["metadata_json"]), "width": 60, "height": 40}
                for asset_id, change in ((photo, {}), (twin, size)):
                    self.connection.execute(
                        "UPDATE assets SET metadata_json = ?, modified_time = ? WHERE asset_id = ?",
                        (json.dumps({**metadata, **change, "capture_time": None, "camera_model": None}), time if asset_id == twin else "2025", asset_id),
                    )
                if fingerprint is not None:
                    head = quick_fingerprint(self.lone_jpg, mode="head-only")
                    self.connection.execute("UPDATE assets SET fingerprint = ? WHERE asset_id = ?", (head if fingerprint == "head" else fingerprint, twin))
                if one_photo:
                    self.reopen()
                else:
                    with self.assertLogs(source_twins.log, "WARNING"):
                        self.reopen()
                self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (photo, 5) if one_photo else (twin, None))
                if not one_photo:
                    self.connection.execute("UPDATE assets SET metadata_json = ?, fingerprint = (SELECT fingerprint FROM assets WHERE asset_id = ?) WHERE asset_id = ?", (json.dumps(metadata), photo, twin))
                    self.connection.execute("UPDATE assets SET modified_time = '2025'")
                    self.reopen()
                    self.assertEqual(self.id_of(self.lone_jpg), photo)

    def test_two_photos_of_the_same_bytes_keep_what_each_was_given(self) -> None:
        copy = self.root / "Backup" / self.lone_jpg.name
        copy.parent.mkdir()
        shutil.copy2(self.lone_jpg, copy)
        self.import_folder(self.trip)
        photo = self.id_of(self.lone_jpg)
        self.add_source(copy.parent, library=())
        self.import_folder(copy.parent)
        other = self.id_of(copy)
        self.assertTrue(other.startswith("raw_"))
        set_asset_rating(self.connection, [other], 4)
        for asset_id, tag in ((photo, "a"), (other, "b")):
            add_asset_tags(self.connection, [asset_id], [tag])
        for stars in (None, 3):
            if stars:
                set_asset_rating(self.connection, [photo], stars)
            # 0.6.3 read the folder of the first as a source: one record to it.
            self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (other, str(self.lone_jpg)))
            for _ in range(2):
                self.reopen()
                self.assertEqual([self.holder(path) for path in (self.lone_jpg, copy)], [photo, other])
                self.assertEqual([(self.id_of(path), self.record(path)["app_rating"]) for path in (self.lone_jpg, copy)], [(photo, stars), (other, 4)])
                self.assertEqual([get_asset_tags(self.connection, asset_id) for asset_id in (photo, other)], [["a"], ["b"]])

    def test_nor_does_one_get_what_its_copy_not_shown_any_more_was_given(self) -> None:
        """Up to 0.6.3 a photo went out of the library with the RAW it was
        matched to. Its file and what was written on it are there, for the next
        import of it."""
        for read_last in ("the copy", "the photo"):
            with self.subTest(read_last):
                photo_at, copy = (self.root / read_last / folder / "IMG_0021.JPG" for folder in ("Trip", "Backup"))
                jpeg(photo_at, 30 * len(read_last))
                copy.parent.mkdir()
                shutil.copy2(photo_at, copy)
                self.import_folder(photo_at.parent)
                photo = self.id_of(photo_at)
                self.add_source(copy.parent, library=())
                self.import_folder(copy.parent)
                other = self.id_of(copy)
                set_asset_rating(self.connection, [other], 5)
                add_asset_tags(self.connection, [other], ["private"])
                collection = create_collection(self.connection, read_last)["collection_id"]
                add_collection_items(self.connection, collection, [other])
                self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (other,))
                self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (other, str(photo_at)))
                if read_last == "the photo":
                    self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(photo_at), other))
                    self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(photo_at), other))
                self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(copy),))
                for _ in range(2):
                    self.reopen()
                    self.assertEqual([self.holder(path) for path in (photo_at, copy)], [photo, other])
                    self.assertEqual((self.record(photo_at)["app_rating"], get_asset_tags(self.connection, photo), self.collections_of(photo)), (None, [], []))
                self.import_folder(copy.parent)
                self.assertEqual((self.id_of(copy), self.record(copy)["app_rating"]), (other, 5))
                self.assertEqual((get_asset_tags(self.connection, other), self.collections_of(other)), (["private"], [collection]))
                self.assertEqual((self.id_of(photo_at), self.record(photo_at)["app_rating"]), (photo, None))

    def test_what_the_user_typed_is_not_renamed(self) -> None:
        self.import_folder()
        photo, twin = self.id_of(self.lone_jpg), self.second_record(self.lone_jpg)
        typed = [twin, f'"assetId": "{twin}"', f'"asset_ids": ["{twin}"]']

        def document(asset_id: str) -> dict:
            return {
                "doc": {"sources": {"s1": {"assetId": asset_id}}, "artboards": [{"children": [{"text": text} for text in typed]}]},
                "prompt": typed[0], "origin_asset_id": asset_id, "asset": asset_id, "asset_ids": ["raw_y", asset_id], "names": [twin],
            }

        job = create_job(self.connection, "ai_repaint", payload=document(twin))
        self.reopen()
        self.assertEqual(json.loads(self.connection.execute("SELECT payload_json FROM jobs WHERE job_id = ?", (job["job_id"],)).fetchone()[0]), document(photo))

    def test_nor_what_one_left_behind_was_given(self) -> None:
        for file_there in (True, False):
            with self.subTest(file_there=file_there):
                other = self.root / "Card" / f"IMG_{file_there}.JPG"
                other.parent.mkdir(exist_ok=True)
                Image.new("RGB", (90, 90), (20 + 100 * file_there, 90, 160)).save(other, "JPEG")
                self.import_folder(self.trip, other.parent)
                photo, left = self.id_of(self.lone_jpg), self.second_record(other)
                set_asset_rating(self.connection, [left], 5)
                add_asset_tags(self.connection, [left], ["private"])
                # Taken out of the library with the RAW it was matched to; then a
                # source read its copy, where the photo is back now.
                self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(other),))
                self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (left, str(self.lone_jpg)))
                if not file_there:
                    other.unlink()
                # Without it, nothing says whose those are.
                with self.assertNoLogs(source_twins.log, "WARNING") if file_there else self.assertLogs(source_twins.log, "WARNING"):
                    self.reopen()
                self.assertEqual(self.holder(self.lone_jpg), photo if file_there else left)
                for _ in range(2):
                    self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"], get_asset_tags(self.connection, photo)), (photo, None, []))
                    self.assertEqual((self.rating_of(left), get_asset_tags(self.connection, left)), (5, ["private"]))
                    self.import_folder(self.trip)

    def rating_of(self, asset_id: str) -> int | None:
        return self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()[0]

    def test_ai_repaints_of_the_second_record_are_the_photos(self) -> None:
        repaint = jpeg(self.root / "Repaints" / "IMG_0002_repaint.JPG", 210)
        self.import_folder(self.trip, repaint.parent)
        copy = self.root / "NAS" / self.lone_jpg.name
        for copied in (True, False):  # the record stays as a copy's in a source; or goes
            with self.subTest(copied=copied):
                photo, twin = self.id_of(self.lone_jpg), self.second_record(self.lone_jpg)
                if copied:
                    copy.parent.mkdir()
                    shutil.copy2(self.lone_jpg, copy)
                    self.add_source(copy.parent, library=())
                    self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(copy), twin))  # as 0.6.3 has it
                made = self.id_of(repaint)
                job = create_job(self.connection, "ai_repaint", payload={"origin_asset_id": twin, "origin_path": str(self.lone_jpg), "prompt": "at night"})
                self.connection.execute(
                    "UPDATE jobs SET status = 'succeeded', result_json = ? WHERE job_id = ?",
                    (json.dumps({"asset_id": made if copied else self.second_record(repaint)}), job["job_id"]),
                )
                self.reopen()
                self.assertEqual(self.id_of(self.lone_jpg), photo)
                self.assertEqual(self.holder(copy), twin if copied else None)
                entry, = assets.list_repaint_history(self.connection, str(self.lone_jpg))
                self.assertEqual((entry["asset_id"], entry["parent_asset_id"], entry["prompt"]), (made, photo, "at night"))
                self.connection.execute("DELETE FROM jobs WHERE job_id = ?", (job["job_id"],))
                self.connection.commit()
                if copied:
                    self.assertEqual(assets.list_repaint_history(self.connection, str(copy)), [])
                    remove_raw_source(self.connection, self.catalog.root, str(copy.parent))

    def test_a_file_that_was_another_picture_for_a_while_does_not_get_what_that_was_given(self) -> None:
        other = jpeg(self.root / "Card" / "IMG_0009.JPG", 20)
        Image.new("RGB", (90, 90), (20, 90, 160)).save(other, "JPEG")
        self.import_folder(self.trip, other.parent)
        photo, theirs = self.id_of(self.lone_jpg), self.second_record(other)
        set_asset_rating(self.connection, [theirs], 5)
        add_asset_tags(self.connection, [theirs], ["private"])
        # The source read the file while it was the other one.
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (theirs, str(self.lone_jpg)))
        with self.assertNoLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual(self.sources(), {other.name: self.id_of(other)})
        for _ in range(2):
            self.assertEqual([self.holder(path) for path in (self.lone_jpg, other)], [photo, self.id_of(other)])
            self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"], get_asset_tags(self.connection, photo)), (photo, None, []))
            self.assertEqual((self.record(other)["app_rating"], get_asset_tags(self.connection, self.id_of(other))), (5, ["private"]))
            self.import_folder(self.trip, other.parent)

    def test_what_is_matched_to_a_shared_record_goes_with_the_file_it_is_matched_from(self) -> None:
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        for folder in (copy.parent, self.trip):
            self.add_source(folder, library=())
        shared = self.holder(copy)
        for path in (self.lone_jpg, copy):
            self.connection.execute(
                "INSERT INTO image_lookup_registry (image_path, image_asset_id, raw_asset_id, match_status, score, resolver_version, feature_vector_json, candidate_json) "
                "VALUES (?, ?, ?, 'auto_bound', 0.95, 'x', '{}', ?)", (str(path), shared, shared, json.dumps([{"raw_asset_id": shared, "path": str(self.lone_jpg)}])),
            )
        export = jpeg(self.root / "Exports" / "x.jpg", 150)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, shared)
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(self.lone_jpg), shared))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copy), shared))
        self.reopen()
        self.assertEqual(self.match_of(export), (self.id_of(self.lone_jpg), "manual_confirmed"))
        self.assertEqual([self.match_of(path) for path in (self.lone_jpg, copy)], [(None, "unmatched")] * 2)
        self.assertEqual(json.loads(get_registry(self.connection, self.lone_jpg)["candidate_json"]), [])
        remove_photos(self.connection, self.catalog.root, [self.id_of(copy)])
        self.assertEqual(self.match_of(export), (self.id_of(self.lone_jpg), "manual_confirmed"))

    def test_a_photo_confirmed_by_hand_as_made_from_its_copy_where_the_two_were_one_record(self) -> None:
        # Sources first: a photo then had the record they made. Matched from
        # the copy, or the photo's own folder was read again since.
        # Or the copy was a photo before, and became that record's with its source.
        for shade, (both_imported, at, kind, before) in enumerate((
            *itertools.product((False, True), (0, 1), ("raw", "image"), (False,)), *itertools.product((True,), (0, 1), ("raw", "image"), (True,)),
        )):
            with self.subTest(both_imported=both_imported, at=at, kind=kind, before=before):
                photo, copy = (self.root / f"{both_imported} {at} {kind} {before}" / folder / name for folder, name in (("Trip", "Harbour.JPG"), ("NAS", "IMG_1001.JPG")))
                jpeg(photo, 11 + 20 * shade)
                copy.parent.mkdir()
                shutil.copy2(photo, copy)
                if before:
                    self.import_folder(copy.parent)
                    first = self.id_of(copy)
                    self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(copy),))
                    self.connection.execute("DELETE FROM asset_files WHERE path = ?", (str(copy),))
                for path in (photo, copy):
                    self.add_source(path.parent, library=())
                shared = self.holder(copy)
                self.assertEqual(self.holder(photo), shared)
                for path in (photo, *((copy,) if both_imported else ())):
                    by_hand = path == photo
                    self.connection.execute(
                        "INSERT INTO image_lookup_registry (image_path, image_asset_id, raw_asset_id, match_status, score, resolver_version, feature_vector_json, candidate_json) "
                        "VALUES (?, ?, ?, ?, 0.9, 'x', '{}', ?)",
                        (str(path), shared, shared, "manual_confirmed" if by_hand else "auto_bound", json.dumps([{"raw_asset_id": shared, "path": str(copy), "score": 0.9}])),
                    )
                link_assets(self.connection, shared, shared, "source_of", 0.9, "user")
                self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str((photo, copy)[at]), shared))
                # Typed a photo since, by an import.
                self.connection.execute("UPDATE assets SET asset_type = ?, canonical_path = ? WHERE asset_id = ?", (kind, str(photo), shared))
                for _ in range(2):
                    self.reopen()
                    self.assertNotEqual(self.id_of(photo), self.holder(copy))
                    if before:
                        self.assertEqual(self.id_of(copy), first)
                    self.assertEqual(self.record(photo)["asset_type"], "image")
                    self.assertEqual(self.match_of(photo), (self.holder(copy), "manual_confirmed"))
                    candidates = json.loads(get_registry(self.connection, photo)["candidate_json"])
                    self.assertEqual([(entry["raw_asset_id"], entry["path"]) for entry in candidates], [(self.holder(copy), str(copy))])
                    links = self.connection.execute("SELECT parent_asset_id, confirmed_by FROM asset_links WHERE relation_type = 'source_of' AND child_asset_id = ?", (self.id_of(photo),))
                    self.assertEqual([tuple(row) for row in links], [(self.holder(copy), "user")])
                    self.assertTrue(db_raw_sources.is_matched_at(self.connection, self.holder(copy), str(copy)))
                    if both_imported:
                        self.assertEqual(self.match_of(copy), (None, "unmatched"))
                    self.add_source(copy.parent, library=(photo.parent,))
                    self.assertEqual(self.match_of(photo), (self.holder(copy), "manual_confirmed"))
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_one_confirmed_as_made_from_its_copy_though_a_third_file_became_one(self) -> None:
        # A source read that last. It shows as the photo it was all along.
        for shade, (shared, copy_gone) in enumerate(((True, False), (False, False), (True, True))):
            with self.subTest(shared=shared, copy_gone=copy_gone):
                photo, copy, third = (self.root / f"{shared} {copy_gone}" / folder / name for folder, name in (("A", "Holiday.JPG"), ("B", "IMG_1234.JPG"), ("D", "Other.JPG")))
                jpeg(photo, 21 + 50 * shade)
                jpeg(third, 30 + 50 * shade)
                copy.parent.mkdir()
                shutil.copy2(photo, copy)
                self.import_folder(third.parent, *(() if shared else (photo.parent,)))
                other = self.id_of(third)
                self.connection.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2026-08-09T10:11:12') WHERE asset_id = ?", (other,))
                self.add_source(copy.parent, library=())
                twin = self.holder(copy)
                if shared:
                    self.add_source(photo.parent, library=())
                    self.connection.execute(
                        "INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version, feature_vector_json, candidate_json) "
                        "VALUES (?, ?, 'unmatched', 0, 'x', '{}', '[]')", (str(photo), twin),
                    )
                    self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(photo), twin))
                else:
                    self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(photo)))
                    self.connection.execute("UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ?", (twin, str(photo)))
                self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(third)))
                self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(third), twin))
                self.connection.execute(
                    "UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed', score = 0.9, "
                    "candidate_json = json_array(json_object('raw_asset_id', ?, 'path', ?, 'score', 0.9)) WHERE image_path = ?", (twin, twin, str(copy), str(photo)),
                )
                link_assets(self.connection, twin, twin, "source_of", 0.9, "user")
                shutil.copyfile(photo, third)
                if copy_gone:
                    copy.unlink()
                for _ in range(2):
                    self.reopen()
                    self.assertEqual(self.id_of(third), other)
                    self.assertNotEqual(self.id_of(photo), self.holder(copy))
                    self.assertEqual(self.match_of(photo), (self.holder(copy), "manual_confirmed"))
                    self.assertTrue(db_raw_sources.is_matched_at(self.connection, self.holder(copy), str(copy)))
                self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_one_confirmed_as_made_from_a_copy_that_is_something_else_by_now(self) -> None:
        # Another picture, or another file's record: nothing is made from it.
        # Or the photo keeps both its records, for what is written on them: the
        # copy gets its own all the same, and that is what the photo is made from.
        for shade, now in enumerate(("another picture", "another record", "left")):
            with self.subTest(now):
                photo, copy = (self.root / now / folder / "Harbour.JPG" for folder in ("Trip", "NAS"))
                jpeg(photo, 40 + 50 * shade)
                copy.parent.mkdir()
                shutil.copy2(photo, copy)
                self.import_folder(photo.parent, copy.parent)
                twin = self.second_record(photo)
                first = self.connection.execute("SELECT asset_id FROM assets WHERE canonical_path = ? AND asset_id != ?", (str(photo), twin)).fetchone()[0]
                other = self.id_of(copy)
                if now != "another record":
                    self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(copy)))
                if now == "another picture":
                    jpeg(copy, 45 + 50 * shade)
                    self.connection.execute(
                        "UPDATE assets SET file_size = 7, metadata_json = json_set(metadata_json, '$.capture_time', '2026-08-09T10:11:12') WHERE asset_id = ?", (other,),
                    )
                self.connection.execute(
                    "UPDATE image_lookup_registry SET match_status = 'manual_confirmed', candidate_json = ? WHERE image_path = ?",
                    (json.dumps([{"raw_asset_id": twin, "path": str(copy), "score": 0.9}]), str(photo)),
                )
                self.connection.execute("UPDATE asset_links SET confirmed_by = 'user' WHERE parent_asset_id = ?", (twin,))
                if now == "left":
                    for asset_id, stars in ((first, 2), (twin, 5)):
                        set_asset_rating(self.connection, [asset_id], stars)
                    self.import_folder(self.lone_jpg)
                    self.second_record(self.lone_jpg)  # so that there is something to do
                self.connection.commit()
                with self.assertLogs(source_twins.log, "WARNING") if now == "left" else nullcontext():
                    self.reopen()
                if now == "left":
                    self.assertEqual((self.id_of(photo), self.holder(copy)), (twin, other))
                    self.assertEqual(self.match_of(photo), (other, "manual_confirmed"))
                    self.connection.execute("UPDATE assets SET app_rating = NULL")  # not for the next one
                else:
                    self.assertEqual((self.id_of(photo), self.id_of(copy)), (first, other))
                    self.assertEqual(self.match_of(photo), (None, "unmatched"))

    def test_copies_that_were_one_record_from_the_start_both_have_its_place(self) -> None:
        backup = self.root / "Backup" / self.pair_jpg.name
        backup.parent.mkdir()
        shutil.copy2(self.pair_jpg, backup)
        self.pair_raw.rename(self.root / "away")
        for path in (self.pair_jpg, backup):
            self.add_source(path.parent, library=())
        shared = self.holder(backup)
        for path in (self.pair_jpg, backup):
            self.connection.execute(
                "INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version, feature_vector_json, candidate_json) "
                "VALUES (?, ?, 'unmatched', 0, 'x', '{}', '[]')", (str(path), shared),
            )
        set_manual_asset_location(self.connection, shared, latitude=35.0, longitude=139.0)
        (self.root / "away").rename(self.pair_raw)
        self.import_folder(self.pair_raw)
        set_manual_asset_location(self.connection, self.id_of(self.pair_raw), latitude=48.0, longitude=2.0)
        self.connection.execute("DELETE FROM raw_pairs")
        self.reopen()
        places = [self.connection.execute("SELECT latitude FROM asset_locations WHERE asset_id = ? AND source = 'manual'", (self.id_of(path),)).fetchone()[0]
                  for path in (self.pair_jpg, backup, self.pair_raw)]
        self.assertEqual(places, [35.0, 35.0, 48.0])
        self.assertEqual(self.pairs(), {("IMG_0001.JPG", "IMG_0001.CR3", "split")})

    def many_second_records(self) -> list[Path]:
        paths = [jpeg(self.trip / f"DSC_{number:04}.JPG", number) for number in range(60)]
        self.import_folder()
        for path in paths:
            self.second_record(path)
        return paths

    def test_a_catalog_on_a_drive_without_a_shared_log_is_put_right_with_its_copy(self) -> None:
        paths = self.many_second_records()
        second = self.connection.execute("SELECT COUNT(*) FROM assets WHERE asset_type = 'raw' AND extension = '.jpg'").fetchone()[0]
        self.connection.commit()
        self.assertEqual(self.connection.execute("PRAGMA journal_mode=DELETE").fetchone()[0], "delete")
        self.connection.execute("PRAGMA cache_size=5")  # the changes don't fit
        with patch.object(core, "BACKUP_WAIT", 0.5):
            source_twins.repair(self.connection)
        self.assertEqual([self.record(path)["asset_type"] for path in paths], ["image"] * len(paths))
        with closing(sqlite3.connect(f"{self.catalog.db_path}.before-raw-source-repair.bak")) as copy:
            self.assertEqual(copy.execute("SELECT COUNT(*) FROM assets WHERE asset_type = 'raw' AND extension = '.jpg'").fetchone()[0], second)

    def test_a_copy_that_can_not_be_made_is_given_up(self) -> None:
        self.connection.commit()
        self.connection.execute("PRAGMA journal_mode=DELETE")
        with closing(sqlite3.connect(self.catalog.db_path)) as other, patch.object(core, "BACKUP_WAIT", 0.2):
            other.execute("BEGIN EXCLUSIVE")
            with self.assertRaisesRegex(TimeoutError, "locked"):
                core.backup_before_repair(self.connection)
        self.assertEqual(list(self.catalog.root.glob("*before-raw-source-repair*")), [])

    def test_one_opening_is_enough_for_copies_recorded_over_again(self) -> None:
        # Two copies shared a record; one of them was edited, and read again.
        copy = self.root / "Backup" / "IMG_0002.JPG"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.import_folder(self.trip, copy.parent)
        ids = {path: self.id_of(path) for path in (self.lone_jpg, copy)}
        shared = self.second_record(copy)
        # That one is the only record the other copy has.
        self.connection.execute("UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ?", (shared, str(self.lone_jpg)))
        for table in ("resource_set_items", "preview_entries", "asset_files", "assets"):
            if table == "assets":
                self.connection.execute("DELETE FROM resource_sets WHERE primary_asset_id = ?", (ids[self.lone_jpg],))
            self.connection.execute(f"DELETE FROM {table} WHERE asset_id = ?", (ids[self.lone_jpg],))
        columns = "asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json"
        self.connection.execute(f"INSERT INTO assets (asset_id, {columns}) SELECT 'raw_again', {columns} FROM assets WHERE asset_id = ?", (shared,))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = 'raw_again'", (str(self.lone_jpg),))
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('again', 'raw_again', ?, 'primary')", (str(self.lone_jpg),))
        self.reopen()
        self.assertTrue(source_twins._plan(self.connection).is_empty())
        self.assertEqual((self.id_of(copy), self.id_of(self.lone_jpg)), (ids[copy], shared))
        self.assert_one_record_a_file([*self.files, copy])

    def test_a_second_record_imported_since_is_still_one(self) -> None:
        # By a build that makes a photo of it, and says so.
        self.import_folder()
        lone = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [lone], 4)
        twin = self.second_record(self.lone_jpg)
        self.connection.execute("UPDATE assets SET asset_type = 'image' WHERE asset_id = ?", (twin,))
        self.connection.commit()
        self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.record(self.lone_jpg)["app_rating"]), (lone, 4))
        self.assert_one_record_a_file(self.files)

    def test_a_library_from_before_there_were_pairs_is_upgraded_first(self) -> None:
        self.import_folder()
        ids = {path: self.id_of(path) for path in self.files}
        twin = self.second_record(self.pair_jpg)
        set_asset_rating(self.connection, [ids[self.pair_jpg]], 5)
        self.connection.execute("DROP TABLE raw_pairs")
        self.connection.execute("DELETE FROM app_settings WHERE setting_key = 'raw_pairs'")
        for column in ("rating_origin", "flag_origin"):
            self.connection.execute(f"ALTER TABLE assets DROP COLUMN {column}")
        self.connection.execute("UPDATE catalog_info SET schema_version = 14")
        self.reopen()
        self.assertNotIn(twin, {self.id_of(path) for path in self.files})
        self.assertEqual({path: self.id_of(path) for path in self.files}, ids)
        self.assertEqual(self.record(self.pair_jpg)["app_rating"], 5)
        self.assertEqual(self.pairs(), {("IMG_0001.JPG", "IMG_0001.CR3", "paired")})
        # An older library goes on showing both, also where its only pair had to wait.
        self.assertEqual(get_mode(self.connection), "separate")
        self.assertEqual(self.shown(), ["IMG_0001.CR3", "IMG_0001.JPG", "IMG_0002.JPG", "IMG_0003.CR3"])

    def test_a_tiff_left_recorded_twice_is_not_a_raw_to_the_jpg_beside_it(self) -> None:
        tiff = self.lone_jpg.with_suffix(".tif")
        Image.new("RGB", (60, 40), (9, 90, 9)).save(tiff)
        self.import_folder()
        ids = {path: self.id_of(path) for path in (self.lone_jpg, tiff)}
        set_asset_rating(self.connection, [ids[tiff]], 2)
        twins = {path: self.second_record(path) for path in ids}
        set_asset_rating(self.connection, [twins[tiff]], 5)
        with self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        self.assertEqual({path: self.id_of(path) for path in ids}, {self.lone_jpg: ids[self.lone_jpg], tiff: twins[tiff]})
        self.assertEqual((self.record(self.lone_jpg)["app_rating"], self.pairs()), (None, {("IMG_0001.JPG", "IMG_0001.CR3", "paired")}))

    def test_a_copied_library_leaves_the_files_of_the_first_alone(self) -> None:
        self.import_folder()
        twin = self.second_record(self.lone_jpg)
        elsewhere = self.root / "first.afcatalog"
        for root in (elsewhere, self.catalog.root):
            (root / "previews").mkdir(parents=True, exist_ok=True)
            (root / "previews" / "twin.jpg").write_bytes(b"x")
        self.connection.execute(
            "INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', 'previews/twin.jpg', 1, 1, 'missing')", (twin, twin),
        )
        self.connection.execute("UPDATE catalog_info SET catalog_path = ?", (str(elsewhere),))
        self.connection.commit()
        self.reopen()
        self.assertEqual([(root / "previews" / "twin.jpg").exists() for root in (elsewhere, self.catalog.root)], [True, False])

    def test_copies_that_shared_the_second_record_each_get_their_photo_back(self) -> None:
        copy = self.root / "Backup" / "IMG_0002.JPG"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        os.utime(copy, (1_700_000_000, 1_700_000_000))
        self.import_folder(self.trip, copy.parent)
        ids = [self.id_of(self.lone_jpg), self.id_of(copy)]
        set_asset_rating(self.connection, ids[:1], 3)
        set_asset_rating(self.connection, ids[1:], 4)
        self.assertEqual(self.second_record(self.lone_jpg), self.second_record(copy))
        self.reopen()
        self.assertEqual([self.id_of(self.lone_jpg), self.id_of(copy)], ids)
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, copy)], [3, 4])
        for path in (self.lone_jpg, copy):
            row = get_registry(self.connection, path)
            self.assertEqual((row["raw_asset_id"], row["match_status"], row["candidate_json"]), (None, "unmatched", "[]"))
        self.assertEqual(self.count("asset_links"), 0)
        self.assert_one_record_a_file([*self.files, copy])

    def test_a_jpg_kept_as_a_raw_is_a_photo_again(self) -> None:
        # The source first, the import after: the JPG's only record is typed
        # 'raw', and the RAWs beside it never came in.
        self.add_source(library=())
        backup = self.root / "Backup" / "IMG_0002.JPG"
        backup.parent.mkdir()
        backup.write_bytes(self.lone_jpg.read_bytes())
        self.import_folder(self.trip, backup.parent)
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        add_asset_tags(self.connection, [lone], ["harbour"])
        set_asset_rating(self.connection, [lone], 4)
        self.connection.execute("UPDATE assets SET asset_type = 'raw'")
        self.connection.execute("DELETE FROM raw_pairs")
        for path in (self.pair_raw, self.lone_raw):
            self.connection.execute("DELETE FROM image_lookup_registry WHERE image_path = ?", (str(path),))
        # One record for two copies of a JPG, as sources have it. The one in
        # the backup keeps it, the one the source is asked for gets another.
        gone = self.id_of(backup)
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(backup), lone))
        self.connection.execute("UPDATE image_lookup_registry SET image_asset_id = ? WHERE image_path = ?", (lone, str(backup)))
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (lone, str(backup)))
        for table in ("resource_set_items", "preview_entries"):
            self.connection.execute(f"DELETE FROM {table} WHERE asset_id = ?", (gone,))
        self.connection.execute("DELETE FROM resource_sets WHERE primary_asset_id = ?", (gone,))
        self.connection.execute("DELETE FROM assets WHERE asset_id = ?", (gone,))
        self.look_alikes({jpg: "g1", self.holder(self.pair_raw): "g1"})

        self.reopen()

        for path in (self.pair_jpg, self.lone_jpg, backup):
            row = self.record(path)
            self.assertEqual((row["asset_type"], row["canonical_path"]), ("image", str(path)))
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, backup)], [4, 4])
        source = self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache WHERE path GLOB '*IMG_0002.JPG'").fetchall()
        self.assertEqual([tuple(row) for row in source], [(str(self.lone_jpg), self.id_of(self.lone_jpg))])
        self.assertEqual(get_asset_tags(self.connection, self.id_of(backup)), ["harbour"])
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM asset_visual WHERE dup_group IS NOT NULL").fetchone()[0], 0)
        # A RAW that was only ever read as a source isn't put in the library
        # without the user's import.
        self.assertIsNone(self.record(self.lone_raw))
        self.import_folder(self.trip, backup.parent)
        self.assert_one_record_a_file([*self.files, backup])
        self.assertEqual(len(self.shown()), 4)

    def test_a_copy_gets_a_record_of_its_own_also_where_one_that_moved_has_its_id(self) -> None:
        # Moved and relinked, and its bytes back at its old place. A source
        # read them, and a copy, as one file, and so 0.6.3 imported both.
        self.import_folder()
        photo, moved = self.id_of(self.lone_jpg), self.root / "Moved" / "Harbour.JPG"
        set_asset_rating(self.connection, [photo], 5)
        moved.parent.mkdir()
        self.lone_jpg.rename(moved)
        relink_asset(self.connection, photo, moved)
        copy = self.root / "Zip" / "IMG_0002.JPG"
        copy.parent.mkdir()
        for path in (self.lone_jpg, copy):
            path.write_bytes(moved.read_bytes())
        self.add_source(library=())
        self.add_source(copy.parent, library=())
        shared = self.holder(copy)
        self.assertEqual(self.holder(self.lone_jpg), shared)
        for path in (self.lone_jpg, copy):
            self.connection.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version, feature_vector_json, candidate_json) VALUES (?, ?, 'unmatched', 0, 'x', '{}', '[]')", (str(path), shared))
        self.connection.execute("UPDATE assets SET fingerprint = ? WHERE asset_id = ?", (quick_fingerprint(copy), shared))  # the import's
        set_asset_rating(self.connection, [shared], 1)
        add_asset_tags(self.connection, [shared], ["copies"])
        self.reopen()
        ids = [self.id_of(path) for path in (moved, self.lone_jpg, copy)]
        self.assertEqual((ids[0], len(set(ids))), (photo, 3))
        self.assertEqual([self.record(path)["app_rating"] for path in (moved, self.lone_jpg, copy)], [5, 1, 1])
        self.assertEqual([get_asset_tags(self.connection, asset_id) for asset_id in ids], [[], ["copies"], ["copies"]])
        self.assertEqual(self.record(moved)["stem"], "Harbour")
        remove_photos(self.connection, self.catalog.root, [ids[1]])
        self.assertEqual([self.record(path) is not None for path in (moved, self.lone_jpg, copy)], [True, False, True])

    def test_a_jpg_kept_as_a_raw_that_was_written_over_is_read_again(self) -> None:
        # By 0.6.3's scan last: the size and the time are the new file's, the
        # thumbnail the old one's.
        self.add_source(library=())
        self.import_folder()
        jpeg(self.lone_jpg, 200)
        stat = self.lone_jpg.stat()
        self.connection.execute("UPDATE assets SET asset_type = 'raw'")
        self.connection.execute(
            "UPDATE assets SET file_size = ?, modified_time = ?, fingerprint = ?, metadata_json = json_set(metadata_json, '$.fingerprint_level', 'head-only', '$.width', NULL) WHERE asset_id = ?",
            (stat.st_size, iso_mtime(self.lone_jpg), quick_fingerprint(self.lone_jpg, mode="head-only"), self.id_of(self.lone_jpg)),
        )
        self.reopen()
        read = {path: json.loads(self.record(path)["metadata_json"])["sidecar_modified_time"] for path in (self.pair_jpg, self.lone_jpg)}
        self.assertEqual(read, {self.pair_jpg: None, self.lone_jpg: "to be read"})
        # Also where the source goes on to read the rest of it.
        for table, column in (("assets", "metadata_json"), ("raw_metadata_cache", None)):
            self.connection.execute(f"UPDATE {table} SET " + (f"{column} = json_set({column}, '$.enrichment_status', 'pending')" if column else "enrichment_status = 'pending'"))
        self.connection.commit()
        enrich_raw_assets(self.connection, workers=1)
        said = json.loads(self.record(self.lone_jpg)["metadata_json"])
        self.assertEqual((said["enrichment_status"], said["sidecar_modified_time"], self.record(self.lone_jpg)["asset_type"]), ("done", "to be read", "image"))
        result = self.import_folder()
        self.assertEqual(result["changed_paths"], [str(self.lone_jpg)])
        self.assertEqual(json.loads(self.record(self.lone_jpg)["metadata_json"])["width"], 60)
        self.assertEqual(self.import_folder()["changed_paths"], [])

    def test_a_raw_whose_record_went_over_to_a_copy_is_back_at_its_file(self) -> None:
        self.import_folder()
        photo = self.id_of(self.lone_raw)
        copy = self.root / "NAS" / "Copy of it.CR3"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_raw.read_bytes())
        self.connection.execute("UPDATE assets SET canonical_path = ?, stem = 'Copy of it' WHERE asset_id = ?", (str(copy), photo))
        self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('copy', ?, ?, 'raw')", (photo, str(copy)))
        self.connection.commit()
        self.reopen()
        row = self.record(self.lone_raw)
        self.assertEqual((row["asset_id"], row["canonical_path"], row["stem"]), (photo, str(self.lone_raw), "IMG_0003"))
        self.add_source(copy.parent)
        self.assertEqual((self.id_of(self.lone_raw), self.holder(self.lone_raw)), (photo, photo))
        self.assertNotEqual(self.holder(copy), photo)

    def test_a_source_of_which_the_raws_went_over_to_copies_has_them_when_it_is_imported(self) -> None:
        self.add_source(library=())
        self.import_folder()
        self.add_source(library=())
        photo, copy = self.id_of(self.lone_raw), self.root / "NAS" / self.lone_raw.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_raw.read_bytes())
        self.add_source(copy.parent, library=())
        export = jpeg(self.root / "Exports" / "x.jpg", 75)
        self.import_folder(export.parent)
        confirm_match(self.connection, export, photo)
        # As 0.6.3 reads the copies, of each file in it.
        self.connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id != ? AND path != ?", (photo, str(copy)))
        self.connection.execute("UPDATE raw_metadata_cache SET path = ? WHERE raw_asset_id = ?", (str(copy), photo))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copy), photo))
        self.reopen()
        self.import_folder()
        remove_raw_source(self.connection, self.catalog.root, str(copy.parent))
        match = get_registry(self.connection, export)
        self.assertEqual((match["raw_asset_id"], match["match_status"]), (photo, "manual_confirmed"))

    def test_the_photo_at_that_copy_is_not_the_photo_whose_record_went_there(self) -> None:
        # The copy came into the library with a record a source had made.
        copy = self.root / "NAS" / self.lone_jpg.name
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.import_folder()
        photo = self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [photo], 4)
        self.add_source(copy.parent, library=())
        self.import_folder(copy.parent)
        other = self.id_of(copy)
        self.assertTrue(other.startswith("raw_"))
        self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (other,))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copy), photo))
        self.reopen()
        self.assertEqual((self.id_of(self.lone_jpg), self.id_of(copy)), (photo, other))
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, copy)], [4, None])
        self.assert_one_record_a_file([*self.files, copy])

    def test_it_can_be_linked_to_that_copy_and_the_copy_imported(self) -> None:
        self.import_folder()
        photo = self.id_of(self.lone_raw)
        copies = [self.root / name / "IMG_0003.CR3" for name in ("B", "C")]
        for copy in copies:
            copy.parent.mkdir()
            shutil.copy2(self.lone_raw, copy)
            self.connection.execute("INSERT INTO asset_files (file_id, asset_id, path, role) VALUES (?, ?, ?, 'raw')", (copy.parent.name, photo, str(copy)))
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(copies[0]), photo))
        self.connection.execute(
            "INSERT INTO raw_metadata_cache (raw_asset_id, path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint) "
            "SELECT asset_id, ?, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint FROM assets WHERE asset_id = ?",
            (str(copies[1]), photo),
        )
        self.connection.commit()
        self.reopen()
        self.import_folder(copies[1].parent)
        self.add_source(copies[1].parent, library=())
        self.assertEqual(self.connection.execute("SELECT raw_asset_id FROM raw_metadata_cache WHERE path = ?", (str(copies[1]),)).fetchone()[0], self.id_of(copies[1]))
        self.lone_raw.unlink()
        self.assertEqual(relink_asset(self.connection, photo, copies[0], force=True)["status"], "relinked")
        self.assertEqual((self.id_of(copies[0]), self.holder(copies[0]), self.holder(self.lone_raw)), (photo, photo, None))

    def test_a_raw_keeps_its_record_whatever_else_has_its_path(self) -> None:
        self.import_folder()
        photo = self.id_of(self.lone_raw)
        self.connection.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json, app_rating) "
            "SELECT 'image_old', 'image', canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json, 1 FROM assets WHERE asset_id = ?", (photo,),
        )
        self.reopen()
        row = self.record(self.lone_raw)
        self.assertEqual((row["asset_id"], row["asset_type"], row["app_rating"]), (photo, "raw", None))

    def test_a_catalog_that_cannot_be_put_right_still_opens(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [jpg, lone], 4)
        self.second_record(self.pair_jpg)
        twin = self.second_record(self.lone_jpg)
        merge = source_twins._merge_versions

        def failing(connection, twin_id, photo_id):
            if twin_id == twin:
                raise sqlite3.IntegrityError("no")
            merge(connection, twin_id, photo_id)

        with patch.object(source_twins, "_merge_versions", failing), self.assertLogs(source_twins.log, "WARNING"):
            self.reopen()
        # One that fails is as it was, and doesn't keep the others from it.
        self.assertEqual((self.id_of(self.lone_jpg), self.holder(self.lone_jpg)), (twin, twin))
        self.assertEqual(self.connection.execute("SELECT app_rating FROM assets WHERE asset_id = ?", (lone,)).fetchone()[0], 4)
        self.assertEqual((self.id_of(self.pair_jpg), self.record(self.pair_jpg)["app_rating"]), (jpg, 4))

    def test_raws_and_sources_that_were_right_are_left_alone(self) -> None:
        nas = self.root / "NAS"
        raw(nas / "IMG_0002.CR3")
        jpeg(nas / "IMG_0009.JPG", 200)
        self.import_folder()
        self.add_source(nas)
        set_mode(self.connection, "separate")
        tables = ("assets", "asset_files", "image_lookup_registry", "raw_metadata_cache", "asset_links", "raw_pairs", "resource_set_items", "asset_visual")
        before = {table: [tuple(row) for row in self.connection.execute(f"SELECT * FROM {table} ORDER BY 1, 2")] for table in tables}
        self.reopen()
        for table in tables:
            self.assertEqual([tuple(row) for row in self.connection.execute(f"SELECT * FROM {table} ORDER BY 1, 2")], before[table], table)


if __name__ == "__main__":
    unittest.main()
