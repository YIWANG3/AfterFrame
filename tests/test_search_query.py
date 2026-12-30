"""What the search box reads out of a text (search_query.py)."""
import unittest
from contextlib import closing
from dataclasses import replace
from datetime import date
from pathlib import Path

from media_workspace.db import connect, init_db
from media_workspace.search_query import Vocabulary, read, vocabulary

NEW_YEAR = date(2026, 1, 1)
NAMES = Vocabulary(
    people=[("小明", "p1"), ("Mimi", "p2"), ("Rose", "p3")],
    cameras=[("X2D", "Hasselblad"), ("X2D 100C", "Hasselblad"), ("Canon EOS R5", "Canon"), ("FC9184", "DJI")],
    lenses=["XCD 55", "RF70-200mm F2.8 L IS USM", "XF35mmF1.4 R"],
    places={"东京": "Tokyo", "Tokyo": "", "日本": "", "Japan": "", "旧金山": "San Francisco", "San Francisco": "", "瑞士": "", "Switzerland": "",
            "巴黎": "Paris", "Paris": ""},
    tags={"雪山": "snowy mountain", "日落": "sunset", "猫": "cat", "狗": "dog", "街道": "street", "雨夜": "rainy night", "crab": "",
          "塔": "tower", "人": "person", "海": "sea"},
    is_word=lambda word: word == "rose",
    sight=lambda text: {"东京塔": "Tokyo Tower", "金门大桥": "Golden Gate Bridge", "golden gate bridge": "Golden Gate Bridge"}.get(text.lower()),
)


def asked(text, names=NAMES, **options):
    return read(text, names, today=NEW_YEAR, **options)


def filters(text, **options):
    return {key: value for condition in asked(text, **options).conditions for key, value in condition.filters.items()}


