"""The scoring behind `npm run eval:search` (scripts/search-eval), on a small
made-up catalog. The evaluation itself needs somebody's library and is never
run from here."""
from __future__ import annotations

import http.client
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "search-eval"))

from evaluate import _score, evaluate, load_run, pack, save_run, table  # noqa: E402
from library import Library  # noqa: E402
from questions import BOX_KEYS, VISUAL_KEYS, Maker, Question, apply_labels, hand_questions, others, visual_questions  # noqa: E402
from run import Problem, forget, work_directory  # noqa: E402
from score import Score, change, first_page, percentile, score_absent, score_original, score_text, score_visual  # noqa: E402
from serve import Labels, make_server, preview_file  # noqa: E402
from snapshot import snapshot  # noqa: E402
from words import kin, plain, root, split_model, tokens  # noqa: E402

from media_workspace.db import connect, init_db  # noqa: E402

PHOTOS = {
    # asset_id: (path, metadata, caption, text in it, tags, (country, city, 城市, landmark))
    "a-bridge": ("/pictures/Trips/B0030659.jpg", {"capture_time": "2025-11-03T18:20:00", "camera_make": "Hasselblad", "camera_model": "CFV 100C/907X"},
                 "Fog reflecting under a red bridge", "NO PARKING", ("bridge", "fog"), ("US", "San Francisco", "旧金山", "Golden Gate Bridge")),
    "b-cat": ("/pictures/Home/IMG_7153.jpg", {"capture_time": "2024-02-09T08:00:00", "camera_model": "X-T3", "lens_model": "XF35mmF1.4 R"},
              "A cat asleep on a sofa", None, ("cat",), None),
    "c-church": ("/pictures/Trips/0Y1A1180.jpg", {"capture_time": "2025-11-20T12:00:00", "lens_model": "RF24-70mm F2.8 L IS USM"},
                 "Cathedral at an unknown location, two cats outside", None, ("church",), ("JP", "Kyoto", "京都市", None)),
    "d-tower": ("/pictures/Trips/0Y1A1181.jpg", {"capture_time": "2025-06-01T12:00:00"},
                "A tower at night", "東京 2025", ("night",), ("JP", "Tokyo", "东京都", "Tokyo Tower")),
    "e-plain": ("/pictures/Home/0Y1A2000.jpg", {}, None, None, (), None),
}


def make_catalog(folder: Path, photos: dict = PHOTOS) -> Path:
    path = folder / "catalog.sqlite3"
    with closing(connect(path)) as db:
        init_db(db)
        db.execute("INSERT INTO tags (tag) VALUES ('fog'), ('night') ON CONFLICT DO NOTHING")
        db.execute("INSERT OR IGNORE INTO tag_aliases (alias, tag) VALUES ('雾', 'fog')")
        db.execute("INSERT INTO collections (collection_id, name, kind) VALUES ('album', '旧金山旅行', 'manual')")
        db.execute("INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('m', '1', 'arcface', 'h')")
        for group, name, state in (("p1", "Dot", "confirmed"), ("p2", "Nobody", "ignored")):
            db.execute("INSERT INTO person_groups (group_id, model_id, model_version, name, state) VALUES (?, 'm', '1', ?, ?)", (group, name, state))
        for asset_id, (file, metadata, caption, seen, tags, place) in photos.items():
            stem = Path(file).stem
            db.execute(
                "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, "
                "modified_time, metadata_json) VALUES (?, 'image', ?, ?, ?, ?, '.jpg', 'f', 1, 'm', ?)",
                (asset_id, file, stem, stem, stem, json.dumps(metadata)))
            db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version) VALUES (?, ?, 'unmatched', 'v')",
                       (file, asset_id))
            if caption:
                db.execute("INSERT INTO asset_ai_annotations (asset_id, provider, model, caption, detected_text) VALUES (?, 'p', 'm', ?, ?)",
                           (asset_id, caption, seen))
            for tag in tags:
                db.execute("INSERT INTO tags (tag) VALUES (?) ON CONFLICT DO NOTHING", (tag,))
                db.execute("INSERT INTO asset_tags (asset_id, tag) VALUES (?, ?)", (asset_id, tag))
            if place:
                db.execute(
                    "INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, "
                    "country_code, city_en, city_zh, landmark) VALUES (?, 0, 0, 0, 0, 0, 0, 'ai', ?, ?, ?, ?)", (asset_id, *place))
        for face, asset_id, group, state in (("f1", "b-cat", "p1", "confirmed"), ("f2", "a-bridge", "p1", "rejected"), ("f3", "d-tower", "p2", "confirmed")):
            db.execute("INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, "
                       "embedding_blob) VALUES (?, ?, 'm', '1', '[]', '[]', 'good', 1, x'00')", (face, asset_id))
            db.execute("INSERT INTO person_group_faces (group_id, face_id, membership_state) VALUES (?, ?, ?)", (group, face, state))
        db.execute("INSERT INTO collection_items (collection_id, asset_id) VALUES ('album', 'e-plain')")
        db.commit()
    return path


