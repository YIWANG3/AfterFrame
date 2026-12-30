"""Look-alike photos: the perceptual hash, the feature-print helper, the
visual job that stores both, and the similar / duplicate lookups."""
from __future__ import annotations

import base64
import json
import math
import os
import sqlite3
import stat
import sys
import tempfile
import textwrap
import tracemalloc
import unittest
from io import BytesIO, StringIO, TextIOWrapper
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw

from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, init_db, list_image_assets, search_index, summary, upsert_image_asset, upsert_registry
from media_workspace.db import visual as db_visual
from media_workspace.db.browse import count_image_assets, locate_image_asset
from media_workspace.db.visual import (
    VisualIndex,
    _similar_in_chunks,
    count_duplicate_assets,
    find_similar,
    list_duplicate_groups,
    replace_asset_visual,
    similar_assets,
    visual_status,
)
from media_workspace.job_runner import run_visual_job
from media_workspace.models import ImageCandidate, MatchDecision
from media_workspace.preview_service import PreviewService
from media_workspace.reference_image import search_reference
from media_workspace.schema import SCHEMA_VERSION
from media_workspace.visual import (
    FeatureHelper,
    FeatureHelperError,
    from_signed,
    hamming,
    hamming_to_all,
    pack_embedding,
    perceptual_hash,
    to_signed,
    unpack_embedding,
)


def scene(path: Path, seed: int, *, flip: bool = False, quality: int = 92, scale: float = 1.0) -> None:
    """A JPEG with enough structure for a hash: a gradient and a few shapes
    placed by `seed`. The same seed is the same picture, at any scale."""
    rng = np.random.default_rng(seed)
    width, height = 640, 480
    base = np.zeros((height, width, 3), dtype=np.uint8)
    base[..., 0] = np.linspace(20, 235, width, dtype=np.uint8)[None, :]
    base[..., 1] = np.linspace(200, 30, height, dtype=np.uint8)[:, None]
    base[..., 2] = 90
    image = Image.fromarray(base)
    draw = ImageDraw.Draw(image)
    for _ in range(6):
        x, y = int(rng.integers(0, width - 160)), int(rng.integers(0, height - 160))
        colour = tuple(int(c) for c in rng.integers(0, 255, 3))
        if rng.random() < 0.5:
            draw.ellipse([x, y, x + int(rng.integers(40, 160)), y + int(rng.integers(40, 160))], fill=colour)
        else:
            draw.rectangle([x, y, x + int(rng.integers(40, 160)), y + int(rng.integers(40, 160))], fill=colour)
    if flip:
        image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if scale != 1.0:
        image = image.resize((int(width * scale), int(height * scale)))
    image.save(path, quality=quality)


# A stand-in for native/image-features.swift that speaks its protocol: the
# vector is the picture's 4×4 grey thumbnail, normalised, so re-encodes of
# one picture come out close and different pictures apart. Python answers
# slower than the slow-print gate allows, so the tests widen it.
FAKE_HELPER = textwrap.dedent(
    """\
    #!{python}
    import base64, json, sys
    import numpy as np
    from PIL import Image
    if sys.argv[1:] == ["--model"]:
        print("fake-fp-1")
        sys.exit(0)
    for line in sys.stdin:
        request = json.loads(line)
        try:
            with Image.open(request["path"]) as image:
                grey = np.asarray(image.convert("L").resize((4, 4)), dtype=np.float32).flatten()
            vector = grey / (np.linalg.norm(grey) or 1.0)
            print(json.dumps({{"id": request["id"], "ok": True, "model": "fake-fp-1", "dim": 16,
                              "b64": base64.b64encode(vector.astype("<f4").tobytes()).decode()}}), flush=True)
        except Exception as error:
            print(json.dumps({{"id": request["id"], "ok": False, "error": str(error)}}), flush=True)
    """
)


class HashTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def test_re_encodes_of_one_picture_are_close_and_other_pictures_far(self):
        scene(self.root / "a.jpg", 1)
        scene(self.root / "a_again.jpg", 1, quality=60, scale=0.5)
        scene(self.root / "a_flipped.jpg", 1, flip=True)
        scene(self.root / "b.jpg", 2)
        a, again, flipped, b = (perceptual_hash(self.root / name) for name in ("a.jpg", "a_again.jpg", "a_flipped.jpg", "b.jpg"))
        self.assertLessEqual(hamming(a, again), 4)
        self.assertGreater(hamming(a, b), 12)
        self.assertGreater(hamming(a, flipped), 12)

    def test_an_unreadable_file_has_no_hash(self):
        (self.root / "junk.jpg").write_bytes(b"not a jpeg")
        self.assertIsNone(perceptual_hash(self.root / "junk.jpg"))

    def test_hashes_round_trip_through_sqlite_and_compare_in_bulk(self):
        high = (1 << 63) | 5
        self.assertEqual(from_signed(to_signed(high)), high)
        self.assertLess(to_signed(high), 0)
        distances = hamming_to_all(np.array([high, 5, 0], dtype=np.uint64), high)
        self.assertEqual(distances.tolist(), [0, 1, 3])

    def test_embeddings_survive_the_half_precision_blob(self):
        vector = np.random.default_rng(0).standard_normal(768).astype(np.float32)
        vector /= np.linalg.norm(vector)
        back = unpack_embedding(pack_embedding(vector))
        self.assertEqual(back.dtype, np.float32)
        self.assertLess(float(np.linalg.norm(back - vector)), 1e-2)


