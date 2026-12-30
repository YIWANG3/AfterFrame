"""Which photos a file's name is of (db/file_names.py): the same ones wherever
it is looked up, and the ones a plain reading of the rule says."""
from __future__ import annotations

import json
import random
import tempfile
import unicodedata
import unittest
from pathlib import Path
from unittest.mock import patch

from media_workspace import find as finder
from media_workspace.db import connect, init_db, list_image_assets, raw_pairs
from media_workspace.db.browse import FIND_MATCH_LIMIT, Found, count_image_assets, find_by_keywords
from media_workspace.db.collections import add_collection_items, create_collection, list_collections
from media_workspace.db.file_names import photos_named
from media_workspace.db.smart_rules import normalize_rules

FOLDERS = ("/card/A", "/card/B", "/backup/card/A", "/My Photos/100CANON", "/旅行")
STEMS = ("IMG_1723", "IMG_17235", "DSC_1723", "B0001746", "IMG_1746", "img_1746", "IMG_1723-编辑", "IMG_1723 (2)", "1723", "13", "IMG_13", "2025年猫", "IMG 1723 1746", "D850", "Café 1723")
EXTENSIONS = (".jpg", ".JPG", ".png", ".CR3")


class Library(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.object(finder.picture_model, "installed", return_value=False))
        root = Path(self.enterContext(tempfile.TemporaryDirectory())) / "test.afcatalog"
        root.mkdir()
        self.db = connect(root / "catalog.sqlite3")
        self.addCleanup(self.db.close)
        init_db(self.db)
        self.files: dict[str, list[str]] = {}  # a photo's file, and its RAW's

    def file(self, asset_id: str, path: str, kind: str = "image") -> None:
        name = path.rpartition("/")[2]
        stem, _, extension = name.rpartition(".")
        self.db.execute(
            "INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time) "
            "VALUES (?, ?, ?, ?, '', '', ?, 'f', 1, 'm')", (asset_id, kind, path, stem, f".{extension.lower()}"))

    def photo(self, path: str, raw: str | None = None, *, stars: int = 0) -> str:
        asset_id = f"p{len(self.files)}"
        self.file(asset_id, path)
        if raw:
            self.file(f"{asset_id}-raw", raw, "raw")
        self.db.execute("UPDATE assets SET app_rating = ? WHERE asset_id = ?", (stars, asset_id))
        self.db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, raw_asset_id, match_status, resolver_version) VALUES (?, ?, ?, ?, 't')",
                        (path, asset_id, f"{asset_id}-raw" if raw else None, "auto_bound" if raw else "unmatched"))
        self.db.commit()
        self.files[asset_id] = [path, *([raw] if raw else [])]
        return asset_id

    def find(self, text: str, **options) -> dict:
        return finder.find(self.db, text, **options)

    def shown(self, answer: dict, **view) -> set[str]:
        """The photos in the grid, which the number above it and a smart
        collection of the same say too."""
        found = Found.read(json.dumps(answer))
        photos = {row["asset_id"] for row in list_image_assets(self.db, "all", 5000, 0, found, **view)}
        self.assertEqual(count_image_assets(self.db, "all", found, **view), len(photos))
        base = view.get("base")
        for condition in answer["filters"]:
            base = {"status": "all", "search": "", "filters": condition, **({"base": base} if base else {})}
        if not answer["words"] and not answer["none"]:
            self.assertEqual({row["asset_id"] for row in list_image_assets(self.db, "all", 5000, 0, base=base)}, photos)
        return photos

    def counts(self, answer: dict) -> dict[str, int]:
        return {entry["keyword"]: entry["count"] for entry in answer["list"]["keywords"]}


def is_of(name: str, file: str) -> bool:
    """The rule, read plainly; what is said of a path is in named()."""
    small = str.maketrans({chr(65 + number): chr(97 + number) for number in range(26)})
    name, file = name.translate(small), file.translate(small)
    stem = file.rpartition("/")[2].rpartition(".")[0]
    if not name.endswith((".jpg", ".png", ".cr3", ".3fr")):
        return name in stem
    if "/" in name:
        return file.endswith("/" + name.lstrip("/"))
    return name.rpartition(".")[0] == stem


