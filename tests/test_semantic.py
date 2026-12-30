"""The picture search's index job, without downloading any weights."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

from media_workspace import picture_model, semantic
from media_workspace.catalog import CatalogPaths
from media_workspace.db import connect, init_db, list_image_assets
from media_workspace.db.assets import upsert_preview_entry
from media_workspace.db.jobs import create_job, get_job, request_job_cancel, request_job_pause, request_job_resume
from media_workspace.metadata import iso_mtime, quick_fingerprint


def vector(x, y):
    result = np.zeros(picture_model.DIMENSIONS, dtype="<f2")
    result[:2] = (x, y)
    return result.tobytes()


class SemanticTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, AFTERFRAME_SEMANTIC_DIR=folder))
        self.enterContext(patch("media_workspace.local_image_job._lower_priority"))
        self.factory = self.enterContext(patch.object(semantic, "PhotoEncoder"))
        self.encoder = self.factory.return_value
        self.encoder.return_value = vector(1, 0)
        self.root = Path(folder)
        self.catalog = CatalogPaths(self.root)
        self.db = connect(self.root / "catalog.sqlite3")
        self.addCleanup(self.db.close)
        init_db(self.db)
        for key in ("a", "b", "c"):
            path = self.root / f"{key}.png"
            Image.new("RGB", (40, 24), "orange").save(path)
            self.db.execute("""
                INSERT INTO assets (asset_id,asset_type,canonical_path,stem,normalized_stem,stem_key,extension,
                                    fingerprint,file_size,modified_time)
                VALUES (?, 'image', ?, ?, ?, ?, '.png', ?, ?, ?)
            """, (key, str(path), key, key, key, quick_fingerprint(path), path.stat().st_size, iso_mtime(path)))
            self.db.execute("""
                INSERT INTO image_lookup_registry (image_path,image_asset_id,match_status,resolver_version)
                VALUES (?,?,'unmatched','test')
            """, (str(path), key))
        self.db.commit()

    def start(self):
        return create_job(self.db, "semantic")["job_id"]

    def index(self):
        return semantic.run_job(self.db, self.start(), self.catalog)

    def indexed(self):
        """The photos a search can use."""
        return [row[0] for row in self.db.execute("SELECT assets.asset_id " + semantic._SCOPE + " AND s.asset_id IS NOT NULL ORDER BY 1",
                                                  semantic._PARAMS)]

    def test_upgrade_then_incremental_refresh_invalidates_stale_vectors_only(self):
        self.db.executescript("DROP TABLE asset_semantic; PRAGMA user_version=0;")
        init_db(self.db)
        self.assertEqual(self.index()["indexed"], 3)
        self.factory.assert_called_once()
        self.assertEqual(self.encoder.call_count, 3)
        self.factory.reset_mock()
        self.assertEqual(self.index(), {"total": 0})
        self.factory.assert_not_called()
        self.db.execute("UPDATE asset_semantic SET model='old' WHERE asset_id='a'")
        self.db.execute("UPDATE assets SET modified_time='new' WHERE asset_id='b'")
        self.assertEqual(self.indexed(), ["c"])
        self.assertEqual(semantic.status(self.db, True)["indexed"], 1)
        self.assertEqual(self.index()["indexed"], 2)
        self.assertEqual(self.encoder.call_count, 2)
        self.assertEqual(self.indexed(), ["a", "b", "c"])
        self.assertEqual(semantic.clear(self.db), {"deleted": 3})
        self.factory.reset_mock()
        self.assertEqual(self.indexed(), [])
        self.factory.assert_not_called()
        self.assertEqual(len(list_image_assets(self.db, "all")), 3)

    def test_pause_resume_and_cancel_keep_completed_rows(self):
        job = self.start()

        def pause(_):
            request_job_pause(self.db, job)
            return vector(1, 0)

        self.encoder.side_effect = pause
        self.assertEqual(semantic.run_job(self.db, job, self.catalog)["indexed"], 1)
        self.assertEqual(get_job(self.db, job)["status"], "paused")
        with self.assertRaises(RuntimeError):
            semantic.clear(self.db)
        request_job_resume(self.db, job)

        def cancel(_):
            request_job_cancel(self.db, job)
            return vector(1, 0)

        self.encoder.side_effect = cancel
        self.assertEqual(semantic.run_job(self.db, job, self.catalog)["indexed"], 2)
        self.assertEqual(get_job(self.db, job)["status"], "cancelled")
        self.assertEqual(semantic.run_job(self.db, job, self.catalog), {})
        self.encoder.side_effect = None
        self.assertEqual(self.index()["total"], 1)

    def make_raw(self):
        self.db.execute("""UPDATE assets SET asset_type='raw', extension='.3fr',
                         canonical_path='offline/b.3fr', exists_on_disk=0 WHERE asset_id='b'""")
        self.catalog.previews_dir.mkdir()
        preview = self.catalog.previews_dir / "b.jpg"
        Image.new("RGB", (60, 40), "orange").save(preview, exif=Image.Exif())
        upsert_preview_entry(self.db, "b", "preview", "previews/b.jpg", 60, 40, "ready")
        return preview

    def test_cached_raw_is_searchable_offline_without_duplicates(self):
        preview = self.make_raw()
        self.assertEqual(self.index()["indexed"], 3)
        self.assertIn((60, 40), [call.args[0].size for call in self.encoder.call_args_list])
        self.assertEqual(self.index(), {"total": 0})
        self.assertEqual(self.indexed(), ["a", "b", "c"])
        self.db.execute("INSERT INTO raw_pairs(image_asset_id,raw_asset_id) VALUES ('a','b')")
        self.assertEqual(self.indexed(), ["a", "c"])
        self.assertEqual(semantic.status(self.db, True)["total"], 2)
        self.assertEqual(semantic.status(self.db, True)["waitingForPreview"], 0)
        # "RAW" in a description, as the search box asks it: a RAW of its own,
        # or the JPEG that stands for a merged pair.
        raw = {"any_of": [{"asset_type": "raw"}, {"has_raw": "with"}]}
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", filters=raw)], ["a"])
        self.db.execute("UPDATE raw_pairs SET state='split'")
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", filters=raw)], ["b"])
        preview.unlink()
        self.assertIn("b", self.indexed())
        self.db.execute("UPDATE assets SET fingerprint='changed' WHERE asset_id='b'")
        self.assertNotIn("b", self.indexed())
        self.assertEqual(self.index()["unavailable"], 1)

    def test_eligible_raw_waiting_for_thumbnail_and_job_markers(self):
        self.make_raw()
        self.db.execute("DELETE FROM preview_entries WHERE asset_id='b'")
        info = semantic.status(self.db, True, changes=True)
        self.assertEqual(info["waitingForPreview"], 1)
        self.assertEqual(info["sources"], [None])
        for kind in ("watched_scan", "preview"):
            create_job(self.db, kind)
            self.assertEqual(semantic.status(self.db, False, changes=True)["sources"], [None])
        pending = create_job(self.db, "import")["job_id"]
        self.assertEqual(semantic.status(self.db, False, changes=True)["sources"], [[pending, "queued"]])
        upsert_preview_entry(self.db, "b", "preview", "previews/b.jpg", 60, 40, "ready")
        self.assertEqual(semantic.status(self.db, True)["waitingForPreview"], 0)

    def test_raw_thumbnail_must_stay_in_catalog_and_not_change_during_inference(self):
        preview = self.make_raw()
        self.db.execute("UPDATE preview_entries SET relative_path='previews/../a.png'")
        self.assertEqual(self.index()["unavailable"], 1)
        self.db.execute("UPDATE preview_entries SET relative_path='previews/b.jpg'")
        self.db.commit()

        def replace(_):
            preview.write_bytes(b"changed")
            return vector(1, 0)

        self.encoder.side_effect = replace
        self.assertEqual(self.index()["changed"], 1)
        self.assertEqual(self.indexed(), ["a", "c"])

    def test_changed_during_inference_offline_and_mislabeled_images_are_excluded(self):
        (self.root / "a.png").unlink()
        self.db.execute("UPDATE assets SET extension='.DNG' WHERE asset_id='b'")

        def change(_):
            self.db.execute("UPDATE assets SET fingerprint='changed' WHERE asset_id='c'")
            self.db.commit()
            return vector(1, 0)

        self.encoder.side_effect = change
        result = self.index()
        self.assertEqual([result[k] for k in ("total", "unavailable", "changed")], [2, 1, 1])
        self.assertEqual(self.indexed(), [])

    def test_runtime_error_fails_the_job_without_private_text(self):
        job = self.start()
        self.factory.side_effect = ImportError("private path", name="onnxruntime")
        with self.assertRaises(ImportError):
            semantic.run_job(self.db, job, self.catalog)
        self.assertEqual(get_job(self.db, job)["status"], "failed")
        self.assertEqual(get_job(self.db, job)["error"], "ImportError: onnxruntime")

