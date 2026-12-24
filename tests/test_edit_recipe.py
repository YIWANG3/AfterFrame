"""The recipe a saved edit is kept with (db/edit_recipes.py): stored with the
output when it is registered or written over, read again, kept when its
original leaves the library, and what the catalog does by it."""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    connect,
    delete_image_asset_from_catalog,
    get_edit_recipe,
    get_resource_set_for_asset,
    init_db,
    relink_asset,
    repair_resource_sets,
    resource_sets,
    set_catalog_path,
    verify_assets,
)
from media_workspace.db import edit_recipes as recipes
from media_workspace.derived import register_image_file
from media_workspace.metadata import quick_fingerprint
from media_workspace.preview_service import PreviewService
from media_workspace.reverse_lookup import index_raw_file, iter_image_files, resolve_image_batch
from media_workspace.scanner import iter_candidate_paths
from media_workspace.watched import changed_media, refresh_overwritten, scan_new_media

DNG = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "luna-morning.dng"
RED, GREEN, BLUE = (200, 20, 20), (20, 200, 20), (20, 20, 200)
WEEK = 7 * 24 * 3600


class Stopped(BaseException):
    """The process, in the middle of a command: no `except Exception` sees it."""


class EditRecipeCase(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name).resolve()
        self.catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(self.catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, self.catalog.root)

    # ── helpers ──
    def photo(self, name: str, color=RED, size=(60, 40)) -> Path:
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        before = path.stat().st_mtime_ns if path.exists() else 0
        Image.new("RGB", size, color).save(path)
        if before:  # the same tick on a coarse clock: a write is a later time
            os.utime(path, ns=(before + 1_000_000_000, before + 1_000_000_000))
        return path

    def original(self, name: str = "shot.jpg") -> str:
        return register_image_file(self.connection, self.catalog, self.photo(name))["asset_id"]

    def recipe(self, output: Path, source_id: str | None, path: str | Path = "/Volumes/CARD/shot.jpg", **changes) -> dict:
        """As shared/editRecipe.mjs makes one of a file just written, in what is read of it here."""
        stat = output.stat()
        return {
            "kind": "afterframe.edit-recipe",
            "v": 1,
            "doc": {"schema": "afterframe.edit", "sources": {"s1": {"assetId": source_id, "path": str(path)}}, "text": "长安街"},
            "file": {"slice": None, "fingerprint": {"size": stat.st_size, "mtimeMs": stat.st_mtime_ns // 1_000_000, "quick": None}},
            "assets": [],
            **changes,
        }

    def handed_over(self, recipe: dict | str) -> Path:
        """In a file, as JSON.stringify writes it."""
        file = self.root / "recipe.json"
        text = recipe if isinstance(recipe, str) else json.dumps(recipe, ensure_ascii=False, separators=(",", ":"))
        file.write_bytes(text.encode("utf-8"))
        return file

    def saved(self, output: Path, origin: Path | None, recipe: dict | str) -> dict:
        return register_image_file(self.connection, self.catalog, output, origin_path=origin, edit_recipe_file=self.handed_over(recipe))

    def edited(self, name: str = "shot_edited.jpg", origin: str = "shot.jpg", **changes) -> tuple[str, str, Path]:
        """An original and an output with a recipe: their ids and the output's file."""
        source_id = self.original(origin)
        output = self.photo(name, GREEN)
        answer = self.saved(output, self.root / origin, self.recipe(output, source_id, **changes))
        self.assertEqual(answer["edit_recipe"], {"stored": True})
        return source_id, answer["asset_id"], output

    def rows(self) -> list[tuple[str, str]]:
        """(output, original) of every recipe's row."""
        return [
            (row["parent_asset_id"], row["child_asset_id"])
            for row in self.connection.execute(
                "SELECT parent_asset_id, child_asset_id FROM asset_links WHERE relation_type = 'edit_source' ORDER BY parent_asset_id"
            )
        ]

    def text_of(self, asset_id: str) -> str | None:
        return get_edit_recipe(self.connection, asset_id)["recipe_text"]

    def set_of(self, asset_id: str) -> str:
        return get_resource_set_for_asset(self.connection, asset_id)["set_id"]

    @contextlib.contextmanager
    def refusing(self):
        """A catalog that takes no recipe and gives none up."""
        with contextlib.redirect_stderr(io.StringIO()) as said:
            for event, row in (("INSERT", "NEW"), ("DELETE", "OLD")):
                self.connection.execute(
                    f"CREATE TEMP TRIGGER no_{event} BEFORE {event} ON main.asset_links WHEN {row}.relation_type = 'edit_source'"
                    " BEGIN SELECT RAISE(ABORT, 'no room for it'); END"
                )
            yield
            for event in ("INSERT", "DELETE"):
                self.connection.execute(f"DROP TRIGGER no_{event}")
        self.assertIn("no room for it", said.getvalue())

    def color_of(self, asset_id: str, kind: str = "preview") -> tuple[int, ...] | None:
        """What the gallery shows of a photo, None for nothing."""
        row = self.connection.execute(
            "SELECT relative_path FROM preview_entries WHERE asset_id = ? AND kind = ? AND status = 'ready'", (asset_id, kind)
        ).fetchone()
        if row is None:
            return None
        with Image.open(self.catalog.root / row["relative_path"]) as preview:
            return preview.convert("RGB").resize((1, 1)).getpixel((0, 0))

    def command(self, *argv: str) -> object:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
        return json.loads(out.getvalue())


class StoreTest(EditRecipeCase):
    def test_an_output_saved_again_has_one_recipe_the_last(self) -> None:
        source_id, output_id, output = self.edited()
        self.assertEqual(self.rows(), [(output_id, source_id)])
        other_id = self.original("other.jpg")
        self.photo(output.name, BLUE)
        recipe = self.recipe(output, other_id)
        answer = self.saved(output, self.root / "other.jpg", recipe)
        self.assertEqual((answer["asset_id"], answer["edit_recipe"]), (output_id, {"stored": True}))
        self.assertEqual(self.rows(), [(output_id, other_id)])
        self.assertEqual(json.loads(self.text_of(output_id)), recipe)

    def test_the_text_is_kept_as_it_came(self) -> None:
        source_id, output_id, output = self.edited()
        text = json.dumps(self.recipe(output, source_id), ensure_ascii=False, separators=(",", ":"))
        self.assertIn("长安街", text)
        self.assertEqual(self.text_of(output_id), text)

    def test_told_to_drop_it_does_and_told_nothing_leaves_it(self) -> None:
        source_id, output_id, output = self.edited()
        self.assertNotIn("edit_recipe", register_image_file(self.connection, self.catalog, output, origin_path=self.root / "shot.jpg"))
        self.assertEqual(self.rows(), [(output_id, source_id)])
        # A collage written over it: its photos are another matter.
        self.photo(output.name, BLUE)
        collage = register_image_file(self.connection, self.catalog, output, collage_source_ids=[source_id], drop_recipe=True)
        self.assertEqual((collage["asset_id"], collage["edit_recipe"]), (output_id, {"dropped": True}))
        self.assertEqual(self.rows(), [])
        links = self.connection.execute("SELECT parent_asset_id, child_asset_id, relation_type FROM asset_links").fetchall()
        self.assertEqual([tuple(row) for row in links], [(output_id, source_id, "collage_source")])
        again = register_image_file(self.connection, self.catalog, output, drop_recipe=True)
        self.assertEqual(again["edit_recipe"], {"dropped": False})

    def test_a_file_whose_recipe_cannot_be_stored_is_registered_and_its_old_one_goes(self) -> None:
        source_id = self.original()
        for reason, broken in {
            "source_not_in_library": lambda recipe: {**recipe, "doc": {"sources": {"s1": {"assetId": "image_gone"}}}},
            "too_large": lambda recipe: {**recipe, "pad": "字" * (recipes.MAX_RECIPE_BYTES // 3)},
            "invalid": lambda recipe: "[" * 250_000,  # deeper than json goes, and no longer than allowed
        }.items():
            with self.subTest(reason):
                output = self.photo(f"{reason}.jpg", GREEN)
                self.assertTrue(self.saved(output, None, self.recipe(output, source_id))["edit_recipe"]["stored"])
                self.photo(output.name, BLUE)
                answer = self.saved(output, None, broken(self.recipe(output, source_id)))
                self.assertEqual(answer["edit_recipe"], {"stored": False, "reason": reason})
                self.assertGreater(self.color_of(answer["asset_id"])[2], 150)
                self.assertEqual(self.rows(), [])

    def test_a_catalog_that_takes_no_recipe_registers_the_file_all_the_same(self) -> None:
        source_id, output_id, output = self.edited()
        kept = self.text_of(output_id)
        self.photo(output.name, BLUE)
        new = self.photo("new.jpg", BLUE)
        with self.refusing():
            made = self.saved(new, None, self.recipe(new, source_id))
            again = self.saved(output, None, self.recipe(output, source_id))
            bare = register_image_file(self.connection, self.catalog, output, drop_recipe=True)
        failed = {"stored": False, "reason": "invalid"}
        self.assertEqual([made["edit_recipe"], again["edit_recipe"], bare["edit_recipe"]], [failed, failed, {"dropped": False}])
        self.assertEqual((again["asset_id"], self.text_of(made["asset_id"])), (output_id, None))
        self.assertGreater(self.color_of(output_id)[2], 150)
        self.assertGreater(self.color_of(made["asset_id"])[2], 150)
        # Not half gone: the old one is there, of the picture it was.
        self.assertEqual(self.text_of(output_id), kept)

    def test_a_catalog_another_process_writes_to_registers_the_file_all_the_same(self) -> None:
        source_id = self.original()
        output = self.photo("shot_edited.jpg", GREEN)
        other = sqlite3.connect(self.catalog.db_path, isolation_level=None)
        self.addCleanup(other.close)
        store = recipes.store_edit_recipe

        def while_locked(*args, **kwargs):
            self.connection.execute("PRAGMA busy_timeout = 1")
            other.execute("BEGIN IMMEDIATE")
            try:
                return store(*args, **kwargs)
            finally:
                other.execute("ROLLBACK")

        with contextlib.redirect_stderr(io.StringIO()) as said, mock.patch("media_workspace.derived.store_edit_recipe", while_locked):
            answer = self.saved(output, None, self.recipe(output, source_id))
        self.assertEqual(answer["edit_recipe"], {"stored": False, "reason": "invalid"})
        self.assertIn("locked", said.getvalue())
        self.assertGreater(self.color_of(answer["asset_id"])[1], 150)

    def test_what_is_no_recipe_of_this_version_is_not_stored(self) -> None:
        source_id = self.original()
        output = self.photo("shot_edited.jpg", GREEN)
        good = self.recipe(output, source_id)
        for name, given in {
            "kind": {**good, "kind": "afterframe.other"},
            "newer": {**good, "v": 2},
            "older": {**good, "v": 0},
            "no number": {**good, "v": True},
            "assets": {**good, "assets": "a.png"},
            "no fingerprint": {**good, "file": {}},
            "no source": {**good, "doc": {"sources": {}}},
            "a list": "[]",
            "nothing": "",
        }.items():
            with self.subTest(name):
                self.assertEqual(self.saved(output, None, given)["edit_recipe"], {"stored": False, "reason": "invalid"})
        file = self.handed_over(good)
        file.write_bytes(file.read_bytes().replace("长".encode(), "长".encode("gb18030")))
        for name, given in {"not UTF-8": file, "no file": self.root / "none.json"}.items():
            with self.subTest(name):
                answer = register_image_file(self.connection, self.catalog, output, edit_recipe_file=given)
                self.assertEqual(answer["edit_recipe"], {"stored": False, "reason": "invalid"})
        self.assertEqual(self.rows(), [])

    def test_as_much_as_the_limit_is_stored(self) -> None:
        source_id = self.original()
        output = self.photo("shot_edited.jpg", GREEN)
        recipe = {**self.recipe(output, source_id), "pad": ""}
        room = recipes.MAX_RECIPE_BYTES - self.handed_over(recipe).stat().st_size
        self.assertTrue(self.saved(output, None, {**recipe, "pad": "x" * room})["edit_recipe"]["stored"])
        self.assertEqual(self.saved(output, None, {**recipe, "pad": "x" * (room + 1)})["edit_recipe"]["reason"], "too_large")

    def test_a_recipe_that_comes_late_leaves_the_later_ones(self) -> None:
        source_id, output_id, output = self.edited()
        late = self.recipe(output, source_id)
        self.photo(output.name, BLUE)
        self.assertTrue(self.saved(output, None, self.recipe(output, source_id))["edit_recipe"]["stored"])
        kept = self.text_of(output_id)
        size, date = late["file"]["fingerprint"]["size"], self.recipe(output, None)["file"]["fingerprint"]["mtimeMs"]
        for name, fingerprint in {"date": late["file"]["fingerprint"], "size": {"size": size + 1, "mtimeMs": date}}.items():
            # Its original gone or not, it is not this file's.
            for named in (source_id, "image_gone"):
                with self.subTest(name, named=named):
                    given = {**self.recipe(output, named), "file": {"fingerprint": fingerprint}}
                    self.assertEqual(self.saved(output, None, given)["edit_recipe"], {"stored": False, "reason": "file_changed"})
                    self.assertEqual(self.text_of(output_id), kept)
        # Nor is what is there taken away where another program wrote the file since, and it is of neither.
        self.photo(output.name, RED)
        self.assertEqual(self.saved(output, None, late)["edit_recipe"]["reason"], "file_changed")
        self.assertEqual(self.text_of(output_id), kept)

    def test_a_late_save_without_a_recipe_leaves_the_later_ones(self) -> None:
        """Two saves of one file, both written by the time either is registered."""
        def refused(broken: str):
            return lambda output: self.saved(output, None, broken)["edit_recipe"]["reason"]

        def dropped(output: Path) -> bool:
            return register_image_file(self.connection, self.catalog, output, drop_recipe=True)["edit_recipe"]["dropped"]

        for name, late, first, last in (
            ("too large", refused("x" * (recipes.MAX_RECIPE_BYTES + 1)), "too_large", "too_large"),
            ("invalid", refused("[]"), "invalid", "invalid"),
            ("dropped", dropped, True, False),
        ):
            with self.subTest(name):
                source_id, output_id, output = self.edited(f"{name}.jpg")
                self.photo(output.name, RED)
                self.photo(output.name, BLUE)
                later = {**self.recipe(output, source_id), "later": True}
                # In their order: the recipe there was is of neither.
                self.assertEqual(late(output), first)
                self.assertIsNone(self.text_of(output_id))
                self.assertEqual(self.saved(output, None, later)["edit_recipe"], {"stored": True})
                # And crossed.
                self.assertEqual(late(output), last)
                self.assertTrue(json.loads(self.text_of(output_id))["later"])

    def test_the_original_is_the_one_the_document_names_else_where_the_file_came_from(self) -> None:
        named, came_from, there = (self.original(name) for name in ("named.jpg", "came-from.jpg", "there.jpg"))
        origin = self.root / "came-from.jpg"
        output = self.photo("shot_edited.jpg", GREEN)
        for given, came, expected in (
            (named, origin, named), (None, origin, came_from), ("image_gone", origin, came_from), ({"no": "id"}, origin, came_from),
            ("image_gone", None, there),  # the photo where the document says it is
        ):
            with self.subTest(given, came=came):
                answer = self.saved(output, came, self.recipe(output, given, self.root / "there.jpg"))
                self.assertEqual(answer["edit_recipe"], {"stored": True})
                self.assertEqual(self.rows(), [(answer["asset_id"], expected)])

    def test_a_file_written_over_its_original_has_none(self) -> None:
        source_id = self.original()
        path = self.photo("shot.jpg", BLUE)
        answer = self.saved(path, path, self.recipe(path, source_id))
        self.assertEqual(answer["edit_recipe"], {"stored": False, "reason": "invalid"})
        self.assertEqual(self.rows(), [])


class StoppedHalfwayTest(EditRecipeCase):
    """The previews take longest, and the app gives a command so long."""

    def stopped(self):
        return mock.patch.object(PreviewService, "generate_batch", side_effect=Stopped)

    def test_the_recipe_is_stored_by_the_time_the_previews_are_made(self) -> None:
        source_id, output_id, output = self.edited()
        self.photo(output.name, BLUE)
        with self.stopped(), self.assertRaises(Stopped):
            self.saved(output, None, {**self.recipe(output, source_id), "second": True})
        self.assertTrue(json.loads(self.text_of(output_id))["second"])
        self.photo(output.name, RED)
        with self.stopped(), self.assertRaises(Stopped):
            refresh_overwritten(
                self.connection, self.catalog, output,
                edit_recipe_file=self.handed_over({**self.recipe(output, source_id), "third": True}),
            )
        self.assertTrue(json.loads(self.text_of(output_id))["third"])

    def test_the_old_pictures_previews_are_made_anew_by_whatever_comes_next(self) -> None:
        _, output_id, output = self.edited()

        def register() -> None:
            register_image_file(self.connection, self.catalog, output)

        def refresh() -> None:
            refresh_overwritten(self.connection, self.catalog, output)

        def make_missing_previews() -> None:
            for kind in ("preview", "preview-hd"):
                PreviewService(self.catalog).generate_batch(self.connection, kind=kind, paths=[output])

        color = GREEN
        for first in (register, refresh):
            for then in (register, refresh, make_missing_previews):
                with self.subTest(first=first.__name__, then=then.__name__):
                    color = BLUE if color == GREEN else GREEN
                    self.photo(output.name, color)
                    with self.stopped(), self.assertRaises(Stopped):
                        first()
                    # Nothing, and not the picture the file had before.
                    self.assertIsNone(self.color_of(output_id))
                    then()
                    for kind in ("preview", "preview-hd"):
                        self.assertGreater(self.color_of(output_id, kind)[color.index(200)], 150, kind)


class RawSourceTest(EditRecipeCase):
    def setUp(self) -> None:
        super().setUp()
        self.raw = self.root / "IMG_1.dng"
        shutil.copyfile(DNG, self.raw)
        self.raw_id = index_raw_file(self.connection, self.raw).image_asset_id
        self.output = self.photo("IMG_1_edited.jpg", GREEN)
        answer = self.saved(self.output, self.raw, self.recipe(self.output, self.raw_id))
        self.assertEqual(answer["edit_recipe"], {"stored": True})
        self.output_id = answer["asset_id"]

    def test_it_is_the_original_of_its_output(self) -> None:
        self.assertEqual(self.rows(), [(self.output_id, self.raw_id)])
        self.assertEqual(
            get_edit_recipe(self.connection, self.output_id)["source"],
            {"asset_id": self.raw_id, "asset_type": "raw", "path": str(self.raw)},
        )
        self.assertEqual(self.command("asset-detail", "--asset-id", self.output_id)["raw_asset_id"], self.raw_id)

    def test_its_output_is_known_again_where_it_was_moved(self) -> None:
        stored = self.connection.execute("SELECT fingerprint FROM assets WHERE asset_id = ?", (self.output_id,)).fetchone()[0]
        self.assertEqual(stored, quick_fingerprint(self.output))  # as an import has it
        (self.root / "Out").mkdir()
        moved = Path(shutil.move(self.output, self.root / "Out"))
        resolve_image_batch(self.connection, [moved])
        self.assertEqual(get_edit_recipe(self.connection, self.output_id)["path"], str(moved))
        self.assertEqual(self.rows(), [(self.output_id, self.raw_id)])

    def test_its_output_is_no_version_of_another_photo_of_its_name(self) -> None:
        other = self.original("Other/IMG_1.jpg")
        self.assertEqual(repair_resource_sets(self.connection)["singleton_versions_reassigned"], 0)
        self.assertNotEqual(self.set_of(self.output_id), self.set_of(other))
        # It heads a stack of its own: a RAW is in none.
        self.assertEqual(get_resource_set_for_asset(self.connection, self.output_id)["role"], "primary")
        self.assertIsNone(get_resource_set_for_asset(self.connection, self.raw_id))
        # Nor once the RAW is gone.
        delete_image_asset_from_catalog(self.connection, self.catalog.root, self.raw_id)
        repair_resource_sets(self.connection)
        self.assertNotEqual(self.set_of(self.output_id), self.set_of(other))
        # Without a recipe there is only the name.
        self.photo(self.output.name, BLUE)
        self.saved(self.output, self.raw, "")
        repair_resource_sets(self.connection)
        self.assertEqual(self.set_of(self.output_id), self.set_of(other))


class OriginalGoneTest(EditRecipeCase):
    def remove(self, asset_id: str) -> None:
        delete_image_asset_from_catalog(self.connection, self.catalog.root, asset_id)

    def test_the_recipe_waits_for_the_original_to_be_added_again(self) -> None:
        # The names say nothing of it.
        source_id, output_id, output = self.edited("poster.jpg", "beach.jpg")
        text = self.text_of(output_id)
        self.remove(source_id)
        self.assertEqual(self.rows(), [(output_id, output_id)])
        self.assertEqual(get_edit_recipe(self.connection, output_id)["recipe_text"], text)
        self.assertIsNone(get_edit_recipe(self.connection, output_id)["source"])
        self.assertEqual(
            self.command("asset-detail", "--asset-id", output_id)["edit_source"], {"asset_id": None, "name": "shot.jpg", "slice": None}
        )
        self.assertEqual(self.command("list-edit-outputs", "--asset-id", output_id), [])

        resolve_image_batch(self.connection, [self.root / "beach.jpg"])
        self.assertEqual(
            get_edit_recipe(self.connection, output_id)["source"],
            {"asset_id": source_id, "asset_type": "image", "path": str(self.root / "beach.jpg")},
        )
        self.assertEqual(
            self.command("asset-detail", "--asset-id", output_id)["edit_source"], {"asset_id": source_id, "name": "beach.jpg", "slice": None}
        )
        self.assertEqual([row["asset_id"] for row in self.command("list-edit-outputs", "--asset-id", source_id)], [output_id])
        # And it is a version of it again.
        repair_resource_sets(self.connection)
        self.assertEqual(self.set_of(output_id), self.set_of(source_id))
        placed = get_resource_set_for_asset(self.connection, output_id)
        self.assertEqual((placed["role"], placed["version_kind"], placed["parent_asset_id"]), ("version", "derived", source_id))
        # It is known by its id first: another photo may be where it was.
        self.original("other.jpg")
        text = json.dumps(self.recipe(output, source_id, self.root / "other.jpg"))
        self.connection.execute("UPDATE asset_links SET recipe_json = ?", (text,))
        self.assertEqual(get_edit_recipe(self.connection, output_id)["source"]["asset_id"], source_id)

    def test_an_original_written_over_before_it_was_removed_is_known_by_its_path(self) -> None:
        # An id is made of the content too: the photo comes back with another.
        beach = self.root / "beach.jpg"
        source_id = self.original("beach.jpg")

        def poster(name: str) -> str:
            output = self.photo(name, GREEN)
            return self.saved(output, beach, self.recipe(output, source_id, beach))["asset_id"]

        before = poster("before.jpg")
        self.photo("beach.jpg", BLUE)
        self.assertEqual(refresh_overwritten(self.connection, self.catalog, beach)["asset_id"], source_id)
        outputs = [before, poster("after.jpg")]
        self.remove(source_id)
        resolve_image_batch(self.connection, [beach])
        [back] = [row["asset_id"] for row in self.connection.execute("SELECT asset_id FROM asset_files WHERE path = ?", (str(beach),))]
        self.assertNotEqual(back, source_id)
        for output_id in outputs:
            self.assertEqual(
                get_edit_recipe(self.connection, output_id)["source"], {"asset_id": back, "asset_type": "image", "path": str(beach)}
            )
            self.assertEqual(self.command("asset-detail", "--asset-id", output_id)["edit_source"]["asset_id"], back)
        self.assertCountEqual([row["asset_id"] for row in self.command("list-edit-outputs", "--asset-id", back)], outputs)
        # And, where it was left alone, it is a version of it again.
        self.remove(before)
        repair_resource_sets(self.connection)
        self.assertEqual(self.set_of(outputs[1]), self.set_of(back))

    def test_an_output_put_where_its_original_was_is_not_its_own(self) -> None:
        source_id, output_id, output = self.edited(path=self.root / "shot.jpg")
        self.remove(source_id)
        relink_asset(self.connection, output_id, Path(shutil.move(output, self.root / "shot.jpg")))
        self.assertIsNone(get_edit_recipe(self.connection, output_id)["source"])
        self.assertIsNone(self.command("asset-detail", "--asset-id", output_id)["edit_source"]["asset_id"])
        self.assertEqual(self.command("list-edit-outputs", "--asset-id", output_id), [])

    def test_a_version_of_a_version_ends_in_the_same_stack(self) -> None:
        # Made one of the other: beach.jpg, beach_edited.jpg, poster.jpg. The first two are removed and added again.
        source_id = self.original("beach.jpg")
        middle = self.photo("beach_edited.jpg", BLUE)
        middle_id = self.saved(middle, self.root / "beach.jpg", self.recipe(middle, source_id))["asset_id"]
        last = self.photo("poster.jpg", GREEN)
        last_id = self.saved(last, middle, self.recipe(last, middle_id))["asset_id"]
        self.remove(source_id)
        self.remove(middle_id)
        for path in (middle, self.root / "beach.jpg"):
            register_image_file(self.connection, self.catalog, path)
        # The stacks have random ids, and are gone through in their order.
        listed = resource_sets.list_singleton_primary_resource_sets(self.connection)
        self.assertEqual({row["primary_asset_id"] for row in listed}, {source_id, middle_id, last_id})
        order = {last_id: 0, middle_id: 1, source_id: 2}
        listed.sort(key=lambda row: order[row["primary_asset_id"]])
        with mock.patch.object(resource_sets, "list_singleton_primary_resource_sets", return_value=listed):
            repair_resource_sets(self.connection)
        placed = {asset_id: get_resource_set_for_asset(self.connection, asset_id) for asset_id in order}
        self.assertEqual({row["primary_asset_id"] for row in placed.values()}, {source_id})
        self.assertEqual([placed[asset_id]["parent_asset_id"] for asset_id in order], [middle_id, source_id, None])

    def test_of_two_made_from_each_other_one_heads_the_stack(self) -> None:
        # An edit, edited again and saved over the first photo.
        paths = [self.root / name for name in ("beach.jpg", "poster.jpg")]
        ids = [self.original(path.name) for path in paths]
        for path, source_id in zip(paths, reversed(ids), strict=True):
            self.assertTrue(self.saved(path, None, self.recipe(path, source_id))["edit_recipe"]["stored"])
        self.assertEqual(repair_resource_sets(self.connection)["singleton_versions_reassigned"], 1)
        placed = [get_resource_set_for_asset(self.connection, asset_id) for asset_id in ids]
        self.assertEqual(sorted(row["role"] for row in placed), ["primary", "version"])
        self.assertEqual(len({row["primary_asset_id"] for row in placed}), 1)
        self.assertEqual(repair_resource_sets(self.connection)["singleton_versions_reassigned"], 0)

    def test_removing_the_output_removes_its_recipe(self) -> None:
        for original_first in (False, True):
            with self.subTest(original_first=original_first):
                source_id, output_id, _ = self.edited(f"{original_first}_edited.jpg", f"{original_first}.jpg")
                if original_first:
                    self.remove(source_id)
                self.remove(output_id)
                self.assertEqual(self.rows(), [])
                self.assertIsNone(get_edit_recipe(self.connection, output_id))


class MadeSourcesTest(EditRecipeCase):
    """An edit on a picture that was made of its original: a repaint, or the edit flattened."""

    def on_versions(self, output: Path, source_id: str, versions: dict[str, tuple[str | None, str | Path]], in_use: str) -> dict:
        """A recipe whose original has these versions, by their names in the document: (id, path)."""
        recipe = self.recipe(output, source_id)
        recipe["doc"]["sources"] |= {sid: {"assetId": asset_id, "path": str(path)} for sid, (asset_id, path) in versions.items()}
        photo = {"id": "photo", "source": {"kind": "source", "sid": in_use}}
        recipe["doc"]["artboards"] = [{"children": [{"id": "sky"}, photo, {"id": "frame"}]}]
        return recipe

    def outputs(self, *asset_ids: str) -> list[tuple[str, str]]:
        argv = [word for asset_id in asset_ids for word in ("--asset-id", asset_id)]
        return [(row["name"], row["made_from"]) for row in self.command("list-edit-outputs", *argv)]

    def test_each_is_the_photo_of_its_id_else_the_one_at_its_path(self) -> None:
        source_id, repaint_id, moved_id = (self.original(name) for name in ("shot.jpg", "repaint.jpg", "moved.jpg"))
        output = self.photo("shot_edited.jpg", GREEN)
        recipe = self.on_versions(output, source_id, {
            "s2": (repaint_id, "/Volumes/CARD/repaint.jpg"), "s3": ("image_before", self.root / "moved.jpg"),
            "s4": (repaint_id, self.root / "moved.jpg"), "s5": ("image_gone", "/Volumes/CARD/gone.jpg"),
        }, "s2")
        answer = self.saved(output, self.root / "shot.jpg", recipe)
        self.assertEqual(answer["edit_recipe"], {"stored": True})
        # The row is to the original, whichever the edit is on.
        self.assertEqual(self.rows(), [(answer["asset_id"], source_id)])
        stored = get_edit_recipe(self.connection, answer["asset_id"])
        photo = {
            asset_id: {"asset_id": asset_id, "asset_type": "image", "path": str(self.root / name)}
            for asset_id, name in ((source_id, "shot.jpg"), (repaint_id, "repaint.jpg"), (moved_id, "moved.jpg"))
        }
        self.assertEqual(stored["source"], photo[source_id])
        self.assertEqual(
            stored["sources"], {"s1": photo[source_id], "s2": photo[repaint_id], "s3": photo[moved_id], "s4": photo[repaint_id], "s5": None}
        )
        # The output, put where one was, is not that.
        self.connection.execute(
            "UPDATE asset_links SET recipe_json = replace(recipe_json, ?, ?)", (json.dumps("/Volumes/CARD/gone.jpg"), json.dumps(str(output)))
        )
        (recipe_json,) = self.connection.execute("SELECT recipe_json FROM asset_links WHERE recipe_json IS NOT NULL").fetchone()
        self.assertEqual(json.loads(recipe_json)["doc"]["sources"]["s5"]["path"], str(output))
        self.assertIsNone(get_edit_recipe(self.connection, answer["asset_id"])["sources"]["s5"])

    def test_a_file_written_over_one_has_no_recipe(self) -> None:
        source_id, repaint_id = self.original("shot.jpg"), self.original("repaint.jpg")
        path = self.photo("repaint.jpg", BLUE)
        for named in ((repaint_id, "/Volumes/CARD/repaint.jpg"), (None, path)):
            for in_use in ("s1", "s2"):
                with self.subTest(named, in_use=in_use):
                    answer = self.saved(path, self.root / "shot.jpg", self.on_versions(path, source_id, {"s2": named}, in_use))
                    self.assertEqual((answer["asset_id"], answer["edit_recipe"]), (repaint_id, {"stored": False, "reason": "invalid"}))
                    self.assertEqual(self.rows(), [])

    def test_an_edit_is_an_output_of_its_original_and_of_the_version_it_is_on(self) -> None:
        source_id, repaint_id, flat_id, other_id = (self.original(name) for name in ("shot.jpg", "repaint.jpg", "flat.jpg", "other.jpg"))
        versions = {"s2": (repaint_id, "/x.jpg"), "s3": ("image_before", self.root / "flat.jpg")}
        for name, in_use in (("on-shot.jpg", "s1"), ("on-repaint.jpg", "s2"), ("on-flat.jpg", "s3")):
            output = self.photo(name, GREEN)
            self.saved(output, self.root / "shot.jpg", self.on_versions(output, source_id, versions, in_use))
        self.assertEqual(self.outputs(repaint_id), [("on-repaint.jpg", "version")])
        self.assertEqual(self.outputs(flat_id), [("on-flat.jpg", "version")])
        self.assertEqual(self.outputs(other_id), [])
        everything = [(name, "original") for name in ("on-shot.jpg", "on-repaint.jpg", "on-flat.jpg")]
        self.assertCountEqual(self.outputs(source_id), everything)
        self.assertCountEqual(self.outputs(repaint_id, source_id), everything)
        # One that waits for its original is still an output of what it is on, and one nobody can read is of nothing.
        delete_image_asset_from_catalog(self.connection, self.catalog.root, source_id)
        self.assertEqual(self.outputs(repaint_id), [("on-repaint.jpg", "version")])
        self.connection.execute("UPDATE asset_links SET recipe_json = '{\"doc\"'")
        for child in ("parent_asset_id", f"'{other_id}'"):
            self.connection.execute(f"UPDATE asset_links SET child_asset_id = {child}")
            self.connection.commit()
            self.assertEqual(self.outputs(repaint_id), [])

    def test_only_the_recipes_that_name_one_of_the_photos_are_opened(self) -> None:
        # The question before photos are removed waits for it, in a library with any number of edits.
        source_id, repaint_id, flat_id, other_id = (self.original(name) for name in ("shot.jpg", "repaint.jpg", "长安街.jpg", "other.jpg"))
        for name, version, in_use in (
            ("on-repaint.jpg", (repaint_id, "/x.jpg"), "s2"), ("on-flat.jpg", ("image_before", self.root / "长安街.jpg"), "s2"),
            ("on-other.jpg", (other_id, "/y.jpg"), "s2"), ("on-shot.jpg", (other_id, "/y.jpg"), "s1"),
        ):
            output = self.photo(name, GREEN)
            self.saved(output, self.root / "shot.jpg", self.on_versions(output, source_id, {"s2": version}, in_use))
        broken = self.saved(self.photo("broken.jpg", GREEN), self.root / "shot.jpg", self.recipe(self.root / "broken.jpg", source_id))["asset_id"]
        sources = {"s1": "assetId", "s2": 7, "s3": {"assetId": [repaint_id], "path": None}, "s4": {"assetId": "image_gone"}}
        self.connection.execute(
            "UPDATE asset_links SET recipe_json = ? WHERE parent_asset_id = ?", (json.dumps({"doc": {"sources": sources}}, separators=(",", ":")), broken),
        )
        self.connection.commit()
        everything = ["on-repaint.jpg", "on-flat.jpg", "on-other.jpg", "on-shot.jpg"]
        for asked, made_on, opened in ((repaint_id, "on-repaint.jpg", 1), (flat_id, "on-flat.jpg", 1), (other_id, "on-other.jpg", 2)):
            with self.subTest(made_on), mock.patch.object(recipes, "_parsed", wraps=recipes._parsed) as parsed:
                self.assertEqual([row["name"] for row in recipes.list_edit_outputs(self.connection, {asked})], [made_on])
                self.assertEqual(parsed.call_count, opened)
        # Whose original is gone is found by what the document says of it, and is opened for that alone too.
        self.connection.execute("UPDATE asset_links SET child_asset_id = parent_asset_id")
        self.connection.commit()
        self.assertCountEqual([row["name"] for row in recipes.list_edit_outputs(self.connection, {source_id})], everything)
        with mock.patch.object(recipes, "_parsed", wraps=recipes._parsed) as parsed:
            self.assertEqual([row["name"] for row in recipes.list_edit_outputs(self.connection, {flat_id})], ["on-flat.jpg"])
            self.assertLessEqual(parsed.call_count, 2)  # one recipe, for its original and for what it is on


class MovedAndCopiedTest(EditRecipeCase):
    def test_it_stays_when_either_file_is_moved(self) -> None:
        source_id, output_id, output = self.edited()
        for asset_id, path in ((source_id, self.root / "shot.jpg"), (output_id, output)):
            moved = Path(shutil.move(path, self.root / f"moved-{path.name}"))
            self.assertEqual(relink_asset(self.connection, asset_id, moved)["status"], "relinked")
        self.assertEqual(self.rows(), [(output_id, source_id)])
        self.assertEqual(get_edit_recipe(self.connection, output_id)["source"]["path"], str(self.root / "moved-shot.jpg"))

    def test_a_copy_with_a_recipe_is_not_folded_away(self) -> None:
        """A record whose file is gone takes the place of a copy imported since
        (db.maintenance.fold_copies): of a bare one."""
        source_id, output_id, output = self.edited()
        delete_image_asset_from_catalog(self.connection, self.catalog.root, source_id)
        # The same bytes, there first, and gone by now.
        first = self.root / "Old" / "shot_edited.jpg"
        first.parent.mkdir()
        shutil.copyfile(output, first)
        first_id = register_image_file(self.connection, self.catalog, first)["asset_id"]
        self.connection.execute("UPDATE assets SET created_at = '2026-01-01 00:00:00' WHERE asset_id = ?", (first_id,))
        self.connection.commit()
        first.unlink()
        self.assertEqual(verify_assets(self.connection)["folded"], 0)
        self.assertEqual(self.rows(), [(output_id, output_id)])
        # It is the recipe that keeps it.
        self.connection.execute("DELETE FROM asset_links")
        self.connection.commit()
        self.assertEqual(verify_assets(self.connection)["folded"], 1)


class OverwrittenTest(EditRecipeCase):
    def overwrite(self, output: Path, recipe: dict | str | None) -> dict:
        given = self.handed_over(recipe) if recipe is not None else None
        return refresh_overwritten(self.connection, self.catalog, output, edit_recipe_file=given)

    def test_the_new_recipe_goes_with_the_new_file(self) -> None:
        source_id, output_id, output = self.edited()
        self.photo(output.name, BLUE)
        recipe = {**self.recipe(output, source_id), "second": True}
        answer = self.overwrite(output, recipe)
        self.assertEqual((answer["asset_id"], answer["edit_recipe"]), (output_id, {"stored": True}))
        self.assertEqual(json.loads(self.text_of(output_id)), recipe)
        self.assertEqual(self.rows(), [(output_id, source_id)])

    def test_without_one_or_with_one_that_cannot_be_stored_the_old_one_stays(self) -> None:
        source_id, output_id, output = self.edited()
        kept = self.text_of(output_id)
        self.photo(output.name, BLUE)
        self.assertNotIn("edit_recipe", self.overwrite(output, None))
        good = self.recipe(output, source_id)
        for reason, given in {
            "source_not_in_library": self.recipe(output, "image_gone"),
            "too_large": {**good, "pad": "x" * recipes.MAX_RECIPE_BYTES},
            "invalid": {**good, "v": 2},
            "file_changed": {**good, "file": {"fingerprint": {"size": 1, "mtimeMs": 1}}},
        }.items():
            with self.subTest(reason):
                self.assertEqual(self.overwrite(output, given)["edit_recipe"], {"stored": False, "reason": reason})
                self.assertEqual(self.text_of(output_id), kept)

    def test_a_catalog_that_takes_no_recipe_takes_the_file_in_all_the_same(self) -> None:
        source_id, output_id, output = self.edited()
        kept = self.text_of(output_id)
        self.photo(output.name, BLUE)
        with self.refusing():
            answer = self.overwrite(output, self.recipe(output, source_id))
        self.assertEqual((answer["status"], answer["edit_recipe"]), ("refreshed", {"stored": False, "reason": "invalid"}))
        self.assertGreater(self.color_of(output_id)[2], 150)
        self.assertEqual(self.text_of(output_id), kept)

    def test_a_photo_removed_meanwhile_says_so(self) -> None:
        source_id, output_id, output = self.edited()
        delete_image_asset_from_catalog(self.connection, self.catalog.root, output_id)
        self.assertEqual(self.overwrite(output, self.recipe(output, source_id)), {"status": "not_in_catalog", "asset_id": None})
        self.assertEqual(self.rows(), [])


class CommandTest(EditRecipeCase):
    def test_register_store_read_and_drop(self) -> None:
        source_id = self.original()
        output = self.photo("shot_edited.jpg", GREEN)
        recipe = self.recipe(output, source_id)
        file = self.handed_over(recipe)
        text = file.read_text(encoding="utf-8")
        register = ("quick-register", "--image-path", str(output), "--origin-path", str(self.root / "shot.jpg"))
        answer = self.command(*register, "--edit-recipe-file", str(file))
        self.assertEqual(answer["edit_recipe"], {"stored": True})
        output_id = answer["asset_id"]
        stored = {
            "asset_id": output_id,
            "path": str(output),
            "recipe_text": text,
            "source": {"asset_id": source_id, "asset_type": "image", "path": str(self.root / "shot.jpg")},
        }
        stored["sources"] = {"s1": stored["source"]}
        self.assertEqual(self.command("get-edit-recipe", "--asset-id", output_id), stored)
        self.assertNotIn("edit_recipe", self.command(*register))

        self.photo(output.name, BLUE)
        overwrite = ("refresh-overwritten", "--path", str(output), "--patient")
        self.assertNotIn("edit_recipe", self.command(*overwrite))
        self.handed_over({**self.recipe(output, source_id), "second": True})
        self.assertEqual(self.command(*overwrite, "--edit-recipe-file", str(file))["edit_recipe"], {"stored": True})
        self.assertIn('"second":true', self.command("get-edit-recipe", "--asset-id", output_id)["recipe_text"])

        self.photo(output.name, RED)
        self.assertEqual(self.command(*register, "--drop-edit-recipe")["edit_recipe"], {"dropped": True})
        self.assertEqual(
            self.command("get-edit-recipe", "--asset-id", output_id),
            {"asset_id": output_id, "path": str(output), "recipe_text": None, "source": None, "sources": {}},
        )
        self.assertIsNone(self.command("get-edit-recipe", "--asset-id", "image_gone"))

    def test_a_recipe_is_stored_or_dropped_not_both(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            cli.build_parser().parse_args(["quick-register", "--image-path", "/a.jpg", "--edit-recipe-file", "/r.json", "--drop-edit-recipe"])

    def test_the_details_name_the_original_whichever_way_they_are_asked(self) -> None:
        source_id, output_id, output = self.edited()
        summary = {"asset_id": source_id, "name": "shot.jpg", "slice": None}
        self.assertEqual(self.command("asset-detail", "--asset-id", output_id)["edit_source"], summary)
        self.assertEqual(self.command("asset-detail", "--image-path", str(output), "--catalog-source")["edit_source"], summary)
        self.assertIsNone(self.command("asset-detail", "--asset-id", source_id)["edit_source"])

    def test_the_outputs_of_an_original_and_the_pieces_of_a_set(self) -> None:
        source_id = self.original()
        expected = []
        for index in range(2):
            output = self.photo(f"shot_split_0{index + 1}.jpg", GREEN)
            recipe = self.recipe(output, source_id)
            recipe["file"]["slice"] = {"index": index, "count": 2}
            asset_id = self.saved(output, self.root / "shot.jpg", recipe)["asset_id"]
            expected.append({
                "asset_id": asset_id, "path": str(output), "name": output.name, "slice": {"index": index, "count": 2}, "made_from": "original",
            })
        self.assertEqual(self.command("list-edit-outputs", "--asset-id", source_id), expected)
        self.assertEqual(self.command("asset-detail", "--asset-id", expected[1]["asset_id"])["edit_source"]["slice"], {"index": 1, "count": 2})
        self.assertEqual(self.command("list-edit-outputs", "--asset-id", "image_gone"), [])

    def test_the_outputs_of_several_originals_are_one_question(self) -> None:
        # The second is a version of the first, and the third's original left the library and is back.
        beach, first, _ = self.edited("beach_edited.jpg", "beach.jpg")
        second = self.photo("poster.jpg", BLUE)
        second_id = self.saved(second, self.root / "beach_edited.jpg", self.recipe(second, first))["asset_id"]
        harbour, third, _ = self.edited("harbour_edited.jpg", "harbour.jpg")
        delete_image_asset_from_catalog(self.connection, self.catalog.root, harbour)
        resolve_image_batch(self.connection, [self.root / "harbour.jpg"])
        self.edited("other_edited.jpg", "other.jpg")

        def outputs(*originals: str) -> list[str]:
            argv = [word for asset_id in originals for word in ("--asset-id", asset_id)]
            return [row["asset_id"] for row in self.command("list-edit-outputs", *argv)]

        self.assertCountEqual(outputs(beach, first, harbour, "image_gone"), [first, second_id, third])
        self.assertEqual(outputs(first), [second_id])

    def test_what_a_recipe_says_is_taken_only_where_it_is_of_its_kind(self) -> None:
        source_id, output_id, _ = self.edited()
        delete_image_asset_from_catalog(self.connection, self.catalog.root, source_id)
        for text, name in {
            '{"doc": {"sources": {"s1": {"assetId": 7, "path": [7]}}}, "file": {"slice": {"index": "0", "count": 2}}}': None,
            '{"doc": {"sources": {"s1": {"path": "D:\\\\Photos\\\\长安街.jpg"}}}, "file": {"slice": 3}}': "长安街.jpg",
            '{"doc": []}': None,
            "[]": None,
            "{": None,
        }.items():
            with self.subTest(text):
                self.connection.execute("UPDATE asset_links SET recipe_json = ?", (text,))
                self.connection.commit()
                self.assertEqual(
                    self.command("asset-detail", "--asset-id", output_id)["edit_source"], {"asset_id": None, "name": name, "slice": None}
                )
                self.assertIsNone(self.command("get-edit-recipe", "--asset-id", output_id)["source"])


class CleaningUpTest(EditRecipeCase):
    def asset(self, digit: str, age: float = WEEK + 60, ext: str = "png") -> Path:
        """A picture in edit-assets, last touched `age` seconds ago."""
        path = self.catalog.edit_assets_dir / (digit * 2) / f"{digit * 40}.{ext}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"picture")
        os.utime(path, (time.time() - age, time.time() - age))
        return path

    def clean(self) -> dict:
        return self.command("gc-edit-assets")

    def test_only_what_no_recipe_names_and_no_save_touched_for_a_week_goes(self) -> None:
        self.assertEqual(self.clean(), {"removed": 0, "kept": 0, "skipped": None})
        used, unused, fresh = self.asset("a"), self.asset("b", ext="webp"), self.asset("c", age=WEEK - 60)
        other = used.with_name("notes.txt")
        shutil.copy2(used, other)
        _, output_id, _ = self.edited(assets=[used.name])
        self.assertEqual(self.clean(), {"removed": 1, "kept": 2, "skipped": None})
        self.assertEqual([path.exists() for path in (used, unused, fresh, other)], [True, False, True, True])
        delete_image_asset_from_catalog(self.connection, self.catalog.root, output_id)
        self.assertEqual(self.clean(), {"removed": 1, "kept": 1, "skipped": None})
        self.assertFalse(used.exists())

    def test_what_an_output_whose_original_was_removed_needs_stays(self) -> None:
        used = self.asset("a")
        source_id, _, _ = self.edited(assets=[used.name])
        delete_image_asset_from_catalog(self.connection, self.catalog.root, source_id)
        self.assertEqual(self.clean(), {"removed": 0, "kept": 1, "skipped": None})

    def test_nothing_goes_while_a_recipe_cannot_be_read(self) -> None:
        self.asset("a")
        self.edited()
        for skipped, text in {
            "unreadable": "{", "newer": '{"kind": "afterframe.edit-recipe", "v": 2}',
        }.items():
            with self.subTest(skipped):
                self.connection.execute("UPDATE asset_links SET recipe_json = ?", (text,))
                self.connection.commit()
                self.assertEqual(self.clean(), {"removed": 0, "kept": 1, "skipped": skipped})

    def test_what_a_save_that_was_stopped_left_of_a_picture_goes(self) -> None:
        """The main process writes one under another name first (atomicReplace.js)."""
        used, unused = self.asset("a"), self.asset("b")

        def unfinished(name: str, age: float) -> Path:
            file = used.with_name(f".afterframe-{name}.tmp")
            file.write_bytes(b"pict")
            os.utime(file, (time.time() - age, time.time() - age))
            return file

        left, writing = unfinished("0b8d", WEEK + 60), unfinished("77c1", WEEK - 60)
        self.edited(assets=[used.name])
        # No recipe names it, so none has to be read.
        self.connection.execute("UPDATE asset_links SET recipe_json = '{'")
        self.connection.commit()
        self.assertEqual(self.clean(), {"removed": 1, "kept": 3, "skipped": "unreadable"})
        self.assertEqual([path.exists() for path in (left, writing, used, unused)], [False, True, True, True])

    def test_a_recipe_stored_meanwhile_keeps_its_pictures(self) -> None:
        paths = [self.asset(digit) for digit in "ab"]
        source_id = self.original()
        output = self.photo("shot_edited.jpg", GREEN)
        unlink = Path.unlink
        gone: list[Path] = []

        def saving(path: Path, *args, **kwargs) -> None:
            """The first to go: a save comes that needs the other."""
            unlink(path, *args, **kwargs)
            gone.append(path)
            with mock.patch.object(Path, "unlink", unlink):
                [other] = [each for each in paths if each != path]
                self.saved(output, None, self.recipe(output, source_id, assets=[other.name]))

        cleaning = connect(self.catalog.db_path)
        self.addCleanup(cleaning.close)
        with mock.patch.object(Path, "unlink", saving):
            answer = recipes.gc_edit_assets(cleaning, self.catalog.edit_assets_dir)
        self.assertEqual(answer, {"removed": 1, "kept": 1, "skipped": None})
        self.assertEqual(len(gone), 1)

    def test_the_recipes_are_read_again_only_for_a_picture_that_may_go(self) -> None:
        """An import commits all the time, and reading them is slow in a large library."""
        used = [self.asset(digit) for digit in "abc"]
        self.edited(assets=[path.name for path in used])
        read = recipes._assets_in_use

        def beside_an_import(connection: sqlite3.Connection) -> tuple[set[str], str | None]:
            found = read(connection)
            self.connection.execute("UPDATE asset_links SET confidence = confidence / 2")
            self.connection.commit()
            return found

        cleaning = connect(self.catalog.db_path)
        self.addCleanup(cleaning.close)
        with mock.patch.object(recipes, "_assets_in_use", side_effect=beside_an_import) as reading:
            answer = recipes.gc_edit_assets(cleaning, self.catalog.edit_assets_dir)
        self.assertEqual(answer, {"removed": 0, "kept": 3, "skipped": None})
        self.assertEqual(reading.call_count, 1)

    def test_one_that_cannot_be_deleted_is_left_for_the_next_time(self) -> None:
        self.asset("a")
        with mock.patch.object(Path, "unlink", side_effect=PermissionError):
            self.assertEqual(self.clean(), {"removed": 0, "kept": 1, "skipped": None})
        self.assertEqual(self.clean()["removed"], 1)


class ScanTest(EditRecipeCase):
    def test_a_scan_passes_over_the_pictures_of_any_catalog(self) -> None:
        mine = [self.photo("Shoot/a.jpg"), self.photo("demo.afcatalog/photos/b.jpg"), self.photo("previews/c.jpg")]
        for catalog in ("demo.afcatalog", "Shoot/Other.AFCATALOG"):
            for folder in ("previews/im", "previews-hd/im", "edit-assets/ab"):
                self.photo(f"{catalog}/{folder}/d.png")
        listed: list[str] = []
        scandir = os.scandir
        with mock.patch.object(os, "scandir", lambda path: listed.append(Path(path).name) or scandir(path)):
            self.assertEqual(sorted(iter_image_files([self.root])), sorted(mine))
        # Their folders are not even listed: there may be a preview for each of 100,000 photos.
        self.assertEqual(listed.count("demo.afcatalog"), 1)
        self.assertEqual({"previews-hd", "edit-assets"} & set(listed), set())
        self.assertEqual(sorted(Path(path) for path in scan_new_media(self.connection, [self.root])["new_files"]), sorted(mine))
        walked = [path for path in iter_candidate_paths(self.root) if path.suffix in (".jpg", ".png")]
        self.assertEqual(sorted(walked), sorted(mine))
        # Nor when the folder, or the file, is named.
        assets = self.root / "demo.afcatalog" / "edit-assets"
        self.assertEqual(list(iter_image_files([assets, assets / "ab" / "d.png"])), [])
        self.assertEqual(resolve_image_batch(self.connection, [self.root])["processed"], 3)

    def test_a_watched_folder_reports_none_of_them(self) -> None:
        mine = self.photo("Shoot/a.jpg")
        theirs = [self.photo(f"Shoot/Other.afcatalog/{folder}/d.png") for folder in ("previews/im", "previews-hd/im", "edit-assets/ab")]
        went = theirs[0].with_name("went.png")  # written anew meanwhile
        self.assertEqual(
            changed_media(self.connection, [str(path) for path in (mine, *theirs, went)]),
            {"changed": [str(mine)], "unchanged": 4, "present_asset_ids": []},
        )


if __name__ == "__main__":
    unittest.main()
