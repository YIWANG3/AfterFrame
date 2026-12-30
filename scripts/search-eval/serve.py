"""The report at 127.0.0.1, so that photos can be marked in it. Nothing leaves
this computer, and no other page can read or write through it."""
from __future__ import annotations

import json
import os
import threading
import webbrowser
from collections.abc import Callable
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Labels:
    """labels.json: {question: {asset_id: true | false}} (Question.marked_as)"""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()

    def load(self) -> dict[str, dict[str, bool]]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}

    def mark(self, question: str, marks: dict[str, bool | None]) -> None:
        """None takes a mark back."""
        with self._lock:
            labels = self.load()
            kept = {asset_id: ok for asset_id, ok in {**labels.get(question, {}), **marks}.items() if ok is not None}
            if kept:
                labels[question] = kept
            else:
                labels.pop(question, None)
            # Whole or not at all: hours of marking are in this file.
            partial = self.path.with_name(self.path.name + ".partial")
            partial.write_text(json.dumps(labels, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")
            os.replace(partial, self.path)


def preview_file(catalog: Path, relative: str) -> Path | None:
    """A thumbnail inside the catalog's previews, whatever the row says."""
    root = (catalog / "previews").resolve()
    path = (catalog / relative).resolve()
    return path if relative and path.is_relative_to(root) and path.is_file() else None


def make_server(photos: list, catalog: Path, labels: Labels, page: Callable[[], str], port: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            pass

        def _ours(self) -> bool:
            here = f"127.0.0.1:{self.server.server_address[1]}"  # not a name somebody pointed at this address
            return self.headers.get("Host") == here and self.headers.get("Origin", f"http://{here}") == f"http://{here}"

        def _send(self, body: bytes, kind: str, status: HTTPStatus = HTTPStatus.OK, cache: str = "no-store") -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _refuse(self, status: HTTPStatus) -> None:
            self._send(status.phrase.encode(), "text/plain", status)

        def do_GET(self) -> None:
            if not self._ours():
                return self._refuse(HTTPStatus.FORBIDDEN)
            if self.path == "/":
                return self._send(page().encode(), "text/html; charset=utf-8")
            number = self.path.removeprefix("/thumb/")
            if self.path.startswith("/thumb/") and number.isdecimal() and int(number) < len(photos):
                if path := preview_file(catalog, photos[int(number)][-1]):
                    return self._send(path.read_bytes(), "image/jpeg", cache="private, max-age=3600")
            self._refuse(HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            if not self._ours() or self.headers.get("Content-Type") != "application/json":
                return self._refuse(HTTPStatus.FORBIDDEN)
            size = int(self.headers.get("Content-Length") or 0)
            if self.path != "/label" or not 0 < size < 10_000:
                return self._refuse(HTTPStatus.BAD_REQUEST)
            try:
                given = json.loads(self.rfile.read(size))
                question, marks = given["question"], {int(number): ok for number, ok in given["marks"].items()}
                if not (isinstance(question, str) and question and marks and all(
                        0 <= number < len(photos) and (ok is None or isinstance(ok, bool)) for number, ok in marks.items())):
                    raise ValueError
            except (AttributeError, KeyError, TypeError, ValueError):
                return self._refuse(HTTPStatus.BAD_REQUEST)
            labels.mark(question, {photos[number][0]: ok for number, ok in marks.items()})
            self._send(b"{}", "application/json")

    try:
        return ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:  # taken: any other will do
        return ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def serve(server: ThreadingHTTPServer, *, browser: bool) -> None:
    address = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"\n报告：{address}\n在里面标“对 / 不对”会自动保存。按 Ctrl+C 结束。", flush=True)
    if browser:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        server.server_close()
