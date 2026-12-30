"""The search box: one question, answered from what the library knows and from
what its photos show.

search_query.py reads the text. The facts in it are conditions. Its words are
looked up in the text index (db/search_index.py), and what it describes is
compared with every photo's vector (which semantic.py makes), if the picture
model is installed. Both make one list, the best first; the gallery adds
whatever else has the words (browse.Found).

How alike a text and a photo are has no scale of its own: "sunset" is nearer to
its photos than "stone road" to its ones. So a photo is measured by the ones
nearest to the same text in the whole library, and by how near a text comes to
that many photos when none of them is of it. The numbers are from the
evaluation; docs/search.md has what else was tried.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
from collections import OrderedDict
from functools import lru_cache
from typing import TYPE_CHECKING, Any, NamedTuple

from . import picture_model, search_query
from .db import search_index
from .db.browse import Found, _is_punctuation, _search_clause, _view_where, match_names, search_terms, words_condition
from .db.facets import _LOCATION_OWNER

if TYPE_CHECKING:
    import numpy as np

WEAKER_MAX = 100

_COMMON_SHARE = 0.75
_NEAREST = 5  # the photos that say how near this text can get
_SURE = 0.65  # of that: these are shown
_SURE_SIGHT = 0.8  # one bridge has fewer photos than bridges, and many like it
_MAYBE = 0.4  # these are at hand
# Photos asked for by more than what they show (哈苏 悬崖) may all be further
# from a cliff than the library's nearest: the nearest of them count, down to
# this share of the library's.
_AMONG = 0.8
# How near a text about nothing in the library gets to the nearest of some
# photos: more photos, more chances. Measured with a hundred to some thousands
# of them, and not taken to go on far beyond.
_CHANCE = 0.0218
_CHANCE_MORE = 0.0059  # for each e times as many
_CHANCE_MOST = 10_000

# A photo's place in the list is the sum of these. How much a word says about
# it, by where it was found (several words: their mean), the place, and how
# near its look is, as a share of the nearest.
_STRONG = "{who tag place album gear taken}"
_WEIGHTS = ((_STRONG, 1.0), ("{caption}", 0.7))
_ELSEWHERE = 0.5
_WORDS_WEIGHED = 12  # of a longer text only the first
_PLACE_BONUS = 0.5
_LOOK = 0.5

_FAR = (0.0, False)
_PLACE_KEYS = {"status", "collectionId", "includeDescendants", "base", "similarTo", "filters"}


class _Vectors:
    """The library's vectors, kept in memory while the search process is
    there. A vector_id is never used again for another vector, so only what
    came or went is read. One made of a file that has changed since is not
    there: the photo doesn't show that any more."""

    def __init__(self) -> None:
        import numpy as np

        self.keys = np.empty(0, np.int64)
        self.assets: list[str] = []
        self.matrix = np.empty((0, picture_model.DIMENSIONS), np.float16)
        self.common = np.empty(0, np.float32)
        self.row: dict[str, int] = {}

    def refresh(self, connection: sqlite3.Connection) -> None:
        import numpy as np

        keys = np.fromiter((row[0] for row in connection.execute(
            """SELECT s.vector_id FROM asset_semantic AS s JOIN assets USING (asset_id) WHERE s.model = ? AND s.fingerprint = assets.fingerprint
                   AND s.file_size = assets.file_size AND s.modified_time = assets.modified_time ORDER BY s.vector_id""", (picture_model.MODEL,))), np.int64)
        if np.array_equal(keys, self.keys):
            return
        kept = np.flatnonzero(np.isin(self.keys, keys, assume_unique=True))
        new = np.setdiff1d(keys, self.keys, assume_unique=True)
        matrix = np.empty((len(kept) + len(new), picture_model.DIMENSIONS), np.float16)
        matrix[:len(kept)] = self.matrix[kept]
        assets, at, found = [self.assets[index] for index in kept], len(kept), [self.keys[kept]]
        for start in range(0, len(new), 4096):
            rows = connection.execute("SELECT vector_id, asset_id, vector FROM asset_semantic WHERE vector_id IN (SELECT value FROM json_each(?))",
                                      (json.dumps(new[start:start + 4096].tolist()),)).fetchall()
            matrix[at:at + len(rows)] = np.frombuffer(b"".join(row[2] for row in rows), "<f2").reshape(-1, picture_model.DIMENSIONS)
            at += len(rows)
            assets += [row[1] for row in rows]
            found.append(np.array([row[0] for row in rows], np.int64))
        read = np.concatenate(found)
        if np.any(read[1:] < read[:-1]):  # a file put back as it was: its vector is an old one
            order = np.argsort(read)
            read, assets, matrix = read[order], [assets[index] for index in order], matrix[order]
        self.keys, self.assets, self.matrix = read, assets, np.nan_to_num(matrix[:at], copy=False, posinf=0, neginf=0)
        self.common = self._dot(_common())
        self.row = {asset_id: index for index, asset_id in enumerate(assets)}

    def _dot(self, vector: np.ndarray) -> np.ndarray:
        import numpy as np

        # A piece at a time: as whole numbers they are twice the size.
        return np.concatenate([self.matrix[start:start + 8192].astype(np.float32) @ vector for start in range(0, len(self.matrix), 8192)]
                              or [np.empty(0, np.float32)])

    def near(self, vector: np.ndarray) -> np.ndarray:
        """How near every photo is to a text, by more than any text is."""
        return self._dot(vector) - _COMMON_SHARE * self.common


