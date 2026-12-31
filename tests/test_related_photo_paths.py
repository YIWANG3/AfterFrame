"""The photos a photo's detail names, its other versions and the photos of a
collage, each say where their file is."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from media_workspace.db import (
    asset_detail,
    attach_asset_to_resource_set,
    connect,
    init_db,
    relink_asset,
    upsert_image_asset,
    upsert_registry,
)
from media_workspace.db.derived import add_collage_sources
from media_workspace.metadata import quick_fingerprint, stable_asset_id
from media_workspace.models import ImageCandidate, MatchDecision


class RelatedPhotoPathsTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name).resolve()
        self.connection = connect(self.root / "catalog.sqlite")
        self.addCleanup(self.connection.close)
        init_db(self.connection)

    def photo(self, name: str) -> str:
        path = self.root / name
        path.write_text(name)
        fingerprint = quick_fingerprint(path)
        given = dict.fromkeys(ImageCandidate.__dataclass_fields__)
        asset_id = upsert_image_asset(self.connection, ImageCandidate(**{
            **given, "asset_id": stable_asset_id("image", fingerprint, str(path)), "path": path, "stem": path.stem,
            "normalized_stem": path.stem, "stem_key": path.stem, "extension": path.suffix, "fingerprint": fingerprint,
            "file_size": path.stat().st_size, "modified_time": "2026-12-23T08:00:00",
        }))
        upsert_registry(self.connection, MatchDecision(
            image_asset_id=asset_id, image_path=path, status="unmatched", score=0.0, raw_asset_id=None, feature_vector={},
        ))
        self.connection.commit()
        return asset_id

    def detail(self, asset_id: str) -> dict:
        return asset_detail(self.connection, self.root, asset_id=asset_id)

    def related(self, asset_id: str, kind: str) -> list[tuple[str, str]]:
        """(photo, its path), of each photo the detail of this one names."""
        return [(one["asset_id"], one["image_path"]) for one in self.detail(asset_id)[kind]]

    def test_the_other_versions_say_where_they_are(self) -> None:
        photo, crop = self.photo("shot.jpg"), self.photo("shot_crop.jpg")
        attach_asset_to_resource_set(self.connection, crop, origin_asset_id=photo, version_kind="crop")
        self.assertEqual(self.related(photo, "version_siblings"), [(crop, str(self.root / "shot_crop.jpg"))])
        self.assertEqual(self.related(crop, "version_siblings"), [(photo, str(self.root / "shot.jpg"))])

    def test_a_collage_and_its_photos_say_where_they_are(self) -> None:
        first, second, collage = self.photo("a.jpg"), self.photo("b.jpg"), self.photo("collage.jpg")
        add_collage_sources(self.connection, collage, [second, first])
        self.assertEqual(self.related(collage, "collage_sources"), [(second, str(self.root / "b.jpg")), (first, str(self.root / "a.jpg"))])
        self.assertEqual(self.related(first, "used_in_collages"), [(collage, str(self.root / "collage.jpg"))])

    def test_a_photo_that_moved_is_named_where_it_is_now(self) -> None:
        photo, crop = self.photo("shot.jpg"), self.photo("shot_crop.jpg")
        attach_asset_to_resource_set(self.connection, crop, origin_asset_id=photo, version_kind="crop")
        moved = self.root / "moved.jpg"
        (self.root / "shot.jpg").rename(moved)
        self.assertEqual(relink_asset(self.connection, photo, moved)["status"], "relinked")
        self.assertEqual(self.related(crop, "version_siblings"), [(photo, str(moved))])
        self.assertEqual(self.detail(photo)["image_path"], str(moved))

    def test_a_photo_known_in_two_places_is_named_once(self) -> None:
        # The same RAW in two source folders is one record with two files.
        photo, collage = self.photo("shot.dng"), self.photo("collage.jpg")
        add_collage_sources(self.connection, collage, [photo])
        self.connection.execute(
            "INSERT INTO asset_files (file_id, asset_id, path, role) VALUES ('copy', ?, ?, 'primary')",
            (photo, str(self.root / "backup" / "shot.dng")),
        )
        self.assertEqual(self.related(collage, "collage_sources"), [(photo, str(self.root / "shot.dng"))])


if __name__ == "__main__":
    unittest.main()
