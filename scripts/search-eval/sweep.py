"""Answers the questions about pictures with other numbers in find.py than its
own, side by side: how they were chosen, and what else was tried.

    python scripts/search-eval/sweep.py [--others 0,1] _SURE=0.6 _SURE=0.7 "_SURE=0.7 _LOOK=0.4"

One line for each, the first as it is. Uses what run.py was last told. The
numbers were set by the usual questions (0) and the first other batch (1);
later batches say how they do elsewhere, and are not for choosing."""
from __future__ import annotations

import argparse
import ast
import math
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from copies import work_directory  # noqa: E402
from evaluate import BOXES, PICTURES, _score, in_columns, only_seen  # noqa: E402
from questions import BOX_KEYS, NAMES, NOTHING, VISUAL_KEYS  # noqa: E402
from run import SOURCE, Problem, bench, data_directory, questions_for, settings  # noqa: E402
from score import Score, gained, mean  # noqa: E402

WORKERS = 6
SHOWN = (("total", "得分"), ("recall", "查全"), ("precision", "查准"), ("first", "前 20 名"), ("blank", "落空"))


def numbers(find: Path) -> dict[str, float]:
    """What there is to change: the numbers at the top of a find.py."""
    return {line.targets[0].id: line.value.value for line in ast.parse(find.read_text(encoding="utf-8")).body
            if isinstance(line, ast.Assign) and isinstance(line.targets[0], ast.Name) and isinstance(line.value, ast.Constant)
            and type(line.value.value) in (int, float)}


def read(change: str, own: dict[str, float]) -> dict[str, float]:
    """What to set, each a number of the kind that is there: a count is a
    whole one from 1, any other is at least 0."""
    found = {}
    for part in change.split():
        name, _, value = part.partition("=")
        if name not in own:
            raise Problem(f"find.py 里没有 {name}。可以换的有：{'、'.join(own)}")
        try:
            number = type(own[name])(value)
        except ValueError:
            number = math.nan
        if not math.isfinite(number) or number < isinstance(own[name], int):
            raise Problem(f"{part} 不行：要写成 名字=数字，{name} 现在是 {own[name]}，" + ("只能是正整数" if isinstance(own[name], int) else "不能是负数"))
        found[name] = number
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description="画面检索的参数换一换，分数怎么变。")
    parser.add_argument("changes", nargs="*", metavar="名字=数字")
    parser.add_argument("--others", default="0,1", metavar="第几批,…")
    parser.add_argument("--each", action="store_true", help="每一类分开列")
    for name in ("--checkouts", "--catalog", "--python", "--model", "--data"):
        parser.add_argument(name, nargs="*" if name == "--checkouts" else None)
    options = parser.parse_args()
    options.keep = False
    changes = ["", *options.changes]
    started = time.monotonic()
    data = data_directory(options.data)
    settings(data, options)
    options.checkouts = options.checkouts[-1:]
    own = numbers(options.checkouts[0] / SOURCE / "media_workspace" / "find.py")
    tries = [read(change, own) for change in changes]
    with work_directory(data) as work:
        ready = bench(options, work, lambda text: print(f"[{time.monotonic() - started:5.1f} 秒] {text}", flush=True))
        if not ready.pictures:
            raise Problem("\n".join(ready.remarks))
        questions = [question for batch in map(int, options.others.split(",")) for question in questions_for(ready.library, data, batch, pictures=True)
                     if question.category in VISUAL_KEYS | BOX_KEYS]
        print(f"[{time.monotonic() - started:5.1f} 秒] {len(questions)} 道题，{len(changes)} 种", flush=True)
        # Each text is read once: with many numbers to try it is not the model
        # that takes the time.
        workers = min(WORKERS, max(3, (os.cpu_count() or 4) // 2))
        found = {copy: ready.versions[0].answers(copy, [question.text for question in questions if question.category in keys], tries=tries, workers=workers)
                 for copy, keys in (("bare", VISUAL_KEYS), ("half", BOX_KEYS))}
        words = ready.versions[0].by_words("half", [question.text for question in questions if question.category in BOX_KEYS])
    scores: list[dict[str, list[Score]]] = [defaultdict(list) for _ in tries]
    for question in questions:
        box = question.category in BOX_KEYS
        alone, answers = words.get(question.text), found["half" if box else "bare"].get(question.text)
        if answers is None:
            raise Problem(f"“{question.text}”没有搜成，请重跑")
        unnoted = only_seen(question, ready.bare, [alone]) if box else set()
        if unnoted is None:
            raise Problem(f"“{question.text}”关掉画面再搜时报错：{alone['error'] if alone else '没有答案'}")
        for number, answer in enumerate(answers):
            if "error" in answer:
                raise Problem(f"“{question.text}”报错：{answer['error']}")
            scores[number][question.category].append(_score(question, answer, unnoted)[0])
    print(f"[{time.monotonic() - started:5.1f} 秒] 完成\n")

    def lines(title: str, keys: list[str], nothing: str) -> None:
        asked = sum(len(scores[0][key]) for key in keys)
        table = [[f"{title}（{asked} 题）", *(name for _, name in SHOWN), "无说明", f"没有的不显示（{len(scores[0][nothing])} 题）", "得分差"]]
        for change, by in zip(changes, scores, strict=True):
            values = [mean(mean(getattr(score, name) for score in by[key]) for key in keys) for name in (*(name for name, _ in SHOWN), "unnoted")]
            values.append(mean(score.total for score in by[nothing]))
            better = gained(*((scores[0][key], by[key]) for key in keys))
            table.append([change or "现在的", *("·" if value is None else f"{100 * value:.1f}" for value in values), f"{100 * better[0]:+.2f} ± {100 * better[1]:.2f}" if better else ""])
        print(in_columns(table) + "\n")

    for title, keys, nothing in (("画面", PICTURES, "absent"), ("搜索框", BOXES, "box-absent")):
        lines(title, keys, nothing)
        if options.each:
            for key in keys:
                lines(NAMES[key], [key], nothing)
    assert NOTHING.isdisjoint({*PICTURES, *BOXES})
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Problem as problem:
        print(problem, file=sys.stderr)
        sys.exit(1)