class WordsTests(unittest.TestCase):
    def test_words_and_single_characters(self):
        self.assertEqual(tokens("Zürich_2025-11 東京タワー"), ["zurich", "2025", "11", "东", "京", "タ", "ワ", "ー"])
        self.assertEqual(plain("Land’s End"), "lands end")
        self.assertEqual(tokens("RF 100-500mm F4.5"), ["rf", "100", "500mm", "f4", "5"])
        self.assertEqual(tokens("f/2.8"), ["f", "2.8"])
        self.assertEqual(tokens(split_model("XF35mmF1.4 R")), ["xf", "35", "mm", "f", "1.4", "r"])

    def test_the_same_word(self):
        for one, other in (("cats", "cat"), ("cities", "city"), ("beaches", "beach"), ("running", "run"), ("driving", "drive"), ("houses", "house")):
            self.assertEqual(root(one), root(other), one)
        for one, other in (("cat", "location"), ("ferry", "ferris"), ("glass", "glas"), ("bus", "bu")):
            self.assertNotEqual(root(one), root(other), one)

    def test_related_words(self):
        self.assertTrue(kin("reflecting", "reflection"))
        self.assertTrue(kin("color", "colorful"))
        for one, other in (("apart", "apartment"), ("departing", "department"), ("universe", "university"), ("barely", "bare")):
            self.assertFalse(kin(one, other), one)


class ScoreTests(unittest.TestCase):
    def test_everything_found_in_the_best_order(self):
        score = score_text([1, 2, 3], {1, 2}, {1, 2, 3})
        self.assertEqual((score.recall, score.precision, score.first, score.total, score.count), (1.0, 1.0, 1.0, 1.0, 3))

    def test_wrong_photos_cost_precision_and_their_place(self):
        late, early = score_text([1, 9], {1}, {1}), score_text([9, 1], {1}, {1})
        self.assertEqual((late.recall, late.precision, late.first), (1.0, 0.5, 1.0))
        self.assertEqual(early.precision, 0.5)
        self.assertLess(early.first, late.first)
        self.assertLess(early.total, late.total)

    def test_the_exact_ones_belong_first(self):
        self.assertLess(first_page([3, 1], {1}, {1, 3}), 1.0)
        self.assertEqual(first_page([1, 3], {1}, {1, 3}), 1.0)
        # Only the first 20 count, and 20 good ones are as good as it gets.
        self.assertEqual(first_page(range(50), set(range(50)), set(range(50))), 1.0)

    def test_nothing_found(self):
        score = score_text([], {1}, {1})
        self.assertEqual((score.recall, score.precision, score.first, score.total), (0.0, None, 0.0, 0.0))

    def test_a_query_with_no_answer(self):
        self.assertEqual(score_text([], set(), set(), nothing=True).total, 1.0)
        self.assertEqual(score_text([4], set(), set(), nothing=True).total, 0.0)

    def test_one_photo_and_no_photo(self):
        self.assertEqual((score_original([7, 1], {1}).recall, score_original([1, 7], {1}).total), (1.0, 1.0))
        self.assertLess(score_original([7, 1], {1}).total, 1.0)
        self.assertEqual(score_original([*range(2, 40), 1], {1}).total, 0.0)  # there, but not in the first 20
        self.assertEqual((score_original([7], {1}).recall, score_original([7], {1}).total), (0.0, 0.0))
        self.assertEqual((score_absent(0).total, score_absent(3).total, score_absent(3).count), (1.0, 0.0, 3))

    def test_photos_without_an_answer_are_passed_over(self):
        self.assertIsNone(score_text([1, 2], set(), set(), judged=set()).total)
        score = score_text([7, 1, 8, 2], {1}, {1}, judged={1, 2})
        self.assertEqual((score.recall, score.precision, score.first, score.count), (1.0, 0.5, 1.0, 4))
        self.assertEqual(score_text([1], set(), set(), judged={1}).total, 0.0)  # marked wrong

    def test_the_picture_search(self):
        found = [1, 9, 2, 5]
        score = score_visual(found, 3, {1}, {1, 2}, {1, 2, 5})
        self.assertEqual((score.recall, score.precision, score.total, score.count), (1.0, 1.0, 1.0, 3))  # 9 has no answer, 5 is not shown
        self.assertEqual((score.hidden, round(score.known, 2)), (0.0, 0.67))
        fewer = score_visual(found, 2, {1}, {1, 2}, {1, 2, 5})  # nor is 2
        self.assertEqual((fewer.recall, fewer.hidden), (0.5, 0.5))
        self.assertLess(fewer.total, 1.0)
        # All of it is behind "weaker matches", or not there at all.
        for none in (score_visual(found, 0, {1}, {1, 2}, {1, 2, 5}), score_visual([], 0, {1}, {1, 2}, {1, 2, 5})):
            self.assertEqual((none.recall, none.total, none.blank, none.known), (0.0, 0.0, 1.0, None))
        # A score made of photos few of which anything is known about says so.
        self.assertEqual(score_visual([*range(100, 119), 1], 20, {1}, {1}, {1}).known, 0.05)

    def test_better_and_worse(self):
        def total(value):
            return Score(None, None, None, value, 0)

        self.assertEqual([change(total(0.5), total(new)) for new in (0.9, 0.1, 0.51, None)], ["better", "worse", "same", "unknown"])

    def test_percentiles(self):
        self.assertEqual((percentile(range(1, 101), 0.5), percentile(range(1, 101), 0.95), percentile([7], 0.95), percentile([], 0.5)), (50, 95, 7, None))


