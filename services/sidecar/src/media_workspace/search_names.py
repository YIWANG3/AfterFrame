"""The names in a search's text: files, places on disk, the numbers of a list.

A text may name one file beside what else it asks for (四星 /Volumes/CARD
1/DCIM/IMG_1234.JPG). Or it is a client's list of picks, in whatever shape a
chat message takes:

    1723 1746 1754
    这几张：B0001723.3FR 1746 还有1754 谢谢~

What names something is found here, once and before anything else is read:
no date or star is read out of a name, and whether a text is a list and what
is on it come from the same pieces. Where a name begins and ends is for the
library to say, if it has it: IMG 1234 5678.jpg is one file and not two
numbers, if there is a file called that.
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator
from itertools import pairwise
from typing import NamedTuple, Protocol
from urllib.parse import unquote

from .db.search_index import FILE_NAME, ON_DISK, SMALL
from .formats import IMPORTABLE_EXTENSIONS

NAMES_MOST = 500  # more than a client picks (db/browse.FIND_KEYWORD_LIMIT)


class Library(Protocol):
    def stems(self, names: Iterable[str]) -> dict[str, str]:
        """Which of these are names of photos' files, without the extension:
        by the name in small letters, as the file has it."""

    def on_disk(self, path: str) -> bool:
        """Whether this is part of the path of a photo's file."""


class Part(NamedTuple):
    written: str  # as the words have it: in quotation marks if there is a space in it
    text: str
    kind: str  # "file", "path", or "phrase": other words in quotation marks


# Quotation marks ask for what is between them as it is written.
_QUOTED = re.compile(r'"([^"]+)"|“([^“”]+)”')
# A private character stands for each part while the rest is read.
_FIRST, _LAST = "\ue000", "\uf8ff"
HELD = re.compile(f"[{_FIRST}-{_LAST}]")
_PARTS_MOST = 6000

_BETWEEN = rf"\s,，、;；:：|/\\\"“”{_FIRST}-{_LAST}"
_TOKEN = re.compile(rf"[^{_BETWEEN}]+")
# Its end is an end: not in a.jpg.bak.jpg, but in B0001723.3FR和B0001724.3FR.
_EXTENSION = re.compile(rf"(?:{'|'.join(map(re.escape, sorted(IMPORTABLE_EXTENSIONS, key=len, reverse=True)))})(?![A-Za-z0-9_]|\.[A-Za-z0-9])", re.IGNORECASE)
_PATH = re.compile(rf"(?<![^\s,，、;；|：(（{_FIRST}-{_LAST}])(?://?[^/\s][^/]*/|[A-Za-z]:[\\/]|\\\\(?=\S))")
_FILE_URL = re.compile(r"\bfile://(?=/)\S+")
# ＤＳＣ０１４４２, as an input method for Chinese may write it.
_NARROW = {ord(wide): unicodedata.normalize("NFKC", wide) for wide in map(chr, range(0xFF10, 0xFF5B)) if wide.isalnum()}
_NAME_LENGTH = 255
# How much is asked of the library, however long the text: names, and paths
# with something after them that may be of them.
_ENDS_TRIED = 1000
_STARTS_TRIED = 24
_PATHS_TRIED = 12

_AROUND = " \t,，、;；|"
_OWN = re.compile(r"(?<=[^\x00-\x7f])[A-Za-z0-9_][\x21-\x7e]*$")


def folded(name: str) -> str:
    """As SQLite's lower() has it, and with its accents in one piece."""
    return unicodedata.normalize("NFC", name).translate(SMALL)


class Names(NamedTuple):
    left: str  # the text, with a private character for each part
    parts: list[Part]
    stems: dict[str, str]  # the names of the library's files among all that was asked about

    def written(self, text: str) -> str:
        """With every part in its place again, as the words have it."""
        return HELD.sub(lambda match: self.parts[ord(match[0]) - ord(_FIRST)].written, text)

    def seen(self, text: str) -> str:
        """The same for the pictures, which say nothing about a file's name."""
        def of(part: Part) -> str:
            return f" {part.text} " if part.kind == "phrase" else " "
        return HELD.sub(lambda match: of(self.parts[ord(match[0]) - ord(_FIRST)]), text)