class VisualJobTest(unittest.TestCase):
    SCENES = {"one": 1, "one_again": 1, "two": 2, "three": 3}

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        self.root = root
        self.catalog = ensure_catalog(root / "demo.afcatalog")
        self.connection = connect(self.catalog.root / "catalog.sqlite3")
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        for stem, seed in self.SCENES.items():
            path = root / f"{stem}.jpg"
            scene(path, seed, quality=60 if stem.endswith("again") else 92)
            candidate = ImageCandidate(
                asset_id=f"image_{stem}", path=path, stem=stem, normalized_stem=stem, stem_key=stem,
                extension=".jpg", fingerprint=f"fp-{stem}", file_size=1, modified_time="2026-01-01T00:00:00",
                capture_time="2026-01-01T00:00:00", rating=None, camera_make=None, camera_model="X",
                lens_model=None, software=None, iso=100, aperture=2.0, shutter_speed=0.004, focal_length=35.0,
                flash=None, white_balance=None, color_space=None, lens_specification=None,
                gps_latitude=None, gps_longitude=None, width=640, height=480,
            )
            upsert_image_asset(self.connection, candidate)
            upsert_registry(self.connection, MatchDecision(
                image_asset_id=candidate.asset_id, image_path=path, status="unmatched", score=0.0,
                raw_asset_id=None, feature_vector={},
            ))
        self.connection.commit()

    def render_previews(self, **kwargs):
        return PreviewService(self.catalog).generate_batch(self.connection, kind="preview", asset_type="image", **kwargs)

    def queue(self, job_id: str) -> None:
        self.connection.execute(
            "INSERT INTO jobs (job_id, job_type, status, payload_json, result_json) VALUES (?, 'visual', 'queued', '{}', '{}')", (job_id,)
        )
        self.connection.commit()

    def fake_helper(self) -> Path:
        from media_workspace import visual

        # Python answers slower than the slow-print gate allows a real helper.
        widened = patch.object(visual, "SLOW_PRINT_SECONDS", 10.0)
        widened.start()
        self.addCleanup(widened.stop)
        script = self.root / "image-features.py"
        script.write_text(FAKE_HELPER.format(python=sys.executable), encoding="utf-8")
        if os.name == "nt":
            # Windows runs programs, not scripts with a #! line: wrap it in a
            # .cmd that hands it to this Python (as test_people_job does).
            helper = self.root / "image-features.cmd"
            helper.write_text(f'@"{sys.executable}" "{script}" %*\r\n', encoding="utf-8")
            return helper
        script.chmod(script.stat().st_mode | stat.S_IEXEC)
        return script

    def test_a_slow_helper_is_left_aside_and_the_hashes_still_come(self):
        from media_workspace import visual

        helper = self.fake_helper()
        # Below zero: a clock whose tick is longer than a print (Windows, 15 ms) reads 0.
        with patch.object(visual, "SLOW_PRINT_SECONDS", -1.0), patch.dict(os.environ, {"IMAGE_FEATURES_PATH": str(helper)}):
            self.render_previews()
        self.assertEqual(visual_status(self.connection), {"hashed": 4, "embedded": 0, "missing": 0, "duplicate_groups": 1})

    def test_previews_bring_their_hash_and_group_the_re_encode(self):
        self.render_previews()
        self.assertEqual(visual_status(self.connection), {"hashed": 4, "embedded": 0, "missing": 0, "duplicate_groups": 1})
        self.assertEqual([sorted(g["asset_ids"]) for g in list_duplicate_groups(self.connection)], [["image_one", "image_one_again"]])
        # The catch-up job then has nothing to do…
        self.queue("job-0")
        self.assertEqual(run_visual_job(self.connection, self.catalog.root, "job-0", helper_path=None)["total"], 0)
        # …and a second preview pass hashes only what the first missed.
        self.connection.execute("DELETE FROM asset_visual WHERE asset_id = 'image_two'")
        self.connection.commit()
        self.assertEqual(self.render_previews()["skipped"], 4)
        self.assertEqual(visual_status(self.connection)["missing"], 0)

    def test_the_preview_pass_uses_the_helper_the_app_names(self):
        with patch.dict(os.environ, {"IMAGE_FEATURES_PATH": str(self.fake_helper())}):
            self.render_previews()
        self.assertEqual(visual_status(self.connection, embedding_model="fake-fp-1"), {"hashed": 4, "embedded": 4, "missing": 0, "duplicate_groups": 1})
        self.assertEqual(find_similar(self.connection, "image_one", limit=1)[0]["asset_id"], "image_one_again")

    def test_hashes_alone_find_the_re_encode_and_group_it(self):
        self.render_previews(analyze_visual=False)
        self.assertEqual(visual_status(self.connection)["missing"], 4)
        self.queue("job-1")

        result = run_visual_job(self.connection, self.catalog.root, "job-1", helper_path=None)

        self.assertEqual(result, {"analyzed": 4, "embedded": 0, "grouped": 1, "failed": 0, "total": 4})
        self.assertEqual(self.connection.execute("SELECT status FROM jobs WHERE job_id = 'job-1'").fetchone()[0], "succeeded")
        self.assertEqual(visual_status(self.connection), {"hashed": 4, "embedded": 0, "missing": 0, "duplicate_groups": 1})
        groups = list_duplicate_groups(self.connection)
        self.assertEqual([sorted(group["asset_ids"]) for group in groups], [["image_one", "image_one_again"]])
        self.assertEqual(count_duplicate_assets(self.connection), 2)
        similar = find_similar(self.connection, "image_one", limit=2)
        self.assertEqual(similar[0]["asset_id"], "image_one_again")
        self.assertIsNone(similar[0]["distance"])
        self.assertLessEqual(similar[0]["hamming"], 4)
        enriched = similar_assets(self.connection, self.catalog.root, "image_one", limit=1)
        self.assertEqual(enriched[0]["stem"], "one_again")
        self.assertTrue(enriched[0]["preview_path"].endswith(".jpg"))
        # The sidebar's Look-alikes: the grouped photos, and their count.
        self.assertEqual(sorted(row["stem"] for row in list_image_assets(self.connection, "lookalikes")), ["one", "one_again"])
        self.assertEqual(summary(self.connection)["lookalike_count"], 2)
        # The "photos like this one" view: the photo, then its look-alikes, nearest first.
        view = [row["stem"] for row in list_image_assets(self.connection, "all", similar_to="image_one", limit=3)]
        self.assertEqual(view[:2], ["one", "one_again"])
        self.assertEqual(len(view), 3)
        # A second pass has nothing left to do.
        self.queue("job-2")
        self.assertEqual(run_visual_job(self.connection, self.catalog.root, "job-2", helper_path=None)["total"], 0)

    def test_a_pause_keeps_the_list_and_the_rest_is_done_on_resume(self):
        from media_workspace.db import analysis, get_job, request_job_pause, request_job_resume
        from media_workspace.db.visual import VisualAnalyzer

        self.render_previews()
        self.connection.execute("INSERT INTO jobs (job_id, job_type, status, payload_json, result_json) VALUES ('again', 'visual', 'queued', '{\"force\": true}', '{}')")
        self.connection.commit()
        done = []
        real = VisualAnalyzer.analyze

        def analyze(analyzer, asset_id, *args):
            done.append(asset_id)
            if len(done) == 2:
                request_job_pause(self.connection, "again")
            return real(analyzer, asset_id, *args)

        with patch.object(VisualAnalyzer, "analyze", analyze):
            run_visual_job(self.connection, self.catalog.root, "again", helper_path=None)
            job = get_job(self.connection, "again")
            self.assertEqual((job["status"], job["progress"], job["payload"]["force"]), ("paused", 0.5, True))
            # Paused, it stays paused: a second launch does nothing.
            run_visual_job(self.connection, self.catalog.root, "again", helper_path=None)
            self.assertEqual(len(done), 2)
            request_job_resume(self.connection, "again")
            result = run_visual_job(self.connection, self.catalog.root, "again", helper_path=None)
        self.assertEqual((result["analyzed"], result["total"]), (4, 4))
        self.assertEqual(len(set(done)), 4)
        self.assertEqual(len(done), 4)
        self.assertEqual(get_job(self.connection, "again")["status"], "succeeded")
        self.assertEqual([sorted(g["asset_ids"]) for g in list_duplicate_groups(self.connection)], [["image_one", "image_one_again"]])
        self.assertEqual(analysis.analysis_status(self.connection)["visual"], {"done": 4, "total": 4})
        self.connection.execute("DELETE FROM asset_visual WHERE asset_id = 'image_two'")
        self.assertEqual(analysis.analysis_status(self.connection)["visual"], {"done": 3, "total": 4})

    def test_external_reference_uses_the_index_without_inserting_a_query_asset(self):
        self.render_previews(analyze_visual=False)
        self.queue("ref")
        run_visual_job(self.connection, self.catalog.root, "ref", helper_path=None)
        before = self.connection.total_changes
        files = set(self.root.rglob("*"))
        rotated = BytesIO()
        exif = Image.Exif()
        exif[274] = 6
        with Image.open(self.root / "one.jpg") as original:
            original.transpose(Image.Transpose.ROTATE_90).save(rotated, "JPEG", quality=90, exif=exif)
        with patch("media_workspace.reference_image.helper_path_from_env", return_value=None):
            result = search_reference(self.connection, BytesIO(rotated.getvalue()))
        self.assertFalse(result["vision"])
        self.assertEqual(set(result["ids"][:2]), {"image_one", "image_one_again"})
        with Image.open(BytesIO(base64.b64decode(result["thumbnail"]))) as thumbnail:
            self.assertEqual(thumbnail.size, (120, 90))
            self.assertNotIn(274, thumbnail.getexif())
        self.assertEqual(self.connection.total_changes, before)
        self.assertEqual(set(self.root.rglob("*")), files)

    def test_external_reference_cli_does_not_initialize_or_repair_the_catalog(self):
        from media_workspace.cli import main

        def compare(path):
            raw = (self.root / "one.jpg").read_bytes()
            with patch("sys.stdin", TextIOWrapper(BytesIO(raw))), patch("sys.stdout", StringIO()) as output:
                self.assertEqual(main(["--catalog", str(path), "search-reference"]), 0)
                return json.loads(output.getvalue())

        with patch("media_workspace.reference_image.helper_path_from_env", return_value=None):
            self.render_previews()
            self.catalog.settings_path.unlink()
            version = self.connection.execute("PRAGMA data_version").fetchone()[0]
            self.assertIn("image_one", compare(self.catalog.root)["ids"])
            self.assertFalse(self.catalog.settings_path.exists())
            self.assertEqual(self.connection.execute("PRAGMA data_version").fetchone()[0], version)
            missing = self.root / "missing #1.afcatalog"
            self.assertEqual(compare(missing), {"error": "noIndex"})
            self.assertFalse(missing.exists())

    def test_external_reference_finds_visible_raw_files_before_limiting_results(self):
        self.render_previews()
        self.connection.execute("UPDATE assets SET asset_type='raw' WHERE asset_id != 'image_two'")
        self.connection.execute("INSERT INTO raw_pairs (image_asset_id, raw_asset_id) VALUES ('image_two', 'image_one')")
        self.connection.execute("DELETE FROM image_lookup_registry WHERE image_asset_id='image_three'")
        raw = (self.root / "one.jpg").read_bytes()
        with patch("media_workspace.reference_image._print") as helper:
            matches = search_reference(self.connection, BytesIO(raw))
            self.assertEqual(matches["ids"], ["image_one_again", "image_two"])
            self.connection.execute("DELETE FROM asset_visual WHERE asset_id='image_two'")
            self.assertEqual(search_reference(self.connection, BytesIO(raw))["ids"], ["image_one_again"])
            helper.assert_not_called()

    def test_external_reference_filters_and_locates_only_the_ranked_subset(self):
        base = {"visual_ids": ["image_two", "image_one_again", "image_one"]}
        self.connection.commit()
        search_index.refresh(self.connection)
        rows = list_image_assets(self.connection, "all", base=base, search="one", limit=1, offset=1)
        self.assertEqual([r["asset_id"] for r in rows], ["image_one"])
        self.assertEqual(count_image_assets(self.connection, "all", base=base), 3)
        self.assertEqual(locate_image_asset(self.connection, "image_one", base=base, search="one"), 1)
        self.assertIsNone(locate_image_asset(self.connection, "image_three", base=base))
        self.assertEqual(list_image_assets(self.connection, "all", base={"visual_ids": []}), [])
        self.connection.execute("UPDATE assets SET app_rating=4 WHERE asset_id='image_two'")
        rows = list_image_assets(self.connection, "all", base=base, filters={"rating_min": 3}, gallery_index=True)
        self.assertEqual([r["asset_id"] for r in rows], ["image_two"])

    def test_external_reference_rejects_bad_input_and_an_empty_index(self):
        with patch("media_workspace.reference_image._print", return_value=(None, None)):
            good = (self.root / "one.jpg").read_bytes()
            self.assertEqual(search_reference(self.connection, BytesIO(good)), {"error": "noIndex"})
            self.assertEqual(search_reference(self.connection, BytesIO(b"garbage")), {"error": "invalid"})
            with patch("media_workspace.reference_image.MAX_BYTES", 1024):
                self.assertEqual(search_reference(self.connection, BytesIO(good)), {"error": "tooLarge"})
            with patch("media_workspace.reference_image.MAX_PIXELS", 100):
                self.assertEqual(search_reference(self.connection, BytesIO(good)), {"error": "tooLarge"})

    def test_external_reference_ranks_compatible_feature_prints_only(self):
        reference = np.array([0.0, 1.0], dtype=np.float32)
        for asset_id, point in [("image_one", [0.7, 0.7]), ("image_two", [0.0, 1.0])]:
            replace_asset_visual(self.connection, asset_id, phash=0, embedding=np.array(point), embedding_model="sample")
        raw = (self.root / "three.jpg").read_bytes()
        with patch("media_workspace.reference_image._print", return_value=(pack_embedding(reference), "sample")):
            result = search_reference(self.connection, BytesIO(raw))
        self.assertTrue(result["vision"])
        self.assertEqual(result["ids"], ["image_two", "image_one"])
        with patch("media_workspace.reference_image._print", return_value=(pack_embedding(reference), "other")):
            result = search_reference(self.connection, BytesIO(raw))
        self.assertFalse(result["vision"])
        self.assertEqual(set(result["ids"]), {"image_one", "image_two"})
        self.connection.execute("UPDATE asset_visual SET embedding_model='older' WHERE asset_id='image_one'")
        with patch("media_workspace.reference_image._print", return_value=(pack_embedding(reference), "sample")):
            mixed = search_reference(self.connection, BytesIO(raw))
        self.assertTrue(mixed["vision"])
        self.assertEqual(mixed["ids"], ["image_two", "image_one"])

    def test_the_helper_adds_feature_prints_and_ranks_by_them(self):
        self.render_previews(analyze_visual=False)
        helper = self.fake_helper()
        self.queue("job-1")

        result = run_visual_job(self.connection, self.catalog.root, "job-1", helper_path=helper)

        self.assertEqual(result["embedded"], 4)
        self.assertEqual(result["grouped"], 1)
        row = self.connection.execute("SELECT embedding_model, length(embedding) FROM asset_visual WHERE asset_id = 'image_one'").fetchone()
        self.assertEqual(tuple(row), ("fake-fp-1", 32))
        similar = find_similar(self.connection, "image_one", limit=3)
        self.assertEqual(similar[0]["asset_id"], "image_one_again")
        self.assertLess(similar[0]["distance"], similar[1]["distance"])
        self.assertEqual(len(similar), 3)
        # A photo with a hash but no print (added on a machine without the
        # engine to a library that has them) is still found: by hash, first
        # when it is a near-duplicate, after the printed ones otherwise.
        self.connection.execute("UPDATE asset_visual SET embedding = NULL, embedding_model = NULL WHERE asset_id IN ('image_one_again', 'image_three')")
        self.connection.commit()
        mixed = find_similar(self.connection, "image_one", limit=3)
        self.assertEqual([entry["asset_id"] for entry in mixed], ["image_one_again", "image_two", "image_three"])
        self.assertIsNone(mixed[0]["distance"])
        self.assertIsNotNone(mixed[1]["distance"])
        # With a helper, a photo that only has a hash still counts as missing.
        self.connection.execute("UPDATE asset_visual SET embedding = NULL, embedding_model = NULL WHERE asset_id = 'image_two'")
        self.connection.commit()
        self.assertEqual(visual_status(self.connection, embedding_model="fake-fp-1")["missing"], 3)
        self.assertEqual(visual_status(self.connection)["missing"], 0)

    def test_close_only_keeps_what_looks_like_the_same_scene(self):
        self.render_previews(analyze_visual=False)

        def at(distance: float, axis: int = 1) -> np.ndarray:
            # A unit vector `distance` away from (1, 0, …), leaning along
            # `axis` (so two of them on different axes are far apart).
            x = 1 - distance * distance / 2
            vector = np.zeros(4, dtype=np.float32)
            vector[0], vector[axis] = x, math.sqrt(1 - x * x)
            return vector

        def look(asset_id: str, phash: int, vector: np.ndarray | None) -> None:
            replace_asset_visual(self.connection, asset_id, phash=phash, embedding=vector, embedding_model="fake-fp-1")
            if vector is None:
                self.connection.execute("UPDATE asset_visual SET embedding = NULL, embedding_model = NULL WHERE asset_id = ?", (asset_id,))
            self.connection.commit()

        def shot(asset_id: str, camera: str, when: str) -> None:
            self.connection.execute(
                "UPDATE assets SET metadata_json = json_set(COALESCE(metadata_json, '{}'), '$.camera_model', ?, '$.capture_time', ?) WHERE asset_id = ?",
                (camera, when, asset_id),
            )
            self.connection.commit()

        def close() -> list[str]:
            return [entry["asset_id"] for entry in find_similar(self.connection, "image_one", limit=8, close_only=True)]

        far_hash = (1 << 40) - 1  # 40 bits off: as far as unrelated photos
        # one_again: the same picture by hash, though its print is far off;
        # two: close by print, another layout, a minute later on the same
        # camera (a recomposed shot); three: as close by print, another
        # layout, two days later (the same kind of subject elsewhere).
        look("image_one", 0, at(0))
        look("image_one_again", 0b111, at(1.2, axis=3))
        look("image_two", far_hash, at(0.44))
        look("image_three", far_hash << 20, at(0.46, axis=2))
        shot("image_one", "Camera A", "2026-05-01T10:00:00")
        shot("image_two", "Camera A", "2026-05-01T10:01:30")
        shot("image_three", "Camera A", "2026-05-03T10:00:00")

        ranked = [entry["asset_id"] for entry in find_similar(self.connection, "image_one", limit=8)]
        self.assertEqual(ranked, ["image_one_again", "image_two", "image_three"])
        self.assertEqual(close(), ["image_one_again", "image_two"])
        self.assertEqual([entry["stem"] for entry in similar_assets(self.connection, self.catalog.root, "image_one", limit=8, close_only=True)], ["one_again", "two"])
        # Another camera, or ten minutes on: no longer one session.
        shot("image_two", "Camera B", "2026-05-01T10:01:30")
        self.assertEqual(close(), ["image_one_again"])
        shot("image_two", "Camera A", "2026-05-01T10:10:00")
        self.assertEqual(close(), ["image_one_again"])
        # A layout close by hash says it is the same scene, any day.
        look("image_three", (1 << 15) - 1, at(0.46, axis=2))
        self.assertEqual(close(), ["image_one_again", "image_three"])
        # …but not past the print's limit.
        look("image_three", (1 << 15) - 1, at(0.6, axis=2))
        self.assertEqual(close(), ["image_one_again"])
        # That close by print, it is the same picture, whatever the hash.
        look("image_three", far_hash << 20, at(0.25, axis=2))
        self.assertEqual(close(), ["image_one_again", "image_three"])
        # Without a print, only a near-duplicate by hash counts, session or not.
        shot("image_two", "Camera A", "2026-05-01T10:01:30")
        look("image_two", far_hash, None)
        look("image_three", far_hash << 20, None)
        self.assertEqual(close(), ["image_one_again"])
        # Nothing close: the strip has nothing to show.
        self.assertEqual(find_similar(self.connection, "image_two", limit=8, close_only=True), [])

    def test_a_helper_that_cannot_read_a_file_does_not_stop_the_hashes(self):
        self.render_previews(analyze_visual=False)
        with FeatureHelper(self.fake_helper()) as helper:
            with self.assertRaises(FeatureHelperError):
                helper.embed("x", self.root / "missing.jpg")
            model, vector = helper.embed("one", self.root / "one.jpg")
        self.assertEqual((model, len(vector)), ("fake-fp-1", 16))
        with self.assertRaises(FeatureHelperError):
            FeatureHelper(self.root / "no-such-helper")

    def test_a_photo_without_a_preview_is_not_counted(self):
        self.render_previews(analyze_visual=False)
        self.connection.execute("DELETE FROM preview_entries WHERE asset_id = 'image_three'")
        self.connection.commit()
        self.assertEqual(visual_status(self.connection)["missing"], 3)


