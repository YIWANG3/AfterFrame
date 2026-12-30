"""The names in a search's text (search_names.py), alone and among the rest."""
from __future__ import annotations

import json
import random
import time
import unittest
from datetime import date
from pathlib import Path

from media_workspace.search_names import folded
from media_workspace.search_query import MAX_LIST_LENGTH, Query, Vocabulary, read

NAMES = json.loads((Path(__file__).parent / "disk_names.json").read_text())
FILES = ("2025年猫", "2025年狗", "IMG_1234-编辑", "IMG_1235-编辑", "IMG_1234.1", "IMG_1235.1", "IMG 1234 5678", "IMG_1234-5678", "B0016108", "2025-01-02 1234", "café 12")
PATHS = ("/My Photos/100CANON/IMG_1234.JPG", "/photos/Summer Trip/a.jpg", "/📷/x.jpg")


class NamesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.asked: list[str] = []
        self.paths: list[str] = []

        def stems(wanted):
            self.asked += wanted
            there = {folded(name) for name in wanted}
            return {folded(name): name for name in FILES if folded(name) in there}

        def files(paths):
            return {path for path in paths if any(there.lower().endswith(f"/{path}".replace("//", "/").lower()) for there in PATHS)}

        def on_disk(path):
            self.paths.append(path)
            return any(path.lower() in there.lower() for there in PATHS)

        self.names = Vocabulary(people=[("Ann", "p")], cameras=[("Canon EOS 600D", "Canon")], lenses=["RF400mm F2.8 L IS USM"], stems=stems, files=files, on_disk=on_disk)

    def read(self, text: str, **options) -> Query:
        return read(text, self.names, today=date(2026, 1, 1), **options)

    def listed(self, text: str, **options) -> list[str]:
        return list(self.read(text, **options).listed)

    def kinds(self, text: str) -> list[str]:
        return [condition.kind for condition in self.read(text).conditions]

    # ── a list ──────────────────────────────────────────────────────────────

    def test_reads_the_numbers_whatever_separates_them(self):
        for text in ("1723 1746 1754", "1723,1746,1754", "1723，1746、1754", "1723 | 1746 | 1754", "1723|1746|1754", "1723\n1746\r\n1754\n", "1723;1746；1754。",
                     "1723/1746\\1754", "1723和1746还有1754", "1723-1746-1754", "1723.1746.1754", "  1723\t1746   1754  ", "1723 1746 1754 1723", "１７２３，１７４６ １７５４"):
            with self.subTest(text):
                self.assertEqual(self.listed(text), ["1723", "1746", "1754"])

    def test_reads_them_out_of_a_message(self):
        for text, names in (
            ("这几张：B0001723.3FR 1746 还有1754 谢谢~", ["B0001723.3FR", "1746", "1754"]), ("要这些 👉 01442，01446，01454，谢谢老师🙏", ["01442", "01446", "01454"]),
            ("Please send DSC01442 and DSC01446, thanks!", ["DSC01442", "DSC01446"]), ("001-red 002", ["001", "002"]), ("20240512_103355 20240512_103401", ["20240512_103355", "20240512_103401"]),
            ("B0001723.3FR IMG_1754.jpeg DSC01442.ARW 0099.CR3 P1000123.RW2 clip_0042.mp4", ["B0001723.3FR", "IMG_1754.jpeg", "DSC01442.ARW", "0099.CR3", "P1000123.RW2", "clip_0042.mp4"]),
            ("这几张：B0016108.JPG, 6707 | 0695，还有9999, 和 001, 共12张 谢谢", ["B0016108.JPG", "6707", "0695", "9999", "001"]),
            # Numbers that could be years, among numbers and nothing else.
            ("1723 2024", ["1723", "2024"]), ("2001 2002 2003", ["2001", "2002", "2003"]), ("Ann 1723 2024 1746", ["1723", "2024", "1746"]),
            ("DSC01442(1).JPG DSC01443 (2).jpg", ["DSC01442(1).JPG", "DSC01443 (2).jpg"]),
        ):
            with self.subTest(text):
                self.assertEqual(self.listed(text), names)

    def test_leaves_words_years_and_gear_to_the_search(self):
        for text in ("", "red", "1723", "DSC_0012 夜景", "京都 Blue Moon DSC_0012 100%! --status", "2024 2025", "2024年到2025年的照片", "summer of 2023, 2024 and 2025",
                     "Canon R5M2 2025", "Fixture X2D 2025", "R5M2 X2D", "2025年用哈苏拍的四星以上的蓝色夜空下的铁塔", "100-400mm", "RF 100-400 2024", "RF100-500mm",
                     "Canon RF100-500mm F4.5-7.1L", "F2.8 100.5mm", "sigma 150 - 600", "iPhone15 2024", "D850 D750", "RX100M7 1723", "ISO 1600 3200", "1/250 1/500",
                     "1920x1080 4000x3000", "100张 200张", "共12张 14:32 IMG 谢谢 ok _ __"):
            with self.subTest(text):
                self.assertEqual(self.listed(text), [])

    def test_a_file_among_words_is_no_list(self):
        for text, words, kinds in (
            ('2025年 四星 400mm镜头 "IMG_1234.jpg"', '"IMG_1234.jpg"', ["date", "rating", "lens"]), ("100mm镜头 IMG_1234.jpg", "100mm镜头 IMG_1234.jpg", []),
            ('2025年 四星 "IMG_1234.jpg" 佳能 EOS 600D', None, ["date", "rating"]), ("IMG_1234.jpg 2024", "IMG_1234.jpg 2024", []),
        ):
            with self.subTest(text):
                query = self.read(text)
                self.assertEqual((query.listed, query.files), ((), ("IMG_1234.jpg",)))
                self.assertEqual([kind for kind in self.kinds(text) if kind in kinds], kinds)
                if words is not None:
                    self.assertEqual(query.words, words)

    def test_every_way_a_file_is_written(self):
        for name in NAMES["one"]:
            for text in (name, f'"{name}"', f"“{name}”", f" {name}\n"):
                with self.subTest(text):
                    self.assertEqual((self.read(text).listed, self.read(text).files, self.kinds(text)), ((), (name,), []))
        for before, name, after in NAMES["with_words"]:
            for text in (f'{before}"{name}"{after}', f"{before}“{name}”{after}", f"{before}{name}{after}"):
                with self.subTest(text):
                    self.assertEqual((self.read(text).listed, self.read(text).files), ((), (name,)))
        for text in NAMES["several"]:
            with self.subTest(text):
                self.assertGreater(len(self.listed(text)), 1)

    def test_a_name_is_all_of_a_file_the_library_has(self):
        for text, names in (
            ("2025年猫.jpg 2025年狗.jpg", ["2025年猫.jpg", "2025年狗.jpg"]), ("2025年猫.JPG、2025年狗.CR3", ["2025年猫.JPG", "2025年狗.CR3"]), ('"2025年猫.jpg" "2025年狗.jpg"', ["2025年猫.jpg", "2025年狗.jpg"]),
            ("IMG_1234-编辑.jpg IMG_1235-编辑.jpg", ["IMG_1234-编辑.jpg", "IMG_1235-编辑.jpg"]), ("IMG_1234.1.jpg IMG_1235.1.jpg", ["IMG_1234.1.jpg", "IMG_1235.1.jpg"]),
            ("IMG_1234-5678.jpg 1754，/My Photos/100CANON/IMG_1240.JPG", ["IMG_1234-5678.jpg", "1754", "/My Photos/100CANON/IMG_1240.JPG"]), ("IMG_1234-5678 1754", ["IMG_1234-5678", "1754"]),
            ("IMG 1234 5678.jpg 1754", ["IMG 1234 5678.jpg", "1754"]), ("cafe\u0301 12.jpg 1754", ["cafe\u0301 12.jpg", "1754"]),
            # Not there: what is left of the name once the message is off it, and no less than that.
            ("还有B0016108.JPG 和 1723", ["B0016108.JPG", "1723"]), ("还有B0016109.JPG 和 1723", ["B0016109.JPG", "1723"]), ("2024年海.jpg 2025年海.jpg", ["2024年海.jpg", "2025年海.jpg"]),
            ("B0001723.3FR和B0001724.3FR", ["B0001723.3FR", "B0001724.3FR"]), ("微信图片_20250101120000.jpg 微信图片_20250101120001.jpg", ["微信图片_20250101120000.jpg", "微信图片_20250101120001.jpg"]), ("还有_DSC1234.JPG 和 1723", ["_DSC1234.JPG", "1723"]),
            ('"D:\\2025 11\\1234 5678.jpg" "1234 5679.jpg"', ["D:\\2025 11\\1234 5678.jpg", "1234 5679.jpg"]),
        ):
            with self.subTest(text):
                self.assertEqual((self.listed(text), self.kinds(text)), (names, []))

    def test_what_stands_around_a_name_is_not_of_it(self):
        for text in ("IMG_1234.jpg?", "(IMG_1234.jpg)", "《IMG_1234.jpg》", "「IMG_1234.jpg」", "‘IMG_1234.jpg’", "'IMG_1234.jpg'", "帮我找IMG_1234.jpg", "ＩＭＧ_１２３４.jpg", '"IMG_1234.jpg'):
            with self.subTest(text):
                self.assertEqual((self.read(text).listed, self.read(text).files), ((), ("IMG_1234.jpg",)))
        self.assertEqual(self.read("file:///My%20Photos/100CANON/IMG_1234.JPG").files, ("/My Photos/100CANON/IMG_1234.JPG",))
        for url, path in (("file:///D:/My%20Photos/IMG_7123.JPG", "D:/My Photos/IMG_7123.JPG"), ("file://localhost/a%20b/IMG_1.JPG", "/a b/IMG_1.JPG"), ("FILE://nas/2025/IMG_1.JPG", "//nas/2025/IMG_1.JPG")):
            self.assertEqual((self.read(url).files, self.read(f'"{url}" 四星').files), ((path,), (path,)))
        self.assertEqual(self.listed("IMG_0001.JPG+IMG_0001.CR3 IMG_0002.JPG"), ["IMG_0001.JPG", "IMG_0002.JPG"])
        # A copy of a file that is there is that one.
        for mark in ("{}", '"{}"', "“{}”"):
            self.assertEqual([self.read(mark.format(name)).files for name in ("B0016108 (2).jpg", "B0016109 (2).jpg")], [("B0016108.jpg",), ("B0016109 (2).jpg",)])

    def test_a_short_name_is_looked_up_whole(self):
        """Any photo has an a in its name, and many a 13."""
        self.assertEqual(self.listed("a.jpg b.jpg"), ["a.jpg", "b.jpg"])
        self.assertEqual(self.listed("Photo 12.jpg, Photo 13.jpg"), ["12.jpg", "13.jpg"])
        self.assertEqual(self.listed("/photos/2025年/01.jpg /photos/2025年/02.jpg"), ["/photos/2025年/01.jpg", "/photos/2025年/02.jpg"])

    def test_a_name_with_spaces_is_one_if_there_is_such_a_file(self):
        self.assertEqual((self.read("IMG 1234 5678.jpg").listed, self.read("IMG 1234 5678.jpg").words), ((), '"IMG 1234 5678.jpg"'))
        self.assertEqual(self.read("四星 IMG 1234 5678.jpg 猫").files, ("IMG 1234 5678.jpg",))
        self.assertEqual(self.listed("IMG 1234 9999.jpg"), ["1234", "9999.jpg"])
        self.assertEqual(self.listed("2025-01-02 1234.jpg"), [])

    def test_what_else_a_list_says(self):
        for text, conditions, aside in (("2025年 四星 1723 1746", ["2025年", "4★"], []), ("四星：1723 和 1746", ["4★"], []), ("你好，昨天看了，选这几张：1723 1746 谢谢", [], ["昨天"]),
                                        ("四星 猫 1723 1746", [], ["4★"]), ("四星 /photos/trip/ 1723 1746", [], ["4★", "/photos/trip/"]), ("1723 1746 /📷/", [], ["/📷/"])):
            with self.subTest(text):
                query = self.read(text)
                self.assertEqual((query.listed, [condition.label for condition in query.conditions], list(query.aside)), (("1723", "1746"), conditions, aside))
        self.assertEqual([(query.listed, query.conditions) for query in [self.read("四星 1723 1746", ignore=["rating"])]], [(("1723", "1746"), ())])

    def test_called_a_list_it_is_one(self):
        self.assertEqual(self.read("Canon R5M2 2025").names, 2)
        for text, names in (("Canon R5M2 2025", ["R5M2", "2025"]), ("1723", ["1723"]), ('"blue moon", 1723', ["blue moon", "1723"]), ("IMG_1234.jpg", ["IMG_1234.jpg"]), ("用D850拍的 1723", ["D850", "1723"]), ("a cat", []),
                            # As the box writes them (pickList.js, listText).
                            ('1723, B0016108.JPG, "2025年猫.jpg", "IMG 1234 5678.jpg", "IMG_1234-5678", "cat"', ["1723", "B0016108.JPG", "2025年猫.jpg", "IMG 1234 5678.jpg", "IMG_1234-5678", "cat"])):
            with self.subTest(text):
                self.assertEqual(self.listed(text, as_list=True), names)

    # ── a path ──────────────────────────────────────────────────────────────

    def test_a_path_ends_where_the_file_does(self):
        path = "/My Photos/100CANON/IMG_1234.JPG"
        for text, files, words, kinds in (
            (f"{path} 四星", (path,), f'"{path}"', ["rating"]), (f"四星 {path}", (path,), f'"{path}"', ["rating"]), (f'"{path}" 四星', (path,), f'"{path}"', ["rating"]),
            ("/photos/IMG_12345.jpg cat", ("/photos/IMG_12345.jpg",), "/photos/IMG_12345.jpg cat", []), ("cat /没有这个目录/IMG_1234.jpg", ("/没有这个目录/IMG_1234.jpg",), "cat /没有这个目录/IMG_1234.jpg", []),
            ("/📷/ cat", ("/📷/",), "/📷/ cat", []), ("cat /📷/", ("/📷/",), "cat /📷/", []),
            # A folder: as far as there is one called that.
            ("/photos/Summer Trip 四星", ("/photos/Summer Trip",), '"/photos/Summer Trip"', ["rating"]), ("/photos/Summer 四星", ("/photos/Summer",), "/photos/Summer", ["rating"]),
            ("/夜景 2025年", (), "/夜景", ["date"]),
        ):
            with self.subTest(text):
                query = self.read(text)
                self.assertEqual((query.listed, query.files, query.words, self.kinds(text)), ((), files, words, kinds))

    # ── in any order ────────────────────────────────────────────────────────

    def test_nothing_changes_with_the_order_or_the_quotation_marks(self):
        """Anything put together out of names, conditions and words is read as
        those, whichever comes first and however the names are written."""
        names = ["IMG_1234.jpg", "2025年猫.jpg", "IMG 1234 5678.jpg", "IMG_1234-编辑.jpg", "/My Photos/100CANON/IMG_1234.JPG", "D:\\2025年 四星\\DSC_0001.ARW", "/photos/2025/夜 景/a.jpg"]
        conditions = {"四星": "rating", "2023年3月": "date", "Ann": "person"}
        words = ["雪山", "cat", "old town", "400mm镜头"]
        dice = random.Random(5)
        for _ in range(400):
            name, asked, said = dice.choice(names), dice.sample(sorted(conditions), dice.randint(0, 2)), dice.sample(words, dice.randint(0, 2))
            pieces = [name, *asked, *said]
            dice.shuffle(pieces)
            readings = set()
            for marks in ("{}", '"{}"', "“{}”"):
                text = " ".join(marks.format(piece) if piece == name else piece for piece in pieces)
                query = self.read(text)
                readings.add((query.listed, query.files, tuple(sorted(condition.kind for condition in query.conditions)), query.scene))
                self.assertEqual((query.listed, query.files), ((), (name,)), text)
                self.assertEqual({condition.kind for condition in query.conditions} - {"lens"}, {conditions[piece] for piece in asked}, text)
                self.assertNotIn("\ue000", query.words + query.scene)
            self.assertEqual(len(readings), 1, readings)

    def test_a_list_is_one_in_any_order(self):
        dice = random.Random(6)
        pieces = ["1723", "DSC01442", "2025年猫.jpg", "IMG_1234-5678.jpg", "/My Photos/100CANON/IMG_1234.JPG", '"IMG 1234 5678.jpg"', "四星", "2023年"]
        names = {"1723", "DSC01442", "2025年猫.jpg", "IMG_1234-5678.jpg", "/My Photos/100CANON/IMG_1234.JPG", "IMG 1234 5678.jpg"}
        for _ in range(100):
            dice.shuffle(pieces)
            text = dice.choice([" ", ", ", "，", "、", " | ", "\n"]).join(pieces)
            query = self.read(text)
            self.assertEqual((set(query.listed), {condition.kind for condition in query.conditions}, query.aside), (names, {"rating", "date"}, ()), text)

    # ── a paste of anything ─────────────────────────────────────────────────

    def test_what_is_pasted_by_mistake_is_read_as_fast_as_anything_else(self):
        started = time.monotonic()
        for piece in ("a ", "1.jpg ", "a.b.c.", "“", '"a ', "/x/", "/a b ", "1", "_", "的a", "IMG_1234.jpg, ", "/a b/c 1.jpg ", "(", "1723 ", "(1)", "a.jpg", "。", "\\\\a "):
            for text in (piece * (MAX_LIST_LENGTH // len(piece)), f"/a/{piece * 9_000}.jpg"[:MAX_LIST_LENGTH]):
                self.asked, self.paths = [], []
                self.read(text)
                self.assertLess(len(self.paths), 20, piece)
                self.assertLess(len(self.asked), 60_000, piece)
        self.assertLess(time.monotonic() - started, 10)
        self.assertEqual(len(self.listed(" ".join(str(10_000 + number) for number in range(2000)))), 500)


if __name__ == "__main__":
    unittest.main()
