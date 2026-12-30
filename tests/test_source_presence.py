"""Browse answers from the catalog; check-sources asks about the cards in view.

On a network share a stat a row made every browse page wait seconds (#520),
so browse no longer touches the originals and the grid asks check-sources
about the cards on screen: in parallel, within a time budget, telling a file
that's gone ("missing") from a drive that isn't there ("offline") or one that
didn't answer in time ("unknown")."""
from __future__ import annotations

import contextlib
import errno
import io
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from media_workspace import cli, source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, init_db, upsert_image_asset, upsert_registry
from media_workspace.metadata import iso_mtime
from media_workspace.models import ImageCandidate, MatchDecision
from media_workspace.source_presence import is_local_path, probe, volume_root

# A volume no test machine has mounted: its files are offline, never missing.
ABSENT_VOLUME = "/Volumes/afterframe-test-absent-volume"


def absent_volume_path(*parts: str) -> Path:
    """A file on a volume that isn't mounted, as this platform writes it: a
    path under /Volumes on a Mac, a free drive letter on Windows (where
    Path("/Volumes/x") reads as \\Volumes\\x on the system drive)."""
    if os.name == "nt":
        letter = next(c for c in "ZYXWVUTSRQPONMLKJIHG" if not os.path.exists(f"{c}:\\"))
        return Path(f"{letter}:\\", *parts)
    return Path(ABSENT_VOLUME, *parts)


class VolumeRootTest(unittest.TestCase):
    def test_mac_volumes_are_removable_or_network(self) -> None:
        self.assertEqual(volume_root("/Volumes/personal_folder/Photos/2025 Export/a.jpg"), "/Volumes/personal_folder")
        self.assertEqual(volume_root("/Volumes/T7/a.jpg"), "/Volumes/T7")
        self.assertIsNone(volume_root("/Users/me/Pictures/a.jpg"))
        self.assertIsNone(volume_root("/Volumes"))
        self.assertIsNone(volume_root(""))
        self.assertIsNone(volume_root(None))

    def test_windows_drives_other_than_the_system_drive_and_shares(self) -> None:
        with mock.patch.dict(os.environ, {"SystemDrive": "C:"}):
            self.assertIsNone(volume_root("C:\\Users\\me\\Pictures\\a.jpg"))
            self.assertIsNone(volume_root("c:\\Users\\me\\a.jpg"))
            self.assertEqual(volume_root("E:\\DCIM\\a.jpg"), "E:\\")
            self.assertEqual(volume_root("\\\\nas\\photos\\2025\\a.jpg"), "\\\\nas\\photos")

    def test_linux_mount_points_only_on_linux(self) -> None:
        with mock.patch.object(source_presence.sys, "platform", "linux"):
            self.assertEqual(volume_root("/media/me/SD/DCIM/a.jpg"), "/media/me/SD")
            self.assertEqual(volume_root("/run/media/me/SD/a.jpg"), "/run/media/me/SD")
            self.assertEqual(volume_root("/mnt/nas/a.jpg"), "/mnt/nas")
            self.assertIsNone(volume_root("/home/me/a.jpg"))
        with mock.patch.object(source_presence.sys, "platform", "darwin"):
            self.assertIsNone(volume_root("/mnt/nas/a.jpg"))

    def test_is_local_path(self) -> None:
        self.assertTrue(is_local_path("/Users/me/a.jpg"))
        self.assertFalse(is_local_path("/Volumes/NAS/a.jpg"))


