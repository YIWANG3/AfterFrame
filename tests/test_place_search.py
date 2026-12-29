"""Finding a place by name, for a location set by hand (place_search.py)."""
from __future__ import annotations

import hashlib
import unittest

from media_workspace import place_search
from media_workspace.geo_resolver import GAZETTEER_PATH

PAYLOAD = {
    "countries": [
        {"q": "Q17", "iso": "JP", "en": "Japan", "zh": "日本", "lat": 36.0, "lon": 138.0, "links": 380},
    ],
    "localities": [
        # Wikidata's `zh` label is Traditional here, as in the real file.
        {"q": "Q1490", "en": "Tokyo", "zh": "東京都", "lat": 35.68, "lon": 139.69, "country": "Q17", "links": 299},
        {"q": "Q34600", "en": "Kyoto", "zh": "京都市", "lat": 35.01, "lon": 135.77, "country": "Q17", "links": 258},
        {"q": "Q3", "en": "West Kyoto Hills", "lat": 35.0, "lon": 135.6, "country": "Q17", "links": 500},
        {"q": "Q72", "en": "Zürich", "zh": "蘇黎世", "lat": 47.37, "lon": 8.54, "links": 200},
        {"q": "Q26339", "en": "Jersey City", "zh": "泽西市", "lat": 40.71, "lon": -74.06, "links": 98},
    ],
    "landmarks": [
        {"q": "Q183536", "en": "Tokyo Tower", "zh": "东京铁塔", "lat": 35.6586, "lon": 139.7454, "country": "Q17", "links": 110},
        # In both lists: it is the city.
        {"q": "Q34600", "en": "Kyoto", "zh": "京都市", "lat": 35.01, "lon": 135.77, "country": "Q17", "links": 258},
    ],
}


class PlaceSearchTests(unittest.TestCase):
    def setUp(self):
        place_search.set_place_names_for_tests(PAYLOAD)
        self.addCleanup(place_search.set_place_names_for_tests, None)

    def ids(self, query, **kwargs):
        return [place["place_id"] for place in place_search.search_places(query, **kwargs)]

    def test_either_script_finds_a_place(self):
        self.assertEqual(self.ids("东京"), ["wd:Q1490", "wd:Q183536"])
        self.assertEqual(self.ids("東京"), ["wd:Q1490", "wd:Q183536"])
        self.assertEqual(place_search.search_places("tokyo")[0]["name_zh"], "东京都")

    def test_case_and_accents_do_not_matter(self):
        self.assertEqual(self.ids("ZURICH"), ["wd:Q72"])
        self.assertEqual(self.ids("zür"), ["wd:Q72"])

    def test_the_very_name_comes_before_a_better_known_place_with_it_inside(self):
        self.assertEqual(self.ids("kyoto"), ["wd:Q34600", "wd:Q3"])
        # 东京都 has 京都 in it; the city listed as a sight too is offered once.
        self.assertEqual(self.ids("京都"), ["wd:Q34600", "wd:Q1490"])

    def test_no_state_or_country_and_no_empty_query(self):
        self.assertEqual(self.ids("japan"), [])
        self.assertEqual(self.ids("日本"), [])
        self.assertEqual(self.ids("  "), [])
        self.assertEqual(self.ids("o", limit=2), self.ids("o")[:2])

    def test_a_sight_says_which_city_and_country_it_is_in(self):
        tower = place_search.search_places("tokyo tower")[0]
        self.assertEqual(tower["precision_level"], "exact")
        self.assertEqual(tower["country_code"], "JP")
        self.assertIsNotNone(tower["city_en"])
        self.assertIsNone(place_search.search_places("kyoto")[0]["city_en"])

    def test_typed_coordinates_are_a_place_without_a_name(self):
        for typed in ("25.6065, 100.2676", "25.6065 100.2676", "25.6065，100.2676", " 25.6065° , 100.2676° "):
            [place] = place_search.search_places(typed)
            self.assertEqual((place["place_id"], place["latitude"], place["longitude"]), (None, 25.6065, 100.2676))
            self.assertEqual(place["country_code"], "CN")
        for typed in ("95, 10", "0, 0", "12", "10, 200"):
            self.assertEqual(place_search.search_places(typed), [], typed)

    def test_a_city_resolves_to_itself_and_not_the_bigger_one_next_to_it(self):
        self.assertEqual(
            place_search.city_fields("wd:Q26339"), {"city_key": "Q26339", "city_en": "Jersey City", "city_zh": "泽西市"})
        self.assertIsNone(place_search.city_fields("wd:Q183536"))
        self.assertIsNone(place_search.resolve_place("wd:Q999999"))
        self.assertIsNone(place_search.resolve_place("Q1490"))


class ShippedIndexTests(unittest.TestCase):
    def test_the_index_is_of_the_gazetteer_that_ships(self):
        names = place_search.load_place_names()
        self.assertEqual(
            names.source_sha256, hashlib.sha256(GAZETTEER_PATH.read_bytes()).hexdigest(),
            "run python -m media_workspace.place_search")

    def test_places_people_photograph(self):
        for query, place_id in (("京都", "wd:Q34600"), ("金门大桥", "wd:Q44440"), ("大阪", "wd:Q35765"),
                                ("singapore", "wd:Q334"), ("香港", "wd:Q8646"), ("sao paulo", "wd:Q174")):
            self.assertEqual(place_search.search_places(query)[0]["place_id"], place_id, query)

    def test_cities_of_one_name_say_what_they_are_near(self):
        springfields = [place for place in place_search.search_places("springfield") if place["name_en"] == "Springfield"]
        self.assertGreater(len(springfields), 2)
        self.assertEqual(len({place["near_en"] for place in springfields}), len(springfields))


if __name__ == "__main__":
    unittest.main()
