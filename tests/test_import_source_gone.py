"""An import whose drive isn't there fails, and says which folder (#518).

It used to "succeed": a folder on a drive that isn't connected walked as an
empty folder (0 photos, no word), and a drive that dropped while its folder
was walked left the rest of the folder out, the import going on with what it
had listed. The user connects the drive and imports again, which takes up
what the first one didn't.

Only an import the user asked for fails on a folder that isn't there when it
starts; an automatic one (watched folders, the catch-up) passes it over, as a
drive that isn't plugged in is no news. A drive that goes during an import
ends that source. Other folders in the same job can still complete."""
from __future__ import annotations

import errno
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import reverse_lookup
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, get_job, init_db, request_job_cancel, set_catalog_path
from media_workspace.db.import_followups import new_asset_count
from media_workspace.jobs.import_job import run_import_job
from media_workspace.jobs.lifecycle import JobCancelled
from media_workspace.reverse_lookup import ImportSourceUnavailable, iter_image_files, resolve_image_batch


def jpeg(path: Path, colour=(120, 90, 60)) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (64, 48), colour).save(path, quality=90)
    return path


class Base(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name).resolve()
        self.catalog = ensure_catalog(self.base / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        # A shoot in three folders: listed one after another.
        self.shoot = self.base / "NAS" / "2024 Export"
        for index, part in enumerate(("", "Day 1", "Day 2")):
            jpeg(self.shoot / part / f"IMG_{index}.jpg", (60 * index, 90, 60))
        self.away = self.base / "Not plugged in" / "Trip"

    def indexed(self) -> list[str]:
        return sorted(Path(row["path"]).name for row in self.connection.execute("SELECT path FROM asset_files"))

    def roots(self) -> list[str]:
        return [row["path"] for row in self.connection.execute("SELECT path FROM catalog_roots")]

    def drop_after_first_listing(self, how: str):
        """os.scandir as it is when the drive goes once the import's folder
        has been listed: a share that dropped off the network answers
        "Socket is not connected", an unmounted drive takes the folder."""
        real = os.scandir
        listed: list[str] = []

        def scandir(path):
            if listed:
                if how == "dropped":
                    raise OSError(errno.ENOTCONN, "Socket is not connected", os.fspath(path))
                if self.shoot.exists():
                    self.shoot.rename(self.base / "Unmounted")
            listed.append(os.fspath(path))
            return real(path)

        return mock.patch.object(reverse_lookup.os, "scandir", scandir)


class WalkTest(Base):
    def test_a_share_that_drops_during_the_walk_ends_it(self):
        with self.drop_after_first_listing("dropped"):
            with self.assertRaises(ImportSourceUnavailable) as raised:
                list(iter_image_files([self.shoot], strict=True))
        self.assertEqual(raised.exception.path, str(self.shoot))
        self.assertEqual(str(raised.exception), f"import_source_unavailable: {self.shoot}")
        self.assertEqual(raised.exception.__cause__.errno, errno.ENOTCONN)

    def test_a_drive_unmounted_during_the_walk_ends_it(self):
        with self.drop_after_first_listing("unmounted"):
            with self.assertRaises(ImportSourceUnavailable) as raised:
                list(iter_image_files([self.shoot], strict=True))
        self.assertEqual(raised.exception.path, str(self.shoot))

    def test_without_strict_the_walk_goes_on_as_before(self):
        # A watched folder's scan for new files keeps what it listed.
        with self.drop_after_first_listing("dropped"):
            self.assertEqual([path.name for path in iter_image_files([self.shoot])], ["IMG_0.jpg"])

    @unittest.skipIf(sys.platform == "win32" or os.geteuid() == 0, "permissions")
    def test_a_subfolder_that_cannot_be_listed_is_still_passed_over(self):
        # Its drive is there: the subfolder's own trouble, not a drop.
        locked = self.shoot / "Day 1"
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o755)
        found = [path.relative_to(self.shoot).as_posix() for path in iter_image_files([self.shoot], strict=True)]
        self.assertEqual(found, ["Day 2/IMG_2.jpg", "IMG_0.jpg"])


