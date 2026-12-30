from __future__ import annotations

import base64
import errno
import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from PIL import Image

from media_workspace.ai_repaint import _write_output_bytes
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    connect,
    create_job,
    get_job,
    get_latest_job,
    init_db,
    list_active_jobs,
    list_jobs,
    list_repaint_history,
    request_job_pause,
    request_job_resume,
    set_catalog_path,
)
from media_workspace.db.collections import create_collection, delete_collection
from media_workspace.db.jobs import STALL_MINUTES_BY_JOB_TYPE, STALL_MINUTES_DEFAULT
from media_workspace.derived import register_image_file
from media_workspace.jobs.ai_repaint_job import run_ai_repaint_job
from media_workspace.jobs.enrichment_job import run_enrichment_job
from media_workspace.jobs.import_job import run_import_job
from media_workspace.reverse_lookup import iter_image_files
from media_workspace.scanner import scan_raw_directory

RAW_FIXTURE = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"


class JobsTest(unittest.TestCase):
    def test_create_update_and_list_jobs(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            created = create_job(connection, "import", payload={"raw_dirs": ["/tmp/raw"]})

            self.assertEqual(created["job_type"], "import")
            self.assertEqual(created["status"], "queued")
            self.assertEqual(created["payload"]["raw_dirs"], ["/tmp/raw"])
            self.assertEqual(get_job(connection, created["job_id"])["job_id"], created["job_id"])
            self.assertEqual(get_latest_job(connection, "import")["job_id"], created["job_id"])
            self.assertEqual(len(list_jobs(connection, job_type="import", limit=5)), 1)
            connection.close()

    def test_latest_import_breaks_same_second_ties_by_insertion(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            with patch("media_workspace.db.jobs._job_id", side_effect=["z", "a"]):
                create_job(connection, "import", status="succeeded")
                create_job(connection, "import")
            connection.execute("UPDATE jobs SET created_at = CURRENT_TIMESTAMP")
            for kind in ("import", None):
                self.assertEqual(get_latest_job(connection, kind)["job_id"], "a")
                self.assertEqual([row["job_id"] for row in list_jobs(connection, kind)], ["a", "z"])
            connection.close()

    def test_priority_pause_and_resume_are_persisted(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            maintenance = create_job(connection, "people_index", priority=10, resume_cursor={"offset": 12})
            interactive = create_job(connection, "people_index", priority=100)
            active = list_active_jobs(connection)
            self.assertEqual([job["job_id"] for job in active], [interactive["job_id"], maintenance["job_id"]])

            paused = request_job_pause(connection, maintenance["job_id"])
            self.assertEqual(paused["status"], "paused")
            self.assertTrue(paused["pause_requested"])

            resumed = request_job_resume(connection, maintenance["job_id"])
            self.assertEqual(resumed["status"], "queued")
            self.assertFalse(resumed["pause_requested"])
            self.assertEqual(resumed["resume_cursor"], {"offset": 12})
            connection.close()

    def test_stall_reaper_uses_a_per_type_window(self) -> None:
        """A job that reports progress per batch is dead after 10 silent minutes;
        one that blocks inside a single remote call is not.

        run_ai_repaint_job writes status='running' once and then waits on the
        provider. The Jimeng sync2async poll alone runs 180 x 2s plus 5s per
        concurrency-limit response, so a healthy generation can be silent for
        ~20 minutes — reaping it at 10 would show the user a phantom failure.
        """
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            batch = create_job(connection, "import", status="running")
            generation = create_job(connection, "ai_repaint", status="running")

            def age(job_id: str, minutes: int) -> None:
                connection.execute(
                    "UPDATE jobs SET updated_at = datetime('now', ?) WHERE job_id = ?",
                    (f"-{minutes} minutes", job_id),
                )
                connection.commit()

            # Past the batch window, well inside the generation one.
            age(batch["job_id"], STALL_MINUTES_DEFAULT + 5)
            age(generation["job_id"], STALL_MINUTES_DEFAULT + 5)
            list_active_jobs(connection)

            self.assertEqual(get_job(connection, batch["job_id"])["status"], "failed")
            self.assertEqual(get_job(connection, generation["job_id"])["status"], "running")

            # Past its own window, the generation job is reaped too.
            age(generation["job_id"], STALL_MINUTES_BY_JOB_TYPE["ai_repaint"] + 5)
            list_active_jobs(connection)
            reaped = get_job(connection, generation["job_id"])
            self.assertEqual(reaped["status"], "failed")
            self.assertIn("no heartbeat", reaped["error"])
            connection.close()

    def test_stall_reaper_leaves_fresh_jobs_alone(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = ensure_catalog(Path(temp_dir) / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)

            queued = create_job(connection, "import")
            running = create_job(connection, "annotation", status="running")

            active = {job["job_id"] for job in list_active_jobs(connection)}

            self.assertIn(queued["job_id"], active)
            self.assertIn(running["job_id"], active)
            self.assertEqual(get_job(connection, queued["job_id"])["status"], "queued")
            self.assertEqual(get_job(connection, running["job_id"])["status"], "running")
            connection.close()

    def test_run_import_job_persists_phase_results(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            raw_dir = root / "raw"
            export_dir = root / "exports"
            raw_dir.mkdir()
            export_dir.mkdir()

            (raw_dir / "B0023524.CR3").write_bytes(b"raw-binary-placeholder")
            (export_dir / "B0023524-2.jpg").write_bytes(
                b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
                b"\xff\xc0\x00\x11\x08\x03\x00\x04\x00\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01"
            )

            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            job = create_job(connection, "import", payload={})

            with patch("media_workspace.jobs.import_job.PreviewService.generate_batch", return_value={"generated": 1, "skipped": 0, "failed": 0}):
                result = run_import_job(connection, catalog.root, job["job_id"], [raw_dir], [export_dir])

            self.assertEqual(len(result["phase_results"]), 4)  # scan, match, preview, preview-hd
            recorded = get_job(connection, job["job_id"])
            self.assertEqual(recorded["status"], "succeeded")
            self.assertEqual(recorded["progress"], 1.0)
            self.assertEqual(len(recorded["result"]["phase_results"]), 4)
            connection.close()

    def test_an_import_makes_each_batchs_thumbnails_before_indexing_the_next(self) -> None:
        # A drive import used to index every file first: hours of an empty
        # gallery (#130). Each batch is now indexed, then previewed.
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            photos = root / "trip"
            photos.mkdir()
            for index in range(5):
                Image.new("RGB", (64, 48), (index * 40, 90, 160)).save(photos / f"IMG_{index:04d}.jpg", "JPEG")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            job = create_job(connection, "import", payload={})
            seen = []

            def record(service, conn, kind, asset_type=None, paths=None, **kwargs):
                indexed = conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
                seen.append((kind, asset_type, sorted(p.name for p in (paths or [])), indexed))
                return {"generated": 0, "skipped": 0, "failed": 0, "deferred": 0, "total": 0}

            with patch("media_workspace.reverse_lookup.IMPORT_BATCH_SIZE", 2), \
                    patch("media_workspace.jobs.import_job.PreviewService.generate_batch", autospec=True, side_effect=record):
                run_import_job(connection, catalog.root, job["job_id"], [], [photos], mode="processed_only", generate_hd=False)
            connection.close()

        batches = [entry for entry in seen if entry[2] and entry[2][0].startswith("IMG_")]
        self.assertEqual([names for _kind, _type, names, _count in batches],
                         [["IMG_0000.jpg", "IMG_0001.jpg"], ["IMG_0002.jpg", "IMG_0003.jpg"], ["IMG_0004.jpg"]])
        # Each batch's previews ran when only that much had been indexed.
        self.assertEqual([count for *_rest, count in batches], [2, 4, 5])
        self.assertTrue(all(kind == "preview" and asset_type is None for kind, asset_type, *_ in batches))


    def test_the_e2e_delay_paces_an_import_file_by_file_outside_transactions(self) -> None:
        # AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS keeps an import running for the
        # end-to-end specs: a wait after each file, never with the write lock held.
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            photos = root / "trip"
            photos.mkdir()
            more = root / "more"
            more.mkdir()
            for index in range(4):
                Image.new("RGB", (64, 48), (index * 40, 90, 160)).save(photos / f"IMG_{index:04d}.jpg", "JPEG")
                Image.new("RGB", (64, 48), (90, index * 40, 160)).save(more / f"IMG_{index:04d}.jpg", "JPEG")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            waits: list[tuple[float, bool]] = []
            # jobs/lifecycle.py's own name for the module, not time.sleep itself: the
            # reader threads sleep too, when subprocess waits for an ExifTool
            # process that has read its share of files to exit.
            clock = Mock(wraps=time, sleep=lambda s: waits.append((s, connection.in_transaction)))

            def run(folder: Path, env: dict[str, str]) -> None:
                job = create_job(connection, "import", payload={})
                with patch.dict("os.environ", env), patch("media_workspace.jobs.lifecycle.time", clock):
                    run_import_job(connection, catalog.root, job["job_id"], [], [folder], mode="processed_only", generate_hd=False)

            run(photos, {})
            self.assertEqual(waits, [])
            run(more, {"AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS": "50"})
            connection.close()
        self.assertEqual(waits, [(0.05, False)] * 4)

    def test_the_thumbnail_phase_counts_what_the_batches_made(self) -> None:
        # The batches make the thumbnails as they index; the import's result
        # still says it made them, rather than "skipped, already there".
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            photos = root / "trip"
            photos.mkdir()
            for index in range(3):
                Image.new("RGB", (64, 48), (index * 60, 90, 160)).save(photos / f"IMG_{index:04d}.jpg", "JPEG")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            job = create_job(connection, "import", payload={})
            run_import_job(connection, catalog.root, job["job_id"], [], [photos], mode="processed_only", generate_hd=False)
            result = get_job(connection, job["job_id"])["result"]
            connection.close()
        phases = {phase["key"]: phase["result"] for phase in result["phase_results"]}
        self.assertEqual(
            {key: phases["generate_previews"][key] for key in ("generated", "skipped", "failed")},
            {"generated": 3, "skipped": 0, "failed": 0},
        )

    def _import_trip_both_ways(self, folder_first: bool):
        # A trip folder imported as photos and added as a RAW source, in
        # either order: each RAW is one asset, still a matching candidate.
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        root = Path(temp_dir.name)
        trip = root / "Trip"
        trip.mkdir()
        fixture = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"
        shutil.copyfile(fixture, trip / "luna-morning.dng")
        catalog = ensure_catalog(root / "demo.afcatalog")
        connection = connect(catalog.db_path)
        init_db(connection)
        set_catalog_path(connection, catalog.root)
        self.addCleanup(connection.close)
        runs = [([], [trip], "processed_only"), ([trip], [trip], "combined")]
        statuses = []
        with patch("media_workspace.jobs.import_job.PreviewService.generate_batch", return_value={"generated": 0, "skipped": 0, "failed": 0}):
            for raw_dirs, image_dirs, mode in (runs if folder_first else runs[::-1]):
                job = create_job(connection, "import", payload={})
                run_import_job(connection, catalog.root, job["job_id"], raw_dirs, image_dirs, mode=mode, generate_hd=False)
                statuses.append(get_job(connection, job["job_id"])["status"])
        raws = connection.execute("SELECT asset_id FROM assets WHERE asset_type = 'raw'").fetchall()
        sources = connection.execute("SELECT raw_asset_id FROM raw_metadata_cache").fetchall()
        return statuses, [r[0] for r in raws], [r[0] for r in sources]

    def test_adding_a_raw_source_after_importing_the_folder(self) -> None:
        # Used to fail the whole import: UNIQUE constraint failed: raw_metadata_cache.path.
        statuses, raws, sources = self._import_trip_both_ways(folder_first=True)
        self.assertEqual(statuses, ["succeeded", "succeeded"])
        self.assertEqual(len(raws), 1)
        self.assertEqual(sources, raws)

    def test_importing_the_folder_after_adding_it_as_a_raw_source(self) -> None:
        # A later folder import must not quietly unregister the source.
        statuses, raws, sources = self._import_trip_both_ways(folder_first=False)
        self.assertEqual(statuses, ["succeeded", "succeeded"])
        self.assertEqual(len(raws), 1)
        self.assertEqual(sources, raws)

    def test_rescanning_a_raw_source_after_the_file_changed(self) -> None:
        # Lightroom writing XMP into a DNG changes its bytes, so its
        # fingerprint: the rescan keeps the same asset rather than adding a
        # second one for the path (which failed the import).
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        root = Path(temp_dir.name)
        trip = root / "Trip"
        trip.mkdir()
        fixture = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"
        raw = trip / "luna-morning.dng"
        shutil.copyfile(fixture, raw)
        catalog = ensure_catalog(root / "demo.afcatalog")
        connection = connect(catalog.db_path)
        init_db(connection)
        set_catalog_path(connection, catalog.root)
        self.addCleanup(connection.close)
        statuses = []
        with patch("media_workspace.jobs.import_job.PreviewService.generate_batch", return_value={"generated": 0, "skipped": 0, "failed": 0}):
            for _ in range(2):
                job = create_job(connection, "import", payload={})
                run_import_job(connection, catalog.root, job["job_id"], [trip], [trip], mode="combined", generate_hd=False)
                statuses.append(get_job(connection, job["job_id"])["status"])
                with raw.open("r+b") as handle:  # rewrite the head in place, as an XMP update does
                    handle.seek(64)
                    handle.write(b"edited")
        self.assertEqual(statuses, ["succeeded", "succeeded"])
        self.assertEqual(connection.execute("SELECT count(*) FROM assets WHERE asset_type = 'raw'").fetchone()[0], 1)

    def test_run_enrichment_job_marks_job_succeeded(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            raw_dir = root / "raw"
            raw_dir.mkdir()
            raw_file = raw_dir / "0Y1A7001.CR3"
            raw_file.write_bytes(b"raw-binary-placeholder")

            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            scan_raw_directory(connection, raw_dir, workers=1, fingerprint_mode="head-only", metadata_profile="matcher")

            job = create_job(connection, "enrichment", payload={})
            result = run_enrichment_job(connection, job["job_id"], raw_dirs=[raw_dir])

            self.assertEqual(result["enriched"], 1)
            recorded = get_job(connection, job["job_id"])
            self.assertEqual(recorded["status"], "succeeded")
            self.assertEqual(recorded["result"]["enriched"], 1)
            connection.close()


if __name__ == "__main__":
    unittest.main()


class AiRepaintReferencesTest(unittest.TestCase):
    """Reference images are recorded in the job's payload and reach the
    provider; a reference that is not on disk fails the job with a message
    that names it, before any provider is called."""

    def test_references_reach_the_provider_and_a_missing_one_fails_the_job(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            source = root / "shot.jpg"
            Image.new("RGB", (64, 48), (120, 90, 200)).save(source, quality=90)
            ref = root / "look.jpg"
            Image.new("RGB", (64, 48), (250, 200, 180)).save(ref, quality=90)
            # The photo is an asset of its own, so the repaint joins its version stack.
            register_image_file(connection, catalog, source)

            job = create_job(connection, "ai_repaint")
            result = run_ai_repaint_job(
                connection, catalog.root, job["job_id"], provider="mock",
                input_path=source, output_path=root / "with-ref.jpg", prompt="p",
                origin_path=source, reference_paths=[ref],
            )
            self.assertTrue(result["asset_id"])
            row = get_job(connection, job["job_id"])
            self.assertEqual(row["status"], "succeeded")
            self.assertEqual(row["payload"]["reference_paths"], [str(ref.resolve())])
            self.assertIn("look.jpg", json.dumps(row["result"]))

            # The version list knows the result and, given the catalog root,
            # where its preview is (inside the catalog, when one was made).
            history = list_repaint_history(connection, str(source.resolve()), catalog_root=catalog.root)
            self.assertEqual([h["asset_id"] for h in history], [result["asset_id"]])
            self.assertIn("preview_path", history[0])
            if history[0]["preview_path"]:
                self.assertTrue(Path(history[0]["preview_path"]).is_relative_to(catalog.root.resolve()))
            self.assertIsNone(list_repaint_history(connection, str(source.resolve()))[0]["preview_path"])

            missing = create_job(connection, "ai_repaint")
            with self.assertRaises(FileNotFoundError):
                run_ai_repaint_job(
                    connection, catalog.root, missing["job_id"], provider="mock",
                    input_path=source, output_path=root / "no-ref.jpg", prompt="p",
                    origin_path=source, reference_paths=[root / "gone.jpg"],
                )
            failed = get_job(connection, missing["job_id"])
            self.assertEqual(failed["status"], "failed")
            self.assertIn("gone.jpg", json.dumps(failed))
            connection.close()


class AiRepaintCase(unittest.TestCase):
    """A catalog, and a photo to repaint."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.source = self.root / "shot.jpg"
        Image.new("RGB", (64, 48), (120, 90, 200)).save(self.source, quality=90)


class AiRepaintOriginTest(AiRepaintCase):
    """Whose repaint a job is, and the list of a photo's repaints."""

    def _repaint(self, name: str, *, origin: Path, origin_asset_id: str | None, prompt: str = "p") -> tuple[str, str]:
        """The job's id and the version's."""
        queued = {"origin_path": str(origin), "origin_asset_id": origin_asset_id}
        job = create_job(self.connection, "ai_repaint", queued)
        result = run_ai_repaint_job(
            self.connection, self.catalog.root, job["job_id"], provider="mock",
            input_path=self.source, output_path=self.root / name, prompt=prompt, origin_path=origin,
        )
        return job["job_id"], result["asset_id"]

    def test_the_job_keeps_the_photo_it_was_asked_for(self) -> None:
        photo = register_image_file(self.connection, self.catalog, self.source)["asset_id"]
        # Not what it resolves to: the app compares it with the paths it has.
        asked = self.root / "trip" / ".." / "shot.jpg"
        (self.root / "trip").mkdir()
        done, _version = self._repaint("a.jpg", origin=asked, origin_asset_id=photo)
        failed = create_job(self.connection, "ai_repaint", {"origin_path": str(asked), "origin_asset_id": photo})["job_id"]
        with self.assertRaises(FileNotFoundError):
            run_ai_repaint_job(
                self.connection, self.catalog.root, failed, provider="mock", input_path=self.source,
                output_path=self.root / "b.jpg", prompt="p", origin_path=asked, reference_paths=[self.root / "gone.jpg"],
            )
        for job_id in (done, failed):
            payload = get_job(self.connection, job_id)["payload"]
            self.assertEqual((payload["origin_path"], payload["origin_asset_id"]), (str(asked), photo))

    def test_a_photo_whose_folder_is_gone_is_not_sent_to_the_provider(self) -> None:
        # Edited on a repaint that is kept elsewhere: the answer would have no
        # place to go, and it is paid for.
        gone = self.root / "ejected" / "trip"
        job = create_job(self.connection, "ai_repaint")["job_id"]
        with patch("media_workspace.jobs.ai_repaint_job.run_openai_repaint") as provider:
            with self.assertRaisesRegex(FileNotFoundError, "ejected"):
                run_ai_repaint_job(
                    self.connection, self.catalog.root, job, provider="openai", input_path=self.source, api_key="k",
                    output_path=gone / "shot_ai-repaint.png", prompt="p", origin_path=gone / "shot.jpg",
                )
        provider.assert_not_called()
        self.assertFalse(gone.parent.exists())
        self.assertEqual(get_job(self.connection, job)["status"], "failed")

    def test_the_newest_repaint_is_first_and_a_renamed_file_keeps_what_made_it(self) -> None:
        photo = register_image_file(self.connection, self.catalog, self.source)["asset_id"]
        first_job, first = self._repaint("a.jpg", origin=self.source, origin_asset_id=photo, prompt="warm")
        second_job, second = self._repaint("b.jpg", origin=self.source, origin_asset_id=photo, prompt="cold")
        self.connection.execute("UPDATE assets SET canonical_path = ? WHERE asset_id = ?", (str(self.root / "renamed.jpg"), first))
        history = list_repaint_history(self.connection, str(self.source.resolve()))
        self.assertEqual(
            [(entry["asset_id"], entry["job_id"], entry["prompt"]) for entry in history],
            [(second, second_job, "cold"), (first, first_job, "warm")],
        )

    def test_a_repaint_says_when_it_was_asked_for_and_when_it_was_there(self) -> None:
        # The app lists it among the photo's other versions by when it was made: one that was
        # asked for before a new version was saved, and came after it, is the newer.
        photo = register_image_file(self.connection, self.catalog, self.source)["asset_id"]
        job, _version = self._repaint("a.jpg", origin=self.source, origin_asset_id=photo)
        times = ("2026-12-23 08:00:00", "2026-12-23 08:03:20")
        self.connection.execute("UPDATE jobs SET created_at = ?, updated_at = ? WHERE job_id = ?", (*times, job))
        [entry] = list_repaint_history(self.connection, str(self.source.resolve()))
        self.assertEqual((entry["created_at"], entry["finished_at"]), times)

    def test_a_raw_lists_the_repaints_made_from_it(self) -> None:
        from media_workspace.reverse_lookup import index_raw_file

        raw = self.root / "luna-morning.dng"
        shutil.copyfile(RAW_FIXTURE, raw)
        raw_id = index_raw_file(self.connection, raw).image_asset_id
        _job, version = self._repaint("a.jpg", origin=raw, origin_asset_id=raw_id)
        # Asked for by a version that did not keep the photo's id.
        _job, older = self._repaint("b.jpg", origin=raw.resolve(), origin_asset_id=None)
        # Another photo's, and an edit of the RAW, which is no repaint.
        photo = register_image_file(self.connection, self.catalog, self.source)["asset_id"]
        self._repaint("c.jpg", origin=self.source, origin_asset_id=photo)
        edit = self.root / "luna-morning_edited.jpg"
        shutil.copyfile(self.source, edit)
        register_image_file(self.connection, self.catalog, edit, origin_path=raw)

        # A JPG of the RAW's name takes what is called after it into its set: it is
        # the RAW's repaint all the same.
        self.connection.execute(
            "UPDATE resource_set_items SET parent_asset_id = ? WHERE asset_id = ?", (photo, version)
        )

        history = list_repaint_history(self.connection, str(raw.resolve()), catalog_root=self.catalog.root)
        self.assertEqual([(entry["asset_id"], entry["parent_asset_id"]) for entry in history], [(older, raw_id), (version, raw_id)])
        self.assertTrue(all(entry["preview_path"] for entry in history))


class AiRepaintFileTest(AiRepaintCase):
    """The file a repaint is written to, beside its photo. The provider's answer is paid for."""

    def setUp(self) -> None:
        super().setUp()
        self.output = self.root / "shot_ai-repaint_1a2b3c4d.png"
        picture = io.BytesIO()
        Image.new("RGB", (64, 48), (20, 40, 120)).save(picture, "PNG")
        self.answer = picture.getvalue()
        answer = {"data": [{"b64_json": base64.b64encode(self.answer).decode()}]}
        provider = patch("media_workspace.ai_repaint._post_image_api", return_value=answer)
        self.provider = provider.start()
        self.addCleanup(provider.stop)

    def _run(self) -> dict:
        """The job of a repaint, once it is over."""
        job_id = create_job(self.connection, "ai_repaint")["job_id"]
        try:
            run_ai_repaint_job(
                self.connection, self.catalog.root, job_id, provider="openai", api_key="k",
                input_path=self.source, output_path=self.output, prompt="p", origin_path=self.source,
            )
        except (OSError, RuntimeError):
            pass
        return get_job(self.connection, job_id)

    def _names(self) -> list[str]:
        return sorted(path.name for path in self.root.iterdir())

    def test_a_disk_that_is_full_leaves_nothing_of_it(self) -> None:
        write, room = Path.write_bytes, 40

        def fills_up(path: Path, data: bytes) -> int:
            if len(data) <= room:
                return write(path, data)
            write(path, data[:room])
            raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))

        before = self._names()
        with patch.object(Path, "write_bytes", fills_up):
            job = self._run()
        self.provider.assert_called_once()
        self.assertEqual((job["status"], self._names()), ("failed", before))
        self.assertIn(os.strerror(errno.ENOSPC), job["error"])

    def _assert_not_asked(self, job: dict, before: list[str]) -> None:
        self.provider.assert_not_called()
        self.assertEqual((job["status"], self._names()), ("failed", before))
        self.assertIn(f"The photo's folder can't be written to: {self.root}", job["error"])

    def test_a_folder_nothing_can_be_written_to_is_found_out_before_the_provider_is_asked(self) -> None:
        def refuses(path: Path, _data: bytes) -> int:
            raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), str(path))

        before = self._names()
        with patch.object(Path, "write_bytes", refuses):
            job = self._run()
        self._assert_not_asked(job, before)

    @unittest.skipIf(sys.platform == "win32" or os.geteuid() == 0, "permissions")
    def test_a_read_only_folder_is_one(self) -> None:
        before = self._names()
        self.root.chmod(0o555)
        self.addCleanup(self.root.chmod, 0o755)
        self._assert_not_asked(self._run(), before)

    def test_it_has_its_name_once_it_is_whole_and_until_then_one_no_import_takes(self) -> None:
        register_image_file(self.connection, self.catalog, self.source)
        at_the_rename: list[tuple[bytes, list[str]]] = []
        rename = os.replace

        def watched(given: Path, name: Path) -> None:
            if Path(name) == self.output:  # and not a thumbnail's
                at_the_rename.append((Path(given).read_bytes(), [path.name for path in iter_image_files([self.root])]))
            rename(given, name)

        with patch("os.replace", watched):
            job = self._run()
        self.assertEqual(at_the_rename, [(self.answer, ["shot.jpg"])])
        self.assertEqual(self._names(), sorted(["demo.afcatalog", "shot.jpg", self.output.name]))
        self.assertEqual(self.output.read_bytes(), self.answer)
        [version] = list_repaint_history(self.connection, str(self.source.resolve()))
        recorded = (job["payload"]["output_path"], job["result"]["output_path"], version["output_path"])
        self.assertEqual({str(Path(name).resolve()) for name in recorded}, {str(self.output.resolve())})

    def test_where_it_cannot_be_renamed_it_is_written_straight_to_its_name(self) -> None:
        rename = os.replace

        def refused(given: Path, name: Path) -> None:
            if Path(name) == self.output:
                raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), str(given))
            rename(given, name)

        with patch("os.replace", refused):
            job = self._run()
        self.assertEqual((job["status"], job["error"]), ("succeeded", None))
        self.assertEqual(self.output.read_bytes(), self.answer)
        self.assertEqual(self._names(), sorted(["demo.afcatalog", "shot.jpg", self.output.name]))

    def test_nor_does_a_second_copy_of_it_stay_where_nothing_can_be_deleted_either(self) -> None:
        refusal = PermissionError(errno.EACCES, os.strerror(errno.EACCES))
        with patch("os.replace", side_effect=refusal), patch.object(Path, "unlink", side_effect=refusal):
            _write_output_bytes(self.output, self.answer, "image/png")
        self.assertEqual(self.output.read_bytes(), self.answer)
        self.assertEqual([path.stat().st_size for path in self.root.glob(".afterframe-*")], [0])


class AiRepaintFolderTest(unittest.TestCase):
    """A repaint started from a folder, its "add to folder" box ticked, joins
    that folder. The job does it, not the editor: the editor may be closed by
    the time the provider answers."""

    def test_repaint_joins_the_folder_it_was_started_from(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            catalog = ensure_catalog(root / "demo.afcatalog")
            connection = connect(catalog.db_path)
            init_db(connection)
            set_catalog_path(connection, catalog.root)
            source = root / "shot.jpg"
            Image.new("RGB", (64, 48), (120, 90, 200)).save(source, quality=90)
            folder = create_collection(connection, "Trip")
            gone = create_collection(connection, "Gone")
            delete_collection(connection, gone["collection_id"])
            smart = create_collection(connection, "Five stars", "smart", json.dumps({"version": 1, "filters": {"rating_min": 5}}))

            def repaint(name: str, collection_id: str | None) -> dict:
                job = create_job(connection, "ai_repaint")
                return run_ai_repaint_job(
                    connection,
                    catalog.root,
                    job["job_id"],
                    provider="mock",
                    input_path=source,
                    output_path=root / name,
                    prompt="p",
                    origin_path=source,
                    collection_id=collection_id,
                )

            def members() -> list[tuple[str, str]]:
                return [tuple(row) for row in connection.execute("SELECT collection_id, asset_id FROM collection_items")]

            joined = repaint("joined.jpg", folder["collection_id"])
            self.assertEqual(joined["collection_id"], folder["collection_id"])
            self.assertEqual(members(), [(folder["collection_id"], joined["asset_id"])])

            # No folder asked for, one deleted meanwhile, or a smart collection
            # (which fills itself): saved and registered, in no folder.
            for name, collection_id in (("loose.jpg", None), ("gone.jpg", gone["collection_id"]), ("smart.jpg", smart["collection_id"])):
                result = repaint(name, collection_id)
                self.assertTrue(result["asset_id"], name)
                self.assertIsNone(result["collection_id"], name)
                self.assertEqual(get_job(connection, get_latest_job(connection, "ai_repaint")["job_id"])["status"], "succeeded")
            self.assertEqual(members(), [(folder["collection_id"], joined["asset_id"])])
            connection.close()
