"""Exercise the semantic job and real ranking without downloading any weights."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

from media_workspace import semantic
from media_workspace.catalog import CatalogPaths
from media_workspace.db import connect, init_db, list_image_assets
from media_workspace.db.assets import upsert_preview_entry
from media_workspace.db.jobs import create_job, get_job, request_job_cancel, request_job_pause, request_job_resume
from media_workspace.metadata import iso_mtime, quick_fingerprint


def vector(x, y):
    result = np.zeros(512, dtype="<f2")
    result[:2] = (x, y)
    return result.tobytes()


class SemanticTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, AFTERFRAME_SEMANTIC_DIR=folder))
        self.enterContext(patch("media_workspace.local_image_job._lower_priority"))
        self.factory = self.enterContext(patch.object(semantic, "Encoder"))
        self.encoder = self.factory.return_value
        self.encoder.image.return_value = vector(1, 0)
        self.encoder.text.return_value = np.frombuffer(vector(1, 0), dtype="<f2").astype(np.float32)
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

    def test_upgrade_then_incremental_refresh_invalidates_stale_vectors_only(self):
        self.db.executescript("DROP TABLE asset_semantic; PRAGMA user_version=0;")
        init_db(self.db)
        self.assertEqual(self.index()["indexed"], 3)
        self.factory.assert_called_once()
        self.assertEqual(self.encoder.image.call_count, 3)
        self.factory.reset_mock()
        self.assertEqual(self.index(), {"total": 0})
        self.factory.assert_not_called()
        self.db.execute("UPDATE asset_semantic SET model='old' WHERE asset_id='a'")
        self.db.execute("UPDATE assets SET modified_time='new' WHERE asset_id='b'")
        self.assertEqual(semantic.search(self.db, "orange"), ["c"])
        self.assertEqual(semantic.status(self.db, True)["indexed"], 1)
        self.assertEqual(self.index()["indexed"], 2)
        self.assertEqual(self.encoder.image.call_count, 2)
        self.assertEqual(semantic.search(self.db, "橙色"), ["a", "b", "c"])
        self.assertFalse(list_image_assets(self.db, "all", search="橙色"))
        self.assertEqual(semantic.clear(self.db), {"deleted": 3})
        self.factory.reset_mock()
        self.assertEqual(semantic.search(self.db, "橙色"), [])
        self.factory.assert_not_called()
        self.assertEqual(len(list_image_assets(self.db, "all")), 3)

    def test_scope_precedes_limit_and_intersects_nested_collections_and_filters(self):
        self.index()
        self.db.executescript("""
            INSERT INTO collections (collection_id, name, kind) VALUES ('root', 'Root', 'manual');
            INSERT INTO collections (collection_id, name, kind, parent_collection_id)
                VALUES ('sub', 'Sub', 'manual', 'root');
            INSERT INTO collection_items (collection_id, asset_id) VALUES ('sub','c'), ('root','b');
            UPDATE assets SET app_rating=5 WHERE asset_id='c';
        """)
        self.db.execute("UPDATE asset_semantic SET vector=? WHERE asset_id='c'", (vector(0, 1),))
        for i in range(101):
            key = f"extra-{i}"
            self.db.execute("""
                INSERT INTO assets (asset_id,asset_type,canonical_path,stem,normalized_stem,stem_key,extension,
                                    fingerprint,file_size,modified_time)
                SELECT ?,asset_type,?, ?,?,?,extension,fingerprint,file_size,modified_time FROM assets WHERE asset_id='a'
            """, (key, key, key, key, key))
            self.db.execute("""INSERT INTO image_lookup_registry (image_path,image_asset_id,match_status,resolver_version)
                              VALUES (?,?,'unmatched','test')""", (key, key))
            self.db.execute("""INSERT INTO asset_semantic (asset_id,model,vector,fingerprint,file_size,modified_time)
                SELECT ?,model,vector,fingerprint,file_size,modified_time FROM asset_semantic WHERE asset_id='a'""", (key,))
        self.assertNotIn("c", semantic.search(self.db, "orange"))
        self.assertEqual(semantic.search_result(self.db, "orange", scope={"search": "no-such-file"}),
                         {"ids": [], "hasIndex": True, "scored": False})
        view = {"collectionId": "root", "base": {"status": "rated"}}
        self.assertEqual(semantic.search(self.db, "orange", scope=view), ["c"])
        self.assertEqual(semantic.search(self.db, "orange", scope={**view, "includeDescendants": False}), [])
        self.assertEqual(semantic.search(self.db, "orange", scope={"base": {"visual_ids": []}}), [])
        self.assertEqual(semantic.search(self.db, "orange", scope={"collectionId": "root", "search": "c.png"}), ["c"])
        self.assertEqual(semantic.search(self.db, "orange", scope={"filters": {"in_collection": "sub"}}), ["c"])

    def test_description_vocabulary_is_independent_of_the_view(self):
        from media_workspace.db.locations import set_manual_asset_location
        set_manual_asset_location(self.db, "a", 47.37, 8.54)
        self.db.execute("""UPDATE assets SET metadata_json=json_set(coalesce(metadata_json, '{}'),
                           '$.camera_model', 'X2D', '$.lens_model', 'XCD 55')""")
        names = semantic.vocabulary(self.db)
        self.assertEqual(names["cameras"], [{"value": "X2D"}])
        self.assertEqual(names["lenses"], [{"value": "XCD 55"}])
        self.assertTrue(names["cities"][0]["value"])

    def test_invalid_intent_never_falls_back_to_all_photos(self):
        for intent in (None, [], {"filters": None}, {"scene": None}, {"make": 1}, {"scene": ""},
                       {"filters": {"rating_min": True}}, {"filters": {"rating_max": "4"}},
                       {"filters": {"asset_type": "other"}}, {"filters": {"camera": []}}):
            with self.assertRaises(ValueError):
                semantic.search(self.db, "sky", scope={"intent": intent})
        self.factory.assert_not_called()

    def test_encode_visual_description_without_the_request(self):
        self.index()
        for query, subject in (
            ("能不能帮我找一下图库里所有屋顶上的合影的照片？", "屋顶上的合影的图片"),
            ("请帮我找相册里没有车的夜景", "没有车的夜景"),
            ("帮我找图库里所有人都微笑的照片", "所有人都微笑的图片"),
            ("能不能帮我找一下图库里所有人的合影？", "所有人的合影"),
            ("我想找相册里一张张笑脸", "一张张笑脸"),
            ("帮我找图库里出租车的照片", "出租车的图片"),
            ("Could you please show me all my pictures of a self portrait of Van Gogh?", "a self portrait of Van Gogh"),
            ("FIND ME photos of a dog without a collar", "a dog without a collar"),
            ("Show me a photo of a photo of a cat", "a photo of a cat"),
            ("Please search for a sign that says show me", "a sign that says show me"),
        ):
            with self.subTest(query=query):
                semantic.search(self.db, query)
                self.encoder.text.assert_called_with(subject)

    def test_unprompted_and_ambiguous_descriptions_are_preserved(self):
        for scene in (
            "找工作", "找出海的船", "搜索引擎", "别帮我找猫", "请帮我找一张", "找不到家的狗", "旧照片",
            "帮我找出海的船的照片", "能不能帮我找出租车的照片？", "我想找出口标志", "帮我找所有人都微笑的照片",
            "帮我找画框里的照片", "我想搜一下挂在墙上的照片", "帮我找我的照片", "帮我找一张张笑脸",
            "Find me on a beach", "a photo of a dog", "the show must go on", "finder", "don't show me dogs", "show me 🎞",
        ):
            self.assertEqual(semantic._visual_query(scene), scene)

    def test_description_filters_intersect_before_ranking_and_only_encode_the_scene(self):
        from media_workspace.db.locations import set_manual_asset_location
        self.index()
        set_manual_asset_location(self.db, "a", 47.37, 8.54)
        self.db.execute("""UPDATE assets SET app_rating=5, metadata_json=json_set(
            coalesce(metadata_json, '{}'), '$.camera_make', 'Hasselblad AB',
            '$.capture_time', '2025-03-15T10:42:00') WHERE asset_id IN ('a', 'b')""")
        filters = {"country": "CH", "rating_min": 4, "date_from": "2025-01-01", "date_to": "2025-12-31"}
        intent = {"filters": filters, "make": "Hasselblad", "scene": "雪山日落"}
        self.assertEqual(semantic.search(self.db, "去年在瑞士用哈苏拍的四星以上雪山日落", scope={"intent": intent}), ["a"])
        self.encoder.text.assert_called_once_with("雪山日落")
        self.factory.reset_mock()
        for key, value in (("country", "JP"), ("date_to", "2024-12-31"), ("rating_max", 3), ("asset_type", "raw")):
            changed = {**intent, "filters": {**filters, key: value}}
            self.assertEqual(semantic.search(self.db, "sunset", scope={"intent": changed}), [])
        self.assertEqual(semantic.search(self.db, "sunset", scope={"intent": {**intent, "make": "Canon"}}), [])
        self.db.execute("""UPDATE assets SET metadata_json=json_set(metadata_json, '$.capture_time', '2025-05-04')
                           WHERE asset_id='b'""")
        self.assertEqual(semantic.search(self.db, "Hasselblad", scope={"intent": {
            "make": "Hasselblad", "scene": ""}}), ["b", "a"])
        self.factory.assert_not_called()

    def test_semantic_scope_input_must_be_bounded_and_structured(self):
        from io import BytesIO

        from media_workspace import cli
        for raw in (b"[]", b"{}", b'{"scope":[],"query":"a"}', b'{"scope":{},"query":9}'):
            with self.assertRaises(ValueError):
                cli._read_semantic_scope(BytesIO(raw))
        payload = b'{"scope":{"strongOnly":true},"query":"cat"}'
        self.assertEqual(cli._read_semantic_scope(BytesIO(payload)), ("cat", {"strongOnly": True}))
        with patch.object(cli, "_MAX_SEMANTIC_INPUT", 20), self.assertRaisesRegex(ValueError, "too large"):
            cli._read_semantic_scope(BytesIO(payload))

    def test_strong_search_reports_empty_index_and_rejects_bad_options(self):
        self.assertEqual(semantic.search_result(self.db, "sky", scope={"strongOnly": True}),
                         {"ids": [], "hasIndex": False, "scored": False})
        for scope in ({"strong_only": True}, {"strongOnly": 1}, {"strongOnly": "true"}, []):
            with self.assertRaises(ValueError):
                semantic.search(self.db, "sky", scope=scope)
        self.factory.assert_not_called()

    def test_strong_only_keeps_the_rank_and_can_return_no_matches(self):
        self.index()
        self.db.executemany("UPDATE asset_semantic SET vector=? WHERE asset_id=?",
                            [(vector(4, 9), "a"), (vector(4, 10), "b"), (vector(9, 1), "c")])
        self.assertEqual(semantic.search(self.db, "橙色"), ["c", "a", "b"])
        self.assertEqual(semantic.search(self.db, "橙色", scope={"strongOnly": True}), ["c", "a"])
        self.db.execute("UPDATE asset_semantic SET vector=?", (vector(0, 1),))
        self.assertEqual(semantic.search(self.db, "orange", scope={"strongOnly": True}), [])
        self.assertEqual(semantic.search(self.db, "orange"), ["a", "b", "c"])
        self.assertTrue(semantic.search_result(self.db, "orange", scope={"strongOnly": True})["scored"])
        self.db.execute("UPDATE asset_semantic SET vector=?", (vector(0, 0),))
        self.assertFalse(semantic.search_result(self.db, "orange", scope={"strongOnly": True})["scored"])

    def test_cosine_rank_invalid_rows_and_reference_order(self):
        self.index()
        self.db.executemany("UPDATE asset_semantic SET vector=? WHERE asset_id=?",
                            [(vector(3, 4), "a"), (vector(0, 1), "b"), (vector(1, 0), "c")])
        ids = semantic.search(self.db, "橙色")
        self.assertEqual(ids, ["c", "a", "b"])
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.db, "all", base={"visual_ids": ids})], ids)
        self.db.execute("UPDATE assets SET app_rating=5 WHERE asset_id='b'")
        self.assertEqual([r["asset_id"] for r in list_image_assets(self.db, "rated", base={"visual_ids": ids})], ["b"])
        self.assertEqual(list_image_assets(self.db, "missing", base={"visual_ids": ids}), [])
        self.db.executemany("UPDATE asset_semantic SET vector=? WHERE asset_id=?",
                            [(vector(0, 0), "b"), (vector(np.nan, 0), "c")])
        self.assertEqual(semantic.search(self.db, "橙色"), ["a"])
        for query in (" ", "a" * 513):
            with self.assertRaises(ValueError):
                semantic.search(self.db, query)

    def test_pause_resume_and_cancel_keep_completed_rows(self):
        job = self.start()

        def pause(_):
            request_job_pause(self.db, job)
            return vector(1, 0)

        self.encoder.image.side_effect = pause
        self.assertEqual(semantic.run_job(self.db, job, self.catalog)["indexed"], 1)
        self.assertEqual(get_job(self.db, job)["status"], "paused")
        with self.assertRaises(RuntimeError):
            semantic.clear(self.db)
        request_job_resume(self.db, job)

        def cancel(_):
            request_job_cancel(self.db, job)
            return vector(1, 0)

        self.encoder.image.side_effect = cancel
        self.assertEqual(semantic.run_job(self.db, job, self.catalog)["indexed"], 2)
        self.assertEqual(get_job(self.db, job)["status"], "cancelled")
        self.assertEqual(semantic.run_job(self.db, job, self.catalog), {})
        self.encoder.image.side_effect = None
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
        self.assertIn((60, 40), [call.args[0].size for call in self.encoder.image.call_args_list])
        self.assertEqual(self.index(), {"total": 0})
        self.assertEqual(semantic.search(self.db, "橙色"), ["a", "b", "c"])
        self.db.execute("INSERT INTO raw_pairs(image_asset_id,raw_asset_id) VALUES ('a','b')")
        self.assertEqual(semantic.search(self.db, "orange"), ["a", "c"])
        self.assertEqual(semantic.status(self.db, True)["total"], 2)
        self.assertEqual(semantic.status(self.db, True)["waitingForPreview"], 0)
        raw = {"intent": {"filters": {"asset_type": "raw"}, "scene": ""}}
        self.assertEqual(semantic.search(self.db, "RAW", scope=raw), ["a"])
        self.db.execute("UPDATE raw_pairs SET state='split'")
        self.assertEqual(semantic.search(self.db, "RAW", scope=raw), ["b"])
        preview.unlink()
        self.assertIn("b", semantic.search(self.db, "orange"))
        self.db.execute("UPDATE assets SET fingerprint='changed' WHERE asset_id='b'")
        self.assertNotIn("b", semantic.search(self.db, "orange"))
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

        self.encoder.image.side_effect = replace
        self.assertEqual(self.index()["changed"], 1)
        self.assertEqual(semantic.search(self.db, "orange"), ["a", "c"])

    def test_changed_during_inference_offline_and_mislabeled_images_are_excluded(self):
        (self.root / "a.png").unlink()
        self.db.execute("UPDATE assets SET extension='.DNG' WHERE asset_id='b'")

        def change(_):
            self.db.execute("UPDATE assets SET fingerprint='changed' WHERE asset_id='c'")
            self.db.commit()
            return vector(1, 0)

        self.encoder.image.side_effect = change
        result = self.index()
        self.assertEqual([result[k] for k in ("total", "unavailable", "changed")], [2, 1, 1])
        self.assertEqual(semantic.search(self.db, "orange"), [])

    def test_runtime_error_fails_the_job_without_private_text(self):
        job = self.start()
        self.factory.side_effect = ImportError("private path", name="onnxruntime")
        with self.assertRaises(ImportError):
            semantic.run_job(self.db, job, self.catalog)
        self.assertEqual(get_job(self.db, job)["status"], "failed")
        self.assertEqual(get_job(self.db, job)["error"], "ImportError: onnxruntime")

    def test_junction_does_not_count_as_an_installed_model(self):
        with patch.object(Path, "is_junction", return_value=True, create=True), patch.object(semantic, "FILES", []):
            info = semantic.status(self.db, False)
            self.assertTrue(info["present"])
            self.assertFalse(info["installed"])
            with self.assertRaisesRegex(ValueError, "Invalid model directory"):
                semantic._verified_files()

    def test_bad_model_of_expected_size_is_rejected_before_initializing_the_runtime(self):
        files = [("model", 3, "0" * 64)]
        (self.root / "model").write_bytes(b"bad")
        with patch.object(semantic, "FILES", files), self.assertRaises(ValueError):
            semantic._verified_files()
