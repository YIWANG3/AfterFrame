"""Finding a city or a sight by its name, for the location a user sets.

The offline basemap is too coarse to click a position on, and nobody knows a
photo's coordinates by heart. A location set by hand is therefore what an AI
one is: a named place of the gazetteer. Cities and sights only: the map shows
no marker for a state or a country, and its centre is no place a photo was
taken.

Searching the gazetteer itself would cost every sidecar half a second and
~390 MB (place_index.py has the story), so data/place_names.idx holds what the
search needs, most notable place first: one line of folded names per place,
scanned as bytes, and one line of JSON with the place. It is built from the
gazetteer and has to match it (tests/test_place_search.py checks):

    python -m media_workspace.place_search     # after the gazetteer changes
"""
from __future__ import annotations

import gzip
import hashlib
import json
import re
import struct
import unicodedata
import zlib
from pathlib import Path
from typing import Any

from .geo_resolver import _TIER_HALF_SIZE, GAZETTEER_PATH, ResolvedLocation, simplified

PLACE_NAMES_PATH = Path(__file__).parent / "data" / "place_names.idx"
_MAGIC = b"AFNAMES1\n"
_SEP = "\x1f"  # around every name of a line, so a scan can ask for a whole name or a name's start
_LETTERS = str.maketrans({
    "ø": "o", "ł": "l", "đ": "d", "ð": "d", "ı": "i", "æ": "ae", "œ": "oe", "þ": "th",
    "'": None, "’": None, "‘": None, "ʻ": None, "ʼ": None, "`": None, ".": None, "·": None, "・": None,
    "-": " ", "–": " ", ",": " ", _SEP: " ", "\n": " ",
})
_CITY_SUFFIX = re.compile(r"(?<=..)[市县区镇乡村町]$")
_COORDINATES = re.compile(r"\s*([-+]?\d{1,2}(?:\.\d+)?)\s*°?\s*[,，\s]\s*([-+]?\d{1,3}(?:\.\d+)?)\s*°?\s*")


def fold(text: str) -> str:
    """What names are compared as: no case, no accents (Zürich, São Paulo),
    Simplified Chinese (Wikidata's `zh` labels mix both scripts: 東京都)."""
    plain = unicodedata.normalize("NFKD", str(text)).casefold()
    plain = "".join(char for char in plain if not unicodedata.combining(char))
    return " ".join((simplified(plain.translate(_LETTERS)) or "").split())


class PlaceNames:
    def __init__(self, data: bytes):
        if not data.startswith(_MAGIC):
            raise ValueError("not a place name index")
        sizes = struct.unpack_from("<3I", data, len(_MAGIC))
        at = len(_MAGIC) + 12
        parts = []
        for size in sizes:
            parts.append(zlib.decompress(memoryview(data)[at:at + size]))
            at += size
        header = json.loads(parts[0])
        self.source_sha256: str = header["source_sha256"]
        self._names: bytes = parts[1]
        self._places: bytes = parts[2]
        # Where each place's line starts, for the line a name was found on.
        self._lines = _line_starts(self._places)

    def _place(self, line: int) -> dict[str, Any]:
        q, sight, lat, lon, en, zh = json.loads(self._places[self._lines[line]:self._lines[line + 1]])
        return {"q": q, "precision_level": "exact" if sight else "locality", "lat": lat, "lon": lon, "en": en, "zh": zh}

    def _scan(self, pattern: bytes, limit: int, seen: set[int]) -> list[dict[str, Any]]:
        """The first `limit` places with `pattern` among their names, not in
        `seen` (which they join). The lines are in the order of notability."""
        found: list[dict[str, Any]] = []
        names = self._names
        line = counted = 0
        at = names.find(pattern)
        while at >= 0 and len(found) < limit:
            line += names.count(b"\n", counted, at)
            counted = at
            if line not in seen:
                seen.add(line)
                found.append(self._place(line))
            end = names.find(b"\n", at)
            at = names.find(pattern, end)
        return found

    def named(self, name: str, limit: int) -> list[dict[str, Any]]:
        """Places by that very name, most notable first."""
        return self._scan(f"{_SEP}{fold(name)}{_SEP}".encode(), limit, set())

    def search(self, query: str, limit: int) -> list[dict[str, Any]]:
        """Places by that very name, then whose name starts with it, then with
        a word that does, then with it anywhere; each most notable first."""
        needle = fold(query)
        if not needle:
            return []
        found: list[dict[str, Any]] = []
        seen: set[int] = set()
        for pattern in (f"{_SEP}{needle}{_SEP}", f"{_SEP}{needle}", f" {needle}", needle):
            if len(found) < limit:
                found += self._scan(pattern.encode(), limit - len(found), seen)
        return found

    def get(self, q: str) -> dict[str, Any] | None:
        at = self._places.find(f'["{q}",'.encode())
        if at < 0:
            return None
        return self._place(self._places.count(b"\n", 0, at))


