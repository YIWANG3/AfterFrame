"""The search box: one question, answered from what the library knows and from
what its photos show.

search_query.py reads the text. The facts in it are conditions. Its words are
looked up in the text index (db/search_index.py), and what it describes is
compared with every photo's vector (semantic.py), if the picture model is
installed. Both make one list, the best first; the gallery adds whatever else
has the words (browse.Found).

How alike a text and a photo are has no scale of its own: "sunset" is nearer to
its photos than "stone road" to its ones. So a photo is measured by the ones
nearest to the same text in the whole library, and by how near a text comes to
that many photos when none of them is of it. The numbers are from the evaluation (scripts/search-eval).
"""
from __future__ import annotations

import math
import re
import sqlite3
from collections import OrderedDict
from functools import lru_cache
from typing import TYPE_CHECKING, Any

from . import picture_model, search_query
from .db import search_index
from .db.browse import _SEARCH_TERM, Found, _search_clause, _view_where

if TYPE_CHECKING:
    import numpy as np

RANKED_MAX = 400  # what travels with every page of the gallery
WEAKER_MAX = 100

_COMMON_SHARE = 0.75
_NEAREST = 5  # the photos that say how near this text can get
_SURE = 0.65  # of that: these are shown
_SURE_SIGHT = 0.8  # one bridge has fewer photos than bridges, and many like it
_MAYBE = 0.4  # these are at hand
_FLOOR = 0.75  # of what chance comes to: nothing under it is near

# How much a word says about the photo, by where it was found.
_STRONG = "{who tag place album gear taken}"
_WEIGHTS = ((_STRONG, 1.0), ("{caption}", 0.7))
_ELSEWHERE = 0.5
_PLACE_BONUS = 0.5

_FAR = (0.0, False)
_PLACE_KEYS = {"status", "collectionId", "includeDescendants", "base", "similarTo", "filters"}


class _Vectors:
    """The library's vectors, kept in memory while the search process is
    there. A vector_id is never used again for another vector, so only what
    came or went is read."""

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
            "SELECT vector_id FROM asset_semantic WHERE model = ? ORDER BY vector_id", (picture_model.MODEL,))), np.int64)
        if np.array_equal(keys, self.keys):
            return
        kept = np.flatnonzero(np.isin(self.keys, keys, assume_unique=True))
        new = np.setdiff1d(keys, self.keys, assume_unique=True)
        # Both sorted, and new ids are higher than any there was.
        matrix = np.empty((len(kept) + len(new), picture_model.DIMENSIONS), np.float16)
        matrix[:len(kept)] = self.matrix[kept]
        assets, at, found = [self.assets[index] for index in kept], len(kept), [self.keys[kept]]
        for start in range(0, len(new), 4096):
            rows = connection.execute(
                "SELECT vector_id, asset_id, vector FROM asset_semantic WHERE model = ? AND vector_id BETWEEN ? AND ? ORDER BY vector_id",
                (picture_model.MODEL, int(new[start]), int(new[min(start + 4096, len(new)) - 1]))).fetchall()
            rows = rows[:len(matrix) - at]
            matrix[at:at + len(rows)] = np.frombuffer(b"".join(row[2] for row in rows), "<f2").reshape(-1, picture_model.DIMENSIONS)
            at += len(rows)
            assets += [row[1] for row in rows]
            found.append(np.array([row[0] for row in rows], np.int64))
        self.keys, self.assets, self.matrix = np.concatenate(found), assets, np.nan_to_num(matrix[:at], copy=False, posinf=0, neginf=0)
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


def _term_queries(words: str) -> list[str]:
    terms = list(dict.fromkeys(match[1] or match[2] or match[0] for match in _SEARCH_TERM.finditer(words)))[:12]
    found = [(term, search_index.term_query(term)) for term in terms]
    return [f"({query} OR {starts})" if term == terms[-1] and (starts := search_index.starts_query(term)) else query
            for term, query in found if query]


