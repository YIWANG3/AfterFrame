"""Add RAW Sources finds a RAW by what the camera recorded, not only by its
name (#416, docs/raw-source-metadata-matching.md): the body's serial and the
shot's number, which the RAW and the JPG one shutter release wrote both
carry, wherever the RAW went and whatever it was renamed to."""
from __future__ import annotations

import hashlib
import shutil
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from PIL import Image

from media_workspace import reverse_lookup
from media_workspace.catalog import ensure_catalog
from media_workspace.db import (
    connect,
    get_registry,
    init_db,
    load_raw_cache_index,
    reject_match,
    set_catalog_path,
    upsert_image_asset,
    upsert_raw_asset,
)
from media_workspace.metadata import capture_ids, normalize_stem, stable_asset_id, stem_key
from media_workspace.models import ImageCandidate, RawMetadata
from media_workspace.reverse_lookup import rematch_unchanged_image, resolve_image, resolve_image_batch
from media_workspace.scanner import scan_raw_directory
from media_workspace.shot_ids import CONFLICT, SAME, UNKNOWN, serial_relation, shot_relation

RENAMED = Path(__file__).resolve().parents[1] / "apps" / "desktop" / "e2e" / "fixtures" / "raw" / "renamed"

ZF = "NIKON Z f"
TAKEN = "2026-11-30T16:42:07"
BODY = "body:3001234"
OTHER_BODY = "body:3005678"


def _fields(path: Path, prefix: str, **values: Any) -> dict[str, Any]:
    fingerprint = hashlib.sha1(str(path).encode()).hexdigest()
    fields: dict[str, Any] = {
        "asset_id": stable_asset_id(prefix, fingerprint, str(path)), "path": path, "stem": path.stem,
        "normalized_stem": normalize_stem(path.stem), "stem_key": stem_key(path.stem),
        "extension": path.suffix.lower(), "fingerprint": fingerprint, "file_size": path.stat().st_size,
        "modified_time": "2026-11-30T17:00:00",
    }
    for name in (
        "capture_time", "rating", "camera_make", "camera_model", "lens_model", "software", "iso", "aperture",
        "shutter_speed", "focal_length", "flash", "white_balance", "color_space", "lens_specification",
        "gps_latitude", "gps_longitude", "width", "height",
    ):
        fields[name] = None
    fields.update(values)
    return fields


class MatchingTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, catalog.root)
        # The RAWs on the NAS, renamed by a rule; the JPGs on the computer.
        self.nas = self.root / "NAS" / "2026" / "11-30 Kyoto"
        self.pictures = self.root / "Pictures"

    def raw_source(self, name: str, *, model: str | None = ZF, taken: str | None = TAKEN,
                   ids: dict[str, Any] | None = None) -> str:
        """Register a RAW as Add RAW Sources records it."""
        path = self.nas / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"raw " + name.encode())
        metadata = RawMetadata(
            **_fields(path, "raw", capture_time=taken, camera_model=model, width=6048, height=4032),
            metadata_level="matcher", fingerprint_level="head-only", enrichment_status="pending",
            capture_ids=ids if ids is not None else {},
        )
        upsert_raw_asset(self.connection, metadata, register_source=True)
        return metadata.asset_id

    def photo(self, name: str, *, model: str | None = ZF, taken: str | None = TAKEN,
              ids: dict[str, Any] | None = None):
        """A camera JPG as an import records it, matched against the RAW
        sources from what it records (as importing the folder again does)."""
        path = self.pictures / name
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (60, 40), (120, 90, 60)).save(path)
        candidate = ImageCandidate(
            **_fields(path, "image", capture_time=taken, camera_model=model, width=6048, height=4032),
            capture_ids=ids if ids is not None else {},
        )
        asset_id = upsert_image_asset(self.connection, candidate)
        decision = rematch_unchanged_image(self.connection, path, asset_id, refresh=True)
        assert decision is not None
        return decision

    # ── the issue ──
    def test_a_renamed_raw_elsewhere_is_found_by_serial_and_shutter_count(self):
        raw = self.raw_source("20261130_Kyoto_0042.NEF", ids={"serial": BODY, "shot_count": 18761, "subsec": "48"})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761, "subsec": "48"})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", raw))
        self.assertGreaterEqual(decision.score, 0.9)
        self.assertEqual(decision.feature_vector["same_body"], 1.0)
        self.assertEqual(decision.feature_vector["same_shot"], 1.0)
        self.assertEqual(decision.feature_vector["exact_stem_key"], 0.0)

    def test_a_camera_made_name_is_no_reason_not_to_look_by_time(self):
        """DSC_1261 looks like a camera's name; recall used to stop at the
        name for those and never look by capture time."""
        raw = self.raw_source("Kyoto-temple-0042.NEF", ids={"serial": BODY, "shot_count": 18761})
        decision = self.photo("DSC_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", raw))

    def test_the_same_model_from_another_body_is_not_matched(self):
        """A second Z f fired in the same second, its count even the same."""
        self.raw_source("20261130_Kyoto_B_0042.NEF", ids={"serial": OTHER_BODY, "shot_count": 18761, "subsec": "48"})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761, "subsec": "48"})
        self.assertEqual((decision.status, decision.raw_asset_id), ("unmatched", None))
        self.assertEqual(decision.ranked_candidates, [])

    def test_the_right_body_wins_over_the_other(self):
        mine = self.raw_source("A_0042.NEF", ids={"serial": BODY, "shot_count": 18761})
        self.raw_source("B_0042.NEF", ids={"serial": OTHER_BODY, "shot_count": 3150})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", mine))
        self.assertEqual([c["raw_asset_id"] for c in decision.ranked_candidates], [mine])

    def test_a_burst_in_one_second_pairs_each_frame_with_its_own(self):
        frames = {
            count: self.raw_source(f"Kyoto_{count}.NEF", ids={"serial": BODY, "shot_count": count, "subsec": subsec})
            for count, subsec in ((18761, "08"), (18762, "41"), (18763, "74"))
        }
        for count, subsec in ((18761, "08"), (18762, "41"), (18763, "74")):
            decision = self.photo(f"EZF_{count - 17500}.JPG", ids={"serial": BODY, "shot_count": count, "subsec": subsec})
            self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", frames[count]), count)

    def test_a_burst_frame_whose_raw_is_gone_is_not_given_a_neighbour(self):
        for count in (18761, 18763):
            self.raw_source(f"Kyoto_{count}.NEF", ids={"serial": BODY, "shot_count": count})
        decision = self.photo("EZF_1262.JPG", ids={"serial": BODY, "shot_count": 18762})
        self.assertEqual((decision.status, decision.raw_asset_id), ("unmatched", None))

    def test_sub_seconds_tell_a_burst_apart_where_no_count_is_written(self):
        """A Canon DSLR: a serial and the capture time to 1/100 s, no count."""
        first = self.raw_source("0001.CR2", model="Canon EOS 5D Mark IV", ids={"serial": "body:462038000027", "subsec": "00"})
        second = self.raw_source("0002.CR2", model="Canon EOS 5D Mark IV", ids={"serial": "body:462038000027", "subsec": "26"})
        decision = self.photo("IMG_4895.JPG", model="Canon EOS 5D Mark IV", ids={"serial": "body:462038000027", "subsec": "26"})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", second))
        self.assertNotEqual(first, second)

    def test_a_lightroom_export_finds_its_raw_by_the_image_number_it_carries(self):
        """Lightroom drops the maker notes but writes the serial and
        aux:ImageNumber, Nikon's shutter count, into the export."""
        raw = self.raw_source("20261130_Kyoto_0042.NEF", ids={"serial": BODY, "shot_count": 18761, "subsec": "48"})
        decision = self.photo("Kyoto temple, golden hour.jpg", ids={"serial": BODY, "aux_image_number": 18761, "subsec": "48"})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", raw))

    # ── what only suggests ──
    def test_the_same_model_and_second_alone_is_one_to_confirm(self):
        raw = self.raw_source("20261130_Kyoto_0042.ORF", model="OM-3")
        decision = self.photo("P1300042.JPG", model="OM-3")
        self.assertEqual((decision.status, decision.raw_asset_id), ("pending_confirmation", raw))
        self.assertLess(decision.score, 0.9)

    def test_a_body_without_shot_numbers_is_one_to_confirm(self):
        raw = self.raw_source("20261130_Kyoto_0042.ORF", model="OM-3", ids={"serial": "body:BJSA16585"})
        decision = self.photo("P1300042.JPG", model="OM-3", ids={"serial": "body:BJSA16585"})
        self.assertEqual((decision.status, decision.raw_asset_id), ("pending_confirmation", raw))

    def test_the_same_shot_without_a_serial_on_one_side_is_one_to_confirm(self):
        raw = self.raw_source("20261130_Kyoto_0042.NEF", ids={"serial": BODY, "shot_count": 18761})
        decision = self.photo("EZF_1261.JPG", ids={"shot_count": 18761})
        self.assertEqual((decision.status, decision.raw_asset_id), ("pending_confirmation", raw))

    def test_two_candidates_nothing_tells_apart_get_no_suggestion(self):
        self.raw_source("Kyoto_0042.ORF", model="OM-3")
        self.raw_source("Kyoto_0043.ORF", model="OM-3", taken="2026-11-30T16:42:08")
        decision = self.photo("P1300042.JPG", model="OM-3")
        self.assertEqual((decision.status, decision.raw_asset_id), ("unmatched", None))

    def test_the_cameras_jpg_beside_the_raw_is_no_second_candidate(self):
        ids = {"serial": BODY, "shot_count": 18761, "subsec": "48"}
        raw = self.raw_source("20261130_Kyoto_0042.NEF", ids=ids)
        self.raw_source("20261130_Kyoto_0042.JPG", ids=ids)
        alone = self.raw_source("20261130_Kyoto_0043.JPG", taken="2026-11-30T16:50:00", ids={**ids, "shot_count": 18762})
        decision = self.photo("EZF_1261.JPG", ids=ids)
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", raw))
        reject_match(self.connection, decision.image_path, raw, manual_review=0.7)
        again = rematch_unchanged_image(self.connection, decision.image_path, decision.image_asset_id, refresh=True)
        assert again is not None
        self.assertEqual((again.status, again.raw_asset_id), ("unmatched", None))
        # One without a RAW is what there is.
        decision = self.photo("EZF_1262.JPG", taken="2026-11-30T16:50:00", ids={**ids, "shot_count": 18762})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", alone))

    def test_another_cameras_raw_of_the_same_name_does_not_rule_a_picture_out(self):
        for number, (ext, model, taken, folder, found) in enumerate((
            (".JPG", "Canon EOS R5", TAKEN, "", True), (".JPG", ZF, "2026-11-30T18:00:00", "", True), (".JPG", None, None, "", False),
            (".JPG", ZF, TAKEN, "", False), (".HIF", ZF, TAKEN, "", False), (".TIF", ZF, TAKEN, "", True), (".jpg", ZF, TAKEN, "", False),
            (".JPG", ZF, TAKEN, "RAW/", True),
        )):
            with self.subTest(ext, model=model, taken=taken, folder=folder):
                name = f"EZF_20{number}0"
                self.raw_source(f"{folder}{name}.NEF", model=model, taken=taken, ids={"serial": OTHER_BODY})
                picture = self.raw_source(f"{name if ext.isupper() else name.lower()}{ext}", ids={"serial": BODY, "shot_count": 18761 + number})
                self.assertEqual(
                    picture in {row["raw_asset_id"] for row in reverse_lookup.rank_candidates(self.connection, self.candidate(f"{name}.JPG", BODY, 18761 + number))},
                    found,
                )

    def candidate(self, name: str, serial: str, shot_count: int) -> ImageCandidate:
        path = self.pictures / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        return ImageCandidate(
            **_fields(path, "image", capture_time=TAKEN, camera_model=ZF, width=6048, height=4032),
            capture_ids={"serial": serial, "shot_count": shot_count},
        )

    def test_more_than_two_seconds_apart_is_not_the_same_shot(self):
        self.raw_source("20261130_Kyoto_0042.NEF", taken="2026-11-30T16:42:10", ids={"serial": BODY, "shot_count": 18761})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual(decision.status, "unmatched")

    def test_another_camera_model_is_not_considered(self):
        self.raw_source("20261130_Kyoto_0042.NEF", model="NIKON Z 6_3", ids={"serial": BODY, "shot_count": 18761})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual(decision.status, "unmatched")

    def test_a_copy_the_user_ruled_out_leaves_the_other_to_bind(self):
        """Two copies of one RAW tie, so neither binds by metadata; once the
        user says one isn't it, the other is the shot."""
        ids = {"serial": BODY, "shot_count": 18761}
        first = self.raw_source("20261130_Kyoto_0042.NEF", ids=ids)
        backup = self.raw_source("Backup 0042.NEF", ids=ids)
        decision = self.photo("EZF_1261.JPG", ids=ids)
        self.assertEqual(decision.status, "unmatched")
        reject_match(self.connection, decision.image_path, first, manual_review=0.7)
        again = rematch_unchanged_image(self.connection, decision.image_path, decision.image_asset_id, refresh=True)
        assert again is not None
        self.assertEqual((again.status, again.raw_asset_id), ("auto_bound", backup))

    # ── names ──
    def test_a_name_match_stands_as_it_did(self):
        """Another body's RAW of the same name and time binds by name as it
        always has: the metadata route adds candidates, it vetoes none."""
        raw = self.raw_source("EZF_1261.NEF", ids={"serial": OTHER_BODY, "shot_count": 3150})
        decision = self.photo("EZF_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", raw))
        self.assertNotIn("metadata", decision.feature_vector)

    def test_the_same_shot_beats_a_name_shared_with_another_shot(self):
        """Two bodies, both on DSC_1261: the name can't tell, the serial can."""
        self.raw_source("DSC_1261.NEF", taken="2026-11-30T16:42:08", ids={"serial": OTHER_BODY, "shot_count": 3150})
        mine = self.raw_source("2026-11-30 Kyoto 0042.NEF", ids={"serial": BODY, "shot_count": 18761})
        decision = self.photo("DSC_1261.JPG", ids={"serial": BODY, "shot_count": 18761})
        self.assertEqual((decision.status, decision.raw_asset_id), ("auto_bound", mine))


