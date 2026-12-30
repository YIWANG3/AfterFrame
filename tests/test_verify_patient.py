"""Verify Files waits for a slow network share instead of calling it not
connected, and runs as a job (docs/review/2026-12-05-前后台资源争用梳理.md,
A2 and B3).

Verify asked the files a chunk at a time with the budget the grid's own
checks have (source_presence.probe_all). On a busy share one chunk ran past
it, the share was then skipped for 30 s, and every file left was reported
"not connected": 2,435 of 11,070 with the share idle, all 11,070 with it
busy. Now a chunk's stragglers are asked again once the share's root has
answered; only a share whose root doesn't answer is not connected, and a
file that answers neither time is "unchecked", not "offline".

Here the share is a folder that source_presence.volume_root calls a volume
root (as it does /Volumes/<name>); a slow one answers each stat late."""
from __future__ import annotations

import os
import random
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import cli, source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, get_job, init_db, request_job_cancel, set_catalog_path
from media_workspace.db.maintenance import verify_assets
from media_workspace.job_runner import run_verify_job
from media_workspace.reverse_lookup import resolve_image_batch


class PatientVerifyTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.base = Path(temp_dir.name).resolve()
        self.drive = self.base / "NAS"
        self.shoot = self.drive / "Shoot"
        self.shoot.mkdir(parents=True)
        real_root = source_presence.volume_root
        drive = str(self.drive)
        patcher = mock.patch.object(
            source_presence, "volume_root",
            lambda path: drive if str(path or "").startswith(drive + os.sep) else real_root(path),
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        source_presence.forget_stalls()
        self.addCleanup(source_presence.forget_stalls)
        self.catalog = ensure_catalog(self.base / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.stats: list[str] = []  # the share's files asked, in order

    def photos(self, count: int) -> list[Path]:
        paths = []
        for index in range(count):
            path = self.shoot / f"photo-{index}.jpg"
            Image.new("RGB", (24, 16), tuple(random.randrange(256) for _ in range(3))).save(path)
            paths.append(path)
        resolve_image_batch(self.connection, paths)
        return paths

    def slow_share(self, seconds: float, *, every_time: bool = False) -> None:
        """Each of the share's files answers a stat `seconds` late: the first
        time it is asked, or `every_time`."""
        real_stat = os.stat
        asked: set[str] = set()
        lock = threading.Lock()
        prefix = str(self.drive) + os.sep

        def stat(path, *args, **kwargs):
            key = str(path)
            if key.startswith(prefix):
                with lock:
                    first = key not in asked
                    asked.add(key)
                    self.stats.append(key)
                if first or every_time:
                    time.sleep(seconds)
            return real_stat(path, *args, **kwargs)

        patcher = mock.patch.object(source_presence.os, "stat", stat)
        patcher.start()
        self.addCleanup(patcher.stop)

    def flags(self) -> list[int]:
        return [row[0] for row in self.connection.execute("SELECT exists_on_disk FROM assets ORDER BY canonical_path")]

    def test_a_chunk_that_runs_past_its_budget_is_asked_again_not_called_not_connected(self) -> None:
        self.photos(3)
        self.slow_share(0.3)
        with mock.patch.object(source_presence, "VERIFY_BUDGET_S", 0.05):
            result = verify_assets(self.connection, patient=True)
        self.assertEqual((result["present"], result["offline"], result["unchecked"]), (3, 0, 0))

    def test_the_grids_quick_check_calls_them_unchecked_not_offline(self) -> None:
        self.photos(3)
        self.slow_share(0.3)
        with mock.patch("media_workspace.db.maintenance.probe_all", lambda paths: source_presence.probe(paths, budget=0.05)):
            result = verify_assets(self.connection)
        self.assertEqual((result["present"], result["offline"], result["unchecked"]), (0, 0, 3))
        self.assertEqual(self.flags(), [1, 1, 1])

    def test_a_share_whose_root_does_not_answer_is_not_connected_and_its_other_files_are_not_asked(self) -> None:
        paths = [str(path) for path in self.photos(6)]
        self.slow_share(0.3, every_time=True)
        with mock.patch.object(source_presence, "root_answers", lambda root, budget=0: False):
            states = source_presence.verify_all(paths, chunk=2, budget=0.05)
        self.assertEqual({state for state, _ in states.values()}, {"offline"})
        # The first chunk was asked; the four after it weren't.
        self.assertEqual(sorted(self.stats), sorted(paths[:2]))

    def test_a_file_that_answers_neither_time_is_unchecked_and_left_as_it_was(self) -> None:
        self.photos(2)
        self.slow_share(0.3, every_time=True)
        with mock.patch.object(source_presence, "VERIFY_BUDGET_S", 0.05):
            result = verify_assets(self.connection, patient=True)
        self.assertEqual((result["present"], result["offline"], result["unchecked"], result["missing"]), (0, 0, 2, 0))
        self.assertEqual(self.flags(), [1, 1])

    def test_the_marks_browsing_keeps_are_neither_read_nor_left_behind(self) -> None:
        paths = [str(path) for path in self.photos(2)]
        source_presence._mark_stalled({str(self.drive)}, time.monotonic())
        self.assertEqual({state for state, _ in source_presence.verify_all(paths).values()}, {"present"})
        source_presence.forget_stalls()
        self.slow_share(0.3)
        source_presence.verify_all(paths, budget=0.05)
        self.assertEqual(source_presence._stalled_roots(time.monotonic()), set())

    # ── the job ──
    def job(self, payload: dict | None = None) -> str:
        return str(create_job(self.connection, "verify", payload or {"scope": "all"})["job_id"])

    def test_the_job_marks_what_is_gone_and_says_how_far_it_is(self) -> None:
        kept, gone = self.photos(2)
        gone.unlink()
        job_id = self.job()
        updates: list[dict] = []
        verify_all = source_presence.verify_all

        def recording(paths, **kwargs):
            progress = kwargs.pop("progress")
            return verify_all(paths, chunk=1, progress=lambda update: (updates.append(update), progress(update)), **kwargs)

        with mock.patch("media_workspace.db.maintenance.verify_all", recording):
            result = run_verify_job(self.connection, self.catalog.root, job_id)

        self.assertEqual((result["checked"], result["present"], result["missing"], result["newly_missing"]), (2, 1, 1, 1))
        self.assertEqual(updates, [{"processed": 1, "total": 2}, {"processed": 2, "total": 2}])
        job = get_job(self.connection, job_id) or {}
        self.assertEqual((job["status"], job["result"]["missing"], job["payload"]["scope"]), ("succeeded", 1, "all"))
        self.assertEqual(sorted(self.flags()), [0, 1])

    def test_a_cancelled_verify_changes_nothing(self) -> None:
        _, gone = self.photos(2)
        gone.unlink()
        job_id = self.job()
        request_job_cancel(self.connection, job_id)
        run_verify_job(self.connection, self.catalog.root, job_id)
        self.assertEqual((get_job(self.connection, job_id) or {})["status"], "cancelled")
        self.assertEqual(self.flags(), [1, 1])

    def test_a_photo_that_cannot_be_looked_for_is_not_said_to_be_missing(self) -> None:
        """It keeps what an earlier check said of it, which Remove must not go by."""
        paths = self.photos(2)
        for path in paths:
            path.unlink()
        ids = [row[0] for row in self.connection.execute("SELECT asset_id FROM assets ORDER BY canonical_path")]
        self.assertEqual(sorted(verify_assets(self.connection, asset_ids=ids, patient=True)["missing_ids"]), sorted(ids))
        for state in ("offline", "unknown"):
            answer = {str(paths[0]): ("missing", None), str(paths[1]): (state, None)}
            with mock.patch("media_workspace.db.maintenance.verify_all", return_value=answer):
                result = verify_assets(self.connection, asset_ids=ids, patient=True)
            self.assertEqual((result["missing_ids"], result["offline"] + result["unchecked"], self.flags()), ([ids[0]], 1, [0, 0]), state)

    def test_the_missing_views_remove_checks_just_its_photos_and_waits_for_the_share(self) -> None:
        # All three flagged missing by an earlier check; the first and third
        # came back since, the second didn't. Remove checks the first two.
        paths = self.photos(3)
        self.connection.execute("UPDATE assets SET exists_on_disk = 0")
        self.connection.commit()
        paths[1].unlink()
        ids = [row[0] for row in self.connection.execute("SELECT asset_id FROM assets ORDER BY canonical_path")]
        self.slow_share(0.3)
        with mock.patch.object(source_presence, "VERIFY_BUDGET_S", 0.05):
            result = verify_assets(self.connection, asset_ids=[ids[0], ids[1]], patient=True)
        self.assertEqual(
            (result["checked"], result["present"], result["missing"], result["recovered"], result["unchecked"]), (2, 1, 1, 1, 0),
        )
        self.assertEqual(self.flags(), [1, 0, 0])
        self.assertEqual(result["missing_ids"], [ids[1]])
        self.assertEqual(verify_assets(self.connection, asset_ids=[])["checked"], 0)
        args = cli._get_parser().parse_args(
            ["--catalog", str(self.catalog.root), "verify-assets", "--asset-id", ids[0], "--asset-id", ids[1], "--patient"],
        )
        self.assertEqual((args.asset_id, args.patient), ([ids[0], ids[1]], True))

    def test_the_app_can_create_and_look_up_the_job(self) -> None:
        for argv in (["create-job", "--job-type", "verify"], ["latest-job", "--job-type", "verify"], ["run-verify-job", "--job-id", "j"]):
            args = cli._get_parser().parse_args(["--catalog", str(self.catalog.root), *argv])
            self.assertEqual(args.command, argv[0])


if __name__ == "__main__":
    unittest.main()
