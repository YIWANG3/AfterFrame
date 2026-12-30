"""The questions, made from what is in the library, each with its answer.

`must`: photos that have what was asked for where it was asked from (the tag,
the city, the person). `right`: those, and every other photo the query's words
are really in, wherever that is: finding "night" in a caption is no mistake.
Anything else found is wrong.

The pick is by a hash of each candidate, so a library that grows keeps the
questions it had."""
from __future__ import annotations

import hashlib
import re
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from itertools import permutations

from library import CAPTION, MONTHS, Library, common_names
from words import CJK, plain, root, tokens

# (key, name in the report, questions at most). The order of the report.
TEXT = (
    ("people", "人物和宠物", 40), ("tag", "标签（英文）", 140), ("alias", "标签（中文别名）", 160), ("place", "地点", 360), ("album", "合集名", 60),
    ("date", "拍摄日期", 170), ("gear", "相机和镜头", 150), ("file", "文件名和文件夹", 110), ("ocr", "图里的文字", 110), ("caption", "说明里的词", 140),
    ("combo", "两三个条件", 220), ("typing", "没打完的词", 110), ("whole", "整词反例", 60), ("none", "应该没有结果", 90), ("synonym", "换个说法", 110),
)
VISUAL = (
    ("scene", "画面：景物", 170), ("pair", "画面：两样东西", 100), ("sight", "画面：地标", 70), ("sentence", "画面：整句描述（英文）", 120),
    ("sentence-zh", "画面：整句描述（中文）", 120), ("absent", "画面：应该没有结果", 60),
)
# Asked of the whole search box, in a library where every other photo has lost
# its notes: those can only be found by how they look, the rest by both.
BOX = (
    ("box-scene", "搜索框：景物和地标", 120), ("box-with", "搜索框：条件加景物", 120), ("box-sentence", "搜索框：整句描述", 80),
    ("box-absent", "搜索框：应该没有结果", 60),
)
HAND = (("hand", "手写查询（完整搜索框）", 0), ("hand-visual", "手写查询（只看画面）", 0))
NAMES = {key: name for key, name, _ in (*TEXT, *VISUAL, *BOX, *HAND)}
VISUAL_KEYS = {*(key for key, *_ in VISUAL), "hand-visual"}
BOX_KEYS = {key for key, *_ in BOX}
NOTHING = {"none", "absent", "box-absent"}  # there is no photo of it
SENTENCES = {"sentence", "sentence-zh", "box-sentence"}  # one photo is looked for: the one the sentence was written about

# Things few libraries have. What the notes mention is not asked. Each pick
# (others) has its own, written before it was first asked: random letters alone
# are too easy to turn down.
THINGS = ("submarine", "潜水艇", "penguin", "企鹅", "volcano", "火山", "giraffe", "长颈鹿", "koala", "考拉", "trombone", "长号", "igloo", "冰屋",
          "parachute", "降落伞", "pyramids of giza", "吉萨金字塔", "chess", "围棋", "saxophone", "萨克斯")
MORE_THINGS = ("kangaroo", "袋鼠", "zebra", "斑马", "dinosaur skeleton", "恐龙骨架", "astronaut in space", "太空里的宇航员", "army tank", "坦克",
               "polar bear", "北极熊", "bowling alley", "保龄球馆", "x-ray image", "X光片", "swimming goldfish", "金鱼")
OTHER_THINGS = ("hovercraft", "气垫船", "accordion", "手风琴", "walrus", "海象", "rhinoceros", "犀牛", "sumo wrestlers", "相扑", "microscope", "显微镜",
                "typewriter", "打字机", "oil rig", "石油钻井平台", "ice hockey game", "冰球比赛", "camel caravan", "骆驼队", "harp", "竖琴", "sushi conveyor belt",
                "回转寿司", "space shuttle launch", "航天飞机发射", "coal mine", "煤矿", "beehive", "蜂箱", "bagpipes", "风笛", "ski jump", "跳台滑雪")
