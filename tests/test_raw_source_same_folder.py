"""One folder used both ways: imported as photos and added as a RAW source.

Its RAWs never showed, its JPGs were kept as RAWs or recorded a second time,
and the ratings, tags and collections given to them stayed on a record nothing
shows (docs/raw-source-management.md)."""
from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from media_workspace import raw_decode
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    connect,
    create_collection,
    create_job,
    get_job,
    get_registry,
    init_db,
    list_image_assets,
    set_asset_flag,
    set_asset_rating,
    set_catalog_path,
)
from media_workspace.db.assets import set_asset_description
from media_workspace.db.people import replace_asset_faces, upsert_face_model
from media_workspace.db.raw_pairs import set_mode
from media_workspace.db.resource_sets import attach_asset_to_resource_set, get_resource_set_for_asset, link_assets
from media_workspace.db.tags import add_asset_tags, get_asset_tags
from media_workspace.jobs.import_job import run_import_job
from media_workspace.raw_sources import list_raw_sources, remove_raw_source
from media_workspace.reverse_lookup import resolve_image_batch
from media_workspace.scanner import enrich_raw_assets
from media_workspace.watched import changed_media, scan_new_media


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
        return {
            Path(row["path"]).name: str(row["raw_asset_id"])
            for row in self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache")
        }

    def count(self, table: str) -> int:
        return int(self.connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])

    def collections_of(self, asset_id: str) -> list[str]:
        return sorted(
            str(row[0]) for row in self.connection.execute("SELECT collection_id FROM collection_items WHERE asset_id = ?", (asset_id,))
        )

    def assert_one_record_a_file(self, files: list[Path]) -> None:
        for path in files:
            row = self.record(path)
            self.assertIsNotNone(row, f"{path.name} is not in the library")
            self.assertEqual(row["canonical_path"], str(path))
            self.assertEqual(row["asset_type"], "raw" if path.suffix == ".CR3" else "image", path.name)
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
        from media_workspace.db.maintenance import delete_image_asset_from_catalog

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
        twin = asset_id or f"raw_{photo['fingerprint'][:24]}"
        columns = ("canonical_path", "stem", "normalized_stem", "stem_key", "extension", "fingerprint", "file_size", "modified_time", "metadata_json")
        self.connection.execute(
            f"INSERT OR IGNORE INTO assets (asset_id, asset_type, {', '.join(columns)}) VALUES (?, 'raw', {', '.join('?' * len(columns))})",
            (twin, *(photo[column] for column in columns)),
        )
        self.connection.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, str(path)))
        self.connection.execute("DELETE FROM raw_metadata_cache WHERE raw_asset_id = ?", (twin,))
        self.connection.execute(
            """
            INSERT INTO raw_metadata_cache (raw_asset_id, path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint)
            SELECT asset_id, canonical_path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint FROM assets WHERE asset_id = ?
            """,
            (twin,),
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

    def reopen(self) -> None:
        self.connection.execute("PRAGMA user_version = 0")
        self.connection.commit()
        init_db(self.connection)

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

    def test_what_was_given_since_wins_and_the_rest_is_kept(self) -> None:
        self.import_folder()
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        set_asset_rating(self.connection, [jpg, lone], 5)
        set_asset_flag(self.connection, [jpg], "pick")
        set_asset_description(self.connection, [jpg, lone], "before")
        add_asset_tags(self.connection, [jpg], ["harbour"])
        add_collection_items(self.connection, self.album, [jpg])
        since = str(create_collection(self.connection, "Since")["collection_id"])
        twin, other = self.second_record(self.pair_jpg), self.second_record(self.lone_jpg)
        set_asset_rating(self.connection, [twin], 2)
        set_asset_rating(self.connection, [other], None)  # cleared on purpose
        set_asset_description(self.connection, [twin], "since")
        add_asset_tags(self.connection, [twin], ["dusk"])
        add_collection_items(self.connection, since, [twin])

        self.reopen()

        row = self.record(self.pair_jpg)
        self.assertEqual((row["asset_id"], row["app_rating"], row["app_flag"], row["user_description"]), (jpg, 2, 1, "since"))
        self.assertEqual(sorted(get_asset_tags(self.connection, jpg)), ["dusk", "harbour"])
        self.assertEqual(self.collections_of(jpg), sorted([self.album, since]))
        row = self.record(self.lone_jpg)
        self.assertEqual((row["app_rating"], row["user_description"]), (None, "before"))
        # The RAW shown with the JPG goes by the same rating.
        self.assertEqual(self.record(self.pair_raw)["app_rating"], 2)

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
        link_assets(self.connection, self.id_of(second), twin, "edit_source", 1.0, "user", {"kind": "x"})
        self.connection.execute("UPDATE image_lookup_registry SET raw_asset_id = ?, match_status = 'manual_confirmed' WHERE image_path = ?", (twin, str(match)))
        link_assets(self.connection, twin, self.id_of(match), "source_of", 1.0, "user")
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
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM resource_sets AS s WHERE NOT EXISTS (SELECT 1 FROM resource_set_items AS i WHERE i.set_id = s.set_id)").fetchone()[0], 0)
        self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def face(self, asset_id: str, name: str) -> str:
        """A face of this photo in a group of this name, by the indexing."""
        face, = replace_asset_faces(
            self.connection, asset_id=asset_id, model_id="m", model_version="1", input_hash="h",
            faces=[{
                "bounding_box": [0.1, 0.1, 0.5, 0.5], "landmarks": [0.2] * 10, "quality": "standard",
                "confidence": 0.9, "embedding": [1.0] + [0.0] * 511,
            }],
        )
        self.connection.execute(
            "INSERT OR IGNORE INTO person_groups (group_id, model_id, model_version, name, state) VALUES (?, 'm', '1', ?, 'confirmed')", (name, name),
        )
        self.connection.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES (?, ?)", (name, face["face_id"]))
        self.connection.commit()
        return str(face["face_id"])

    def test_people_named_and_analysis_run_since_stay(self) -> None:
        self.import_folder()
        upsert_face_model(self.connection, model_id="m", model_version="1", kind="face", manifest_hash="x")
        jpg, lone = self.id_of(self.pair_jpg), self.id_of(self.lone_jpg)
        # One photo had been looked at before; its face is in the wrong group.
        known = self.face(lone, "Somebody")
        twin, other = self.second_record(self.pair_jpg), self.second_record(self.lone_jpg)
        found = self.face(twin, "Anna")
        corrected = self.face(other, "Anna")
        self.connection.execute("UPDATE person_group_faces SET source = 'user_merged' WHERE face_id = ?", (corrected,))
        self.connection.execute("UPDATE person_groups SET cover_face_id = ? WHERE group_id = 'Anna'", (corrected,))
        for asset_id, caption in ((jpg, "before"), (twin, "since")):
            self.connection.execute("INSERT INTO asset_ai_annotations (asset_id, provider, model, caption) VALUES (?, 'p', 'm', ?)", (asset_id, caption))
        self.connection.execute(
            "INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time) VALUES (?, 'HARBOUR', 'e', 'en', 'f', 1, 't')", (twin,),
        )
        self.connection.commit()

        self.reopen()

        faces = {str(row["face_id"]): (row["asset_id"], row["group_id"]) for row in self.connection.execute(
            "SELECT f.face_id, f.asset_id, g.group_id FROM asset_faces AS f JOIN person_group_faces AS g ON g.face_id = f.face_id"
        )}
        self.assertEqual(faces, {found: (jpg, "Anna"), known: (lone, "Anna")})
        self.assertEqual(self.connection.execute("SELECT cover_face_id FROM person_groups WHERE group_id = 'Anna'").fetchone()[0], known)
        self.assertEqual(self.connection.execute("SELECT asset_id, caption FROM asset_ai_annotations").fetchall()[0][:], (jpg, "since"))
        self.assertEqual(self.connection.execute("SELECT asset_id FROM asset_local_text").fetchone()[0], jpg)
        self.assertEqual(self.connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_copies_that_shared_the_second_record_each_get_their_photo_back(self) -> None:
        copy = self.root / "Backup" / "IMG_0002.JPG"
        copy.parent.mkdir()
        copy.write_bytes(self.lone_jpg.read_bytes())
        self.import_folder(self.trip, copy.parent)
        ids = [self.id_of(self.lone_jpg), self.id_of(copy)]
        set_asset_rating(self.connection, ids[:1], 3)
        set_asset_rating(self.connection, ids[1:], 4)
        self.assertEqual(self.second_record(self.lone_jpg), self.second_record(copy))
        self.reopen()
        self.assertEqual([self.id_of(self.lone_jpg), self.id_of(copy)], ids)
        self.assertEqual([self.record(path)["app_rating"] for path in (self.lone_jpg, copy)], [3, 4])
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
        # One record for two copies of a JPG, as sources have it.
        gone = self.id_of(backup)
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
        self.assertEqual(get_asset_tags(self.connection, self.id_of(backup)), ["harbour"])
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM asset_visual WHERE dup_group IS NOT NULL").fetchone()[0], 0)
        # A RAW that was only ever read as a source isn't put in the library
        # without the user's import.
        self.assertIsNone(self.record(self.lone_raw))
        self.import_folder(self.trip, backup.parent)
        self.assert_one_record_a_file([*self.files, backup])
        self.assertEqual(len(self.shown()), 4)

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

    def test_a_catalog_that_cannot_be_put_right_still_opens(self) -> None:
        self.import_folder()
        from media_workspace.db import source_twins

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
