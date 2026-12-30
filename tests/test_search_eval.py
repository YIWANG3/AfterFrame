"""The scoring behind `npm run eval:search` (scripts/search-eval), on a small
made-up catalog. The evaluation itself needs somebody's library and is never
run from here."""
from __future__ import annotations

import http.client
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import closing, redirect_stdout, suppress
from io import StringIO
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "search-eval"))

import copies  # noqa: E402
from copies import digest, half_of, leave_the_pictures, take_notes_off, work_directory  # noqa: E402
from evaluate import Incomplete, _score, evaluate, last_run, load_run, only_seen, pack, save_run, table  # noqa: E402
from library import Library  # noqa: E402
from questions import (  # noqa: E402
    BOX_KEYS,
    NOT_THERE,
    VISUAL_KEYS,
    Maker,
    Question,
    apply_labels,
    hand_questions,
    others,
    visual_questions,
)
from run import Problem  # noqa: E402
from score import Score, change, first_page, gained, percentile, score_absent, score_original, score_text, score_visual  # noqa: E402
from serve import Labels, make_server, preview_file  # noqa: E402
from snapshot import snapshot  # noqa: E402
from sweep import numbers, read  # noqa: E402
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
                db.execute("INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time) VALUES (?, 'm', zeroblob(1536), 'f', 1, 'm')", (asset_id,))
            for tag in tags:
                db.execute("INSERT INTO tags (tag) VALUES (?) ON CONFLICT DO NOTHING", (tag,))
                db.execute("INSERT INTO asset_tags (asset_id, tag) VALUES (?, ?)", (asset_id, tag))
            if place:
                db.execute(
                    "INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, "
                    "country_code, city_en, city_zh, landmark) VALUES (?, 0, 0, 0, 0, 0, 0, 'ai', ?, ?, ?, ?)", (asset_id, *place))
        for face, asset_id, group, state in (("f1", "b-cat", "p1", "confirmed"), ("f2", "a-bridge", "p1", "rejected"), ("f3", "d-tower", "p2", "confirmed")):
            if asset_id not in photos:
                continue
            db.execute("INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, "
                       "embedding_blob) VALUES (?, ?, 'm', '1', '[]', '[]', 'good', 1, x'00')", (face, asset_id))
            db.execute("INSERT INTO person_group_faces (group_id, face_id, membership_state) VALUES (?, ?, ?)", (group, face, state))
        db.execute("INSERT INTO collection_items (collection_id, asset_id) SELECT 'album', asset_id FROM assets WHERE asset_id = 'e-plain'")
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
        self.assertEqual((score_original([7, 1], 2, {1}).recall, score_original([1, 7], 2, {1}).total), (1.0, 1.0))
        self.assertLess(score_original([7, 1], 2, {1}).total, 1.0)
        self.assertEqual(score_original([*range(2, 40), 1], 39, {1}).total, 0.0)  # there, but not in the first 20
        self.assertEqual((score_original([7], 1, {1}).recall, score_original([7], 1, {1}).total), (0.0, 0.0))
        behind = score_original([7, 1], 1, {1})
        self.assertEqual((behind.recall, behind.hidden, behind.total), (0.0, 1.0, 0.0))
        self.assertEqual((score_absent(0).total, score_absent(3).total, score_absent(3).count), (1.0, 0.0, 3))

    def test_photos_without_an_answer_keep_their_place(self):
        self.assertIsNone(score_text([1, 2], set(), set(), judged=set()).total)
        score = score_text([7, 1, 8, 2], {1}, {1}, judged={1, 2})
        self.assertEqual((score.recall, score.precision, score.rank, score.count), (1.0, 0.5, 0.5, 4))
        self.assertAlmostEqual(score.first, 1 / 1.584962500721156)  # in second place, not in the first
        # Ninety-five nobody knows anything about, then the right one: it is not on the first page.
        late = score_visual([*range(100, 195), 1], 96, {1}, {1}, {1})
        self.assertEqual((late.recall, late.precision, late.first, late.rank, late.known), (1.0, 1.0, 0.0, 1 / 96, 0.0))
        self.assertEqual(late.total, 0.5)
        # One in twenty is known, and right. Whether the others are, nobody says: with
        # every one of them marked wrong the same answer is worth less, not more.
        self.assertEqual(score_visual(range(20), 20, {0}, {0}, {0}).total, 1.0)
        self.assertLess(score_visual(range(20), 20, {0}, {0}, set(range(20))).total, 0.6)

    def test_marks_that_only_say_what_is_wrong_are_no_score(self):
        for found in ([], [1], [2, 3, 4]):
            self.assertIsNone(score_text(found, set(), set(), judged={1}).total, found)
            self.assertIsNone(score_visual(found, len(found), set(), set(), {1}).total, found)
        self.assertEqual((score_text([1], set(), set(), judged={1}).precision, score_text([2], set(), set(), judged={1}).precision), (0.0, None))
        self.assertIsNone(score_original([1], 1, set()).total)
        self.assertIsNone(_score(Question("hand", "cat", judged={1}), {"error": "broken"})[0].total)

    def test_the_picture_search(self):
        found = [1, 2, 9, 5]
        score = score_visual(found, 3, {1}, {1, 2}, {1, 2, 5})
        self.assertEqual((score.recall, score.precision, score.total, score.count), (1.0, 1.0, 1.0, 3))  # 9 has no answer, 5 is not shown
        self.assertEqual((score.hidden, round(score.known, 2), score.rank), (0.0, 0.67, 1.0))
        fewer = score_visual(found, 1, {1}, {1, 2}, {1, 2, 5}, {2})  # nor is 2, one without notes
        self.assertEqual((fewer.recall, fewer.hidden, fewer.unnoted), (0.5, 0.5, 0.0))
        self.assertEqual(score_visual(found, 2, {1}, {1, 2}, {1, 2, 5}, {2, 7}).unnoted, 1.0)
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

    def test_how_sure_a_difference_is(self):
        def scores(*totals):
            return [Score(None, None, None, total, 0) for total in totals]

        self.assertEqual(gained((scores(0.25, 0.5, None), scores(0.5, 0.75, 1.0))), (0.25, 0.0))  # by the same, each time
        middle, sure = gained((scores(0.0, 1.0, 0.0, 1.0), scores(1.0, 0.0, 1.0, 0.9)))
        self.assertAlmostEqual(middle, 0.225)
        self.assertGreater(sure, middle)
        self.assertIsNone(gained((scores(0.5), scores(0.6))))
        # The difference between two averages in which each category counts the
        # same: not the other way round because one of them has more questions.
        many, few = (scores(*[0.5] * 10), scores(*[0.6] * 10)), (scores(0.5, 0.5), scores(0.3, 0.3))
        self.assertAlmostEqual(gained(many, few)[0], -0.05)
        self.assertAlmostEqual(gained(many, few, (scores(None), scores(None)))[0], -0.05)
        self.assertIsNone(gained(many, (scores(0.5), scores(0.6))))

    def test_percentiles(self):
        self.assertEqual((percentile(range(1, 101), 0.5), percentile(range(1, 101), 0.95), percentile([7], 0.95), percentile([], 0.5)), (50, 95, 7, None))


