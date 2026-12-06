"""What the grid's refresh asks for while an import runs (useWorkspace.js, live).

It needs the place of every photo down to where the grid is scrolled, and whole
rows only around what is on screen (--full-window), and then for the photos it
has not seen yet (--ids). Building and sending every row down to the scrolled
depth was most of a refresh's cost, and every click waited behind it
(docs/review/2026-12-05-前后台资源争用梳理.md, B10)."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from media_workspace import cli
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    add_collection_items,
    connect,
    create_collection,
    init_db,
    upsert_image_asset,
    upsert_registry,
)
from media_workspace.models import ImageCandidate, MatchDecision

STEMS = [f"photo-{index:02d}" for index in range(10)]


class BrowseLiveRefreshTest(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.catalog = ensure_catalog(Path(self.directory.name) / "live.afcatalog")
        connection = connect(self.catalog.db_path)
        self.addCleanup(connection.close)
        init_db(connection)
        for stem in STEMS:
            path = Path(self.directory.name) / f"{stem}.jpg"
            path.write_bytes(b"x")
            candidate = ImageCandidate(
                asset_id=f"image_{stem}", path=path, stem=stem, normalized_stem=stem, stem_key=stem,
                extension=".jpg", fingerprint=f"fp-{stem}", file_size=1, modified_time="2026-01-01T00:00:00",
                capture_time="2026-01-01T00:00:00", rating=None, camera_make=None, camera_model=None,
                lens_model=None, software=None, iso=None, aperture=None, shutter_speed=None, focal_length=None,
                flash=None, white_balance=None, color_space=None, lens_specification=None,
                gps_latitude=None, gps_longitude=None, width=600, height=400,
            )
            upsert_image_asset(connection, candidate)
            upsert_registry(connection, MatchDecision(
                image_asset_id=candidate.asset_id, image_path=path, status="unmatched", score=0.0,
                raw_asset_id=None, feature_vector={},
            ))
        self.collection_id = create_collection(connection, "Trip")["collection_id"]
        add_collection_items(connection, self.collection_id, [f"image_{stem}" for stem in STEMS])
        connection.commit()

    def run_cli(self, *argv: str) -> list[dict]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["--catalog", str(self.catalog.root), *argv]), 0)
        return json.loads(out.getvalue())

    def views(self) -> dict[str, list[str]]:
        return {
            "browse-images": ["browse-images", "--status", "all", "--sort", "name-asc"],
            "browse-collection": ["browse-collection", "--collection-id", self.collection_id, "--sort", "name-asc"],
        }

    def test_whole_rows_only_inside_the_window_and_every_photo_in_its_place(self) -> None:
        for name, view in self.views().items():
            with self.subTest(name):
                whole = self.run_cli(*view, "--limit", "10")
                windowed = self.run_cli(*view, "--limit", "10", "--full-window", "4", "3")
                # Every photo, in the same order.
                self.assertEqual([row["asset_id"] for row in windowed], [row["asset_id"] for row in whole])
                # Rows 4, 5 and 6 whole, as a browse without the window prints them.
                self.assertEqual(windowed[4:7], whole[4:7])
                # The others: the id alone, marked so.
                for row in windowed[:4] + windowed[7:]:
                    self.assertEqual(set(row), {"asset_id", "id_only"})
                    self.assertIs(row["id_only"], True)

    def test_every_sort_places_the_photos_as_a_whole_browse_does(self) -> None:
        # The places come from a query of ids alone, without the preview and
        # version-stack joins: it must agree with the whole one, in every order.
        sorts = ["name-asc", "name-desc", "imported-desc", "imported-asc", "captured-desc", "captured-asc", "rating-desc"]
        for name, view in self.views().items():
            for sort in [*sorts, *(["added-desc", "added-asc"] if name == "browse-collection" else [])]:
                with self.subTest(name, sort=sort):
                    argv = [*view[:-2], "--sort", sort, "--limit", "8", "--offset", "1"]
                    whole = self.run_cli(*argv)
                    windowed = self.run_cli(*argv, "--full-window", "2", "3")
                    self.assertEqual([row["asset_id"] for row in windowed], [row["asset_id"] for row in whole])
                    self.assertEqual(windowed[2:5], whole[2:5])

    def test_the_window_counts_from_the_first_row_of_the_answer(self) -> None:
        for name, view in self.views().items():
            with self.subTest(name):
                windowed = self.run_cli(*view, "--limit", "4", "--offset", "5", "--full-window", "0", "1")
                self.assertEqual([row["asset_id"] for row in windowed], [f"image_{stem}" for stem in STEMS[5:9]])
                self.assertNotIn("id_only", windowed[0])
                self.assertTrue(all(row.get("id_only") for row in windowed[1:]))

    def test_ids_narrows_the_view_to_those_photos_with_whole_rows(self) -> None:
        for name, view in self.views().items():
            with self.subTest(name):
                whole = {row["asset_id"]: row for row in self.run_cli(*view, "--limit", "10")}
                asked = ["image_photo-07", "image_photo-02", "image_gone"]
                rows = self.run_cli(*view, "--limit", "3", "--ids", json.dumps(asked))
                # In the view's order; one no longer in the view isn't answered.
                self.assertEqual([row["asset_id"] for row in rows], ["image_photo-02", "image_photo-07"])
                self.assertEqual(rows[0], whole["image_photo-02"])
                self.assertEqual(self.run_cli(*view, "--limit", "3", "--ids", "[]"), [])

    def test_ids_keeps_the_rest_of_the_view(self) -> None:
        # A search narrows it too: the photo the refresh asks about has left a
        # search the grid shows, so it is not answered.
        rows = self.run_cli("browse-images", "--status", "all", "--search", "photo-03", "--limit", "5",
                            "--ids", json.dumps(["image_photo-03", "image_photo-04"]))
        self.assertEqual([row["asset_id"] for row in rows], ["image_photo-03"])


if __name__ == "__main__":
    unittest.main()
