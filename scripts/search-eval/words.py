"""What counts as the same word, for the answers the searches are scored on.

Deliberately not the sidecar's code: an answer worked out by the search under
test would always agree with it."""
from __future__ import annotations

import json
import re
import unicodedata
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Iterable
from functools import cache
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "services" / "sidecar" / "src" / "media_workspace" / "data"
CJK = "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af"
_TOKEN = re.compile(f"[{CJK}]|(?<![\\d.])\\d+\\.\\d+(?![\\d.])|[^\\W_{CJK}]+")
_RUN = re.compile(f"[{CJK}]+|[^{CJK}]+")
_MARKS = re.compile("[\u0300-\u036f]")
_APOSTROPHE = re.compile(r"(?<=\w)['’ʼ](?=\w)")
_MODEL_PART = re.compile(r"(?<=\d)(?=[A-Za-z])|(?<=[A-Za-z])(?=\d)|(?<=\dmm)(?=[A-Z])")
_DATE = re.compile(r"\d[年月日]")
_BREAK = " \x1f "


@cache
def _to_simplified() -> dict[int, str]:
    return {ord(old): new for old, new in json.loads((DATA / "t2s.json").read_text(encoding="utf-8")).items()}


def plain(text: object) -> str:
    """No case, accents, full-width letters or traditional characters."""
    folded = unicodedata.normalize("NFKD", unicodedata.normalize("NFKC", str(text or "")))
    folded = unicodedata.normalize("NFC", _MARKS.sub("", folded)).casefold()
    return _APOSTROPHE.sub("", folded.translate(_to_simplified()))


def tokens(text: object) -> list[str]:
    """Words, and each Chinese, Japanese or Korean character by itself. 2.8 is
    one: f/2 is another lens."""
    return _TOKEN.findall(plain(text))


def split_model(text: str) -> str:
    """RF70-200mm F2.8L → RF 70-200 mm F 2.8 L, XF35mmF1.4 → XF 35 mm F 1.4"""
    return _MODEL_PART.sub(" ", text)


@cache
def root(token: str) -> str:
    """A word without its plural, -ing or -ed. Nothing cleverer."""
    if len(token) < 4 or not (token.isascii() and token.isalpha()):
        return token
    if token.endswith("ies") and len(token) > 4:
        token = token[:-3] + "y"
    elif re.search(r"(ss|sh|ch|x|z)es$", token):
        token = token[:-2]
    elif token.endswith("s") and token[-2] not in "sui":
        token = token[:-1]
    for ending in ("ing", "ed"):
        stem = token.removesuffix(ending)
        if stem != token and len(stem) >= 3 and re.search("[aeiouy]", stem):
            token = stem[:-1] if stem[-1] == stem[-2] and stem[-1] not in "lsz" else stem
            break
    return token.removesuffix("e") if len(token) > 3 else token


_ENDINGS = frozenset(" e s es ed ing ings ion ions ate ation ive ful y ic ical al or ors ly ely ally".split(" "))


def kin(one: str, other: str) -> bool:
    """reflecting and reflection, color and colorful: a different word, but no
    mistake to find. apart and apartment, ferry and ferris are."""
    size = 0
    while size < min(len(one), len(other)) and one[size] == other[size]:
        size += 1
    return any(one[at:] in _ENDINGS and other[at:] in _ENDINGS for at in range(5, size + 1))


class Field:
    """The texts one kind of information gives each photo."""

    def __init__(self) -> None:
        self._exact: dict[int, str] = {}
        self._roots: dict[int, str] = {}
        self._with_token: dict[str, set[int]] = defaultdict(set)
        self._with_root: dict[str, set[int]] = defaultdict(set)
        self._sorted: list[str] | None = None

    def add(self, photo: int, values: Iterable[object]) -> None:
        texts = [found for value in values if (found := tokens(value))]
        if not texts:
            return
        exact, roots = self._exact.get(photo, ""), self._roots.get(photo, "")
        self._exact[photo] = exact + "".join(f" {' '.join(text)}{_BREAK}" for text in texts)
        self._roots[photo] = roots + "".join(f" {' '.join(map(root, text))}{_BREAK}" for text in texts)
        for token in {token for text in texts for token in text}:
            self._with_token[token].add(photo)
            self._with_root[root(token)].add(photo)
        self._sorted = None

    @property
    def vocabulary(self) -> list[str]:
        if self._sorted is None:
            self._sorted = sorted(self._with_token)
        return self._sorted

    def photos(self, token: str) -> set[int]:
        return self._with_token.get(token, set())

    def text(self, photo: int) -> str:
        return self._exact.get(photo, "")

    def starting(self, start: str) -> list[str]:
        words = self.vocabulary
        at = bisect_left(words, start)
        found = []
        while at < len(words) and words[at].startswith(start):
            found.append(words[at])
            at += 1
        return found

    def find(self, term: list[str], *, exact: bool = False, prefix: bool = False) -> set[int]:
        """Photos with the words side by side in one value: exactly as
        written, or up to a plural. `prefix`: the last is only a beginning."""
        if not term:
            return set()
        exact = exact or prefix
        where, texts = (self._with_token, self._exact) if exact else (self._with_root, self._roots)
        words = term if exact else [root(word) for word in term]
        whole = words[:-1] if prefix else words
        sets = [where.get(word, set()) for word in whole]
        if prefix:
            sets.append(set().union(*(self._with_token[word] for word in self.starting(words[-1]))))
        found = set.intersection(*sets)
        if len(words) == 1:
            return found
        wanted = f" {' '.join(words)}" + ("" if prefix else " ")
        return {photo for photo in found if wanted in texts[photo]}


    def related(self, word: str) -> set[int]:
        """Photos with another form of the word (kin)."""
        if len(word) < 5 or not (word.isascii() and word.isalpha()):
            return set()
        return set().union(*(self._with_token[other] for other in self.starting(word[:5]) if kin(word, other)))


def terms(query: str) -> list[str]:
    """What a query asks for: its words, or a phrase in quotes."""
    return [quoted or word for quoted, word in re.findall(r'"([^"]+)"|(\S+)', query)]


def runs(term: str) -> list[str]:
    """R5M2纽约 → R5M2, 纽约. A date stays in one piece."""
    return [term] if _DATE.search(term) else _RUN.findall(term)
