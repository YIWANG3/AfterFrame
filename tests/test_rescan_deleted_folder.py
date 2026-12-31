"""Going over the library's own folders again (#789).

Add RAW Sources and Run Import take every folder ever imported along. One the
user had removed from the library and deleted was still on that list, so each
of them ended with "Import partially completed"; and as they counted as
imports the user asked for, photos taken out of the library came back."""
from __future__ import annotations

import io
import json
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.cli import main
from media_workspace.db import (
    connect,
    create_job,
    delete_image_asset_from_catalog,
    forget_image_roots,
    get_job,
    init_db,
    set_catalog_path,
    upsert_catalog_root,
)
from media_workspace.jobs.import_job import run_import_job


def jpeg(path: Path, colour) -> Path:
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
        self.trip = self.base / "Trip"
        self.test = self.base / "P3 Color Test"
        self.raws = self.base / "RAWs"
        self.raws.mkdir()
        for index in range(3):
            jpeg(self.trip / f"trip-{index}.jpg", (70 * index, 90, 60))
        jpeg(self.test / "p3.jpg", (10, 200, 90))
        for folder in (self.trip, self.test):
            self.run_import(images=[folder])

    def run_import(self, *, raws=(), images=(), rescan=None) -> dict:
        job_id = create_job(self.connection, "import", {})["job_id"]
        run_import_job(
            self.connection, self.catalog.root, job_id, raw_dirs=list(raws), image_dirs=list(images),
            generate_hd=False, analyze_colors=False, rescan=rescan,
        )
        return get_job(self.connection, job_id)

    def roots(self) -> list[str]:
        return sorted(Path(row["path"]).name for row in self.connection.execute(
            "SELECT path FROM catalog_roots WHERE root_type = 'image'"
        ))

    def photos(self) -> list[str]:
        return sorted(Path(row["canonical_path"]).name for row in self.connection.execute(
            "SELECT canonical_path FROM assets"
        ))

    def remove(self, *names: str) -> None:
        for row in self.connection.execute("SELECT asset_id, canonical_path FROM assets").fetchall():
            if Path(row["canonical_path"]).name in names:
                delete_image_asset_from_catalog(self.connection, self.catalog.root, row["asset_id"])


class RescanTest(Base):
    def test_a_deleted_folder_is_passed_over(self):
        shutil.rmtree(self.test)
        for rescan in ("images", "all"):
            job = self.run_import(raws=[self.raws], images=[self.test, self.trip], rescan=rescan)
            self.assertEqual(job["status"], "succeeded")
            self.assertNotIn("failed_sources", job["result"])
            self.assertNotIn("partial", job["result"])

    def test_nothing_left_to_go_over_is_no_failure(self):
        shutil.rmtree(self.test)
        job = self.run_import(images=[self.test], rescan="all")
        self.assertEqual(job["status"], "succeeded")
        self.assertNotIn("failed_sources", job["result"])

    def test_a_deleted_raw_folder_is_reported_only_where_it_was_picked(self):
        self.raws.rmdir()
        job = self.run_import(raws=[self.raws], images=[self.trip], rescan="images")
        self.assertEqual(job["result"]["failed_sources"], [str(self.raws)])
        job = self.run_import(raws=[self.raws], images=[self.trip], rescan="all")
        self.assertNotIn("failed_sources", job["result"])

    def test_a_folder_on_a_drive_that_is_not_connected_is_still_reported(self):
        shutil.rmtree(self.test)
        with mock.patch.object(source_presence, "volume_root", return_value=str(self.base / "Not plugged in")):
            job = self.run_import(images=[self.test, self.trip], rescan="all")
        self.assertEqual(job["result"]["failed_sources"], [str(self.test)])
        self.assertTrue(job["result"]["partial"])

    def test_a_folder_the_user_picked_is_still_reported(self):
        shutil.rmtree(self.test)
        job = self.run_import(images=[self.test, self.trip])
        self.assertEqual(job["result"]["failed_sources"], [str(self.test)])

    def test_a_photo_taken_out_of_the_library_stays_out(self):
        self.remove("trip-1.jpg")
        self.run_import(raws=[self.raws], images=[self.trip], rescan="images")
        self.assertEqual(self.photos(), ["p3.jpg", "trip-0.jpg", "trip-2.jpg"])
        # Importing the folder is how the user asks for it back.
        self.run_import(images=[self.trip])
        self.assertEqual(self.photos(), ["p3.jpg", "trip-0.jpg", "trip-1.jpg", "trip-2.jpg"])

    def test_a_new_photo_still_comes_in(self):
        jpeg(self.trip / "trip-new.jpg", (5, 5, 250))
        self.run_import(images=[self.trip], rescan="all")
        self.assertIn("trip-new.jpg", self.photos())


class GoneTest(unittest.TestCase):
    def test_deleted_is_gone_and_a_missing_volume_is_not(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertFalse(source_presence.folder_is_gone(directory))
            self.assertTrue(source_presence.folder_is_gone(os.path.join(directory, "deleted")))
        if os.name != "nt":
            # The folder imported was the drive itself, or one on it.
            for path in ("/Volumes/AF not here", "/Volumes/AF not here/Trip"):
                self.assertFalse(source_presence.folder_is_gone(path))

    def test_a_folder_that_may_not_be_read_is_not_gone(self):
        with mock.patch.object(source_presence.os, "stat", side_effect=PermissionError(13, "no")):
            self.assertFalse(source_presence.folder_is_gone("/photos"))


class ForgetTest(Base):
    def test_a_removed_folder_leaves_the_list(self):
        self.remove("p3.jpg")
        with redirect_stdout(io.StringIO()) as out:
            main(["--catalog", str(self.catalog.root), "forget-roots", "--path", str(self.test)])
        self.assertEqual(json.loads(out.getvalue()), {"forgotten": 1})
        self.assertEqual(self.roots(), ["Trip"])

    def test_folders_inside_the_removed_one_go_with_it(self):
        self.remove("p3.jpg", "trip-0.jpg", "trip-1.jpg", "trip-2.jpg")
        forget_image_roots(self.connection, [str(self.base)])
        self.assertEqual(self.roots(), [])

    def test_a_folder_that_still_holds_something_stays(self):
        self.remove("trip-0.jpg", "trip-1.jpg")
        self.assertEqual(forget_image_roots(self.connection, [str(self.trip)]), 0)
        self.assertEqual(self.roots(), ["P3 Color Test", "Trip"])

    def test_a_folder_with_a_name_that_only_begins_the_same_stays(self):
        near = self.base / "P3 Color Test 2"
        near.mkdir()
        upsert_catalog_root(self.connection, "image", near)
        self.remove("p3.jpg")
        self.assertEqual(forget_image_roots(self.connection, [str(self.test)]), 1)
        self.assertEqual(self.roots(), ["P3 Color Test 2", "Trip"])

    def test_raw_sources_stay(self):
        upsert_catalog_root(self.connection, "raw", self.raws)
        forget_image_roots(self.connection, [str(self.raws)])
        self.assertEqual(self.connection.execute(
            "SELECT count(*) FROM catalog_roots WHERE root_type = 'raw'"
        ).fetchone()[0], 1)

    def test_nothing_is_forgotten_while_an_import_runs(self):
        self.remove("p3.jpg")
        create_job(self.connection, "import", {}, status="running")
        self.assertEqual(forget_image_roots(self.connection, [str(self.test)]), 0)


if __name__ == "__main__":
    unittest.main()
