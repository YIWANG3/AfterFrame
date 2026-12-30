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
numbers, if there is a file called that. Which photos it is then of is not
said here (db/file_names.py): a name is handed on as it is written, with its
extension and its folder.
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator
from itertools import islice, pairwise
from typing import NamedTuple, Protocol
from urllib.parse import unquote

from .db.file_names import NARROW, ON_DISK, folded, is_path, meaning, stem_of
from .formats import IMPORTABLE_EXTENSIONS

NAMES_MOST = 500  # more than a client picks (db/browse.FIND_KEYWORD_LIMIT)


class Library(Protocol):
    def stems(self, names: Iterable[str]) -> dict[str, str]:
        """Which of these are names of photos' files, without the extension:
        by the name in small letters, as the file has it."""

    def files(self, paths: Iterable[str]) -> set[str]:
        """Which of these are photos' files, or the end of one's path."""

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
# A name goes on after what would be its end: IMG_1723.jpg-export.jpg is one
# file, and so is IMG_1723.jpg(1).jpg. Not over a word or a mark between two.
_JOINED = r"还有|[和与及跟或]"
_FURTHER = re.compile(rf"(?:\(\d{{1,2}}\))?(?:(?!{_JOINED})[^{_BETWEEN}(（\[【《〈「『‘'+&])*{_EXTENSION.pattern}", re.IGNORECASE)
_FURTHER_ON_DISK = re.compile(rf"(?:(?!{_JOINED})(?:[^{_BETWEEN}]|[/\\]))*{_EXTENSION.pattern}", re.IGNORECASE)
_PATH = re.compile(rf"(?<![^\s,，、;；|：(（{_FIRST}-{_LAST}])(?://?[^/\s][^/]*/|[A-Za-z]:[\\/]|\\\\(?=\S))")
# …/B0001723.3FR和/Volumes/…: a file ends, and the next path begins.
_NEXT_PATH = re.compile(rf"({_EXTENSION.pattern})(和|与|及|跟|以及)(?=//?[^/\s]|[A-Za-z]:[\\/]|\\\\\S)", re.IGNORECASE)
_FILE_URL = re.compile(r"(?<![A-Za-z0-9_])file://(?P<server>[^/\s]*)(?P<path>/(?:(?!file://)\S)*)", re.IGNORECASE)
_NAME_LENGTH = 255
_FOLDER_LENGTH = 1000
# How much is asked of the library, however long the text: names, and paths
# with something after them that may be of them.
_ENDS_TRIED = 1000
_STARTS_TRIED = 24
_PATHS_TRIED = 12

_AROUND = " \t,，、;；|"
# But 微信图片_20250101120000 is all of a name, and _DSC1234 after a word is its own.
_OWN = re.compile(r"(?<=[^\x00-\x7f])(?:[A-Za-z0-9]|_(?=[A-Za-z]))[\x21-\x7e]*$")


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
        if is_path(said) and not ON_DISK.match(said):
            return hold(_part(_rooted(said), "path"))
        return hold(Part(match[0], said, "path" if ON_DISK.match(said) else "file" if stem_of(said) else "phrase"))

    left = _QUOTED.sub(quoted, HELD.sub(" ", _FILE_URL.sub(_of_url, text)))
    left = _hold_paths(_narrowed(_NEXT_PATH.sub(r"\1 \2 ", left), library), library, hold)
    ends = list(_ends(left, _FURTHER))
    wanted: dict[tuple[int, int], str] = {
        (start, end.end()): left[start:end.start()] for end in ends[:_ENDS_TRIED] for start in _starts(left, end.start())}
    others = [match[0] for match in _TOKEN.finditer(left) if len(re.findall(r"\d+", match[0])) > 1]
    others += [piece[0] for piece in _PIECE.finditer(left) if _LIKE_A_MODEL.fullmatch(piece[0])]
    others += [part.text if part.kind == "phrase" else stem_of(part.text) or "" for part in parts]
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
    # Its folder may stand before it: 100CANON/IMG_1234.JPG.
    inside = {span: folder for span in taken[:_ENDS_TRIED] if (folder := _folder_before(left, span[0]))}
    there = library.files(folder + left[slice(*span)] for span, folder in inside.items()) if inside else set()
    pieces, at = [], 0
    for start, end in sorted(taken):
        kind, name = "file", left[start:end]
        if (path := inside.get((start, end), "") + name) in there and len(path) <= end - at:
            kind, name, start = "path", _rooted(path), end - len(path)
        pieces += [left[at:start], hold(_part(name, kind))]
        at = end
    parts = [_as_there(part, stems) if part.kind == "file" else part for part in parts]
    return Names("".join([*pieces, left[at:]]), parts, stems)