class WorkDirectoryTests(unittest.TestCase):
    def test_only_a_folder_of_its_own_is_emptied(self):
        with tempfile.TemporaryDirectory() as folder:
            mine = Path(folder) / "work" / "notes.txt"
            mine.parent.mkdir()
            mine.write_text("mine")
            with self.assertRaises(Problem):
                work_directory(Path(folder))
            self.assertEqual(mine.read_text(), "mine")
            mine.unlink()
            mine.parent.rmdir()
            work = work_directory(Path(folder))
            (work / "copy").touch()
            (work / "pid").unlink()  # --keep
            self.assertFalse((work_directory(Path(folder)) / "copy").exists())


class LibraryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.library = Library(make_catalog(Path(cls.folder.name)))

    def found(self, query, **options):
        return {self.library.photos[number].asset_id for number in self.library.may_find(query, **options)}

    def test_whole_words_wherever_they_are(self):
        self.assertEqual(self.found("cat"), {"b-cat", "c-church"})  # cats, not location
        self.assertEqual(self.found("雾"), {"a-bridge"})
        self.assertEqual(self.found("Dot"), {"b-cat"})  # a rejected face is not the cat's
        self.assertEqual(self.found("Nobody"), set())
        self.assertEqual(self.found("reflection"), {"a-bridge"})
        self.assertEqual(self.found("November 2025"), {"a-bridge", "c-church"})
        self.assertEqual(self.found("2025年11月3日"), {"a-bridge"})
        self.assertEqual(self.found("7153"), {"b-cat"})
        self.assertEqual(self.found("118"), {"c-church", "d-tower"})  # any part of a file's number

    def test_lenses(self):
        self.assertEqual(self.found("35mm"), {"b-cat"})
        self.assertEqual(self.found("f/2.8"), {"c-church"})
        self.assertEqual(self.found("f/2"), set())

    def test_places_in_both_languages(self):
        self.assertEqual(self.found("旧金山"), {"a-bridge", "e-plain"})
        self.assertEqual(self.found("金门大桥"), {"a-bridge"})
        self.assertEqual(self.found("日本"), {"c-church", "d-tower"})
        self.assertEqual(self.found("京都"), {"c-church"})  # which 东京都 is not

    def test_one_character_is_no_part_of_a_name(self):
        self.assertEqual(self.found("山"), set())  # 旧金山, and the album 旧金山旅行
        self.assertEqual(self.found("桥"), {"a-bridge"})
        self.assertEqual(self.found("夜景"), {"d-tower"})  # A tower at night
        self.assertEqual(self.found("门"), set())

    def test_terms_and_a_word_being_typed(self):
        self.assertEqual(self.found("日本 night"), {"d-tower"})
        self.assertEqual(self.found("cath"), set())
        self.assertEqual(self.found("japan cath", typing=True), {"c-church"})
        self.assertEqual(self.found("cath japan", typing=True), set())

    def test_questions_have_their_answers(self):
        questions = {question.key: question for question in Maker(self.library).questions()}
        self.assertEqual(questions, {question.key: question for question in Maker(self.library).questions()})  # the same each time

        def names(key):
            return {self.library.photos[number].asset_id for number in questions[key].must}

        self.assertEqual(names("people:Dot"), {"b-cat"})
        self.assertEqual(names("alias:雾"), {"a-bridge"})
        self.assertEqual(names("place:东京"), {"d-tower"})
        self.assertEqual(names("place:美国"), {"a-bridge"})
        self.assertEqual(names("album:旧金山旅行"), {"e-plain"})
        self.assertEqual(names("date:2025-11") if "date:2025-11" in questions else names("date:2025年11月"), {"a-bridge", "c-church"})
        self.assertEqual(names("gear:f/1.4"), {"b-cat"})
        self.assertEqual(names("synonym:哈苏"), {"a-bridge"})
        nothing = {question.text for question in questions.values() if question.nothing}
        self.assertEqual(len(nothing), 90)
        self.assertFalse(nothing & {"Tokyo Tower", "Japan", "日本", "哈苏"})
        for question in questions.values():
            self.assertLessEqual(question.must, question.right, question.key)
            self.assertNotEqual(question.nothing, bool(question.must), question.key)
        self.assertTrue(any(question.category == "combo" for question in questions.values()))
        sentences = [{"asset": "a-bridge", "text": "雾里的红桥"}, {"asset": "gone", "text": "x"}]
        pictures = {question.key: question for question in visual_questions(self.library, sentences)}
        self.assertEqual({question.category for question in pictures.values()},  # no scene with five photos
                         {"sentence", "sentence-zh", "absent", "box-sentence", "box-absent"})
        self.assertEqual(pictures["sentence-zh:雾里的红桥"].must, {self.library.index["a-bridge"]})
        self.assertEqual(sum(question.category == "sentence-zh" for question in pictures.values()), 1)
        self.assertEqual(pictures["sentence:Fog reflecting under a red bridge"].must, {self.library.index["a-bridge"]})
        self.assertTrue(all(question.nothing for question in pictures.values() if question.category == "absent"))

    def test_another_batch_has_none_of_the_usual_questions(self):
        def made():
            return [*Maker(self.library).questions(), *visual_questions(self.library)]

        def asked(questions):
            return {(question.category in VISUAL_KEYS | BOX_KEYS, question.text) for question in questions}

        usual, new = asked(made()), asked(others(made))
        self.assertTrue(new)
        self.assertFalse(usual & new)
        self.assertEqual(new, asked(others(made)))  # the same each time
        self.assertFalse(asked(others(made, 2)) & (usual | new))
        self.assertEqual(usual, asked(made()))

    def test_a_gate_that_lets_nothing_through_is_no_good_search(self):
        """All the right photos among the weaker matches: every question with
        an answer is a miss, however well those are ordered."""
        beaches = set(range(5))
        questions = [Question("scene", "海边", beaches, beaches, judged=beaches), Question("box-scene", "海边", beaches, beaches, judged=beaches),
                     Question("sentence", "a long beach", {0}, {0}), Question("absent", "koala", nothing=True)]
        behind = {"photos": sorted(beaches), "strong": 0}
        found = {question.category: _score(question, behind if not question.nothing else {"photos": [], "strong": 0})[0] for question in questions}
        self.assertEqual({key: score.total for key, score in found.items()}, {"scene": 0.0, "box-scene": 0.0, "sentence": 0.0, "absent": 1.0})
        self.assertEqual((found["scene"].blank, found["scene"].hidden, found["sentence"].blank), (1.0, 1.0, 1.0))
        shown = {"photos": sorted(beaches), "strong": 5}
        self.assertEqual([_score(question, shown)[0].total for question in questions], [1.0, 1.0, 1.0, 0.0])

    def test_two_things_and_things_with_conditions(self):
        with tempfile.TemporaryDirectory() as folder:
            path = make_catalog(Path(folder), PHOTOS | {
                f"z-{number}": (f"/pictures/IMG_{7000 + number}.jpg", {"capture_time": "2024-05-02T10:00:00"}, "a view", None,
                                (*(["beach"] if number < 16 else []), *(["sunset"] if number >= 8 else [])), None) for number in range(24)})
            library = Library(path)
            questions = visual_questions(library)
            pairs = [question for question in questions if question.category == "pair"]
            self.assertTrue(pairs)
            for question in pairs:
                self.assertEqual({library.photos[number].asset_id for number in question.must}, {f"z-{number}" for number in range(8, 16)})
            joined = [question for question in questions if question.category == "box-with"]
            self.assertTrue(joined)
            for question in joined:
                self.assertTrue(question.must)
                self.assertTrue(question.must <= question.right <= library.annotated)
            before = {photo for photos in library.tags.values() for photo in photos}
            forget(path, library)
            after = Library(path)
            left = {photo for photos in after.tags.values() for photo in photos}
            self.assertTrue(left < before and left)
            self.assertEqual(len(after.photos), len(library.photos))

    def test_marks_overrule_answers(self):
        index = self.library.index
        known = Question("tag", "night", {index["d-tower"]}, {index["d-tower"]})
        by_hand = [question for question in hand_questions(["foggy bridge", {"text": " foggy  bridge "}]) if question.category == "hand"]
        self.assertEqual([question.text for question in by_hand], ["foggy bridge"])
        apply_labels([known, *by_hand], {"night": {"d-tower": False, "a-bridge": True, "gone": True}, "foggy bridge": {"a-bridge": True, "b-cat": False}},
                     self.library)
        self.assertEqual((known.must, known.right, known.judged), ({index["a-bridge"]}, {index["a-bridge"]}, None))
        self.assertEqual((by_hand[0].must, by_hand[0].judged), ({index["a-bridge"]}, {index["a-bridge"], index["b-cat"]}))

    def test_a_run_is_scored_again_with_marks(self):
        tower, bridge, cat = (self.library.index[name] for name in ("d-tower", "a-bridge", "b-cat"))
        questions = [Question("tag", "night", {tower}, {tower}), *hand_questions(["foggy bridge"])]
        prepared = {"schema": 19}
        version = {"name": "旧版", "path": "/x", "branch": "", "commit": "abc", "dirty": False, "prepared": prepared, "loading": None}
        found = {"photos": [cat, bridge], "strong": 2, "ms": 5.0}
        run = {
            "made": "2026-01-01T00:00:00", "catalog": "/none", "sameVisual": False, "remarks": [], "notes": [tower, bridge, cat],
            "photos": [[photo.asset_id, photo.stem, photo.caption, photo.taken, photo.place, photo.preview] for photo in self.library.photos],
            "questions": [pack(question) for question in questions], "timed": [("tag", "night")],
            "versions": [{**version, "text": {"night": []}, "hand": {"foggy bridge": {"photos": [], "strong": 0}}, "box": {}, "visual": {"foggy bridge": found}, "times": [40.0]},
                         {**version, "name": "新版", "text": {"night": [tower]}, "hand": {"foggy bridge": {"error": "broken"}}, "box": {}, "visual": {"foggy bridge": found}, "times": [2.0]}],
        }
        path = Path(self.folder.name) / "run.json.gz"
        save_run(path, run)
        result = evaluate(load_run(path), {})
        by_category = {category["key"]: category for category in result["categories"]}
        self.assertEqual([version["total"] for version in by_category["tag"]["versions"]], [0.0, 1.0])
        self.assertEqual(by_category["tag"]["changes"]["better"], 1)
        self.assertEqual([overall["total"] for overall in result["overall"]], [0.0, 1.0])
        self.assertIsNone(by_category["hand-visual"]["versions"][0]["total"])
        self.assertEqual(result["versions"][0]["times"]["all"], [40.0, 40.0, 1])
        self.assertIn("0 → 100", table(result))
        marked = evaluate(load_run(path), {"foggy bridge": {"a-bridge": True, "b-cat": False}})
        by_category = {category["key"]: category for category in marked["categories"]}
        self.assertAlmostEqual(by_category["hand-visual"]["versions"][0]["first"], 1 / 1.584962500721156)  # second place
        self.assertEqual(by_category["hand"]["versions"][0]["recall"], 0.0)
        # The same words as a made question and as one's own, with the pictures: two answers.
        run["questions"].append(pack(Question("hand", "night", judged=set())))
        run["versions"][0]["hand"]["night"] = {"photos": [cat], "strong": 1}
        by_category = {category["key"]: category for category in evaluate(run, {"night": {"b-cat": True}})["categories"]}
        self.assertEqual([by_category[key]["versions"][0]["recall"] for key in ("tag", "hand")], [0.0, 1.0])


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.catalog = self.folder / "library.afcatalog"
        self.catalog.mkdir()
        self.database = self.catalog / "catalog.sqlite3"

    def rows(self, path):
        with closing(sqlite3.connect(path)) as db:
            return [row[0] for row in db.execute("SELECT x FROM t ORDER BY x")]

    def test_a_closed_catalog_is_left_exactly_as_it_was(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE t (x)")
            db.execute("INSERT INTO t VALUES (1)")
            db.commit()
        before = {path.name: (path.stat().st_mtime_ns, path.read_bytes()) for path in self.catalog.iterdir()}
        snapshot(self.database, self.folder / "copy.sqlite3")
        self.assertEqual(self.rows(self.folder / "copy.sqlite3"), [1])
        self.assertEqual({path.name: (path.stat().st_mtime_ns, path.read_bytes()) for path in self.catalog.iterdir()}, before)

    def test_an_empty_wal_is_not_touched_either(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE t (x)")
            db.execute("INSERT INTO t VALUES (1)")
            db.commit()
            db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            before = {path.name: (path.stat().st_mtime_ns, path.stat().st_size) for path in self.catalog.iterdir()}
            self.assertEqual(before["catalog.sqlite3-wal"][1], 0)
            snapshot(self.database, self.folder / "copy.sqlite3")
            self.assertEqual({path.name: (path.stat().st_mtime_ns, path.stat().st_size) for path in self.catalog.iterdir()}, before)
        self.assertEqual(self.rows(self.folder / "copy.sqlite3"), [1])

    def test_what_is_still_in_the_wal_is_copied(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA wal_autocheckpoint=0")
            db.execute("CREATE TABLE t (x)")
            db.execute("INSERT INTO t VALUES (1), (2)")
            db.commit()
            db.execute("BEGIN IMMEDIATE")
            db.execute("INSERT INTO t VALUES (3)")  # not committed: not there yet
            snapshot(self.database, self.folder / "copy.sqlite3")
            db.rollback()
        self.assertEqual(self.rows(self.folder / "copy.sqlite3"), [1, 2])


class ServerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.catalog = self.folder / "library.afcatalog"
        (self.catalog / "previews").mkdir(parents=True)
        (self.catalog / "previews" / "one.jpg").write_bytes(b"picture")
        (self.catalog / "catalog.sqlite3").write_bytes(b"private")
        self.labels = Labels(self.folder / "labels.json")
        photos = [["one", "", "", "", "", "previews/one.jpg"], ["two", "", "", "", "", "previews/../catalog.sqlite3"]]
        self.server = make_server(photos, self.catalog, self.labels, lambda: "<p>report</p>", 0)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def ask(self, method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=10)
        try:
            connection.request(method, path, body=None if body is None else json.dumps(body), headers=headers)
            answer = connection.getresponse()
            return answer.status, answer.read()
        finally:
            connection.close()

    def test_the_page_and_its_pictures(self):
        self.assertEqual(self.ask("GET", "/"), (200, b"<p>report</p>"))
        self.assertEqual(self.ask("GET", "/thumb/0"), (200, b"picture"))
        for path in ("/thumb/1", "/thumb/2", "/thumb/-1", "/labels.json"):
            self.assertEqual(self.ask("GET", path)[0], 404, path)
        self.assertIsNone(preview_file(self.catalog, ""))

    def test_marks_are_kept(self):
        def mark(ok, photo=0):
            return self.ask("POST", "/label", {"query": "雾", "marks": {str(photo): ok}}, **{"Content-Type": "application/json"})[0]

        self.assertEqual((mark(True), mark(False, 1)), (200, 200))
        self.assertEqual(self.labels.load(), {"雾": {"one": True, "two": False}})
        self.assertEqual((mark(None), mark(None, 1)), (200, 200))
        self.assertEqual(self.labels.load(), {})
        self.assertEqual((mark("yes"), mark(True, 9), mark(True, "x")), (400, 400, 400))
        self.assertEqual(self.labels.load(), {})

    def test_other_pages_are_refused(self):
        body = {"query": "x", "marks": {"0": True}}
        self.assertEqual(self.ask("POST", "/label", body, **{"Content-Type": "application/json", "Origin": "https://example.com"})[0], 403)
        self.assertEqual(self.ask("POST", "/label", body, **{"Content-Type": "text/plain"})[0], 403)
        self.assertEqual(self.ask("GET", "/", Host="example.com")[0], 403)
        self.assertEqual(self.labels.load(), {})


if __name__ == "__main__":
    unittest.main()
