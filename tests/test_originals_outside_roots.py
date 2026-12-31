"""The originals the app may show though no folder on the import's list holds
them (catalog-roots --references): after a restart it knows of a photo that
was linked again somewhere else from here alone."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, init_db, originals_outside_roots, upsert_catalog_root
from media_workspace.db.folders import locate_folder
from media_workspace.db.maintenance import relink_asset, remove_photos
from media_workspace.db.transfer import relink_moved
from media_workspace.metadata import quick_fingerprint
from test_folder_lifecycle import add_photo


class OriginalsOutsideRootsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.db = connect(self.catalog.db_path)
        self.addCleanup(self.db.close)
        init_db(self.db)
        self.shoot = self.root / "Library" / "shoot"
        self.ids = {name: add_photo(self.db, self.shoot / f"{name}.jpg") for name in ("a", "b", "c")}
        # They hold the same bytes; a relink compares them with the record's.
        self.db.execute("UPDATE assets SET fingerprint = ?", (quick_fingerprint(self.shoot / "a.jpg", mode="head-tail"),))
        upsert_catalog_root(self.db, "image", self.root / "Library")

    def moved(self, name: str, folder: str) -> Path:
        target = self.root / folder / f"{name}.jpg"
        target.parent.mkdir(parents=True, exist_ok=True)
        return (self.shoot / f"{name}.jpg").rename(target)

    def relink(self, name: str, path: Path) -> None:
        self.assertEqual(relink_asset(self.db, self.ids[name], path)["status"], "relinked")

    def outside(self) -> list[Path]:
        return sorted(Path(path) for path in originals_outside_roots(self.db))

    def test_photos_under_a_root_are_not_listed_however_deep(self) -> None:
        self.assertEqual(self.outside(), [])
        self.relink("a", self.moved("a", "Library/2026/12/day"))
        self.assertEqual(self.outside(), [])

    def test_one_linked_again_elsewhere_is_listed_as_a_file(self) -> None:
        file = self.moved("a", "Archive")
        self.relink("a", file)
        self.assertEqual(self.outside(), [file])

    def test_a_folder_whose_name_only_begins_like_a_roots_holds_none(self) -> None:
        file = self.moved("a", "Library-old")
        self.relink("a", file)
        self.assertEqual(self.outside(), [file])

    def test_a_drive_imported_whole_has_its_photos_listed(self) -> None:
        self.db.execute("DELETE FROM catalog_roots")
        upsert_catalog_root(self.db, "image", Path(self.root.anchor))
        self.assertEqual(self.outside(), [self.shoot / f"{name}.jpg" for name in ("a", "b", "c")])

    def test_a_file_that_is_a_root_itself_is_not_listed_twice(self) -> None:
        file = self.moved("a", "One")
        self.relink("a", file)
        upsert_catalog_root(self.db, "image", file)
        self.assertEqual(self.outside(), [])

    def test_located_and_moved_ones_are_listed_removed_ones_no_longer(self) -> None:
        file = self.moved("a", "Taken")
        self.assertEqual(relink_moved(self.db, [{"asset_id": self.ids["a"], "new_path": str(file)}])["relinked"], 1)
        self.shoot.rename(self.root / "Located")
        self.assertEqual(locate_folder(self.db, self.shoot, self.root / "Located")["relinked"], 2)
        located = [self.root / "Located" / f"{name}.jpg" for name in ("b", "c")]
        self.assertEqual(self.outside(), [*located, file])
        remove_photos(self.db, self.catalog.root, [self.ids["b"]])
        self.assertEqual(self.outside(), [located[1], file])

    def test_the_command_gives_them_only_when_asked_and_registers_nothing(self) -> None:
        file = self.moved("a", "Archive")
        self.relink("a", file)

        def answer(*flags: str) -> list[dict]:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(cli.main(["catalog-roots", "--catalog", str(self.catalog.root), *flags]), 0)
            return json.loads(out.getvalue())

        roots = answer()
        self.assertEqual([row["path"] for row in roots], [str(self.root / "Library")])
        self.assertEqual(answer("--references"), [*roots, {"path": str(file), "exact": True}])
        self.assertEqual(answer(), roots)


if __name__ == "__main__":
    unittest.main()