class ProbeTest(unittest.TestCase):
    def setUp(self) -> None:
        source_presence.forget_stalls()
        self.addCleanup(source_presence.forget_stalls)
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def test_present_and_missing(self) -> None:
        there = self.root / "there.jpg"
        there.write_bytes(b"x")
        states = probe([str(there), str(self.root / "gone.jpg")])
        self.assertEqual(states[str(there)][0], "present")
        self.assertEqual(states[str(there)][1].st_size, 1)
        self.assertEqual(states[str(self.root / "gone.jpg")], ("missing", None))

    def test_a_file_on_a_volume_that_is_not_mounted_is_offline(self) -> None:
        path = f"{ABSENT_VOLUME}/Photos/a.jpg"
        self.assertEqual(probe([path])[path], ("offline", None))

    def test_a_share_that_stopped_answering_is_offline(self) -> None:
        real_stat = os.stat
        path = str(self.root / "on-share.jpg")

        def stat(target, *args, **kwargs):
            if str(target) == path:
                raise OSError(errno.ENOTCONN, "Socket is not connected", path)
            return real_stat(target, *args, **kwargs)

        with mock.patch.object(source_presence.os, "stat", stat):
            self.assertEqual(probe([path])[path], ("offline", None))

    def test_a_file_that_may_not_be_looked_for_is_not_missing(self) -> None:
        """A folder whose rights changed: its photos were called missing, and could be removed as such."""
        path = str(self.root / "kept.jpg")
        for code, state in ((errno.EACCES, "unknown"), (errno.EPERM, "unknown"), (errno.EINVAL, "unknown"), (errno.ENOENT, "missing"), (errno.ENOTDIR, "missing")):
            for there in (None, True):  # on the system disk, and on a volume that is there
                error = OSError(code, os.strerror(code), path)
                with self.subTest(code, there=there), mock.patch.object(source_presence, "volume_root", return_value=there and str(self.root)), \
                        mock.patch.object(source_presence.os, "stat", side_effect=error), mock.patch.object(source_presence.os.path, "isdir", return_value=True):
                    self.assertEqual(probe([path])[path], (state, None))

    def test_no_answer_in_time_is_unknown_and_the_volume_rests(self) -> None:
        blocked = f"{ABSENT_VOLUME}/blocked.jpg"
        other = f"{ABSENT_VOLUME}/other.jpg"
        local = self.root / "local.jpg"
        local.write_bytes(b"x")
        release = threading.Event()
        self.addCleanup(release.set)
        real_stat = os.stat

        def stat(target, *args, **kwargs):
            if str(target) == blocked:
                release.wait(10)
                raise OSError(errno.ENOENT, "gone", blocked)
            return real_stat(target, *args, **kwargs)

        with mock.patch.object(source_presence.os, "stat", stat):
            started = time.monotonic()
            states = probe([blocked, str(local)], budget=0.3)
            self.assertLess(time.monotonic() - started, 2.0)
            self.assertEqual(states[blocked], ("unknown", None))
            self.assertEqual(states[str(local)][0], "present")
            # The volume that didn't answer isn't asked again for a while: its
            # other files are unknown at once, never missing; others are asked.
            started = time.monotonic()
            again = probe([other, str(local)], budget=5)
            self.assertLess(time.monotonic() - started, 1.0)
            self.assertEqual(again[other], ("unknown", None))
            self.assertEqual(again[str(local)][0], "present")
        release.set()
        source_presence.forget_stalls()
        self.assertEqual(probe([other])[other], ("offline", None))

    def test_files_on_a_share_are_asked_in_parallel(self) -> None:
        paths = [f"/Volumes/afterframe-test-share/{index}.jpg" for index in range(32)]
        stat_of_a_file = os.stat(__file__)

        def slow_stat(target, *args, **kwargs):
            if str(target) in paths:
                time.sleep(0.05)
                return stat_of_a_file
            return os.lstat(target)

        with mock.patch.object(source_presence.os, "stat", slow_stat):
            started = time.monotonic()
            states = probe(paths, budget=5, workers=16)
            elapsed = time.monotonic() - started
        self.assertEqual({state for state, _ in states.values()}, {"present"})
        # One at a time this is 1.6 s; sixteen at a time about 0.1 s.
        self.assertLess(elapsed, 0.8)


