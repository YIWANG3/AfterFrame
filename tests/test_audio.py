"""Standalone audio follows the catalog lifecycle without photo processing."""
from __future__ import annotations

import base64
import json
import tempfile
import unittest
import wave
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from media_workspace import audio, cli, db, formats
from media_workspace.catalog import ensure_catalog
from media_workspace.db import search_index
from media_workspace.db.stats import catalog_stats
from media_workspace.preview_service import PreviewService
from media_workspace.reverse_lookup import resolve_image_batch


class AudioTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        catalog = ensure_catalog(root / "test.afcatalog")
        self.catalog = catalog
        self.conn = db.connect(catalog.db_path)
        self.addCleanup(self.conn.close)
        db.init_db(self.conn)
        db.set_catalog_path(self.conn, catalog.root)
        self.folder = root / "shoot"
        self.folder.mkdir()
        self.track = self.folder / "morning.WAV"
        with wave.open(str(self.track), "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", ""))
            wav.writeframes(bytes(24000))

    def test_an_audio_asset_keeps_its_rating_tags_and_membership_on_reimport_and_move(self):
        Image.new("RGB", (12, 12)).save(self.folder / "morning.jpg")
        imported = resolve_image_batch(self.conn, [self.folder])
        self.assertEqual(imported["newly_added"], 2)
        track, = db.list_image_assets(self.conn, "all", filters={"asset_type": "audio"})
        self.assertEqual(track["asset_type"], "audio")
        self.assertIsNone(track["raw_asset_id"])
        self.assertIsNone(track["preview_relative_path"])
        self.assertAlmostEqual(json.loads(track["image_metadata_json"])["duration"], 1.5)
        asset = track["asset_id"]
        self.assertEqual([row["asset_type"] for row in db.list_assets_for_preview(self.conn)], ["image"])
        self.assertFalse(db.list_assets_for_annotation(self.conn, asset_ids=[asset]))
        with self.assertRaisesRegex(ValueError, "Audio tracks"):
            cli._cmd_annotate_asset(SimpleNamespace(image=self.track, languages="en"), self.conn, None, None)
        db.set_asset_rating(self.conn, [asset], 4)
        db.add_asset_tag(self.conn, asset, "bgm")
        collection = db.create_collection(self.conn, "Trip")["collection_id"]
        db.add_collection_items(self.conn, collection, [asset])
        filters = {"asset_type": "audio", "rating_min": 4, "extension": "wav", "tag": "bgm"}
        db.create_collection(self.conn, "Shortlist", "smart", json.dumps({"version": 1, "filters": filters}))
        self.assertEqual(resolve_image_batch(self.conn, [self.folder])["newly_added"], 0)
        moved = self.track.rename(self.folder / "dawn.wav")
        self.assertEqual(resolve_image_batch(self.conn, [moved])["claimed_moved"], 1)
        row, = db.browse_collection(self.conn, collection, filters=filters)
        self.assertEqual(row["asset_id"], asset)
        self.assertEqual(row["image_path"], str(moved))
        self.assertEqual({row["name"]: row["item_count"] for row in db.list_collections(self.conn)}, {"Trip": 1, "Shortlist": 1})
        stats = catalog_stats(self.conn)
        self.assertEqual([stats["overview"][key] for key in ("photos", "videos", "audio", "total")], [1, 0, 1, 2])
        self.assertEqual(stats["formats"]["audio"], 1)
        self.assertEqual(stats["storage"]["by_kind"]["audio"], moved.stat().st_size)

    def test_prefer_front_over_back_cover_and_never_follow_links(self):
        with patch("media_workspace.exiftool.shared") as pool:
            read = pool.return_value.read
            read.return_value = {
                "ID3v2_4:Copy1:Picture": "base64:" + base64.b64encode(b"back").decode(),
                "ID3v2_4:Copy1:PictureType": 4,
                "ID3v2_4:Picture": "base64:" + base64.b64encode(b"front").decode(),
                "ID3v2_4:PictureType": 3,
            }
            self.assertEqual(audio.cover_bytes(self.track), b"front")
            read.return_value = {"ItemList:CoverArt": "https://example.invalid/front.jpg"}
            self.assertIsNone(audio.cover_bytes(self.track))
            read.return_value = {"ItemList:CoverArt": "base64:!invalid!"}
            self.assertIsNone(audio.cover_bytes(self.track))
        with patch("media_workspace.exiftool.read", return_value={"FLAC:Picture": "(Binary data 15000000 bytes, use -b option to extract)"}):
            self.assertNotIn("has_cover", audio.probe(self.track))

    def test_cover_cache_replaces_art_and_drops_removed_or_damaged_art(self):
        previews = PreviewService(self.catalog)
        tags = {"ItemList:CoverArt": "(Binary data 800 bytes, use -b option to extract)"}
        with patch("media_workspace.exiftool.read", return_value=tags):
            resolve_image_batch(self.conn, [self.track])
        row, = db.list_assets_for_preview(self.conn)
        self.assertTrue(json.loads(row["metadata_json"])["has_cover"])
        self.assertFalse(db.list_assets_for_preview(self.conn, kind="preview-hd"))
        self.assertFalse(db.list_assets_for_annotation(self.conn, asset_ids=[row["asset_id"]]))
        path = previews.output_path(row["asset_id"], "preview")
        original = self.track.read_bytes()
        for color, channel in [("red", 0), ("blue", 2)]:
            image = BytesIO()
            Image.new("RGB", (900, 900), color).save(image, "PNG")
            with patch("media_workspace.audio.cover_bytes", return_value=image.getvalue()) as extract:
                result = previews.generate_batch(self.conn, "preview", force_paths=[self.track])
                self.assertEqual(result["generated"], 1)
                self.assertEqual(previews.generate_batch(self.conn, "preview")["skipped"], 1)
                extract.assert_called_once_with(self.track)
            with Image.open(path) as thumbnail:
                self.assertEqual((thumbnail.format, thumbnail.size), ("JPEG", (512, 512)))
                self.assertGreater(thumbnail.getpixel((0, 0))[channel], 240)
        self.assertEqual(self.track.read_bytes(), original)
        with patch("media_workspace.audio.cover_bytes", return_value=b"damaged") as extract:
            result = previews.generate_batch(self.conn, "preview", force_paths=[self.track])
            self.assertEqual((result["failed"], result["skipped"]), (0, 1))
            self.assertEqual(previews.generate_batch(self.conn, "preview")["skipped"], 1)
            extract.assert_called_once()
        self.assertFalse(path.exists())
        with patch("media_workspace.audio.cover_bytes", return_value=image.getvalue()):
            self.assertEqual(previews.generate_batch(self.conn, "preview", force=True)["generated"], 1)
        with patch("media_workspace.exiftool.read", return_value={}):
            resolve_image_batch(self.conn, [self.track])
        self.assertEqual(previews.generate_batch(self.conn, "preview", force_paths=[self.track])["failed"], 0)
        self.assertFalse(path.exists())
        track, = db.list_image_assets(self.conn, "all")
        self.assertIsNone(track["preview_relative_path"])

    def test_all_formats_are_browsable_even_if_tags_are_unreadable(self):
        for ext in formats.AUDIO_EXTENSIONS - {".wav"}:
            (self.folder / ("broken" + ext)).write_bytes(b"bad track")
        with patch("media_workspace.exiftool.shared", return_value=None), patch("media_workspace.ffmpeg_video.find_tools", return_value=None):
            self.assertEqual(audio.probe(self.track)["duration"], 1.5)
            resolve_image_batch(self.conn, [self.folder])
        self.assertEqual(len(db.list_image_assets(self.conn, "all", filters={"asset_type": "audio"})), 7)
        self.assertFalse(db.list_image_assets(self.conn, "all", filters={"asset_type": ["image", "video", "raw"]}))

    def test_utf8_wav_titles_with_no_declared_code_page_and_western_tags(self):
        tags = {"RIFF:Title": "æ…¢é•œå¤´", "RIFF:Artist": "éŸ³ä¹\x90"}
        with patch("media_workspace.exiftool.read", return_value=tags):
            self.assertEqual(audio.probe(self.track), {"title": "慢镜头", "artist": "音乐", "duration": 1.5})
        tags = {"RIFF:Title": "Après-midi", "RIFF:Artist": "小林"}
        with patch("media_workspace.exiftool.read", return_value=tags):
            self.assertEqual(audio.probe(self.track), {"title": "Après-midi", "artist": "小林", "duration": 1.5})

    def test_stream_clock_wins_over_an_estimate_and_ignores_cover_art(self):
        streams = [{"codec_type": "video", "duration": "0.04"}, {"codec_type": "audio", "duration": "90.5"}]
        with (
            patch("media_workspace.exiftool.read", return_value={"Composite:Duration": 110}),
            patch("media_workspace.ffmpeg_video.find_tools", return_value=("ffmpeg", "ffprobe")),
            patch("media_workspace.ffmpeg_video._probe_json", return_value={"streams": streams}),
        ):
            self.assertEqual(audio.probe(self.folder / "song.mp3")["duration"], 90.5)

    def test_opus_length_is_known_without_ffprobe(self):
        track = Path(__file__).resolve().parents[1] / "apps/desktop/e2e/fixtures/formats/tone.opus"
        with patch("media_workspace.exiftool.shared", return_value=None), patch("media_workspace.ffmpeg_video.find_tools", return_value=None):
            self.assertAlmostEqual(audio.probe(track)["duration"], 3, places=2)
            damaged = self.folder / "damaged.opus"
            for size in (0, 20, 60):
                damaged.write_bytes(track.read_bytes()[:size])
                self.assertEqual(audio.probe(damaged), {})

    def test_picture_reported_only_by_ffprobe_is_copied_without_decoding_video(self):
        path = self.folder / "song.ogg"
        streams = [{"codec_type": "audio", "duration": "7"}, {"codec_type": "video", "disposition": {"attached_pic": 1}}]
        with (
            patch("media_workspace.exiftool.shared", return_value=None),
            patch("media_workspace.ffmpeg_video.find_tools", return_value=("ffmpeg", "ffprobe")),
            patch("media_workspace.ffmpeg_video._probe_json", return_value={"streams": streams}),
            patch("media_workspace.ffmpeg_video._run", return_value=b"cover") as run,
        ):
            self.assertEqual(audio.probe(path), {"duration": 7, "has_cover": True})
            self.assertEqual(audio.cover_bytes(path), b"cover")
            args = run.call_args.args[0]
            self.assertIn("0:v:disp:attached_pic", args)
            self.assertIn("copy", args)
            self.assertIn("-protocol_whitelist", args)

    def test_title_and_artist_are_searchable_and_tag_duration_must_be_finite(self):
        tags = {"RIFF:Title": "  Nightfall  ", "RIFF:Artist": "Sea Breeze", "Other:Duration": "NaN"}
        with patch("media_workspace.exiftool.read", return_value=tags):
            resolve_image_batch(self.conn, [self.track])
        self.conn.commit()
        search_index.refresh(self.conn)
        for search in ("Nightfall", "Sea Breeze"):
            row, = db.list_image_assets(self.conn, "all", search=search)
            meta = json.loads(row["image_metadata_json"])
            self.assertEqual((meta["title"], meta["artist"], meta["duration"]), ("Nightfall", "Sea Breeze", 1.5))