THIRD_THINGS = ("hot air balloon", "热气球", "steam locomotive", "蒸汽火车", "scuba diver", "潜水员", "ballet dancers", "芭蕾舞演员", "bullfight", "斗牛", "coral reef",
                "珊瑚礁", "rice terraces", "梯田", "sand dunes", "沙丘", "wedding cake", "婚礼蛋糕", "ski lift", "滑雪缆车", "tornado", "龙卷风", "aurora", "极光",
                "elephant", "大象", "trampoline", "蹦床")
FOURTH_THINGS = ("windsurfing", "风帆冲浪", "peacock", "孔雀", "crocodile", "鳄鱼", "scarecrow", "稻草人", "violin", "小提琴", "operating room", "手术室", "horse racing",
                 "赛马", "totem pole", "图腾柱", "lava flow", "熔岩", "barber shop", "理发店", "vineyard", "葡萄园", "tennis match", "网球比赛", "snake", "蛇",
                 "sewing machine", "缝纫机", "telescope", "望远镜", "mushroom", "蘑菇", "hedgehog", "刺猬", "drum kit", "架子鼓", "parrot", "鹦鹉", "roller coaster", "过山车")
GIBBERISH = ("呃嗒噗咕", "囧槑靐龘", "嘟噜啵唧咔", "哒咩呜哩叭", "乜嘢嘅咁啲", "噼咔嗡啾")

NOT_THERE = ((*GIBBERISH, *THINGS, *MORE_THINGS), OTHER_THINGS, THIRD_THINGS, FOURTH_THINGS)

# Always asked: what each did before is known, so a run can be checked by them.
ALWAYS = {"cat", "70-200", "旧金山"}

STOP = set("""a an and are as at above across against along amid among around away back background be beneath beside between beyond both but by
can close down during each features filled for from front has have heavily her his in inside into is it its just large lined like many near no not
of off on one onto or out over overlooking past people person seen set several show shows showing single small some stands sits taken that the
their them there these they this three through to toward towards two under up view viewed visible while with within woman without man""".split())


@dataclass
class Question:
    category: str
    text: str
    must: set[int] = field(default_factory=set)
    right: set[int] = field(default_factory=set)
    nothing: bool = False  # the right answer is no photo at all
    judged: set[int] | None = None  # None: every photo has an answer
    about: frozenset = frozenset()  # what else makes it the same question as another (_marks)

    @property
    def key(self) -> str:
        return f"{self.category}:{self.text}"

    @property
    def marked_as(self) -> str:
        """Whose marks count for it. One of the user's own is one question,
        asked in two ways; any other is not asked what another was."""
        return f"hand:{self.text}" if self.category in ("hand", "hand-visual") else self.key


_batch, _usual = 0, frozenset[tuple]()


def _order(category: str, key: str) -> str:
    pick = f"others{_batch if _batch > 1 else ''}|" if _batch else ""
    return hashlib.sha1(f"{pick}{category}|{key}".encode()).hexdigest()


def others(make: Callable[[], list[Question]], number: int = 1) -> list[Question]:
    """Another pick from the same library, without the questions of the usual
    one or of the picks before it. Rules and numbers of the search were set by
    those; how it does here is how it does on what it was not made for."""
    global _batch, _usual
    try:
        questions = make()
        for at in range(1, number + 1):
            _usual = _usual.union(*map(_marks, questions))
            _batch = at
            questions = make()
        return questions
    finally:
        _batch, _usual = 0, frozenset()


def _marks(question: Question) -> set[tuple]:
    """What makes it the same question as another: its text; for a thing to be
    seen the photos of it, which it has in the other language too; for a
    sentence the day of its photo, as the next one of a burst is as good."""
    pictures = question.category in VISUAL_KEYS | BOX_KEYS
    return {(pictures, question.text.lower()), *question.about}


def _new(questions: Iterable[Question]) -> list[Question]:
    return [question for question in questions if not _marks(question) & _usual]


def _pick(category: str, candidates: Iterable, count: int, key=str) -> list:
    return sorted(candidates, key=lambda item: _order(category, key(item)))[:count]