def _ends(text: str, further: re.Pattern[str]) -> Iterator[re.Match[str]]:
    """Where a file's name may end."""
    return (match for match in _EXTENSION.finditer(text) if match.start() and not further.match(text, match.end()))


def _narrowed(text: str, library: Library) -> str:
    """ＤＳＣ０１４４２ is DSC01442, as an input method for Chinese may write
    it. But a file that is there as it is written is that one."""
    narrow = text.translate(NARROW)
    if narrow == text:
        return text
    names, paths = {}, {}
    for end in islice(_ends(narrow, _FURTHER), _ENDS_TRIED):
        for start in _starts(narrow, end.start()):
            names[start, end.start()] = text[start:end.start()]
            if folder := _folder_before(narrow, start):
                paths[start - len(folder), end.end()] = text[start - len(folder):end.end()]
    for start, _, ends in _regions(narrow):
        paths.update({(start, start + end): text[start:start + end] for end in ends})
    stems = library.stems(names.values()) if names else {}
    files = library.files(paths.values()) if paths else set()
    left = list(narrow)
    for first, last in [*(span for span, name in names.items() if folded(name) in stems), *(span for span, path in paths.items() if path in files)]:
        left[first:last] = text[first:last]
    return "".join(left)


def _folder_before(text: str, end: int) -> str:
    start = end
    if text[end - 1:end] in ("/", "\\"):
        while start and end - start < _FOLDER_LENGTH and (text[start - 1] in "/\\" or _TOKEN.fullmatch(text[start - 1])):
            start -= 1
    return text[start:end]


def _of_url(match: re.Match[str]) -> str:
    """The path of file:///Users/…, file:///D:/… and file://nas/…"""
    path, server = unquote(match["path"]), match["server"]
    if server and server.lower() != "localhost":
        return f"//{server}{path}"
    return path[1:] if re.match(r"/[A-Za-z]:/", path) else path


def _as_there(part: Part, stems: dict[str, str]) -> Part:
    """A copy, IMG_1234 (2).jpg, of a file that is there is that one."""
    stem = stem_of(part.text) or ""
    alone = stems.get(folded(_COPY.sub("", stem)))
    if folded(stem) in stems or not alone:
        return part
    return _part(alone + part.text[len(stem):], "file")


def _rooted(path: str) -> str:
    return path if path[0] in "/\\" else f"/{path}"


def _part(name: str, kind: str) -> Part:
    return Part(f'"{name}"' if re.search(r"\s", name) else name, name, kind)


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


def _regions(text: str) -> Iterator[tuple[int, str, list[int]]]:
    """From where each path begins to the next one, and where in it a file's
    name may end."""
    for start, following in pairwise([*(match.start() for match in _PATH.finditer(text)), len(text)]):
        held = HELD.search(text, start, following)
        region = text[start:held.start() if held else following]
        yield start, region, [match.end() for match in islice(_ends(region, _FURTHER_ON_DISK), _STARTS_TRIED)]


