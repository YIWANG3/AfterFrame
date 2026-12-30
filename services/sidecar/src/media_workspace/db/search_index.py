"""The text index behind the search box.

One row per photo in `search_index`, an FTS5 table whose columns are the
places a word can be found in: who is in it, its tags, where it was taken, the
collections it is in, the writing in it, its caption, its file and folder
names, its camera and lens, and when it was taken. What the box means by a
word is therefore a word ("cat" is not "location"), in either language where
the library knows both.

The index is derived: nothing is lost with it. More than a hundred statements
write to what it is made of, so none of them has to know about it. Triggers
note the photos whose words may have changed in `search_dirty`; refresh()
rebuilds those rows, before a search and whenever the sidecar is idle.
"""
from __future__ import annotations

import json
import re
import sqlite3
import string
import sys
import threading
import unicodedata
from collections import defaultdict
from collections.abc import Callable, Iterable
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

from ..formats import IMPORTABLE_EXTENSIONS
from .tags import literal_like

# Raise it when documents or tokenizing change: every row is then rebuilt.
INDEX_VERSION = 2
_VERSION_KEY = "search_index_version"
COLUMNS = ("who", "tag", "place", "album", "seen", "caption", "file", "gear", "taken")

# doc_id rather than assets.rowid, which a VACUUM may hand out anew.
_TABLES = (
    "CREATE TABLE IF NOT EXISTS search_docs (doc_id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL UNIQUE)",
    "CREATE TABLE IF NOT EXISTS search_dirty (asset_id TEXT PRIMARY KEY) WITHOUT ROWID",
    f"""CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
        {', '.join(COLUMNS)}, tokenize = 'porter unicode61 remove_diacritics 2', prefix = '2 3')""",
)

def _note(photos: str) -> str:
    """Note the photos a SELECT names. A statement's own conflict policy takes
    the place of any in the triggers it fires, and an upsert's is to fail: OR
    IGNORE here would do nothing, so no photo is noted twice."""
    return f"""INSERT INTO search_dirty (asset_id) SELECT DISTINCT asset_id FROM ({photos}) AS photo
               WHERE NOT EXISTS (SELECT 1 FROM search_dirty WHERE asset_id = photo.asset_id)"""


def _own(table: str, *events: str) -> list[tuple[str, str, str, str]]:
    """Triggers for a table that has the photo's asset_id in each row."""
    return [(f"{table}_{event.split()[0].lower()}", event, table,
             f"SELECT {'old' if event == 'DELETE' else 'new'}.asset_id AS asset_id") for event in events]


def _located(asset_ids: str) -> str:
    """The photos that are where a location says: its own, and its RAW's JPEG."""
    return (f"SELECT asset_id FROM assets WHERE asset_id IN ({asset_ids}) "
            f"UNION SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id IN ({asset_ids})")


