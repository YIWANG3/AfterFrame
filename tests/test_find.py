"""The search box's answer: words, pictures, conditions and places in one list
(find.py). The picture model is played by a few axes, one per thing seen."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from media_workspace import find as finder
from media_workspace import picture_model
from media_workspace.catalog import CatalogPaths
from media_workspace.cli import main
from media_workspace.db import connect, init_db, list_image_assets, locate_image_asset, search_index
from media_workspace.db.browse import Found, browse_collection, count_image_assets, get_facet_values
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
        # Once a photo is called that, there are cats here, however faint.
        self.photo("named", tags=["cat"], seen={"cat": 0.01})
        self.assertEqual(self.find("cat")["ids"], ["named", "two", "one"])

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
        self.photo("shot", camera_model="Canon EOS 5D Mark IV", seen={"cat": 0.02})
        self.photo("phone", caption="a cat", camera_model="Pixel", seen={"cat": 0.021})
        # The camera is one name, 猫 is asked in English too, and there are
        # cats in this library: "a cat" says so, if not of this photo.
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

    def test_every_photo_that_shows_it_is_there(self):
        for number in range(4):
            self.photo(f"p{number}", seen={"cat": 0.13})
        with patch.object(finder, "RANKED_MAX", 2):
            self.assertEqual(len(self.shown(self.find("cat"))), 2)
        self.assertEqual(len(self.shown(self.find("cat"))), 4)
        self.assertGreaterEqual(finder.RANKED_MAX, 5000)

    def test_the_start_of_a_word_says_nothing_about_the_pictures(self):
        self.photo("church", caption="a cathedral", seen={"beach": 0.12})
        self.photo("dim", seen={"cat": 0.022})
        # Being typed, it may become the cathedral; but no photo here is called a cat.
        self.assertEqual(self.find("cat")["ids"], ["church"])
        self.photo("named", caption="a cat", seen={"cat": 0.01})
        self.assertEqual(self.find("cat")["ids"], ["named", "dim"])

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
        for wrong in (["--place", '{"folder": "/x"}'], ["--text", "a" * 513]):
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
