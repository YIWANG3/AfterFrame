"""Setting, clearing and undoing the location of several photos."""
from __future__ import annotations

import contextlib
import io
import json
import unittest
from pathlib import Path

import test_locations
from media_workspace import cli
from media_workspace.db import raw_pairs
from media_workspace.db.browse import _facet_clauses, get_facet_values
from media_workspace.db.detail import asset_detail
from media_workspace.db.locations import (
    clear_asset_locations,
    get_asset_location,
    list_map_points,
    manual_location_of_file,
    refresh_place_fields,
    selection_locations,
    set_asset_locations,
    set_manual_asset_location,
    undo_asset_locations,
    upsert_ai_asset_location,
    upsert_asset_location_from_metadata,
)
from media_workspace.db.stats import catalog_stats
from media_workspace.geo_resolver import ResolvedLocation

KYOTO = "wd:Q34600"
JERSEY_CITY = "wd:Q26339"
GOLDEN_GATE = "wd:Q44440"
PARIS = (48.85, 2.35)


class BatchLocationTests(unittest.TestCase):
    setUp = test_locations.LocationTestCase.setUp
    tearDown = test_locations.LocationTestCase.tearDown
    _import_image = test_locations.LocationTestCase._import_image
    _import_raw = test_locations.LocationTestCase._import_raw
    _rtree_count = test_locations.LocationTestCase._rtree_count

    def rows(self):
        columns = ("asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, accuracy_m, "
                   "precision_level, confidence, place_id, country_code, admin1, locality, landmark, resolver_version, city_key, city_en, city_zh")
        return [tuple(row) for row in self.connection.execute(f"SELECT {columns} FROM asset_locations ORDER BY asset_id")]

    def guess(self, asset_id, lat=35.0, lon=135.7):
        """An AI annotation with a place, and the row it resolved to."""
        self.connection.execute(
            "INSERT INTO asset_ai_annotations (asset_id, provider, model, location_json) VALUES (?, 'p', 'm', ?)",
            (asset_id, json.dumps({"landmark": "Kinkaku-ji", "country": "Japan", "confidence": 0.9})))
        upsert_ai_asset_location(self.connection, asset_id, ResolvedLocation(
            latitude=lat, longitude=lon, min_latitude=lat - .1, max_latitude=lat + .1, min_longitude=lon - .1, max_longitude=lon + .1,
            precision_level="exact", place_id="wd:Q270983", country_code="JP", confidence=0.9), resolver_version=1)
        self.connection.commit()

    def source(self, asset_id):
        row = get_asset_location(self.connection, asset_id)
        return row and row["source"]

    def test_several_photos_are_put_at_one_place_and_back(self):
        plain, gps, ai, earlier = (self._import_image(None, None), self._import_image(*PARIS),
                                   self._import_image(None, None), self._import_image(None, None))
        self.guess(ai)
        set_manual_asset_location(self.connection, earlier, 10.0, 20.0)
        before = self.rows()

        result = set_asset_locations(self.connection, [plain, gps, ai, earlier, plain, "gone"], place_id=KYOTO)
        self.assertEqual((result["updated"], result["kept"]), (4, 0))
        for asset_id in (plain, gps, ai, earlier):
            row = get_asset_location(self.connection, asset_id)
            self.assertEqual((row["source"], row["place_id"], row["precision_level"]), ("manual", KYOTO, "locality"))
        self.assertEqual(self._rtree_count(), 4)

        undone = undo_asset_locations(self.connection, json.loads(json.dumps(result["undo"])))
        self.assertEqual(undone, {"updated": 4})
        self.assertEqual(self.rows(), before)
        self.assertEqual(self._rtree_count(), 3)

    def test_photos_with_a_cameras_gps_can_be_left_where_they_are(self):
        raw = self._import_raw(*PARIS)
        plain, gps, of_raw = self._import_image(None, None), self._import_image(*PARIS), self._import_image(None, None, raw_asset_id=raw)
        self.assertEqual(selection_locations(self.connection, [plain, gps, of_raw]),
                         {"total": 3, "exif": 2, "manual": 0, "ai": 0, "none": 1})
        result = set_asset_locations(self.connection, [plain, gps, of_raw], place_id=KYOTO, keep_gps=True)
        self.assertEqual((result["updated"], result["kept"]), (1, 2))
        self.assertEqual([self.source(asset_id) for asset_id in (plain, gps, of_raw)], ["manual", "exif", "exif"])

    def test_coordinates_and_what_is_refused(self):
        photo = self._import_image(None, None)
        set_asset_locations(self.connection, [photo], latitude=25.6065, longitude=100.2676)
        row = get_asset_location(self.connection, photo)
        self.assertEqual((row["latitude"], row["longitude"], row["place_id"]), (25.6065, 100.2676, None))
        for bad in ({"place_id": "wd:Q0"}, {"latitude": 99.0, "longitude": 0.0}, {}):
            with self.assertRaises(ValueError):
                set_asset_locations(self.connection, [photo], **bad)

    def test_set_by_hand_wins_over_the_raws_gps_everywhere(self):
        raw = self._import_raw(*PARIS)
        photo = self._import_image(*PARIS, raw_asset_id=raw)
        set_asset_locations(self.connection, [photo], place_id=KYOTO)

        self.assertEqual(self.source(photo), "manual")
        [point] = [point for point in list_map_points(self.connection) if point["asset_id"] == photo]
        self.assertAlmostEqual(point["latitude"], 35.01, places=1)

        def found(filters):
            clause, params = _facet_clauses(filters)
            return [row[0] for row in self.connection.execute(f"SELECT assets.asset_id FROM assets WHERE asset_type = 'image'{clause}", params)]
        self.assertEqual(found({"country": "JP"}), [photo])
        self.assertEqual(found({"country": "FR"}), [])
        self.assertEqual(found({"location_source": "manual"}), [photo])
        self.assertEqual(found({"geo": {"mode": "place", "placeId": KYOTO}}), [photo])
        self.assertEqual([row["value"] for row in get_facet_values(self.connection)["cities"]], ["Kyoto"])
        self.assertEqual([city["city_en"] for city in catalog_stats(self.connection)["places"]["top_cities"]], ["Kyoto"])

    def test_a_merged_pair_is_one_photo(self):
        raw = self._import_raw(*PARIS)
        photo = self._import_image(None, None)
        self.connection.execute("INSERT INTO raw_pairs (image_asset_id, raw_asset_id) VALUES (?, ?)", (photo, raw))
        self.connection.commit()
        self.assertEqual(raw_pairs.expand_ids(self.connection, [photo]), [photo, raw])

        result = set_asset_locations(self.connection, [photo], place_id=KYOTO)
        self.assertEqual(result["updated"], 1)
        self.assertEqual({row[0] for row in self.connection.execute("SELECT asset_id FROM asset_locations WHERE source = 'manual'")}, {photo, raw})
        undo_asset_locations(self.connection, result["undo"])
        self.assertEqual([tuple(row) for row in self.connection.execute("SELECT asset_id, source FROM asset_locations")], [(raw, "exif")])

    def test_clear_takes_the_ais_guess_too_and_undo_brings_it_back(self):
        plain, gps, ai = self._import_image(None, None), self._import_image(*PARIS), self._import_image(None, None)
        self.guess(ai)
        set_asset_locations(self.connection, [gps], place_id=KYOTO)
        before = self.rows()

        result = clear_asset_locations(self.connection, [plain, gps, ai])
        self.assertEqual(result["updated"], 2, "nothing to take from the one without a location")
        self.assertEqual([self.source(asset_id) for asset_id in (plain, gps, ai)], [None, "exif", None])
        self.assertIsNone(self.connection.execute("SELECT location_json FROM asset_ai_annotations WHERE asset_id = ?", (ai,)).fetchone()[0])

        undo_asset_locations(self.connection, json.loads(json.dumps(result["undo"])))
        self.assertEqual(self.rows(), before)
        self.assertIn("Kinkaku-ji", self.connection.execute("SELECT location_json FROM asset_ai_annotations WHERE asset_id = ?", (ai,)).fetchone()[0])

    def test_clear_leaves_a_guess_the_cameras_gps_hides(self):
        photo = self._import_image(*PARIS)
        self.connection.execute(
            "INSERT INTO asset_ai_annotations (asset_id, provider, model, location_json) VALUES (?, 'p', 'm', '{\"country\": \"France\"}')", (photo,))
        self.assertEqual(clear_asset_locations(self.connection, [photo])["updated"], 0)
        self.assertIsNotNone(self.connection.execute("SELECT location_json FROM asset_ai_annotations").fetchone()[0])

    def test_a_picked_city_stays_that_city(self):
        photo = self._import_image(None, None)
        set_asset_locations(self.connection, [photo], place_id=JERSEY_CITY)

        def city():
            return self.connection.execute("SELECT city_key, city_en, country_code FROM asset_locations").fetchone()
        self.assertEqual(tuple(city()), ("Q26339", "Jersey City", "US"))
        refresh_place_fields(self.connection)  # an upgrade of the place data
        self.assertEqual(tuple(city()), ("Q26339", "Jersey City", "US"))

    def test_a_reread_of_the_file_leaves_it(self):
        photo = self._import_image(None, None)
        set_asset_locations(self.connection, [photo], place_id=KYOTO)
        upsert_asset_location_from_metadata(self.connection, photo, {"gps_latitude": PARIS[0], "gps_longitude": PARIS[1]})
        self.assertEqual(self.source(photo), "manual")

    def test_detail_names_a_place_set_by_hand(self):
        photo, gps = self._import_image(None, None), self._import_image(*PARIS)
        root = Path(self._tempdir.name)
        self.assertIsNone(asset_detail(self.connection, root, asset_id=photo)["location"])
        self.assertEqual(asset_detail(self.connection, root, asset_id=gps)["location"]["source"], "exif")
        set_asset_locations(self.connection, [photo], place_id=GOLDEN_GATE)
        location = asset_detail(self.connection, root, asset_id=photo)["location"]
        self.assertEqual((location["source"], location["place"]["name_en"], location["place"]["name_zh"], location["place"]["city_en"]),
                         ("manual", "Golden Gate Bridge", "金门大桥", "San Francisco"))

    def test_only_a_location_set_by_hand_goes_into_copies(self):
        photo, gps, ai = self._import_image(None, None), self._import_image(*PARIS), self._import_image(None, None)
        self.guess(ai)

        def of(asset_id):
            return manual_location_of_file(self.connection, str(Path(f"/photos/{asset_id}.jpg")))  # as the catalog stores it
        self.assertEqual([of(asset_id) for asset_id in (photo, gps, ai, "nobody")], [None] * 4)
        set_asset_locations(self.connection, [photo], latitude=1.5, longitude=2.5)
        self.assertEqual(of(photo), {"latitude": 1.5, "longitude": 2.5})

    def test_the_commands(self):
        photo = self._import_image(None, None)
        catalog = Path(self._tempdir.name) / "Library.afcatalog"

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(cli.main([argv[0], "--catalog", str(catalog), *argv[1:]]), 0)
            return json.loads(out.getvalue())
        self.assertEqual(run("search-places", "--query", "金门大桥")[0]["place_id"], GOLDEN_GATE)
        # An empty catalog of its own: what is asked is the wiring.
        self.assertEqual(run("set-asset-locations", "--asset-id", photo, "--place-id", KYOTO)["updated"], 0)
        self.assertEqual(run("set-asset-locations", "--asset-id", photo, "--clear")["updated"], 0)
        self.assertEqual(run("set-asset-locations", "--undo", '{"asset_ids": []}'), {"updated": 0})
        self.assertEqual(run("selection-locations", "--asset-id", photo)["total"], 0)
        self.assertIsNone(run("file-location", "--path", "/photos/a.jpg"))


if __name__ == "__main__":
    unittest.main()