_OF_FACE = "SELECT asset_id FROM asset_faces WHERE face_id"
_OF_TAG = "SELECT asset_id FROM asset_tags WHERE tag"
# (name, event, table, the photos it touches). A cascade deletes the rows below
# it one by one, and their triggers run.
_TRIGGERS = (
    *_own("assets", "INSERT", "DELETE",
          "UPDATE OF stem, canonical_path, metadata_json, user_description, fingerprint, file_size, modified_time"),
    *_own("asset_tags", "INSERT", "UPDATE", "DELETE"),
    *_own("asset_ai_annotations", "INSERT", "UPDATE OF caption, detected_text", "DELETE"),
    *_own("asset_local_text", "INSERT", "UPDATE", "DELETE"),
    ("asset_locations_insert", "INSERT", "asset_locations", _located("new.asset_id")),
    ("asset_locations_update", "UPDATE", "asset_locations", _located("old.asset_id, new.asset_id")),
    ("asset_locations_delete", "DELETE", "asset_locations", _located("old.asset_id")),
    ("raw_insert", "INSERT", "image_lookup_registry", "SELECT new.image_asset_id AS asset_id WHERE new.raw_asset_id IS NOT NULL"),
    ("raw_update", "UPDATE OF raw_asset_id", "image_lookup_registry",
     "SELECT new.image_asset_id AS asset_id WHERE new.raw_asset_id IS NOT old.raw_asset_id"),
    *_own("collection_items", "INSERT", "DELETE"),
    *_own("asset_faces", "DELETE"),
    ("person_group_faces_insert", "INSERT", "person_group_faces", f"{_OF_FACE} = new.face_id"),
    ("person_group_faces_update", "UPDATE", "person_group_faces", f"{_OF_FACE} IN (old.face_id, new.face_id)"),
    ("person_group_faces_delete", "DELETE", "person_group_faces", f"{_OF_FACE} = old.face_id"),
    ("person_groups_update", "UPDATE OF name, state", "person_groups",
     "SELECT f.asset_id FROM person_group_faces gf JOIN asset_faces f ON f.face_id = gf.face_id WHERE gf.group_id = new.group_id"),
    ("collections_update", "UPDATE OF name", "collections",
     "SELECT asset_id FROM collection_items WHERE collection_id = new.collection_id"),
    ("tag_aliases_insert", "INSERT", "tag_aliases", f"{_OF_TAG} = new.tag"),
    ("tag_aliases_update", "UPDATE", "tag_aliases", f"{_OF_TAG} IN (old.tag, new.tag)"),
    ("tag_aliases_delete", "DELETE", "tag_aliases", f"{_OF_TAG} = old.tag"),
)
_TRIGGER_STATEMENTS = tuple(
    f"CREATE TRIGGER search_{name} AFTER {event} ON {table} BEGIN {_note(photos)}; END" for name, event, table, photos in _TRIGGERS
)
# Part of the init stamp (core._init_stamp): changing any of it brings every
# catalog through install() once more.
DEFINITION = (INDEX_VERSION, _TABLES, _TRIGGER_STATEMENTS)


def install(connection: sqlite3.Connection) -> None:
    """The tables and triggers, as this version of the app defines them. After
    the columns the triggers name exist. Rows are built by refresh()."""
    for name, in connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'search!_%' ESCAPE '!'"
    ).fetchall():
        connection.execute(f'DROP TRIGGER "{name}"')
    row = connection.execute("SELECT value_json FROM app_settings WHERE setting_key = ?", (_VERSION_KEY,)).fetchone()
    if row is None or row[0] != str(INDEX_VERSION):
        for table in ("search_index", "search_docs", "search_dirty"):
            connection.execute(f"DROP TABLE IF EXISTS {table}")
        for statement in _TABLES:
            connection.execute(statement)
        connection.execute(_note("SELECT asset_id FROM assets"))
        connection.execute(
            "INSERT INTO app_settings (setting_key, value_json) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json",
            (_VERSION_KEY, str(INDEX_VERSION)),
        )
    for statement in _TRIGGER_STATEMENTS:
        connection.execute(statement)


# ── words ───────────────────────────────────────────────────────────────────
# Chinese, Japanese and Korean are written without spaces, and a tokenizer
# takes a run of them for one word. Each character is indexed as a word of its
# own and a query asks for them side by side, so one or two are enough to find.
_CJK = "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af"
_CJK_CHAR = re.compile(f"([{_CJK}])")
_SCRIPT_RUN = re.compile(f"[{_CJK}]+|[^{_CJK}]+")
_DATE = re.compile(r"\d[年月日号]")
_WRITTEN_DATE = re.compile(r"(\d{4})[-./](\d{1,2})(?:[-./](\d{1,2}))?")
# XF35mmF1.4 is asked for as 35mm or f/1.4, RF70-200mm as 70-200.
_IN_MODEL = re.compile(r"(?<=\d)(?=[A-Za-z])|(?<=[A-Za-z])(?=\d)|(?<=[a-z])(?=[A-Z])")
# One number: f/2 is not f/2.8. A date with dots is several.
_DECIMAL = re.compile(r"(?<![\d.])(\d{1,3})\.(\d{1,2})(?![\d.])")
_CONTRACTION = re.compile(r"(?<=[A-Za-z])['’](?=(?:t|s|re|ve|ll|d|m)\b)", re.IGNORECASE)
# A character that is a word by itself, as in "36 张": kept once more, marked.
_ALONE = re.compile(f"(?<![{_CJK}])[{_CJK}](?![{_CJK}])")
_ALONE_MARK = "q"
_BREAK = " \x1f "  # between two values of one column
_BREAK_WORD = "zxbreakxz"  # what a phrase can't reach across


