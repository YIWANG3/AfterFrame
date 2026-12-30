"""Runs questions through one checkout's own sidecar code, on its own copy of
the catalog. Started by run.py with that checkout's source on PYTHONPATH; it
imports nothing else from this directory. Reads and answers JSON files.

    worker.py prepare JOB   open the copy as that version does, build its index
    worker.py text JOB      every photo each query finds by its words, in order
    worker.py whole JOB     what the search box answers, pictures and all
    worker.py timing JOB    how long the first page of each query takes
    worker.py visual JOB    what the pictures alone say"""
from __future__ import annotations

import contextlib
import json
import os
import sys
import time
from pathlib import Path

EVERYTHING = 1_000_000
PAGE = 180  # what the grid asks for first
WEAKER = 100  # of the pictures that are not shown


def prepare(job: dict, connection) -> dict:
    from media_workspace import semantic
    from media_workspace.db import search_index

    started = time.perf_counter()
    done = search_index.refresh(connection)
    took = 1000 * (time.perf_counter() - started)
    left = connection.execute("SELECT count(*) FROM search_dirty").fetchone()[0]
    seen = semantic.status(connection, counts=True)
    return {"photos": done, "left": left, "ms": took, "pictured": seen["indexed"], "picturable": seen["total"]}


def _numbers(job: dict) -> dict[str, int]:
    return {asset_id: number for number, asset_id in enumerate(json.loads(Path(job["photos"]).read_text()))}


def _searcher(connection, *, pictures: bool):
    """search(query, limit): the photos the gallery shows for a text, and the
    weaker matches it offers."""
    from media_workspace import find
    from media_workspace.db import browse

    if not pictures:
        os.environ.pop("AFTERFRAME_SEMANTIC_DIR", None)  # as without the model
    find.warm(connection)

    def search(query: str, limit: int, **options) -> tuple[list, list]:
        answer = find.find(connection, query)
        found = browse.Found.read(json.dumps(answer))
        return browse.list_image_assets(connection, "all", limit=limit, search=found, sort="relevance", **options), answer["weaker"]

    return search


def text(job: dict, connection, *, whole: bool = False) -> list:
    search = _searcher(connection, pictures=whole)
    numbers = _numbers(job)
    found = []
    for query in job["queries"]:
        try:
            rows, weaker = search(query, EVERYTHING, ids_only=True)
            shown = [numbers.get(row["asset_id"], -1) for row in rows]
            found.append({"photos": shown + [numbers.get(asset_id, -1) for asset_id in weaker], "strong": len(shown)} if whole else shown)
        except Exception as error:  # noqa: BLE001 - a query that fails is a result
            found.append({"error": f"{type(error).__name__}: {error}"[:300]})
    return found


def whole(job: dict, connection) -> list:
    return text(job, connection, whole=True)


def timing(job: dict, connection) -> list:
    search = _searcher(connection, pictures=True)

    def once(query: str) -> float:
        started = time.perf_counter()
        with contextlib.suppress(Exception):  # reported by text()
            search(query, PAGE)
        return 1000 * (time.perf_counter() - started)

    for query in job["queries"][:5]:
        once(query)  # the page cache, as in a library that is open
    return [once(query) for query in job["queries"]]


def visual(job: dict, connection) -> dict:
    """What find.py makes of the pictures, before it adds the words to it: the
    answers of these questions come from tags and captions."""
    from media_workspace import find, search_query

    started = time.perf_counter()
    find.warm(connection)
    loading = 1000 * (time.perf_counter() - started)
    numbers = _numbers(job)
    found = []
    for text in job["queries"]:
        try:
            started = time.perf_counter()
            names = search_query.vocabulary(connection)
            near, state, *_ = find.look(connection, search_query.read(text, names), names)
            took = 1000 * (time.perf_counter() - started)
            if state in ("missing", "empty"):  # nothing was compared, which is not the answer that there is none
                raise RuntimeError(f"the pictures took no part ({state})")
            strong = sum(is_like for _, is_like in near.values())
            ranked = sorted(near, key=lambda asset_id: -near[asset_id][0])[:strong + WEAKER]
            found.append({"photos": [numbers.get(asset_id, -1) for asset_id in ranked], "strong": strong, "ms": took})
        except Exception as error:  # noqa: BLE001
            found.append({"error": f"{type(error).__name__}: {error}"[:300]})
    return {"loading": loading, "found": found}


def main() -> None:
    action, path = sys.argv[1], Path(sys.argv[2])
    job = json.loads(path.read_text())
    from media_workspace.db import connect, init_db

    connection = connect(Path(job["database"]))
    try:
        started = time.perf_counter()
        init_db(connection)
        opening = 1000 * (time.perf_counter() - started)
        answer = {"prepare": prepare, "text": text, "whole": whole, "timing": timing, "visual": visual}[action](job, connection)
        if action == "prepare":
            answer["opening"] = opening
            answer["schema"] = connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0]
    finally:
        connection.close()
    Path(job["answer"]).write_text(json.dumps(answer))


if __name__ == "__main__":
    main()
