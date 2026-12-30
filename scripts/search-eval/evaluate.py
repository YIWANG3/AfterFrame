"""From what each version found to what the report shows. A saved run is
scored again whenever somebody marks photos, without searching again."""
from __future__ import annotations

import gzip
import json
from collections import defaultdict
from pathlib import Path

from questions import BOX, BOX_KEYS, NAMES, SENTENCES, TEXT, VISUAL, VISUAL_KEYS, Question, apply_labels
from score import (
    FIRST,
    MEASURES,
    Score,
    as_dict,
    change,
    mean,
    percentile,
    score_absent,
    score_original,
    score_text,
    score_visual,
    summary,
)

MISSED = 12  # of the photos a version missed, or found wrongly further down
WORDS, PICTURES, BOXES = ([key for key, *_ in group] for group in (TEXT, VISUAL, BOX))


class Index:
    """The part of a Library that marks are looked up in."""

    def __init__(self, photos: list) -> None:
        self.index = {photo[0]: number for number, photo in enumerate(photos)}


def save_run(path: Path, run: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8", compresslevel=5) as file:
        json.dump(run, file, ensure_ascii=False, separators=(",", ":"))


def load_run(path: Path) -> dict:
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return json.load(file)


def pack(question: Question) -> dict:
    """`judged` is all photos (None), only the marked ones, or those with notes."""
    judged = None if question.judged is None else "notes" if question.judged else "marks"
    return {"category": question.category, "text": question.text, "must": sorted(question.must), "right": sorted(question.right),
            "nothing": question.nothing, "judged": judged}


def unpack(item: dict, notes: set[int]) -> Question:
    judged = {None: None, "notes": notes, "marks": set()}[item["judged"]]
    return Question(item["category"], item["text"], set(item["must"]), set(item["right"]), item["nothing"], judged)


def _score(question: Question, answer: dict) -> tuple[Score, list[int]]:
    """An answer: {"photos": [...], "strong": n} where only the first n are
    shown, a list where all are, {"error": ...} where there is none."""
    if isinstance(answer, dict):
        if "error" in answer:
            return Score(0.0, None, 0.0, None if question.judged == set() else 0.0, 0), []
        found = answer["photos"]
        if question.nothing:
            return score_absent(answer["strong"]), found[:answer["strong"]]
        if question.category in SENTENCES:
            return score_original(found[:answer["strong"]], question.must), found
        return score_visual(found, answer["strong"], question.must, question.right, question.judged or set()), found
    return score_text(answer, question.must, question.right, nothing=question.nothing, judged=question.judged), answer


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
    by_category = defaultdict(list)
    for (category, _), took in zip(run["timed"], run["versions"][version]["times"], strict=True):
        by_category[category].append(took)
    every = [took for times in by_category.values() for took in times]
    visual = run["versions"][version].get("pictureTimes", [])
    return {
        "all": [percentile(every, 0.5), percentile(every, 0.95), len(every)],
        "visual": [percentile(visual, 0.5), percentile(visual, 0.95), len(visual)] if visual else None,
        "categories": {key: [percentile(times, 0.5), percentile(times, 0.95)] for key, times in by_category.items()},
    }


def evaluate(run: dict, labels: dict[str, dict[str, bool]]) -> dict:
    notes = set(run["notes"])
    questions = [unpack(item, notes) for item in run["questions"]]
    apply_labels(questions, labels, Index(run["photos"]))
    versions = run["versions"]
    shown: set[int] = set()
    scores: dict[str, list[list[Score]]] = defaultdict(lambda: [[] for _ in versions])
    changes: dict[str, dict[str, int]] = defaultdict(lambda: dict.fromkeys(("better", "worse", "same", "unknown"), 0))
    rows = []
    for question in questions:
        picture = question.category in VISUAL_KEYS
        row: dict = {"c": question.category, "t": question.text, "must": len(question.must), "right": len(question.right),
                     "nothing": question.nothing, "versions": []}
        own = []
        for number, version in enumerate(versions):
            # A question of the user's own may be one that was made, too.
            kind = "visual" if picture else "box" if question.category in BOX_KEYS else "hand" if question.category == "hand" else "text"
            answer = version[kind].get(question.text)
            if answer is None:  # the pictures were not searched
                break
            score, found = _score(question, answer)
            own.append(score)
            scores[question.category][number].append(score)
            first = [[photo, _mark(question, photo)] for photo in found[:FIRST] if photo >= 0]
            listed = set(found)
            missed = [photo for photo in sorted(question.must) if photo not in listed]
            wrong = [photo for photo in found[FIRST:] if photo >= 0 and _mark(question, photo) == 0]
            row["versions"].append({
                **as_dict(score), "found": first, "missed": [len(missed), missed[:MISSED]], "wrong": [len(wrong), wrong[:MISSED]],
                **({"error": answer["error"]} if isinstance(answer, dict) and "error" in answer else {})})
            shown.update(photo for photo, _ in first)
            shown.update(missed[:MISSED])
            shown.update(wrong[:MISSED])
        if not own:
            continue
        if len(own) == 2:
            row["change"] = change(*own)
            changes[question.category][row["change"]] += 1
        rows.append(row)
    categories = [
        {"key": key, "name": NAMES[key], "versions": [summary(found) for found in scores[key]], "changes": changes[key]}
        for key in NAMES if key in scores
    ]
    # Every category counts the same: the one with the most questions is only
    # the one that was easiest to ask.
    def average(keys: list[str]) -> list[dict]:
        return [{name: mean(category["versions"][number][name] for category in categories if category["key"] in keys)
                 for name in MEASURES} for number in range(len(versions))]

    return {
        "made": run["made"], "catalog": run["catalog"], "photoCount": len(run["photos"]), "sameVisual": run["sameVisual"], "notes": run["remarks"],
        "versions": [{key: version[key] for key in ("name", "path", "branch", "commit", "dirty", "prepared")} | {"times": _times(run, number)}
                     for number, version in enumerate(versions)],
        "overall": average(WORDS), "pictures": average(PICTURES), "box": average(BOXES), "categories": categories, "questions": rows,
        "labels": {text: {str(number): ok for asset_id, ok in marks.items() if (number := _number(run, asset_id)) is not None}
                   for text, marks in labels.items()},
        "photos": {photo: run["photos"][photo][1:] for photo in sorted(shown)},
    }


def _number(run: dict, asset_id: str) -> int | None:
    if "_numbers" not in run:
        run["_numbers"] = Index(run["photos"]).index
    return run["_numbers"].get(asset_id)


def table(result: dict) -> str:
    """The summary for the terminal."""
    two = len(result["versions"]) == 2

    def cell(category: dict, name: str) -> str:
        values = [version[name] for version in category["versions"]]
        return " → ".join("  ·" if value is None else f"{100 * value:3.0f}" for value in values)

    lines = [["类别", "题数", "查全", "查准", "前 20 名", "得分", "落空", "被挡住", "有答案", *(["变好", "变差"] if two else [])]]
    for category in result["categories"]:
        first = category["versions"][0]
        count = str(first["questions"]) + ("" if first["scored"] == first["questions"] else f"（已标 {first['scored']}）")
        lines.append([category["name"], count, *(cell(category, name) for name in MEASURES),
                      *([str(category["changes"]["better"]), str(category["changes"]["worse"])] if two else [])])
    for title, key in (("文字题平均", "overall"), ("画面题平均", "pictures"), ("搜索框平均", "box")):
        everything = {"versions": result[key]}
        lines.append([title, "", *(cell(everything, name) for name in MEASURES), *(["", ""] if two else [])])
    widths = [max(_width(line[column]) for line in lines) for column in range(len(lines[0]))]
    return "\n".join("  ".join(value + " " * (width - _width(value)) for value, width in zip(line, widths, strict=True)).rstrip() for line in lines)


def _width(text: str) -> int:
    return sum(2 if ord(char) > 0x2E7F else 1 for char in text)
