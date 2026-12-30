"""Scores the search box against questions made from a real library, one
version of the code beside another. Started by hand, only ever on this
computer; see README.md."""
from __future__ import annotations

import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from copies import digest, digest_of, half_of, leave_the_pictures, take_notes_off, work_directory  # noqa: E402
from evaluate import Incomplete, evaluate, last_run, load_run, pack, save_run, table  # noqa: E402
from library import Library  # noqa: E402
from questions import BOX_KEYS, VISUAL_KEYS, Maker, hand_questions, others, visual_questions  # noqa: E402
from serve import Labels, make_server, serve  # noqa: E402
from snapshot import SnapshotError, clone, snapshot  # noqa: E402

SOURCE = Path("services/sidecar/src")
MODEL = Path("~/Library/Application Support/afterframe/models/siglip2-base-patch16-224")
WORKERS = 4  # processes at once, for both versions together
BATCH = 180  # queries a process is started for
PICTURE_WORKERS = 3  # each runs the model on four threads
TIMED = 14  # queries of a category that are timed
TIMED_PICTURES = 30
PORT = 41790
MODEL_FILES = ("vision_model.onnx", "text_model.onnx", "tokenizer.json")


class Problem(Exception):
    """Something the user can put right; its text is all they see."""


def git(directory: Path, *arguments: str) -> str:
    result = subprocess.run(["git", "-C", str(directory), *arguments], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ""


def data_directory(given: str | None) -> Path:
    """The main working tree's data/search-eval: a linked one gets deleted."""
    if given:
        directory = Path(given).expanduser().resolve()
    else:
        common = git(HERE, "rev-parse", "--path-format=absolute", "--git-common-dir")
        if not common:
            raise Problem("找不到仓库的主工作树，请用 --data 指定存放题目和结果的目录。")
        directory = Path(common).parent / "data" / "search-eval"
    parent = next(path for path in (directory, *directory.parents) if path.exists())
    if git(parent, "rev-parse", "--is-inside-work-tree") == "true" and not git(parent, "check-ignore", str(directory / "x")):
        raise Problem(f"{directory} 没有被 git 忽略。题目和结果含私人数据，不能放在会被提交的地方。")
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    return directory


def find_python(given: str | None) -> tuple[str, bool]:
    """A Python with what the sidecar imports, and whether it has the picture
    search's packages too."""
    probe = "import sqlite3; sqlite3.connect(':memory:').execute('CREATE VIRTUAL TABLE t USING fts5(x)'); import PIL, numpy"
    full = probe + "; import onnxruntime, tokenizers"

    def works(python: str, code: str) -> bool:
        try:
            return subprocess.run([python, "-c", code], capture_output=True, timeout=60).returncode == 0
        except OSError:
            return False

    if given:
        python = str(Path(given).expanduser())
        if not works(python, probe):
            raise Problem(f"{python} 缺少 sidecar 的依赖（Pillow、numpy、带 FTS5 的 sqlite3）。")
        return python, works(python, full)
    trees = [Path(line.removeprefix("worktree ")) for line in git(HERE, "worktree", "list", "--porcelain").splitlines() if line.startswith("worktree ")]
    built = [tree / "services/sidecar/build/macos-venv/bin/python" for tree in trees]
    candidates = [sys.executable, *(str(python) for python in built if python.exists())]
    for code in (full, probe):
        for python in candidates:
            if works(python, code):
                return python, code is full
    raise Problem("没有找到带 sidecar 依赖的 Python。请用 --python 指定一个，例如某个打包工作树里的\n"
                  "  services/sidecar/build/macos-venv/bin/python")


def source_digest(checkout: Path) -> str:
    # The data too: words and names decide answers.
    return digest(checkout, (path for path in (checkout / SOURCE).rglob("*") if path.is_file() and path.suffix != ".pyc"))


def describe(checkout: Path, name: str) -> dict:
    return {
        "name": name, "path": str(checkout), "commit": git(checkout, "rev-parse", "--short", "HEAD"),
        "branch": git(checkout, "branch", "--show-current"), "dirty": bool(git(checkout, "status", "--porcelain", "--", "services/sidecar")),
        "digest": source_digest(checkout),
    }


class Version:
    """One checkout's code on its own copies of the catalog: with all that is
    known (`full`), with the notes of every other photo gone (`half`), and
    with the pictures alone (`bare`)."""

    def __init__(self, checkout: Path, python: str, work: Path, number: int, model: Path) -> None:
        self.checkout, self.python, self.work, self.number, self.model = checkout, python, work, number, model

    def database(self, copy: str = "full") -> Path:
        return self.work / f"version{self.number}-{copy}.afcatalog" / "catalog.sqlite3"

    def ask(self, action: str, copy: str = "full", part: int = 0, **job):  # type: ignore[no-untyped-def]
        path = self.work / f"version{self.number}-{copy}-{action}{part}.json"
        answer = path.with_suffix(".answer")
        path.write_text(json.dumps({"database": str(self.database(copy)), "photos": str(self.work / "photos.json"), "answer": str(answer), **job}))
        # Their directories are left as they were: no __pycache__.
        environment = {**os.environ, "PYTHONPATH": str(self.checkout / SOURCE), "PYTHONDONTWRITEBYTECODE": "1", "AFTERFRAME_SEMANTIC_DIR": str(self.model)}
        result = subprocess.run([self.python, str(HERE / "worker.py"), action, str(path)], env=environment, cwd=self.work, capture_output=True, text=True)
        if result.returncode:
            raise Problem(f"{self.checkout} 的代码运行失败（{action}）。它和现在的问法不兼容时也会这样，两版就不能比：\n{result.stderr.strip()[-2000:]}")
        return json.loads(answer.read_text())

    def answers(self, copy: str, queries: list[str], *, workers: int = PICTURE_WORKERS, **job) -> dict:  # type: ignore[no-untyped-def]
        """What the search box answers, by query, in as many processes as the
        computer can take with the model."""
        queries = list(dict.fromkeys(queries))
        parts = [part for at in range(workers) if (part := queries[at::workers])]
        with ThreadPoolExecutor(workers) as pool:
            found = pool.map(lambda part: self.ask("whole", copy, part[0], queries=part[1], **job), enumerate(parts))
            return {query: answer for part, answers in zip(parts, found, strict=True) for query, answer in zip(part, answers, strict=True)}

    def by_words(self, copy: str, queries: list[str]) -> dict:
        """What it finds without the pictures, by query."""
        queries = list(dict.fromkeys(queries))
        return dict(zip(queries, self.ask("text", copy, queries=queries), strict=True)) if queries else {}


def written(path: Path) -> list:
    """What somebody wrote for the evaluation, if they did."""
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    except ValueError as error:
        raise Problem(f"{path} 不是有效的 JSON：{error}") from error


def search_all(versions: list[Version], queries: list[str]) -> list[dict]:
    """What each version finds, by query. The slower one gets more of the
    processes as the other runs out of questions."""
    batches = [(version, queries[at:at + BATCH], at) for at in range(0, len(queries), BATCH) for version in versions]
    found: list[dict] = [{} for _ in versions]
    with ThreadPoolExecutor(WORKERS) as pool:
        answers = pool.map(lambda batch: batch[0].ask("text", part=batch[2], queries=batch[1]), batches)
        for (version, asked, _), answer in zip(batches, answers, strict=True):
            found[version.number].update(zip(asked, answer, strict=True))
    return found


def timed_sample(questions: list) -> list[tuple[str, str]]:
    found = []
    for category in dict.fromkeys(question.category for question in questions if question.category not in VISUAL_KEYS | BOX_KEYS):
        found += [(category, question.text) for question in questions if question.category == category][:TIMED]
    return found


@dataclass
class Bench:
    """Versions with their copies, ready to be asked."""

    library: Library
    versions: list[Version]
    described: list[dict]
    pictures: bool  # whether they can be asked about them
    bare: set[int]  # the photos without notes in the `half` copies
    model: str  # which files it is
    remarks: list[str] = field(default_factory=list)


def bench(options: argparse.Namespace, work: Path, say: Callable[[str], None]) -> Bench:
    database = options.catalog / "catalog.sqlite3"
    if not database.is_file():
        raise Problem(f"这里没有图库：{options.catalog}\n请用 --catalog 指定 .afcatalog 文件夹。")
    for checkout in options.checkouts:
        if not (checkout / SOURCE / "media_workspace").is_dir():
            raise Problem(f"这里没有 sidecar 代码：{checkout / SOURCE}")
        if not (checkout / SOURCE / "media_workspace" / "find.py").is_file():
            raise Problem(f"{checkout} 的代码比统一搜索（find.py）早，这个评测问不了它。")
    need = (2 + 3 * len(options.checkouts)) * database.stat().st_size + 300_000_000
    if (free := shutil.disk_usage(work).free) < need:
        raise Problem(f"磁盘只剩 {free / 1e9:.1f} GB，评测需要约 {need / 1e9:.1f} GB 临时空间。")
    python, packages = find_python(options.python)
    remarks, why = [], ""
    if missing := [name for name in MODEL_FILES if not (options.model / name).is_file()]:
        why = f"{options.model} 里没有 {'、'.join(missing)}。用 --model 指定模型的文件夹"
    elif not packages:
        why = f"{python} 没有 onnxruntime 和 tokenizers。用 --python 换一个"

    names = ["旧版", "新版"] if len(options.checkouts) == 2 else ["当前版"]
    print(f"图库　{options.catalog}（只读）")
    for name, checkout in zip(names, options.checkouts, strict=True):
        print(f"{name}　{checkout}")
    print(f"Python　{python}\n")

    say("复制图库，让各版本打开自己的副本")
    source = work / "source.sqlite3"
    snapshot(database, source)
    versions = [Version(checkout, python, work, number, options.model) for number, checkout in enumerate(options.checkouts)]
    for version in versions:
        clone(source, version.database())
    with ThreadPoolExecutor(6) as pool:
        opened = [pool.submit(version.ask, "prepare") for version in versions]
        described = [pool.submit(describe, version.checkout, name) for version, name in zip(versions, names, strict=True)]
        files = pool.submit(lambda: "" if why else digest(options.model, (options.model / name for name in MODEL_FILES)))
        library = Library(source)
        (work / "photos.json").write_text(json.dumps([photo.asset_id for photo in library.photos]))
        abouts = [future.result() for future in described]
        for about, future in zip(abouts, opened, strict=True):
            about["prepared"] = future.result()

        library.judge({about["prepared"]["model"] for about in abouts})
        # Without the model, or a vector, nothing is ever found: no right answer.
        for name, about in zip(names, abouts, strict=True):
            state = about["prepared"]
            if state["left"]:
                remarks.append(f"{name}的文字索引还有 {state['left']} 张没有建好，搜不到这些照片。")
            if not why and not state["ready"]:
                why = f"{name}认不出 {options.model} 里的模型（文件不全，或不是它要的版本）"
            elif not why and state["pictures"] != "used":
                why = "图库里没有它的画面索引。先在 App 里建好"
        if not why and not library.annotated:
            why = "没有一张有说明的照片，是各版用的模型都有画面向量的"
        if why:
            remarks.append(f"没有算画面和搜索框的分：{why}。")
        if library.unpictured:
            share = 100 * library.unpictured / (library.unpictured + len(library.annotated))
            remarks.append(f"有说明的照片里，{library.unpictured} 张（{share:.1f}%）没有画面向量，或向量是文件改动前的、别的模型的。它们不参加画面和搜索框的判分。")

        bare = half_of(library.photos[number].asset_id for number in library.annotated)
        if not why:
            def hide(version: Version, copy: str) -> None:
                clone(source, version.database(copy))
                if copy == "half":
                    take_notes_off(version.database(copy), bare)
                else:
                    leave_the_pictures(version.database(copy))
                version.ask("prepare", copy)

            say("再各备两份副本：一半照片没有说明的，和只剩画面的")
            for future in [pool.submit(hide, version, copy) for version in versions for copy in ("half", "bare")]:
                future.result()
        return Bench(library, versions, abouts, not why, {library.index[asset_id] for asset_id in bare}, files.result(), remarks)


def questions_for(library: Library, data: Path, batch: int, *, pictures: bool) -> list:
    translated = written(data / "sentences.json")

    def made() -> list:
        return Maker(library).questions() + (visual_questions(library, translated) if pictures else [])

    return others(made, batch) if batch else made()


def run(options: argparse.Namespace, data: Path) -> dict:
    started = time.monotonic()

    def say(text: str) -> None:
        print(f"[{time.monotonic() - started:5.1f} 秒] {text}", flush=True)

    with work_directory(data, keep=options.keep) as work:
        ready = bench(options, work, say)
        library, versions, described, remarks = ready.library, ready.versions, ready.described, ready.remarks
        questions = questions_for(library, data, options.others, pictures=ready.pictures)
        by_hand = hand_questions(written(data / "queries.json"))
        questions += [question for question in by_hand if ready.pictures or question.category == "hand"]

        text = list(dict.fromkeys(question.text for question in questions if question.category not in VISUAL_KEYS | BOX_KEYS | {"hand"}))
        visual, own, box = ([question.text for question in questions if question.category in keys] for keys in (VISUAL_KEYS, {"hand"}, BOX_KEYS))
        say(f"文字搜索：{len(questions)} 道题，{len(text)} 个不同的词")
        for about, found in zip(described, search_all(versions, text), strict=True):
            about["text"] = found
        for version, about in zip(versions, described, strict=True):
            say(f"完整搜索框：{len({*visual})} 个在没有标注的那份上，{len({*box})} 个在一半没有标注的那份上，{len(own)} 个手写的（{about['name']}）")
            for kind, copy, queries in (("visual", "bare", visual), ("box", "half", box), ("hand", "full", own)):
                about[kind] = version.answers(copy, queries) if ready.pictures else {}
            about["words"] = version.by_words("half", box)
            if own and not ready.pictures:
                about["hand"] = {query: found if isinstance(found, dict) else {"photos": found, "strong": len(found)}
                                 for query, found in zip(own, version.ask("text", part=1, queries=own), strict=True)}

        say("计时（一次只跑一个）")
        timed, seen = timed_sample(questions), list(dict.fromkeys(box))[:TIMED_PICTURES]
        for version, about in zip(versions, described, strict=True):
            asked = [query for _, query in timed]
            about["times"] = version.ask("timing", pictures=False, first=asked[:5], queries=asked)["times"]
            pictured = version.ask("timing", part=1, pictures=True, first=["a photo"], queries=seen) if seen else {"loading": None, "times": []}
            about["loading"], about["pictureTimes"] = pictured["loading"], pictured["times"]
        for version, about in zip(versions, described, strict=True):
            if source_digest(version.checkout) != about["digest"]:
                remarks.append(f"评测期间{about['name']}的代码被改过，这次的结果可能混了两份代码。")
            answers = [answer for kind in ("text", "hand", "visual", "box", "words") for answer in about[kind].values() if isinstance(answer, dict)]
            if errors := [answer["error"] for answer in answers if "error" in answer]:
                remarks.append(f"{about['name']}有 {len(errors)} 个查询报错，按没找到算。第一个：{errors[0]}")
            if unseen := sum(answer.get("pictures") == "unused" for kind in ("visual", "box") for answer in about[kind].values()):
                remarks.append(f"{about['name']}有 {unseen} 个描述没有拿去和画面比（认成了条件或名字），照它的回答算分。")
        packed = [pack(question) for question in questions]
        result = {
            "made": datetime.datetime.now().isoformat(timespec="seconds"), "catalog": str(options.catalog), "remarks": remarks, "batch": options.others,
            "photos": [[photo.asset_id, photo.stem, photo.caption, photo.taken, photo.place, photo.preview] for photo in library.photos],
            "notes": sorted(library.annotated), "bare": sorted(ready.bare), "questions": packed, "timed": timed, "versions": described,
            "from": {"questions": digest_of(packed), "model": ready.model, "evaluation": digest(HERE, [*HERE.glob("*.py"), *HERE.glob("*.json")])},
        }
        save_run(data / "runs", result)
        say("完成")
        return result


def page(result: dict) -> str:
    text = json.dumps(result, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return (HERE / "report.html").read_text(encoding="utf-8").replace("__RESULT__", text)


def settings(data: Path, arguments: argparse.Namespace) -> argparse.Namespace:
    """What was given now, else what was given last time."""
    path = data / "config.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    given = {key: value for key in ("checkouts", "catalog", "python", "model") if (value := getattr(arguments, key))}
    if "checkouts" in given:
        given["checkouts"] = [str(Path(checkout).expanduser().resolve()) for checkout in given["checkouts"]]
    chosen = {**saved, **given}
    if not chosen.get("catalog"):
        raise Problem("还不知道用哪个图库。第一次请加 --catalog 图库.afcatalog，之后会记住。")
    if chosen != saved:
        path.write_text(json.dumps(chosen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    arguments.checkouts = [Path(checkout) for checkout in chosen.get("checkouts") or [HERE.parents[1]]]
    arguments.catalog = Path(chosen["catalog"]).expanduser().resolve()
    arguments.python = chosen.get("python")
    arguments.model = Path(chosen.get("model") or MODEL).expanduser()
    return arguments


def main() -> int:
    parser = argparse.ArgumentParser(prog="npm run eval:search --", description="用真实图库给搜索打分，对比两版代码。只在本机跑，图库只读。")
    parser.add_argument("checkouts", nargs="*", help="被测的检出目录：一个，或“旧版 新版”两个。不写就用上次的")
    parser.add_argument("--catalog", help=".afcatalog 文件夹（会记住）")
    parser.add_argument("--python", help="带 sidecar 依赖的 Python（会记住；不写就自动找）")
    parser.add_argument("--model", help="画面模型的文件夹（会记住；不写就用 App 装的那个）")
    parser.add_argument("--data", help="题目、标注和结果放在哪里（默认主工作树的 data/search-eval）")
    parser.add_argument("--others", type=int, nargs="?", const=1, default=0, metavar="第几批", help="换一批题：平时调规则用不到的，看分数是不是只对常用的那批题好。每一批都和前面的不重复")
    parser.add_argument("--report", action="store_true", help="不重新搜，打开上一次的报告")
    parser.add_argument("--no-serve", action="store_true", help="只算分，不打开报告")
    parser.add_argument("--no-browser", action="store_true", help="不自动打开浏览器")
    parser.add_argument("--keep", action="store_true", help="留下图库副本，便于查问题")
    parser.add_argument("--port", type=int, default=PORT)
    arguments = parser.parse_args()
    if len(arguments.checkouts) > 2:
        parser.error("最多两个检出目录：旧版、新版")
    try:
        if sys.platform == "win32":  # where asking for a process (work_directory) is a Ctrl+C
            raise Problem("评测只能在 macOS 和 Linux 上跑。")
        data = data_directory(arguments.data)
        labels = Labels(data / "labels.json")
        if arguments.report:
            saved = last_run(data / "runs")
            if not saved:
                raise Problem("还没有跑过评测。先运行 npm run eval:search。")
            result = load_run(saved)
        else:
            result = run(settings(data, arguments), data)
        scored = evaluate(result, labels.load())
        # Opens by itself too, but only serve() can take marks.
        (data / "report.html").write_text(page(scored), encoding="utf-8")
        print("\n" + table(scored))
        print("\n" + "　".join((f"第 {result['batch']} 批题" if result["batch"] else "常用题", *(f"{name} {value}" for name, value in zip(("题目", "模型", "评测"), result["from"].values(), strict=True)))))
        for remark in result["remarks"]:
            print(f"注意：{remark}")
        if arguments.no_serve:
            print(f"\n报告：{data / 'report.html'}")
            return 0
        catalog = Path(result["catalog"])
        server = make_server(result["photos"], catalog, labels, lambda: page(evaluate(result, labels.load())), arguments.port)
        serve(server, browser=not arguments.no_browser)
        return 0
    except (Problem, SnapshotError, Incomplete) as problem:
        print(f"\n{problem}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
