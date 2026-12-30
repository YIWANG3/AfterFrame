"""From what each version found to what the report shows. A saved run is
scored again whenever somebody marks photos, without searching again."""
from __future__ import annotations

import gzip
import json
import os
import tempfile
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

from questions import BOX, BOX_KEYS, HAND, NAMES, NOTHING, SENTENCES, TEXT, VISUAL, VISUAL_KEYS, Question, apply_labels
from score import (
    FIRST,
    MEASURES,
    Score,
    as_dict,
    change,
    gained,
    mean,
    percentile,
    score_absent,
    score_original,
    score_text,
    score_visual,
    summary,
)

MISSED = 12  # of the photos a version missed, or found wrongly further down
# What there are photos of. How often it says so when there are none is its own
# line: a mean of both hides one behind the other.
WORDS, PICTURES, BOXES = ([key for key, *_ in group if key not in NOTHING] for group in (TEXT, VISUAL, BOX))


OWN = {key for key, *_ in HAND}


class Index:
    """The part of a Library that marks are looked up in."""

    def __init__(self, photos: list) -> None:
        self.index = {photo[0]: number for number, photo in enumerate(photos)}


def save_run(directory: Path, run: dict) -> Path:
    """All of it or nothing, and never over another, of the same second."""
    directory.mkdir(parents=True, exist_ok=True)
    handle, part = tempfile.mkstemp(dir=directory, prefix=".", suffix=".part")
    try:
        with open(handle, "wb") as file, gzip.open(file, "wt", encoding="utf-8", compresslevel=5) as packed:
            json.dump(run, packed, ensure_ascii=False, separators=(",", ":"))
        name, number = run["made"].replace(":", ""), 1
        while True:
            path = directory / f"{name}{f'-{number}' if number > 1 else ''}.json.gz"
            try:
                os.link(part, path)  # unlike a rename, never in the place of one that is there
                return path
            except FileExistsError:
                number += 1
    finally:
        os.unlink(part)


def last_run(directory: Path) -> Path | None:
    return max(directory.glob("*.json.gz"), key=lambda path: path.stat().st_mtime_ns, default=None)


def load_run(path: Path) -> dict:
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return json.load(file)


class Incomplete(Exception):
    """A saved run of which something is missing."""


def _kind(category: str) -> str:
    """Which answers a category's are among: a question of the user's own may
    be one that was made, too."""
    return "visual" if category in VISUAL_KEYS else "box" if category in BOX_KEYS else "hand" if category == "hand" else "text"


def _is_answer(answer: object, photos: int, words: bool = False) -> bool:
    """One that _score() can tell what to make of: of so many photos, each of
    them once. -1 is one that nobody knows (worker.py), as often as it comes.
    A question that failed has an answer too: it says so. By words alone
    (`words`) it is the photos and nothing else."""
    found = answer
    if isinstance(answer, dict):
        if "error" in answer:
            return True
        found, strong = answer.get("photos"), answer.get("strong")
        if words or not isinstance(found, list) or type(strong) is not int or not 0 <= strong <= len(found):
            return False
    if not isinstance(found, list) or not all(type(photo) is int and -1 <= photo < photos for photo in found):
        return False
    known = [photo for photo in found if photo >= 0]
    return len(set(known)) == len(known)


def _check(run: dict) -> None:
    """Every version answered every question. (Where the pictures were not
    searched there are no questions of them.) By words alone (`words`) one may
    not have been asked, or have failed to answer: only_seen() knows what to
    make of that. But what it did answer are photos."""
    versions = run["versions"]
    asked: dict[str, set[str]] = defaultdict(set)
    for question in run["questions"]:
        asked[_kind(question["category"])].add(question["text"])
    kinds = ("text", "hand", "visual", "box")
    if not versions or not all(isinstance(version.get(kind), dict) for version in versions for kind in (*kinds, "words")) or any(
            version[kind].keys() != asked[kind] or not all(_is_answer(answer, len(run["photos"])) for answer in version[kind].values()) for kind in kinds for version in versions) or not all(
            _is_answer(answer, len(run["photos"]), words=True) for version in versions for answer in version["words"].values()):
        raise Incomplete(f"{run['made']} 的记录不完整，算不了分。请重跑 npm run eval:search。")


def pack(question: Question) -> dict:
    """`judged` is all photos (None), only the marked ones, or those with notes."""
    judged = None if question.judged is None else "notes" if question.judged else "marks"
    return {"category": question.category, "text": question.text, "must": sorted(question.must), "right": sorted(question.right),
            "nothing": question.nothing, "judged": judged}


