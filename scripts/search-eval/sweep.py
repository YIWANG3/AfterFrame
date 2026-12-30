"""Answers the questions about pictures with other numbers in find.py than its
own, side by side: how they were chosen, and what else was tried.

    python scripts/search-eval/sweep.py [--others 0,1] _SURE=0.6 _SURE=0.7 "_SURE=0.7 _LOOK=0.4"

One line for each, the first as it is. Uses what run.py was last told. The
numbers were set by the usual questions (0) and the first other batch (1);
later batches say how they do elsewhere, and are not for choosing."""
from __future__ import annotations

import argparse
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from copies import work_directory  # noqa: E402
from evaluate import BOXES, PICTURES, _score, in_columns  # noqa: E402
from questions import BOX_KEYS, NAMES, NOTHING, VISUAL_KEYS  # noqa: E402
from run import Problem, bench, data_directory, questions_for, settings  # noqa: E402
from score import Score, gained, mean  # noqa: E402

WORKERS = 6
SHOWN = (("total", "得分"), ("recall", "查全"), ("precision", "查准"), ("first", "前 20 名"), ("blank", "落空"))


def read(change: str) -> dict:
    return {name: float(value) for name, value in (part.split("=") for part in change.split())}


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
    try:
        tries = [read(change) for change in changes]
    except ValueError:
        parser.error("每一种写成 名字=数字，几个一起变就用空格隔开、整个加引号")
    started = time.monotonic()
    data = data_directory(options.data)
    settings(data, options)
    options.checkouts = options.checkouts[-1:]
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
    scores: list[dict[str, list[Score]]] = [defaultdict(list) for _ in tries]
    for question in questions:
        box = question.category in BOX_KEYS
        for number, answer in enumerate(found["half" if box else "bare"][question.text]):
            if "error" in answer:
                raise Problem(f"“{question.text}”报错：{answer['error']}")
            scores[number][question.category].append(_score(question, answer, ready.bare if box else frozenset())[0])
    print(f"[{time.monotonic() - started:5.1f} 秒] 完成\n")

    def lines(title: str, keys: list[str], nothing: str) -> None:
        asked = sum(len(scores[0][key]) for key in keys)
        table = [[f"{title}（{asked} 题）", *(name for _, name in SHOWN), "无说明", f"没有的不显示（{len(scores[0][nothing])} 题）", "得分差"]]
        for change, by in zip(changes, scores, strict=True):
            values = [mean(mean(getattr(score, name) for score in by[key]) for key in keys) for name in (*(name for name, _ in SHOWN), "unnoted")]
            values.append(mean(score.total for score in by[nothing]))
            better = gained([score for key in keys for score in scores[0][key]], [score for key in keys for score in by[key]])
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