@lru_cache(maxsize=1)
def _common() -> np.ndarray:
    import numpy as np

    return np.frombuffer(picture_model.COMMON_PATH.read_bytes(), "<f2").astype(np.float32)


class _Reader:
    """The model's text half, and what it said lately: a text being typed on
    is asked about again and again."""

    def __init__(self) -> None:
        self._encoder: Any = None
        self._said: OrderedDict[str, Any] = OrderedDict()

    def open(self) -> None:
        if self._encoder is None:
            self._encoder = picture_model.TextEncoder()

    def __call__(self, text: str) -> np.ndarray:
        if text not in self._said:
            self.open()
            self._said[text] = self._encoder(text)
            while len(self._said) > 128:
                self._said.popitem(last=False)
        self._said.move_to_end(text)
        return self._said[text]


_vectors: tuple[str, _Vectors] | None = None
_reader = _Reader()


def _library(connection: sqlite3.Connection) -> _Vectors:
    """One catalog's at a time."""
    global _vectors
    path = next(row[2] for row in connection.execute("PRAGMA database_list") if row[1] == "main")
    if _vectors is None or _vectors[0] != path or not path:
        _vectors = path, _Vectors()
    _vectors[1].refresh(connection)
    return _vectors[1]


def warm(connection: sqlite3.Connection) -> dict:
    """The box was opened: have everything ready for its first question."""
    ready = picture_model.available() and picture_model.installed()
    search_query.read("", search_query.vocabulary(connection))
    if ready and len(_library(connection).keys):
        _reader.open()
    return {"ready": ready}


# ── the photos of a place ───────────────────────────────────────────────────

def _within(connection: sqlite3.Connection, place: dict, search: Found | None = None) -> tuple[str, list[object]]:
    """FROM and WHERE of what the gallery shows there, before the search."""
    from .db.collection_scope import members_join, scope_collection_ids
    from .db.facets import _facet_clauses

    if place.keys() - _PLACE_KEYS:
        raise ValueError("Invalid place to search in")
    joins = ""
    join_params: list[object] = []
    if collection := place.get("collectionId"):
        joins, join_params = members_join(scope_collection_ids(connection, collection, bool(place.get("includeDescendants"))))
        clause, params = _facet_clauses(place.get("filters"))
        where = f"assets.asset_type IN ('image', 'video', 'raw', 'audio') {clause}"
    else:
        where, params = _view_where(place.get("status") or "all", None, place.get("filters"), place.get("base"))
    if anchor := place.get("similarTo"):
        from .db.visual import SIMILAR_VIEW_MAX, find_similar

        ids = [anchor, *(match["asset_id"] for match in find_similar(connection, anchor, limit=SIMILAR_VIEW_MAX))]
        where += f" AND assets.asset_id IN ({','.join('?' * len(ids))})"
        params = [*params, *ids]
    clause, search_params = _search_clause(search)
    where, params = f"{where} {clause}", [*params, *search_params]
    return f"""FROM image_lookup_registry AS registry
        JOIN assets ON assets.asset_id = registry.image_asset_id {joins}
        LEFT JOIN search_docs AS docs ON docs.asset_id = assets.asset_id
        WHERE {where}""", [*join_params, *params]