def _short_model(model: str) -> str:
    """Canon EOS 5D Mark IV → 5D Mark IV"""
    return re.sub(r"^(Canon EOS|NIKON|LEICA|PENTAX|HUAWEI|OPPO|Xiaomi|Redmi|realme)\s+|\s+(Digital Camera)$", "", model)


class Maker:
    def __init__(self, library: Library) -> None:
        self.library = library
        self.made: dict[str, dict[str, Question]] = {}

    def add(self, category: str, text: str, must: set[int], *, typing: bool = False, right: set[int] | None = None) -> None:
        text = " ".join(text.split())
        asked = self.made.setdefault(category, {})
        if text and must and text not in asked:
            found = self.library.may_find(text, typing=typing)
            asked[text] = Question(category, text, set(must), found | must | (right or set()))

    def questions(self) -> list[Question]:
        found = []
        for key, _, limit in TEXT:
            getattr(self, f"_{key}")()
            asked = self.made.get(key, {})
            texts = sorted(_pick(key, asked, len(asked)), key=lambda text: text not in ALWAYS)
            found += _new(asked[text] for text in texts)[:limit]
        return found

    # ── one kind of information ─────────────────────────────────────────────
    def _people(self) -> None:
        for name, photos in self.library.people.items():
            for text in (name, name.lower(), name.upper()):
                self.add("people", text, photos)

    def _tag(self) -> None:
        for tag, photos in self.library.tags.items():
            if len(photos) > 1 and tag.isascii():
                self.add("tag", tag, photos)

    def _alias(self) -> None:
        for alias, tag in self.library.aliases.items():
            self.add("alias", alias, self.library.tags.get(tag, set()))

    def _place(self) -> None:
        library = self.library
        names = common_names("countries")
        for code, photos in library.countries.items():
            for name in names.get(code, ()):
                self.add("place", name, photos | library.places.get(plain(name), set()))
        for (english, chinese), photos in _pick("city", library.cities.items(), 75, lambda item: str(item[0])):
            for name in (english, chinese):
                if name:
                    self.add("place", name, photos | library.places.get(plain(name), set()))
        for landmark, photos in _pick("landmark", library.landmarks.items(), 90, lambda item: item[0]):
            self.add("place", landmark, photos)
        for name, photos in library.sights.items():
            if re.search(f"[{CJK}]", name):
                self.add("place", name, photos)

    def _album(self) -> None:
        for name, photos in self.library.albums.items():
            self.add("album", name, photos)

    def _date(self) -> None:
        months: Counter[str] = Counter(day[:7] for day in self.library.days)
        for number, month in enumerate(sorted(months)):
            photos = {photo for day, found in self.library.days.items() if day.startswith(month) for photo in found}
            year, name = month[:4], MONTHS[int(month[5:]) - 1]
            forms = (f"{year}年{int(month[5:])}月", month, f"{name} {year}", f"{name[:3]} {year}")
            self.add("date", forms[number % 2], photos)
            self.add("date", forms[2 + number % 2], photos)
        for year in {day[:4] for day in self.library.days}:
            photos = {photo for day, found in self.library.days.items() if day.startswith(year) for photo in found}
            self.add("date", f"{year}年", photos)
            self.add("date", year, photos)
        for day, photos in _pick("day", self.library.days.items(), 30, lambda item: item[0]):
            year, month, date = map(int, day.split("-"))
            self.add("date", day, photos)
            self.add("date", f"{year}年{month}月{date}日", photos)
        # The same day of any year, and a day as cameras write it into names.
        for day in _pick("day-only", self.library.days, 15):
            _, month, date = map(int, day.split("-"))
            photos = set().union(*(found for other, found in self.library.days.items() if other[5:] == day[5:]))
            self.add("date", f"{month}月{date}日", photos)
            self.add("date", f"{MONTHS[month - 1]} {date}", photos)
            compact = day.replace("-", "")
            named = {number for number, photo in enumerate(self.library.photos) if compact in photo.stem}
            self.add("date", compact, self.library.days[day], right=named)

    def _gear(self) -> None:
        library = self.library
        for model, photos in library.models.items():
            self.add("gear", model, photos)
            self.add("gear", _short_model(model), photos)
        for lens, photos in library.lenses.items():
            self.add("gear", lens, photos)

        def lenses_with(pattern: str) -> set[int]:
            return set().union(*(photos for lens, photos in library.lenses.items() if re.search(pattern, lens, re.I)))

        for lens in library.lenses:
            for zoom in re.findall(r"(?<![\d.])(\d{2,3}-\d{2,3})(?![\d.])", lens):
                self.add("gear", zoom, lenses_with(rf"(?<![\d.]){zoom}(?![\d.])"))
            for prime in re.findall(r"(?<![\d.-])(\d{2,3})mm", lens):
                self.add("gear", f"{prime}mm", lenses_with(rf"(?<![\d.-]){prime}mm"))
            for stop in re.findall(r"[Ff]/?(\d(?:\.\d)?)(?![\d.])", lens):
                self.add("gear", f"f/{stop}", lenses_with(rf"f/?{re.escape(stop)}(?![\d.])"))
        for make in common_names("makes"):
            self.add("gear", make, self._made_by(make))

    def _made_by(self, make: str) -> set[int]:
        named = (*self.library.makes.items(), *self.library.models.items())
        return set().union(*(photos for name, photos in named if make.casefold() in name.casefold()))

    def _file(self) -> None:
        library = self.library
        stems = {photo.stem for photo in library.photos if len(photo.stem) > 3}
        for stem in _pick("stem", stems, 45):
            self.add("file", stem, library.with_stem(stem))
        for stem in _pick("number", stems, 120):
            if (digits := re.search(r"\d{5,}", stem)) and not re.match(r"(19|20)\d\d", digits[0][-4:]):
                self.add("file", digits[0][-4:], library.with_stem(digits[0][-4:]))
        for folder, photos in library.folders.items():
            if len(photos) < 0.4 * len(library.photos) and len(folder) > 2:
                self.add("file", folder, photos)

    def _ocr(self) -> None:
        text = self.library.fields["text"]
        words = [word for word in text.vocabulary if word.isascii() and word.isalpha() and len(word) > 3 and word not in STOP]
        for word in _pick("ocr", words, 75):
            self.add("ocr", word, text.photos(word))
        # Tokens are single characters: a name is a run of them.
        names = {name.replace(" ", "") for number in range(len(self.library.photos))
                 for name in re.findall(f"(?:^| )((?:[{CJK}] ){{2,5}})(?= *(?:\x1f|$))", text.text(number))}
        for name in _pick("ocr-cjk", names, 45):
            self.add("ocr", name, text.find(tokens(name), exact=True))

    def _caption(self) -> None:
        captions = self.library.fields["caption"]
        words = [word for word in captions.vocabulary if word.isascii() and word.isalpha() and len(word) > 3 and word not in STOP
                 and 2 <= len(captions.photos(word)) <= 800]
        for word in _pick("caption", words, 140):
            self.add("caption", word, captions.photos(word))

    # ── more than one thing ─────────────────────────────────────────────────
    def _facts(self, photo: int) -> list[tuple[str, str, set[int]]]:
        """(kind, what somebody would type, the photos it is true of)"""
        library = self.library
        found = [("who", name, photos) for name, photos in library.people.items() if photo in photos]
        spelled = {tag: alias for alias, tag in library.aliases.items()}
        for tag, photos in library.tags.items():
            if photo in photos and len(photos) > 4:
                found.append(("tag", tag, photos))
                if tag in spelled:
                    found.append(("tag", spelled[tag], photos))
        for (english, chinese), photos in library.cities.items():
            if photo in photos:
                found += [("place", name, library.places.get(plain(name), photos)) for name in (english, chinese) if name]
        for landmark, photos in library.landmarks.items():
            if photo in photos and len(photos) > 2:
                found.append(("place", landmark, photos))
        for code, photos in library.countries.items():
            if photo in photos and code in (names := common_names("countries")):
                found.append(("place", names[code][0], photos))
        for day, photos in library.days.items():
            if photo in photos:
                year, month = day[:4], day[:7]
                inside = {number for other, more in library.days.items() if other.startswith(month) for number in more}
                found += [("date", f"{year}年{int(month[5:])}月", inside), ("date", month, inside)]
        for model, photos in library.models.items():
            if photo in photos and len(photos) > 20:
                found.append(("gear", _short_model(model).split("/")[-1], photos))
        for make in common_names("makes"):
            if photo in (photos := self._made_by(make)):
                found.append(("gear", make, photos))
        return found

    def _combo(self) -> None:
        library = self.library
        photos = _pick("combo", range(len(library.photos)), 420)
        named = _pick("combo-who", sorted(set().union(*library.people.values()) if library.people else ()), 60)
        for photo in (*photos, *named):
            facts = self._facts(photo)
            kinds = _pick(f"combo-{photo}", {kind for kind, *_ in facts}, 5)
            if photo in named and "who" in kinds:
                kinds.sort(key=lambda kind: kind != "who")
            kinds = kinds[:3 if int(_order("combo-size", str(photo)), 16) % 3 == 0 else 2]
            if len(kinds) < 2:
                continue
            chosen = [_pick(f"combo-{photo}-{kind}", [fact for fact in facts if fact[0] == kind], 1, lambda fact: fact[1])[0] for kind in kinds]
            must = set.intersection(*(found for *_, found in chosen))
            if len(must) <= 600:
                self.add("combo", " ".join(text for _, text, _ in chosen), must)

    def _typing(self) -> None:
        library = self.library
        whole = [(name, photos) for groups in (library.landmarks, library.tags, library.people) for name, photos in groups.items() if len(photos) > 1]
        whole += [(name, library.places.get(plain(name), photos)) for (name, _), photos in library.cities.items()]
        for name, photos in _pick("typing", whole, 260, lambda item: item[0]):
            words = tokens(name)
            if not words or not words[-1].isascii() or not words[-1].isalpha() or len(words[-1]) < 5:
                continue
            kept = 3 + int(_order("typing-cut", name), 16) % (len(words[-1]) - 3)
            start = words[-1][:kept]
            # A beginning that is a word itself is looked for as that word.
            if library.with_term(start):
                continue
            self.add("typing", " ".join((*words[:-1], start)), photos, typing=True)
        chinese = [(name, library.places.get(name, photos)) for (_, name), photos in library.cities.items()]
        chinese += [(alias, library.tags.get(tag, set())) for alias, tag in library.aliases.items()]
        for name, photos in _pick("typing-cjk", chinese, 200, lambda item: item[0]):
            if len(name) > 2 and re.fullmatch(f"[{CJK}]+", name):
                self.add("typing", name[:-1], photos)

    # ── what must not be found ──────────────────────────────────────────────
    def _whole(self) -> None:
        """Short words that are inside many longer ones: cat, in location."""
        library = self.library
        inside: Counter[str] = Counter()
        known = [library.fields[name] for name in ("caption", "tags", "places")]
        counts = {word: len(set().union(*(field.photos(word) for field in known))) for field in known for word in field.vocabulary}
        short = {word for word in counts if 3 <= len(word) <= 5 and word.isascii() and word.isalpha() and word not in STOP}
        for longer, count in counts.items():
            for word in {longer[at:at + size] for size in (3, 4, 5) for at in range(len(longer) - size + 1)} & short:
                if root(word) != root(longer):
                    inside[word] += count
        for word in short:
            photos = set().union(*(field.photos(word) for field in known))
            if photos and len(photos) < 400 and inside[word] > 5 * len(photos) and inside[word] > 20:
                self.add("whole", word, photos)

    def _none(self) -> None:
        library = self.library
        candidates = _nonsense(14)
        candidates += [f"{candidate} {word}" for candidate, word in zip(candidates, ("night", "旧金山", "Canon"), strict=False)]
        candidates += [f"{year}年{month}月" for year, month in ((1987, 3), (1996, 11), (2004, 6), (2009, 9), (2031, 1))] + ["1999-08", "2003-05", "July 1994"]
        candidates += [name for code, names in common_names("countries").items() if code not in library.countries for name in names]
        candidates += [name for make, names in common_names("makes").items() if not self._made_by(make) for name in (make, *names)]
        candidates += [name for landmark, names in common_names("landmarks").items() for name in (landmark, *names)]
        candidates += ["975318", "0000000", "EF800mm", "Z9000", *THINGS]
        asked = self.made.setdefault("none", {})
        for text in candidates:
            if not library.may_find(text, typing=True):
                asked[text] = Question("none", text, nothing=True)

    # ── the other name for it ───────────────────────────────────────────────
    def _synonym(self) -> None:
        """What the library holds under another name. The words it is known by
        there count as right too."""
        library = self.library
        for chinese, tags, _ in common_names("concepts"):
            self.add("synonym", chinese, set().union(*(library.tags.get(tag, set()) for tag in tags)), right=_words(library, tags))
        for make, names in common_names("makes").items():
            for name in names:
                self.add("synonym", name, self._made_by(make))
        for model, photos in library.models.items():
            if mark := re.search(r"\b(R\d)m(\d)$", model):
                for text in (f"{mark[1]} Mark {'I' * int(mark[2])}", f"{mark[1]} {'I' * int(mark[2])}"):
                    self.add("synonym", text, photos)
        for text, city in (("NYC", "New York City"), ("SF", "San Francisco"), ("LA", "Los Angeles"), ("New York", "New York City")):
            self.add("synonym", text, library.places.get(plain(city), set()))


