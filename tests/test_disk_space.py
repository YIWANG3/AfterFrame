from __future__ import annotations

import errno
import json
import sqlite3
import tempfile
import unittest
from io import BytesIO, StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    connect,
    create_job,
    get_job,
    init_db,
    request_job_cancel,
    request_job_pause,
    set_catalog_path,
    update_job,
)
from media_workspace.derived import register_image_file
from media_workspace.disk_space import GB, JobSpace, background_reserve, space_issue
from media_workspace.jobs.import_job import run_import_job
from media_workspace.jobs.preview_job import run_preview_job
from media_workspace.preview_service import PreviewService


class DiskSpaceTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.catalog = ensure_catalog(self.root / "library.afcatalog")
        self.conn = connect(self.catalog.db_path)
        self.addCleanup(self.conn.close)
        init_db(self.conn)
        set_catalog_path(self.conn, self.catalog.root)

    def test_threshold_boundaries_and_unknown_volume(self) -> None:
        for size, reserve in [(10, 1), (64, 2), (250, 5), (10000, 8)]:
            self.assertEqual(background_reserve(size * GB), reserve * GB)
            usage = SimpleNamespace(total=size * GB, free=reserve * GB)
            with patch("shutil.disk_usage", return_value=usage):
                self.assertIsNone(space_issue(self.root))
                usage.free -= 1
                self.assertEqual(space_issue(self.root), "low")
        with patch("shutil.disk_usage", side_effect=OSError("network")) as probe:
            self.assertEqual(space_issue(self.root / "share"), "unavailable")
            probe.assert_called_once_with(self.root / "share")

    def test_wait_keeps_progress_and_releases_lock_without_resuming_other_pauses(self) -> None:
        job = create_job(self.conn, "preview", status="running", progress=0.25, result={"processed": 8})
        people = create_job(self.conn, "people_index")
        request_job_pause(self.conn, people["job_id"])
        directory = self.catalog.previews_hd_dir
        reasons = []

        def inspect_wait(_delay):
            self.assertFalse(self.conn.in_transaction)
            row = get_job(self.conn, job["job_id"])
            self.assertEqual(row["progress"], 0.25)
            self.assertEqual(row["result"]["processed"], 8)
            self.assertEqual(row["result"]["space_wait"]["path"], str(directory))
            reasons.append(row["result"]["space_wait"]["reason"])

        with patch("media_workspace.disk_space.space_issue", side_effect=["low", "unavailable", None]), \
                patch("media_workspace.disk_space.time.sleep", side_effect=inspect_wait):
            JobSpace(self.conn, job["job_id"], lambda: None).check(directory)
        self.assertEqual(reasons, ["low", "unavailable"])
        self.assertEqual(get_job(self.conn, job["job_id"])["result"], {"processed": 8})
        self.assertEqual(get_job(self.conn, people["job_id"])["status"], "paused")

    def test_cancel_waiting_import_before_any_source_is_read(self) -> None:
        job_id = create_job(self.conn, "import")["job_id"]

        def cancel(_delay):
            self.assertEqual(get_job(self.conn, job_id)["result"]["space_wait"]["path"], str(self.catalog.root))
            request_job_cancel(self.conn, job_id)

        with patch("media_workspace.disk_space.space_issue", side_effect=["low"]), \
                patch("media_workspace.disk_space.time.sleep", side_effect=cancel), \
                patch("media_workspace.jobs.import_job.resolve_image_batch") as resolve:
            run_import_job(self.conn, self.catalog.root, job_id, [], [self.root])
        resolve.assert_not_called()
        self.assertEqual(get_job(self.conn, job_id)["status"], "cancelled")

    def test_preview_pool_stops_dispatching_after_first_render_and_resumes(self) -> None:
        for i in range(3):
            photo = self.root / f"{i}.jpg"
            Image.new("RGB", (20 + i, 10), (i * 60, 12, 25)).save(photo)
            register_image_file(self.conn, self.catalog, photo)
        job_id = create_job(self.conn, "preview")["job_id"]
        directory = self.catalog.previews_hd_dir
        rendered = []
        waits = []
        generate = PreviewService.generate_for_row

        def render(service, row, **kwargs):
            rendered.append(row["asset_id"])
            return generate(service, row, **kwargs)

        def probe(path):
            if path == directory and len(rendered) == 1 and not waits:
                return "low"
            return None

        def recover(_delay):
            self.assertFalse(self.conn.in_transaction)
            waits.append(len(rendered))
            self.assertEqual(get_job(self.conn, job_id)["result"]["space_wait"]["path"], str(directory))

        with patch("media_workspace.preview_service._MAX_WORKERS", 1), \
                patch.object(PreviewService, "generate_for_row", render), \
                patch("media_workspace.disk_space.space_issue", side_effect=probe), \
                patch("media_workspace.disk_space.time.monotonic", side_effect=range(10000)), \
                patch("media_workspace.disk_space.time.sleep", side_effect=recover):
            result = run_preview_job(self.conn, self.catalog.root, job_id, kind="preview-hd", force=True)
        self.assertEqual(waits, [1])
        self.assertEqual(len(set(rendered)), 3)
        self.assertEqual(result["generated"], 3)
        self.assertEqual(get_job(self.conn, job_id)["status"], "succeeded")

    def test_wait_retries_a_heartbeat_that_cannot_fit(self) -> None:
        job_id = create_job(self.conn, "preview", status="running", result={"generated": 2})["job_id"]
        attempts = []

        def heartbeat(connection, key, **kwargs):
            attempts.append(kwargs["result"])
            if len(attempts) == 1:
                connection.execute("UPDATE jobs SET progress = 0.9 WHERE job_id = ?", (key,))
                raise sqlite3.OperationalError("database or disk is full")
            return update_job(connection, key, **kwargs)

        def sleep(_delay):
            self.assertFalse(self.conn.in_transaction)

        with patch("media_workspace.disk_space.update_job", side_effect=heartbeat), \
                patch("media_workspace.disk_space.space_issue", side_effect=["low", "low", None]), \
                patch("media_workspace.disk_space.time.sleep", side_effect=sleep):
            JobSpace(self.conn, job_id, lambda: None).check_catalog()
        self.assertEqual(attempts[1]["space_wait"]["reason"], "low")
        self.assertEqual(get_job(self.conn, job_id)["result"], {"generated": 2})
        self.assertEqual(get_job(self.conn, job_id)["progress"], 0)

    def test_audio_cover_is_not_deleted_if_the_volume_fills_during_render(self) -> None:
        source = self.root / "track.mp3"
        source.write_bytes(b"track")
        row = {"asset_id": "song", "canonical_path": str(source), "metadata_json": {"has_cover": True}}
        service = PreviewService(self.catalog)
        target = service.output_path("song", "preview")
        target.write_bytes(b"old cover")
        art = BytesIO()
        Image.new("RGB", (10, 10)).save(art, "PNG")
        with patch("media_workspace.preview_service.audio.cover_bytes", return_value=art.getvalue()), \
                patch("media_workspace.preview_service.validate_source_ready"), \
                patch("media_workspace.preview_service.validate_source_unchanged"), \
                patch("media_workspace.preview_service.render_pillow_preview", side_effect=OSError(errno.ENOSPC, "full")):
            with self.assertRaises(OSError):
                service.generate_for_row(row, "preview", force=True)
        self.assertEqual(target.read_bytes(), b"old cover")
        self.assertEqual(list(target.parent.iterdir()), [target])

    def test_full_in_flight_render_retries_only_that_row_after_recovery(self) -> None:
        source = self.root / "shot.jpg"
        Image.new("RGB", (10, 10)).save(source)
        register_image_file(self.conn, self.catalog, source)
        job_id = create_job(self.conn, "preview")["job_id"]
        generate = PreviewService.generate_for_row
        calls = []

        def render(service, row, **kwargs):
            calls.append(row["asset_id"])
            if len(calls) == 1:
                raise OSError(errno.ENOSPC, "disk full")
            return generate(service, row, **kwargs)

        with patch.object(PreviewService, "generate_for_row", render):
            result = run_preview_job(self.conn, self.catalog.root, job_id, force=True)
        self.assertEqual(len(calls), 2)
        self.assertEqual(result["generated"], 1)
        self.assertEqual(result["failed"], 0)
        self.assertEqual(get_job(self.conn, job_id)["status"], "succeeded")

    def test_automatic_thumbnail_catchup_defers_instead_of_waiting(self) -> None:
        from media_workspace.cli import _cmd_generate_previews

        args = SimpleNamespace(kind="preview", paths=["a.jpg", "b.jpg"])
        with patch("media_workspace.disk_space.space_issue", side_effect=[None, "low"]) as probe, \
                patch.object(PreviewService, "generate_batch") as render, \
                patch("sys.stdout", new_callable=StringIO) as out:
            _cmd_generate_previews(args, self.conn, self.catalog, None)
        self.assertEqual(json.loads(out.getvalue())["deferred"], 2)
        self.assertEqual(probe.call_args.args, (self.catalog.previews_dir,))
        render.assert_not_called()

    def test_full_during_render_does_not_replace_the_existing_preview(self) -> None:
        service = PreviewService(self.catalog)
        target = service.output_path("original", "preview")
        target.write_bytes(b"previous")

        def render(temp):
            temp.write_bytes(b"part")
            raise OSError(errno.ENOSPC, "disk full")

        with self.assertRaises(OSError):
            service._atomic(target, render)
        self.assertEqual(target.read_bytes(), b"previous")
        self.assertEqual(list(target.parent.iterdir()), [target])

    def test_retry_opaque_native_failure_collected_after_a_space_wait(self) -> None:
        from concurrent.futures import wait

        source = self.root / "native.jpg"
        Image.new("RGB", (10, 10)).save(source)
        register_image_file(self.conn, self.catalog, source)
        job_id = create_job(self.conn, "preview", status="running")["job_id"]
        space = JobSpace(self.conn, job_id, lambda: None)
        service = PreviewService(self.catalog, space=space)
        original = service.generate_for_row
        attempts = []

        def render(*args, **kwargs):
            attempts.append(1)
            if len(attempts) == 1:
                raise RuntimeError("native decoder exited")
            return original(*args, **kwargs)

        def recover(futures, **kwargs):
            done = wait(futures, **kwargs)
            if len(attempts) == 1:
                with patch("media_workspace.disk_space.space_issue", side_effect=["low", None]), \
                        patch("media_workspace.disk_space.time.sleep"):
                    space.recheck()
                    space.check_catalog()
            return done

        with patch.object(service, "generate_for_row", render), \
                patch("media_workspace.preview_service.wait", side_effect=recover):
            result = service.generate_batch(self.conn, kind="preview-hd", force=True)
        self.assertEqual(len(attempts), 2)
        self.assertEqual(result["generated"], 1)
        self.assertEqual(result["failed"], 0)
