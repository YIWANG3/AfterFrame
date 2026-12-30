"""What the search box finds, and that its text index (db/search_index.py)
follows every change made to the catalog."""
from __future__ import annotations

import io
import json
import sqlite3
import sys
import tempfile
import time
import unittest
from argparse import Namespace
from contextlib import closing
from pathlib import Path, PureWindowsPath
from unittest import mock

from media_workspace import cli
from media_workspace.db import connect, init_db, search_index
from media_workspace.db.browse import count_image_assets, list_image_assets
from media_workspace.db.collections import (
    add_collection_items,
    create_collection,
    delete_collection,
    remove_collection_items,
    update_collection,
)
from media_workspace.db.tags import merge_tags, rename_tag

PHOTOS = {  # asset_id: (path, metadata)
    "tower": ("/photos/2025 Japan/DSC07153.jpg", {"capture_time": "2025-11-03T18:20:00", "camera_make": "Canon", "camera_model": "Canon EOS R5m2", "lens_model": "RF70-200mm F2.8 L IS USM"}),
    "cat": ("/photos/home/IMG_0012.jpg", {"capture_time": "2024-02-09T08:00:00", "camera_make": "Hasselblad", "camera_model": "CFV 100C/907X", "lens_model": "XCD 35-75@35"}),
    "church": ("/photos/trips/B0030659.jpg", {"capture_time": "2025-06-01T12:00:00", "camera_model": "FC9184"}),
}


class SearchTestCase(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "library.afcatalog" / "catalog.sqlite3"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        init_db(self.db)
        for asset_id, (path, metadata) in PHOTOS.items():
            self.add_photo(asset_id, path, metadata)
        self.caption("tower", "A red tower over the city at night", "TOKYO 2025 大安売り")
        self.caption("cat", "A cat asleep on a sofa", None)
        self.caption("church", "Cathedral at an unknown location", None)
        self.tags("tower", "night", "city")
        self.tags("cat", "pet")
        self.db.execute("INSERT INTO tag_aliases (alias, tag) VALUES ('夜景', 'night')")
        self.place("tower", city_en="Tokyo", city_zh="东京都", admin1="Tokyo", country_code="JP", landmark="Tokyo Tower")
        self.place("church", city_en="Kyoto", city_zh="京都市", admin1="Kyoto", country_code="JP")
        self.db.execute("INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('m', '1', 'arcface', 'h')")
        for group, name in (("p1", "Mimi"), ("p2", None)):
            self.db.execute("INSERT INTO person_groups (group_id, model_id, model_version, name, state) VALUES (?, 'm', '1', ?, 'confirmed')", (group, name))
        self.face("cat", "p1")
        self.face("church", "p2")
        self.db.commit()
        self.album = create_collection(self.db, "秋天的旅行")["collection_id"]
        add_collection_items(self.db, self.album, ["tower"])
        search_index.refresh(self.db)

    def add_photo(self, asset_id: str, path: str, metadata: dict) -> None:
        file = PureWindowsPath(path) if "\\" in path else Path(path)
        self.db.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, "
            "fingerprint, file_size, modified_time, metadata_json) VALUES (?, 'image', ?, ?, ?, ?, ?, 'fp', 1, 'm', ?)",
            (asset_id, path, file.stem, file.stem.lower(), file.stem.lower(), file.suffix, json.dumps(metadata)))
        self.db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, feature_vector_json, resolver_version) "
                        "VALUES (?, ?, 'unmatched', 0, '{}', 'v')", (path, asset_id))

    def caption(self, asset_id: str, caption: str, seen: str | None) -> None:
        self.db.execute("INSERT INTO asset_ai_annotations (asset_id, provider, model, schema_version, caption, detected_text) "
                        "VALUES (?, 'p', 'm', 1, ?, ?)", (asset_id, caption, seen))

    def tags(self, asset_id: str, *tags: str) -> None:
        for tag in tags:
            self.db.execute("INSERT OR IGNORE INTO tags (tag) VALUES (?)", (tag,))
            self.db.execute("INSERT INTO asset_tags (asset_id, tag, source) VALUES (?, ?, 'user')", (asset_id, tag))

    def place(self, asset_id: str, **fields: str) -> None:
        self.db.execute(
            f"INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, "
            f"source, precision_level, {', '.join(fields)}) VALUES (?, 1, 1, 1, 1, 1, 1, 'manual', 'exact', {', '.join('?' * len(fields))})", (asset_id, *fields.values()))

    def face(self, asset_id: str, group: str) -> None:
        self.db.execute(
            "INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, "
            "detection_confidence, embedding_blob) VALUES (?, ?, 'm', '1', '[]', '[]', 'standard', 0.9, x'00')", (f"f_{asset_id}", asset_id))
        self.db.execute("INSERT INTO person_group_faces (group_id, face_id) VALUES (?, ?)", (group, f"f_{asset_id}"))

    def found(self, query: str, **options) -> set[str]:
        rows = {row["asset_id"] for row in list_image_assets(self.db, "all", 50, 0, query, **options)}
        self.assertEqual(count_image_assets(self.db, "all", query, **options), len(rows), query)
        return rows

    def assertFinds(self, expected: dict[str, set[str]]) -> None:
        for query, photos in expected.items():
            with self.subTest(query=query):
                self.assertEqual(self.found(query), photos)