def _words(library: Library, names: Iterable[str]) -> set[int]:
    fields = [library.fields[name] for name in ("tags", "caption", "places")]
    return set().union(*(found.find(tokens(name)) for name in names for found in fields))


def _nonsense(count: int) -> list[str]:
    letters = str.maketrans("0123456789abcdef", "bcdfghjklmnpqrtv")
    return ["".join(_order("nonsense", str(number))[at] for at in range(6)).translate(letters) for number in range(count)]


def _sentences(library: Library, translated: Iterable[dict]) -> tuple[list[Question], list[Question]]:
    """A photo's own caption, as somebody would describe the photo they have
    in mind. `translated`: the same in the user's language, by asset."""
    def days(photos: set[int]) -> frozenset:
        return frozenset(("day", library.photos[photo].taken or photo) for photo in photos)

    written: dict[str, set[int]] = {}
    for number, photo in enumerate(library.photos):
        if number in library.annotated and len(photo.caption.split()) >= 6 and len(photo.caption) < CAPTION:  # not one cut short
            written.setdefault(photo.caption, set()).add(number)
    english = [Question("sentence", text, photos, set(photos), about=days(photos)) for text, photos in written.items()]
    chinese = [Question("sentence-zh", entry["text"], {number}, {number}, about=days({number})) for entry in translated
               if (number := library.index.get(entry["asset"])) in library.annotated]
    return english, chinese


