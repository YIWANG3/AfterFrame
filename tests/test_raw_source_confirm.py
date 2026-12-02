"""A RAW source Add RAW Sources left to confirm (pending_confirmation): the
user confirms it, or says it is not the photo's RAW. A rejected RAW is
remembered and never offered for that photo again; the photo moves on to its
next candidate worth confirming, or to none."""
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
    confirm_match,
    connect,
    get_registry,
    init_db,
    reject_match,
    rejected_raw_sources,
    set_catalog_path,
)
from media_workspace.reverse_lookup import resolve_image
from media_workspace.scanner import scan_raw_directory

JPEG = (
    b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    b"\xff\xc0\x00\x11\x08\x03\x00\x04\x00\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01"
)
REVIEW = 0.7


class ConfirmOrRejectTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.catalog_root = self.root / "demo.afcatalog"
        catalog = ensure_catalog(self.catalog_root)
        self.connection = connect(catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, catalog.root)
        raws = self.root / "RAW"
        raws.mkdir()
        # Two sources the photo's name matches equally (0.88 each, no EXIF):
        # both worth confirming, neither enough to bind.
        for name in ("B0023524.CR3", "B0023524.ARW"):
            (raws / name).write_bytes(b"raw " + name.encode())
        scan_raw_directory(self.connection, raws)
        self.raw_ids = {
            Path(row["path"]).name: str(row["raw_asset_id"])
            for row in self.connection.execute("SELECT path, raw_asset_id FROM raw_metadata_cache")
        }
        exports = self.root / "Exports"
        exports.mkdir()
        self.photo = exports / "B0023524-2.jpg"
        self.photo.write_bytes(JPEG)
        self.decision = resolve_image(self.connection, self.photo)

    def registry(self):
        return get_registry(self.connection, self.photo)

    def test_the_photo_starts_with_two_candidates_to_confirm(self):
        self.assertEqual(self.decision.status, "pending_confirmation")
        self.assertEqual(len(self.decision.ranked_candidates), 2)

    def test_rejecting_moves_on_to_the_next_candidate_then_to_none(self):
        first = self.decision.raw_asset_id
        second = next(c["raw_asset_id"] for c in self.decision.ranked_candidates if c["raw_asset_id"] != first)

        result = reject_match(self.connection, self.photo, first, manual_review=REVIEW)
        self.assertEqual(result, {"status": "pending_confirmation", "raw_asset_id": second})
        row = self.registry()
        self.assertEqual((row["match_status"], row["raw_asset_id"]), ("pending_confirmation", second))
        self.assertEqual([c["raw_asset_id"] for c in json.loads(row["candidate_json"])], [second])

        result = reject_match(self.connection, self.photo, second, manual_review=REVIEW)
        self.assertEqual(result, {"status": "unmatched", "raw_asset_id": None})
        row = self.registry()
        self.assertEqual((row["match_status"], row["raw_asset_id"], json.loads(row["candidate_json"])), ("unmatched", None, []))

    def test_matching_again_never_offers_a_rejected_raw(self):
        first = self.decision.raw_asset_id
        reject_match(self.connection, self.photo, first, manual_review=REVIEW)
        again = resolve_image(self.connection, self.photo, refresh=True)
        self.assertEqual(again.status, "pending_confirmation")
        self.assertNotEqual(again.raw_asset_id, first)
        self.assertNotIn(first, [c["raw_asset_id"] for c in again.ranked_candidates])

        reject_match(self.connection, self.photo, again.raw_asset_id, manual_review=REVIEW)
        third = resolve_image(self.connection, self.photo, refresh=True)
        self.assertEqual((third.status, third.raw_asset_id, third.ranked_candidates), ("unmatched", None, []))

    def test_confirming_binds_and_takes_back_an_earlier_rejection(self):
        first = self.decision.raw_asset_id
        reject_match(self.connection, self.photo, first, manual_review=REVIEW)
        image_asset_id = self.decision.image_asset_id
        self.assertEqual(rejected_raw_sources(self.connection, image_asset_id), {first})

        confirm_match(self.connection, self.photo, first)
        row = self.registry()
        self.assertEqual((row["match_status"], row["raw_asset_id"]), ("manual_confirmed", first))
        self.assertEqual(rejected_raw_sources(self.connection, image_asset_id), set())
        links = self.connection.execute(
            "SELECT parent_asset_id, relation_type FROM asset_links WHERE child_asset_id = ?", (image_asset_id,)
        ).fetchall()
        self.assertEqual([tuple(link) for link in links], [(first, "source_of")])

    def test_rejecting_a_bound_raw_unbinds_it(self):
        first = self.decision.raw_asset_id
        confirm_match(self.connection, self.photo, first)
        reject_match(self.connection, self.photo, first, manual_review=REVIEW)
        links = self.connection.execute(
            "SELECT relation_type FROM asset_links WHERE parent_asset_id = ? AND child_asset_id = ?",
            (first, self.decision.image_asset_id),
        ).fetchall()
        self.assertEqual([link[0] for link in links], ["not_source_of"])
        self.assertNotEqual(self.registry()["raw_asset_id"], first)

    def test_reject_match_through_the_cli(self):
        self.connection.commit()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main([
                "--catalog", str(self.catalog_root), "reject-match",
                "--image-path", str(self.photo), "--raw-asset-id", self.decision.raw_asset_id,
            ])
        self.assertIn(code, (0, None))
        payload = json.loads(out.getvalue())
        self.assertEqual(payload["status"], "pending_confirmation")
        self.assertEqual(payload["image_path"], str(self.photo))
        self.assertIn(payload["raw_asset_id"], self.raw_ids.values())


if __name__ == "__main__":
    unittest.main()