class SearchWordsTest(SearchTestCase):
    def test_everything_known_of_a_photo_finds_it_in_either_language(self) -> None:
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_dirty").fetchone()[0], 0)
        self.assertFinds({
            "mimi": {"cat"}, "MIMI": {"cat"},
            "夜景": {"tower"}, "night": {"tower"},
            "秋天": {"tower"}, "旅行": {"tower"},
            "Tokyo": {"tower"}, "日本": {"tower", "church"}, "japan": {"tower", "church"},
            "2025年11月": {"tower"}, "2025年11月3日": {"tower"}, "2025-11-03": {"tower"}, "november 2025": {"tower"}, "2025年": {"tower", "church"},
            "大安売り": {"tower"}, "安売": {"tower"},
            "hasselblad": {"cat"}, "907X": {"cat"}, "R5m2": {"tower"},
            "70-200": {"tower"}, "70-200mm": {"tower"}, "f/2.8": {"tower"}, "F2.8": {"tower"}, "35-75": {"cat"},
            "7153": {"tower"}, "0012": {"cat"}, "IMG_0012": {"cat"}, "B0030": {"church"},
        })

    def test_a_file_is_found_by_its_whole_name(self) -> None:
        name = Path(self.db.execute("SELECT canonical_path FROM assets WHERE asset_id = 'cat'").fetchone()[0]).name
        self.assertFinds({name: {"cat"}, name.upper(): {"cat"}, f"{name}x": set()})
        # Not one that has the same letters between other marks, nor more of them.
        self.add_photo("under", "/photos/a/IMG_2025-01-02.jpg", {})
        self.add_photo("dash", "/photos/a/IMG-2025-01-02.jpg", {})
        self.add_photo("raw", "/photos/raw/DSC 1.CR3", {})
        self.db.execute("UPDATE image_lookup_registry SET raw_asset_id = 'raw' WHERE image_asset_id = 'dash'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            "IMG_2025-01-02.jpg": {"under"}, "IMG-2025-01-02.JPG": {"dash"}, "IMG 2025.jpg": set(), "IMG.2025-01-02.jpg": set(),
            "IMG_2025-01-02": {"under", "dash"}, "2025-01-02.jpg": set(), "IMG%2025-01-02.jpg": set(),
        })
        self.assertIn("dash", self.found('"DSC 1.cr3"'))  # its RAW's name

    def test_what_is_in_a_folder_is_found_by_its_path(self) -> None:
        self.add_photo("windows", r"D:\Photos\2025_11\snow.jpg", {})
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            "/photos/2025 Japan/": {"tower"}, "/photos/2025 Japan/DSC07153.jpg": {"tower"}, "/photos/home/": {"cat"},
            "photos/trips": {"church"}, "/PHOTOS/tri": {"church"}, "/photos/2025 Japan/cat": set(),
            '"/photos/2025 Japan/DSC07153.jpg"': {"tower"}, '"/photos/home Japan/DSC07153.jpg"': set(),
            r"D:\Photos\2025_11": {"windows"}, r"d:\photos\2025_11\snow.jpg": {"windows"}, r"Photos\2025x11": set(),
            "D:/Photos/2025_11/snow.jpg": {"windows"}, "photos/2025_11": {"windows"}, r"D:\Photos\2025%11": set(), r"D:\Photos\2025-11": set(),
        })

    def test_what_a_phrase_saved_before_there_was_an_index_finds_now(self):
        """It was looked up as '%red fox%'. db/migrations.py puts it in
        quotation marks, which is the nearest there is, and not the same."""
        captions = {"as it is": "red fox", "part of a word": "infrared fox", "a hyphen": "red-fox", "a plural": "red foxes", "two fields": "red", "far apart": "a fox that is red"}
        for number, (name, caption) in enumerate(captions.items()):
            self.add_photo(name, f"/x/{number}.jpg", {})
            self.db.execute("UPDATE assets SET user_description = ? WHERE asset_id = ?", (caption, name))
        self.tags("two fields", "fox")
        self.db.commit()
        search_index.refresh(self.db)
        before = {name for name, caption in captions.items() if "red fox" in caption}
        now = self.found('"red fox"')
        self.assertEqual((before - now, now - before), ({"part of a word"}, {"a hyphen"}))
        self.assertEqual(self.found("red fox"), {*now, "two fields", "far apart"})

    def test_a_place_on_disk_is_nothing_but_that(self):
        """Not the words of a path in a caption, a tag or a sign, and not the
        same folder further down when it is there from the top."""
        for asset_id, path in (("one", r"D:\My Photos\Tokyo\img.jpg"), ("two", r"D:\My Other Photos\Tokyo\img.jpg"), ("three", r"D:\My\folder\Photos\Tokyo\img.jpg"),
                               ("said", "/elsewhere/a.jpg"), ("nas", r"\\nas\portrait\5星\b.jpg"), ("copy", "/Volumes/Old/photos/home/c.jpg"),
                               ("accent", "/photos/Cafe\u0301/d.jpg")):
            self.add_photo(asset_id, path, {})
        self.db.execute("UPDATE assets SET user_description = 'D My Photos Tokyo img jpg nas portrait photos home' WHERE asset_id = 'said'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            '"D:\\My Photos\\Tokyo\\img.jpg"': {"one"}, '"D:/My Photos/Tokyo/img.jpg"': {"one"}, '"d:/my photos/"': {"one"},
            r"\\nas\portrait\5星": {"nas"}, "//nas/portrait/": {"nas"}, "/photos/home/": {"cat"}, "/Old/photos/home/": {"copy"}, "/photos/Café/": {"accent"},
        })

    def test_a_file_is_found_by_its_whole_path(self) -> None:
        """disk_names.json is also what the box is tested with, which looks
        up a list of files in another way (utils/pickList.js)."""
        names = json.loads((Path(__file__).parent / "disk_names.json").read_text(encoding="utf-8"))["one"]
        for number, name in enumerate(names):
            path = name if "/" in name or "\\" in name else f"/one/{name}"
            self.add_photo(f"it{number}", path, {})
            self.add_photo(f"copy{number}", f"{path}.bak.jpg", {})
        self.db.commit()
        search_index.refresh(self.db)
        for number, name in enumerate(names):
            self.assertFinds({f'"{name}"': {f"it{number}"}})
            if "/" in name or "\\" in name:  # typed on: the start of the other one's
                self.assertFinds({f'"{name}.b"': {f"copy{number}"}})

    def test_a_word_is_a_word(self) -> None:
        # "cat" is neither Cathedral nor location; 京都 is not 东京都.
        self.assertFinds({"cat": {"cat"}, "cats": {"cat"}, "京都": {"church"}, "东京": {"tower"}, "東京": {"tower"}})

    def test_the_names_people_use(self) -> None:
        self.db.execute("UPDATE asset_locations SET country_code = 'CN', city_en = 'San Francisco', city_zh = '旧金山' WHERE asset_id = 'church'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            "中国": {"church"}, "China": {"church"}, "SF": {"church"},
            "佳能": {"tower"}, "哈苏": {"cat"}, "R5 Mark II": {"tower"}, "R5 II": {"tower"}, "R5II": set(),
            "Nov 2025": {"tower"}, "Jun 2025": {"church"}, "2025/11/3": {"tower"}, "2025.11.03": {"tower"},
            "2025-6": {"church"}, "2025年06月": {"church"}, "2025年11月03日": {"tower"},
            # In the name of the city, which says nothing of a mountain.
            "山": set(), "旧金山": {"church"}, "秋": set(), "安": {"tower"},
        })

    def test_lenses_apertures_and_contractions(self) -> None:
        for asset_id, lens in (("cat", "XF35mmF1.4 R"), ("church", "XF35mmF2 R WR")):
            self.db.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.lens_model', ?) WHERE asset_id = ?", (lens, asset_id))
        self.db.execute("UPDATE asset_ai_annotations SET detected_text = \"DON'T WALK\" WHERE asset_id = 'church'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            "35mm": {"cat", "church"}, "f/1.4": {"cat"}, "F1.4": {"cat"}, "f/2": {"church"}, "f/2.8": {"tower"},
            "XF35mmF2": {"church"}, "dont": {"church"}, "don't": {"church"}, "don’t walk": {"church"},
        })

    def test_a_word_typed_almost_to_its_end(self) -> None:
        # The index has their stems: govern, commerci, fujiyama.
        self.db.execute("UPDATE assets SET user_description = 'Government office' WHERE asset_id = 'cat'")
        self.db.execute("UPDATE assets SET user_description = 'commercial parking, Fujiyama' WHERE asset_id = 'church'")
        self.db.execute("UPDATE assets SET user_description = 'governor comes to a park' WHERE asset_id = 'tower'")
        self.db.commit()
        search_index.refresh(self.db)
        word = "government"
        self.assertFinds({word[:n]: {"cat"} for n in range(7, len(word) + 1)})
        self.assertFinds({"commercial"[:n]: {"church"} for n in range(5, 11)})
        self.assertFinds({"parki": {"church"}, "fujiy": {"church"}, "governx": set(), "gov": {"cat", "tower"}})
        # An s at the end is not taken for a plural of what isn't there.
        self.db.execute("UPDATE assets SET user_description = 'pasta by the glass, Zürich' WHERE asset_id = 'cat'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({"pas": {"cat"}, "gas": set(), "glas": {"cat"}, "pars": set(), "zuri": {"cat"}, "parks": {"church", "tower"}})

    def test_one_character_is_a_word_where_it_stands_alone(self) -> None:
        for name, asset_id in {"3 黑白 24 张": "cat", "旧金山张家": "church"}.items():
            add_collection_items(self.db, create_collection(self.db, name)["collection_id"], [asset_id])
        search_index.refresh(self.db)
        self.assertFinds({"3 黑白 24 张": {"cat"}, "张": {"cat"}, "張": {"cat"}, "张家": {"church"}, "山": set(), "24张": {"cat"}})

    def test_chinese_finds_what_is_written_in_english(self) -> None:
        self.db.execute("UPDATE assets SET user_description = 'A red lantern on a bridge' WHERE asset_id = 'cat'")
        self.db.execute("UPDATE assets SET stem = 'lantern', canonical_path = '/lantern.jpg' WHERE asset_id = 'church'")
        self.db.commit()
        search_index.refresh(self.db)
        # What a photo shows, not what its file is called; and words, not letters.
        self.assertFinds({"灯笼": {"cat"}, "桥": {"cat"}, "灯笼 桥": {"cat"}, "灯笼 夜景": set(), "lantern": {"cat", "church"}, "火箭": set()})

    def test_a_name_is_not_an_inflected_word(self) -> None:
        self.db.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2025-03-09T10:00:00') WHERE asset_id = 'cat'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({
            "Mark": {"tower"}, "R5 Mark II": {"tower"}, '"Mark II"': {"tower"}, "March": {"cat"}, "March 2025": {"cat"}, "20250309": {"cat"},
            # No photo has these words: not typed to the end, nor inflected.
            "marking": set(), "markings": set(), "marched": set(), "marching": set(), "Canons": set(),
            "hassel": {"cat"}, "Hasselbla": {"cat"}, "marc": {"cat"},
        })
        self.db.execute("UPDATE assets SET user_description = 'road markings, a marching band' WHERE asset_id = 'church'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertFinds({"marking": {"church"}, "marching": {"church"}})

    def test_the_last_word_may_still_be_being_typed(self) -> None:
        self.assertFinds({"cath": {"church"}, "japan tow": {"tower"}, "tow japan": set(), "cath ": set(), '"cath"': set()})

    def test_every_term_has_to_be_there_wherever_it_is(self) -> None:
        self.assertFinds({
            "日本 night": {"tower"}, "mimi 夜景": set(), "日本 2025年6月": {"church"}, "东京R5m2": {"tower"},
            '"red tower"': {"tower"}, '"tower red"': set(), "tower red": {"tower"}, "“red tower”": {"tower"},
            # One value of a field doesn't run on into the next.
            '"night city"': set(),
        })

    def test_what_a_query_language_would_trip_over(self) -> None:
        for query in ('"', "*", "AND", "OR cat", "NOT", "tag:night", "(", "cat)", "a\"b", "-", "^cat", "cat*", "{", "%", "_", "\x00", "'", "🐈"):
            with self.subTest(query=query):
                self.found(query)
        self.assertEqual(self.found(" ".join(f"w{n}" for n in range(300))), set())
        self.assertEqual(self.found("tower " * 300), {"tower"})

    def test_a_sight_is_found_by_both_its_names(self) -> None:
        search_index._sight_names.cache_clear()
        self.addCleanup(search_index._sight_names.cache_clear)
        names = mock.Mock()
        names.search.return_value = [{"en": "Tokyo Tower Museum", "zh": "铁塔博物馆"}, {"en": "Tokyo Tower", "zh": "东京铁塔"}]
        with mock.patch("media_workspace.place_search.load_place_names", return_value=names):
            self.db.execute("UPDATE asset_locations SET landmark = 'Tokyo Tower '")
            self.db.commit()
            search_index.refresh(self.db)
        self.assertFinds({"铁塔": {"tower", "church"}, "博物馆": set()})


class SearchFollowsTest(SearchTestCase):
    def after(self, change, *, noted: set[str]) -> None:
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_dirty").fetchone()[0], 0)
        change()
        self.db.commit()
        self.assertEqual({row[0] for row in self.db.execute("SELECT asset_id FROM search_dirty")}, noted)
        search_index.refresh(self.db)

    def test_names_tags_places_and_collections_that_change(self) -> None:
        run = self.db.execute
        self.after(lambda: run("UPDATE person_groups SET name = 'Ann' WHERE group_id = 'p2'"), noted={"church"})
        self.assertFinds({"ann": {"church"}})
        self.after(lambda: run("UPDATE person_group_faces SET group_id = 'p1' WHERE face_id = 'f_church'"), noted={"church"})
        self.assertFinds({"ann": set(), "mimi": {"cat", "church"}})
        self.after(lambda: run("UPDATE person_group_faces SET membership_state = 'rejected' WHERE face_id = 'f_church'"), noted={"church"})
        self.after(lambda: run("UPDATE person_groups SET state = 'ignored' WHERE group_id = 'p1'"), noted={"cat", "church"})
        self.assertFinds({"mimi": set()})

        self.after(lambda: rename_tag(self.db, "pet", "kitty"), noted={"cat"})
        self.assertFinds({"kitty": {"cat"}})
        self.after(lambda: merge_tags(self.db, ["city"], "night"), noted={"tower"})
        self.after(lambda: run("DELETE FROM tag_aliases WHERE alias = '夜景'"), noted={"tower"})
        self.assertFinds({"夜景": set()})

        self.after(lambda: run("UPDATE asset_locations SET city_en = 'Osaka', city_zh = '大阪市' WHERE asset_id = 'church'"), noted={"church"})
        self.assertFinds({"大阪": {"church"}, "京都": set()})
        self.after(lambda: run("DELETE FROM asset_locations WHERE asset_id = 'church'"), noted={"church"})
        self.assertFinds({"大阪": set()})

        self.after(lambda: update_collection(self.db, self.album, name="红叶"), noted={"tower"})
        self.assertFinds({"红叶": {"tower"}, "秋天": set()})
        self.after(lambda: add_collection_items(self.db, self.album, ["cat"]), noted={"cat"})
        self.after(lambda: remove_collection_items(self.db, self.album, ["tower"]), noted={"tower"})
        self.assertFinds({"红叶": {"cat"}})
        self.after(lambda: delete_collection(self.db, self.album), noted={"cat"})
        self.assertFinds({"红叶": set()})

    def test_photos_that_come_change_and_go(self) -> None:
        self.after(lambda: self.add_photo("new", "/photos/new/HELLO.jpg", {}), noted={"new"})
        self.assertFinds({"hello": {"new"}})
        self.after(lambda: self.db.execute("UPDATE assets SET user_description = 'grandma' WHERE asset_id = 'new'"), noted={"new"})
        self.assertFinds({"grandma": {"new"}})
        # Rating or flagging a photo changes none of its words.
        self.after(lambda: self.db.execute("UPDATE assets SET app_rating = 5, updated_at = 'now'"), noted=set())
        self.after(lambda: (self.db.execute("DELETE FROM image_lookup_registry WHERE image_asset_id = 'new'"),
                            self.db.execute("DELETE FROM assets WHERE asset_id = 'new'")), noted={"new"})
        self.assertFinds({"hello": set()})
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_docs").fetchone()[0], len(PHOTOS))
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_index").fetchone()[0], len(PHOTOS))

    def test_an_upsert_of_a_photo_already_noted(self) -> None:
        # The trigger runs under the outer statement's conflict policy.
        for _ in range(2):
            self.db.execute("INSERT INTO asset_tags (asset_id, tag, source) VALUES ('cat', 'pet', 'ai') "
                            "ON CONFLICT(asset_id, tag) DO UPDATE SET source = excluded.source")
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_dirty").fetchone()[0], 1)

    def test_a_photo_is_where_its_raw_was_taken(self) -> None:
        self.add_photo("raw", "/photos/raw/IMG_0012.CR3", {})
        self.db.execute("DELETE FROM image_lookup_registry WHERE image_asset_id = 'raw'")
        self.db.commit()
        search_index.refresh(self.db)
        self.after(lambda: self.db.execute("UPDATE image_lookup_registry SET raw_asset_id = 'raw', match_status = 'auto_bound' WHERE image_asset_id = 'cat'"), noted={"cat"})
        self.after(lambda: self.place("raw", city_en="Osaka", city_zh="大阪市"), noted={"cat", "raw"})
        self.assertFinds({"大阪": {"cat"}, "osaka": {"cat"}})
        # Unless somebody put the photo somewhere else by hand (facets._LOCATION_OWNER).
        self.after(lambda: self.place("cat", city_en="Nara", city_zh="奈良市"), noted={"cat"})
        self.assertFinds({"大阪": set(), "奈良": {"cat"}})
        self.after(lambda: self.db.execute("DELETE FROM asset_locations WHERE asset_id = 'cat'"), noted={"cat"})
        self.after(lambda: self.db.execute("UPDATE asset_locations SET city_en = 'Kobe', city_zh = '神户市' WHERE asset_id = 'raw'"), noted={"cat", "raw"})
        self.assertFinds({"大阪": set(), "神户": {"cat"}})
        self.after(lambda: self.db.execute("UPDATE image_lookup_registry SET raw_asset_id = NULL WHERE image_asset_id = 'cat'"), noted={"cat"})
        self.assertFinds({"神户": set()})

    def test_refresh_leaves_the_catalog_to_whoever_is_writing(self) -> None:
        self.tags("cat", "indoors")
        self.db.commit()
        with closing(connect(self.path)) as other:
            other.execute("BEGIN IMMEDIATE")
            self.assertEqual(search_index.refresh(self.db, wait_ms=0), 0)
            other.rollback()
        self.assertEqual(self.db.execute("PRAGMA busy_timeout").fetchone()[0], 5000)
        self.assertEqual(search_index.refresh(self.db, limit=1), 1)

    def test_a_search_takes_in_a_few_changes_itself_and_leaves_many(self) -> None:
        self.db.execute("UPDATE person_groups SET name = 'Ann' WHERE group_id = 'p2'")
        self.db.commit()
        with mock.patch.object(search_index, "AT_ONCE", 0):
            search_index.catch_up(self.db)
        self.assertEqual(self.found("ann"), set())
        search_index.catch_up(self.db)
        self.assertEqual(self.found("ann"), {"church"})

    def test_what_could_not_be_taken_in_is_asked_for_again(self) -> None:
        self.addCleanup(search_index._fell_short.clear)
        for everything in (False, True):
            search_index._fell_short.clear()
            self.tags("cat", f"indoors{everything}")
            self.db.commit()
            with closing(connect(self.path)) as other, mock.patch.object(search_index, "refresh", lambda *_, **__: 0):
                other.execute("BEGIN IMMEDIATE")
                search_index.catch_up(self.db, everything=everything)
            self.assertTrue(search_index._fell_short.is_set())
            search_index._fell_short.clear()
            search_index.catch_up(self.db, everything=everything)
            self.assertFalse(search_index._fell_short.is_set())

    def test_another_version_of_the_index_is_built_anew(self) -> None:
        self.db.execute("UPDATE app_settings SET value_json = '0' WHERE setting_key = 'search_index_version'")
        self.db.execute("PRAGMA user_version = 0")
        self.db.commit()
        init_db(self.db)
        self.assertEqual(search_index.refresh(self.db), len(PHOTOS))
        self.assertFinds({"tower": {"tower"}, "mimi": {"cat"}})


class SavedSearchTest(SearchTestCase):
    def test_the_commands_that_evaluate_a_saved_search_take_in_what_changed(self) -> None:
        saved = create_collection(self.db, "Indoors", "smart", json.dumps({"search": "indoors"}))["collection_id"]
        self.db.commit()

        def run(*arguments: str) -> list:
            out = io.StringIO()
            with mock.patch.object(sys, "stdout", out):
                self.assertEqual(cli.main(["--catalog", str(self.path.parent), *arguments]), 0)
            return json.loads(out.getvalue())

        self.tags("cat", "indoors")
        self.db.commit()
        self.assertEqual({row["name"]: row["item_count"] for row in run("list-collections")}["Indoors"], 1)
        self.tags("church", "indoors")
        self.db.commit()
        node, = run("collection-files", "--tree", "--collection-id", saved)
        self.assertEqual(len(node["photos"]), 2)

    def test_what_is_written_down_waits_for_every_photo(self) -> None:
        saved = create_collection(self.db, "Indoors", "smart", json.dumps({"search": "indoors"}))["collection_id"]
        for photo in PHOTOS:
            self.tags(photo, "indoors")
        self.db.commit()

        def run(*arguments: str) -> list:
            out = io.StringIO()
            with mock.patch.object(sys, "stdout", out), mock.patch.object(search_index, "AT_ONCE", 1):
                self.assertEqual(cli.main(["--catalog", str(self.path.parent), *arguments]), 0)
            return json.loads(out.getvalue())

        browse = ("browse-images", "--status", "all", "--base", '{"search": "indoors"}')
        self.assertEqual(run(*browse), [])  # the grid doesn't wait
        with closing(connect(self.path)) as other, mock.patch.object(search_index, "_refresh_batch", return_value=0):
            other.execute("BEGIN IMMEDIATE")
            with self.assertRaisesRegex(sqlite3.OperationalError, "locked"):
                run(*browse, "--complete")
        self.assertEqual(len(run(*browse, "--complete")), 3)
        self.db.execute("UPDATE asset_tags SET source = 'ai'")
        self.db.commit()
        node, = run("collection-files", "--tree", "--collection-id", saved)
        self.assertEqual(len(node["photos"]), 3)


class ResidentSidecarTest(SearchTestCase):
    def test_it_takes_photos_in_once_it_is_idle(self) -> None:
        self.tags("cat", "indoors")
        self.db.commit()

        class Requests:
            def __iter__(self):
                yield json.dumps({"id": 1, "argv": ["list-active-jobs"]}) + "\n"
                deadline = time.monotonic() + 20
                with closing(sqlite3.connect(path)) as db:
                    while time.monotonic() < deadline and db.execute("SELECT 1 FROM search_dirty LIMIT 1").fetchone():
                        time.sleep(0.02)

        path = self.path
        with mock.patch.object(search_index.Keeper, "QUIET", 0.01), mock.patch.object(sys, "stdin", Requests()), \
                mock.patch.object(sys, "stdout", io.StringIO()):
            cli._serve_loop(Namespace(catalog=self.path.parent))
        self.assertEqual(self.db.execute("SELECT count(*) FROM search_dirty").fetchone()[0], 0)
        self.assertFinds({"indoors": {"cat"}})

    def test_it_says_when_an_answer_that_fell_short_can_be_asked_for_again(self) -> None:
        create_collection(self.db, "Indoors", "smart", json.dumps({"search": "indoors"}))
        out = io.StringIO()

        def lines():
            return [json.loads(line) for line in out.getvalue().splitlines()]

        def requests(count):
            for number in range(count):
                yield json.dumps({"id": number, "argv": ["list-collections"]}) + "\n"
                deadline = time.monotonic() + 20
                while time.monotonic() < deadline and not self.db.execute("SELECT NOT EXISTS (SELECT 1 FROM search_dirty)").fetchone()[0]:
                    time.sleep(0.02)
                time.sleep(0.1)

        def serve(count):
            out.truncate(0)
            out.seek(0)
            with mock.patch.object(search_index.Keeper, "QUIET", 0.01), mock.patch.object(sys, "stdin", requests(count)), mock.patch.object(sys, "stdout", out):
                cli._serve_loop(Namespace(catalog=self.path.parent))
            return [("indexed" if "indexed" in line else [row["item_count"] for row in json.loads(line["stdout"]) if row["name"] == "Indoors"])
                    for line in lines() if "ready" not in line]

        self.tags("cat", "indoors")
        self.db.commit()
        with mock.patch.object(search_index, "AT_ONCE", 0):
            self.assertEqual(serve(2), [[0], "indexed", [1]])
        # A few changes are taken in before the answer: nothing to say.
        self.tags("church", "indoors")
        self.db.commit()
        self.assertEqual(serve(1), [[2]])


if __name__ == "__main__":
    unittest.main()
