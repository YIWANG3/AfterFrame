"""Importing from a network drive. The walk tells files from folders by the
listing, not a stat a file (each a round trip over SMB: 22,000 photos spent
four minutes at 0%). A file the folder lists but that can't be read (no
permission, or a name the drive lists and won't open) is left out and named
in the result; the rest of the import goes on."""
from __future__ import annotations

import errno
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import reverse_lookup
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, init_db, set_catalog_path
from media_workspace.reverse_lookup import ImportSourceUnavailable, iter_image_files, new_skip_counts, resolve_image_batch


def jpeg(path: Path, colour=(120, 90, 60)) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (64, 48), colour).save(path, quality=90)
    return path


class WalkTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve() / "Photos"
        elsewhere = self.root.parent / "Elsewhere"
        # The walk only lists: what the files hold doesn't matter.
        for path in [self.root / name for name in (
            "b.jpg", "a.JPG", "Trip/2024/c.heic", "Trip/d.mov", ".hidden.jpg", ".cache/e.jpg",
            "._a.JPG", ".Trashes/old.jpg", "notes.docx", "a.xmp",
        )] + [elsewhere / "linked-in-folder.jpg", elsewhere / "linked-file.jpg"]:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"x")
        (self.root / "Linked folder").symlink_to(elsewhere, target_is_directory=True)
        (self.root / "f.jpg").symlink_to(elsewhere / "linked-file.jpg")
        (self.root / "gone.jpg").symlink_to(elsewhere / "missing.jpg")

    def test_walk_takes_what_rglob_took_in_the_same_order(self):
        skipped = new_skip_counts()
        found = list(iter_image_files([self.root], skipped))
        # Hidden files count; AppleDouble and volume folders don't; a
        # symlinked file counts, a symlinked folder isn't walked into, a
        # dangling link is no file. In the order sorted() puts paths in, as
        # rglob's was: case-blind on Windows ("Trip" after "f.jpg").
        taken = [".cache/e.jpg", ".hidden.jpg", "Trip/2024/c.heic", "Trip/d.mov", "a.JPG", "b.jpg", "f.jpg"]
        self.assertEqual(found, sorted(self.root / name for name in taken))
        self.assertEqual(dict(skipped["unsupported"]), {".docx": 1})
        self.assertEqual(dict(skipped["companion"]), {".xmp": 1})

    def test_walk_does_not_stat_each_file(self):
        # Spied on in os, not on Path: from Python 3.14 Path.is_file() asks
        # os.path.isfile and Path.resolve() os.path.realpath, neither through
        # Path.stat, but both end in os.stat / os.lstat as Path.stat does.
        asked: list[Path] = []

        def spy(real):
            def stat(path, *args, **kwargs):
                if not isinstance(path, int):
                    asked.append(Path(os.fsdecode(path)))
                return real(path, *args, **kwargs)
            return stat

        with mock.patch.object(os, "stat", spy(os.stat)), mock.patch.object(os, "lstat", spy(os.lstat)):
            found = list(iter_image_files([self.root]))
        self.assertEqual(len(found), 7)
        # The folder itself is asked (resolving it, and whether it is a
        # file), and so may be the folders above it; nothing in it is.
        self.assertIn(self.root, asked)
        self.assertEqual([path for path in asked if self.root in path.parents], [])

    @unittest.skipIf(sys.platform == "win32" or os.geteuid() == 0, "permissions")
    def test_a_folder_that_cannot_be_listed_is_passed_over(self):
        locked = self.root / "Trip"
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o755)
        found = [path.name for path in iter_image_files([self.root])]
        self.assertNotIn("c.heic", found)
        self.assertIn("b.jpg", found)


class UnreadableFileTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name).resolve()
        self.catalog = ensure_catalog(root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)
        self.folder = root / "2009 Export"
        self.photos = [jpeg(self.folder / f"IMG_{index}.jpg", (40 * index, 90, 60)) for index in range(3)]

    def indexed(self) -> list[str]:
        return sorted(Path(row["path"]).name for row in self.connection.execute("SELECT path FROM asset_files"))

    def test_an_unreadable_file_is_left_out_and_named(self):
        real = reverse_lookup.extract_image_candidate

        def read(path, *args, **kwargs):
            if Path(path).name == "IMG_1.jpg":
                raise FileNotFoundError(2, "No such file or directory", str(path))
            return real(path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "extract_image_candidate", read):
            result = resolve_image_batch(self.connection, [self.folder], refresh=True)
        self.assertEqual(result["unreadable"], {"count": 1, "paths": [str(self.photos[1])]})
        self.assertEqual(result["processed"], 3)
        self.assertEqual(result["newly_added"], 2)
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_2.jpg"])

    def test_what_a_file_wrote_before_it_failed_is_undone(self):
        # The first file starts inside the transaction the folder's root row
        # opened (a savepoint is rolled back); the next, after the commit
        # that followed the first, in none (its own writes are).
        for failing, began_in_transaction, kept in (
            ("IMG_0.jpg", True, ["IMG_1.jpg", "IMG_2.jpg"]),
            ("IMG_1.jpg", False, ["IMG_0.jpg", "IMG_2.jpg"]),
        ):
            with self.subTest(failing=failing):
                self.setUp()
                self.assert_undone(failing, began_in_transaction, kept)

    def assert_undone(self, failing: str, began_in_transaction: bool, kept: list[str]):
        real_match, real_index = reverse_lookup._match_image, reverse_lookup._index_file
        assets = lambda: self.connection.execute("SELECT count(*) FROM assets").fetchone()[0]  # noqa: E731
        began: list[bool] = []
        written_before_failing: list[int] = []

        def index(connection, path, *args, **kwargs):
            if path.name == failing:
                began.append(connection.in_transaction)
            return real_index(connection, path, *args, **kwargs)

        def match(connection, export, *args, **kwargs):
            if export.path.name == failing:
                # Its asset row is written by now.
                written_before_failing.append(assets())
                raise PermissionError(13, "Permission denied", str(export.path))
            return real_match(connection, export, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "_match_image", match), mock.patch.object(reverse_lookup, "_index_file", index):
            result = resolve_image_batch(self.connection, [self.folder], refresh=True)
        self.assertEqual(began, [began_in_transaction])
        self.assertEqual(written_before_failing, [self.photos.index(self.folder / failing) + 1])
        self.assertEqual(result["unreadable"]["count"], 1)
        self.assertEqual(self.indexed(), kept)
        self.assertEqual(assets(), 2)
        # The folder's root row, written before the first file, is kept.
        self.assertEqual(self.connection.execute("SELECT count(*) FROM catalog_roots").fetchone()[0], 1)

    def test_a_folder_that_went_away_still_ends_the_import(self):
        real = reverse_lookup.extract_image_candidate

        def read(path, *args, **kwargs):
            if Path(path).name == "IMG_1.jpg":
                # The drive was unmounted part way through.
                shutil.rmtree(self.folder)
                raise FileNotFoundError(2, "No such file or directory", str(path))
            return real(path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "extract_image_candidate", read):
            with self.assertRaises(ImportSourceUnavailable) as raised:
                resolve_image_batch(self.connection, [self.folder], refresh=True)
        # Named by its folder, which the app says isn't connected (#518).
        self.assertEqual(raised.exception.path, str(self.folder))
        self.assertIsInstance(raised.exception.__cause__, FileNotFoundError)

    @unittest.skipIf(sys.platform == "win32", "os.path.exists doesn't go through os.stat on Windows (nt._path_exists)")
    def test_a_drive_that_dropped_off_the_network_still_ends_the_import(self):
        # A dropped SMB mount answers every stat, the folder's too, with
        # "Socket is not connected" (ENOTCONN), where an unmounted one says
        # the folder is gone.
        real_read, real_stat = reverse_lookup.extract_image_candidate, os.stat
        dropped = []

        def read(path, *args, **kwargs):
            if Path(path).name == "IMG_1.jpg":
                dropped.append(True)
            if dropped:
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real_read(path, *args, **kwargs)

        def stat(path, *args, **kwargs):
            if dropped and str(path).startswith(str(self.folder)):
                raise OSError(errno.ENOTCONN, "Socket is not connected", str(path))
            return real_stat(path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "extract_image_candidate", read), mock.patch.object(os, "stat", stat):
            with self.assertRaises(ImportSourceUnavailable) as raised:
                resolve_image_batch(self.connection, [self.folder], refresh=True)
        self.assertEqual(raised.exception.path, str(self.folder))
        self.assertEqual(raised.exception.__cause__.errno, errno.ENOTCONN)
        self.assertEqual(raised.exception.__cause__.filename, str(self.photos[1]))

    def test_another_process_writing_mid_file_does_not_fail_the_import(self):
        # The resident sidecar writes while an import reads a file (cancel-job
        # sets cancel_requested). Had the import opened a transaction before
        # its first write, its snapshot would be stale by then, and in WAL
        # mode the write fails at once with "database is locked", busy
        # timeout or not: a cancelled import ended up failed (e2e/64).
        other = connect(self.catalog.db_path)
        self.addCleanup(other.close)
        real = reverse_lookup._previous_asset_signature
        wrote: list[str] = []

        def signature(connection, path, *args, **kwargs):
            # Between the import's first read of a file and its first write,
            # after the commit that followed the file before it (without a
            # batch callback the import commits every file), so the import
            # holds no lock and the other write goes through.
            if Path(path).name == "IMG_1.jpg" and not wrote:
                other.execute("INSERT INTO app_settings (setting_key, value_json) VALUES ('probe', '1')")
                other.commit()
                wrote.append(Path(path).name)
            return real(connection, path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "_previous_asset_signature", signature):
            result = resolve_image_batch(self.connection, [self.folder], refresh=True)
        self.assertEqual(wrote, ["IMG_1.jpg"])
        self.assertEqual(result["newly_added"], 3)
        self.assertEqual(self.indexed(), ["IMG_0.jpg", "IMG_1.jpg", "IMG_2.jpg"])

    def test_the_paths_named_are_capped_and_the_count_is_not(self):
        for index in range(3, 25):
            jpeg(self.folder / f"IMG_{index}.jpg", (index, 90, 60))

        def read(path, *args, **kwargs):
            raise PermissionError(13, "Permission denied", str(path))

        with mock.patch.object(reverse_lookup, "extract_image_candidate", read):
            result = resolve_image_batch(self.connection, [self.folder], refresh=True)
        self.assertEqual(result["unreadable"]["count"], 25)
        self.assertEqual(len(result["unreadable"]["paths"]), reverse_lookup.UNREADABLE_LISTED)
        self.assertEqual(result["newly_added"], 0)


if __name__ == "__main__":
    unittest.main()