def _docs(connection: sqlite3.Connection, query: str) -> set[int]:
    return {row[0] for row in connection.execute("SELECT rowid FROM search_index WHERE search_index MATCH ?", (query,))}


def _word_weights(connection: sqlite3.Connection, words: str) -> list[dict[int, float]]:
    """For each word, how much it says about the photos it was found in."""
    weights = []
    terms = list(dict.fromkeys(search_terms(words)))[:_WORDS_WEIGHED]
    queries = [query for term in terms if (query := search_index.term_query(term))]
    # The last may be the start of a word, if it is none itself (browse.words_condition).
    if queries and (starts := search_index.starts_query(terms[-1])) and not _docs(connection, queries[-1]):
        queries[-1] = starts
    for query in queries:
        by_doc: dict[int, float] = {}
        for columns, weight in reversed(_WEIGHTS):
            by_doc.update(dict.fromkeys(_docs(connection, f"{columns} : ({query})"), weight))
        weights.append(by_doc)
    return weights


# ── what there is to see in a text ──────────────────────────────────────────
_A_WORD = re.compile(r"[^\W\d_]")
# DSCF1234, R5m2, 1723, IMG_2, and OPEN, which is asked for as it is written.
_NOT_SEEN = re.compile(r"(?=.*\d)(?=.*[^\W\d_])[\w.\-]+|\d{3,}|\S*[/\\_]\S*|[A-Z]{2,}")


def _to_see(connection: sqlite3.Connection, scene: str) -> tuple[str, list[str]]:
    """The scene without what only names something (a camera, a file), and
    those: a photo has to have them, whatever it shows."""
    def is_name(name: str) -> bool:
        query = search_index.term_query(name)
        if query is None:  # 🌙 is in a file's name, or nowhere
            return not _is_punctuation(name)
        return (_NOT_SEEN.fullmatch(name) is not None and not _HAN_OR_KANA.search(name)
            or name.lower() not in ("apple", "苹果")
            and connection.execute(
                "SELECT EXISTS (SELECT 1 FROM search_index WHERE search_index MATCH ?) AND NOT EXISTS (SELECT 1 FROM search_index WHERE search_index MATCH ?)",
                (f"{{who gear taken}} : ({query})", f"{{tag caption}} : ({query})")).fetchone()[0])

    terms, left, names = scene.split(), [], []
    while terms:  # 5D Mark IV is one name
        size = next((size for size in range(min(4, len(terms)), 0, -1) if is_name(" ".join(terms[:size]))), 0)
        if size:
            names.append(" ".join(terms[:size]))
        else:
            left.append(terms[0])
        del terms[:size or 1]
    text = " ".join(left)
    return (text if _A_WORD.search(text) else ""), names


_HAN_OR_KANA = re.compile(f"[{search_index._CJK}]")


def _by_chance(count: int) -> float:
    return _CHANCE + _CHANCE_MORE * math.log(min(count, _CHANCE_MOST))


def _reach(near: np.ndarray, count: int) -> float:
    """How near a text gets: the mean of the `count` nearest photos. One may
    be a stray; in a small library the others may be of something else."""
    import numpy as np

    nearest = -np.partition(-near, min(count, len(near)) - 1)[:count]
    return max(float(nearest.mean()), 0.85 * float(nearest.max()))


def _nearness(library: _Vectors, scene: str, english: str | None, sight: bool, line: float) -> tuple[np.ndarray, bool]:
    """How near every photo is to the scene, and whether one gets nearer than
    the line.

    The model was shown both languages, more of it in English: a Chinese word
    and its English one together find more than either. Where only the English
    gets past the line, it alone says which photos they are. A sight it knows
    by its English name."""
    own = _reader(scene)
    if not english or english.lower() == scene.lower():
        readings = [library.near(own)]
    else:
        other = _reader(english)
        readings = [library.near(other)]
        if not sight:
            # Both vectors are of length 1, and so is what is between them.
            share = 1 / float(((own + other) ** 2).sum() ** 0.5)
            both = (library.near(own) + readings[0] + 2 * _COMMON_SHARE * library.common) * share - _COMMON_SHARE * library.common
            readings.insert(0, both)
    return next(((near, True) for near in readings if _reach(near, 3) >= line), (readings[0], False))