def unpack(item: dict, notes: set[int]) -> Question:
    judged = {None: None, "notes": notes, "marks": set()}[item["judged"]]
    return Question(item["category"], item["text"], set(item["must"]), set(item["right"]), item["nothing"], judged)


def only_seen(question: Question, bare: set[int], worded: Iterable[dict | list | None]) -> set[int] | None:
    """The right photos that only their look can find: their notes were taken
    away (`bare`), and by words alone no version finds them (`worded`). Who is
    in a photo, where and when it was taken is known without notes too. None:
    nobody knows, as one version could not be asked by words alone."""
    found = question.right & bare
    for words in worded if found else ():
        if not isinstance(words, list):
            return None
        found -= set(words)
    return found


def _score(question: Question, answer: dict | list, unnoted: set[int] = frozenset()) -> tuple[Score, list[int], list[int]]:
    """An answer: {"photos": [...], "strong": n} where only the first n are
    shown, a list where all are, {"error": ...} where there is none. With its
    score the photos shown, and those behind "show more"."""
    if isinstance(answer, dict):
        if "error" in answer:  # nor is it the right answer that there is nothing
            missed = 0.0 if question.right and question.judged != set() else None
            return Score(missed, None, missed, 0.0 if question.nothing else missed, 0), [], []
        found, strong = answer["photos"], answer["strong"]
        if question.nothing:
            score = score_absent(strong)
        elif question.category in SENTENCES:
            score = score_original(found, strong, question.must, unnoted)
        else:
            score = score_visual(found, strong, question.must, question.right, question.judged or set(), unnoted)
        return score, found[:strong], found[strong:]
    return score_text(answer, question.must, question.right, nothing=question.nothing, judged=question.judged), answer, []


def _mark(question: Question, photo: int) -> int:
    """2 must be found, 1 is right too, 0 is wrong, -1 nobody knows."""
    if photo in question.must:
        return 2
    if photo in question.right:
        return 1
    if question.category in SENTENCES:
        return -1
    return -1 if question.judged is not None and photo not in question.judged else 0


def _times(run: dict, version: int) -> dict:
    """Of the queries that were answered: how long half of them took, and all
    but one in twenty."""
    by_category = defaultdict(list)
    for (category, _), took in zip(run["timed"], run["versions"][version]["times"], strict=True):
        if took is not None:
            by_category[category].append(took)
    every = [took for times in by_category.values() for took in times]
    visual = [took for took in run["versions"][version]["pictureTimes"] if took is not None]
    return {
        "all": [percentile(every, 0.5), percentile(every, 0.95), len(every)],
        "visual": [percentile(visual, 0.5), percentile(visual, 0.95), len(visual)] if visual else None,
        "categories": {key: [percentile(times, 0.5), percentile(times, 0.95)] for key, times in by_category.items()},
    }


