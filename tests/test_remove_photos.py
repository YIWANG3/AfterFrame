"""What is taken out of the catalog is what somebody agreed to
(db/maintenance.py remove_photos, remove_missing): a question may have been
open for long, and a drive slow to say what is on it."""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest import mock

from media_workspace import cli, source_presence
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    connect,
    init_db,
    raw_pairs,
    relink_asset,
    remove_missing,
    remove_photos,
    set_asset_flag,
    set_catalog_path,
    verify_assets,
)
from media_workspace.reverse_lookup import resolve_image_batch

RAW = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw"


class RemovePhotosTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.db = connect(self.catalog.db_path)
        self.addCleanup(self.db.close)
        init_db(self.db)
        set_catalog_path(self.db, self.catalog.root)

    def photo(self, name: str, folder: str = "Shoot") -> tuple[str, Path]:
        path = self.root / folder / name
        path.parent.mkdir(exist_ok=True)
        shutil.copyfile(RAW / f"luna-morning{path.suffix.lower()}", path)
        with path.open("ab") as file:
            file.write(name.encode())  # each its own content
        resolve_image_batch(self.db, [path])
        return self.id_of(path), path

    def pair(self) -> tuple[str, Path, str, Path]:
        raw_id, raw = self.photo("DSC_0001.dng")
        return *self.photo("DSC_0001.jpg"), raw_id, raw

    def id_of(self, path: Path) -> str:
        return self.db.execute("SELECT asset_id FROM assets WHERE canonical_path = ?", (str(path),)).fetchone()[0]

    def there(self) -> set[str]:
        return {row[0] for row in self.db.execute("SELECT asset_id FROM assets")}

    def remove(self, asset_ids: list[str], **meant) -> tuple[set[str], list[str]]:
        answer = remove_photos(self.db, self.catalog.root, asset_ids, **meant)
        self.assertFalse(self.db.in_transaction)
        return {record["asset_id"] for record in answer["removed"]}, answer["kept"]

    def while_the_disk_answers(self, then: Callable[[], object]):
        """Something is done after the files were looked for, and before what was found is known."""
        looked = source_presence.verify_all

        def slow(paths, **kwargs):
            states = looked(paths, **kwargs)
            then()
            return states
        return mock.patch("media_workspace.db.maintenance.verify_all", slow)

    def elsewhere(self, asset_id: str, path: Path, to: str) -> None:
        moved = self.root / to
        moved.parent.mkdir(exist_ok=True)
        path.rename(moved)
        other = connect(self.catalog.db_path)
        try:
            self.assertEqual(relink_asset(other, asset_id, moved)["status"], "relinked")
        finally:
            other.close()

    def test_a_photo_that_is_kept_after_all_stays(self) -> None:
        a, b, c = (self.photo(f"{name}.jpg")[0] for name in "abc")
        for asset_id in (a, b):
            set_asset_flag(self.db, [asset_id], "reject")
        set_asset_flag(self.db, [a], "none")
        self.assertEqual(self.remove([a, b, c], only="rejected"), ({b}, [a, c]))
        self.assertEqual(self.there(), {a, c})
        # One that left meanwhile is nobody's any more.
        self.assertEqual(self.remove([b, c]), ({c}, []))

    def test_a_pair_goes_as_a_whole_and_only_if_it_is_the_one_that_was_meant(self) -> None:
        jpg, jpg_path, raw, raw_path = self.pair()
        both = {jpg: [str(jpg_path), str(raw_path)]}
        for files in ({jpg: [str(jpg_path)]}, {jpg: [str(jpg_path), str(raw_path), "/else.jpg"]}, {}):
            self.assertEqual(self.remove([jpg], files=files), (set(), [jpg]), files)
        raw_pairs.set_mode(self.db, "separate")
        self.assertEqual(self.remove([jpg], files=both), (set(), [jpg]))
        raw_pairs.set_mode(self.db, "merge")
        self.assertEqual(self.remove([jpg, raw], files=both), ({jpg, raw}, []))

    def test_only_a_photo_with_no_file_left_is_missing(self) -> None:
        jpg, jpg_path, raw, raw_path = self.pair()
        jpg_path.unlink()
        checked = verify_assets(self.db, asset_ids=[jpg], patient=True)
        self.assertEqual((checked["missing_ids"], checked["unsure_ids"]), ([], []))
        self.assertEqual(remove_missing(self.db, self.catalog.root, [jpg]), {"removed": [], "kept": [jpg], "unsure": []})
        # The RAW is on a drive that isn't connected, or doesn't answer.
        for state in ("offline", "unknown"):
            answer = {str(jpg_path): ("missing", None), str(raw_path): (state, None)}
            with mock.patch("media_workspace.db.maintenance.verify_all", return_value=answer):
                checked = verify_assets(self.db, asset_ids=[jpg], patient=True)
                self.assertEqual((checked["missing_ids"], checked["unsure_ids"]), ([], [jpg]))
                self.assertEqual(remove_missing(self.db, self.catalog.root, [jpg]), {"removed": [], "kept": [jpg], "unsure": [jpg]})
        self.assertEqual(self.there(), {jpg, raw})
        raw_path.unlink()
        self.assertEqual(verify_assets(self.db, asset_ids=[jpg], patient=True)["missing_ids"], [jpg])
        self.assertEqual({record["asset_id"] for record in remove_missing(self.db, self.catalog.root, [jpg])["removed"]}, {jpg, raw})
        self.assertEqual(self.there(), set())

    @unittest.skipIf(os.name == "nt" or os.geteuid() == 0, "needs a folder that may not be read")
    def test_a_folder_that_may_not_be_read_loses_nothing(self) -> None:
        photo, path = self.photo("a.jpg")
        jpg, *_ = self.pair()
        self.addCleanup(path.parent.chmod, 0o700)
        path.parent.chmod(0)
        checked = verify_assets(self.db, asset_ids=[photo, jpg], patient=True)
        self.assertEqual((checked["missing"], checked["unchecked"], checked["missing_ids"], checked["unsure_ids"]), (0, 3, [], [photo, jpg]))
        self.assertEqual(remove_missing(self.db, self.catalog.root, [photo, jpg]), {"removed": [], "kept": [photo, jpg], "unsure": [photo, jpg]})
        self.assertEqual(len(self.there()), 3)

    def test_the_last_look_has_to_find_it_gone_too(self) -> None:
        photo, path = self.photo("a.jpg")
        path.unlink()
        for state in ("offline", "unknown"):
            with mock.patch("media_workspace.db.maintenance.probe", return_value={str(path): (state, None)}):
                self.assertEqual(remove_missing(self.db, self.catalog.root, [photo]), {"removed": [], "kept": [photo], "unsure": [photo]})
        self.assertEqual(remove_missing(self.db, self.catalog.root, [photo])["kept"], [])

    def test_a_raw_that_was_asked_about_before_its_jpg_came_stays_with_it(self) -> None:
        for gone in (False, True):
            with self.subTest(gone=gone):
                raw, raw_path = self.photo(f"RAW_{gone}.dng")
                set_asset_flag(self.db, [raw], "reject")
                agreed = {raw: [str(raw_path)]}
                self.assertEqual(list(raw_pairs.files_of(self.db, [raw])), [raw])
                jpg, _ = self.photo(f"RAW_{gone}.jpg")
                self.assertEqual(raw_pairs.files_of(self.db, [raw]), {})
                if gone:
                    raw_path.unlink()
                    self.assertEqual(remove_missing(self.db, self.catalog.root, [raw]), {"removed": [], "kept": [raw], "unsure": []})
                self.assertEqual(self.remove([raw], only="rejected", files=agreed), (set(), [raw]))
                self.assertEqual(self.remove([raw]), (set(), [raw]))
                raw_pairs.set_mode(self.db, "separate")
                self.assertEqual(self.remove([raw], only="rejected", files=agreed), ({raw}, []))
                raw_pairs.set_mode(self.db, "merge")
                self.assertIn(jpg, self.there())

    def test_a_photo_that_is_found_while_it_is_looked_for_stays(self) -> None:
        for found in ("by an import", "by hand", "in its place"):
            for remove in (False, True):
                with self.subTest(found, remove=remove):
                    asset_id, path = self.photo(f"{found} {remove}.jpg")
                    content = path.read_bytes()
                    aside, moved = self.root / f"aside {found} {remove}.jpg", self.root / f"{found} {remove}.jpg"
                    path.rename(aside)

                    def then(asset_id=asset_id, path=path, aside=aside, moved=moved, found=found, content=content) -> None:
                        if found == "in its place":
                            path.write_bytes(content)
                        elif found == "by hand":
                            self.elsewhere(asset_id, aside, moved.name)
                        else:
                            aside.rename(moved)
                            other = connect(self.catalog.db_path)
                            resolve_image_batch(other, [moved])
                            other.close()

                    with self.while_the_disk_answers(then):
                        if remove:
                            self.assertEqual(remove_missing(self.db, self.catalog.root, [asset_id])["kept"], [asset_id])
                        else:
                            checked = verify_assets(self.db, asset_ids=[asset_id], patient=True)
                            # That it is back in its place, only a new look can tell.
                            self.assertEqual(checked["missing_ids"], [asset_id] if found == "in its place" else [])
                    self.assertIn(asset_id, self.there())
                    if found != "in its place":
                        self.assertEqual(self.db.execute("SELECT canonical_path, exists_on_disk FROM assets WHERE asset_id = ?", (asset_id,)).fetchone()[:], (str(moved), 1))

    def test_what_the_app_asks(self) -> None:
        def run(*argv: str):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
            return json.loads(out.getvalue())

        jpg, jpg_path, raw, raw_path = self.pair()
        files = [{"asset_id": jpg, "path": str(jpg_path), "raw": False}, {"asset_id": raw, "path": str(raw_path), "raw": True}]
        self.assertEqual(run("photo-files", "--asset-id", jpg, "--asset-id", "gone"), {jpg: {"files": files, "rejected": False}})
        self.assertEqual(run("delete-image-assets", "--asset-id", jpg, "--only-rejected"), {"removed": [], "kept": [jpg], "unsure": []})
        self.assertEqual(run("remove-missing-assets", "--asset-id", jpg), {"removed": [], "kept": [jpg], "unsure": []})
        run("set-asset-flag", "--asset-id", jpg, "--flag", "reject")
        self.assertTrue(run("photo-files", "--asset-id", jpg)[jpg]["rejected"])
        agreed = json.dumps({jpg: [str(jpg_path), str(raw_path)]})
        answer = run("delete-image-assets", "--asset-id", jpg, "--only-rejected", "--files", agreed)
        self.assertEqual(([record["asset_id"] for record in answer["removed"]], answer["kept"]), ([jpg, raw], []))


if __name__ == "__main__":
    unittest.main()