def read(text: str, library: Library) -> Names:
    parts: list[Part] = []

    def hold(part: Part) -> str:
        if len(parts) >= _PARTS_MOST:
            return " "
        parts.append(part)
        return f" {chr(ord(_FIRST) + len(parts) - 1)} "

    def quoted(match: re.Match[str]) -> str:
        said = match[1] or match[2]
        kind = "path" if ON_DISK.match(said) else "file" if FILE_NAME.fullmatch(said) else "phrase"
        return hold(Part(match[0], said, kind))

    left = _QUOTED.sub(quoted, HELD.sub(" ", _FILE_URL.sub(lambda match: unquote(match[0][len("file://"):]), text))).translate(_NARROW)
    left = _hold_paths(left, library, hold)
    ends = [match for match in _EXTENSION.finditer(left) if match.start()]
    wanted: dict[tuple[int, int], str] = {
        (start, end.end()): left[start:end.start()] for end in ends[:_ENDS_TRIED] for start in _starts(left, end.start())}
    others = [match[0] for match in _TOKEN.finditer(left) if len(re.findall(r"\d+", match[0])) > 1]
    others += [part.text if part.kind == "phrase" else _stem(part.text) for part in parts]
    asked = [name for name in [*wanted.values(), *others] if name]
    asked += [cut for name in asked if (cut := _COPY.sub("", name)) != name]
    stems = library.stems(dict.fromkeys(asked)) if asked else {}

    # The longest names the library has, then whatever else ends like a file's.
    known = sorted((span for span, name in wanted.items() if folded(name) in stems or folded(_COPY.sub("", name)) in stems), key=lambda span: span[0] - span[1])
    taken, used = [], bytearray(len(left))
    for start, end in [*known, *_like_files(left, ends)]:
        if not any(used[start:end]):
            used[start:end] = b"\1" * (end - start)
            taken.append((start, end))
    pieces, at = [], 0
    for start, end in sorted(taken):
        name = left[start:end]
        if folded(_stem(name)) not in stems and folded(_COPY.sub("", _stem(name))) in stems:  # a copy of one that is there: that one
            name = _file_name(name, stems)
        pieces += [left[at:start], hold(_part(name, "file"))]
        at = end
    return Names("".join([*pieces, left[at:]]), parts, stems)


def _part(name: str, kind: str) -> Part:
    return Part(f'"{name}"' if re.search(r"\s", name) else name, name, kind)


def _stem(name: str) -> str:
    name = re.split(r"[\\/]", name)[-1]
    end = _EXTENSION.search(name, max(0, len(name) - 8))
    return name[:end.start()] if end and end.end() == len(name) else name


_MARKS = frozenset(",，、;；:：|")
_OPENS = "(（[【《〈「『‘'+&"


def _starts(text: str, end: int) -> Iterator[int]:
    """Where a name that ends here may begin: after a space or a mark, or
    where a word of another script runs into it (还有B0016108.JPG)."""
    tried = 0
    for start in range(end - 1, max(-1, end - _NAME_LENGTH), -1):
        here, before = text[start], text[start - 1] if start else " "
        if here in '/\\"“”' or _FIRST <= here <= _LAST:
            return
        if here.isspace() or here in _MARKS:
            continue
        if (before.isspace() or before in _MARKS or before in _OPENS or before in '/\\"“”' or _FIRST <= before <= _LAST
                or (here.isascii() and here.isalnum() and not before.isascii())):
            yield start
            tried += 1
            if tried == _STARTS_TRIED:
                return


def _like_files(text: str, ends: list[re.Match[str]]) -> Iterator[tuple[int, int]]:
    """What the library has no file for, but is written like one."""
    before = 0
    for end in ends:
        name, start = "", before
        for token in _TOKEN.finditer(text, before, end.start()):
            if not name or _COPY.fullmatch(token[0]) is None:
                start = token.start()
            name = text[start:token.end()]
        before = end.end()
        if start + len(name) < end.start() or not name.strip(_OPENS):
            continue
        start += len(name) - len(name := name.lstrip(_OPENS))
        # Words may run into it, but not into a year: 还有B0016108.JPG, 2025年猫.jpg.
        own = _OWN.search(name)
        if own and re.search(r"\d{3}", own[0]) and not _YEAR.fullmatch(own[0]):
            start += own.start()
        yield start, end.end()


def _hold_paths(text: str, library: Library, hold: Callable[[Part], str]) -> str:
    """A path goes on over spaces: to the name of a file, or the last word
    with a slash; and further, as far as the library has it."""
    pieces, at, tried = [], 0, 0
    starts = [match.start() for match in _PATH.finditer(text)]
    for start, following in pairwise([*starts, len(text)]):
        held = HELD.search(text, start, following)
        region = text[start:held.start() if held else following]
        if named := _EXTENSION.search(region):
            end = named.end()
        else:
            slash = max(region.rfind("/"), region.rfind("\\"))
            space = re.compile(r"\s").search(region, slash)
            end = len(region[:space.start() if space else None].rstrip(_AROUND))
        for word in re.finditer(r"\S+", region):
            further = region[:word.end()].rstrip(_AROUND)
            if len(further) <= end:
                continue
            tried += 1
            if tried > _PATHS_TRIED or not library.on_disk(further):
                break
            end = len(further)
        pieces += [text[at:start], hold(_part(region[:end], "path"))]
        at = start + end
    return "".join([*pieces, text[at:]])