class BrowseAndCheckSourcesTest(unittest.TestCase):
    def setUp(self) -> None:
        source_presence.forget_stalls()
        self.addCleanup(source_presence.forget_stalls)
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.catalog = ensure_catalog(Path(self.directory.name) / "presence.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        self.local = Path(self.directory.name) / "local.jpg"
        self.local.write_bytes(b"x")
        self.remote = absent_volume_path("Photos", "remote.jpg")
        for asset_id, path in (("image_local", self.local), ("image_remote", self.remote)):
            stat = path.stat() if path.exists() else None
            candidate = ImageCandidate(
                asset_id=asset_id, path=path, stem=path.stem, normalized_stem=path.stem, stem_key=path.stem,
                extension=".jpg", fingerprint=f"fp-{asset_id}", file_size=1,
                modified_time=iso_mtime(path, stat) if stat else "2026-01-01T00:00:00+00:00",
                capture_time="2026-01-01T00:00:00", rating=None, camera_make=None, camera_model=None,
                lens_model=None, software=None, iso=None, aperture=None, shutter_speed=None, focal_length=None,
                flash=None, white_balance=None, color_space=None, lens_specification=None,
                gps_latitude=None, gps_longitude=None, width=600, height=400,
            )
            upsert_image_asset(self.connection, candidate)
            upsert_registry(self.connection, MatchDecision(
                image_asset_id=asset_id, image_path=path, status="unmatched", score=0.0,
                raw_asset_id=None, feature_vector={},
            ))
        self.connection.commit()

    def run_cli(self, *argv: str):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
        return json.loads(out.getvalue())

    def test_browse_does_not_touch_the_originals(self) -> None:
        originals = {str(self.local), str(self.remote)}
        touched = []
        real_stat, real_lstat = os.stat, os.lstat

        def stat(target, *args, **kwargs):
            if str(target) in originals:
                touched.append(str(target))
            return real_stat(target, *args, **kwargs)

        def lstat(target, *args, **kwargs):
            if str(target) in originals:
                touched.append(str(target))
            return real_lstat(target, *args, **kwargs)

        with mock.patch("os.stat", stat), mock.patch("os.lstat", lstat):
            rows = {row["asset_id"]: row for row in self.run_cli("browse-images", "--status", "all")}
        self.assertEqual(touched, [])
        # The catalog's word, until a card in view asks.
        self.assertIs(rows["image_remote"]["exists_on_disk"], True)
        self.assertIs(rows["image_remote"]["source_changed"], False)
        self.assertIs(rows["image_local"]["source_local"], True)
        self.assertIs(rows["image_remote"]["source_local"], False)

    def test_check_sources_says_present_missing_and_offline(self) -> None:
        states = self.run_cli("check-sources", "--asset-ids", json.dumps(["image_local", "image_remote", "image_nope"]))
        self.assertEqual(set(states), {"image_local", "image_remote"})
        stored = self.connection.execute("SELECT modified_time FROM assets WHERE asset_id = 'image_local'").fetchone()[0]
        self.assertEqual(states["image_local"], {
            "image_path": str(self.local), "state": "present", "source_changed": False,
            # What it was compared with, so the grid can tell when a repair has caught up.
            "catalog_modified_time": stored,
        })
        self.assertEqual(states["image_remote"]["state"], "offline")

        self.local.write_bytes(b"changed")
        states = self.run_cli("check-sources", "--asset-ids", json.dumps(["image_local"]))
        self.assertEqual(states["image_local"]["state"], "present")
        self.assertIs(states["image_local"]["source_changed"], True)

        self.local.unlink()
        states = self.run_cli("check-sources", "--asset-ids", json.dumps(["image_local"]))
        self.assertEqual(states["image_local"]["state"], "missing")
        self.assertIs(states["image_local"]["source_changed"], False)

    def test_check_sources_is_read_only(self) -> None:
        self.local.unlink()
        self.run_cli("check-sources", "--asset-ids", json.dumps(["image_local", "image_remote"]))
        flags = dict(self.connection.execute("SELECT asset_id, exists_on_disk FROM assets").fetchall())
        self.assertEqual(flags, {"image_local": 1, "image_remote": 1})


if __name__ == "__main__":
    unittest.main()