def visual_questions(library: Library, translated: Iterable[dict] = ()) -> list[Question]:
    """Asked of the pictures, and of the whole box. The answer is what the
    notes say about them, so only photos with notes are judged: the rest are
    passed over."""
    scenes, sights = [], []
    concepts = [(chinese, tags) for chinese, tags, picture in common_names("concepts") if picture]
    for chinese, tags in [*concepts, *((alias, [tag]) for alias, tag in library.aliases.items())]:
        must = set().union(*(library.tags.get(tag, set()) for tag in tags)) & library.annotated
        if not 5 <= len(must) <= 1500:
            continue
        right = (_words(library, tags) | must) & library.annotated
        scenes += [Question("scene", text, must, right, judged=library.annotated, about=_photos(must)) for text in (chinese, tags[0])]
    for landmark, photos in library.landmarks.items():
        must = photos & library.annotated
        if len(must) < 5:
            continue
        right = (_words(library, [landmark]) | must) & library.annotated
        names = [landmark, *(name for name in library.landmark_names.get(plain(landmark), ())[:1] if re.search(f"[{CJK}]", name))]
        sights += [Question("sight", text, must, right, judged=library.annotated, about=_photos(must)) for text in names]
    absent = [Question("absent", text, nothing=True) for text in (*_nonsense(12), *(NOT_THERE[_batch] if _batch < len(NOT_THERE) else ()))
              if not library.may_find(text)] if library.annotated else []
    found: dict[str, list[Question]] = {}
    for (key, _, limit), questions in zip(VISUAL, (scenes, _pairs(library, concepts), sights, *_sentences(library, translated), absent), strict=True):
        found[key] = _pick(key, _new(_once(questions)), limit, _text)
    # Of the box the same things are asked: a batch has none of the other's.
    boxes = ([*found["scene"], *found["sight"]], _once(_with(library, found["scene"])), [*found["sentence"], *found["sentence-zh"]], found["absent"])
    for (key, _, limit), questions in zip(BOX, boxes, strict=True):
        found[key] = [replace(question, category=key) for question in _pick(key, questions, limit, _text)]
    return [question for questions in found.values() for question in questions]


