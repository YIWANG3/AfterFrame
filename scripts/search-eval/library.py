"""What the catalog knows about each photo, read from its own tables with
plain SQL, and which photos a query may rightly find. Independent of the
sidecar's search code on purpose (words.py)."""
from __future__ import annotations

import gzip
import json
import re
import sqlite3
from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path

from words import DATA, Field, plain, runs, split_model, terms, tokens

HERE = Path(__file__).resolve().parent
CAPTION = 160  # characters of it are kept, for the report
FIELDS = ("people", "tags", "places", "albums", "text", "caption", "file", "gear", "date")
MONTHS = "January February March April May June July August September October November December".split()


@dataclass(frozen=True)
class Photo:
    asset_id: str
    stem: str
    caption: str
    taken: str
    place: str
    preview: str


def common_names(kind: str) -> dict:
    return json.loads((HERE / "common_names.json").read_text(encoding="utf-8"))[kind]


def city_name(name: str | None) -> str:
    """东京都 → 东京, 大阪市 → 大阪, 某地 (新墨西哥州) → 某地"""
    name = re.sub(r"\s*[(（].*?[)）]", "", plain(name)).strip()
    return name[:-1] if len(name) > 2 and name[-1] in "都市" else name


class Library:
    def __init__(self, database: Path) -> None:
        db = sqlite3.connect(f"{database.resolve().as_uri()}?mode=ro", uri=True)
        try:
            self._read(db)
        finally:
            db.close()

    def _read(self, db: sqlite3.Connection) -> None:
        # The photos the grid shows: a RAW merged with its JPG is not one.
        rows = db.execute("""
            SELECT a.asset_id, a.stem, a.canonical_path, a.extension, a.asset_type, a.user_description, a.metadata_json,
                   n.caption, n.detected_text, t.text, p.relative_path, n.asset_id IS NOT NULL
            FROM assets a JOIN image_lookup_registry r ON r.image_asset_id = a.asset_id
            LEFT JOIN asset_ai_annotations n ON n.asset_id = a.asset_id
            LEFT JOIN asset_local_text t ON t.asset_id = a.asset_id
            LEFT JOIN preview_entries p ON p.asset_id = a.asset_id AND p.kind = 'preview' AND p.status = 'ready'
            WHERE r.match_status IN ('auto_bound', 'manual_confirmed', 'unmatched', 'pending_confirmation')
              AND a.asset_id NOT IN (
                SELECT raw_asset_id FROM raw_pairs WHERE state = 'paired' AND COALESCE(
                    (SELECT json_extract(value_json, '$.mode') FROM app_settings WHERE setting_key = 'raw_pairs'), 'merge') = 'merge')
            GROUP BY a.asset_id ORDER BY a.asset_id""").fetchall()
        self.index = {row[0]: number for number, row in enumerate(rows)}
        self.fields = {name: Field() for name in FIELDS}
        self.stems = [plain(row[1]) for row in rows]
        # Whose notes say what is to be seen; one the picture search has no
        # vector of, or only one of the file as it was, is no fault of it.
        try:
            self._seen_by = dict(db.execute("""
                SELECT asset_id, s.model FROM asset_semantic s JOIN assets a USING (asset_id)
                WHERE s.fingerprint = a.fingerprint AND s.file_size = a.file_size AND s.modified_time = a.modified_time"""))
        except sqlite3.OperationalError:  # an older catalog
            self._seen_by = {}
        self._noted = {row[0] for row in rows if row[11]}
        self.judge({*self._seen_by.values()})
        self.models: dict[str, set[int]] = defaultdict(set)
        self.lenses: dict[str, set[int]] = defaultdict(set)
        self.makes: dict[str, set[int]] = defaultdict(set)
        self.days: dict[str, set[int]] = defaultdict(set)
        self.folders: dict[str, set[int]] = defaultdict(set)
        for number, (_, stem, path, extension, _, own, metadata, caption, seen, read, *_) in enumerate(rows):
            details = json.loads(metadata or "{}")
            make, model, lens = (str(details.get(key) or "").strip() for key in ("camera_make", "camera_model", "lens_model"))
            for name, group in ((model, self.models), (lens, self.lenses), (make, self.makes)):
                if name:
                    group[name].add(number)
            folders = [part for part in re.split(r"[\\/]", path or "")[:-1] if part]
            for folder in folders:
                self.folders[folder].add(number)
            taken = re.match(r"(\d{4})-(\d\d)-(\d\d)", str(details.get("capture_time") or ""))
            if taken and 1 <= int(taken[2]) <= 12:
                year, month, day = map(int, taken.groups())
                self.days[taken[0]].add(number)
                name = MONTHS[month - 1]
                self.fields["date"].add(number, (f"{year}年{month}月{day}日", taken[0], f"{name} {year}", f"{name[:3]} {year}"))
            self.fields["file"].add(number, (stem, *folders, str(extension or "").lstrip(".")))
            self.fields["gear"].add(number, (make, model, lens, split_model(model), split_model(lens)))
            self.fields["caption"].add(number, (own, caption, details.get("title"), details.get("artist")))
            self.fields["text"].add(number, re.split(r"[\n,，、/]", f"{seen or ''}\n{read or ''}"))
            self.fields["text"].add(number, (seen, read))
        self._people(db)
        self._tags(db)
        self._albums(db)
        place = self._places(db)
        self.photos = [
            Photo(row[0], row[1], (row[5] or row[7] or "")[:CAPTION], str(json.loads(row[6] or "{}").get("capture_time") or "")[:10],
                  place.get(number, ""), row[10] or "")
            for number, row in enumerate(rows)
        ]

    def judge(self, models: set[str]) -> None:
        """What is right is said of photos with notes that every version can
        compare: each reads the vectors of its own model alone."""
        self.annotated = {self.index[asset_id] for asset_id in self._noted if models and models <= {self._seen_by.get(asset_id)}}
        self.unpictured = len(self._noted) - len(self.annotated)

    def _groups(self, db: sqlite3.Connection, sql: str) -> dict[str, set[int]]:
        found: dict[str, set[int]] = defaultdict(set)
        for name, asset_id in db.execute(sql):
            if name and asset_id in self.index:
                found[name].add(self.index[asset_id])
        return dict(found)

    def _add(self, field: str, groups: dict[str, set[int]], names=lambda name: (name,)) -> None:
        for name, photos in groups.items():
            for photo in photos:
                self.fields[field].add(photo, names(name))

    def _people(self, db: sqlite3.Connection) -> None:
        self.people = self._groups(db, """
            SELECT DISTINCT g.name, f.asset_id FROM person_groups g JOIN person_group_faces m ON m.group_id = g.group_id
            JOIN asset_faces f ON f.face_id = m.face_id WHERE g.state != 'ignored' AND m.membership_state != 'rejected'""")
        self._add("people", self.people)

    def _tags(self, db: sqlite3.Connection) -> None:
        self.tags = self._groups(db, "SELECT tag, asset_id FROM asset_tags")
        self.aliases = dict(db.execute("SELECT alias, tag FROM tag_aliases"))
        spelled = defaultdict(list)
        for alias, tag in self.aliases.items():
            spelled[tag].append(alias)
        self._add("tags", self.tags, lambda tag: (tag, *spelled[tag]))

    def _albums(self, db: sqlite3.Connection) -> None:
        self.albums = self._groups(db, """
            SELECT c.name, i.asset_id FROM collections c JOIN collection_items i ON i.collection_id = c.collection_id""")
        self._add("albums", self.albums)

    def _places(self, db: sqlite3.Connection) -> dict[int, str]:
        rows = [(self.index[row[0]], *row[1:]) for row in db.execute(
            "SELECT asset_id, country_code, admin1, locality, landmark, city_en, city_zh FROM asset_locations") if row[0] in self.index]
        self.countries: dict[str, set[int]] = defaultdict(set)
        self.cities: dict[tuple[str, str], set[int]] = defaultdict(set)
        self.landmarks: dict[str, set[int]] = defaultdict(set)
        self.places: dict[str, set[int]] = defaultdict(set)  # any place column, by its plain name
        self.sights: dict[str, set[int]] = defaultdict(set)  # landmarks by their Chinese names
        chinese = {plain(row[5]): city_name(row[6]) for row in rows if row[5] and row[6]}
        countries = common_names("countries")
        official = json.loads((DATA / "country_names.json").read_text(encoding="utf-8"))
        self.place_names = {name for name in chinese.values() if name} | {names[0] for names in countries.values()}
        shown = {}
        for photo, code, admin, locality, landmark, city_en, city_zh in rows:
            if code:
                self.countries[code].add(photo)
            if city_en or city_zh:
                self.cities[city_en or "", city_name(city_zh)].add(photo)
            if landmark:
                self.landmarks[landmark].add(photo)
                for name in self.landmark_names.get(plain(landmark), ()):
                    self.sights[name].add(photo)
                    self.place_names.add(name)
            named = [name for name in (city_en, city_name(city_zh), admin, locality, landmark) if name]
            for name in {plain(name) for name in named}:
                self.places[name].add(photo)
            known = official.get(code) or {}
            self.fields["places"].add(photo, (
                *named, *(chinese[plain(name)] for name in named if plain(name) in chinese),
                *(self.landmark_names.get(plain(landmark), ()) if landmark else ()),
                *countries.get(code, ()), known.get("en"), known.get("zh")))
            shown[photo] = " · ".join(dict.fromkeys(name for name in (landmark, city_en or locality or admin, code) if name))
        return shown

    @cached_property
    def landmark_names(self) -> dict[str, tuple[str, ...]]:
        """A sight's Chinese names by its English one, from the gazetteer (best
        known first) and from the list written by hand."""
        found: dict[str, tuple[str, ...]] = {}
        with gzip.open(DATA / "gazetteer.json.gz") as file:
            sights = json.load(file)["landmarks"]
        for sight in sorted(sights, key=lambda item: -item.get("links", 0)):
            if sight.get("en") and sight.get("zh"):
                found.setdefault(plain(sight["en"]), (plain(sight["zh"]),))
        for english, names in common_names("landmarks").items():
            found[plain(english)] = tuple(dict.fromkeys((*names, *found.get(plain(english), ()))))
        return found

    # ── what a query may find ───────────────────────────────────────────────
    def with_term(self, term: str, *, prefix: bool = False) -> set[int]:
        """Photos where the term is a word, or words side by side, of anything
        known about them; a number may also be any part of the file name."""
        def anywhere(text: str, start: bool = False) -> set[int]:
            words = tokens(text)
            if len(words) == 1 and len(words[0]) == 1 and not words[0].isascii():
                return self._with_character(words[0])
            return set().union(*(field.find(words, prefix=start) for field in self.fields.values()))

        words = tokens(term)
        found = anywhere(term) | self.fields["gear"].find(tokens(split_model(term)))
        if len(words) == 1:
            found |= set().union(*(field.related(words[0]) for field in self.fields.values()))
        if prefix:
            found |= anywhere(term, True)
        if len(parts := runs(term)) > 1 and all(tokens(part) for part in parts):
            found |= set.intersection(*(anywhere(part) for part in parts))
        if any(char.isdigit() for char in term):
            found |= self.with_stem(term)
        # 蓝色 is what the caption calls blue.
        for name in self._english.get(term, ()):
            found |= self.fields["tags"].find(tokens(name)) | self.fields["caption"].find(tokens(name))
        return found

    @cached_property
    def _english(self) -> dict[str, list[str]]:
        """The tags a Chinese word stands for."""
        return {alias: [tag] for alias, tag in self.aliases.items()} | {chinese: tags for chinese, tags, _ in common_names("concepts")}

    def _with_character(self, char: str) -> set[int]:
        """山 is a mountain, and also the end of 旧金山. One character is not
        looked for inside the names of cities. A sight is what its name ends
        in: 金门大桥 is a 桥 and no 门."""
        found = {photo for name, photos in self.sights.items() if name.endswith(char) for photo in photos}
        for kind, field in self.fields.items():
            if kind in ("albums", "file"):
                names = [f" {' '.join(name)} " for name in self.place_names if char in name]
                for photo in field.find([char]):
                    text = field.text(photo)
                    for name in names:
                        text = text.replace(name, "  ")
                    if char in text:
                        found.add(photo)
            elif kind != "places":
                found |= field.find([char])
        return found

    def with_stem(self, part: str) -> set[int]:
        wanted = plain(part)
        return {number for number, stem in enumerate(self.stems) if wanted in stem}

    def may_find(self, query: str, *, typing: bool = False) -> set[int]:
        """Every term, each wherever it is. `typing`: the last one may be
        only the beginning of a word."""
        wanted = [term for term in terms(query) if tokens(term)]
        if not wanted:
            return set()
        return set.intersection(*(self.with_term(term, prefix=typing and term is wanted[-1]) for term in wanted))