# A place on disk: /Volumes/Photos/2025-11-03, C:\Photos, \\nas\photos.
ON_DISK = re.compile(r"//?[^/]+/|[A-Za-z]:[\\/]|\\\\")
# And a whole file's name: IMG_2025-01-02.jpg.
FILE_NAME = re.compile(rf"[^/\\\s][^/\\]*(?:{'|'.join(map(re.escape, sorted(IMPORTABLE_EXTENSIONS)))})", re.IGNORECASE)


# In small letters as SQLite's lower() and LIKE have it: A to Z and no others.
SMALL = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)


def stem_of(name: str) -> str | None:
    """A whole file's name without its extension; None for anything else."""
    return name[:name.rindex(".")] if FILE_NAME.fullmatch(name) else None


def on_disk(path: str, *, starts: bool = False, ends: bool = False) -> tuple[str, list[object]]:
    """The photos with this in their path, written with either slash, in one
    letter or a letter and its accent. A file's is also its JPEG's, which is
    the photo in the grid where the RAW has one."""
    path = path.replace("\\", "/")
    ways = [literal_like(way)[starts:-1 if ends else None] for way in dict.fromkeys((unicodedata.normalize("NFC", path), unicodedata.normalize("NFD", path)))]
    like = " OR ".join(["REPLACE(canonical_path, '\\', '/') LIKE ? ESCAPE '!'"] * len(ways))
    photos = f"SELECT asset_id FROM assets WHERE {like}"
    if not FILE_NAME.fullmatch(path.rpartition("/")[2]):
        return photos, [*ways]
    return f"{photos} UNION SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id IN ({photos})", [*ways, *ways]


def spaced(text: object) -> str:
    """Text as both the index and a query spell it."""
    from ..geo_resolver import simplified

    plain = simplified(unicodedata.normalize("NFKC", str(text or ""))) or ""
    plain = _DECIMAL.sub(r"\1dot\2", _CONTRACTION.sub("", plain.replace("_", " ")))
    return _CJK_CHAR.sub(r" \1 ", plain).replace("\x1f", _BREAK_WORD)


def _joined(values: Iterable[object]) -> str:
    texts = dict.fromkeys(str(value) for value in values if value)
    alone = {char: None for text in texts for char in _ALONE.findall(text)}
    return " ".join((spaced(_BREAK.join(texts)), *(f"{_BREAK_WORD} {spaced(char).strip()}{_ALONE_MARK}" for char in alone)))


def _phrase(text: str) -> str | None:
    words = spaced(text).replace('"', " ")
    return f'"{" ".join(words.split())}"' if any(char.isalnum() for char in words) else None


# Names are not inflected: marking is no Mark II, marching no March and roses
# are no Rose. The tokenizer reduces every word to its stem, but not one that
# ends in a digit, so in these columns a word of letters is written with one.
_NAMES = ("who", "gear", "taken")
_LETTERS = re.compile(r"\b[A-Za-z]{3,}\b")


def _as_named(text: str) -> str:
    return _LETTERS.sub(r"\g<0>0", text)


def _anywhere(text: str) -> str | None:
    """A phrase in any column, however that one spells it."""
    whole = _phrase(text)
    if whole is None or (named := _as_named(whole)) == whole:
        return whole
    return f"({whole} OR {{{' '.join(_NAMES)}}} : {named})"


# One Chinese character is part of too many names of places, and of folders
# and collections called after them: 山 is in 旧金山. There it has to be alone.
_ONE_CHARACTER = "{who tag seen caption}"


