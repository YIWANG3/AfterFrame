"""Scores the search box against questions made from a real library, one
version of the code beside another. Started by hand, only ever on this
computer; see README.md."""
from __future__ import annotations

import argparse
import contextlib
import datetime
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from evaluate import evaluate, load_run, pack, save_run, table  # noqa: E402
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
KEPT_RUNS = 20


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
    digest = hashlib.sha1()
    for path in sorted((checkout / SOURCE).rglob("*")):  # the data too: words and names decide answers
        if path.is_file() and path.suffix != ".pyc":
            digest.update(f"{path.relative_to(checkout)}\0".encode() + path.read_bytes())
    return digest.hexdigest()


def describe(checkout: Path, name: str) -> dict:
    return {
        "name": name, "path": str(checkout), "commit": git(checkout, "rev-parse", "--short", "HEAD"),
        "branch": git(checkout, "branch", "--show-current"), "dirty": bool(git(checkout, "status", "--porcelain", "--", "services/sidecar")),
    }


class Version:
    """One checkout's code on its own copy of the catalog."""

    def __init__(self, checkout: Path, python: str, work: Path, number: int, model: Path) -> None:
        self.checkout, self.python, self.work, self.number, self.model = checkout, python, work, number, model
        self.database = work / f"version{number}.afcatalog" / "catalog.sqlite3"
        self.half = work / f"version{number}-half.afcatalog" / "catalog.sqlite3"

    def ask(self, action: str, queries: list[str] = (), part: int = 0, database: Path | None = None):  # type: ignore[assignment]
        if action != "prepare" and not queries:
            return []
        name = f"version{self.number}-{action}{part}{'-half' if database else ''}"
        job, answer = self.work / f"{name}.json", self.work / f"{name}-answer.json"
        job.write_text(json.dumps({"database": str(database or self.database), "photos": str(self.work / "photos.json"), "queries": list(queries),
                                   "answer": str(answer)}))
        # Their directories are left as they were: no __pycache__.
        environment = {**os.environ, "PYTHONPATH": str(self.checkout / SOURCE), "PYTHONDONTWRITEBYTECODE": "1", "AFTERFRAME_SEMANTIC_DIR": str(self.model)}
        result = subprocess.run([self.python, str(HERE / "worker.py"), action, str(job)], env=environment, cwd=self.work, capture_output=True, text=True)
        if result.returncode:
            raise Problem(f"{self.checkout} 的代码运行失败（{action}）：\n{result.stderr.strip()[-2000:]}")
        return json.loads(answer.read_text())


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
        answers = pool.map(lambda batch: batch[0].ask("text", batch[1], batch[2]), batches)
        for (version, asked, _), answer in zip(batches, answers, strict=True):
            found[version.number].update(zip(asked, answer, strict=True))
    return found


def forget(database: Path, library: Library) -> None:
    """Takes the notes off every other photo, as if nobody had made any yet."""
    with contextlib.closing(sqlite3.connect(database)) as db, db:
        db.execute("CREATE TEMP TABLE forgotten (asset_id TEXT PRIMARY KEY)")
        db.executemany("INSERT INTO forgotten VALUES (?)", (
            (asset_id,) for asset_id in (library.photos[number].asset_id for number in library.annotated)
            if hashlib.sha1(asset_id.encode()).digest()[0] % 2))
        for what in ("asset_ai_annotations WHERE", "asset_tags WHERE", "asset_locations WHERE source = 'ai' AND"):
            db.execute(f"DELETE FROM {what} asset_id IN (SELECT asset_id FROM forgotten)")


def split_up(version: Version, action: str, queries: list[str], database: Path | None = None) -> list:
    """Asks with the model, in as many processes as the computer can take."""
    parts = [queries[at::PICTURE_WORKERS] for at in range(PICTURE_WORKERS)]
    with ThreadPoolExecutor(PICTURE_WORKERS) as pool:
        return list(zip(parts, pool.map(lambda part: version.ask(action, part[1], part[0], database), enumerate(parts)), strict=True))


def look_for(version: Version, queries: list[str]) -> dict:
    """What the picture search answers, by query."""
    return {query: found for part, answer in split_up(version, "visual", queries) if part for query, found in zip(part, answer["found"], strict=True)}


def look_up(version: Version, queries: list[str], database: Path | None = None) -> dict:
    """What the search box answers, by query."""
    return {query: found for part, answer in split_up(version, "whole", queries, database) for query, found in zip(part, answer, strict=True)}