# ── the answer ──────────────────────────────────────────────────────────────

def find(connection: sqlite3.Connection, text: str, *, place: dict | None = None, ignore: list[str] | None = None,
         as_list: bool = False, as_written: bool = False) -> dict[str, Any]:
    """`as_list`: the user calls the text a list of names. `as_written`: it is
    a smart collection's own text, which stays the words it is, or a list."""
    if not isinstance(text, str) or len(text) > search_query.MAX_LIST_LENGTH:
        raise ValueError("Invalid search")
    complete = search_index.catch_up(connection, everything=True)  # also in a catalog just upgraded
    names = search_query.vocabulary(connection)
    query = search_query.read(text, names, ignore=ignore or (), as_list=as_list)
    if as_written and not query.listed:
        query = search_query.Query(query.text, query.text, "", None, False, (), (), names=query.names)
    filters = [condition.filters for condition in query.conditions]
    answer: dict[str, Any] = {
        "words": query.words, "filters": filters,
        "conditions": [{"kind": condition.kind, "label": condition.label} for condition in query.conditions],
        "ids": [], "alike": [], "weaker": [], "pictures": "unused",
        "partial": not complete,  # some photos' words were not to be had yet
        "list": None, "names": query.names,
    }
    place = place or {}
    if query.listed:
        answer |= _listed(connection, query, place)
        return answer
    if not query.words:
        return answer
    if as_written or len(query.text) > search_query.MAX_LENGTH:
        return answer
    seen = look(connection, query, names, place.get("filters"))
    answer["pictures"] = seen.pictures

    # Everything there that meets the conditions; then which of it has the words.
    source, params = _within(connection, place, Found("", (), tuple(filters)))
    photos = connection.execute(f"""
        SELECT assets.asset_id, docs.doc_id, assets.meta_capture_time, assets.stem,
               EXISTS (SELECT 1 FROM asset_locations AS loc WHERE loc.asset_id = {_LOCATION_OWNER}) AS located
        {source}""", params).fetchall()
    source, params = _within(connection, place, Found(query.words, (), tuple(filters)))
    has_words = {row[0] for row in connection.execute(f"SELECT assets.asset_id {source}", params)}
    weights = _word_weights(connection, query.words) if has_words else []

    sure: list[tuple[float, str, str, str]] = []
    maybe: list[tuple[float, str, str, str]] = []
    alike: set[str] = set()
    for asset_id, doc_id, taken, stem, located in photos:
        likeness, is_like = seen.near.get(asset_id, _FAR)
        if seen.named is not None and doc_id not in seen.named:
            likeness, is_like = _FAR
        rank = _LOOK * likeness
        elsewhere = False
        if query.places:
            here = doc_id in seen.there
            rank += _PLACE_BONUS * here
            elsewhere = bool(located) and not here
        if is_like and not elsewhere:
            alike.add(asset_id)
        if asset_id in has_words:
            rank += sum(by_doc.get(doc_id, _ELSEWHERE) for by_doc in weights) / len(weights) if weights else _ELSEWHERE
            sure.append((rank, taken or "", stem, asset_id))
        elif asset_id in alike:
            sure.append((rank, taken or "", stem, asset_id))
        elif likeness:
            maybe.append((rank - _PLACE_BONUS * elsewhere, taken or "", stem, asset_id))
    for found in (sure, maybe):  # the nearest, then the newest, then by name
        found.sort(key=lambda photo: photo[2:])
        found.sort(key=lambda photo: photo[:2], reverse=True)
    answer["ids"] = [photo[-1] for photo in sure]
    # These are there for what they show, the others for as long as they have
    # the words: a tag taken off takes the photo out of the grid.
    answer["alike"] = [asset_id for asset_id in answer["ids"] if asset_id in alike]
    answer["weaker"] = [photo[-1] for photo in maybe[:WEAKER_MAX]]
    return answer