@lru_cache(maxsize=1)
def scene_words() -> dict[str, str]:
    """What photos show, and the app's own tags: Chinese name → English one."""
    data = Path(__file__).parents[1] / "data"
    words = json.loads((data / "scene_words.json").read_text(encoding="utf-8"))["words"]
    concepts = json.loads((data / "tag_vocabulary.json").read_text(encoding="utf-8"))["concepts"]
    return words | {concept["zh"]: concept["en"] for concept in concepts}


@lru_cache(maxsize=1)
def _everyday() -> frozenset[str]:
    return frozenset(word.lower() for pair in scene_words().items() for word in pair)


@lru_cache(maxsize=1024)
def sight(name: str) -> str | None:
    """The English name of a sight, not of a town called Sunset. Nor of an
    everyday word: there is a Märket in the sea and an air base called 海鸥."""
    from ..place_search import fold, load_place_names

    if len(name) < 2 or name.lower() in _everyday() or (names := load_place_names()) is None:
        return None
    wanted = fold(name)
    return next((place["en"] for place in names.named(name, 3)
                 if place["en"] and place["precision_level"] == "exact" and wanted in (fold(place["en"]), fold(place["zh"] or ""))), None)


# 东京塔 and 东京站 are of the city, and names of their own.
KIND_OF_SIGHT = r"(?:铁?塔|(?:火?车)?站|大?桥|[港湾寺庙宫城湖山岛]|城堡|古[城镇]|老街|(?:动物|植物)?公?园|机场|博物馆|美术馆|大?教堂|神社|大学|图书馆|歌?剧院|大厦|码头|体育[场馆])"
_CHINESE_NAME = re.compile(f"[{_CJK}·]{{2,}}")
_IN_A_CITY = re.compile(KIND_OF_SIGHT)


class Sight(NamedTuple):
    english: str | None
    city: str = ""  # of one that is on no list: the city it is named after,
    kind: str = ""  # and what it is


@lru_cache(maxsize=1024)
def chinese_sight(term: str) -> Sight | None:
    """金门大桥 is written on its photos as Golden Gate Bridge, and 巴黎塔,
    which is on no list, as a Paris tower."""
    from ..place_search import load_place_names

    if term in scene_words() or not _CHINESE_NAME.fullmatch(term) or (names := load_place_names()) is None:
        return None
    if english := sight(term):
        return Sight(english)
    for at in range(2, len(term)):
        if _IN_A_CITY.fullmatch(term, at):
            city = next(iter(names.named(term[:at], 1)), None)
            if city and city["en"] and city["precision_level"] == "locality":
                kind = scene_words().get(term[at:])
                return Sight(f"{city['en']} {kind}" if kind else None, term[:at], term[at:])
    return None


def term_query(term: str) -> str | None:
    """The FTS5 expression for one term; None when it holds no word at all."""
    whole = _anywhere(term)
    if whole is None:
        return None
    ways = [whole]
    if len(term) == 1 and _CJK_CHAR.match(term):
        ways = [f"{_ONE_CHARACTER} : {whole}", f'"{spaced(term).strip()}{_ALONE_MARK}"']
    if english := scene_words().get(term):  # tags and captions are often in English: 灯笼, a lantern
        ways.append(f"{{tag caption}} : {_phrase(english)}")
    elif named := chinese_sight(term):
        if named.english:  # a folder or a collection called that may hold anything
            ways.append(f"{{tag place caption}} : {_phrase(named.english)}")
        if named.city:  # a tower in Paris
            ways.append(f"({_anywhere(named.city)} AND {term_query(named.kind)})")
    if date := _WRITTEN_DATE.fullmatch(term):
        ways.append(f"taken : {_phrase('-'.join(part.zfill(2) for part in date.groups() if part))}")
    elif _DATE.search(term):  # one date, not a number and a word
        ways.append(f"taken : {_phrase(re.sub(r'(?<=[年月])0(?=[1-9])', '', term))}")
    else:
        runs = [phrase for run in _SCRIPT_RUN.findall(term) if (phrase := _anywhere(run))]
        if len(runs) > 1:  # "R5M2纽约" are two words
            ways.append(f"({' AND '.join(runs)})")
        if (apart := _IN_MODEL.sub(" ", term)) != term:
            ways.append(f"gear : {_as_named(_phrase(apart) or '')}")
    ways = list(dict.fromkeys(ways))
    return f"({' OR '.join(ways)})" if len(ways) > 1 else whole