class RelationsTest(unittest.TestCase):
    def test_serials_of_different_kinds_say_nothing(self):
        self.assertEqual(serial_relation({"serial": "body:3001234"}, {"serial": "body:3001234"}), SAME)
        self.assertEqual(serial_relation({"serial": "body:3001234"}, {"serial": "body:3005678"}), CONFLICT)
        self.assertEqual(serial_relation({"serial": "body:3380656"}, {"serial": "internal:D70F"}), UNKNOWN)
        self.assertEqual(serial_relation({}, {"serial": "body:3001234"}), UNKNOWN)

    def test_lightroom_image_number_agrees_but_never_conflicts(self):
        self.assertEqual(shot_relation({"aux_image_number": 250}, {"shot_count": 250}), SAME)
        self.assertEqual(shot_relation({"aux_image_number": 332}, {"shot_count": 9120}), UNKNOWN)
        self.assertEqual(shot_relation({"shot_count": 5}, {"shot_count": 6}), CONFLICT)
        self.assertEqual(shot_relation({"unique_id": "ab12cd34ef"}, {"unique_id": "ab12cd34ee"}), CONFLICT)


class CaptureIdsTest(unittest.TestCase):
    """What capture_ids takes from ExifTool's tags ("Group:Tag")."""

    def test_nikon_serial_and_shutter_count_not_image_count(self):
        ids = capture_ids({
            "Nikon:SerialNumber": "6022098", "Nikon:ShutterCount": 34072, "Nikon:ImageCount": 34071,
            "ExifIFD:SubSecTimeOriginal": "30",
        })
        self.assertEqual(ids, {"serial": "body:6022098", "shot_count": 34072, "subsec": "30"})

    def test_a_lightroom_export_of_it(self):
        ids = capture_ids({"XMP-aux:SerialNumber": 6022098, "XMP-aux:ImageNumber": 34072, "ExifIFD:SubSecTimeOriginal": 30})
        self.assertEqual(ids, {"serial": "body:6022098", "aux_image_number": 34072, "subsec": "30"})

    def test_sony_writes_only_an_internal_serial(self):
        ids = capture_ids({"Sony:InternalSerialNumber": "00000000d70f", "Sony:ShutterCount": 16693, "ExifIFD:SubSecTimeOriginal": 953})
        self.assertEqual(ids, {"serial": "internal:D70F", "shot_count": 16693, "subsec": "953"})

    def test_the_public_serial_wins_over_the_internal_one(self):
        ids = capture_ids({"Canon:InternalSerialNumber": "UQ0101907", "ExifIFD:SerialNumber": "147202303321",
                           "Canon:ImageUniqueID": "e5f6774a7ee74bc0aa8acfa708f96c78"})
        self.assertEqual(ids, {"serial": "body:147202303321", "unique_id": "e5f6774a7ee74bc0aa8acfa708f96c78"})

    def test_placeholders_are_not_identifiers(self):
        ids = capture_ids({
            "ExifIFD:SerialNumber": "000000000000", "ExifIFD:ImageUniqueID": "00000000000000000000000000000000",
            "XMP-aux:ImageNumber": 0, "Nikon:ShutterCount": 4294965247, "ExifIFD:SubSecTimeOriginal": "   ",
        })
        self.assertEqual(ids, {})

    def test_a_lens_serial_is_not_the_body(self):
        self.assertEqual(capture_ids({"ExifIFD:LensSerialNumber": "5744001334"}), {})