class SearchQueryTests(unittest.TestCase):
    def test_the_facts_become_conditions_and_the_rest_is_what_to_look_for(self):
        for text in ("找出去年在瑞士用哈苏拍的、评分四星以上的雪山日落照片", "帮我找去年在瑞士用哈苏拍的四星以上的雪山日落"):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual(query.scene, "雪山日落")
                self.assertEqual(query.places, ("瑞士",))
                self.assertEqual(filters(text), {"date_from": "2025-01-01", "date_to": "2025-12-31", "rating_min": 4,
                                                 "camera": ["X2D", "X2D 100C"]})
        english = asked("Find photos of sunset in Switzerland last year shot on a Hasselblad rated at least four stars")
        self.assertEqual((english.scene, english.places), ("sunset", ("Switzerland",)))
        self.assertEqual([condition.label for condition in english.conditions], ["last year", "≥4★", "Hasselblad"])

    def test_a_place_is_looked_up_and_never_a_condition(self):
        for text, words, scene in (("东京下雨", "东京 下雨", "下雨"), ("旧金山夜景", "旧金山 夜景", "夜景"), ("在东京拍的雨夜", "东京 雨夜", "雨夜"),
                                   ("Paris cafe", "Paris cafe", "cafe"), ("rain in Tokyo", "rain Tokyo", "rain"), ("东京", "东京", "")):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual((query.words, query.scene, query.conditions), (words, scene, ()))
        for text in ("日本料理", "Parisian cafe", "comparison"):
            self.assertEqual(asked(text).places, (), text)

    def test_conditions_alone_leave_nothing_to_look_for(self):
        for text in ("Could you please show me all my photos from 2025?", "去年的照片", "raw原片", "raw files", "2025年的raw格式",
                     "Photos taken on 2024-03-15", "in 2025 and rated 5 stars", "Photos from 2025 with 5 stars", "找出2025年的5星照片！",
                     "in 2025 (5 stars)", "用哈苏相机拍的", "Photos shot on an Apple", "去年的小明"):
            with self.subTest(text):
                self.assertEqual((asked(text).words, asked(text).scene), ("", ""))
                self.assertTrue(asked(text).conditions)

    def test_a_path_is_looked_up_as_it_is_written(self):
        for text in ("/Users/a/Photos/2025-11-03/DSC_1.jpg", r"C:\Photos\2025\RAW\IMG_1.CR3", r"\\nas\portrait\5星"):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual((query.words, query.scene, query.places, query.conditions), (text, "", (), ()))
        for text in ("/Volumes/My Disk/2025年11月 东京/", r"D:\My Photos\Tokyo\IMG_1.jpg"):  # one path, not the words in it
            with self.subTest(text):
                query = asked(text)
                self.assertEqual((query.words, query.scene, query.places, query.conditions), (f'"{text}"', "", (), ()))
        self.assertEqual(asked("/夜景 2025年").words, "/夜景")

    def test_quotation_marks_keep_only_what_is_between_them(self):
        for text, words, scene, kinds in (
            ('"去年夏天"', '"去年夏天"', "去年夏天", []), ("“2025年” 日落", "“2025年” 日落", "2025年 日落", []), ('2025年 四星 "猫"', '"猫"', "猫", ["date", "rating"]),
            ("去年“红色 灯笼”的照片", "“红色 灯笼”", "红色 灯笼", ["date"]), ('帮我找"old town"和"去年"的照片', '"old town" "去年"', "old town 和 去年", []),
            ('Mimi "Mimi and me"', '"Mimi and me"', "Mimi and me", ["person"]), ('"东京" 猫', '"东京" 猫', "东京 猫", []),
            ('五星 "/Volumes/My Disk/2025/"', '"/Volumes/My Disk/2025/"', "", ["rating"]), ('"IMG 1.jpg" 五星', '"IMG 1.jpg"', "", ["rating"]),
            ('"2025年 四星', '"', '"', ["date", "rating"]),  # one mark is none
        ):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual((query.words, query.scene, [condition.kind for condition in query.conditions]), (words, scene, kinds))
        self.assertEqual([asked(text).files for text in ('"IMG 1.jpg" 五星', '“/photos/2025/” 猫 "日落"', '"7153" IMG_1.jpg')], [("IMG 1.jpg",), ("/photos/2025/",), ("IMG_1.jpg",)])
        self.assertEqual(asked('去年 "猫"').english, "cat")
        self.assertEqual(asked("\ue000 猫").words, "猫")

    def test_a_file_that_is_there_is_no_sentence(self):
        names = replace(NAMES, stems=lambda wanted: {name.lower(): name for name in wanted if name == "2025年 My cat"})
        for text, words, kinds in (("2025年 My cat.jpg", '"2025年 My cat.jpg"', []), ("2025年 My dog.jpg", "dog.jpg", ["date"])):
            with self.subTest(text):
                query = asked(text, names)
                self.assertEqual((query.words, [condition.kind for condition in query.conditions]), (words, kinds))

    def test_a_sight_named_after_its_city_stays_one_name(self):
        names = replace(NAMES, sight=lambda _text: None)
        self.assertEqual([asked(text, names).words for text in ("巴黎塔", "巴黎塔的日落", "巴黎的塔", "日本塔")], ["巴黎塔", "巴黎塔 日落", "巴黎 塔", "日本 塔"])

    def test_dates_are_calendar_days(self):
        for text, first, last in (
            ("2024年2月的照片", "2024-02-01", "2024-02-29"), ("last month", "2025-12-01", "2025-12-31"), ("昨天", "2025-12-31", "2025-12-31"),
            ("this month", "2026-01-01", "2026-01-31"), ("2024-02-29", "2024-02-29", "2024-02-29"), ("2024年 3月", "2024-03-01", "2024-03-31"),
            ("2024年3月15日的夜空", "2024-03-15", "2024-03-15"), ("去年3月的樱花", "2025-03-01", "2025-03-31"), ("前年", "2024-01-01", "2024-12-31"),
            ("去年夏天的海", "2025-06-01", "2025-08-31"), ("去年冬天的雪", "2025-12-01", "2026-02-28"), ("last summer", "2025-06-01", "2025-08-31"),
            ("snow winter 2024", "2024-12-01", "2025-02-28"), ("March 2024", "2024-03-01", "2024-03-31"), ("Nov 2023", "2023-11-01", "2023-11-30"),
        ):
            with self.subTest(text):
                self.assertEqual(filters(text), {"date_from": first, "date_to": last})
        for text in ("2025-13", "2025-02-29", "2024", "Cyberpunk 2077", "1984 book", "room 2024", "ISO 2000", "夏天", "summer", "may flowers",
                     "2024年到2025年的雪山", "from 2024 to 2025 sunset", "2024年之前拍的", "2024年以后拍的", "before 2024-05-01",
                     "海上月亮", "天上月亮", "湖上月光", "水上月影"):
            self.assertEqual(filters(text), {}, text)

    def test_a_date_in_a_file_name_is_part_of_the_name(self):
        for text in ("IMG_2025-01-02.jpg", "2025-01-02.jpg", "IMG_2025-01-02", "2025-01-02_12"):
            self.assertEqual((asked(text).words, filters(text)), (text, {}), text)
        for text in ("2025-01-02", "雪 2025-01-02", "2025-01-02的雪", "from 2025-01-02."):
            self.assertEqual(filters(text), {"date_from": "2025-01-02", "date_to": "2025-01-02"}, text)

    def test_picked_and_rejected(self):
        for text, flag, scene in (("留用的照片", "pick", ""), ("去年留用的猫", "pick", "猫"), ("picked photos of cats", "pick", "cats"), ("my picks", "pick", ""),
                                  ("排除的照片", "reject", ""), ("已排除的照片", "reject", ""),
                                  ("已经排除的照片", "reject", ""), ("已经留用的猫", "pick", "猫"), ("rejected photos", "reject", ""), ("无旗标的照片", "none", ""), ("无旗标的猫", "none", "猫"),
                                  ("unflagged photos of cats", "none", "cats"), ("unflagged", "none", "")):
            with self.subTest(text):
                self.assertEqual((filters(text).get("flag"), asked(text).scene), (flag, scene))
        for text in ("排除猫的照片", "排除的猫", "留用率", "已经排除猫", "a handpicked flower", "man picking apples", "rejected"):
            self.assertNotIn("flag", filters(text), text)

    def test_ratings_keep_their_bounds(self):
        for text, bounds in (
            ("四星照片", {"rating_min": 4, "rating_max": 4}), ("rated at most 3 stars", {"rating_max": 3}), ("3 stars or higher", {"rating_min": 3}),
            ("4 stars or more", {"rating_min": 4}), ("4 stars and up", {"rating_min": 4}), ("more than 3 stars", {"rating_min": 4}),
            ("高于3星", {"rating_min": 4}), ("超过3星", {"rating_min": 4}), ("不低于4星", {"rating_min": 4}), ("低于4星", {"rating_max": 3}),
            ("3 stars or less", {"rating_max": 3}), ("under 4 stars", {"rating_max": 3}), ("不超过3星", {"rating_max": 3}),
        ):
            with self.subTest(text):
                self.assertEqual(filters(text), bounds)
        for text in ("15 stars", "五星级酒店", "五星红旗", "三星堆", "三星手机", "五星餐厅", "三星门店", "夜空中一颗星", "two stars in the night sky",
                     "five star resort", "3-5 stars", "3 to 5 stars", "3到5星", "至少3星以下", "at least 3 stars or lower"):
            self.assertEqual(filters(text), {}, text)

    def test_what_is_ruled_out_stays_text(self):
        for text in ("非RAW照片", "non-RAW photos", "no RAW photos", "photos in 2025 excluding RAW", "photos that weren't taken in 2025",
                     "没用哈苏拍的雪山", "不到4星的照片", "without a Canon", "不要人的海边"):
            with self.subTest(text):
                self.assertEqual(asked(text).conditions, ())
                self.assertEqual(asked(text).scene, text)

    def test_raw_is_a_format_only_where_it_reads_as_one(self):
        self.assertEqual(asked("raw fish RAW photo").scene, "raw fish")
        self.assertEqual(asked("raw格式的雪山").scene, "雪山")
        for text in ("raw fish", "raw wood", "drawing"):
            self.assertEqual(asked(text).conditions, (), text)

    def test_the_shape_of_the_picture(self):
        self.assertEqual(asked("红色的车，竖图").scene, "红色的车")
        self.assertEqual(filters("红色的车，竖图"), {"orientation": "portrait"})
        self.assertEqual(filters("red car, portrait orientation"), {"orientation": "portrait"})
        self.assertEqual(filters("横拍的海边"), {"orientation": "landscape"})
        for text in ("portrait of a girl", "landscape with hills", "横滨"):
            self.assertEqual(filters(text), {}, text)

    def test_people_of_the_library_by_name(self):
        self.assertEqual(filters("小明在海边"), {"person_group": "p1"})
        self.assertEqual(asked("小明在海边").scene, "在海边")
        self.assertEqual([condition.filters for condition in asked("小明和Mimi").conditions], [{"person_group": "p2"}, {"person_group": "p1"}])
        self.assertEqual(filters("mimi 海边"), {"person_group": "p2"})
        self.assertEqual(filters("Rose garden"), {"person_group": "p3"})
        for text in ("rose garden", "mimicry"):  # a word the photos use, and one that only begins like a name
            self.assertEqual(filters(text), {}, text)

    def test_what_joins_a_name_to_the_rest_goes_with_it(self):
        for text, people, words in (
            ("小明和Mimi的照片", {"p1", "p2"}, ""), ("小明、Mimi 海边", {"p1", "p2"}, "海边"), ("Mimi and 小明 in the snow", {"p1", "p2"}, "snow"),
            ("小明和狗", {"p1"}, "狗"), ("狗和小明", {"p1"}, "狗"), ("Mimi and a dog", {"p2"}, "dog"), ("小明和服", {"p1"}, "和服"),
        ):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual({condition.filters["person_group"] for condition in query.conditions}, people)
                self.assertEqual(query.words, words)

    def test_gear_where_the_text_says_it_took_the_photo(self):
        for text, camera, scene in (
            ("富士山用哈苏拍的日落", ["X2D", "X2D 100C"], "富士山 日落"), ("girl with an apple shot on a Canon", "Canon EOS R5", "girl with an apple"),
            ("Canon logo shot on a Nikon", "Nikon", "Canon logo"), ("用苹果手机拍的猫", "Apple", "猫"), ("用哈苏 X2D 100C 拍的", "X2D 100C", ""),
            ("shot on a Hasselblad X2D 100C", "X2D 100C", ""), ("在巴黎用X2D 100C拍的雨", "X2D 100C", "雨"), ("哈苏拍的日落", ["X2D", "X2D 100C"], "日落"),
            ("无人机拍的海岸", "FC9184", "海岸"),
        ):
            with self.subTest(text):
                self.assertEqual(filters(text), {"camera": camera})
                self.assertEqual(asked(text).scene, scene)
        self.assertEqual(filters("70-200 拍的人像"), {"lens": "RF70-200mm F2.8 L IS USM"})
        self.assertEqual(filters("35mm 镜头"), {"lens": "XF35mmF1.4 R"})
        for text in ("富士山", "girl with an apple", "用苹果做的派", "对着苹果拍的静物", "吃苹果拍的自拍", "哈苏 日落", "无人机", "24-105 拍的"):
            self.assertEqual(filters(text), {}, text)

    def test_a_request_is_not_part_of_what_to_look_for(self):
        for text, scene in (
            ("能不能帮我找一下图库里所有屋顶上的合影的照片？", "屋顶上的合影"), ("帮我找图库里所有人都微笑的照片", "所有人都微笑"),
            ("我想找相册里一张张笑脸", "一张张笑脸"), ("帮我找图库里出租车的照片", "出租车"), ("帮我找出租车的照片 2025年", "出租车"),
            ("Could you please show me all my pictures of a lake from 2025?", "a lake"), ("Show me a photo of a cat", "a cat"),
            ("Please search for a sign that says show me", "a sign that says show me"), ("海边的照片", "海边"),
        ):
            with self.subTest(text):
                self.assertEqual(asked(text).scene, scene)
        for text in ("找工作", "找出海的船", "搜索引擎", "旧照片", "the show must go on", "finder", "a blue sky", "街拍", "海浪拍打礁石",
                     "雪山上的日落", "blue sky in the US", "a drawing in ink"):
            self.assertEqual(asked(text).scene, text)

    def test_a_name_alone_is_looked_up_like_a_word(self):
        query = asked("小明")
        self.assertEqual((query.words, query.conditions), ("小明", ()))
        self.assertEqual(filters("小明 日落"), {"person_group": "p1"})

    def test_a_phrase_is_looked_up_by_the_things_in_it(self):
        for text, words in (
            ("雪山上的日落", "雪山 日落"), ("猫和狗", "猫 狗"), ("雨夜的街道", "雨夜 街道"), ("屋顶上的合影", "屋顶上 合影"),
            ("雪山", "雪山"), ("雪山王国", "雪山王国"), ("人海", "人海"), ("人海茫茫", "人海茫茫"),
            ("a cat on the street", "cat street"), ("rain and snow", "rain snow"), ("the", "the"), ("DSC_0123", "DSC_0123"),
        ):
            with self.subTest(text):
                self.assertEqual(asked(text).words, words)

    def test_the_scene_in_english_where_all_of_it_is_known(self):
        for text, english, sight in (
            ("日落", "sunset", False), ("雪山上的日落", "snowy mountain, sunset", False), ("金门大桥", "Golden Gate Bridge", True),
            ("Golden Gate Bridge", "Golden Gate Bridge", True), ("金门大桥 雨夜", "Golden Gate Bridge, rainy night", False),
            ("屋顶上的合影", None, False), ("sunset", None, False),
        ):
            with self.subTest(text):
                self.assertEqual((asked(text).english, asked(text).sight), (english, sight))
        # A sight that begins with a city's name is not in that city by name.
        self.assertEqual((asked("东京塔").places, asked("东京塔").english, asked("东京 塔").places), ((), "Tokyo Tower", ("东京",)))
        self.assertEqual((asked("东京塔").words, asked("在东京塔拍的日落").words), ("东京塔", "东京塔 日落"))
        # One nobody lists is asked for by its whole name, and is in the city.
        for text, scene, english, places in (
            ("巴黎塔", "巴黎塔", "Paris tower", ("巴黎",)), ("巴黎的塔", "塔", "tower", ("巴黎",)),
            ("Paris Station", "Paris Station", None, ("Paris",)), ("Paris station", "station", None, ("Paris",)),
        ):
            with self.subTest(text):
                query = asked(text)
                self.assertEqual((query.scene, query.english, query.places), (scene, english, places))

    def test_an_everyday_word_is_no_sight(self):
        # There is a Märket in the sea and an air base called 海鸥.
        with closing(connect(Path(":memory:"))) as db:
            init_db(db)
            names = vocabulary(db)
        self.assertEqual([names.sight(word) for word in ("market", "海鸥", "灯塔", "通天阁")], [None, None, None, "Tsūtenkaku"])

    def test_a_condition_taken_off_goes_with_what_was_written_for_it(self):
        self.assertEqual(asked("去年的雪", ignore=["date"]).scene, "雪")
        query = asked("lighthouse in 2025, 5 stars", ignore=["date", "rating"])
        self.assertEqual((query.words, query.scene, query.conditions), ("lighthouse", "lighthouse", ()))
        # Nothing else was written: it may have been meant as words.
        self.assertEqual((asked("五星", ignore=["rating"]).words, asked("五星", ignore=["rating"]).conditions), ("五星", ()))
        self.assertEqual(filters("四星 去年的雪", ignore=["date"]), {"rating_min": 4, "rating_max": 4})

    def test_one_of_two_people_taken_off_leaves_the_other(self):
        query = asked("小明和Mimi 海边", ignore=["person:Mimi"])
        self.assertEqual((query.words, [condition.label for condition in query.conditions]), ("海边", ["小明"]))
        self.assertEqual(asked("小明和Mimi 海边", ignore=["person:Mimi", "person:小明"]).conditions, ())
        query = asked("小明和Mimi的照片", ignore=["person:Mimi"])
        self.assertEqual((query.words, [condition.label for condition in query.conditions]), ("", ["小明"]))


if __name__ == "__main__":
    unittest.main()
