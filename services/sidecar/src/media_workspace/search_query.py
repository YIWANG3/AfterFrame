"""What a search's text asks for.

"去年用哈苏在瑞士拍的四星以上的雪山" is two facts about a photo that the
library knows for certain (when, with which camera), a rating, a place, and
something to see. The facts become conditions, filters like the filter bar's.
A place is only a name: photos without a location, and wrong guesses of one,
are too common to leave everything else out (find.py lets it weigh). What
remains is looked up as words and compared with the pictures.

A small fixed grammar, in Chinese and English. What it isn't sure of stays
text: exclusions, open ranges, a five star hotel. Dates are calendar days.
"""
from __future__ import annotations

import json
import re
import sqlite3
import unicodedata
from calendar import monthrange
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from functools import cache

from . import search_names
from .db import file_names, search_index

# As much as one sentence is. More is words, or a client's list.
MAX_LENGTH = 512
MAX_LIST_LENGTH = 40_000

# What the box's own search names each of them with.
KINDS = ("date", "rating", "flag", "raw", "shape", "person", "camera", "lens")


@dataclass(frozen=True)
class Condition:
    kind: str
    label: str  # as it was written, or a rating's bounds
    filters: dict


@dataclass
class Vocabulary:
    """The names a text can mention, as this library has them."""

    people: list[tuple[str, str]] = field(default_factory=list)  # (name, group)
    cameras: list[tuple[str, str]] = field(default_factory=list)  # (model, make)
    lenses: list[str] = field(default_factory=list)
    places: dict[str, str] = field(default_factory=dict)  # name → the English one of a Chinese name, or ""
    tags: dict[str, str] = field(default_factory=dict)  # name → the English one of a Chinese name, or ""
    # Whether the photos' tags and captions use the word too ("rose").
    is_word: Callable[[str], bool] = lambda _word: False
    # The English name of a sight anywhere in the world.
    sight: Callable[[str], str | None] = lambda _text: None
    # What the photos' files are called, and where they are (search_names.Library).
    stems: Callable[[Iterable[str]], dict[str, str]] = lambda _names: {}
    files: Callable[[Iterable[str]], set[str]] = lambda _paths: set()
    on_disk: Callable[[str], bool] = lambda _path: False


@dataclass(frozen=True)
class Query:
    text: str  # as typed
    words: str  # what is left, looked up in the text index
    scene: str  # the same for the picture model, without places
    english: str | None  # the scene in English, where every word of it is known
    sight: bool  # one place in the world, not a kind of thing
    places: tuple[str, ...]
    conditions: tuple[Condition, ...]
    files: tuple[str, ...] = ()  # and paths: a photo has to be that one, whatever it shows
    listed: tuple[str, ...] = ()  # the files or numbers of a list, which is all the text is then
    aside: tuple[str, ...] = ()  # what else a list says, and is not asked for
    names: int = 0  # how many names there would be, were it a list


# ── dates ───────────────────────────────────────────────────────────────────
_ENGLISH_MONTHS = "january february march april may june july august september october november december".split()
_MONTH_NAME = "|".join(f"{name}|{name[:3]}" for name in _ENGLISH_MONTHS)
_SEASONS = {"春": 3, "夏": 6, "秋": 9, "冬": 12, "spring": 3, "summer": 6, "autumn": 9, "fall": 9, "winter": 12}
_YEAR = r"(?:19|20)\d\d"
_BEFORE = r"(?:\b(?:in|from|during|on)\s+)?"
_DATE = re.compile(rf"""{_BEFORE}(?:
    (?P<zh_year>前年|去年|今年|(?<![a-z0-9]){_YEAR}\s*年)\s*(?:的\s*)?
        (?:(?P<zh_season>[春夏秋冬])(?:天|季)|(?P<zh_month>\d{{1,2}})\s*月(?:\s*(?P<zh_day>\d{{1,2}})\s*[日号])?)?
  | (?P<day>今天|昨天|前天|\btoday\b|\byesterday\b)
  | (?P<month>上个?月(?![亮光影球色牙])|本月|这个月|\blast\s+month\b|\bthis\s+month\b)
  | \b(?P<en_season>spring|summer|autumn|fall|winter)\s+(?:of\s+|in\s+)?(?P<season_year>{_YEAR})\b
  | \b(?P<relative>last|this)\s+(?P<relative_season>year|spring|summer|autumn|fall|winter)\b
  | \b(?P<month_name>{_MONTH_NAME})\.?\s+(?:of\s+)?(?P<month_year>{_YEAR})\b
  | (?<![a-z0-9._\-])(?P<iso>{_YEAR}(?:-\d{{2}}(?:-\d{{2}})?(?![-_\d]|\.[a-z0-9])|\b(?![-.\d])))  # not in a file name
)""", re.IGNORECASE | re.VERBOSE)


