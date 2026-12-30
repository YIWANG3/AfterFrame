"""AI annotation of RAW photos: a RAW imported as a photo of its own is
annotated like any other photo (db/assets.py list_assets_for_annotation), and
the picture sent to the model comes from the RAW's embedded preview or a
LibRaw decode, since Pillow can't open a .cr3/.arw (annotation.py)."""
from __future__ import annotations

import base64
import io
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from media_workspace import annotation, raw_decode
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, init_db, list_assets_for_annotation, raw_pairs, set_catalog_path
from media_workspace.db.assets import annotation_scope
from media_workspace.jobs.annotation_job import run_annotation_job
from media_workspace.reverse_lookup import resolve_image_batch

FIXTURES = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures"
DNG = FIXTURES / "raw" / "luna-morning.dng"
JPG = FIXTURES / "raw" / "luna-morning.jpg"


class RawPhotosToAnnotateTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name)
        catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, catalog.root)

    def place(self, source: Path, name: str) -> Path:
        target = self.root / "Shoot" / name
        target.parent.mkdir(exist_ok=True)
        shutil.copyfile(source, target)
        return target

    def names(self) -> list[str]:
        return sorted(Path(row["canonical_path"]).name for row in list_assets_for_annotation(self.connection))

    def test_a_raw_on_its_own_is_annotated_and_a_merged_pairs_raw_travels_with_its_jpg(self):
        self.place(DNG, "lone.dng")
        self.place(DNG, "DSC_0001.dng")
        self.place(JPG, "DSC_0001.JPG")
        self.assertEqual(resolve_image_batch(self.connection, [self.root / "Shoot"])["raw_pairs_made"], 1)

        self.assertEqual(self.names(), ["DSC_0001.JPG", "lone.dng"])
        raw_pairs.set_mode(self.connection, "separate")
        self.assertEqual(self.names(), ["DSC_0001.JPG", "DSC_0001.dng", "lone.dng"])

    def test_replacing_a_photo_without_changing_the_count_invalidates_approval(self):
        self.place(DNG, "first.dng")
        self.place(JPG, "second.jpg")
        resolve_image_batch(self.connection, [self.root / "Shoot"])
        first, second = list_assets_for_annotation(self.connection)
        job = create_job(self.connection, "annotation", payload={"approved_scope": annotation_scope([first])})
        with patch.object(annotation, "annotate_batch") as send, self.assertRaisesRegex(ValueError, "selection changed"):
            run_annotation_job(
                self.connection, self.root / "demo.afcatalog", job["job_id"], provider="openai_compatible",
                api_key=None, model="fixture", asset_ids=[second["asset_id"]],
            )
        send.assert_not_called()

    def test_a_raw_that_is_only_a_source_is_not_a_photo_to_annotate(self):
        # "Add RAW Sources" keeps the RAW as an asset with no registry row of its own.
        self.connection.execute(
            """
            INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,
                                fingerprint, file_size, modified_time)
            VALUES ('source', 'raw', ?, 'IMG_1', 'img_1', 'img_1', '.cr3', 'fp', 1, '2026-01-01T00:00:00')
            """,
            (str(self.root / "IMG_1.CR3"),),
        )
        self.connection.commit()
        self.assertEqual(self.names(), [])
        self.assertEqual([row["asset_id"] for row in list_assets_for_annotation(self.connection, asset_type="raw")],
                         ["source"])


def _jpeg(width: int, height: int) -> bytes:
    out = io.BytesIO()
    image = Image.new("RGB", (width, height), (200, 30, 30))
    image.paste((30, 30, 200), (0, 0, width // 2, height))  # left half blue: shows a rotation
    image.save(out, "JPEG")
    return out.getvalue()


def _sent(path: Path) -> Image.Image:
    data, mime = annotation.encode_image_for_llm(path)
    assert mime == "image/jpeg"
    return Image.open(io.BytesIO(base64.b64decode(data)))


class RawPictureForTheModelTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.raw = Path(temp_dir.name) / "_DSC7355.ARW"
        self.raw.write_bytes(b"not a picture Pillow knows")

    def test_the_embedded_preview_is_sent_upright(self):
        preview = raw_decode.EmbeddedPreview(_jpeg(1600, 1200), 1600, 1200, orientation=6)
        with patch.object(raw_decode, "embedded_preview", return_value=preview), \
             patch.object(raw_decode, "decode_in_child") as decode:
            sent = _sent(self.raw)
        decode.assert_not_called()
        self.assertEqual(sent.size, (384, 512))  # portrait, long edge THUMB_MAX_EDGE
        self.assertGreater(sent.getpixel((192, 5))[2], 150)  # the blue half is on top now

    def test_a_preview_too_small_is_replaced_by_a_decode(self):
        def decode(_path, target, long_edge, **_kwargs):
            self.assertEqual(long_edge, annotation.THUMB_MAX_EDGE)
            target.write_bytes(_jpeg(512, 341))

        preview = raw_decode.EmbeddedPreview(_jpeg(160, 120), 160, 120, orientation=1)
        with patch.object(raw_decode, "embedded_preview", return_value=preview), \
             patch.object(raw_decode, "available", return_value=True), \
             patch.object(raw_decode, "decode_in_child", side_effect=decode):
            self.assertEqual(_sent(self.raw).size, (512, 341))

    def test_a_failed_decode_falls_back_to_the_small_preview(self):
        preview = raw_decode.EmbeddedPreview(_jpeg(160, 120), 160, 120, orientation=1)
        with patch.object(raw_decode, "embedded_preview", return_value=preview), \
             patch.object(raw_decode, "available", return_value=True), \
             patch.object(raw_decode, "decode_in_child", side_effect=RuntimeError("LibRaw crashed")):
            self.assertEqual(_sent(self.raw).size, (160, 120))

    def test_a_raw_with_nothing_readable_fails_that_photo(self):
        with patch.object(raw_decode, "embedded_preview", return_value=None), \
             patch.object(raw_decode, "available", return_value=False), \
             self.assertRaisesRegex(ValueError, "no picture"):
            annotation.encode_image_for_llm(self.raw)

    def test_the_fixture_dng_sends_its_embedded_preview_when_libraw_cant_decode_it(self):
        # No mocks: the e2e fixture embeds a 256×144 preview and its raw data
        # is synthetic, so the decode fails and the preview is what's sent.
        self.assertEqual(_sent(DNG).size, (256, 144))


if __name__ == "__main__":
    unittest.main()