class ImportTest(Base):
    def test_an_import_of_a_folder_that_isnt_there_fails_before_it_reads_anything(self):
        with self.assertRaises(ImportSourceUnavailable) as raised:
            resolve_image_batch(self.connection, [self.shoot, self.away], refresh=True, require_sources=True)
        self.assertEqual(raised.exception.path, str(self.away))
        # The folder that is there wasn't imported half way either.
        self.assertEqual(self.indexed(), [])
        self.assertEqual(self.roots(), [])

    def test_an_automatic_import_passes_it_over(self):
        result = resolve_image_batch(self.connection, [self.away, self.shoot], refresh=True, respect_tombstones=True)
        self.assertEqual((result["total"], result["newly_added"]), (3, 3))
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg"])
        self.assertEqual(self.roots(), [str(self.shoot)])

    def test_a_drive_that_drops_during_the_walk_ends_any_import(self):
        for require in (True, False):
            with self.subTest(require_sources=require):
                with self.drop_after_first_listing("dropped"):
                    with self.assertRaises(ImportSourceUnavailable):
                        resolve_image_batch(self.connection, [self.shoot], refresh=True, require_sources=require)
                self.assertEqual(self.indexed(), [])


class ImportJobTest(Base):
    def run_job(self, *folders: Path, raw_dirs=(), **options) -> dict:
        job = create_job(self.connection, "import", payload={})
        try:
            run_import_job(
                self.connection, self.catalog.root, job["job_id"], list(raw_dirs), list(folders),
                mode="combined" if raw_dirs else "processed_only", generate_hd=False, **options,
            )
        except ImportSourceUnavailable:
            pass
        return get_job(self.connection, job["job_id"])

    def test_missing_folders_do_not_prevent_other_folders_or_their_previews(self):
        other = jpeg(self.base / "Local" / "local.jpg", (1, 2, 3))
        missing = self.base / "Missing"
        job = self.run_job(self.away, self.shoot, missing, other.parent)
        self.assertEqual(job["status"], "succeeded")
        self.assertTrue(job["result"]["partial"])
        self.assertEqual(job["result"]["failed_sources"], [str(self.away), str(missing)])
        index, previews = job["result"]["phase_results"]
        self.assertEqual(index["result"]["newly_added"], 4)
        self.assertEqual(previews["result"]["generated"], 4)
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg", "local.jpg"])

    def test_followups_find_the_online_photos_even_if_another_path_cannot_resolve(self):
        # Follow-ups match the roots in the job against assets.canonical_path.
        # An unresolvable share must not prevent resolving the other roots.
        alias = self.shoot / "Day 1" / ".."
        real = Path.resolve

        def resolve(path, *args, **kwargs):
            if path == self.away:
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real(path, *args, **kwargs)

        with mock.patch.object(Path, "resolve", resolve):
            job = self.run_job(self.away, alias)
        self.assertEqual(job["result"]["failed_sources"], [str(self.away)])
        self.assertEqual(job["payload"]["image_dirs"], [str(self.away), str(self.shoot)])
        self.assertEqual(new_asset_count(self.connection, job["job_id"]), 3)

    def test_no_source_finished_is_still_a_failure_with_the_full_list(self):
        other = self.base / "Missing"
        job = self.run_job(self.away, other)
        self.assertEqual(job["status"], "failed")
        self.assertEqual(job["error"], f"import_source_unavailable: {self.away}")
        self.assertEqual(job["result"]["failed_sources"], [str(self.away), str(other)])
        self.assertFalse(job["result"].get("partial"))

    def test_lost_share_during_listing_discards_only_its_walk(self):
        other = jpeg(self.base / "Local" / "local.jpg")
        real = os.scandir

        def scandir(path):
            if path == self.shoot / "Day 1":
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real(path)

        with mock.patch.object(os, "scandir", scandir):
            job = self.run_job(self.shoot, other.parent)
        self.assertEqual(job["status"], "succeeded")
        self.assertEqual(job["result"]["failed_sources"], [str(self.shoot)])
        self.assertEqual(self.indexed(), ["local.jpg"])

    def test_lost_share_during_read_keeps_counts_and_manual_retry_fills_gaps(self):
        other = jpeg(self.base / "Local" / "local.jpg", (1, 2, 3))
        real = reverse_lookup._index_file

        def read(connection, path, *args, **kwargs):
            if path.name == "IMG_2.jpg":
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real(connection, path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "_index_file", read):
            job = self.run_job(self.shoot, other.parent)
        self.assertEqual(job["status"], "succeeded")
        self.assertEqual(job["result"]["failed_sources"], [str(self.shoot)])
        self.assertEqual(self.indexed(), ["IMG_1.jpg", "local.jpg"])
        index, previews = job["result"]["phase_results"]
        self.assertEqual(index["result"]["newly_added"], 2)
        self.assertEqual(previews["result"]["generated"], 1)
        retry = self.run_job(self.shoot)
        self.assertEqual(retry["status"], "succeeded")
        self.assertNotIn("failed_sources", retry["result"])
        index, previews = retry["result"]["phase_results"]
        self.assertEqual(index["result"]["newly_added"], 2)
        self.assertEqual(index["result"]["already_in_catalog"], 1)
        self.assertEqual(previews["result"]["generated"], 3)
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg", "local.jpg"])

    def test_missing_raw_source_does_not_prevent_image_import(self):
        job = self.run_job(self.shoot, raw_dirs=[self.away])
        self.assertEqual(job["status"], "succeeded")
        self.assertEqual(job["result"]["failed_sources"], [str(self.away)])
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg"])

    def test_raw_walk_failure_does_not_block_the_next_raw_root(self):
        other = self.base / "Camera"
        other.mkdir()
        (other / "photo.CR3").write_bytes(b"raw-binary-placeholder")
        real = os.scandir

        def scandir(path):
            if Path(path) == self.shoot:
                raise PermissionError(errno.EACCES, "Permission denied", str(path))
            return real(path)

        with mock.patch.object(os, "scandir", scandir):
            job = self.run_job(raw_dirs=[self.shoot, other])
        self.assertEqual(job["status"], "succeeded")
        self.assertEqual(job["result"]["failed_sources"], [str(self.shoot)])
        self.assertEqual(job["result"]["phase_results"][0]["result"]["indexed"], 1)

    def test_skipped_offline_watch_does_not_mask_a_drop_or_preview_the_catalog(self):
        with self.drop_after_first_listing("dropped"), mock.patch("media_workspace.jobs.import_job.PreviewService.generate_batch") as previews:
            job = self.run_job(self.away, self.shoot, respect_tombstones=True)
        self.assertEqual(job["status"], "failed")
        self.assertEqual(job["result"]["failed_sources"], [str(self.shoot)])
        previews.assert_not_called()

    def test_job_errors_and_cancellation_still_stop_the_import(self):
        other = jpeg(self.base / "Local" / "local.jpg")
        with mock.patch.object(reverse_lookup, "_index_file", side_effect=RuntimeError("catalog failure")):
            with self.assertRaisesRegex(RuntimeError, "catalog failure"):
                self.run_job(self.shoot, other.parent)
        with mock.patch.object(reverse_lookup, "_index_file", side_effect=JobCancelled):
            self.assertEqual(self.run_job(self.shoot, other.parent)["status"], "cancelled")
        self.assertEqual(self.indexed(), [])

    def run_held(self, *folders: Path, env: dict[str, str], spec) -> tuple[dict, list[tuple[float, int, bool]]]:
        """An import with AFTERFRAME_E2E_IMPORT_HOLD_FILE as `env` has it.
        Each wait of the hold is a turn of `spec`, what spec 149 does
        meanwhile, which sees what the import has written so far."""
        job = create_job(self.connection, "import", payload={})
        waits: list[tuple[float, int, bool]] = []

        def wait(seconds: float) -> None:
            # A hold that never lets go fails here instead of hanging the run.
            if len(waits) >= 20:
                raise AssertionError(f"the e2e hold never let go: {waits[-1]}")
            current = get_job(self.connection, job["job_id"])["result"]["current_phase"]["result"]
            waits.append((seconds, current["processed"], self.connection.in_transaction))
            spec(len(waits), job["job_id"])

        # Only jobs/lifecycle.py's sleeps: time.sleep itself is also what subprocess
        # polls with while an ExifTool process exits.
        clock = mock.Mock(wraps=time, sleep=wait)
        with mock.patch.dict(os.environ, env), mock.patch("media_workspace.jobs.lifecycle.time", clock):
            try:
                run_import_job(
                    self.connection, self.catalog.root, job["job_id"], [], list(folders),
                    mode="processed_only", generate_hd=False,
                )
            except ImportSourceUnavailable:
                pass
        return get_job(self.connection, job["job_id"]), waits

    def test_the_e2e_hold_waits_after_a_file_while_the_spec_ejects_the_drive(self):
        # Spec 149 ejects the drive while the import waits after the folder's
        # first file, however long hdiutil takes, then removes the file.
        hold = self.base / "hold"
        hold.touch()
        other = jpeg(self.base / "Local" / "local.jpg", (1, 2, 3))
        ejected: list[bool] = []
        real = reverse_lookup._index_file

        def read(connection, path, *args, **kwargs):
            if ejected and path.is_relative_to(self.shoot):
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real(connection, path, *args, **kwargs)

        def spec(turn: int, _job_id: str) -> None:
            if turn == 2:
                ejected.append(True)
                hold.unlink()

        with mock.patch.object(reverse_lookup, "_index_file", read):
            job, waits = self.run_held(self.shoot, other.parent, env={"AFTERFRAME_E2E_IMPORT_HOLD_FILE": str(hold)}, spec=spec)
        # Still at the first file, its count written and nothing uncommitted.
        self.assertEqual(waits, [(0.05, 1, False), (0.05, 1, False)])
        self.assertEqual(job["status"], "succeeded")
        self.assertTrue(job["result"]["partial"])
        self.assertEqual(job["result"]["failed_sources"], [str(self.shoot)])
        self.assertEqual(self.indexed(), ["IMG_1.jpg", "local.jpg"])

    def test_a_cancel_still_ends_an_import_the_e2e_hold_keeps_waiting(self):
        hold = self.base / "hold"
        hold.touch()
        job, waits = self.run_held(
            self.shoot, env={"AFTERFRAME_E2E_IMPORT_HOLD_FILE": str(hold)},
            spec=lambda _turn, job_id: request_job_cancel(self.connection, job_id),
        )
        self.assertEqual(len(waits), 1)
        self.assertEqual(job["status"], "cancelled")
        self.assertTrue(hold.exists())

    def test_without_the_variable_or_its_file_the_e2e_hold_never_waits(self):
        # The app doesn't set it: a file of that name changes nothing.
        hold = self.base / "hold"
        hold.touch()
        with mock.patch.dict(os.environ):
            os.environ.pop("AFTERFRAME_E2E_IMPORT_HOLD_FILE", None)
            job, waits = self.run_held(self.shoot, env={}, spec=lambda *_: None)
        self.assertEqual((job["status"], waits), ("succeeded", []))
        hold.unlink()
        job, waits = self.run_held(self.shoot, env={"AFTERFRAME_E2E_IMPORT_HOLD_FILE": str(hold)}, spec=lambda *_: None)
        self.assertEqual((job["status"], waits), ("succeeded", []))
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg"])

    def test_the_users_import_of_a_folder_that_isnt_there_fails_and_names_it(self):
        job = self.run_job(self.away)
        self.assertEqual(job["status"], "failed")
        self.assertEqual(job["error"], f"import_source_unavailable: {self.away}")

    def test_an_automatic_one_succeeds_with_nothing_as_before(self):
        job = self.run_job(self.away, respect_tombstones=True)
        self.assertEqual(job["status"], "succeeded")
        self.assertIsNone(job["error"])


if __name__ == "__main__":
    unittest.main()