class ProbeImageTest(unittest.TestCase):
    def test_every_process_shares_one_probe_and_none_is_left_half_written(self):
        # Review 2026-11-27: one probe per process, never deleted, was
        # hundreds of files a day in the temp dir.
        from media_workspace.visual import _probe_image

        with tempfile.TemporaryDirectory() as directory, patch.object(tempfile, "tempdir", directory):
            first = _probe_image()
            with patch("os.getpid", return_value=os.getpid() + 1):
                self.assertEqual(_probe_image(), first, "another process gets the same file")
            self.assertEqual(sorted(os.listdir(directory)), ["afterframe-print-probe.jpg"])
            with Image.open(first) as probe:
                self.assertEqual((probe.format, probe.size), ("JPEG", (128, 128)))


class VisualMigrationTest(unittest.TestCase):
    def test_v11_catalog_gets_the_visual_table(self) -> None:
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        init_db(connection)
        connection.execute("DROP TABLE asset_visual")
        connection.execute("UPDATE catalog_info SET schema_version = 11")
        connection.commit()

        init_db(connection)

        self.assertEqual(connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0], SCHEMA_VERSION)
        self.assertEqual(connection.execute("SELECT COUNT(*) FROM asset_visual").fetchone()[0], 0)


class FindSimilarInChunksTest(unittest.TestCase):
    """find_similar reads the prints a chunk at a time instead of building the
    whole index per call (docs/review/2026-12-05-前后台资源争用梳理.md, C4)."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.catalog = ensure_catalog(Path(self.directory.name) / "demo.afcatalog")
        self.connection = connect(self.catalog.root / "catalog.sqlite3")
        self.addCleanup(self.connection.close)
        init_db(self.connection)

    def add(self, number: int) -> str:
        stem = f"photo_{number:04d}"
        candidate = ImageCandidate(
            asset_id=stem, path=Path(self.directory.name) / f"{stem}.jpg", stem=stem, normalized_stem=stem,
            stem_key=stem, extension=".jpg", fingerprint=f"fp-{stem}", file_size=1,
            modified_time="2026-01-01T00:00:00", capture_time="2026-01-01T00:00:00", rating=None,
            camera_make=None, camera_model="X", lens_model=None, software=None, iso=100, aperture=2.0,
            shutter_speed=0.004, focal_length=35.0, flash=None, white_balance=None, color_space=None,
            lens_specification=None, gps_latitude=None, gps_longitude=None, width=640, height=480,
        )
        upsert_image_asset(self.connection, candidate, commit=False)
        return stem

    def test_chunks_answer_as_the_whole_index_does(self):
        rng = np.random.default_rng(5)
        scene_print = rng.standard_normal(16).astype(np.float32)
        base_hash = int(rng.integers(0, 2**62))
        ids = []
        for number in range(23):
            asset_id = self.add(number)
            ids.append(asset_id)
            # Near-duplicates by hash, and photos close by print (within the
            # strip's limit), among photos unlike any other.
            phash = base_hash ^ (0b101 << number) if number in (1, 2, 6, 13) else int(rng.integers(0, 2**62))
            if number in (4, 7, 8, 14, 15):
                vector = scene_print + rng.standard_normal(16).astype(np.float32) * 0.05
            else:
                vector = rng.standard_normal(16).astype(np.float32)
            # The first photo has no print, so the model is decided further
            # down, by the first print met; prints by another model don't compare.
            model = None if number in (0, 3, 10, 17) else ("fp-other" if number in (5, 12, 19) else "fp-main")
            replace_asset_visual(self.connection, asset_id, phash=phash, embedding=vector if model else None, embedding_model=model)
        self.connection.execute("UPDATE assets SET exists_on_disk = 0 WHERE asset_id = 'photo_0009'")
        self.connection.commit()

        answered = 0
        # Chunks of 3: 22 photos on disk, so a short chunk at the end.
        with patch.object(db_visual, "SIMILAR_CHUNK_ROWS", 3):
            for asset_id in ids:
                for close_only in (False, True):
                    whole = VisualIndex(self.connection, "image").similar(asset_id, 200, close_only=close_only)
                    chunks = _similar_in_chunks(self.connection, asset_id, "image", 200, close_only=close_only)
                    self.assertEqual(chunks, whole, (asset_id, close_only))
                    answered += any(entry["distance"] is not None for entry in chunks)
        self.assertGreater(answered, 10, "distances by print were compared")
        self.assertEqual(_similar_in_chunks(self.connection, "photo_0009", "image", 200), [], "off disk: not compared")

    def test_a_look_up_holds_a_chunk_of_prints_not_every_one(self):
        count, width = 1500, 768
        rng = np.random.default_rng(6)
        for number in range(count):
            replace_asset_visual(
                self.connection, self.add(number), phash=int(rng.integers(0, 2**62)),
                embedding=rng.standard_normal(width).astype(np.float32), embedding_model="fp-main",
            )
        self.connection.commit()
        every_print = count * width * 4  # each print as float32, all at once: 4.6 MB
        with patch.object(db_visual, "SIMILAR_CHUNK_ROWS", 128):
            tracemalloc.start()
            try:
                held = tracemalloc.get_traced_memory()[0]
                tracemalloc.reset_peak()
                similar = find_similar(self.connection, "photo_0007", limit=24)
                peak = tracemalloc.get_traced_memory()[1] - held
            finally:
                tracemalloc.stop()
        self.assertEqual(len(similar), 24)
        self.assertLess(peak, every_print / 2, f"peak {peak / 1e6:.1f} MB")


if __name__ == "__main__":
    unittest.main()