# ── a list ──────────────────────────────────────────────────────────────────
_YEAR = re.compile(r"(?:19|20)\d\d")
# What a browser or a chat adds to a file it has been sent twice.
_COPY = re.compile(r"\s*\(\d{1,2}\)$")
_PIECE = re.compile(r"[A-Za-z0-9_]+")
# Numbers that say how much or how many: 100-400, RF100-400mm, 100%, ISO 1600,
# 1/250, 1920x1080, 400mm, 100张.
_AMOUNT = re.compile(r"""
    (?<![\w-])[1-9]\d{1,2}\s?-\s?[1-9]\d{2}(?:mm)?(?![\w-]) | (?<!\d)[1-9]\d{1,2}-[1-9]\d{2}mm(?![\w-])
  | (?<!\d)\d+\s?% | (?<![A-Za-z])iso\s?\d+ | (?<![\w/])1/\d{2,5}(?![\w/]) | (?<!\w)\d{3,5}\s?[x×*]\s?\d{3,5}(?!\w)
  | (?<![A-Za-z0-9_])\d+(?:\.\d+)?\s?(?:mm|cm|km|[kmg]b|px|dpi|fps|k|p|[张年月日米元块人岁])(?![A-Za-z0-9])
""", re.IGNORECASE | re.VERBOSE)
# As cameras are called, not files: 600D, D850, A6400, RX100, X100V.
_LIKE_A_MODEL = re.compile(r"\d+[A-Za-z]+|[A-Za-z]{1,2}[1-9]\d{2,3}(?:[A-Za-z]\w*)?")
_JOINS = re.compile(r"还有|[和与跟及的]|\b(?:and|or)\b", re.IGNORECASE)
_LETTER = re.compile(r"[^\W\d_]")


class Listed(NamedTuple):
    names: list[str]  # to be looked up: "1723" is part of a name, "2025年猫.jpg" all of one
    is_list: bool
    is_all: bool  # there is nothing else in the text
    folders: list[str]  # which a list says and is not asked for


def listed(names: Names, left: str, *, called: bool = False) -> Listed:
    """The names in what is left of the text, and whether they are what it is
    about. Two files or numbers make a list. The box asks as the user types,
    so it must not take "Canon R5M2 2025", "RF100-400mm" or "the summers of
    2024 and 2025" for one. A year counts only among names and nothing else
    ("1723 2024"). `called`: the user says it is a list."""
    found: dict[str, str] = {}
    sure = years = numbers = 0
    rest: list[str] = []
    folders: list[str] = []

    def add(name: str) -> bool:
        if folded(name) in found or len(found) == NAMES_MOST:
            return False
        found[folded(name)] = name
        return True

    plain = _AMOUNT.sub(" ", unicodedata.normalize("NFKC", left))
    at = 0
    for token in re.finditer(rf"[{_FIRST}-{_LAST}]|[^{_BETWEEN}]+", plain):
        rest.append(plain[at:token.start()])
        at = token.end()
        if HELD.fullmatch(token[0]):
            part = names.parts[ord(token[0]) - ord(_FIRST)]
            if part.kind == "phrase":
                name, is_name = part.text, re.search(r"\d", part.text) is not None and folded(part.text) in names.stems
            else:
                name, is_name = _file_name(part.text, names.stems), _stem(part.text) != re.split(r"[\\/]", part.text)[-1]
            if is_name or (called and part.kind == "phrase"):
                sure += add(name) and is_name
            elif part.kind == "path":
                folders.append(part.text)
            else:
                rest.append(part.text)
            continue
        if folded(token[0]) in names.stems and len(re.findall(r"\d+", token[0])) > 1:
            sure += add(token[0])
            continue
        end = 0
        for piece in _PIECE.finditer(token[0]):
            name = piece[0].strip("_")
            if len(name) < 3 or not re.search(r"\d", name):
                continue
            rest.append(token[0][end:piece.start()])
            end = piece.end()
            if add(name):
                numbers += 1
                if _YEAR.fullmatch(name):
                    years += 1
                elif re.search(r"\d{3}", name) and not _LIKE_A_MODEL.fullmatch(name):
                    sure += 1
        rest.append(token[0][end:])
    beside = " ".join([*rest, plain[at:]])
    only_numbers = numbers == len(found) == sure + years and numbers >= (2 if sure else 3) and not folders and not _LETTER.search(beside)
    return Listed(list(found.values()), bool(found) and (called or sure >= 2 or only_numbers),
                  not folders and not _LETTER.search(_JOINS.sub(" ", beside)), folders)


def _file_name(text: str, stems: dict[str, str]) -> str:
    """What a file is looked up by: all of its name where the library has one
    called that, whatever its type (a client is sent the JPEG of a RAW), or
    where it is too little to go by (13.jpg, a.jpg). Otherwise what a name may
    have in it."""
    name = re.split(r"[\\/]", text)[-1]
    stem = _stem(name)
    alone = _COPY.sub("", stem)
    own = stems.get(folded(stem)) or stems.get(folded(alone))
    if own:
        return own + name[len(stem):]
    return alone if re.search(r"\d{3}", alone) else name
