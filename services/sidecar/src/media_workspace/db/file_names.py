"""Which photos a file's name is of: the one rule, wherever a name is looked
up. In the search box alone, among words or in a list, in the condition it is
saved as, and by an agent.

    1723                      a part of a name: B0001723.3FR
    IMG_1723.jpg              all of a name, whatever type the photo's file is
                              (a client is sent the JPEG of a RAW)
    /CARD/A/IMG_1723.jpg      that file. Where there is none, the ones whose
                              path ends so

A name is of a photo by the photo's own file or its RAW's, one it was made
from or is merged with, with A to Z the same in either case (as LIKE has it),
and é the same in one piece or two. A part, or a folder, is the same in wide
letters and digits too, １７２３; all of a name is as it is written.
"""
from __future__ import annotations

import json
import re
import sqlite3
import string
import unicodedata
from collections import defaultdict
from collections.abc import Iterable, Sequence
from functools import lru_cache
from typing import NamedTuple, TypeVar

from ..formats import IMPORTABLE_EXTENSIONS
from .raw_pairs import MERGED_INTO_SQL

# A place on disk: /Volumes/Photos/2025-11-03, C:\Photos, \\nas\photos.
ON_DISK = re.compile(r"//?[^/]+/|[A-Za-z]:[\\/]|\\\\")
_WHOLE = re.compile(rf"(?P<folder>.*[\\/])?(?P<stem>[^\\/\s][^\\/]*)(?:{'|'.join(map(re.escape, sorted(IMPORTABLE_EXTENSIONS)))})", re.IGNORECASE | re.DOTALL)
_SMALL = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)


def folded(name: str) -> str:
    """As SQLite's lower() has it, and with its accents in one piece."""
    return name.lower() if name.isascii() else unicodedata.normalize("NFC", name).translate(_SMALL)


# ＤＳＣ０１４４２, as an input method for Chinese may write it.
NARROW = {ord(wide): unicodedata.normalize("NFKC", wide) for wide in map(chr, range(0xFF10, 0xFF5B)) if wide.isalnum()}


def _narrow(name: str) -> str:
    return name.lower() if name.isascii() else folded(name.translate(NARROW))


def _place(path: str) -> str:
    return _narrow(path).replace("\\", "/")


def stem_of(name: str) -> str | None:
    """What a whole file is called, without its folder and extension; None
    for what is no whole file's name."""
    whole = _WHOLE.fullmatch(name)
    return whole["stem"] if whole else None


def is_path(name: str) -> bool:
    """A whole file's name with where it is."""
    whole = _WHOLE.fullmatch(name)
    return whole is not None and whole["folder"] is not None


class _Name(NamedTuple):
    text: str  # the part, the stem, or the path
    stem: str | None = None  # of a path
    whole: bool = False


def _read(name: str) -> _Name:
    name = folded(name.strip())
    whole = _WHOLE.fullmatch(name)
    if whole is None:
        return _Name(_narrow(name))
    if whole["folder"] is None:
        return _Name(whole["stem"], whole=True)
    path = name.replace("\\", "/")
    return _Name(path if path.startswith("/") or ON_DISK.match(path) else f"/{path}", whole["stem"])


def meaning(name: str) -> tuple:
    """The same for two names that are of the same photos: IMG_1723.jpg and
    img_1723.CR3."""
    return _read(name)


@lru_cache(maxsize=8)
def _any_of(parts: str) -> re.Pattern[str]:
    return re.compile("|".join(map(re.escape, json.loads(parts))))


def register(connection: sqlite3.Connection) -> None:
    """SQLite compares as folded() does: what is written alike may differ (e
    and an accent is no "e"), and what isn't be the same."""
    connection.create_function("folded_name", 1, lambda name: name and folded(name), deterministic=True)
    connection.create_function("folded_path", 1, lambda path: path and folded(path).replace("\\", "/"), deterministic=True)
    connection.create_function("folder_path", 1, lambda path: path and _place(path), deterministic=True)
    connection.create_function("has_part", 2, lambda name, parts: name and _any_of(parts).search(_narrow(name)) is not None, deterministic=True)


_ONE_OF = "IN (SELECT value FROM json_each(?))"


def in_stem(part: str) -> tuple[str, list[object]]:
    """A SELECT of the photos with this in their file's name."""
    return "SELECT asset_id FROM assets WHERE has_part(stem, ?)", [json.dumps([_narrow(part)])]