def _word_weights(connection: sqlite3.Connection, words: str) -> list[dict[int, float]]:
    """For each word, how much it says about the photos it was found in."""
    weights = []
    for query in _term_queries(words):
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
    """The scene without what only names something (a camera, a file), and the
    queries for those: a photo has to have them, whatever it shows."""
    left, names = [], []
    for term in scene.split():
        query = search_index.term_query(term)
        if query and (_NOT_SEEN.fullmatch(term) and not _HAN_OR_KANA.search(term) or term.lower() not in ("apple", "苹果") and connection.execute(
                "SELECT EXISTS (SELECT 1 FROM search_index WHERE search_index MATCH ?) AND NOT EXISTS (SELECT 1 FROM search_index WHERE search_index MATCH ?)",
                (f"{{who gear taken}} : ({query})", f"{{tag caption}} : ({query})")).fetchone()[0]):
            names.append(query)
        else:
            left.append(term)
    text = " ".join(left)
    return (text if _A_WORD.search(text) else ""), names


_HAN_OR_KANA = re.compile(f"[{search_index._CJK}]")


def _by_chance(count: int) -> float:
    """How near a text about nothing in the library gets to the nearest of
    `count` photos. More photos, more chances: measured with a dozen to some
    thousands of them, and not taken to go on far beyond."""
    return 0.0198 + 0.0054 * math.log(min(count, 10_000))


def _reach(near: np.ndarray, count: int) -> float:
    """How near a text gets: the mean of the `count` nearest photos. One may
    be a stray; in a small library the others may be of something else."""
    import numpy as np

    nearest = -np.partition(-near, min(count, len(near)) - 1)[:count]
    return max(float(nearest.mean()), 0.85 * float(nearest.max()))


def _nearness(library: _Vectors, scene: str, query: search_query.Query) -> tuple[np.ndarray, float]:
    """How near every photo is to the scene, and how near one gets at all.

    The model was shown both languages, more of it in English: a Chinese word
    and its English one together find more than either. Not so for a sight,
    which it knows by its English name, nor always for a phrase, whose words
    one by one lose what joins them."""
    own = _reader(scene)
    english = query.english if scene == query.scene else None
    if not english or english.lower() == scene.lower():
        near = library.near(own)
        return near, _reach(near, 3)
    other = _reader(english)
    in_english = library.near(other)
    if query.sight:
        return in_english, _reach(in_english, 3)
    # Both vectors are of length 1, and so is what is between them.
    in_chinese, share = library.near(own), 1 / float(((own + other) ** 2).sum() ** 0.5)
    both = (in_chinese + in_english + 2 * _COMMON_SHARE * library.common) * share - _COMMON_SHARE * library.common
    ways = [(_reach(near, 3), near) for near in ((both, in_chinese) if ", " in english else (both,))]
    best, near = max(ways, key=lambda way: way[0])
    return near, max(best, _reach(in_english, 3))


# ── the answer ──────────────────────────────────────────────────────────────

