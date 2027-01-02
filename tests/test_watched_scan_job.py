"""The catch-up on opening a catalog, as a job (jobs/watched_scan_job.py).

It finds the files that landed in the watched folders while the app was
closed. It ran as a sidecar request, which may take 30 s at most; watched
folders on a network share take a minute and more to list, so it timed out
every time and nothing came in (docs/review/2026-12-05-前后台资源争用梳理.md,
A1). As a job it has no such limit, says how far it is a folder at a time,
can be cancelled, and passes over a folder whose drive isn't connected."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, get_job, init_db, request_job_cancel, upsert_image_asset, upsert_registry
from media_workspace.jobs import lifecycle
from media_workspace.jobs.lifecycle import _ProgressGate
from media_workspace.jobs.watched_scan_job import run_watched_scan_job
from media_workspace.models import ImageCandidate, MatchDecision


def candidate(path: Path) -> ImageCandidate:
    return ImageCandidate(
        asset_id=f"image_{path.stem}", path=path, stem=path.stem, normalized_stem=path.stem, stem_key=path.stem,
        extension=".jpg", fingerprint=f"fp-{path.stem}", file_size=1, modified_time="2026-01-01T00:00:00",
        capture_time="2026-01-01T00:00:00", rating=None, camera_make=None, camera_model="X",
        lens_model=None, software=None, iso=None, aperture=None, shutter_speed=None, focal_length=None,
        flash=None, white_balance=None, color_space=None, lens_specification=None,
        gps_latitude=None, gps_longitude=None, width=6, height=4,
    )


class WatchedScanJobTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.catalog = ensure_catalog(self.root / "Library.afcatalog")
        self.connection = connect(self.catalog.root / "catalog.sqlite3")
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        self.exports = self.root / "Exports"
        self.phone = self.root / "Phone"
        for folder in (self.exports, self.phone):
            folder.mkdir()
        self.known = self.exports / "known.jpg"
        for path in (self.known, self.exports / "new-1.jpg", self.phone / "new-2.jpg"):
            path.write_bytes(b"\xff\xd8\xff\xd9")
        (self.phone / "notes.txt").write_text("not a photo")
        asset_id = upsert_image_asset(self.connection, candidate(self.known))
        upsert_registry(self.connection, MatchDecision(asset_id, self.known, "unmatched", 0.0, None, {}))
        self.connection.commit()
        # A watched folder on a drive that isn't connected.
        self.unplugged = self.root / "NAS" / "Shoot"

    def job(self, dirs: list[Path]) -> str:
        return str(create_job(self.connection, "watched_scan", {"dirs": [str(d) for d in dirs]})["job_id"])

    def test_it_finds_what_is_new_in_every_folder_and_passes_over_one_that_is_not_there(self) -> None:
        job_id = self.job([self.exports, self.unplugged, self.phone])

        result = run_watched_scan_job(self.connection, job_id)

        self.assertEqual(sorted(Path(p).name for p in result["new_files"]), ["new-1.jpg", "new-2.jpg"])
        self.assertEqual((result["scanned"], result["known"]), (3, 1))
        self.assertEqual(result["unreachable"], [str(self.unplugged)])
        job = get_job(self.connection, job_id) or {}
        self.assertEqual((job["status"], job["progress"]), ("succeeded", 1.0))
        self.assertEqual(job["result"]["new_files"], result["new_files"])
        # The folders stay on the job: the app reads them back with its result.
        self.assertEqual(job["payload"]["dirs"], [str(self.exports), str(self.unplugged), str(self.phone)])

    def test_it_says_how_far_it_is_a_folder_at_a_time(self) -> None:
        job_id = self.job([self.exports, self.phone])
        seen: list[tuple[float, object]] = []
        update_job = lifecycle.update_job

        def recording(connection, job_id, **fields):
            if "result" in fields and fields["result"].get("current_phase"):
                seen.append((fields["progress"], fields["result"]["current_phase"]["result"]))
            return update_job(connection, job_id, **fields)

        # Every update written, not one each half second.
        with mock.patch.object(lifecycle, "update_job", recording), \
                mock.patch.object(lifecycle, "_ProgressGate", lambda: _ProgressGate(interval=0)):
            run_watched_scan_job(self.connection, job_id)

        self.assertEqual([progress for progress, _ in seen], [0.0, 0.5, 1.0])
        self.assertEqual(seen[-1][1], {"processed": 2, "total": 2, "files": 3})

    def test_a_cancel_stops_it_at_the_next_folder(self) -> None:
        job_id = self.job([self.exports, self.phone])
        request_job_cancel(self.connection, job_id)

        run_watched_scan_job(self.connection, job_id)

        job = get_job(self.connection, job_id) or {}
        self.assertEqual(job["status"], "cancelled")
        self.assertNotIn("new_files", job["result"])

    def test_the_app_can_create_and_look_up_the_job(self) -> None:
        for argv in (["create-job", "--job-type", "watched_scan"], ["latest-job", "--job-type", "watched_scan"]):
            args = cli._get_parser().parse_args(["--catalog", str(self.catalog.root), *argv])
            self.assertEqual(args.job_type, "watched_scan")

    def test_the_command_line_runs_it(self) -> None:
        job_id = self.job([self.phone])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["--catalog", str(self.catalog.root), "run-watched-scan-job", "--job-id", job_id])
        self.assertEqual(code, 0)
        self.assertEqual([Path(p).name for p in json.loads(out.getvalue())["new_files"]], ["new-2.jpg"])

if __name__ == "__main__":
    unittest.main()