@lru_cache(maxsize=256)
def _is_own_stem(phrase: str) -> bool:
    """Whether the tokenizer leaves the end of it as it is written."""
    ends = []
    with closing(sqlite3.connect(":memory:")) as connection:
        for name, stemmer in (("stems", "porter "), ("words", "")):
            connection.execute(f"CREATE VIRTUAL TABLE {name} USING fts5(text, tokenize = '{stemmer}unicode61 remove_diacritics 2')")
            connection.execute(f"CREATE VIRTUAL TABLE {name}_in USING fts5vocab({name}, 'instance')")
            connection.execute(f"INSERT INTO {name} VALUES (?)", (phrase,))
            ends.append(connection.execute(f"SELECT term FROM {name}_in ORDER BY offset DESC LIMIT 1").fetchone())
    return ends[0] == ends[1]


def starts_query(term: str) -> str | None:
    """The same for a word that may still be being typed ("tok"), or None for
    one that can't: Chinese finds the first characters of a name anyway. Nor
    one the tokenizer takes the end off: "pas" would find what starts with pa,
    "marking" what starts with mark."""
    if len(term) < 2 or not (term[-1].isascii() and term[-1].isalnum()):
        return None
    whole = _phrase(term)
    return f"{whole} *" if whole and _is_own_stem(whole) else None


def stem_starts_query(term: str) -> str | None:
    """Words are kept by their stem, so one typed almost to its end can be
    longer than what is kept: "governmen" and govern. What its stem surely
    starts with, for a caller that then looks for the letters themselves."""
    if len(term) < 3 or not (term.isascii() and term.isalpha()):
        return None
    # A stem ends in i where the word has y.
    return f'"{term[:max(3, len(term) - 4)].lower().rstrip("y")}" *'


# ── documents ───────────────────────────────────────────────────────────────
_MONTHS = "January February March April May June July August September October November December".split()

# What people write for a country the data has by another name.
_COUNTRY_ALSO = {
    "AE": ("UAE", "阿联酋"), "CN": ("中国",), "GB": ("UK",), "KP": ("朝鲜",), "KR": ("韩国",), "TW": ("台湾",), "US": ("USA",),
}
_CITY_ALSO = {"Los Angeles": "LA", "New York City": "NYC", "San Francisco": "SF"}
# By what the make a camera writes holds, in small letters.
_MAKES = {
    "apple": "苹果", "canon": "佳能", "dji": "大疆", "fujifilm": "富士", "hasselblad": "哈苏", "honor": "荣耀", "huawei": "华为",
    "insta360": "影石", "leica": "徕卡", "nikon": "尼康", "olympus": "奥林巴斯", "om digital": "奥林巴斯", "panasonic": "松下",
    "pentax": "宾得", "phase one": "飞思", "ricoh": "理光", "sigma": "适马", "sony": "索尼", "xiaomi": "小米",
}
_MARK = re.compile(r"(?<=\d)m([2-5])\b")  # EOS R6m2 is the R6 Mark II
_ROMAN = {"2": "II", "3": "III", "4": "IV", "5": "V"}