def _months(year: int, month: int, count: int = 1) -> tuple[date, date]:
    last = year * 12 + month - 2 + count
    return date(year, month, 1), date(last // 12, last % 12 + 1, monthrange(last // 12, last % 12 + 1)[1])


def _range(match: re.Match[str], today: date) -> tuple[date, date] | None:
    """The days a date names; None for one that doesn't exist."""
    part = match.groupdict()
    if name := part["day"]:
        day = today - timedelta(days={"昨天": 1, "yesterday": 1, "前天": 2}.get(name.lower(), 0))
        return day, day
    if name := part["month"]:
        back = int(name[0] == "上" or name.lower().startswith("last"))
        months = today.year * 12 + today.month - 1 - back
        return _months(months // 12, months % 12 + 1)
    month = day_of_month = None
    season = part["zh_season"] or part["en_season"]
    if name := part["zh_year"]:
        year = {"前年": today.year - 2, "去年": today.year - 1, "今年": today.year}.get(name) or int(name[:4])
        month = int(part["zh_month"]) if part["zh_month"] else None
        day_of_month = int(part["zh_day"]) if part["zh_day"] else None
    elif season:
        year = int(part["season_year"])
    elif part["relative"]:
        year = today.year - int(part["relative"].lower() == "last")
        season = None if part["relative_season"].lower() == "year" else part["relative_season"]
    elif part["month_name"]:
        year, month = int(part["month_year"]), 1 + next(
            index for index, name in enumerate(_ENGLISH_MONTHS) if name[:3] == part["month_name"][:3].lower())
    else:
        numbers = [int(number) for number in part["iso"].split("-")]
        year = numbers[0]
        month = numbers[1] if len(numbers) > 1 else None
        day_of_month = numbers[2] if len(numbers) > 2 else None
    if season:
        # A winter is named by the year it begins in.
        return _months(year, _SEASONS[season.lower()], 3)
    if month is None:
        return _months(year, 1, 12)
    if not 1 <= month <= 12:
        return None
    if day_of_month is None:
        return _months(year, month)
    if not 1 <= day_of_month <= monthrange(year, month)[1]:
        return None
    return date(year, month, day_of_month), date(year, month, day_of_month)


# ── ratings ─────────────────────────────────────────────────────────────────
_NUMBER = "[一二三四五1-5]|one|two|three|four|five"
_RATING_RANGE = re.compile(rf"(?:{_NUMBER})\s*(?:stars?|星)?\s*(?:[-~–—到至]|to)\s*(?:{_NUMBER})\s*(?:星|stars?)", re.IGNORECASE)
_RATING = re.compile(rf"""(?:评分为?|评级为?|\brated\s+)?
    (?P<before>至少|不低于|至多|不超过|高于|超过|低于|\b(?:at\ least|at\ most|more\ than|less\ than|under|over)\s+)?
    (?<![a-z0-9.])(?P<number>{_NUMBER})[ -]?
    (?:颗?星(?!级|期|红旗|堆|手机|电视|相机|旗|酒店|饭店|餐厅|门店|球|空)|stars?\b(?!\s+(?:hotel|resort|restaurant|in\ the\ (?:night\ )?sky)))
    (?P<after>\s*(?:及?以上|及?以下|\+|or\ higher|or\ lower|or\ more|or\ less|and\ up))?""", re.IGNORECASE | re.VERBOSE)


def _rating(match: re.Match[str]) -> dict | None:
    digit = match["number"].lower()
    number = int(digit) if digit.isdigit() else "一二三四五".find(digit) + 1 or "one two three four five".split().index(digit) + 1
    before, after = (match["before"] or "").strip().lower(), (match["after"] or "").strip().lower()
    sense = before + after
    low = bool(re.search(r"至少|不低于|以上|\+|at least|higher|or more|and up", sense))
    high = bool(re.search(r"至多|不超过|以下|at most|lower|or less", sense))
    greater = before in ("高于", "超过", "more than", "over")
    less = before in ("低于", "less than", "under")
    if (low or greater) and (high or less) or greater and number == 5:
        return None
    if low or greater:
        return {"rating_min": number + greater}
    if high or less:
        return {"rating_max": number - less}
    if "颗星" in match[0] and "评" not in match[0]:
        return None
    return {"rating_min": number, "rating_max": number}


def _rating_label(bounds: dict) -> str:
    low, high = bounds.get("rating_min"), bounds.get("rating_max")
    return f"{'≥' if high is None else '≤' if low is None else ''}{high if low is None else low}★"


# ── the rest of the grammar ─────────────────────────────────────────────────
# What these say must never be turned into its opposite.
_NEGATIVE = re.compile(
    r"不(?!低于|超过)|并非|非(?!洲)|没在|没用|没有|未|别用|去掉|除去|除开|剔除|排除(?!的(?:照片|相片|图片|\s|$))|除了"
    r"|\b(?:no|not|non|never|neither|nor|except|without|exclud(?:e[ds]?|ing))\b|n['’]t\b", re.IGNORECASE)
_OPEN_DATE = re.compile(
    r"(?:年|月|日|号|\d)\s*(?:之前|之后|以前|以后|以来|[至到~–—]\s*\d)|(?:年|月|日|号|(?<!\d)(?:19|20)\d\d)\s*-\s*\d{4}"
    r"|\b(?:before|after|since|until|between)\s+(?:last|this|\d)|\b\d{4}\b.{0,60}\b(?:to|through|until|and)\s+\d{4}\b", re.IGNORECASE)
_RAW = re.compile(r"(?<![a-z0-9])raw(?![a-z0-9])(?:\s*(?:格式|原片|照片|图片|(?:photos?|images?|files?)\b))?", re.IGNORECASE)
_SHAPES = (
    ("portrait", re.compile(r"竖(?:图|拍|幅|版|构图|屏)的?|\b(?:in\s+)?(?:portrait|vertical)\s+(?:orientation|format|mode)\b|\bvertical\s+(?:photos?|shots?|images?)\b", re.IGNORECASE)),
    ("landscape", re.compile(r"横(?:图|拍|幅|版|构图|屏)的?|\b(?:in\s+)?(?:landscape|horizontal)\s+(?:orientation|format|mode)\b|\bhorizontal\s+(?:photos?|shots?|images?)\b", re.IGNORECASE)),
)
_OF_PHOTOS = r"(?=\s+(?:photos?|images?|pictures?|shots?)\b)"
_FLAGS = (  # as the filter bar calls them
    ("pick", re.compile(rf"(?:已经?)?留用(?!率)的?|(?<![\w-])picked{_OF_PHOTOS}|^\s*(?:my\s+)?picks\s*$", re.IGNORECASE)),
    ("reject", re.compile(rf"(?:已经?)?排除的|(?<![\w-])rejected{_OF_PHOTOS}|^\s*(?:my\s+)?rejects\s*$", re.IGNORECASE)),
    ("none", re.compile(rf"无旗标的?|(?<![\w-])unflagged(?:{_OF_PHOTOS}|\s*$)", re.IGNORECASE)),
)
MAKES = {
    "哈苏": "Hasselblad", "佳能": "Canon", "尼康": "Nikon", "索尼": "Sony", "富士": "Fujifilm", "徕卡": "Leica", "松下": "Panasonic",
    "大疆": "DJI", "无人机": "DJI", "奥林巴斯": "Olympus", "理光": "Ricoh", "苹果": "Apple", "适马": "Sigma", "宾得": "Pentax",
}
_WITH = r"使用|用|由|\b(?:(?:shot|taken)\s+)?(?:with|using|on)\s+(?:an?\s+)?"
_MAKE = re.compile(rf"""(?P<cue>{_WITH})?(?P<name>{'|'.join(MAKES)}|\b(?:Hasselblad|Canon|Nikon|Sony|Fujifilm|Leica|Panasonic|DJI|Olympus|Ricoh|Apple|Sigma|Pentax)\b)
    (?P<device>\s*(?:相机|手机|camera\b))?(?P<shot>\s*拍(?:摄的?|的)?(?!打))?""", re.IGNORECASE | re.VERBOSE)
_GEAR_CUE = re.compile(r"(?:使用|用|相机|镜头|\b(?:(?:taken|shot)\s+)?(?:with|using|on)\s+(?:an?\s+)?)\s*$", re.IGNORECASE)
_SHOT = re.compile(r"\s*(?:相机|镜头|camera\b|lens\b)?\s*拍(?:摄的?|的)?(?!打)|\s*(?:镜头|lens\b)", re.IGNORECASE)
_FOCAL = re.compile(r"(?<![a-z0-9.])(\d{2,3}(?:\s*-\s*\d{2,3})?)(?:\s*mm)?(?=\s*(?:镜头|定焦|lens\b|拍))", re.IGNORECASE)
_ASCII_WORD = re.compile(r"[A-Za-z0-9]")

# Words around what is asked for.
_REQUEST_EN = re.compile(r"^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:show\s+me|find|search\s+for|i(?:['’]d\s+like|\s+want)\s+to\s+see)\s+", re.IGNORECASE)
_REQUEST_ZH = re.compile(
    r"^\s*(?:能不能|能否|可以)?(?:请|帮我|给我|为我|我想要?|我要)*(?:"
    r"(?:查找|搜索|搜一下|找一找|找一下|找出(?=\s|一张|几张|所有|全部|去年|今年|\d)|找|看一下|看看)\s*(?:在?(?:我的)?(?:图库|相册)[里中]的?)?"
    r"|(?<=[请我])|(?<=我想要)|(?<=我要))\s*"
    r"(?:(?:所有|全部)(?:的|(?!\s*[人物权制者]))|一张(?!张)|几张)?\s*")
_PHOTOS_EN = re.compile(r"\b(?:me\s+)?(?:(?:all|some|a|the)\s+)?(?:(?:of\s+)?my\s+)?(?:photos?|images?|pictures?)\b(?:\s+(?:of|from|that|with|in)\b)?|\btaken\b", re.IGNORECASE)
_PHOTOS_ZH = re.compile(r"拍摄的?|拍的|的?(?:照片|相片|图片)")
# 小明和Mimi, 狗和小明, Mimi and a dog: what joins a name to the rest goes with it.
_JOINED_AFTER = re.compile(r"\s*(?:[和与跟及](?![服平尚室风牛])|[、&]|and\b)\s*", re.IGNORECASE)
_JOINED_BEFORE = re.compile(r"\s*(?:[和与跟及、&]|\band)\s*$", re.IGNORECASE)
_EDGES = re.compile(r"^(?:的\s*|(?:and|with|in|at|from|on)(?:\s+|$))+|(?:\s*的|\s+(?:and|with|in|at|from|on|the))+$", re.IGNORECASE)
_PLACE_CUE = re.compile(r"(?:我?在|位于|摄于|拍自|\b(?:in|at|from|near)\s+(?:the\s+)?)$", re.IGNORECASE)
_TAKEN_AT = re.compile(r"(?:^|(?<=\s))我?在([^\s的]+?)拍摄?的?")  # 在海边拍的猫: 海边, 猫
_NOT_A_PLACE = re.compile(r"^(?:料理|餐厅|广场|菜|餐馆|风格|国)")
# 东京塔 and Osaka Station are of the place, and names of their own: what they
# look like is told by the whole name.
_NAMED_AFTER = re.compile(rf"{search_index.KIND_OF_SIGHT}(?=$|[\s的])")
_CAPITAL = re.compile(r"\s[A-Z0-9][\w'’-]*")
_CAPITAL_BEFORE = re.compile(r"(?:^|\s)[A-Z][\w'’-]*\s$")


def _tidy(text: str) -> str:
    return re.sub(r"[\s,，、。！？!?()（）;；]+", " ", text).strip()


def _find_name(text: str, name: str, *, exact_case: bool = False) -> int:
    """Where a name stands in the text as a word of its own, or -1."""
    haystack, needle = (text, name) if exact_case else (text.lower(), name.lower())
    at = haystack.find(needle)
    while at >= 0:
        end = at + len(needle)
        if not (_ASCII_WORD.match(name[0]) and at and _ASCII_WORD.match(text[at - 1])) and not (
                _ASCII_WORD.match(name[-1]) and end < len(text) and _ASCII_WORD.match(text[end])):
            return at
        at = haystack.find(needle, at + 1)
    return -1


def _longest(text: str, names: Iterable[str], accept: Callable[[int, int], bool] = lambda _at, _end: True) -> tuple[int, str] | None:
    best: tuple[int, str] | None = None
    for name in names:
        if (best is None or len(name) > len(best[1])) and (at := _find_name(text, name)) >= 0 and accept(at, at + len(name)):
            best = at, name
    return best


def read(text: str, names: Vocabulary | None = None, *, ignore: Iterable[str] = (), as_list: bool = False, today: date | None = None) -> Query:
    """`ignore`: the conditions the user has taken off, by their kind, a person
    as "person:Mimi", and the names off a list, as "name:1723". What was
    written for one is left out with it; a text of nothing else is looked up
    as it is written. `as_list`: the user says that it is one, whatever it
    looks like."""
    names = names or Vocabulary()
    typed = text.strip()
    named = search_names.read(typed, names)
    off = frozenset(ignore)
    if len(typed) > MAX_LENGTH:
        found = search_names.listed(named, named.left, called=as_list)
        if found.is_list and (query := _read(typed, named, names, off, frozenset(), today, as_list)).listed:
            return query
        return Query(typed, typed, "", None, False, (), (), names=len(found.names))
    query = _read(typed, named, names, off, frozenset(), today, as_list)
    if off and not query.words and not query.conditions and not query.listed:
        return _read(typed, named, names, frozenset(), off, today, as_list)
    return query


def _read(typed: str, named: search_names.Names, names: Vocabulary, ignore: frozenset[str], skip: frozenset[str], today: date | None, as_list: bool) -> Query:
    """`skip`: conditions that are not looked for."""
    today = today or date.today()
    left = named.left
    conditions: list[Condition] = []
    taken: set[str] = set()

    def take(kind: str, label: str, filters: dict, start: int, end: int) -> None:
        nonlocal left
        taken.add(kind)
        if kind not in ignore and f"{kind}:{label}" not in ignore:
            conditions.append(Condition(kind, label, filters))
        left = f"{left[:start]} {left[end:]}"

    literal = bool(_NEGATIVE.search(left))
    if not literal:
        _read_conditions(left, lambda: left, names, skip, today, take)
    listed = search_names.listed(named, left, called=as_list)
    if listed.is_list:
        # Among other words, last week is when the client wrote.
        aside = (*(() if listed.is_all else (condition.label for condition in conditions)), *listed.others)
        left_on = tuple(name for name in listed.names if f"name:{name}" not in ignore) or tuple(listed.names)
        return Query(typed, "", "", None, False, (), tuple(conditions) if listed.is_all else (), (), left_on, aside)
    remaining = left
    if taken == {"person"} and len(conditions) == 1 and not ignore and not _subject(left):
        # A name and nothing else is looked up: it may be a collection's too.
        remaining = conditions.pop().label
    if taken or _REQUEST_EN.match(remaining) or _is_request(remaining):
        remaining = _subject(remaining)
    elif not literal:
        remaining = _tidy(re.sub(r"的(?:照片|相片|图片)$", "", remaining)) or remaining
    if not literal:
        remaining = _collapse(_TAKEN_AT.sub(r"\1 ", remaining)) or remaining
    words = scene = remaining
    places: list[str] = []
    if not literal:
        # 东京塔 is a sight, not a tower in 东京.
        def is_place(at: int, end: int) -> bool:
            around = _term_around(scene, at, end)
            return scene[at:end] not in places and not _NOT_A_PLACE.match(scene[end:]) and (around == scene[at:end] or names.sight(around) is None)

        while names.sight(scene) is None and (found := _longest(scene, names.places, is_place)):
            at, name = found
            written = scene[at:at + len(name)]
            places.append(written)
            kind = _NAMED_AFTER.match(scene, at + len(name)) if _HAN.search(name) else None
            whole = written + kind[0] if kind else written
            words = _spaced(words, whole if search_index.chinese_sight(whole) else written)
            if kind or (scene[at].isupper() and not _HAN.search(name) and (_CAPITAL.match(scene, at + len(name)) or _CAPITAL_BEFORE.search(scene[:at]))):
                continue
            before = _PLACE_CUE.sub("", scene[:at])
            after = _PHOTOS_ZH.sub("", scene[at + len(name):], count=1) if before != scene[:at] else scene[at + len(name):]
            scene = f"{before} {after}"
        if places:
            scene, words = _strip_edges(_tidy(scene)), _strip_edges(_PLACE_WORDS.sub(" ", words))
        words = _terms(words, names)
    words, scene = named.written(_collapse(words)), _collapse(named.seen(scene))
    english, sight = (None, False) if literal else in_english(scene, names)
    files = tuple(part.text for part in named.parts if part.kind != "phrase")
    return Query(typed, words, scene, english, sight, tuple(places), tuple(conditions), files, names=len(listed.names))


def _term_around(text: str, at: int, end: int) -> str:
    start = max(text.rfind(" ", 0, at), text.rfind("在", 0, at)) + 1
    stop = min((found for mark in " 的" if (found := text.find(mark, end)) >= 0), default=len(text))
    return text[start:stop]


# ── words ───────────────────────────────────────────────────────────────────
_HAN = re.compile("[\u3400-\u4dbf\u4e00-\u9fff]+")
_BETWEEN = "的在和与跟及里上下中有是着了"  # between two things in a Chinese phrase
_SMALL_WORDS = frozenset(
    "a an the of in on at to by for from with without and or is are was were be being it its his her their my our some any into onto over near as that this there 的 在 和 与 跟 及".split())


def _parts(term: str, tags: dict[str, str]) -> list[str] | None:
    """雪山上的日落 is 雪山 and 日落, where both are tags the app or the
    library has. None when something else is in it. All of the parts are found
    wherever the whole is, and in more photos."""
    if len(term) < 3 or term in tags or not _HAN.fullmatch(term):
        return None
    longest = max(map(len, tags), default=0)

    @cache
    def rest(at: int, after_character: bool) -> tuple[str, ...] | None:
        if at == len(term):
            return ()
        for end in range(min(len(term), at + longest), at, -1):
            single = end == at + 1
            # 人山人海 is no list of a person, a mountain and a sea.
            if term[at:end] in tags and not (single and after_character) and (after := rest(end, single)) is not None:
                return term[at:end], *after
        return rest(at + 1, False) if term[at] in _BETWEEN else None

    parts = rest(0, False) if len(term) <= 64 else None
    return list(dict.fromkeys(parts)) if parts else None


def _terms(words: str, names: Vocabulary) -> str:
    """What the text index is asked for: one phrase per thing."""
    found: list[str] = []
    for term in words.split():
        found += [term] if search_index.chinese_sight(term) else _parts(term, names.tags) or ([part for part in re.split("的", term) if part] if _HAN.fullmatch(term) else [term])
    asked = [term for term in found if term.lower().strip(".,;:!?") not in _SMALL_WORDS]
    return " ".join(asked or found)


def in_english(scene: str, names: Vocabulary) -> tuple[str | None, bool]:
    """The scene in English, as Query has it, and whether it is a sight. The
    picture model reads both, and knows sights by their English name."""
    if sight := names.sight(scene):
        return sight, True
    return _in_english(scene, names), False


def _in_english(scene: str, names: Vocabulary) -> str | None:
    if not _HAN.search(scene):
        return None
    found: list[str] = []
    for term in scene.split():
        name = next((name for name in names.places if term.startswith(name) and len(name) < len(term) and _NAMED_AFTER.fullmatch(term, len(name))), None)
        if name is not None and (place := names.places[name]) and (kind := names.tags.get(term[len(name):])):
            found.append(f"{place} {kind}")
            continue
        parts = [term] if term in names.tags else _parts(term, names.tags) or [term]
        for part in parts:
            english = names.tags.get(part) or names.sight(part) or (part if part.isascii() else None)
            if english is None:
                return None
            found.append(english)
    return ", ".join(found)


# "在 东京 拍的": the words around a place that say no more than it does.
_PLACE_WORDS = re.compile(r"(?:^|(?<=\s))(?:我?在|位于|摄于|拍自|(?:in|at|from|near)(?:\s+the)?)(?=\s)|(?<=\s)(?:拍摄的?|拍的|的)(?=\S)", re.IGNORECASE)


def _spaced(text: str, name: str) -> str:
    at = _find_name(text, name)
    return text if at < 0 else f"{text[:at]} {name} {text[at + len(name):]}"


def _collapse(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _strip_edges(text: str) -> str:
    return _EDGES.sub("", _collapse(text)).strip()


def _is_request(text: str) -> bool:
    """帮我找…照片. 找工作 or 找不到家的狗 is something to see."""
    return bool(re.match(r"\s*(?:能不能|能否|可以|请|帮我|给我|为我|我想)", text) and _REQUEST_ZH.match(text)
                and re.search(r"图库|相册|照片|相片|图片", text))


def _subject(text: str) -> str:
    rest = _REQUEST_ZH.sub("", _REQUEST_EN.sub("", text), count=1)
    rest = _PHOTOS_ZH.sub(" ", _PHOTOS_EN.sub(" ", rest))
    return _strip_edges(_tidy(rest))


def _read_conditions(typed: str, left: Callable[[], str], names: Vocabulary, skip: frozenset[str], today: date,
                     take: Callable[[str, str, dict, int, int], None]) -> None:
    if "date" not in skip and not _OPEN_DATE.search(typed):
        for match in _DATE.finditer(left()):
            # A number alone may be a file's, one among words anything's.
            if match["iso"] and len(match["iso"]) == 4 and match[0] == match["iso"]:
                continue
            days = _range(match, today)
            if days is not None:
                label = re.sub(r"^(?:in|from|during|on)\s+", "", match[0].strip(), flags=re.IGNORECASE)
                take("date", label, {"date_from": days[0].isoformat(), "date_to": days[1].isoformat()}, *match.span())
            break
    if "rating" not in skip and not _RATING_RANGE.search(typed) and (stars := _RATING.search(left())) and (bounds := _rating(stars)):
        take("rating", _rating_label(bounds), bounds, *stars.span())
    if "flag" not in skip:
        for flag, pattern in _FLAGS:
            if held := pattern.search(left()):
                take("flag", held[0].strip().removesuffix("的"), {"flag": flag}, *held.span())
                break
    if "raw" not in skip:
        for match in _RAW.finditer(left()):
            if len(match[0]) == 3 and match[0] != "RAW" and left().strip().lower() != "raw":
                continue
            # In a merged RAW+JPG pair the JPEG is the photo in the grid.
            take("raw", "RAW", {"any_of": [{"asset_type": "raw"}, {"has_raw": "with"}]}, *match.span())
            break
    if "shape" not in skip:
        for shape, pattern in _SHAPES:
            if held := pattern.search(left()):
                take("shape", held[0].strip().removesuffix("的"), {"orientation": shape}, *held.span())
                break
    if "person" not in skip:
        _read_people(left, names, skip, take)
    if "camera" not in skip:
        _read_camera(left, names, take)
    if "lens" not in skip:
        _read_lens(left, names, take)


def _read_people(left: Callable[[], str], names: Vocabulary, skip: frozenset[str], take: Callable[[str, str, dict, int, int], None]) -> None:
    groups: dict[str, list[str]] = {}
    for name, group in names.people:
        if len(name) > 1 and f"person:{name}" not in skip:
            groups.setdefault(name, []).append(group)
    seen: set[str] = set()
    while found := _longest(left(), (name for name in groups if name not in seen)):
        at, name = found
        seen.add(name)
        written = left()[at:at + len(name)]
        # "rose garden" and a person called Rose: written small, a word the
        # photos' tags and captions use is that word.
        if written != name and name.isascii() and names.is_word(written):
            continue
        end = at + len(name)
        if joined := _JOINED_AFTER.match(left(), end):
            end = joined.end()
        elif joined := _JOINED_BEFORE.search(left()[:at]):
            at = joined.start()
        take("person", name, {"person_group": _one_or_all(groups[name])}, at, end)


def _one_or_all(values: list[str]) -> str | list[str]:
    return values[0] if len(values) == 1 else values


def _read_camera(left: Callable[[], str], names: Vocabulary, take: Callable[[str, str, dict, int, int], None]) -> None:
    text = left()
    for match in _MAKE.finditer(text):
        after = text[match.end():]
        cue, name = (match["cue"] or "").strip().lower(), match["name"]
        if not (cue or match["shot"]) or (name == "富士" and after.startswith("山")) or (name == "无人机" and not match["shot"]):
            continue
        if name.lower() in ("苹果", "apple") and not (re.match(r"shot|taken", cue) or (cue and (match["device"] or match["shot"]))):
            continue
        make = MAKES.get(name, name)
        end = match.end()
        # "用哈苏 X2D 100C 拍的": that one, not every Hasselblad.
        near = len(after) - len(after.lstrip())
        model = _longest(after, (camera for camera, _ in names.cameras), lambda at, _end, near=near: at <= near)  # type: ignore[misc]
        if model:
            end += model[0] + len(model[1])
            values, label = [model[1]], model[1]
        else:
            # The filter bar has cameras, not makes. One the library has no
            # camera of still narrows, to nothing.
            values = [camera for camera, made_by in names.cameras if make.lower() in f"{made_by} {camera}".lower()] or [make]
            label = name
        if shot := _SHOT.match(text[end:]):
            end += shot.end()
        take("camera", label, {"camera": _one_or_all(values)}, match.start(), end)
        return
    _read_model(left, "camera", [camera for camera, _ in names.cameras], take)


def _read_model(left: Callable[[], str], kind: str, models: list[str], take: Callable[[str, str, dict, int, int], None]) -> bool:
    """A camera or lens by its name, where the text says it is one."""
    text = left()

    def told(at: int, end: int) -> bool:
        return bool(_GEAR_CUE.search(text[:at]) or _SHOT.match(text[end:]))

    if not (found := _longest(text, (model for model in models if len(model) > 1), told)):
        return False
    at, name = found
    cue, shot = _GEAR_CUE.search(text[:at]), _SHOT.match(text[at + len(name):])
    take(kind, name, {kind: name}, cue.start() if cue else at, at + len(name) + (shot.end() if shot else 0))
    return True


def _read_lens(left: Callable[[], str], names: Vocabulary, take: Callable[[str, str, dict, int, int], None]) -> None:
    if _read_model(left, "lens", names.lenses, take) or not (match := _FOCAL.search(left())):
        return
    # "70-200 拍的": every lens of that range the library has.
    focal = re.sub(r"\s", "", match[1])
    wanted = re.compile(rf"(?<![\d.\-]){re.escape(focal)}(?![\d\-])")
    values = [lens for lens in names.lenses if wanted.search(re.sub(r"(?<=\d)(?:\.0)?(?:\s*mm)?\s*-\s*(?=\d)", "-", lens))]
    if not values:
        return
    text = left()
    cue, shot = _GEAR_CUE.search(text[:match.start()]), _SHOT.match(text[match.end():])
    take("lens", match[0].strip(), {"lens": _one_or_all(values)}, cue.start() if cue else match.start(), match.end() + (shot.end() if shot else 0))


# ── the library's names ─────────────────────────────────────────────────────

def vocabulary(connection: sqlite3.Connection) -> Vocabulary:
    people = connection.execute(
        "SELECT name, group_id FROM person_groups WHERE name IS NOT NULL AND TRIM(name) != '' AND state != 'ignored'").fetchall()
    cameras = connection.execute("""
        SELECT model, (SELECT TRIM(json_extract(metadata_json, '$.camera_make')) FROM assets WHERE meta_camera_model = model LIMIT 1)
        FROM (SELECT DISTINCT meta_camera_model AS model FROM assets WHERE meta_camera_model > '')""").fetchall()
    lenses = connection.execute("SELECT DISTINCT meta_lens_model FROM assets WHERE meta_lens_model > ''").fetchall()
    places: dict[str, str] = {}
    for city_en, city_zh, admin, locality, code in connection.execute(
            "SELECT DISTINCT city_en, city_zh, admin1, locality, country_code FROM asset_locations"):
        for name in (*search_index.city_names(city_en, city_zh), admin, locality, *search_index.country_names(code)):
            if name and len(name) > 1:
                places.setdefault(name, "")
                if city_en and name in search_index.city_names(None, city_zh):
                    places[name] = city_en
    # A tag of the user's own may have a Chinese name for one in English.
    tags = {name: "" for name, in connection.execute("SELECT DISTINCT tag FROM asset_tags")}
    tags |= search_index.scene_words() | {alias: tag for alias, tag in connection.execute("SELECT alias, tag FROM tag_aliases") if tag.isascii()}

    def is_word(word: str) -> bool:
        return connection.execute("SELECT 1 FROM search_index WHERE search_index MATCH ? LIMIT 1",
                                  (f'{{tag caption}} : "{word.replace(chr(34), " ")}"',)).fetchone() is not None

    def stems(wanted: Iterable[str]) -> dict[str, str]:
        small = [file_names.folded(name) for name in wanted]  # with its accents in one piece, or not
        ways = {*small, *(unicodedata.normalize("NFD", name) for name in small)}
        return {file_names.folded(stem): stem for stem, in connection.execute(
            "SELECT DISTINCT stem FROM assets WHERE lower(stem) IN (SELECT value FROM json_each(?))", (json.dumps(sorted(ways)),))}

    def files(paths: Iterable[str]) -> set[str]:
        return file_names.files_there(connection, paths)

    def on_disk(path: str) -> bool:
        photos, given = file_names.in_folder(path)
        return connection.execute(f"SELECT EXISTS ({photos})", given).fetchone()[0] == 1

    return Vocabulary([(row[0].strip(), row[1]) for row in people], [(row[0], row[1] or "") for row in cameras],
                      [row[0] for row in lenses], places, tags, is_word, search_index.sight, stems, files, on_disk)