def timed_sample(questions: list) -> list[tuple[str, str]]:
    found = []
    for category in dict.fromkeys(question.category for question in questions if question.category not in VISUAL_KEYS | BOX_KEYS):
        found += [(category, question.text) for question in questions if question.category == category][:TIMED]
    return found


def work_directory(data: Path) -> Path:
    """Copies of the catalog live here, for as long as a run takes."""
    work = data / "work"
    owner, made_here = work / "pid", work / ".search-eval"
    if owner.exists():
        try:
            os.kill(int(owner.read_text()), 0)
        except (ProcessLookupError, ValueError):
            pass
        else:
            raise Problem(f"另一次评测还在跑（进程 {owner.read_text()}）。等它结束，或先停掉它。")
    if work.exists():
        if not made_here.exists():
            raise Problem(f"{work} 不是评测建的，评测要在这里放图库副本。请把它移走，或用 --data 换一个目录。")
        shutil.rmtree(work)
    work.mkdir(mode=0o700)
    made_here.touch()
    owner.write_text(str(os.getpid()))
    return work


def run(options: argparse.Namespace, data: Path) -> dict:
    database = options.catalog / "catalog.sqlite3"
    if not database.is_file():
        raise Problem(f"这里没有图库：{options.catalog}\n请用 --catalog 指定 .afcatalog 文件夹。")
    for checkout in options.checkouts:
        if not (checkout / SOURCE / "media_workspace").is_dir():
            raise Problem(f"这里没有 sidecar 代码：{checkout / SOURCE}")
        if not (checkout / SOURCE / "media_workspace" / "find.py").is_file():
            raise Problem(f"{checkout} 的代码比统一搜索（find.py）早，这个评测问不了它。")
    need = 5 * database.stat().st_size + 300_000_000
    if (free := shutil.disk_usage(data).free) < need:
        raise Problem(f"磁盘只剩 {free / 1e9:.1f} GB，评测需要约 {need / 1e9:.1f} GB 临时空间。")
    python, pictures = find_python(options.python)
    remarks = []
    if missing := [name for name in ("vision_model.onnx", "text_model.onnx", "tokenizer.json") if not (options.model / name).is_file()]:
        remarks.append(f"没有算按画面找的分：{options.model} 里没有 {'、'.join(missing)}。用 --model 指定模型的文件夹。")
    elif not pictures:
        remarks.append(f"没有算按画面找的分：{python} 没有 onnxruntime 和 tokenizers。用 --python 换一个。")
    pictures = pictures and not missing

    names = ["旧版", "新版"] if len(options.checkouts) == 2 else ["当前版"]
    started = time.monotonic()

    def say(text: str) -> None:
        print(f"[{time.monotonic() - started:5.1f} 秒] {text}", flush=True)

    print(f"图库　{options.catalog}（只读）")
    for name, checkout in zip(names, options.checkouts, strict=True):
        print(f"{name}　{checkout}")
    print(f"Python　{python}\n")
    work = work_directory(data)
    try:
        say("复制图库")
        source = work / "source.sqlite3"
        snapshot(database, source)
        versions = [Version(checkout, python, work, number, options.model) for number, checkout in enumerate(options.checkouts)]
        for version in versions:
            clone(source, version.database)
        digests = [source_digest(version.checkout) for version in versions]
        described = [describe(version.checkout, name) for version, name in zip(versions, names, strict=True)]

        say("出题，同时让各版本打开自己的副本")
        with ThreadPoolExecutor(4) as pool:
            opened = [pool.submit(version.ask, "prepare") for version in versions]
            library = Library(source)
            translated, by_hand = written(data / "sentences.json"), hand_questions(written(data / "queries.json"))

            def made() -> list:
                return Maker(library).questions() + (visual_questions(library, translated) if pictures else [])

            questions = others(made, options.others) if options.others else made()
            questions += [question for question in by_hand if pictures or question.category == "hand"]
            (work / "photos.json").write_text(json.dumps([photo.asset_id for photo in library.photos]))
            prepared = [future.result() for future in opened]
        for name, state in zip(names, prepared, strict=True):
            if state.get("left"):
                remarks.append(f"{name}的文字索引还有 {state['left']} 张没有建好，搜不到这些照片。")

        for name, state in zip(names, prepared, strict=True):
            if pictures and state["pictured"] < 0.95 * state["picturable"]:
                remarks.append(f"{name}只有 {state['pictured']} / {state['picturable']} 张照片建好了画面索引，画面和搜索框的分会偏低。")
        if pictures and not all(state["pictured"] for state in prepared):
            # Without a vector nothing is ever found, which is no right answer.
            pictures = False
            questions = [question for question in questions if question.category not in VISUAL_KEYS | BOX_KEYS]
            remarks.append("没有算画面和搜索框的分：图库里没有画面索引。先在 App 里建好。")

        text = list(dict.fromkeys(question.text for question in questions if question.category not in VISUAL_KEYS | BOX_KEYS | {"hand"}))
        visual = list(dict.fromkeys(question.text for question in questions if question.category in VISUAL_KEYS))
        say(f"文字搜索：{len(questions)} 道题，{len(text)} 个不同的词")
        for version, found in zip(described, search_all(versions, text), strict=True):
            version["text"] = found

        # The same code on the same catalog finds the same photos.
        same = len(set(digests)) < len(digests)
        for number, version in enumerate(versions):
            if number and same:
                described[number]["visual"] = described[0]["visual"]
                continue
            if visual:
                say(f"按画面找：{len(visual)} 个描述（{'两版代码相同，只跑一次' if same else names[number]}）")
            described[number]["visual"] = look_for(version, visual) if visual else {}

        own = [question.text for question in questions if question.category == "hand"]
        box = [question.text for question in questions if question.category in BOX_KEYS]
        for version, about, name in zip(versions, described, names, strict=True):
            say(f"完整搜索框：{len(own) + len(box)} 个查询（{name}）")
            about["hand"] = look_up(version, own)
            about["box"] = {}
            if box:
                clone(source, version.half)
                forget(version.half, library)
                version.ask("prepare", database=version.half)
                about["box"] = look_up(version, box, version.half)

        say("计时（一次只跑一个）")
        timed = timed_sample(questions)
        for version, about, state in zip(versions, described, prepared, strict=True):
            about["times"] = version.ask("timing", [query for _, query in timed])
            about["prepared"] = state
            if version.number and same:
                about["loading"], about["pictureTimes"] = described[0]["loading"], described[0]["pictureTimes"]
                continue
            pictures_found = version.ask("visual", visual[:TIMED_PICTURES], 9) or {"found": [], "loading": None}
            about["loading"], about["pictureTimes"] = pictures_found["loading"], [answer["ms"] for answer in pictures_found["found"] if "ms" in answer]
        for version, name, digest in zip(versions, names, digests, strict=True):
            if source_digest(version.checkout) != digest:
                remarks.append(f"评测期间{name}的代码被改过，这次的结果可能混了两份代码。")
        for about, name in zip(described, names, strict=True):
            errors = [answer["error"] for kind in ("text", "hand", "visual", "box") for answer in about[kind].values() if isinstance(answer, dict) and "error" in answer]
            if errors:
                remarks.append(f"{name}有 {len(errors)} 个查询报错，按没找到算。第一个：{errors[0]}")
        result = {
            "made": datetime.datetime.now().isoformat(timespec="seconds"), "catalog": str(options.catalog), "sameVisual": same, "remarks": remarks,
            "photos": [[photo.asset_id, photo.stem, photo.caption, photo.taken, photo.place, photo.preview] for photo in library.photos],
            "notes": sorted(library.annotated), "questions": [pack(question) for question in questions], "timed": timed, "versions": described,
        }
        path = data / "runs" / f"{result['made'].replace(':', '')}.json.gz"
        save_run(path, result)
        for old in sorted((data / "runs").glob("*.json.gz"))[:-KEPT_RUNS]:
            old.unlink()
        say("完成")
        return result
    finally:
        if options.keep:
            (work / "pid").unlink()
            print(f"副本留在 {work}")
        else:
            shutil.rmtree(work)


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
    parser.add_argument("--others", type=int, nargs="?", const=1, metavar="第几批", help="换一批题：平时调规则用不到的，看分数是不是只对常用的那批题好。每一批都和前面的不重复")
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
            saved = sorted((data / "runs").glob("*.json.gz"))
            if not saved:
                raise Problem("还没有跑过评测。先运行 npm run eval:search。")
            result = load_run(saved[-1])
        else:
            result = run(settings(data, arguments), data)
        scored = evaluate(result, labels.load())
        # Opens by itself too, but only serve() can take marks.
        (data / "report.html").write_text(page(scored), encoding="utf-8")
        print("\n" + table(scored))
        for remark in result["remarks"]:
            print(f"注意：{remark}")
        if arguments.no_serve:
            print(f"\n报告：{data / 'report.html'}")
            return 0
        catalog = Path(result["catalog"])
        server = make_server(result["photos"], catalog, labels, lambda: page(evaluate(result, labels.load())), arguments.port)
        serve(server, browser=not arguments.no_browser)
        return 0
    except (Problem, SnapshotError) as problem:
        print(f"\n{problem}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