def photos_named(names: Iterable[str]) -> tuple[str, list[object]]:
    """A SELECT of the asset_ids of the photos that any of the names is of."""
    read = [name for name in map(_read, names) if name.text]
    ways: list[str] = []
    params: list[object] = []
    if whole := [name.text for name in read if name.whole]:
        ways.append(f"folded_name(stem) {_ONE_OF}")
        params.append(json.dumps(whole))
    if parts := [name.text for name in read if not name.whole and name.stem is None]:
        ways.append("has_part(stem, ?)")
        params.append(json.dumps(parts))
    if paths := [name for name in read if name.stem is not None]:
        stems = json.dumps([name.stem for name in paths])
        ways.append(f"""(folded_name(file.stem) {_ONE_OF} AND EXISTS (
            SELECT 1 FROM json_each(?) AS path WHERE substr(folded_path(file.canonical_path), -length(path.value)) = path.value AND (
                folded_path(file.canonical_path) = path.value
                OR path.value NOT IN (SELECT folded_path(same.canonical_path) FROM assets AS same WHERE folded_name(same.stem) {_ONE_OF}))))""")
        params += [stems, json.dumps([name.text for name in paths]), stems]
    if not ways:
        return "SELECT asset_id FROM assets WHERE 0", []
    return f"""WITH named AS MATERIALIZED (SELECT asset_id FROM assets AS file WHERE {' OR '.join(ways)})
        SELECT asset_id FROM named UNION SELECT image_asset_id FROM image_lookup_registry WHERE raw_asset_id IN (SELECT asset_id FROM named)
        UNION {MERGED_INTO_SQL} (SELECT asset_id FROM named)""", params


_Photo = TypeVar("_Photo")


def by_name(connection: sqlite3.Connection, names: Sequence[str], photos: Iterable[tuple[_Photo, Iterable[tuple[str, str]]]]) -> list[list[_Photo]]:
    """Which of these photos (photos_named) each of the names is of. A photo
    comes with the stem and the path of its file, and of its RAWs'."""
    found: list[list[_Photo]] = [[] for _ in names]
    whole: dict[str, list[int]] = defaultdict(list)
    paths: dict[str, list[tuple[str, int]]] = defaultdict(list)
    parts: list[tuple[str, int]] = []
    for number, name in enumerate(map(_read, names)):
        if name.whole:
            whole[name.text].append(number)
        elif name.stem is not None:
            paths[name.stem].append((name.text, number))
        elif name.text:
            parts.append((name.text, number))
    # Most hold one of the parts or none, and the alternation says so without
    # asking each of them in turn.
    any_part = re.compile("|".join(re.escape(text) for text, _ in parts)) if parts else None
    known = {path for there in _paths(connection, paths).values() for path in there}
    for photo, files in photos:
        hits: set[int] = set()
        for stem, path in files:
            part, stem = _narrow(stem), folded(stem)
            hits.update(whole.get(stem, ()))
            if stem in paths:
                path = folded(path).replace("\\", "/")
                hits.update(number for text, number in paths[stem] if (path == text if text in known else path.endswith(text)))
            if any_part and any_part.search(part):
                hits.update(number for text, number in parts if text in part)
        for number in hits:
            found[number].append(photo)
    return found


def stems_there(connection: sqlite3.Connection, names: Iterable[str]) -> dict[str, str]:
    """Which of these files are called, without the extension: the name as it
    is folded, and as the file has it."""
    asked = json.dumps(list(map(folded, names)))
    return {folded(stem): stem for stem, in connection.execute(f"SELECT DISTINCT stem FROM assets WHERE folded_name(stem) {_ONE_OF}", (asked,))}


def _paths(connection: sqlite3.Connection, stems: Iterable[str]) -> dict[str, list[str]]:
    """Where the files of these names are."""
    there: dict[str, list[str]] = defaultdict(list)
    if asked := list(stems):
        for stem, path in connection.execute(f"SELECT stem, canonical_path FROM assets WHERE folded_name(stem) {_ONE_OF}", (json.dumps(asked),)):
            there[folded(stem)].append(folded(path).replace("\\", "/"))
    return there


def files_there(connection: sqlite3.Connection, paths: Iterable[str]) -> set[str]:
    """Those of the paths that are, or end, a photo's file's."""
    asked = {path: name for path in paths if (name := _read(path)).stem is not None}
    there = _paths(connection, (name.stem or "" for name in asked.values()))
    return {path for path, name in asked.items() if any(file.endswith(name.text) for file in there[name.stem or ""])}


def in_folder(path: str, *, starts: bool = False) -> tuple[str, list[object]]:
    """A SELECT of the photos with this in their path, written with either
    slash: `starts`, at its start."""
    return f"SELECT asset_id FROM assets WHERE instr(folder_path(canonical_path), ?) {'= 1' if starts else '> 0'}", [_place(path)]