def _once(questions: Iterable[Question]) -> Iterable[Question]:
    return {question.text: question for question in questions}.values()


def _text(question: Question) -> str:
    return question.text


def _photos(photos: set[int]) -> frozenset:
    return frozenset({("photos", frozenset(photos))})


def _pairs(library: Library, concepts: list) -> list[Question]:
    """Two things in one photo, neither of which goes without saying."""
    photos = {chinese: set().union(*(library.tags.get(tag, set()) for tag in tags)) & library.annotated for chinese, tags in concepts}
    english = {chinese: tags[0] for chinese, tags in concepts}
    found = []
    for one, other in permutations((name for name in photos if len(photos[name]) >= 10), 2):
        must = photos[one] & photos[other]
        if 5 <= len(must) <= 0.6 * min(len(photos[one]), len(photos[other])):
            text = _pick(f"{one}|{other}", (f"{one}{other}", f"{one}的{other}", f"{one} {other}", f"{english[one]} {english[other]}"), 1)[0]
            found.append(Question("pair", text, must, set(must), judged=library.annotated, about=_photos(must)))
    return found


def _with(library: Library, scenes: list[Question]) -> list[Question]:
    """A thing to be seen, and something known about the photo: who is in it,
    when, where or with what it was taken, the number of its file."""
    maker, found = Maker(library), []
    for question in scenes:
        for photo in _pick("with", question.must, 2):
            facts = [(kind, text, photos) for kind, text, photos in maker._facts(photo) if kind != "tag"]
            if number := re.search(r"\d{4,}$", library.stems[photo]):
                facts.append(("file", number[0], {other for other, stem in enumerate(library.stems) if number[0] in stem}))
            for kind in _pick(f"with-{photo}", {kind for kind, *_ in facts}, 1):
                _, text, photos = _pick(f"with-{photo}", [fact for fact in facts if fact[0] == kind], 1, lambda fact: fact[1])[0]
                if must := question.must & photos:
                    found.append(Question("box-with", f"{text} {question.text}", must, question.right & photos, judged=library.annotated))
    return found


def hand_questions(entries: list) -> list[Question]:
    """The user's own queries, asked of the whole search box as it is, and of
    the pictures alone. Their answers are only what somebody marked in the
    report, the same for both."""
    texts = list(dict.fromkeys(" ".join(str(entry["text"] if isinstance(entry, dict) else entry).split()) for entry in entries))
    return [Question(category, text, judged=set()) for category, *_ in HAND for text in texts if text]


def apply_labels(questions: list[Question], labels: dict[str, dict[str, bool]], library: Library) -> None:
    """What somebody marked in the report overrules any answer worked out."""
    for question in questions:
        marks = {library.index[asset_id]: ok for asset_id, ok in labels.get(question.marked_as, {}).items() if asset_id in library.index}
        if not marks:
            continue
        yes, no = ({photo for photo, ok in marks.items() if ok is wanted} for wanted in (True, False))
        question.must = (question.must | yes) - no
        question.right = (question.right | yes) - no
        if yes and question.nothing:  # there are some, and who knows how many
            question.nothing, question.judged = False, set()
        elif question.judged is not None:
            question.judged = question.judged | set(marks)

