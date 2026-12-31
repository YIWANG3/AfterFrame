"""Local text stays separate from annotations across upgrades, refreshes and job control."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from PIL import Image

from media_workspace.db import connect, init_db, list_image_assets, search_index
from media_workspace.db.analysis import analysis_status
from media_workspace.db.browse import browse_collection, count_image_assets
from media_workspace.db.detail import asset_detail
from media_workspace.db.jobs import create_job, get_job, request_job_cancel, request_job_pause, request_job_resume
from media_workspace.local_ocr import run_local_ocr_job
from media_workspace.metadata import iso_mtime, quick_fingerprint


class LocalTextTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = connect(self.root / "catalog.sqlite3")
        self.addCleanup(self.db.close)
        init_db(self.db)
        self.startPatch = patch("media_workspace.local_image_job._lower_priority")
        self.startPatch.start()
        self.addCleanup(self.startPatch.stop)
        for key in ("a", "b", "c"):
            path = self.root / f"{key}.png"
            Image.new("RGB", (45, 68), "white").save(path)
            self.db.execute("""
                INSERT INTO assets (asset_id,asset_type,canonical_path,stem,normalized_stem,stem_key,extension,
                                    fingerprint,file_size,modified_time,user_description)
                VALUES (?, 'image', ?, ?, ?, ?, '.png', ?, ?, ?, 'user notes')
            """, (key, str(path), key, key, key, quick_fingerprint(path), path.stat().st_size, iso_mtime(path)))
            self.db.execute("""
                INSERT INTO image_lookup_registry (image_path,image_asset_id,match_status,resolver_version)
                VALUES (?,?,'unmatched','test')
            """, (str(path), key))
        self.db.executescript("""
            INSERT INTO asset_ai_annotations (asset_id,provider,model,detected_text) VALUES ('a','provider','model','EXIT 24');
            INSERT INTO collections (collection_id,name,kind) VALUES ('album','Trip','manual');
            INSERT INTO collection_items (collection_id,asset_id) VALUES ('album','a'),('album','b');
        """)

    def start(self, **payload):
        return create_job(self.db, "local_ocr", payload=payload)["job_id"]

    def process(self, job_id, read):
        with patch("media_workspace.local_ocr._reader", return_value=read):
            return run_local_ocr_job(self.db, job_id)

    def query(self, **kwargs):
        self.db.commit()
        search_index.refresh(self.db)
        return [r["asset_id"] for r in list_image_assets(self.db, "all", **kwargs)]

    def test_existing_catalog_and_independent_search(self):
        self.db.executescript("DROP TABLE asset_local_text; PRAGMA user_version=0;")
        init_db(self.db)
        result = self.process(self.start(asset_ids=["a", "a"]), lambda _: ("杭州东站\nNorth 100%_!", "test"))
        self.assertEqual((result["recognized"], result["total"]), (1, 1))
        init_db(self.db)
        for search in ("杭州", "north EXIT", "notes 杭州 exit north 100%", '"North 100%"'):
            self.assertEqual(self.query(search=search), ["a"])
        self.assertEqual(self.query(filters={"ocr_contains": "100%_!"}), ["a"])
        self.assertEqual(self.query(filters={"ocr_contains": "EXIT"}), ["a"])
        self.assertEqual(self.query(filters={"ocr_contains": "24杭州"}), [])
        self.assertEqual([r["asset_id"] for r in browse_collection(self.db, "album", search="杭州")], ["a"])
        self.assertEqual(count_image_assets(self.db, "all", search="杭州"), 1)
        detail = asset_detail(self.db, self.root, asset_id="a")
        self.assertEqual(detail["local_ocr"]["text"], "杭州东站\nNorth 100%_!")
        self.assertEqual(detail["description"], "user notes")
        self.db.execute("DELETE FROM asset_ai_annotations")
        self.assertEqual(self.query(search="杭州"), ["a"])
        self.assertEqual(self.query(search="EXIT"), [])

    def test_pause_resume_uses_the_original_selection_even_when_membership_changes(self):
        job = self.start(collection_id="album")
        def pause(_):
            request_job_pause(self.db, job)
            return "one", "test"
        self.assertEqual(self.process(job, pause)["processed"], 1)
        self.assertEqual(get_job(self.db, job)["status"], "paused")
        self.db.execute("DELETE FROM collection_items")
        request_job_resume(self.db, job)
        self.assertEqual(self.process(job, lambda _: ("two", "test"))["recognized"], 2)
        self.assertEqual(get_job(self.db, job)["status"], "succeeded")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM asset_local_text").fetchone()[0], 2)
        self.assertEqual(self.process(job, Mock(side_effect=AssertionError)), {})

    def test_the_library_reads_what_is_missing_and_goes_on_after_a_pause(self):
        self.process(self.start(asset_ids=["a"]), lambda _: ("one", "test"))
        # Neither a RAW nor a photo that isn't there is waited for.
        self.db.execute("""
            INSERT INTO assets (asset_id,asset_type,canonical_path,stem,normalized_stem,stem_key,extension,fingerprint,file_size,modified_time,exists_on_disk)
            VALUES ('raw','image','/x.nef','x','x','x','.NEF','f',1,'2026',1), ('gone','image','/y.jpg','y','y','y','.jpg','f',1,'2026',0)
        """)
        self.db.commit()
        text = lambda: analysis_status(self.db)["text"]  # noqa: E731
        self.assertEqual(text(), {"done": 1, "total": 3})
        job = self.start(library=True)
        def pause(_):
            request_job_pause(self.db, job)
            return "", "test"
        self.assertEqual(self.process(job, pause)["total"], 2)
        self.assertEqual(text(), {"done": 2, "total": 3})
        request_job_resume(self.db, job)
        self.assertEqual(self.process(job, lambda _: ("three", "test"))["processed"], 2)
        self.assertEqual(text(), {"done": 3, "total": 3})
        self.assertEqual(self.process(self.start(library=True), Mock(side_effect=AssertionError))["total"], 0)
        # A photo whose file changed is one to read again.
        self.db.execute("UPDATE assets SET fingerprint='edited' WHERE asset_id='b'")
        self.assertEqual(text(), {"done": 2, "total": 3})

    def test_reading_the_library_again_says_so_while_it_runs_and_when_it_fails(self):
        self.process(self.start(asset_ids=["a", "b", "c"]), lambda _: ("old", "test"))
        job = self.start(library=True, force=True)
        seen = []
        def read(_):
            seen.append(get_job(self.db, job)["payload"]["force"])
            return "new", "test"
        self.assertEqual(self.process(job, read)["recognized"], 3)
        self.assertEqual(seen, [True] * 3)
        self.assertEqual(len(self.query(search="new")), 3)
        failed = self.start(library=True, force=True)
        with patch("media_workspace.local_ocr._reader", side_effect=RuntimeError), self.assertRaises(RuntimeError):
            run_local_ocr_job(self.db, failed)
        self.assertTrue(get_job(self.db, failed)["payload"]["force"])

    def test_after_an_import_only_the_photos_it_added_are_read(self):
        done = create_job(self.db, "import", payload={"image_dirs": [str(self.root)]})["job_id"]
        # An import starts before its photos are added; these three were there
        # already, and a second may have gone by since.
        self.db.execute("UPDATE assets SET created_at=(SELECT created_at FROM jobs WHERE job_id=?)", (done,))
        self.db.execute("UPDATE assets SET created_at='2020-01-01 00:00:00' WHERE asset_id='a'")
        self.db.commit()
        result = self.process(self.start(import_job_ids=[done]), lambda _: ("sign", "test"))
        self.assertEqual(result["recognized"], 2)
        self.assertEqual(set(self.query(search="sign")), {"b", "c"})

    def test_cancel_keeps_work_and_empty_results_are_cached(self):
        job = self.start(asset_ids=["a", "b"])
        def cancel(_):
            request_job_cancel(self.db, job)
            return "", "test"
        self.assertEqual(self.process(job, cancel)["empty"], 1)
        self.assertEqual(get_job(self.db, job)["status"], "cancelled")
        read = Mock(return_value=("sign", "test"))
        result = self.process(self.start(asset_ids=["a", "b"]), read)
        self.assertEqual((result["recognized"], result["cached"]), (1, 1))
        read.assert_called_once()
        self.process(self.start(asset_ids=["a"], force=True), read)
        self.assertEqual(set(self.query(search="sign")), {"a", "b"})

    def test_offline_changed_and_unreadable_files_do_not_erase_old_results(self):
        self.process(self.start(asset_ids=["a", "b"]), lambda _: ("station", "test"))
        (self.root / "a.png").unlink()
        (self.root / "b.png").write_bytes(b"replaced")
        result = self.process(self.start(asset_ids=["a", "b", "c"], force=True), Mock(side_effect=ValueError))
        self.assertEqual([result[k] for k in ("unavailable", "changed", "failed")], [1, 1, 1])
        self.assertEqual(self.query(search="station", filters={"ocr_contains": "exit"}), ["a"])
        self.db.execute("UPDATE assets SET fingerprint='different' WHERE asset_id='b'")
        self.assertEqual(self.query(search="station"), ["a"])
        self.assertEqual(self.query(filters={"ocr_contains": "station"}), ["a"])
        detail = asset_detail(self.db, self.root, asset_id="b")
        self.assertTrue(detail["local_ocr"]["stale"])
        self.assertIsNone(detail["local_ocr"]["text"])

    def test_normalizing_the_input_path_does_not_change_the_catalog_key(self):
        # Windows Path normalizes "/" to a backslash. A redundant segment
        # exercises the same distinction on every platform.
        stored = self.root.as_posix() + "/./a.png"
        self.db.execute("UPDATE assets SET canonical_path=? WHERE asset_id='a'", (stored,))
        result = self.process(self.start(asset_ids=["a"]), lambda _: ("station", "test"))
        self.assertEqual(result["recognized"], 1)
        self.assertEqual(self.query(search="station"), ["a"])

    def test_transparency_and_missing_unknown_extension_do_not_hide_text(self):
        path = self.root / "a.png"
        image = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
        image.putpixel((10, 10), (0, 0, 0, 255))
        image.save(path)
        self.db.execute("UPDATE assets SET fingerprint=?, file_size=?, modified_time=? WHERE asset_id='a'",
                        (quick_fingerprint(path), path.stat().st_size, iso_mtime(path)))
        self.db.execute("UPDATE assets SET canonical_path=? WHERE asset_id='b'", (str(self.root / "missing"),))
        reader = Mock(return_value=("station", "test"))
        result = self.process(self.start(asset_ids=["b", "a"]), reader)
        self.assertEqual((result["unavailable"], result["recognized"]), (1, 1))
        pixels = reader.call_args.args[0]
        self.assertEqual(pixels.getpixel((0, 0)), (255, 255, 255))
        self.assertEqual(pixels.getpixel((10, 10)), (0, 0, 0))

    def test_load_reader_only_when_needed_and_report_missing_backend(self):
        with patch("media_workspace.local_ocr._reader", return_value=lambda _: ("", "test")) as factory:
            run_local_ocr_job(self.db, self.start(asset_ids=["a", "b"]))
            factory.assert_called_once()
            factory.reset_mock()
            run_local_ocr_job(self.db, self.start(collection_id="album"))
            run_local_ocr_job(self.db, self.start(collection_id="missing"))
            factory.assert_not_called()
        job = self.start(asset_ids=["c"])
        with patch("media_workspace.local_ocr._reader", side_effect=ImportError("private", name="onnxruntime")):
            with self.assertRaises(ImportError):
                run_local_ocr_job(self.db, job)
        self.assertEqual(get_job(self.db, job)["error"], "ImportError: onnxruntime")
        self.assertEqual(get_job(self.db, job)["status"], "failed")

    def test_catalog_refresh_during_recognition_discards_the_result(self):
        def refresh(_):
            self.db.execute("UPDATE assets SET modified_time='new' WHERE asset_id='c'")
            self.db.commit()
            return "old pixels", "test"
        self.assertEqual(self.process(self.start(asset_ids=["c"]), refresh)["changed"], 1)
        self.assertEqual(self.query(search="pixels"), [])