def _hold_paths(text: str, library: Library, hold: Callable[[Part], str]) -> str:
    """A path goes on over spaces: to the name of a file, or the last word
    with a slash; and further, as far as the library has it. A file may also
    stand beside a folder, /DCIM/100CANON/ IMG_1234.JPG: if there is no such
    path, but that folder."""
    pieces, at, tried = [], 0, 0

    def there(path: str) -> bool:
        nonlocal tried
        tried += 1
        return tried <= _PATHS_TRIED and library.on_disk(path)

    regions = list(_regions(text))
    # A file that is there first: …/IMG_1.jpg (2).jpg.
    asked = [region[:end] for _, region, some in regions for end in some]
    files = library.files(asked) if asked else set()
    for start, region, some in regions:
        end = max((end for end in some if region[:end] in files), default=some[0] if some else 0)
        if not end:
            slash = max(region.rfind("/"), region.rfind("\\"))
            space = re.compile(r"\s").search(region, slash)
            end = len(region[:space.start() if space else None].rstrip(_AROUND))
        elif region[:end] not in files:
            for space in re.finditer(r"\s+", region[:end]):
                folder = region[:space.start()]
                if folder[-1] in "/\\" or there(f"{folder}/"):
                    end = space.start()
                    break
        for word in re.finditer(r"\S+", region) if region[:end] not in files else ():
            further = region[:word.end()].rstrip(_AROUND)
            if len(further) <= end:
                continue
            if not there(further):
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
    names: list[str]  # as written: "1723", "2025年猫.jpg", "/DCIM/IMG_1234.JPG"
    is_list: bool
    is_all: bool  # there is nothing else in the text
    others: list[str]  # what a list says and is not asked for: folders, D850


def listed(names: Names, left: str, *, called: bool = False) -> Listed:
    """The names in what is left of the text, and whether they are what it is
    about. Two files or numbers make a list. The box asks as the user types,
    so it must not take "Canon R5M2 2025", "RF100-400mm" or "the summers of
    2024 and 2025" for one, nor the camera in a list for one of its numbers. A
    year counts only among names and nothing else ("1723 2024"). `called`: the
    user says it is a list."""
    found: dict[tuple, str] = {}
    doubtful: dict[tuple, str] = {}  # less than a number: R5M2, D850, 12a
    sure = years = numbers = 0
    rest: list[str] = []
    folders: list[str] = []

    def add(name: str) -> bool:
        if meaning(name) in found or len(found) == NAMES_MOST:
            return False
        found[meaning(name)] = name
        return True

    plain = _AMOUNT.sub(" ", unicodedata.normalize("NFKC", left))
    at = 0
    for token in re.finditer(rf"[{_FIRST}-{_LAST}]|[^{_BETWEEN}]+", plain):
        rest.append(plain[at:token.start()])
        at = token.end()
        if HELD.fullmatch(token[0]):
            part = names.parts[ord(token[0]) - ord(_FIRST)]
            is_name = stem_of(part.text) is not None or (
                part.kind == "phrase" and re.search(r"\d", part.text) is not None and folded(part.text) in names.stems)
            if is_name or (called and part.kind == "phrase"):
                sure += add(part.text) and is_name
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
            if not add(name):
                continue
            numbers += 1
            if _YEAR.fullmatch(name):
                years += 1
            elif folded(name) in names.stems or (re.search(r"\d{3}", name) and not _LIKE_A_MODEL.fullmatch(name)):
                sure += 1
            else:
                doubtful[meaning(name)] = name
        rest.append(token[0][end:])
    beside = " ".join([*rest, plain[at:]])
    only_numbers = numbers == len(found) == sure + years and numbers >= (2 if sure else 3) and not folders and not _LETTER.search(beside)
    is_list = bool(found) and (called or sure >= 2 or only_numbers)
    if is_list and not called:
        found = {key: name for key, name in found.items() if key not in doubtful}
    return Listed(list(found.values()), is_list, not folders and not _LETTER.search(_JOINS.sub(" ", beside)),
                  [*folders, *(() if called else doubtful.values())])