class OneRule(Library):
    def named(self, name: str) -> set[str]:
        there = {photo for photo, files in self.files.items() if any(is_of(name, file) for file in files)}
        if "/" in name:
            exact = {photo for photo in there if any(file.lower() == name.lower() for file in self.files[photo])}
            return exact or there
        return there

    def test_what_the_web_version_is_tested_with(self) -> None:
        """shared/fileNames.mjs reads names by itself."""
        cases = json.loads((Path(__file__).parent / "disk_names.json").read_text(encoding="utf-8"))["is_of"]
        for name, stem, expected in cases:
            with self.subTest(name=name, stem=stem):
                self.db.execute("DELETE FROM assets")
                self.file("one", f"/x/{stem}.jpg")
                photos, params = photos_named([name])
                self.assertEqual(bool(self.db.execute(photos, params).fetchall()), expected)

    def test_a_name_is_of_the_same_photos_everywhere(self) -> None:
        dice = random.Random(6)
        for _ in range(25):
            self.db.execute("DELETE FROM image_lookup_registry")
            self.db.execute("DELETE FROM assets")
            self.files = {}
            paths = {f"{dice.choice(FOLDERS)}/{dice.choice(STEMS)}{dice.choice(EXTENSIONS)}" for _ in range(dice.randint(3, 25))}
            by_letters: dict[str, str] = {path.lower(): path for path in sorted(paths)}
            for path in by_letters.values():
                self.photo(path, f"/raw/{dice.choice(STEMS)}-{len(self.files)}.CR3" if dice.random() < 0.2 else None, stars=dice.choice((0, 4)))
            for _ in range(12):
                names = []
                for _ in range(dice.randint(2, 5)):
                    stem = dice.choice(STEMS)
                    names.append(dice.choice((
                        lambda: dice.choice(("1723", "1746", "IMG_17", "0001746", "9988")), lambda stem=stem: stem + dice.choice((*EXTENSIONS, ".3FR")),
                        lambda stem=stem: f"{dice.choice(FOLDERS)}/{stem}{dice.choice(EXTENSIONS)}"))())
                each = {name: self.named(name) for name in names}
                every = set().union(*each.values())
                photos, params = photos_named(names)
                self.assertEqual({row[0] for row in self.db.execute(photos, params)} & set(self.files), every, names)
                self.assertEqual({row["asset_id"] for row in list_image_assets(self.db, "all", 500, 0, filters={"name_contains": names})}, every, names)
                for entry in find_by_keywords(self.db, names)["keywords"]:
                    self.assertEqual({match["asset_id"] for match in entry["matches"]}, each[entry["keyword"]], names)
                # As a list in the box, with its marks or without, inside a place and out of it.
                written = " ".join(name if dice.random() < 0.5 and " " not in name else f'"{name}"' for name in names)
                answer = self.find(written, as_list=True)
                copies = {name for name in names if " (2)" in name and not self.named(name.rpartition("/")[2])}  # read as the file they are copies of
                if not copies:
                    self.assertEqual(self.shown(answer), every, written)
                    self.assertEqual(set(self.counts(answer).values()), {len(photos) for photos in each.values()} | set(self.counts(answer).values()), written)
                rated = {"status": "all", "filters": {"rating_min": 4}}
                inside = self.find(written, as_list=True, place={"base": rated})
                self.assertEqual(self.shown(inside, base=rated), self.shown(answer) & {photo for photo in self.files if self.db.execute(
                    "SELECT app_rating FROM assets WHERE asset_id = ?", (photo,)).fetchone()[0] >= 4}, written)
                # And each file alone, which is no list.
                for name in names:
                    if "." in name and name not in copies:
                        alone = self.find(f'"{name}"')
                        self.assertEqual((alone["list"], self.shown(alone)), (None, each[name]), name)

    # ── what the sixth review found ─────────────────────────────────────────

    def test_a_path_in_a_list_is_that_file(self) -> None:
        a, b, c, d = (self.photo(f"/card/{folder}/{stem}.jpg") for stem in ("IMG_1723", "IMG_1746") for folder in "AB")
        for text, photos in (
            ("/card/A/IMG_1723.jpg", {a}), ("/card/A/IMG_1723.jpg /card/B/IMG_1746.jpg", {a, d}), ('"/card/A/IMG_1723.jpg" "/card/B/IMG_1746.jpg"', {a, d}),
            ("/card/A/IMG_1723.jpg /card/B/IMG_1723.jpg", {a, b}), ("/card/A/ IMG_1723.jpg", {a}), ("IMG_1723.jpg /card/A/", {a}), ("/card/A IMG_1746.jpg", {c}),
            ("A/IMG_1723.jpg B/IMG_1746.jpg", {a, d}), ("B/IMG_1723.jpg", {b}), ("card/A/IMG_1723.jpg", {a}), ("/card/A/IMG_1723.jpg 1746", {a, c, d}),
        ):
            with self.subTest(text):
                self.assertEqual(self.shown(self.find(text)), photos)
        # A folder whose name goes on after a space, and a file that isn't in it.
        there = self.photo("/card/A b/IMG_1723.jpg")
        self.assertEqual(self.shown(self.find("/card/A b/IMG_1723.jpg")), {there})
        self.assertEqual(self.shown(self.find("/card/A b/IMG_9999.jpg")), set())

    def test_a_path_is_the_file_there_wherever_one_looks(self) -> None:
        """Also beside a name that another file with that path's end has."""
        self.photo("/a/IMG_1.jpg", stars=4)
        other = self.photo("/x/a/IMG_1.jpg")
        inside = {"base": {"status": "all", "filters": {"rating_max": 0}}}
        answer = self.find("/a/IMG_1.jpg IMG_1.jpg", as_list=True, place=inside)
        self.assertEqual(self.counts(answer), {"/a/IMG_1.jpg": 0, "IMG_1.jpg": 1})
        self.assertEqual(self.shown(answer, **inside), {other})

    def test_a_whole_name_is_never_a_part_of_one(self) -> None:
        self.photo("/x/IMG_12345.jpg")
        found = self.photo("/x/IMG_1746.jpg")
        self.photo("/x/IMG_17465.jpg")
        for text in ("IMG_1234.jpg IMG_1746.jpg", '"IMG_1234.jpg" "IMG_1746.jpg"', "IMG_1234.3FR IMG_1746.3FR"):
            answer = self.find(text)
            self.assertEqual((list(self.counts(answer).values()), self.shown(answer)), ([0, 1], {found}), text)

    def test_a_photo_elsewhere_takes_none_away_here(self) -> None:
        png, other = self.photo("/two/IMG_1723.png"), self.photo("/two/IMG_1746.jpg")
        short = self.photo("/two/IMG_13.jpg")
        here = {"status": "all", "filters": {"in_folder": "/two", "in_folder_descendants": True}}
        questions = {"IMG_1723.jpg": {png}, "IMG_1723.jpg IMG_1746.jpg": {png, other}, "13.jpg": set(), "/two/IMG_1746.jpg": {other}, "two/IMG_1746.jpg": {other}}

        def ask() -> dict[str, set[str]]:
            return {text: self.shown(self.find(text, place={"base": here}), base=here) for text in questions}

        self.assertEqual(ask(), questions)
        for path in ("/one/IMG_1723.jpg", "/one/IMG_1723.CR3", "/one/two/IMG_1746.jpg", "/one/noise.jpg"):
            self.photo(path)
        self.db.execute("UPDATE assets SET user_description = '13.jpg IMG_1723.jpg' WHERE stem = 'noise'")
        self.db.commit()
        self.assertEqual(ask(), questions)
        self.assertEqual(self.shown(self.find("13.jpg")), set())
        self.assertEqual(self.shown(self.find("13")), {short, "p6"})

    def test_too_many_or_none_is_nothing(self) -> None:
        for number in range(FIND_MATCH_LIMIT):
            self.photo(f"/x/IMG_1234_{number:02}.jpg")
        self.assertEqual(len(self.shown(self.find("1234 9988"))), FIND_MATCH_LIMIT)
        self.photo("/x/IMG_1234_50.jpg")
        for text, none, saved in (("1234 9988", False, ["9988"]), ("1234 IMG_1234", True, None), ("9987 9988", False, ["9987", "9988"])):
            answer = self.find(text)
            self.assertEqual((answer["none"], answer["filters"], self.shown(answer)), (none, [{"name_contains": saved}] if saved else [], set()), text)
        one = self.photo("/x/DSC_9988.jpg")
        self.assertEqual(self.shown(self.find("1234 9988")), {one})
        # What was not there when it was asked is, for the same condition, as soon as it is imported.
        before = self.find("9987 9988")
        late = self.photo("/x/DSC_9987.jpg")
        self.assertEqual(self.shown(before), {one, late})

    def test_as_many_names_as_a_list_may_have(self) -> None:
        names = [f"IMG_{number}.jpg" for number in range(1000, 1500)]
        for name in names[:3]:
            self.photo(f"/x/{name}")
        last = self.photo("/x/sent.jpg", "/raw/IMG_1499.CR3")
        for ways in (names, [name[:-4] for name in names], [f"/x/{name}" for name in names], [name if number % 2 else name[4:-4] for number, name in enumerate(names)]):
            answer = self.find(" ".join(ways))
            photos = self.shown(answer)
            self.assertEqual((len(answer["list"]["keywords"]), len(photos), last in photos), (500, 3 if ways[0][0] == "/" else 4, ways[0][0] != "/"))
            # As a smart collection, inside another and turned round.
            rules = normalize_rules({"status": "all", "filters": answer["filters"][-1], "base": {"status": "all", "filters": answer["filters"][-1]}})
            self.assertEqual(count_image_assets(self.db, "all", base=rules), len(photos))
            self.assertEqual(count_image_assets(self.db, "all", filters={**answer["filters"][-1], "exclude": ["name_contains"]}), 4 - len(photos))
        smart = create_collection(self.db, "list", kind="smart", rules_json=json.dumps({"status": "all", "filters": {"name_contains": names}}))["collection_id"]
        self.assertEqual([row["item_count"] for row in list_collections(self.db) if row["collection_id"] == smart], [4])

    def test_the_camera_in_a_list_is_none_of_its_numbers(self) -> None:
        one, two, gear = (self.photo(f"/x/{stem}.jpg") for stem in ("DSC_1723", "DSC_1746", "IMG_D850"))
        for text, aside in (("用D850拍的 1723 1746", ["D850"]), ("1723 1746 600D", ["600D"]), ("R5M2 1723 1746", ["R5M2"]), ("D850 1723 1746", ["D850"])):
            answer = self.find(text)
            self.assertEqual((self.counts(answer), answer["list"]["aside"], self.shown(answer)), ({"1723": 1, "1746": 1}, aside, {one, two}), text)
        self.db.execute("UPDATE assets SET metadata_json = json_object('camera_model', 'NIKON D850') WHERE asset_id = ?", (one,))
        self.db.commit()
        self.assertEqual(self.shown(self.find("用NIKON D850拍的 1723 1746")), {one})
        # Said to be one, or a file's own name.
        self.assertEqual(self.shown(self.find("D850 1723", as_list=True)), {one, gear})
        self.photo("/x/D850.jpg")
        self.assertEqual(self.counts(self.find("D850 1723 1746")), {"D850": 2, "1723": 1, "1746": 1})

    def test_a_name_taken_off_a_list_takes_nothing_else_with_it(self) -> None:
        four = self.photo("/x/IMG_1723.jpg", stars=4)
        for stem in ("DSC_1723", "IMG_17235", "IMG_1746"):
            self.photo(f"/x/{stem}.jpg", stars=3)
        folder = create_collection(self.db, "trip")["collection_id"]
        add_collection_items(self.db, folder, list(self.files))
        self.assertEqual(self.shown(self.find("四星 1723 1746")), {four})
        answer = self.find("四星 1723 1746", ignore=["name:1746"])
        self.assertEqual((self.counts(answer), [entry["kind"] for entry in answer["conditions"]], self.shown(answer)), ({"1723": 1}, ["rating"], {four}))
        self.assertEqual(self.counts(self.find("四星 1723 1746", ignore=["rating", "name:1723"], place={"collectionId": folder})), {"1746": 1})
        self.assertEqual(self.counts(self.find("1723 1746 9999", ignore=["name:9999"], as_written=True)), {"1723": 3, "1746": 1})

    # ── the seventh ─────────────────────────────────────────────────────────

    def test_an_accent_in_one_piece_or_two_is_the_same(self) -> None:
        def apart(text: str) -> str:
            return unicodedata.normalize("NFD", text)

        original, copy, other = (self.photo(path) for path in ("/café/A.jpg", apart("/backup/café/A.jpg"), "/tmp/B.jpg"))
        mixed = self.photo("/café/" + apart("été") + ".jpg")
        for text, photos in (("/café/A.jpg", {original}), ("/café/A.jpg /tmp/B.jpg", {original, other}), (apart("/café/A.jpg") + " /tmp/B.jpg", {original, other}),
                             ("backup/café/A.jpg /tmp/B.jpg", {copy, other}), ("/café/été.jpg /tmp/B.jpg", {mixed, other}), (apart("/café/été.jpg"), {mixed})):
            answer = self.find(text)
            self.assertEqual(self.shown(answer), photos, text)
            if answer["list"]:
                self.assertEqual({match["asset_id"] for entry in answer["list"]["keywords"] for match in entry["matches"]}, photos, text)

    def test_the_grid_has_what_was_counted_whatever_the_letters(self) -> None:
        dice = random.Random(7)
        stems = ("Café 1723", "Cafe 1723", "1723é", "1723e", "1723É", "\u212b1723", "\u21261723", "Ω1723", "été", "Été", "1723が", "1723か", "1723각", "1723가", "ÉTÉ 1746", "a%b_1", "a!b")
        folders = ("/café", "/x/café", "/CAFÉ", "/が/かき", "", "/cafe")

        def written(text: str) -> str:
            pieces = [text] if dice.random() < 0.8 else text
            return "".join(unicodedata.normalize(dice.choice(("NFC", "NFD")), piece) for piece in pieces)

        def alike(text: str) -> str:
            return "".join(letter.lower() if letter.isascii() else letter for letter in unicodedata.normalize("NFC", text))

        def is_of(name: str, files: list[str], every: list[str]) -> bool:
            name = alike(name).strip()
            if not name.endswith(".jpg"):
                return any(name in file.rpartition("/")[2].rpartition(".")[0] for file in files)
            if "/" not in name:
                return any(name[:-4] == file.rpartition("/")[2].rpartition(".")[0] for file in files)
            path = name if name.startswith("/") else f"/{name}"
            return any(file == path if path in every else file.endswith(path) for file in files)

        for _ in range(60):
            self.db.execute("DELETE FROM image_lookup_registry")
            self.db.execute("DELETE FROM assets")
            self.files = {}
            for path in {f"{written(dice.choice(folders))}/{written(dice.choice(stems))}{dice.choice(('.jpg', '.CR3'))}": None for _ in range(12)}:
                self.photo(path, f"/raw/{written(dice.choice(stems))}.{len(self.files)}.3FR" if dice.random() < 0.2 else None)
            for _ in range(10):
                names = [written(dice.choice((lambda stem: stem[dice.randint(0, 2):dice.randint(3, 9)], lambda stem: f"{stem}.jpg", lambda stem: f"{dice.choice(folders)}/{stem}.jpg"))(dice.choice(stems)))
                         for _ in range(dice.randint(1, 4))]
                photos, params = photos_named(names)
                every = {photo: [alike(file) for file in files] for photo, files in self.files.items()}
                on_disk = [file for files in every.values() for file in files]
                each = [{photo for photo, files in every.items() if is_of(name, files, on_disk)} for name in names]
                self.assertEqual({row[0] for row in self.db.execute(photos, params)} & set(self.files), set().union(*each), names)
                for name, said in zip(names, each, strict=True):
                    entries = find_by_keywords(self.db, [name])["keywords"]
                    self.assertEqual({match["asset_id"] for entry in entries for match in entry["matches"]}, said, name)

    def test_a_file_in_no_folder_and_a_path_after_another(self) -> None:
        top, below = self.photo("/IMG_1723.jpg"), self.photo("/backup/IMG_1723.jpg")
        self.photo("/backup/IMG_1746.jpg")
        other = self.photo("/card/IMG_1746.jpg")
        for text, photos in (("/IMG_1723.jpg", {top}), ('"/IMG_1723.jpg"', {top}), ("/IMG_1723.jpg /card/IMG_1746.jpg", {top, other}), ("/IMG_1723.CR3", {top, below}),
                             ("/backup/IMG_1723.jpg和/card/IMG_1746.jpg", {below, other}), ("/backup/IMG_1723.jpg以及/card/IMG_1746.jpg", {below, other})):
            answer = self.find(text)
            self.assertEqual(self.shown(answer), photos, text)
        self.assertEqual(self.counts(self.find("/IMG_1723.jpg /card/IMG_1746.jpg")), {"/IMG_1723.jpg": 1, "/card/IMG_1746.jpg": 1})

    # ── the eighth ──────────────────────────────────────────────────────────

    def test_an_accent_on_a_capital_and_both_ways_in_one_name(self) -> None:
        def apart(text: str) -> str:
            return unicodedata.normalize("NFD", text)

        other = self.photo("/card/B.jpg")
        small, large, mixed = self.photo("/card/été.jpg"), self.photo("/card/" + apart("Été") + ".jpg"), self.photo("/card/\u00e0e\u0301.jpg")
        copy = self.photo("/backup/card/Été.jpg")
        for text, photos in (("été.jpg B.jpg", {small, other}), ("Été.jpg", {large, copy}), (apart("Été.jpg"), {large, copy}), ("/card/Été.jpg", {large}), ("/card/été.jpg", {small}),
                             ("/card/Été.jpg /card/B.jpg", {large, other}), ("àé.jpg", {mixed}), (apart("àé.jpg") + " B.jpg", {mixed, other}), ("/card/àé.jpg /card/B.jpg", {mixed, other})):
            answer = self.find(text)
            self.assertEqual(self.shown(answer), photos, text)
            if answer["list"]:
                self.assertEqual({match["asset_id"] for entry in answer["list"]["keywords"] for match in entry["matches"]}, photos, text)

    def test_a_path_goes_on_after_what_looks_like_its_end(self) -> None:
        original, export, second, copy = (self.photo(f"/card/IMG_1723.jpg{more}") for more in ("", "-export.jpg", " (2).jpg", "副本.jpg"))
        other = self.photo("/card/IMG_1746.jpg")
        for text, photos in (("/card/IMG_1723.jpg-export.jpg", {export}), ("/card/IMG_1723.jpg (2).jpg", {second}), ("/card/IMG_1723.jpg副本.jpg", {copy}), ("/card/IMG_1723.jpg", {original}),
                             ("/card/IMG_1723.jpg-export.jpg /card/IMG_1746.jpg", {export, other}), ("/card/IMG_1723.jpg (2).jpg和/card/IMG_1746.jpg", {second, other}),
                             ("/card/IMG_1723.jpg IMG_1746.jpg", {original, other}), ("/card/IMG_1723.jpg和IMG_1746.jpg", {original, other}), ("card/IMG_1723.jpg-export.jpg", {export})):
            self.assertEqual(self.shown(self.find(text)), photos, text)

    def test_the_next_path_begins_however_it_is_written(self) -> None:
        a, b = self.photo("/card/A.jpg"), self.photo("/card/B.jpg")
        self.photo("/backup/B.jpg")
        shared, drive = self.photo("//nas/card/C.jpg"), self.photo("D:/card/D.jpg")
        for text, photos in (("/card/A.jpg和file:///card/B.jpg", {a, b}), ("file:///card/A.jpg和file:///card/B.jpg", {a, b}), ("/card/A.jpg以及//nas/card/C.jpg", {a, shared}),
                             ("/card/A.jpg和\\\\nas\\card\\C.jpg", {a, shared}), ("/card/A.jpg和D:\\card\\D.jpg", {a, drive}), ("/card/A.jpg和file:///D:/card/D.jpg", {a, drive})):
            self.assertEqual(self.shown(self.find(text)), photos, text)

    def test_a_raw_that_is_merged_into_its_photo_is_found_by_its_path(self) -> None:
        """Nobody chose it as the RAW an export was made from: the camera wrote both."""
        photo = self.photo("/card/A/DSC_0001.JPG")
        self.file("pair", "/card/A/DSC_0001.CR3", "raw")
        self.db.execute("INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version) VALUES ('/card/A/DSC_0001.CR3', 'pair', 'unmatched', 't')")
        self.db.execute("INSERT INTO raw_pairs (image_asset_id, raw_asset_id) VALUES (?, 'pair')", (photo,))
        backup = self.photo("/backup/card/A/DSC_0001.CR3")
        path = "/card/A/DSC_0001.CR3"
        for text in (path, f'"{path}"'):
            self.assertEqual(self.shown(self.find(text)), {photo}, text)
        two = self.find(f"{path} /card/A/DSC_0001.JPG")
        self.assertEqual((self.shown(two), set(self.counts(two).values())), ({photo}, {1}))
        self.assertEqual([entry["count"] for entry in find_by_keywords(self.db, [path, "/backup" + path])["keywords"]], [1, 1])
        raw_pairs.set_mode(self.db, "separate")
        self.assertEqual(self.shown(self.find(path)), {"pair"})
        self.assertEqual(self.shown(self.find("DSC_0001.CR3")), {photo, "pair", backup})

    def test_a_name_goes_on_to_its_end(self) -> None:
        """IMG_1723.jpg-export.jpg isn't there, and is not IMG_1723.jpg and another."""
        photo, tail = self.photo("/card/IMG_1723.jpg"), self.photo("/else/-export.jpg")
        other = self.photo("/card/IMG_1746.jpg")
        for name in ("IMG_1723.jpg-export.jpg", "IMG_1723.jpg副本.jpg", "IMG_1723.jpg(1)-a.jpg", "IMG_1723.jpg_2.jpg"):
            for text in (f"/card/{name}", f'"/card/{name}"', f"file:///card/{name}", name):
                with self.subTest(text):
                    self.assertEqual(self.shown(self.find(text)), set())
            self.assertEqual(self.shown(self.find(f"/card/{name} /card/IMG_1746.jpg")), {other}, name)
        for text in ("/card/IMG_1723.jpg和/card/IMG_1746.jpg", "/card/IMG_1723.jpg、IMG_1746.jpg", "IMG_1723.jpg和IMG_1746.jpg", "IMG_1723.jpg+IMG_1746.jpg",
                     "/card/IMG_1723.jpg这张和IMG_1746.jpg", "IMG_1723.jpg/IMG_1746.jpg"):
            self.assertEqual(self.shown(self.find(text)), {photo, other}, text)
        there = self.photo("/card/IMG_1723.jpg-export.jpg")
        self.assertEqual(self.shown(self.find("/card/IMG_1723.jpg-export.jpg")), {there})
        self.assertNotIn(tail, self.shown(self.find("IMG_1723.jpg-export.jpg IMG_1746.jpg")))

    def test_a_name_in_wide_letters_is_the_file_that_is_called_so(self) -> None:
        """An input method for Chinese writes １７２３ for 1723. But where there
        is a file called that, it is the one that is meant."""
        wide, narrow, other = self.photo("/card/DSC_１７２３.jpg"), self.photo("/card/DSC_1723.jpg"), self.photo("/card/IMG_1746.jpg")
        for name in ("/card/DSC_１７２３.jpg", "DSC_１７２３.jpg", "card/DSC_１７２３.jpg"):
            for text in (name, f'"{name}"'):
                with self.subTest(text):
                    self.assertEqual(self.shown(self.find(text)), {wide})
                    self.assertEqual(self.shown(self.find(f"{text} IMG_1746.jpg")), {wide, other})
        self.assertEqual(self.shown(self.find("/card/DSC_1723.jpg")), {narrow})
        for text in ("/card/ＤＳＣ_1723.jpg", "ＤＳＣ_1723.jpg"):
            self.assertEqual(self.shown(self.find(text)), {narrow}, text)
        self.assertEqual(self.shown(self.find("IMG_1746.jpg还有ＤＳＣ_1723.jpg")), {narrow, other})
        # A number is the same number however it is written.
        for text in ("1723 1746", "１７２３ １７４６"):
            found = self.find(text)
            self.assertEqual((self.shown(found), sorted(self.counts(found).values())), ({wide, narrow, other}, [1, 2]), text)
        folder = self.photo("/Volumes/ＣＡＲＤ/100/IMG_9.jpg")
        for text in ("/Volumes/ＣＡＲＤ/100/IMG_9.jpg", "/Volumes/ＣＡＲＤ/100/", "/Volumes/CARD/100/", "ＣＡＲＤ/100/IMG_9.jpg"):
            self.assertEqual(self.shown(self.find(text)), {folder}, text)


if __name__ == "__main__":
    unittest.main()