def find(connection: sqlite3.Connection, text: str, *, place: dict | None = None, ignore: list[str] | None = None) -> dict[str, Any]:
    if not isinstance(text, str) or len(text) > search_query.MAX_LENGTH:
        raise ValueError("Invalid search")
    search_index.refresh(connection, wait_ms=1000)  # all of it, also in a catalog just upgraded
    query = search_query.read(text, search_query.vocabulary(connection), ignore=ignore or ())
    filters = [condition.filters for condition in query.conditions]
    answer: dict[str, Any] = {
        "words": query.words, "filters": filters,
        "conditions": [{"kind": condition.kind, "label": condition.label} for condition in query.conditions],
        "ids": [], "weaker": [], "pictures": "unused",
    }
    if not query.words:
        return answer
    place = place or {}

    # Everything there that meets the conditions; then which of it has the words.
    source, params = _within(connection, place, Found("", (), tuple(filters)))
    photos = connection.execute(f"""
        SELECT assets.asset_id, docs.doc_id, assets.meta_capture_time, assets.stem,
               EXISTS (SELECT 1 FROM asset_locations AS loc WHERE loc.asset_id = assets.asset_id) AS located,
               (SELECT s.vector_id FROM asset_semantic AS s WHERE s.asset_id = assets.asset_id AND s.model = ?
                    AND s.fingerprint = assets.fingerprint AND s.file_size = assets.file_size
                    AND s.modified_time = assets.modified_time) IS NOT NULL AS seen
        {source}""", (picture_model.MODEL, *params)).fetchall()
    source, params = _within(connection, place, Found(query.words, (), tuple(filters)))
    has_words = {row[0] for row in connection.execute(f"SELECT assets.asset_id {source}", params)}
    weights = _word_weights(connection, query.words) if has_words else []
    scene, named = _to_see(connection, query.scene)
    near, answer["pictures"] = _pictures(connection, scene, query, known=bool(has_words) and _in_a_photo(connection, query.words))
    has_names = set.intersection(*(_docs(connection, name) for name in named)) if named else None
    there: set[int] = set()
    for name in query.places:
        if name_query := search_index.term_query(name):
            there |= _docs(connection, f"{{place}} : ({name_query})")

    sure: list[tuple[float, str, str, str]] = []
    maybe: list[tuple[float, str, str, str]] = []
    for asset_id, doc_id, taken, stem, located, seen in photos:
        likeness, is_like = near.get(asset_id, _FAR) if seen else _FAR
        if has_names is not None and doc_id not in has_names:
            likeness, is_like = _FAR
        rank = min(likeness, 1.2)
        elsewhere = False
        if query.places:
            here = doc_id in there
            rank += _PLACE_BONUS * here
            elsewhere = bool(located) and not here
        if asset_id in has_words:
            rank += sum(by_doc.get(doc_id, _ELSEWHERE) for by_doc in weights) / len(weights) if weights else _ELSEWHERE
            sure.append((rank, taken or "", stem, asset_id))
        elif is_like and not elsewhere:
            sure.append((rank, taken or "", stem, asset_id))
        elif likeness:
            maybe.append((rank - _PLACE_BONUS * elsewhere, taken or "", stem, asset_id))
    for found in (sure, maybe):  # the nearest, then the newest, then by name
        found.sort(key=lambda photo: photo[2:])
        found.sort(key=lambda photo: photo[:2], reverse=True)
    answer["ids"] = [photo[-1] for photo in sure[:RANKED_MAX]]
    answer["weaker"] = [photo[-1] for photo in maybe[:WEAKER_MAX]]
    return answer


def _in_a_photo(connection: sqlite3.Connection, words: str) -> bool:
    """The library uses these words for what is in a photo, so there is such a
    photo, however faint."""
    asked = " AND ".join(_term_queries(words))
    return bool(asked) and connection.execute(
        "SELECT 1 FROM search_index WHERE search_index MATCH ? LIMIT 1", (f"{{tag caption}} : ({asked})",)).fetchone() is not None


def _pictures(connection: sqlite3.Connection, scene: str, query: search_query.Query, *, known: bool) -> tuple[dict[str, tuple[float, bool]], str]:
    """How near the photos are to what the text describes, 1 being as near as
    the nearest ones, and whether that is near enough to be meant."""
    if not scene:
        return {}, "unused"
    if not picture_model.available() or not picture_model.installed():
        return {}, "missing"
    import numpy as np

    library = _library(connection)
    if not len(library.keys):
        return {}, "empty"
    near, reached = _nearness(library, scene, query)
    level = _reach(near, _NEAREST)
    if level <= 0:
        return {}, "used"
    chance = _by_chance(len(library.keys))
    enough = max((_SURE_SIGHT if query.sight else _SURE) * level, _FLOOR * chance) if known or reached >= chance else np.inf
    return {library.assets[index]: (float(near[index]) / level, bool(near[index] >= enough))
            for index in np.flatnonzero(near >= _MAYBE * level)}, "used"
