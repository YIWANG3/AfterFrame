"""The search box's answer: words, pictures, conditions and places in one list
(find.py). The picture model is played by a few axes, one per thing seen."""
import json
import os
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import numpy as np

from media_workspace import find as finder
from media_workspace import picture_model, search_query
from media_workspace.catalog import CatalogPaths
from media_workspace.cli import main
from media_workspace.db import connect, init_db, list_image_assets, locate_image_asset, search_index
from media_workspace.db.browse import Found, browse_collection, count_image_assets, get_facet_values
from media_workspace.db.collections import add_collection_items, create_collection
from media_workspace.db.locations import set_manual_asset_location

AXES = {"cat": 0, "猫": 0, "beach": 1, "海边": 1, "seaside": 1, "sunset": 2, "日落": 2, "golden gate bridge": 3, "金门大桥": 4}


def vector(**seen):
    result = np.zeros(picture_model.DIMENSIONS, dtype="<f2")
    for name, amount in seen.items():
        result[AXES[name]] = amount
    return result.tobytes()


class Model:
    """Says what a text is about: one axis for every word it knows."""

    asked: list[str] = []

    def __call__(self, text):
        self.asked.append(text)
        result = np.zeros(picture_model.DIMENSIONS, dtype=np.float32)
        for part in (text.lower(), *text.lower().replace(",", " ").split()):
            if part in AXES:
                result[AXES[part]] = 1
        result[-1] = 0 if result.any() else 1
        return result / np.linalg.norm(result)


by_chance = finder._by_chance


class FindTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve() / "test.afcatalog"
        self.root.mkdir()
        self.enterContext(patch.dict(os.environ, AFTERFRAME_SEMANTIC_DIR=str(self.root / "model")))
        self.enterContext(patch.object(finder.picture_model, "available", return_value=True))
        self.installed = self.enterContext(patch.object(finder.picture_model, "installed", return_value=True))
        self.encoder = self.enterContext(patch.object(finder.picture_model, "TextEncoder", side_effect=Model))
        self.enterContext(patch.object(finder, "_common", return_value=np.zeros(picture_model.DIMENSIONS, np.float32)))
        self.enterContext(patch.object(finder, "_reader", finder._Reader()))
        self.enterContext(patch.object(finder, "_vectors", None))
        self.enterContext(patch.object(Model, "asked", []))
        self.db = connect(CatalogPaths(self.root).db_path)
        self.addCleanup(self.db.close)
        init_db(self.db)

    def photo(self, key, *, tags=(), caption=None, taken=None, at=None, seen=None, **columns):
        metadata = {"capture_time": taken, **columns}
        self.db.execute("""
            INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size,
                                modified_time, metadata_json)
            VALUES (?, 'image', ?, ?, ?, ?, '.jpg', 'f', 1, 'm', ?)""",
            (key, f"/photos/{key}.jpg", key, key, key, json.dumps({k: v for k, v in metadata.items() if v is not None})))
        self.db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version) VALUES (?, ?, 'unmatched', 't')",
                        (f"/photos/{key}.jpg", key))
        self.db.executemany("INSERT INTO asset_tags (asset_id, tag) VALUES (?, ?)", [(key, tag) for tag in tags])
        if caption:
            self.db.execute("UPDATE assets SET user_description = ? WHERE asset_id = ?", (caption, key))
        if at:
            set_manual_asset_location(self.db, key, *at)
        if seen:
            self.see(key, **seen)
        self.db.commit()

    def see(self, key, **seen):
        self.db.execute("""INSERT OR REPLACE INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
                           VALUES (?, ?, ?, 'f', 1, 'm')""", (key, picture_model.MODEL, vector(**seen)))
        self.db.commit()

    def find(self, text, **options):
        return finder.find(self.db, text, **options)

    def shown(self, answer, sort="relevance", **view):
        found = Found.read(json.dumps(answer))
        return [row["asset_id"] for row in list_image_assets(self.db, "all", search=found, sort=sort, **view)]

    def test_words_and_pictures_are_one_list(self):
        self.photo("tagged", tags=["cat"], seen={"cat": 0.11})
        self.photo("captioned", caption="a cat asleep", seen={"cat": 0.12})
        self.photo("seen", seen={"cat": 0.13})
        self.photo("a-little", seen={"cat": 0.06})
        self.photo("other", seen={"beach": 0.13})
        answer = self.find("cat")
        # A tag says more than a caption, either more than the picture alone.
        self.assertEqual(answer["ids"], ["tagged", "captioned", "seen"])
        self.assertEqual(answer["weaker"], ["a-little"])
        self.assertEqual((answer["words"], answer["conditions"], answer["pictures"]), ("cat", [], "used"))
        self.assertEqual(self.shown(answer), ["tagged", "captioned", "seen"])
        self.assertEqual(self.shown(answer, sort="name-asc"), ["captioned", "seen", "tagged"])

    def test_nothing_is_near_enough_to_what_the_library_does_not_have(self):
        self.photo("one", seen={"cat": 0.02})
        self.photo("two", seen={"cat": 0.022, "beach": 0.12})
        answer = self.find("cat")
        self.assertEqual((answer["ids"], answer["weaker"]), ([], ["two", "one"]))
        self.assertEqual(self.shown(answer), [])
        # A photo that is called that is there. It says nothing for the others.
        self.photo("named", tags=["cat"], seen={"cat": 0.01})
        answer = self.find("cat")
        self.assertEqual((answer["ids"], answer["weaker"]), (["named"], ["two", "one"]))

    def test_a_word_on_one_photo_lets_no_other_through(self):
        for number in range(100):
            self.photo(f"white{number:03}", seen={"cat": 0.005}, taken="2025-05-01T10:00:00")
        self.photo("tagged", tags=["cat"], seen={"cat": 0.005}, taken="2024-05-01T10:00:00")
        for text, ids in (("2025年 cat", []), ("cat", ["tagged"])):
            answer = self.find(text)
            self.assertEqual((answer["ids"], len(answer["weaker"])), (ids, 100), text)

    def test_what_lets_a_photo_through_is_what_it_is_shown_for(self):
        """Only the English word gets past the line: the photos are the ones
        near to that, not the ones near to both words."""
        with patch.dict(AXES, {"猫": 5}), patch.object(finder, "_by_chance", return_value=0.08):
            self.photo("english", seen={"cat": 0.1})
            self.photo("both", seen={"cat": 0.055, "猫": 0.055})
            answer = self.find("猫")
            self.assertEqual((answer["ids"], answer["weaker"]), (["english"], ["both"]))
            # Together they get past it, and are asked together.
            self.see("both", cat=0.09, 猫=0.09)
            self.assertEqual(self.find("猫")["ids"], ["both", "english"])

    def test_a_line_nothing_gets_past_is_worth_nothing(self):
        """The evaluation (scripts/search-eval) counts what is shown."""
        with patch.object(sys, "path", [str(Path(__file__).parents[1] / "scripts" / "search-eval"), *sys.path]):
            from score import score_visual
        for number in range(3):
            self.photo(f"p{number}", seen={"cat": 0.13})

        def scored():
            answer = self.find("cat")
            photos = self.shown(answer)
            return score_visual([*photos, *answer["weaker"]], len(photos), {"p0", "p1", "p2"}, {"p0", "p1", "p2"}, {"p0", "p1", "p2"})

        self.assertEqual((scored().total, scored().blank), (1.0, 0.0))
        with patch.object(finder, "_by_chance", return_value=10.0):
            self.assertEqual((scored().total, scored().blank, scored().hidden), (0.0, 1.0, 1.0))

    def test_more_photos_come_near_a_text_by_chance(self):
        self.photo("tower", seen={"cat": 0.06})
        self.photo("other", seen={"beach": 0.12})
        self.assertEqual(self.find("cat")["ids"], ["tower"])
        with patch.object(finder, "_by_chance", lambda _count: by_chance(6000)):
            self.assertEqual(self.find("cat")["ids"], [])
        by_size = [by_chance(count) for count in (1, 13, 100, 1000, 6000, 10_000)]
        self.assertEqual(by_size, sorted(by_size))
        self.assertGreater(by_size[0], 0)
        self.assertAlmostEqual(by_size[4], 0.073, places=3)
        self.assertEqual(by_chance(1_000_000), by_size[-1])

    def test_what_is_near_is_measured_by_the_library_not_by_the_place(self):
        for number in range(6):
            self.photo(f"cat{number}", seen={"cat": 0.13})
        self.photo("dull", seen={"cat": 0.07}, taken="2024-05-01T10:00:00")
        self.db.executescript("""INSERT INTO collections (collection_id, name, kind) VALUES ('trip', 'Trip', 'manual');
                                 INSERT INTO collection_items (collection_id, asset_id) VALUES ('trip', 'dull');""")
        answer = self.find("cat", place={"collectionId": "trip"})
        self.assertEqual((answer["ids"], answer["weaker"]), ([], ["dull"]))

    def test_what_else_is_asked_for_is_measured_by_those_photos(self):
        for number in range(6):
            self.photo(f"cat{number}", seen={"cat": 0.13})
        self.photo("dull", seen={"cat": 0.07}, taken="2024-05-01T10:00:00", camera_model="X2D", camera_make="Hasselblad", at=(47.37, 8.54))
        self.photo("duller", seen={"cat": 0.06}, taken="2023-05-01T10:00:00")
        self.db.execute("UPDATE asset_locations SET city_en = 'Zurich', city_zh = '苏黎世'")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertNotIn("dull", self.find("cat")["ids"])
        # The nearest there is with that date, that camera, or there.
        for text in ("cat 2024年5月", "哈苏 cat", "X2D cat", "苏黎世 cat"):
            self.assertIn("dull", self.find(text)["ids"], text)
        # But not whatever there is.
        answer = self.find("cat 2023年5月")
        self.assertEqual((answer["ids"], answer["weaker"]), ([], ["duller"]))
        # Typed or set in the filter bar, it is the same question.
        for month, first, last in (("2024年5月", "2024-05-01", "2024-05-31"), ("2023年5月", "2023-05-01", "2023-05-31")):
            typed, chosen = self.find(f"cat {month}"), self.find("cat", place={"filters": {"date_from": first, "date_to": last}})
            self.assertEqual((typed["ids"], typed["weaker"]), (chosen["ids"], chosen["weaker"]), month)

    def test_conditions_hold_for_every_photo(self):
        self.photo("wanted", taken="2025-07-01T10:00:00", seen={"sunset": 0.13}, camera_model="X2D", camera_make="Hasselblad")
        self.photo("another-year", taken="2024-07-01T10:00:00", seen={"sunset": 0.13}, camera_model="X2D", camera_make="Hasselblad")
        self.photo("another-camera", taken="2025-07-01T10:00:00", tags=["日落"], camera_model="Canon EOS R5", camera_make="Canon")
        answer = self.find("2025年用哈苏拍的日落")
        self.assertEqual([condition["kind"] for condition in answer["conditions"]], ["date", "camera"])
        self.assertEqual((answer["ids"], self.shown(answer)), (["wanted"], ["wanted"]))
        # One of them taken off.
        answer = self.find("2025年用哈苏拍的日落", ignore=["camera"])
        self.assertEqual([condition["kind"] for condition in answer["conditions"]], ["date"])
        # Conditions alone: the gallery has them all, in its own order.
        answer = self.find("2025年")
        self.assertEqual((answer["ids"], answer["pictures"]), ([], "unused"))
        self.assertEqual(self.shown(answer), ["another-camera", "wanted"])
        self.encoder.assert_called_once()

    def test_a_place_moves_photos_up_and_down_but_leaves_none_out(self):
        self.photo("there", at=(35.68, 139.76), seen={"beach": 0.1})
        self.photo("nowhere", seen={"beach": 0.12})
        self.photo("elsewhere", at=(47.37, 8.54), seen={"beach": 0.13})
        self.photo("there-inside", at=(35.68, 139.76), seen={"cat": 0.1})
        city = self.db.execute("SELECT city_zh FROM asset_locations WHERE asset_id = 'there'").fetchone()[0]
        self.assertTrue(city)
        answer = self.find("东京海边")
        self.assertEqual((answer["words"], answer["ids"], answer["weaker"]), ("东京 海边", ["there", "nowhere"], ["elsewhere"]))
        # The place alone is looked up; there is nothing to see in it.
        answer = self.find("东京")
        self.assertEqual((sorted(answer["ids"]), answer["pictures"]), (["there", "there-inside"], "unused"))

    def test_without_the_model_words_and_conditions_still_find(self):
        self.photo("tagged", tags=["日落"])
        self.photo("seen", seen={"sunset": 0.13})
        self.installed.return_value = False
        answer = self.find("日落")
        self.assertEqual((answer["ids"], answer["weaker"], answer["pictures"]), (["tagged"], [], "missing"))
        self.installed.return_value = True
        self.assertCountEqual(self.find("日落")["ids"], ["tagged", "seen"])
        self.db.execute("DELETE FROM asset_semantic")
        self.assertEqual(self.find("日落")["pictures"], "empty")

    def test_what_only_names_a_photo_is_not_looked_for_in_pictures(self):
        self.photo("DSCF1234", seen={"cat": 0.13})
        self.photo("shot", camera_model="X2D", camera_make="Hasselblad", seen={"sunset": 0.12})
        self.photo("open", caption="OPEN")
        for text in ("DSCF1234", "哈苏", "OPEN", "1234"):
            self.assertEqual(self.find(text)["pictures"], "unused", text)
        # A number is found inside a file's name, also next to what is seen.
        for text in ("1234 cat", "DSCF1234 cat"):
            self.assertEqual(self.find(text)["ids"], ["DSCF1234"], text)
        self.assertEqual(self.find("9234 cat")["ids"], [])
        # The camera has to be the one; the picture says the rest.
        self.photo("phone", camera_model="Pixel", seen={"sunset": 0.13})
        self.assertEqual(self.find("哈苏 日落")["ids"], ["shot"])

    def test_chinese_is_asked_in_english_too_and_a_sight_by_its_name(self):
        self.photo("bridge", seen={"golden gate bridge": 0.13})
        self.assertEqual(self.find("金门大桥")["ids"], ["bridge"])
        self.assertIn("Golden Gate Bridge", Model.asked)
        self.find("猫")
        self.assertEqual(Model.asked[-2:], ["猫", "cat"])

    def test_a_name_next_to_a_thing_changes_nothing_about_the_thing(self):
        self.photo("shot", camera_model="Canon EOS 5D Mark IV", seen={"cat": 0.12})
        self.photo("phone", caption="a cat", camera_model="Pixel", seen={"cat": 0.121})
        # The camera is one name, and 猫 is asked in English too.
        self.assertEqual(self.find("5D Mark IV 猫")["ids"], ["shot"])
        self.assertEqual(Model.asked[-2:], ["猫", "cat"])
        self.assertEqual(self.find("猫")["ids"], ["phone", "shot"])

    def test_a_sight_is_found_by_the_english_on_its_photos(self):
        self.installed.return_value = False
        self.photo("tower", at=(35.6586, 139.7454))
        self.photo("street", at=(35.6595, 139.7005), caption="a street")
        self.db.execute("UPDATE asset_locations SET city_en = 'Tokyo', city_zh = '东京都', landmark = CASE asset_id WHEN 'tower' THEN 'Tokyo Tower' END")
        self.db.commit()
        for text in ("东京塔", "东京塔的照片"):
            answer = self.find(text)
            self.assertEqual((answer["ids"], self.shown(answer)), (["tower"], ["tower"]), text)
        # It is found by a word, and for as long as it has it.
        self.assertEqual(answer["alike"], [])
        self.db.execute("UPDATE asset_locations SET landmark = NULL")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertEqual(self.shown(answer), [])
        # What else is asked for has to be there too. And a collection of that
        # name can hold anything.
        self.photo("IMG_07153", at=(35.65, 139.70), caption="the Tokyo Tower at night")
        create_collection(self.db, "Tokyo Tower")
        add_collection_items(self.db, self.db.execute("SELECT collection_id FROM collections").fetchone()[0], ["street"])
        self.assertEqual(self.find("东京塔 7153")["ids"], ["IMG_07153"])
        self.assertEqual(self.find("东京塔")["ids"], ["IMG_07153"])
        # A tower in Tokyo is one too, by whatever words it is both.
        self.photo("antenna", at=(35.65, 139.70), tags=["tower"])
        self.photo("elsewhere", tags=["tower"])
        self.db.execute("UPDATE asset_locations SET city_en = 'Tokyo', city_zh = '东京都'")
        self.db.commit()
        self.assertCountEqual(self.find("东京塔")["ids"], ["IMG_07153", "antenna"])

    def test_a_translated_word_is_a_word(self):
        self.installed.return_value = False
        for text, tag in (("灯笼", "lantern"), ("猫", "cat"), ("cat", "cat")):
            self.photo("one", tags=[tag])
            answer = self.find(text)
            self.assertEqual((answer["ids"], answer["alike"], self.shown(answer)), (["one"], [], ["one"]), text)
            self.db.execute("DELETE FROM asset_tags")
            self.db.commit()
            search_index.refresh(self.db)
            self.assertEqual(self.shown(answer), [], text)
            self.db.execute("DELETE FROM image_lookup_registry")
            self.db.execute("DELETE FROM assets")

    def test_quotation_marks_keep_only_what_is_between_them(self):
        self.installed.return_value = False
        self.photo("wanted", tags=["猫"], taken="2025-05-01T10:00:00")
        self.db.execute("UPDATE assets SET app_rating = 4")
        self.photo("other", tags=["猫"], taken="2024-05-01T10:00:00", caption="2025年 四星")
        for text in ("2025年 四星 猫", '2025年 四星 "猫"', "2025年 四星 “猫”", '"猫" 四星 2025年'):
            self.assertEqual(self.find(text)["ids"], ["wanted"], text)
        self.assertEqual(self.find('"2025年 四星" 猫')["ids"], ["other"])

    def test_a_file_in_quotation_marks_is_asked_for_whatever_else_shows_it(self):
        self.photo("IMG_07153", caption="a cat", seen={"cat": 0.12})
        self.photo("IMG_8888", tags=["cat"], seen={"cat": 0.15})
        self.photo("IMG_9999", seen={"cat": 0.06})
        for text in ("7153 cat", '"7153" cat', "IMG_07153.jpg cat", '"IMG_07153.jpg" cat', "cat “IMG_07153.jpg”", '"/photos/IMG_07153.jpg" cat', 'cat "/photos/IMG_07153.jpg"'):
            with self.subTest(text):
                answer = self.find(text)
                found = Found.read(json.dumps(answer))
                self.assertEqual((answer["ids"], answer["weaker"], self.shown(answer)), (["IMG_07153"], [], ["IMG_07153"]))
                self.assertEqual(count_image_assets(self.db, "all", search=found), 1)
                self.assertIsNone(locate_image_asset(self.db, "IMG_8888", search=found, sort="relevance"))
        self.assertEqual(self.find('"/photos/IMG_07154.jpg" cat')["ids"], [])
        # A folder's name leaves what is in it, and any other words are only
        # kept from being read as conditions: the pictures are asked too.
        self.assertEqual((self.find('"/photos/" cat')["ids"], self.find('"/photos/" cat')["weaker"]), (["IMG_8888", "IMG_07153"], ["IMG_9999"]))
        self.photo("only-seen", seen={"cat": 0.13})
        self.assertIn("only-seen", self.find('"cat"')["ids"])

    def test_no_date_or_star_is_read_out_of_a_files_name(self):
        self.installed.return_value = False
        for key in ("2025年猫", "猫", "四星", "2025年", "IMG_1234-5678", "Photo"):
            self.photo(key, taken="2025-02-01T00:00:00")
        for text, ids in (("2025年猫.jpg", ["2025年猫"]), ("2025年.JPG", ["2025年"]), ("四星.jpg", ["四星"]), ("2025年 2025年猫.jpg", ["2025年猫"]),
                          ("2025年 四星 “IMG_1234-5678.jpg”", []), ("2025年 IMG_1234-5678.jpg", ["IMG_1234-5678"]), ("2024年 四星.jpg", []),
                          # No file is called that: a year, and words.
                          ("2025年 猫.jpg", ["猫"]), ("2025年IMG_1234-5678.jpg", ["IMG_1234-5678"])):
            with self.subTest(text):
                self.assertEqual(self.find(text)["ids"], ids)

    def test_a_long_list_of_names_is_not_looked_up_one_by_one(self):
        asked = []
        names = search_query.Vocabulary(stems=lambda wanted: asked.append(list(wanted)) or {})
        self.assertEqual(len(search_query.read(" ".join(f"{number}.jpg" for number in range(1000, 1500)), names).listed), 500)
        self.assertEqual(len(asked), 1)

    def test_what_is_not_only_punctuation_has_to_be_there(self):
        self.installed.return_value = False
        self.photo("A", caption="cat sky moon")
        self.photo("B", caption="cat sky")
        self.photo("moon🌙", caption="cat")
        self.photo("cats & dogs", caption="cat")
        self.db.execute("UPDATE assets SET canonical_path = '/📷/A.jpg' WHERE asset_id = 'A'")
        self.db.commit()
        for text, ids in (('"/📷/"', "A"), ('"/📷/" cat', "A"), ("cat /📷/", "A"), ('"/---/" cat', ""), ("cat 🌙", ["moon🌙"]), ("🌙 cat", ["moon🌙"]),
                          ('cat "&"', ["cats & dogs"]), ("cat & sky", "AB"), ("cat & moon", ["A", "moon🌙"]), ("cat | sky → moon", "A")):
            with self.subTest(text):
                answer = self.find(text)
                saved = {"status": "all", "search": answer["words"], "filters": {}}
                self.assertCountEqual(answer["ids"], ids)
                self.assertCountEqual([row["asset_id"] for row in list_image_assets(self.db, "all", base=saved)], ids)
                self.assertEqual(count_image_assets(self.db, "all", base=saved), len(ids))

    def test_a_file_is_looked_up_by_all_of_its_name(self):
        """My is no word to look for, but it is a part of that name."""
        self.photo("My Photo")
        self.photo("My-Photo")
        self.assertEqual(self.find("My Photo.jpg")["ids"], ["My Photo"])
        self.assertEqual(self.find("my photo.JPG")["ids"], ["My Photo"])
        # No file is called that: words, that end in one's name.
        self.assertEqual(self.find("a photo of My-Photo.jpg")["ids"], ["My-Photo"])

    def test_a_saved_search_finds_what_the_search_did(self):
        """A smart collection keeps the words, not the answer."""
        self.installed.return_value = False
        self.photo("IMG_07153", caption="the Golden Gate Bridge")
        self.photo("IMG_8888", caption="Golden Gate Bridge, a Paris tower")
        self.photo("other", caption="a gate, a bridge")
        for text, ids in (("金门大桥", ["IMG_07153", "IMG_8888"]), ("7153 金门大桥", ["IMG_07153"]), ("金门大桥 7153", ["IMG_07153"]), ("巴黎塔 金门大桥", ["IMG_8888"]),
                          ("金门大桥的照片", ["IMG_07153", "IMG_8888"]), ("金门大桥 9234", [])):
            with self.subTest(text):
                answer = self.find(text)
                saved = {"status": "all", "search": answer["words"], "filters": {}}
                self.assertEqual((answer["ids"], answer["alike"]), (ids, []))
                self.assertCountEqual([row["asset_id"] for row in list_image_assets(self.db, "all", base=saved)], ids)
                self.assertEqual(count_image_assets(self.db, "all", base=saved), len(ids))
        self.db.execute("UPDATE assets SET user_description = NULL WHERE asset_id = 'IMG_07153'")
        self.db.commit()
        search_index.refresh(self.db)
        saved = {"status": "all", "search": "金门大桥", "filters": {}}
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", base=saved)], ["IMG_8888"])

    def test_every_word_has_to_be_there_however_many(self):
        self.installed.return_value = False
        words = "ocean blue kite hill train snow lamp river stone field cloud road"
        self.photo("IMG_07153", caption=f"Golden Gate Bridge {words}")
        self.photo("IMG_8888", caption=f"Golden Gate Bridge {words}")
        for text, ids in ((f"7153 {words}", ["IMG_07153"]), (f"{words} 7153", ["IMG_07153"]), (f"金门大桥 {words} 7153", ["IMG_07153"]), (f"金门大桥 {words} 9234", []),
                          (f"金门大桥 {words} IMG_8888.jpg", ["IMG_8888"]), (f"{words} {words} /photos/IMG_8", ["IMG_8888"]), (f"{words} lemon", [])):
            with self.subTest(text):
                self.assertEqual(self.find(text)["ids"], ids)

    def test_a_full_stop_is_nothing_to_look_for(self):
        self.installed.return_value = False
        self.photo("a", caption="Cats & dogs. A skyline in Kyoto, Japan.")
        self.photo("wow!", caption="cats")
        self.db.execute("INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, country_code, city_en, city_zh) "
                        "VALUES ('a', 0, 0, 0, 0, 0, 0, 'exif', 'JP', 'Kyoto', '京都')")
        self.db.commit()
        for text in ("a skyline in Kyoto.", "Skyline in Kyoto , Japan .", "cats & dogs", "dogs, cats", "cats + dogs!"):
            with self.subTest(text):
                self.assertEqual(self.find(text)["ids"], ["a"])
        self.assertEqual(len(list_image_assets(self.db, "all", search="cats & dogs")), 1)  # nor in a saved search, or one over MCP
        self.assertEqual(self.find("!")["ids"], ["wow!"])  # by itself it can only be a name's

    def test_vectors_follow_the_library(self):
        self.photo("a", seen={"cat": 0.13})
        self.photo("b", seen={"beach": 0.13})
        self.assertEqual(self.find("cat")["ids"], ["a"])
        self.see("b", cat=0.12)
        self.assertEqual(self.find("cat")["ids"], ["a", "b"])
        self.photo("c", seen={"cat": 0.14})
        self.db.execute("DELETE FROM image_lookup_registry WHERE image_asset_id = 'a'")
        self.db.execute("DELETE FROM assets WHERE asset_id = 'a'")
        self.assertEqual(self.find("cat")["ids"], ["c", "b"])
        # An edited file is not what its vector was made of.
        self.db.execute("UPDATE assets SET fingerprint = 'new' WHERE asset_id = 'c'")
        self.assertEqual(self.find("cat")["ids"], ["b"])
        # Nor does it say how near a photo of a cat comes: b is as near as any.
        self.see("b", cat=0.06)
        self.assertEqual(self.find("cat")["ids"], ["b"])
        # Put back as it was, it is there again.
        self.db.execute("UPDATE assets SET fingerprint = 'f' WHERE asset_id = 'c'")
        self.assertEqual(self.find("cat")["ids"], ["c"])
        self.db.execute("UPDATE assets SET fingerprint = 'new' WHERE asset_id = 'c'")
        self.see("b", cat=float("nan"))
        self.assertEqual(self.find("cat")["ids"], [])
        # The text was read once.
        self.assertEqual(Model.asked.count("cat"), 1)

    def test_every_view_of_the_answer_agrees(self):
        for key, seen in (("a", 0.12), ("b", 0.13), ("c", 0.11)):
            self.photo(key, seen={"cat": seen}, camera_model=f"Camera {key}")
        self.photo("d", tags=["dog"])
        self.db.executescript("""INSERT INTO collections (collection_id, name, kind) VALUES ('trip', 'Trip', 'manual');
                                 INSERT INTO collection_items (collection_id, asset_id) VALUES ('trip', 'a'), ('trip', 'c'), ('trip', 'd');""")
        answer = self.find("cat")
        found = Found.read(json.dumps(answer))
        self.assertEqual(self.shown(answer), ["b", "a", "c"])
        self.assertEqual([locate_image_asset(self.db, key, search=found, sort="relevance") for key in "bacd"], [0, 1, 2, None])
        self.assertEqual(count_image_assets(self.db, "all", search=found), 3)
        self.assertEqual([row["asset_id"] for row in browse_collection(self.db, "trip", search=found, sort="relevance")], ["a", "c"])
        self.assertEqual(locate_image_asset(self.db, "c", collection_id="trip", search=found, sort="relevance"), 1)
        cameras = {option["value"]: option["count"] for option in get_facet_values(self.db, search=found)["cameras"]}
        self.assertEqual(cameras, {"Camera a": 1, "Camera b": 1, "Camera c": 1})
        # A photo that has the word and came in since is shown after them.
        self.photo("e", tags=["cat"])
        search_index.refresh(self.db)
        self.assertEqual(self.shown(answer), ["b", "a", "c", "e"])

    def test_a_photo_that_lost_the_word_is_gone_from_the_same_answer(self):
        self.photo("tagged", tags=["cat"], seen={"beach": 0.12})
        self.photo("both", tags=["cat"], seen={"cat": 0.12})
        self.photo("seen", seen={"cat": 0.13})
        answer = self.find("cat")
        self.assertEqual((answer["ids"], answer["alike"]), (["both", "tagged", "seen"], ["both", "seen"]))
        self.db.execute("DELETE FROM asset_tags")
        self.db.commit()
        search_index.refresh(self.db)
        self.assertEqual(self.shown(answer), ["both", "seen"])
        self.assertEqual(count_image_assets(self.db, "all", search=Found.read(json.dumps(answer))), 2)

    def test_what_a_photo_is_called_outweighs_pictures_that_say_nothing(self):
        self.photo("tagged", tags=["cat"], seen={"cat": 0.0001})
        self.photo("captioned", caption="a cat", seen={"cat": 0.001})
        self.assertEqual(self.find("cat")["ids"], ["tagged", "captioned"])

    def test_the_order_of_words_and_pictures(self):
        """A tag, a caption, the photo nearest to it, the word in a file's
        name or a sign, then the ones less near."""
        for number in range(4):  # the nearest ones, and one far ahead of them
            self.photo(f"seen{number}", seen={"cat": 0.13 + 0.05 * (number == 3)})
        self.photo("tagged", tags=["cat"])
        self.photo("captioned", caption="a cat")
        self.photo("cat")
        self.assertEqual(self.find("cat")["ids"], ["tagged", "captioned", "seen3", "cat", "seen0", "seen1", "seen2"])

    def test_a_place_and_a_look_come_before_two_words_elsewhere(self):
        self.photo("there", at=(35.68, 139.76), seen={"cat": 0.13})
        self.photo("there-and-tagged", at=(35.68, 139.76), tags=["cat"])
        self.photo("said", caption="a cat from Tokyo")
        self.photo("nowhere", seen={"cat": 0.13})
        self.db.execute("UPDATE asset_locations SET city_en = 'Tokyo', city_zh = '东京都'")
        self.db.commit()
        self.assertEqual(self.find("Tokyo cat")["ids"], ["there-and-tagged", "there", "said", "nowhere"])

    def test_every_photo_that_shows_it_is_there(self):
        count = 5001
        with self.db:
            self.db.executemany("""
                INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size,
                                    modified_time, metadata_json)
                VALUES (?1, 'image', '/photos/' || ?1 || '.jpg', ?1, ?1, ?1, '.jpg', 'f', 1, 'm', '{}')""", ((f"p{number:04}",) for number in range(count)))
            self.db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version) "
                            "SELECT canonical_path, asset_id, 'unmatched', 't' FROM assets")
            self.db.execute("INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time) SELECT asset_id, ?, ?, 'f', 1, 'm' FROM assets",
                            (picture_model.MODEL, vector(cat=0.135)))
        answer = self.find("cat")
        self.assertEqual((len(answer["ids"]), len(answer["alike"]), answer["weaker"]), (count, count, []))
        found = Found.read(json.dumps(answer))
        self.assertEqual(count_image_assets(self.db, "all", search=found), count)
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", search=found, sort="relevance", limit=2, offset=count - 1)], [f"p{count - 1}"])

    def test_the_start_of_a_word_says_nothing_about_the_pictures(self):
        self.photo("church", caption="a cathedral", seen={"beach": 0.12})
        self.photo("dim", seen={"cat": 0.022})
        # Being typed, it may become the cathedral.
        answer = self.find("cat")
        self.assertEqual((answer["ids"], answer["weaker"]), (["church"], ["dim"]))
        self.photo("named", caption="a cat", seen={"cat": 0.01})
        self.assertEqual(self.find("cat")["ids"], ["named"])

    def test_it_says_when_some_photos_words_were_not_to_be_had(self):
        self.photo("IMG_07153", seen={"cat": 0.15})
        with closing(connect(CatalogPaths(self.root).db_path)) as other:
            other.execute("BEGIN IMMEDIATE")  # something else is writing
            answer = self.find("7153 cat")
            self.assertEqual((answer["ids"], answer["partial"]), ([], True))
            other.rollback()
        search_index.refresh(self.db)
        # Asked again it is there; the old answer, however often it is read, has not got it.
        self.assertEqual(self.shown(answer), [])
        again = self.find("7153 cat")
        self.assertEqual((again["ids"], again["partial"]), (["IMG_07153"], False))

    # ── a list of names ─────────────────────────────────────────────────────

    def counts(self, answer):
        return {entry["keyword"]: entry["count"] for entry in answer["list"]["keywords"]}

    def listed(self, answer, **view):
        """What the grid shows of a list, which is what its rules save."""
        shown = self.shown(answer, sort="name-asc", **view)
        rules = {"status": "all", "search": answer["words"], "filters": {}, "base": {"status": "all", "search": "", "filters": answer["filters"][-1]}}
        for condition in answer["filters"][:-1]:
            rules["filters"] |= condition
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", base=rules, sort="name-asc", **view)], shown)
        self.assertEqual(count_image_assets(self.db, "all", base=rules, **view), len(shown))
        return shown

    def test_a_list_finds_the_photos_called_that_whatever_they_show(self):
        for key in ("B0001723", "IMG_1746", "2025年猫", "猫", "2025", "IMG_1234-编辑", "IMG_1234", "IMG_1235-编辑", "IMG_1234.1", "IMG_1235.1", "e\u0301te\u0301 2024"):
            self.photo(key, caption="1754", seen={"cat": 0.13})
        for text, counts, shown in (
            ("1723 1746 1754", {"1723": 1, "1746": 1, "1754": 0}, ["B0001723", "IMG_1746"]),
            ("2025年猫.jpg 1723", {"2025年猫.jpg": 1, "1723": 1}, ["2025年猫", "B0001723"]),
            ("IMG_1234-编辑.jpg IMG_1235-编辑.jpg", {"IMG_1234-编辑.jpg": 1, "IMG_1235-编辑.jpg": 1}, ["IMG_1234-编辑", "IMG_1235-编辑"]),
            ("IMG_1234.1.jpg IMG_1235.1.jpg", {"IMG_1234.1.jpg": 1, "IMG_1235.1.jpg": 1}, ["IMG_1234.1", "IMG_1235.1"]),
            ("img_1234.CR3 1723", {"IMG_1234.CR3": 1, "1723": 1}, ["B0001723", "IMG_1234"]),  # all of that name, and no more
            ("8888 9999", {"8888": 0, "9999": 0}, []),
            # Written with another capital than the file, or in two pieces.
            ("img_1746.JPG \"ÉTÉ 2024.jpg\" 1723", {"IMG_1746.JPG": 1, "ÉTÉ 2024": 0, "1723": 1}, ["B0001723", "IMG_1746"]),
            ("“été 2024.jpg” 1723", {"e\u0301te\u0301 2024.jpg": 1, "1723": 1}, ["B0001723", "e\u0301te\u0301 2024"]),
        ):
            with self.subTest(text):
                answer = self.find(text)
                self.assertEqual((answer["words"], answer["ids"], answer["pictures"], self.counts(answer)), ("", [], "unused", counts))
                self.assertCountEqual(self.listed(answer), shown)
        self.assertEqual(Model.asked, [])

    def test_a_list_is_looked_up_in_the_place_and_by_what_else_it_says(self):
        for key, stars in (("IMG_1723", 4), ("IMG_1746", 2), ("DSC_1723", 4)):
            self.photo(key, taken="2025-05-01T10:00:00")
            self.db.execute("UPDATE assets SET app_rating = ? WHERE asset_id = ?", (stars, key))
        folder = create_collection(self.db, "trip")["collection_id"]
        add_collection_items(self.db, folder, ["IMG_1723", "IMG_1746"])
        self.db.commit()
        whole = self.find("四星 1723 1746")
        self.assertEqual((self.counts(whole), [entry["label"] for entry in whole["conditions"]], whole["list"]["aside"]), ({"1723": 2, "1746": 0}, ["4★"], []))
        self.assertEqual(self.listed(whole), ["DSC_1723", "IMG_1723"])
        self.assertEqual(self.counts(self.find("四星 1723 1746", ignore=["rating"])), {"1723": 2, "1746": 1})
        self.assertEqual(self.counts(self.find("1723 1746", place={"collectionId": folder})), {"1723": 1, "1746": 1})
        self.assertEqual(self.counts(self.find("1723 1746", place={"filters": {"rating_min": 4}})), {"1723": 2, "1746": 0})
        # A message's own date is no photo's, and it says so.
        message = self.find("你好，昨天看了，选这几张：1723 1746 谢谢")
        self.assertEqual((message["conditions"], message["list"]["aside"], self.listed(message)), ([], ["昨天"], ["DSC_1723", "IMG_1723", "IMG_1746"]))
        many = " ".join(str(number) for number in range(1700, 1900))
        self.assertEqual((len(self.find(f"四星 {many}")["list"]["keywords"]), self.listed(self.find(f"四星 {many}"))), (200, ["DSC_1723", "IMG_1723"]))

    def test_a_sent_jpeg_finds_the_raw_it_was_made_from(self):
        self.photo("IMG_1234", seen={"cat": 0.13})
        self.photo("sent", seen={"cat": 0.13})
        self.db.execute("INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time) "
                        "VALUES ('raw', 'raw', '/raw/2025年 IMG_7777.CR3', '2025年 IMG_7777', '', '', '.cr3', 'f', 1, 'm')")
        self.db.execute("UPDATE image_lookup_registry SET raw_asset_id = 'raw' WHERE image_asset_id = 'sent'")
        self.db.commit()
        for text in ("2025年 IMG_7777.jpg", '"2025年 IMG_7777.CR3"', "2025年 IMG_7777.jpg cat", 'cat "2025年 IMG_7777.jpg"'):
            self.assertEqual(self.find(text)["ids"], ["sent"], text)
        answer = self.find("2025年 IMG_7777.jpg, IMG_1234.CR3")
        self.assertEqual((self.counts(answer), self.listed(answer)), ({"2025年 IMG_7777.jpg": 1, "IMG_1234.CR3": 1}, ["IMG_1234", "sent"]))

    def test_the_user_says_what_the_text_is(self):
        self.photo("R5M2_0001", taken="2025-05-01T10:00:00", seen={"cat": 0.13})
        answer = self.find("Canon R5M2 2025")
        self.assertEqual((answer["list"], answer["names"]), (None, 2))
        self.assertEqual(self.counts(self.find("Canon R5M2 2025", as_list=True)), {"R5M2": 1, "2025": 0})
        self.assertIsNone(self.find("cat", as_list=True)["list"])
        # A smart collection's own text: words as they are, or a list.
        saved = self.find("2025年 cat", as_written=True)
        self.assertEqual((saved["words"], saved["filters"], saved["ids"], saved["pictures"]), ("2025年 cat", [], [], "unused"))
        self.assertEqual(self.counts(self.find("0001 0002", as_written=True)), {"0001": 1, "0002": 0})

    def test_a_page_of_text_is_looked_up_as_words(self):
        self.photo("one", caption="a cat", seen={"cat": 0.13})
        page = "a cat and a dog. " * 100
        answer = self.find(page)
        self.assertEqual((answer["words"], answer["filters"], answer["ids"], answer["pictures"], answer["list"]), (page.strip(), [], [], "unused", None))
        self.assertEqual(self.shown(answer, sort="name-asc"), [])
        with self.assertRaises(ValueError):
            self.find("a" * (search_query.MAX_LIST_LENGTH + 1))

    # A file or a path among words, wherever it stands and with the model or not.
    def test_a_name_among_words_has_to_be_there(self):
        self.photo("IMG_1234", caption="a cat", seen={"cat": 0.13})
        self.photo("IMG 1234 5678", seen={"cat": 0.02})
        self.photo("moon🌙", seen={"cat": 0.14})
        self.photo("cat", tags=["cat"], seen={"cat": 0.15}, taken="2025-05-01T10:00:00")
        self.db.execute("UPDATE assets SET canonical_path = '/📷/cat.jpg', app_rating = 4 WHERE asset_id = 'cat'")
        self.db.commit()
        for there in (True, False):
            self.installed.return_value = there
            for pieces, ids in ((("cat", "/没有这个目录/IMG_1234.jpg"), []), (("cat", "/photos/IMG_1234.jpg"), ["IMG_1234"]), (("cat", "/📷/"), ["cat"]), (("四星", "/📷/cat.jpg"), ["cat"]),
                                (("四星", "/photos/IMG_1234.jpg"), []), (("2025年", "/📷/"), ["cat"]), (("cat", "🌙"), ["moon🌙"] if there else []), (("IMG 1234 5678.jpg",), ["IMG 1234 5678"])):
                for written in (pieces, pieces[::-1]):
                    for marks in ("{}", '"{}"'):
                        text = " ".join(marks.format(piece) if "." in piece or "/" in piece else piece for piece in written)
                        with self.subTest(text, model=there):
                            answer = self.find(text)
                            self.assertEqual((answer["ids"], answer["weaker"], answer["list"]), (ids, [], None))

    def test_from_the_command_line(self):
        from contextlib import redirect_stdout
        from io import StringIO

        self.photo("a", seen={"cat": 0.13})
        self.db.close()

        def run(*arguments):
            out = StringIO()
            with redirect_stdout(out):
                self.assertEqual(main(["--catalog", str(self.root), *arguments]), 0)
            return json.loads(out.getvalue())

        self.assertEqual(run("find", "--warm"), {"ready": True})
        self.encoder.assert_called_once()
        answer = run("find", "--text", "cat", "--place", '{"status": "all"}')
        self.assertEqual(answer["ids"], ["a"])
        rows = run("browse-images", "--status", "all", "--found", json.dumps(answer), "--sort", "relevance")
        self.assertEqual([row["asset_id"] for row in rows], ["a"])
        with patch("sys.stdin", StringIO(json.dumps(answer))):
            self.assertEqual(run("browse-images", "--status", "all", "--found=-", "--sort", "relevance"), rows)
        self.assertEqual([entry["keyword"] for entry in run("find", "--text", "a1723", "--as-list")["list"]["keywords"]], ["a1723"])
        self.assertEqual(run("find", "--text", "2025年 cat", "--as-written")["words"], "2025年 cat")
        for wrong in (["--place", '{"folder": "/x"}'], ["--text", "a" * 40_001]):
            with self.assertRaises(SystemExit), patch("sys.stderr"):
                run("find", "--text", "cat", *wrong)

    def test_the_index_takes_in_what_changed_before_it_answers(self):
        self.photo("a", tags=["dog"])
        search_index.refresh(self.db)
        self.db.execute("UPDATE asset_tags SET tag = 'cat'")
        self.db.commit()
        self.assertEqual(self.find("cat")["ids"], ["a"])

    def test_photos_just_as_near_are_newest_first_then_by_name(self):
        for key, taken in (("c", "2026-01-01"), ("a", "2026-01-01"), ("d", "2026-02-01"), ("b", "2026-01-01")):
            self.photo(key, tags=["cat"], capture_time=taken)
        self.assertEqual(self.find("cat")["ids"], ["d", "a", "b", "c"])


if __name__ == "__main__":
    unittest.main()