@unittest.skipIf(sys.platform == "win32", "the evaluation runs on macOS and Linux")
class WorkDirectoryTests(unittest.TestCase):
    def setUp(self):
        self.data = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def test_nothing_it_did_not_make_is_removed(self):
        others = [self.data / name for name in ("work", "work-notes", "work-empty", "kept-one", "runs")]
        others.append(self.data / "work-personal")
        for directory in others:
            directory.mkdir()
            if directory.name != "work-empty":
                (directory / "notes.txt").write_text("mine")
        # Somebody's own, whatever is in it: an empty one, or the mark of another directory.
        (self.data / "work-personal" / ".running").write_text("a job of mine")
        (self.data / "work-notes" / ".running").touch()
        elsewhere = self.data / "elsewhere"
        elsewhere.mkdir()
        (elsewhere / ".running").touch()
        (self.data / "work-link").symlink_to(elsewhere)
        (self.data / "work-file").write_text("mine")
        with work_directory(self.data) as work:
            (work / "copy").touch()
        self.assertFalse(work.exists())
        self.assertEqual({path.name for path in self.data.iterdir()}, {*(path.name for path in others), "elsewhere", "work-link", "work-file"})
        self.assertTrue((elsewhere / ".running").exists())
        self.assertEqual((self.data / "work-notes" / "notes.txt").read_text(), "mine")

    def test_runs_at_once_and_runs_that_were_killed(self):
        killed = "import os, sys; from pathlib import Path; from copies import work_directory\nwith work_directory(Path(sys.argv[1])) as work: print(work.name, flush=True); os._exit(9)"
        dead = self.data / subprocess.run([sys.executable, "-c", killed, str(self.data)], capture_output=True, text=True, cwd=Path(copies.__file__).parent).stdout.strip()
        self.assertTrue((dead / ".running").is_file())  # held by nobody
        shutil.copytree(dead, self.data / "work-copy")
        shutil.copytree(dead, self.data / "elsewhere" / dead.name)
        with work_directory(self.data) as one:
            self.assertFalse(dead.exists())
            self.assertTrue((self.data / "work-copy" / ".running").exists() and (self.data / "elsewhere" / dead.name).exists())
            (one / "copy").touch()
            with work_directory(self.data) as other:
                self.assertNotEqual(one, other)
            self.assertTrue((one / "copy").exists())

    def test_only_the_directory_that_was_looked_at_is_removed(self):
        with work_directory(self.data) as work:
            left = self.data / "work-left"
            shutil.copytree(work, left)
        (left / ".running").write_text(f"npm run eval:search work-left {left.stat().st_ino}\n")
        (left / "copy").touch()
        import fcntl

        flock = fcntl.flock

        def swapped(held, how):
            if not (self.data / "moved").exists():  # as soon as its mark was found
                left.rename(self.data / "moved")
                left.mkdir()
                (left / "notes.txt").write_text("mine")
            return flock(held, how)

        with patch("fcntl.flock", swapped), work_directory(self.data):
            pass
        self.assertEqual((left / "notes.txt").read_text(), "mine")
        self.assertTrue((self.data / "moved" / "copy").exists())

    def test_what_took_its_place_after_the_last_look_is_put_back(self):
        # Of a run that was killed, and of this one.
        with work_directory(self.data) as work:
            left = self.data / "work-left"
            shutil.copytree(work, left)
        (left / ".running").write_text(f"npm run eval:search work-left {left.stat().st_ino}\n")
        rename, swapped = Path.rename, []

        def late(path, target):
            if path.name.startswith("work-") and path.parent == self.data and path.name not in swapped:
                swapped.append(path.name)
                rename(path, self.data / f"moved-{len(swapped)}")
                path.mkdir()
                (path / "notes.txt").write_text("mine")
            return rename(path, target)

        with patch.object(Path, "rename", late), work_directory(self.data) as work:
            (work / "copy").touch()
        self.assertEqual(swapped, ["work-left", work.name])
        for name in swapped:
            self.assertEqual((self.data / name / "notes.txt").read_text(), "mine")
        self.assertTrue((self.data / "moved-1").exists() and (self.data / "moved-2" / "copy").exists())
        self.assertEqual([*self.data.glob("gone-*")], [])

    def test_a_removal_that_was_cut_short_is_finished(self):
        """Wherever that was: before the first file, or with some of them gone."""
        unlink, removed = os.unlink, []

        def one_only(path, **options):
            if removed:
                raise KeyboardInterrupt
            removed.append(path)
            unlink(path, **options)

        for cut in (patch("shutil.rmtree", side_effect=KeyboardInterrupt), patch.object(copies.os, "unlink", one_only)):
            with self.subTest(cut), cut, suppress(KeyboardInterrupt), work_directory(self.data) as work:
                for name in ("a", "b", "c"):
                    (work / name).touch()
            gone, = self.data.iterdir()
            self.assertEqual([path.name for path in gone.iterdir()], [work.name])
            with work_directory(self.data):
                self.assertFalse(gone.exists())
            self.assertEqual([*self.data.iterdir()], [])
        self.assertEqual(len(removed), 1)

    def test_the_copies_can_be_kept(self):
        with redirect_stdout(StringIO()), work_directory(self.data, keep=True) as work:
            (work / "copy").touch()
        kept, = self.data.iterdir()
        self.assertTrue(kept.name.startswith("kept-") and (kept / "copy").exists())
        with work_directory(self.data):
            pass
        self.assertTrue((kept / "copy").exists())

    def test_two_runs_of_one_second_are_two(self):
        made = {"made": "2026-01-01T20:00:00"}
        paths = [save_run(self.data / "runs", made | {"number": number}) for number in range(3)]
        self.assertEqual([load_run(path)["number"] for path in paths], [0, 1, 2])
        self.assertEqual({*(self.data / "runs").iterdir()}, {*paths})  # nothing half written is left
        for number, path in enumerate(paths):
            os.utime(path, (number, number))
        self.assertEqual(last_run(self.data / "runs"), paths[2])
        with self.assertRaises(TypeError):
            save_run(self.data / "runs", made | {"number": object()})
        self.assertEqual(len([*(self.data / "runs").iterdir()]), 3)
        self.assertIsNone(last_run(self.data))

    def test_numbers_to_try(self):
        find = self.data / "find.py"
        find.write_text("import x\n_NEAREST = 5  # photos\n_SURE = 0.65\n_FAR = (0.0, False)\n_NAME = 'x'\n\ndef f():\n    _IN = 1\n")
        own = numbers(find)
        self.assertEqual(own, {"_NEAREST": 5, "_SURE": 0.65})
        found = read("_NEAREST=3 _SURE=1", own)
        self.assertEqual((found, type(found["_NEAREST"]), type(found["_SURE"])), ({"_NEAREST": 3, "_SURE": 1.0}, int, float))
        self.assertEqual(read("", own), {})
        for wrong in ("_NEAREST=2.5", "_NEAREST=0", "_NEAREST=-1", "_SURE=nan", "_SURE=inf", "_SURE=-0.1", "_SURE", "_SURE=", "_SURE=x", "_SURRE=0.6", "_FAR=1", "=1"):
            with self.assertRaises(Problem, msg=wrong):
                read(wrong, own)

    def test_a_digest_is_of_what_is_in_the_files(self):
        for name in ("a.py", "b.json"):
            (self.data / name).write_text(name)
        before = digest(self.data, self.data.iterdir())
        self.assertEqual(digest(self.data, sorted(self.data.iterdir(), reverse=True)), before)
        (self.data / "b.json").write_text("b.jsoN")
        self.assertNotEqual(digest(self.data, self.data.iterdir()), before)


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
        # What is not in the library was written down for each of them.
        self.assertEqual(len({thing for things in NOT_THERE for thing in things}), sum(map(len, NOT_THERE)))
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

    def test_another_batch_has_no_other_language_or_neighbour_of_the_same(self):
        """The Chinese sentence about a photo is the English one asked again,
        and so is one about the next photo of a burst."""
        with tempfile.TemporaryDirectory() as folder:
            library = Library(make_catalog(Path(folder), {
                f"day{number:03}-{at}": (f"/p/{number}-{at}.jpg", {"capture_time": f"2024-{1 + number // 28:02}-{1 + number % 28:02}T1{at}:00:00"},
                                       f"A long sentence about what happened on day {number}, take {at}", None, (), None)
                for number in range(330) for at in (0, 1)}))
            translated = [{"asset": photo.asset_id, "text": f"第 {photo.asset_id} 张的说明"} for photo in library.photos]
            seen: set = set()
            for batch in range(3):
                questions = others(lambda: visual_questions(library, translated), batch) if batch else visual_questions(library, translated)
                days = {library.photos[number].taken[:10] for question in questions for number in question.must}
                self.assertTrue(days)
                self.assertFalse(days & seen, batch)
                seen |= days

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
            self.assertEqual(len({question.text for question in joined}), len(joined))
            for question in joined:
                self.assertTrue(question.must)
                self.assertTrue(question.must <= question.right <= library.annotated)
            before = {photo for photos in library.tags.values() for photo in photos}
            take_notes_off(path, half_of(photo.asset_id for photo in library.photos))
            after = Library(path)
            left = {photo for photos in after.tags.values() for photo in photos}
            self.assertTrue(left < before and left)
            self.assertEqual(len(after.photos), len(library.photos))

    def test_the_pictures_are_asked_without_a_word(self):
        """What the questions were made of is in none of the columns a search
        can read, nor in the file's name."""
        from media_workspace.db import list_image_assets, search_index

        with tempfile.TemporaryDirectory() as folder:
            path = make_catalog(Path(folder))
            with closing(connect(path)) as db:
                db.execute("UPDATE assets SET user_description = 'my own words', metadata_json = json_set(metadata_json, '$.title', 'Song', '$.artist', 'Band')")
                db.commit()
            leave_the_pictures(path)
            with closing(connect(path)) as db:
                init_db(db)
                search_index.refresh(db)
                for word in ("cat", "bridge", "fog", "Kyoto", "东京", "旧金山旅行", "Dot", "0Y1A1180", "Trips", "Hasselblad", "X-T3", "own words", "Song", "Band", "PARKING"):
                    self.assertEqual(list_image_assets(db, "all", search=word), [], word)
                self.assertEqual(len(list_image_assets(db, "all")), len(PHOTOS))
                self.assertEqual(len(list_image_assets(db, "all", search="2025年11月")), 2)  # when it was taken is no word about it

    def test_only_photos_the_pictures_know_are_judged(self):
        """One without a vector, or with one of the file as it was, is not
        found by its look: that is no fault of the search."""
        with tempfile.TemporaryDirectory() as folder:
            path = make_catalog(Path(folder))
            with closing(connect(path)) as db:
                db.execute("DELETE FROM asset_semantic WHERE asset_id = 'b-cat'")
                db.execute("UPDATE assets SET fingerprint = 'changed' WHERE asset_id = 'c-church'")
                db.commit()
            library = Library(path)
            def judged():
                return {library.photos[number].asset_id for number in library.annotated}

            self.assertEqual((judged(), library.unpictured), ({"a-bridge", "d-tower"}, 2))
            library.judge({"m"})
            self.assertEqual((judged(), library.unpictured), ({"a-bridge", "d-tower"}, 2))
            # A version reads the vectors of its own model alone, however many of the others work.
            with closing(connect(path)) as db:
                db.execute("UPDATE asset_semantic SET model = 'retired' WHERE asset_id = 'a-bridge'")
                db.commit()
            library = Library(path)
            library.judge({"m"})
            self.assertEqual((judged(), library.unpictured), ({"d-tower"}, 3))
            library.judge({"m", "retired"})  # nothing that both versions can compare
            self.assertEqual((judged(), library.unpictured), (set(), 4))

    def test_no_notes_are_no_notes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = make_catalog(Path(folder))
            with closing(connect(path)) as db:
                db.execute("UPDATE assets SET user_description = 'my own words'")
                db.commit()
            take_notes_off(path, ["b-cat"])
            library = Library(path)
            self.assertEqual({library.photos[number].asset_id for number in library.may_find("own words")}, {*PHOTOS} - {"b-cat"})
            self.assertEqual({library.photos[number].asset_id for number in library.may_find("cat")}, {"c-church"})

    def test_marks_overrule_answers(self):
        index = self.library.index
        known = Question("tag", "night", {index["d-tower"]}, {index["d-tower"]})
        by_hand = [question for question in hand_questions(["foggy bridge", {"text": " foggy  bridge "}]) if question.category == "hand"]
        self.assertEqual([question.text for question in by_hand], ["foggy bridge"])
        apply_labels([known, *by_hand], {"tag:night": {"d-tower": False, "a-bridge": True, "gone": True}, "hand:foggy bridge": {"a-bridge": True, "b-cat": False}},
                     self.library)
        self.assertEqual((known.must, known.right, known.judged), ({index["a-bridge"]}, {index["a-bridge"]}, None))
        self.assertEqual((by_hand[0].must, by_hand[0].judged), ({index["a-bridge"]}, {index["a-bridge"], index["b-cat"]}))
        # What the library was said not to have, and has: how much of it nobody knows, so it
        # is no question any more, of the words or of the pictures.
        there = [Question(category, "cat", nothing=True) for category in ("none", "absent", "box-absent")]
        apply_labels(there, {question.key: {"b-cat": True} for question in there}, self.library)
        for question in there:
            answer = [index["b-cat"]] if question.category == "none" else {"photos": [index["b-cat"]], "strong": 1}
            self.assertIsNone(_score(question, answer)[0].total, question.category)
            self.assertFalse(question.nothing)
        # Somebody only looked at what was found, and there is nothing of it: that stays the answer.
        nothing = Question("absent", "cat", nothing=True)
        apply_labels([nothing], {"absent:cat": {"b-cat": False}}, self.library)
        self.assertEqual([_score(nothing, {"photos": [index["b-cat"]], "strong": strong})[0].total for strong in (0, 1)], [1.0, 0.0])
        # The same word asked of the tags and of the pictures: two questions,
        # and marks for the one say nothing about the other.
        tag, scene = Question("tag", "night", {1}, {1}), Question("scene", "night", {1}, {1})
        apply_labels([tag, scene], {"scene:night": {"d-tower": False}}, self.library)
        self.assertEqual((tag.must, index["d-tower"] in scene.right), ({1}, False))

    def test_what_only_the_pictures_can_find(self):
        """Without its notes a photo still has a person, a place, a date and a
        camera: what the words find by those is not the pictures' doing."""
        question = Question("box-with", "2025 cat", {1, 2}, {1, 2, 3, 4}, judged={1, 2, 3, 4})
        self.assertEqual(only_seen(question, {2, 3, 4, 5}, [[3, -1], []]), {2, 4})
        self.assertEqual(only_seen(question, {2, 3, 4, 5}, [[], []]), {2, 3, 4})
        # One that could not be asked found nothing that anybody knows of.
        for unknown in ({"error": "broken"}, None):
            self.assertIsNone(only_seen(question, {2, 3, 4, 5}, [[3, -1], unknown]))
            self.assertEqual(only_seen(question, {5}, [unknown]), set())  # and here there is nothing to know

    def test_a_question_nobody_can_say_it_of_counts_for_neither_version(self):
        tower, bridge, cat = (self.library.index[name] for name in ("d-tower", "a-bridge", "b-cat"))
        box = [Question("box-with", text, {tower, bridge}, {tower, bridge}, judged={tower, bridge, cat}) for text in ("night", "2025 night")]
        # And one whose every right photo was marked wrong: it is not wrong to find none.
        tag = [Question("tag", text, {tower}, {tower}) for text in ("fog", "sea")]
        answer = {"photos": [tower], "strong": 1, "pictures": "used"}
        version = {"name": "", "path": "", "branch": "", "commit": "", "dirty": False, "digest": "", "prepared": {}, "loading": None, "pictureTimes": [], "times": [],
                   "hand": {}, "visual": {}, "box": {"night": answer, "2025 night": answer}}
        run = {"made": "2026-01-01T00:00:00", "catalog": "", "bare": [tower, bridge], "batch": 0, "remarks": [], "notes": [tower, bridge, cat], "timed": [],
               "photos": [[photo.asset_id, photo.stem, photo.caption, photo.taken, photo.place, photo.preview] for photo in self.library.photos],
               "questions": [pack(question) for question in (*box, *tag)],
               "versions": [{**version, "words": {"night": [bridge], "2025 night": []}, "text": {"fog": [cat], "sea": [tower]}},
                            {**version, "words": {"night": [bridge], "2025 night": {"error": "broken"}}, "text": {"fog": [], "sea": [tower]}}]}
        result = evaluate(run, {"tag:fog": {"d-tower": False}})
        by = {category["key"]: category for category in result["categories"]}
        self.assertEqual([[row["unnoted"] for row in question["versions"]] for question in result["questions"][:2]], [[1.0, 1.0], [None, None]])
        self.assertTrue(any("有 1 道搜索框的题" in note for note in result["notes"]))
        self.assertEqual([(version["questions"], version["scored"], version["total"]) for version in by["tag"]["versions"]], [(2, 1, 1.0)] * 2)
        self.assertEqual(by["tag"]["changes"], {"better": 0, "worse": 0, "same": 1, "unknown": 1})
        self.assertEqual([version["pictures"] for version in result["questions"][0]["versions"]], ["used"] * 2)
        # Not a run that some of is missing of: one version's answer, or a part older ones didn't have.
        # Or an answer there is nothing in.
        for broken in ({"words": None}, {"box": {"night": answer}}, {"box": {}}, {"text": {}}, {"hand": {"night": answer}},
                       *({"box": {"night": answer, "2025 night": nothing}} for nothing in (
                           None, {}, 1, "", {"photos": [tower]}, {"photos": None, "strong": 1}, {"photos": [tower] * 20, "strong": 20}, {"photos": [tower], "strong": 4},
                           {"photos": [tower], "strong": True}, {"photos": [tower], "strong": -1}, {"photos": [None], "strong": 1}, {"photos": [9999999], "strong": 1}, {"photos": [-2], "strong": 1})),
                       {"text": {"fog": [cat, cat], "sea": []}}, {"text": {"fog": [True], "sea": []}},
                       *({"words": {"night": nothing}} for nothing in (None, 1, {}, answer, [9999999], [-2], [None], [True], [tower, tower])),
                       {"text": {"fog": None, "sea": []}}):
            for versions in ([run["versions"][0], {**run["versions"][1], **broken}], [{**version, **broken} for version in run["versions"]]):
                with self.subTest(broken, both=versions[0] != run["versions"][0]), self.assertRaisesRegex(Incomplete, "请重跑"):
                    evaluate({**run, "versions": versions}, {})
        with self.assertRaisesRegex(Incomplete, "请重跑"):
            evaluate({**run, "versions": []}, {})
        # The pictures were not searched: a run of words alone, with no question of them.
        words = {**run, "questions": [pack(question) for question in tag], "versions": [{**version, "box": {}, "words": {}} for version in run["versions"]]}
        self.assertEqual([category["key"] for category in evaluate(words, {})["categories"]], ["tag"])
        # One that failed did answer: it says so, and that is nothing found.
        failed = {"text": {"fog": {"error": "broken"}, "sea": [tower]}}
        self.assertEqual(evaluate({**words, "versions": [{**words["versions"][0], **failed}]}, {})["categories"][0]["versions"][0]["total"], 0.5)
        without = {key: value for key, value in run["versions"][1].items() if key != "words"}
        with self.assertRaisesRegex(Incomplete, "请重跑"):
            evaluate({**run, "versions": [without]}, {})

    def test_a_run_is_scored_again_with_marks(self):
        tower, bridge, cat = (self.library.index[name] for name in ("d-tower", "a-bridge", "b-cat"))
        questions = [Question("tag", "night", {tower}, {tower}), *hand_questions(["foggy bridge"])]
        prepared = {"schema": 19}
        version = {"name": "旧版", "path": "/x", "branch": "", "commit": "abc", "dirty": False, "digest": "d", "prepared": prepared, "loading": None, "pictureTimes": [], "words": {}}
        found = {"photos": [cat, bridge], "strong": 2, "ms": 5.0}
        run = {
            "made": "2026-01-01T00:00:00", "catalog": "/none", "bare": [], "batch": 0, "remarks": [], "notes": [tower, bridge, cat],
            "photos": [[photo.asset_id, photo.stem, photo.caption, photo.taken, photo.place, photo.preview] for photo in self.library.photos],
            "questions": [pack(question) for question in questions], "timed": [("tag", "night")],
            "versions": [{**version, "text": {"night": []}, "hand": {"foggy bridge": {"photos": [], "strong": 0}}, "box": {}, "visual": {"foggy bridge": found}, "times": [40.0]},
                         {**version, "name": "新版", "text": {"night": [tower]}, "hand": {"foggy bridge": {"error": "broken"}}, "box": {}, "visual": {"foggy bridge": found}, "times": [2.0]}],
        }
        path = save_run(Path(self.folder.name) / "runs", run)
        result = evaluate(load_run(path), {})
        by_category = {category["key"]: category for category in result["categories"]}
        self.assertEqual([version["total"] for version in by_category["tag"]["versions"]], [0.0, 1.0])
        self.assertEqual(by_category["tag"]["changes"]["better"], 1)
        self.assertEqual([overall["total"] for overall in result["overall"]], [0.0, 1.0])
        self.assertIsNone(by_category["hand-visual"]["versions"][0]["total"])
        self.assertEqual(result["versions"][0]["times"]["all"], [40.0, 40.0, 1])
        self.assertIn("0 → 100", table(result))
        marked = evaluate(load_run(path), {"hand:foggy bridge": {"a-bridge": True, "b-cat": False}})
        by_category = {category["key"]: category for category in marked["categories"]}
        self.assertAlmostEqual(by_category["hand-visual"]["versions"][0]["first"], 1 / 1.584962500721156)  # second place
        self.assertEqual(by_category["hand"]["versions"][0]["recall"], 0.0)
        # The same words as a made question and as one's own, with the pictures: two answers.
        run["questions"].append(pack(Question("hand", "night", judged=set())))
        for version in run["versions"]:
            version["hand"]["night"] = {"photos": [cat], "strong": 1}
        by_category = {category["key"]: category for category in evaluate(run, {"hand:night": {"b-cat": True}})["categories"]}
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
            return self.ask("POST", "/label", {"question": "tag:雾", "marks": {str(photo): ok}}, **{"Content-Type": "application/json"})[0]

        self.assertEqual((mark(True), mark(False, 1)), (200, 200))
        self.assertEqual(self.labels.load(), {"tag:雾": {"one": True, "two": False}})
        self.assertEqual((mark(None), mark(None, 1)), (200, 200))
        self.assertEqual(self.labels.load(), {})
        self.assertEqual((mark("yes"), mark(True, 9), mark(True, "x")), (400, 400, 400))
        self.assertEqual(self.labels.load(), {})

    def test_other_pages_are_refused(self):
        body = {"question": "tag:x", "marks": {"0": True}}
        self.assertEqual(self.ask("POST", "/label", body, **{"Content-Type": "application/json", "Origin": "https://example.com"})[0], 403)
        self.assertEqual(self.ask("POST", "/label", body, **{"Content-Type": "text/plain"})[0], 403)
        self.assertEqual(self.ask("GET", "/", Host="example.com")[0], 403)
        self.assertEqual(self.labels.load(), {})


if __name__ == "__main__":
    unittest.main()