def _line_starts(text: bytes) -> list[int]:
    starts = [0]
    at = text.find(b"\n")
    while at >= 0:
        starts.append(at + 1)
        at = text.find(b"\n", at + 1)
    return starts


def pack(payload: dict[str, Any], source_sha256: str = "") -> bytes:
    places: dict[str, tuple[int, int, dict[str, Any]]] = {}
    for sight, tier in enumerate(("localities", "landmarks")):
        for item in payload.get(tier, []):
            # In both lists (a city that is a sight too), it is the city.
            places.setdefault(item["q"], (int(item.get("links") or 0), sight, item))
    names: list[str] = []
    lines: list[str] = []
    for _links, sight, item in sorted(places.values(), key=lambda place: (-place[0], place[2]["q"])):
        en, zh = item.get("en"), simplified(item.get("zh"))
        folded = [fold(name) for name in (en, zh, *item.get("aliases", [])) if name]
        if zh and not sight:
            # 京都市 is asked for as 京都, and is that very name.
            folded.append(_CITY_SUFFIX.sub("", fold(zh)))
        names.append(f"{_SEP}{_SEP.join(dict.fromkeys(folded))}{_SEP}\n")
        lines.append(json.dumps(
            [item["q"], sight, float(item["lat"]), float(item["lon"]), en, zh],
            ensure_ascii=False, separators=(",", ":"),
        ) + "\n")
    parts = [zlib.compress(text.encode(), 9) for text in (json.dumps({"source_sha256": source_sha256}), "".join(names), "".join(lines))]
    return _MAGIC + struct.pack("<3I", *map(len, parts)) + b"".join(parts)


def build(gazetteer_path: Path = GAZETTEER_PATH, out_path: Path = PLACE_NAMES_PATH) -> int:
    source = gazetteer_path.read_bytes()
    data = pack(json.loads(gzip.decompress(source)), hashlib.sha256(source).hexdigest())
    out_path.write_bytes(data)
    return len(data)


_names: PlaceNames | None = None
_load_failed = False


def load_place_names() -> PlaceNames | None:
    """Lazy singleton; None when the file is missing or unreadable."""
    global _names, _load_failed
    if _names is not None or _load_failed:
        return _names
    try:
        _names = PlaceNames(PLACE_NAMES_PATH.read_bytes())
    except (OSError, ValueError, KeyError, struct.error, zlib.error):
        _load_failed = True
    return _names


def set_place_names_for_tests(payload: dict[str, Any] | None) -> None:
    global _names, _load_failed
    _names = PlaceNames(pack(payload)) if payload is not None else None
    _load_failed = False


def _coordinates(query: str) -> dict[str, Any] | None:
    """"25.6065, 100.2676", as a map app copies it: for the places the
    gazetteer lacks. Latitude first."""
    typed = _COORDINATES.fullmatch(str(query))
    if typed is None:
        return None
    lat, lon = float(typed[1]), float(typed[2])
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
        return None
    return {"q": None, "precision_level": "exact", "lat": lat, "lon": lon, "en": None, "zh": None}


