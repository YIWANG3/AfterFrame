"""Runs questions through one checkout's own sidecar code, on its own copy of
the catalog. Started by run.py with that checkout's source on PYTHONPATH; it
imports nothing else from this directory. Reads and answers JSON files.

    worker.py prepare JOB   open the copy as that version does, build its index
    worker.py text JOB      every photo each query finds by its words, in order
    worker.py whole JOB     what the search box answers, pictures and all
    worker.py timing JOB    how long the first page of each query takes

A checkout is asked through what the app asks it through (find.find and the
gallery's list), so any two versions that have those can be compared."""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

EVERYTHING = 1_000_000
PAGE = 180  # what the grid asks for first


def prepare(job: dict, connection) -> dict:
    from media_workspace import picture_model
    from media_workspace.db import search_index

    started = time.perf_counter()
    done = search_index.refresh(connection)
    took = 1000 * (time.perf_counter() - started)
    left = connection.execute("SELECT count(*) FROM search_dirty").fetchone()[0]
    ready = picture_model.available() and picture_model.installed()
    answer = {"photos": done, "left": left, "ms": took, "model": picture_model.MODEL, "ready": ready}
    # A version that can't be asked says so now, not once for every question.
    _, _, answer["pictures"] = _searcher(connection, pictures=True)("a photo of a cat", 5)
    return answer


def _numbers(job: dict) -> dict[str, int]:
    return {asset_id: number for number, asset_id in enumerate(json.loads(Path(job["photos"]).read_text()))}


def _searcher(connection, *, pictures: bool):
    """search(query, limit): the photos the gallery shows for a text, the
    weaker matches it offers, and whether the pictures took part."""
    from media_workspace import find
    from media_workspace.db import browse

    if not pictures:
        os.environ.pop("AFTERFRAME_SEMANTIC_DIR", None)  # as without the model
    find.warm(connection)

    def search(query: str, limit: int, **options) -> tuple[list, list, str]:
        answer = find.find(connection, query)
        found = browse.Found.read(json.dumps(answer))
        return browse.list_image_assets(connection, "all", limit=limit, search=found, sort="relevance", **options), answer["weaker"], answer["pictures"]

    return search


def _failed(error: Exception) -> dict:
    return {"error": f"{type(error).__name__}: {error}"[:300]}


def text(job: dict, connection) -> list:
    search = _searcher(connection, pictures=False)
    numbers = _numbers(job)
    found = []
    for query in job["queries"]:
        try:
            found.append([numbers.get(row["asset_id"], -1) for row in search(query, EVERYTHING, ids_only=True)[0]])
        except Exception as error:  # noqa: BLE001 - a query that fails is a result
            found.append(_failed(error))
    return found


def whole(job: dict, connection) -> list:
    """Every query, once for each of job["tries"]: numbers in find.py to
    answer with instead of its own (sweep.py). None: as it is."""
    from media_workspace import find

    search = _searcher(connection, pictures=True)
    numbers = _numbers(job)
    tries = job.get("tries") or [{}]
    own = {name: getattr(find, name) for change in tries for name in change}

    def answer(query: str) -> dict:
        try:
            rows, weaker, pictures = search(query, EVERYTHING, ids_only=True)
            if pictures in ("missing", "empty"):  # nothing was compared, which is not the answer that there is none
                raise RuntimeError(f"the pictures took no part ({pictures})")
            photos = [row["asset_id"] for row in rows]
            return {"photos": [numbers.get(asset_id, -1) for asset_id in (*photos, *weaker)], "strong": len(photos), "pictures": pictures}
        except Exception as error:  # noqa: BLE001
            return _failed(error)

    def set_to(change: dict) -> None:
        for name, value in {**own, **change}.items():
            setattr(find, name, value)

    found = []
    try:
        for query in job["queries"]:
            answers = []
            for change in tries:
                set_to(change)
                answers.append(answer(query))
            found.append(answers if job.get("tries") else answers[0])
    finally:
        set_to({})
    return found


def timing(job: dict, connection) -> dict:
    """In milliseconds, None for a query that failed."""
    started = time.perf_counter()
    search = _searcher(connection, pictures=job["pictures"])
    loading = 1000 * (time.perf_counter() - started)

    def once(query: str) -> float | None:
        started = time.perf_counter()
        try:
            search(query, PAGE)
        except Exception:  # noqa: BLE001 - said by the others
            return None
        return 1000 * (time.perf_counter() - started)

    for query in job["first"]:
        once(query)  # the page cache, as in a library that is open
    return {"loading": loading, "times": [once(query) for query in job["queries"]]}


def main() -> None:
    action, path = sys.argv[1], Path(sys.argv[2])
    job = json.loads(path.read_text())
    from media_workspace.db import connect, init_db

    connection = connect(Path(job["database"]))
    try:
        started = time.perf_counter()
        init_db(connection)
        opening = 1000 * (time.perf_counter() - started)
        answer = {"prepare": prepare, "text": text, "whole": whole, "timing": timing}[action](job, connection)
        if action == "prepare":
            answer["opening"] = opening
            answer["schema"] = connection.execute("SELECT schema_version FROM catalog_info").fetchone()[0]
    finally:
        connection.close()
    Path(job["answer"]).write_text(json.dumps(answer))


if __name__ == "__main__":
    main()