def evaluate(run: dict, labels: dict[str, dict[str, bool]]) -> dict:
    """What the report shows. Photos are numbers, their place in run["photos"]."""
    _check(run)
    notes = set(run["notes"])
    questions = [unpack(item, notes) for item in run["questions"]]
    marked = sum(question.category not in OWN and question.marked_as in labels for question in questions)
    denied = sum(question.nothing for question in questions)
    apply_labels(questions, labels, Index(run["photos"]))
    denied -= sum(question.nothing for question in questions)
    versions = run["versions"]
    bare = set(run["bare"])
    shown: set[int] = set()
    scores: dict[str, list[list[Score]]] = defaultdict(lambda: [[] for _ in versions])
    changes: dict[str, dict[str, int]] = defaultdict(lambda: dict.fromkeys(("better", "worse", "same", "unknown"), 0))
    rows, untold = [], 0
    for question in questions:
        row: dict = {"c": question.category, "t": question.text, "must": len(question.must), "right": len(question.right),
                     "nothing": question.nothing, "versions": [], "marks": question.marked_as}
        own = []
        unnoted = only_seen(question, bare, [version["words"].get(question.text) for version in versions]) if question.category in BOX_KEYS else set()
        untold += unnoted is None
        for number, version in enumerate(versions):
            answer = version[_kind(question.category)][question.text]
            score, found, weaker = _score(question, answer, unnoted or set())
            own.append(score)
            scores[question.category][number].append(score)
            first, more = ([[photo, _mark(question, photo)] for photo in photos[:FIRST] if photo >= 0] for photos in (found, weaker))
            listed, offered = set(found), set(weaker)
            missed = sorted(question.must - listed - offered)
            wrong = [photo for photo in found[FIRST:] if photo >= 0 and _mark(question, photo) == 0]
            row["versions"].append({
                **as_dict(score), "found": first, "weaker": [len(weaker), more], "missed": [len(missed), missed[:MISSED]], "wrong": [len(wrong), wrong[:MISSED]],
                **({key: answer[key] for key in ("error", "pictures") if key in answer} if isinstance(answer, dict) else {})})
            shown.update(photo for photo, _ in (*first, *more))
            shown.update(missed[:MISSED])
            shown.update(wrong[:MISSED])
        if len(own) == 2:
            row["change"] = change(*own)
            changes[question.category][row["change"]] += 1
        rows.append(row)
    categories = [
        {"key": key, "name": NAMES[key], "versions": [summary(found) for found in scores[key]], "changes": changes[key],
         "gained": gained(tuple(scores[key])) if len(versions) == 2 else None}
        for key in NAMES if key in scores
    ]

    # Every category counts the same: the one with the most questions is only
    # the one that was easiest to ask.
    def average(keys: list[str]) -> list[dict]:
        return [{name: mean(category["versions"][number][name] for category in categories if category["key"] in keys)
                 for name in MEASURES} for number in range(len(versions))]

    remarks = [*run["remarks"], *([f"有 {marked} 道自动出的题按你的标注改了答案，和没有标注时的分数不能直接比。"] if marked else []),
               *([f"其中 {denied} 道“应该没有结果”的题，图库里其实有，不再算分。"] if denied else []),
               *([f"有 {untold} 道搜索框的题，关掉画面再搜时有一版没搜成，不知道哪些照片光靠词就能找到，两版都不算进“无说明”。"] if untold else [])]
    return {
        "made": run["made"], "catalog": run["catalog"], "photoCount": len(run["photos"]), "notes": remarks,
        "versions": [{key: version[key] for key in ("name", "path", "branch", "commit", "dirty", "digest", "prepared", "loading")} | {"times": _times(run, number)}
                     for number, version in enumerate(versions)],
        "overall": average(WORDS), "pictures": average(PICTURES), "box": average(BOXES), "categories": categories, "questions": rows,
        "labels": {key: {str(number): ok for asset_id, ok in marks.items() if (number := _number(run, asset_id)) is not None}
                   for key, marks in labels.items()},
        "photos": {photo: run["photos"][photo][1:] for photo in sorted(shown)},
    }


def _number(run: dict, asset_id: str) -> int | None:
    if "_numbers" not in run:
        run["_numbers"] = Index(run["photos"]).index
    return run["_numbers"].get(asset_id)


COLUMNS = ("查全", "查准", "前 20 名", "第一个", "得分", "落空", "被挡住", "无说明", "有答案")  # of MEASURES


def table(result: dict) -> str:
    """The summary for the terminal."""
    two = len(result["versions"]) == 2

    def cell(category: dict, name: str) -> str:
        values = [version[name] for version in category["versions"]]
        return " → ".join("  ·" if value is None else f"{100 * value:3.0f}" for value in values)

    lines = [["类别", "题数", *COLUMNS, *(["变好", "变差", "得分差"] if two else [])]]
    for category in result["categories"]:
        first = category["versions"][0]
        count = str(first["questions"]) + ("" if first["scored"] == first["questions"] else f"（已标 {first['scored']}）")
        by = category["gained"]
        lines.append([category["name"], count, *(cell(category, name) for name in MEASURES),
                      *([str(category["changes"]["better"]), str(category["changes"]["worse"]), f"{100 * by[0]:+.1f} ± {100 * by[1]:.1f}" if by else ""] if two else [])])
    for title, key in (("文字题平均", "overall"), ("画面题平均", "pictures"), ("搜索框平均", "box")):
        everything = {"versions": result[key]}
        lines.append([title, "", *(cell(everything, name) for name in MEASURES), *(["", "", ""] if two else [])])
    return in_columns(lines)


def in_columns(lines: list[list[str]]) -> str:
    widths = [max(_width(line[column]) for line in lines) for column in range(len(lines[0]))]
    return "\n".join("  ".join(value + " " * (width - _width(value)) for value, width in zip(line, widths, strict=True)).rstrip() for line in lines)


def _width(text: str) -> int:
    return sum(2 if ord(char) > 0x2E7F else 1 for char in text)