def _described(place: dict[str, Any]) -> dict[str, Any]:
    """A place as the app shows it: its names (none for bare coordinates), and
    the city and the country it is in, the ones the filters go by."""
    from .discover import load_reverse_geocoder

    geocoder = load_reverse_geocoder()
    around = (geocoder.lookup(place["lat"], place["lon"]) if geocoder else None) or {}
    in_city = place["precision_level"] == "exact" and around.get("tier") == "locality" and around.get("key") != place["q"]
    return {
        "place_id": f"wd:{place['q']}" if place["q"] else None,
        "precision_level": place["precision_level"],
        "latitude": place["lat"],
        "longitude": place["lon"],
        "name_en": place["en"] or place["zh"],
        "name_zh": place["zh"] or place["en"],
        "city_en": around["en"] if in_city else None,
        "city_zh": simplified(around["zh"]) if in_city else None,
        "country_en": around.get("country_en"),
        "country_zh": simplified(around.get("country_zh")),
        "country_code": around.get("country_iso"),
    }


def _tell_apart(found: list[dict[str, Any]]) -> None:
    """Cities of one name in one country (the Springfields) also say which
    better known city they are near: the gazetteer has no state for a city,
    and the nearest state's centre is often another state's."""
    from .discover import load_reverse_geocoder

    by_name: dict[tuple, list[dict[str, Any]]] = {}
    for place in found:
        if place["precision_level"] == "locality":
            by_name.setdefault((place["name_en"], place["country_code"]), []).append(place)
    geocoder = load_reverse_geocoder()
    for same in by_name.values():
        if len(same) < 2 or geocoder is None:
            continue
        for place in same:
            around = geocoder.localities.within(place["latitude"], place["longitude"], 150.0)
            others = [item for item, _km in around if item.get("en") != place["name_en"]]
            if others:
                known = max(others, key=lambda item: item.get("links") or 0)
                place["near_en"] = known.get("en")
                place["near_zh"] = simplified(known.get("zh")) or known.get("en")


def search_places(query: str, limit: int = 10) -> list[dict[str, Any]]:
    typed = _coordinates(query)
    if typed is not None:
        return [_described(typed)]
    names = load_place_names()
    if names is None:
        return []
    found = [_described(place) for place in names.search(query, limit)]
    _tell_apart(found)
    return found


def _by_id(place_id: str | None) -> dict[str, Any] | None:
    names = load_place_names()
    if names is None or not str(place_id or "").startswith("wd:"):
        return None
    return names.get(str(place_id)[3:])


def describe_location(place_id: str | None, latitude: float, longitude: float) -> dict[str, Any]:
    """A stored location as the app shows it, by its place or its coordinates."""
    return _described(_by_id(place_id) or {
        "q": None, "precision_level": "exact", "lat": latitude, "lon": longitude, "en": None, "zh": None,
    })


def city_fields(place_id: str | None) -> dict[str, str | None] | None:
    """The city filter's columns for a photo put in a city by name: that very
    city, where its coordinates alone could give the bigger one next to it
    (Jersey City: New York). None for a sight, and without the place."""
    place = _by_id(place_id)
    if place is None or place["precision_level"] != "locality":
        return None
    en = place["en"] or place["zh"]
    return {"city_key": place["q"], "city_en": en, "city_zh": place["zh"] or en}


def resolve_place(place_id: str | None) -> ResolvedLocation | None:
    """A place that was found, as the location to write."""
    place = _by_id(place_id)
    if place is None:
        return None
    lat, lon, half = place["lat"], place["lon"], _TIER_HALF_SIZE[place["precision_level"]]
    return ResolvedLocation(
        latitude=lat, longitude=lon,
        min_latitude=max(-90.0, lat - half), max_latitude=min(90.0, lat + half),
        min_longitude=max(-180.0, lon - half), max_longitude=min(180.0, lon + half),
        precision_level=place["precision_level"], place_id=f"wd:{place['q']}",
        country_code=None, confidence=None,
    )


if __name__ == "__main__":
    print(f"{PLACE_NAMES_PATH}: {build() / 1e6:.1f} MB")