class FromFilesTest(unittest.TestCase):
    """Through the files: ExifTool reads the identifiers off renamed DNGs
    (fixtures/raw/renamed: copies of luna-morning.dng with a serial, an
    ImageUniqueID and sub-seconds written in) and the camera's JPG."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.connection = connect(catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, catalog.root)
        self.sources = self.root / "NAS"
        self.sources.mkdir()
        for raw in RENAMED.glob("*.dng"):
            shutil.copyfile(raw, self.sources / raw.name)
        self.pictures = self.root / "Pictures"
        self.pictures.mkdir()
        shutil.copyfile(RENAMED / "DSC_1261.jpg", self.pictures / "DSC_1261.jpg")

    def scan(self) -> dict:
        return scan_raw_directory(
            self.connection, self.sources, workers=1, fingerprint_mode="head-only", metadata_profile="matcher",
        )

    def source_id(self, name: str) -> str:
        return str(self.connection.execute(
            "SELECT raw_asset_id FROM raw_metadata_cache WHERE path = ?", (str(self.sources / name),)
        ).fetchone()[0])

    def test_add_raw_sources_binds_the_jpg_to_its_renamed_raw(self):
        self.assertEqual(self.scan()["indexed"], 3)
        decision = resolve_image(self.connection, self.pictures / "DSC_1261.jpg")
        self.assertEqual(decision.status, "auto_bound")
        self.assertEqual(decision.raw_asset_id, self.source_id("2026-08-18 Luna morning 001.dng"))
        # The other body and the burst neighbour were not even candidates.
        self.assertEqual(len(decision.ranked_candidates), 1)

    def test_importing_again_matches_from_the_catalog_without_reading(self):
        self.scan()
        first = resolve_image_batch(self.connection, [self.pictures], refresh=True)
        read: list[str] = []
        real = reverse_lookup.extract_image_candidate

        def spy(path, *args, **kwargs):
            read.append(Path(path).name)
            return real(path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "extract_image_candidate", spy):
            again = resolve_image_batch(self.connection, [self.pictures], refresh=True, skip_unchanged=True)
        self.assertEqual(read, [])
        self.assertEqual(again["status_counts"], first["status_counts"])
        self.assertEqual(again["status_counts"], {"auto_bound": 1})

    def test_a_source_read_before_capture_ids_is_read_again(self):
        self.assertEqual(self.scan()["indexed"], 3)
        self.assertEqual(self.scan()["unchanged"], 3)
        # As a catalog from before this stored it: no capture_ids at all.
        self.connection.execute(
            "UPDATE assets SET metadata_json = json_remove(metadata_json, '$.capture_ids') WHERE canonical_path = ?",
            (str(self.sources / "2026-08-18 Luna morning 001.dng"),),
        )
        self.connection.commit()
        self.assertNotIn(str(self.sources / "2026-08-18 Luna morning 001.dng"), load_raw_cache_index(self.connection))
        result = self.scan()
        self.assertEqual((result["indexed"], result["unchanged"]), (1, 2))
        decision = resolve_image(self.connection, self.pictures / "DSC_1261.jpg")
        self.assertEqual(decision.raw_asset_id, self.source_id("2026-08-18 Luna morning 001.dng"))

    def test_a_photo_read_before_capture_ids_is_read_again_on_import(self):
        self.scan()
        resolve_image_batch(self.connection, [self.pictures], refresh=True)
        self.connection.execute("UPDATE assets SET metadata_json = json_remove(metadata_json, '$.capture_ids') "
                                "WHERE asset_type = 'image'")
        self.connection.commit()
        read: list[str] = []
        real = reverse_lookup.extract_image_candidate

        def spy(path, *args, **kwargs):
            read.append(Path(path).name)
            return real(path, *args, **kwargs)

        with mock.patch.object(reverse_lookup, "extract_image_candidate", spy):
            resolve_image_batch(self.connection, [self.pictures], refresh=True, skip_unchanged=True)
        self.assertEqual(read, ["DSC_1261.jpg"])
        registry = get_registry(self.connection, self.pictures / "DSC_1261.jpg")
        self.assertEqual(registry["match_status"], "auto_bound")


if __name__ == "__main__":
    unittest.main()