@lru_cache(maxsize=1)
def _countries() -> dict[str, tuple[str, ...]]:
    from ..geo_resolver import COUNTRY_NAMES_PATH

    try:
        names = json.loads(COUNTRY_NAMES_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        names = {}
    return {code: tuple(name for name in (item.get("en"), item.get("zh"), *_COUNTRY_ALSO.get(code, ())) if name)
            for code, item in names.items()}


@lru_cache(maxsize=4096)
def _sight_names(place_id: str | None, landmark: str) -> tuple[str, ...]:
    """A sight in both languages. An AI location names it in English only."""
    from ..place_search import fold, load_place_names

    names = load_place_names()
    if names is None:
        return ()
    wanted = fold(landmark)
    place = names.get(place_id[3:]) if place_id and place_id.startswith("wd:") else None
    # The location may be the city around it.
    if place is None or wanted not in (fold(place["en"] or ""), fold(place["zh"] or "")):
        place = next((item for item in names.search(landmark, 3) if wanted in (fold(item["en"] or ""), fold(item["zh"] or ""))), None)
    return tuple(name for name in (place["en"], place["zh"]) if name) if place else ()


def _city_name(name: str | None) -> str | None:
    """东京都 is asked for as 东京, and holds 京都, which is another city."""
    return name[:-1] if name and len(name) > 2 and name[-1] in "都市" else name


def country_names(code: str | None) -> tuple[str, ...]:
    return _countries().get(code or "", ())


def city_names(city_en: str | None, city_zh: str | None) -> tuple[str, ...]:
    return tuple(dict.fromkeys(name for name in (city_en, _CITY_ALSO.get(city_en or ""), _city_name(city_zh)) if name))


def _gear(make: str | None, model: str | None, lens: str | None) -> list[str]:
    names = [name for name in (model, lens) if name]
    names += [marked for name in names if (marked := _MARK.sub(lambda found: f" Mark {_ROMAN[found[1]]}", name)) != name]
    names += [apart for name in names if (apart := _IN_MODEL.sub(" ", name)) != name]
    made_by = str(make or "").lower()
    return [str(make or ""), *(name for written, name in _MAKES.items() if written in made_by), *names]


def _taken(stamp: str | None) -> str:
    match = re.match(r"(\d{4})-(\d\d)-(\d\d)", str(stamp or ""))
    if not match or not 1 <= int(match[2]) <= 12:
        return ""
    year, month, day = (int(part) for part in match.groups())
    name = _MONTHS[month - 1]
    return _BREAK.join((f"{year}年{month}月{day}日", match[0], match[0].replace("-", ""), f"{name} {year}", f"{name[:3]} {year}"))


def _documents(connection: sqlite3.Connection, asset_ids: list[str]) -> list[tuple[str, tuple[str, ...]]]:
    """(asset_id, a text for each of COLUMNS) of the photos that are in the
    catalog; one deleted since has none."""
    from .facets import _LOCATION_OWNER, LOCAL_TEXT_SQL

    wanted = json.dumps(asset_ids)
    among = "IN (SELECT value FROM json_each(?))"

    def gathered(sql: str) -> dict[str, list[str]]:
        found: dict[str, list[str]] = defaultdict(list)
        for asset_id, *values in connection.execute(sql, (wanted,)):
            found[asset_id].extend(value for value in values if value)
        return found

    people = gathered(f"""
        SELECT f.asset_id, pg.name FROM asset_faces f
        JOIN person_group_faces gf ON gf.face_id = f.face_id AND gf.membership_state != 'rejected'
        JOIN person_groups pg ON pg.group_id = gf.group_id AND pg.state != 'ignored'
        WHERE f.asset_id {among} AND pg.name IS NOT NULL""")
    tags = gathered(f"""
        SELECT st.asset_id, st.tag, al.alias FROM asset_tags st
        LEFT JOIN tag_aliases al ON al.tag = st.tag WHERE st.asset_id {among}""")
    albums = gathered(f"""
        SELECT ci.asset_id, c.name FROM collection_items ci
        JOIN collections c ON c.collection_id = ci.collection_id WHERE ci.asset_id {among}""")
    places: dict[str, list[str | None]] = defaultdict(list)
    for asset_id, city_en, city_zh, admin, locality, landmark, code, place_id in connection.execute(f"""
        SELECT assets.asset_id, loc.city_en, loc.city_zh, loc.admin1, loc.locality, loc.landmark, loc.country_code, loc.place_id
        FROM assets JOIN asset_locations AS loc ON loc.asset_id = {_LOCATION_OWNER} WHERE assets.asset_id {among}""", (wanted,)):
        places[asset_id] += [*city_names(city_en, city_zh), admin, locality, landmark, *country_names(code)]
        if landmark:
            places[asset_id] += _sight_names(place_id, landmark)

    found: list[tuple[str, tuple[str, ...]]] = []
    for row in connection.execute(f"""
        SELECT assets.asset_id, assets.stem, assets.canonical_path, assets.extension, assets.user_description,
               assets.meta_capture_time, assets.meta_camera_model, assets.meta_lens_model,
               json_extract(assets.metadata_json, '$.camera_make'), json_extract(assets.metadata_json, '$.title'),
               json_extract(assets.metadata_json, '$.artist'), anno.caption, anno.detected_text, {LOCAL_TEXT_SQL},
               assets.asset_type
        FROM assets LEFT JOIN asset_ai_annotations anno ON anno.asset_id = assets.asset_id
        WHERE assets.asset_id {among}""", (wanted,)).fetchall():
        asset_id, stem, path, extension, own, taken, model, lens, make, title, artist, caption, seen, read, kind = row
        folders = re.split(r"[\\/]", str(path or ""))[:-1]
        sound = (title, artist) if kind == "audio" else ()
        found.append((asset_id, (
            _as_named(_joined(people.get(asset_id, ()))),
            _joined(tags.get(asset_id, ())),
            _joined(places.get(asset_id, ())),
            _joined(albums.get(asset_id, ())),
            _joined((seen, read)),
            _joined((own, caption, *sound)),
            _joined((f"{stem}{extension or ''}", *folders)),
            _as_named(_joined(_gear(make, model, lens))),
            _as_named(spaced(_taken(taken))),
        )))
    return found


# Photos rebuilt in one transaction: some 0.1 s, which an import waiting for
# the catalog does not notice.
BATCH = 500
# What a search takes in itself before it looks (catch_up).
AT_ONCE = 500


def _rebuild(connection: sqlite3.Connection, asset_ids: list[str]) -> None:
    wanted = json.dumps(asset_ids)
    among = "asset_id IN (SELECT value FROM json_each(?))"
    connection.execute(f"DELETE FROM search_index WHERE rowid IN (SELECT doc_id FROM search_docs WHERE {among})", (wanted,))
    documents = _documents(connection, asset_ids)
    connection.execute(f"DELETE FROM search_docs WHERE {among} AND asset_id NOT IN (SELECT asset_id FROM assets)", (wanted,))
    connection.executemany("INSERT OR IGNORE INTO search_docs (asset_id) VALUES (?)", [(asset_id,) for asset_id, _ in documents])
    connection.executemany(
        f"INSERT INTO search_index (rowid, {', '.join(COLUMNS)}) "
        f"VALUES ((SELECT doc_id FROM search_docs WHERE asset_id = ?), {', '.join('?' * len(COLUMNS))})",
        [(asset_id, *texts) for asset_id, texts in documents],
    )
    connection.execute(f"DELETE FROM search_dirty WHERE {among}", (wanted,))


def _refresh_batch(connection: sqlite3.Connection, size: int, wait_ms: int) -> int:
    batch = [row[0] for row in connection.execute("SELECT asset_id FROM search_dirty LIMIT ?", (size,))]
    if not batch:
        return 0
    # Looking a sight up reads the whole list of names: not while others wait.
    for place_id, landmark in connection.execute(
        "SELECT DISTINCT place_id, landmark FROM asset_locations WHERE landmark != '' "
        "AND asset_id IN (SELECT value FROM json_each(?))", (json.dumps(batch),),
    ).fetchall():
        _sight_names(place_id, landmark)
    previous = connection.execute("PRAGMA busy_timeout").fetchone()[0]
    connection.execute(f"PRAGMA busy_timeout = {wait_ms}")
    try:
        connection.execute("BEGIN IMMEDIATE")
    except sqlite3.OperationalError:  # something else is writing
        return 0
    finally:
        connection.execute(f"PRAGMA busy_timeout = {previous}")
    try:
        _rebuild(connection, batch)
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
    return len(batch)


def refresh(connection: sqlite3.Connection, *, limit: int | None = None, wait_ms: int = 100,
            go_on: Callable[[], bool] = lambda: True) -> int:
    """Rebuild the rows of the photos that changed, at most `limit` of them,
    and say how many. Stops when something else writes to the catalog for
    longer than `wait_ms`, or `go_on` says so: the rest stay noted."""
    done = 0
    while (limit is None or done < limit) and go_on():
        count = _refresh_batch(connection, BATCH if limit is None else min(BATCH, limit - done), wait_ms)
        if not count:
            break
        done += count
    return done


# Something was looked up in this process while many photos were not taken in.
_fell_short = threading.Event()


def catch_up(connection: sqlite3.Connection, *, everything: bool = False) -> bool:
    """Before the grid is read: take in what somebody just changed by hand, so
    that a name given a moment ago is found. More than that (an import, a
    catalog just upgraded) is find()'s (`everything`) and the Keeper's: the
    grid doesn't wait, and is read again when they are done. So it is when
    something else wrote to the catalog all along. Says whether every photo
    is in."""
    if everything or not connection.execute("SELECT 1 FROM search_dirty LIMIT 1 OFFSET ?", (AT_ONCE,)).fetchone():
        refresh(connection, wait_ms=1000 if everything else 0)
    if connection.execute("SELECT 1 FROM search_dirty LIMIT 1").fetchone():
        _fell_short.set()
        return False
    return True


def complete(connection: sqlite3.Connection) -> None:
    """Before an answer that is acted on once and for all: files copied, a
    folder made of what a smart collection finds. It waits, or fails as
    anything does that the catalog stays locked for."""
    refresh(connection, wait_ms=5000)
    if connection.execute("SELECT 1 FROM search_dirty LIMIT 1").fetchone():
        raise sqlite3.OperationalError("database is locked: the text index is not complete")


class Keeper:
    """Keeps the index current from the resident sidecar, on a thread of its
    own: once no command has come for a moment, and only until the next one.
    `caught_up` is called once every photo is in, if a command had to answer
    before (catch_up): asked again, it finds more."""

    QUIET = 0.5

    def __init__(self, db_path: Path, caught_up: Callable[[], None] = lambda: None) -> None:
        self._db_path = db_path
        self._caught_up = caught_up
        self._idle = threading.Event()
        self._asked = threading.Event()
        threading.Thread(target=self._run, name="search-index", daemon=True).start()

    def busy(self) -> None:
        self._idle.clear()
        self._asked.set()

    def idle(self) -> None:
        self._asked.clear()
        self._idle.set()

    def _run(self) -> None:
        while True:
            self._idle.wait()
            if self._asked.wait(self.QUIET):
                continue
            self._idle.clear()
            try:
                self._pass()
            except Exception as error:  # noqa: BLE001 - searches still answer without it
                print(f"search index: {type(error).__name__}: {error}", file=sys.__stderr__, flush=True)

    def _pass(self) -> None:
        from .core import connect

        # A catalog that went (another drive, a closed library) is not made again.
        if not self._db_path.exists():
            return
        # Closed again at once: Windows can't move a file somebody has open.
        with closing(connect(self._db_path)) as connection:
            if not connection.execute("SELECT 1 FROM sqlite_master WHERE name = 'search_dirty'").fetchone():
                return
            while connection.execute("SELECT 1 FROM search_dirty LIMIT 1").fetchone():
                # None taken in: something else writes, an import or the
                # keeper of another process.
                done = refresh(connection, go_on=lambda: not self._asked.is_set())
                if self._asked.wait(0 if done else self.QUIET):
                    return
        if _fell_short.is_set():
            _fell_short.clear()
            self._caught_up()