def _listed(connection: sqlite3.Connection, query: search_query.Query, place: dict) -> dict[str, Any]:
    """Each name of a list is looked up on its own, there and inside the other
    conditions, so that the user reads which of them found nothing. The grid
    shows what the others found. If none did, it shows nothing, not everything."""
    conditions = tuple(condition.filters for condition in query.conditions)
    source, params = _within(connection, place, Found("", (), conditions))
    found = match_names(connection.execute(f"""
        SELECT assets.asset_id, assets.stem, registry.image_path, (SELECT stem FROM assets AS raw WHERE raw.asset_id = registry.raw_asset_id) AS raw_stem
        {source} ORDER BY assets.stem, assets.asset_id""", params), query.listed)
    names = [entry["keyword"] for entry in found["keywords"] if 0 < entry["count"] <= found["limit"]] or list(query.listed)
    return {"filters": [*conditions, {"name_contains": names[0] if len(names) == 1 else names}], "list": {**found, "aside": list(query.aside)}}


class Seen(NamedTuple):
    near: dict[str, tuple[float, bool]]  # by asset: how near, and whether that is near enough to be meant
    pictures: str  # whether they were asked: unused, missing (no model), empty (no vectors), used
    named: set[int] | None  # the photos (doc_id) with the names in the text, which no picture shows
    there: set[int]  # and those at the places in it


def look(connection: sqlite3.Connection, query: search_query.Query, names: search_query.Vocabulary, filters: dict | None = None) -> Seen:
    """What the pictures alone say to a text, asked with the filter bar set."""
    scene, named = _to_see(connection, query.scene)
    english, sight = (query.english, query.sight) if scene == query.scene else search_query.in_english(scene, names)
    has_names = None
    if named := [*query.files, *named]:  # each as a whole, as the words are looked up: 7153 is in IMG_07153 too
        condition, params = words_condition(" ".join(f'"{name}"' for name in named))
        has_names = {row[0] for row in connection.execute(f"SELECT assets.doc_id FROM search_docs AS assets WHERE {condition}", params)}
    there: set[int] = set()
    for name in query.places:
        if name_query := search_index.term_query(name):
            there |= _docs(connection, f"{{place}} : ({name_query})")
    among = None  # the photos all else that was asked for allows, whether it was typed or set in the filter bar
    conditions = tuple(found for found in (*(condition.filters for condition in query.conditions), filters) if found)
    if conditions or has_names is not None or there:
        source, params = _within(connection, {}, Found("", (), conditions))
        among = {row[0] for row in connection.execute(f"SELECT assets.asset_id, docs.doc_id {source}", params)
                 if (has_names is None or row[1] in has_names) and (not there or row[1] in there)}
    near, pictures = _pictures(connection, scene, english, sight=sight, among=among)
    return Seen(near, pictures, has_names, there)


def _pictures(connection: sqlite3.Connection, scene: str, english: str | None, *, sight: bool,
              among: set[str] | None = None) -> tuple[dict[str, tuple[float, bool]], str]:
    """How near the photos are to what the text describes, 1 being as near as
    the nearest ones, and whether that is near enough to be meant. Where even
    those are no nearer than by chance, it is by chance that is 1: which photo
    comes nearest then says little, less than a tag."""
    if not scene:
        return {}, "unused"
    if not picture_model.available() or not picture_model.installed():
        return {}, "missing"
    import numpy as np

    library = _library(connection)
    if not len(library.keys):
        return {}, "empty"
    chance = _by_chance(len(library.keys))
    near, there = _nearness(library, scene, english, sight, chance)
    level = _reach(near, _NEAREST)
    if level <= 0:
        return {}, "used"
    nearest = level
    if among and (rows := [library.row[asset_id] for asset_id in among if asset_id in library.row]):
        nearest = max(min(_reach(near[rows], _NEAREST), level), _AMONG * level)
    enough = (_SURE_SIGHT if sight else _SURE) * nearest if there else np.inf
    return {library.assets[index]: (float(near[index]) / max(level, chance), bool(near[index] >= enough))
            for index in np.flatnonzero(near >= _MAYBE * level)}, "used"
