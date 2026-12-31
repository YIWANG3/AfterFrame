"""A connection that breaks off while a provider's answer comes in. The request
is sent once, as each one can cost money; the picture it leads to, where the
answer has a link to it, is fetched again. `urlopen` is stood in for, and what
it gives is http.client's own response, so that one that is cut off fails as a
real one does."""
from __future__ import annotations

import base64
import io
import json
import tempfile
import unittest
from collections.abc import Callable
from email.message import Message
from http.client import HTTPResponse, IncompleteRead, RemoteDisconnected
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError
from urllib.request import Request

from PIL import Image

from media_workspace import ai_repaint
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, get_job, init_db, list_repaint_history, set_catalog_path
from media_workspace.derived import register_image_file
from media_workspace.jobs.ai_repaint_job import run_ai_repaint_job

LINK = "https://pictures.example/repaint.jpeg?signature=s"
NOT_RECEIVED = "The picture may have been generated and charged, but it could not be received."
BROKE_OFF = f"request failed: the connection broke off before the whole answer arrived. {NOT_RECEIVED}"
TIMED_OUT = f"request failed: the connection timed out before the whole answer arrived. {NOT_RECEIVED}"


def _response(body: bytes, content_type: str, *, received: int | None = None) -> HTTPResponse:
    """The answer with `body`, of which `received` bytes come before the connection is gone."""
    head = f"HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {len(body)}\r\n\r\n".encode()
    connection = mock.Mock()
    connection.makefile.return_value = io.BytesIO(head + body[:received])
    response = HTTPResponse(connection)
    response.begin()
    return response


def _json(answer: object, **cut: int) -> HTTPResponse:
    return _response(json.dumps(answer).encode(), "application/json", **cut)


class _Provider:
    """In place of `urlopen`: each request gets the next of `answers`, made or raised."""

    def __init__(self, *answers: HTTPResponse | Exception) -> None:
        self.answers = list(answers)
        self.posts: list[Request] = []
        self.links: list[str] = []

    def __call__(self, request: Request | str, timeout: float) -> HTTPResponse:
        if isinstance(request, Request):
            self.posts.append(request)
        else:
            self.links.append(request)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


class TransferCase(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.photo = self.root / "photo.jpg"
        Image.new("RGB", (80, 60), (10, 20, 30)).save(self.photo)
        self.out = self.root / "photo_repaint.png"
        picture = io.BytesIO()
        Image.effect_noise((80, 60), 80).convert("RGB").save(picture, "JPEG")
        self.picture = picture.getvalue()
        self.pauses: list[float] = []

    def through(self, provider: _Provider) -> None:
        """Every request from here on goes to `provider`, and no pause is waited for."""
        for name, stand_in in (("urlopen", provider), ("time", mock.Mock(sleep=self.pauses.append))):
            patcher = mock.patch.object(ai_repaint, name, stand_in)
            patcher.start()
            self.addCleanup(patcher.stop)

    def cut_off(self) -> HTTPResponse:
        return _response(self.picture, "image/jpeg", received=100)


class SeedreamTest(TransferCase):
    """Seedream answers with a link to the picture."""

    def setUp(self) -> None:
        super().setUp()
        catalog = ensure_catalog(self.root / "demo.afcatalog")
        self.catalog_path = catalog.root
        self.connection = connect(catalog.db_path)
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        set_catalog_path(self.connection, catalog.root)
        register_image_file(self.connection, catalog, self.photo)

    def repaint(self) -> dict:
        """The job of a repaint, once it is over."""
        job_id = create_job(self.connection, "ai_repaint")["job_id"]
        try:
            run_ai_repaint_job(
                self.connection, self.catalog_path, job_id, provider="ark", input_path=self.photo,
                output_path=self.out, prompt="p", api_key="k", origin_path=self.photo,
            )
        except RuntimeError:
            pass
        job = get_job(self.connection, job_id)
        assert job is not None
        return job

    def test_a_download_that_breaks_off_is_tried_again_and_the_repaint_is_a_version(self) -> None:
        provider = _Provider(
            _json({"data": [{"url": LINK, "size": "80x60"}]}), self.cut_off(), _response(self.picture, "image/jpeg"),
        )
        self.through(provider)
        job = self.repaint()
        self.assertEqual((job["status"], job["error"]), ("succeeded", None))
        self.assertEqual(self.out.read_bytes(), self.picture)
        versions = list_repaint_history(self.connection, str(self.photo.resolve()))
        self.assertEqual([version["asset_id"] for version in versions], [job["result"]["asset_id"]])

        [post] = provider.posts
        assert isinstance(post.data, bytes)
        self.assertEqual(json.loads(post.data)["response_format"], "url")
        # The link as it is: the key is Ark's, and the picture is elsewhere.
        self.assertEqual(provider.links, [LINK, LINK])
        self.assertEqual(self.pauses, [1])

    def test_a_download_that_keeps_breaking_off_says_the_picture_may_be_charged(self) -> None:
        failures: dict[str, Callable[[], HTTPResponse | Exception]] = {
            "the connection broke off": self.cut_off,
            "the connection timed out": lambda: TimeoutError("The read operation timed out"),
            "HTTP 503": lambda: HTTPError(LINK, 503, "Service Unavailable", Message(), None),
            "no route to host": lambda: URLError("no route to host"),
        }
        for why, failure in failures.items():
            with self.subTest(why):
                provider = _Provider(_json({"data": [{"url": LINK}]}), *(failure() for _ in range(4)))
                self.through(provider)
                self.pauses.clear()
                job = self.repaint()
                self.assertEqual(job["status"], "failed")
                self.assertEqual(
                    job["error"], f"Ark request failed: the picture could not be downloaded ({why}). {NOT_RECEIVED}",
                )
                self.assertEqual((len(provider.posts), len(provider.links)), (1, 4))
                self.assertEqual(self.pauses, [1, 3, 8])
                self.assertFalse(self.out.exists())

    def test_a_link_that_is_refused_is_not_tried_again(self) -> None:
        provider = _Provider(_json({"data": [{"url": LINK}]}), HTTPError(LINK, 403, "Forbidden", Message(), None))
        self.through(provider)
        self.assertEqual(
            self.repaint()["error"], f"Ark request failed: the picture could not be downloaded (HTTP 403). {NOT_RECEIVED}",
        )
        self.assertEqual((len(provider.posts), len(provider.links), self.pauses), (1, 1, []))


class AnswerCutOffTest(TransferCase):
    """The answer to the request itself, which is not sent again."""

    def test_every_provider_says_the_picture_may_be_charged(self) -> None:
        b64 = base64.b64encode(self.picture).decode()
        gemini = {"candidates": [{"content": {"parts": [{"inlineData": {"data": b64}}]}}]}
        repaints = {
            "Gemini": (ai_repaint.run_nanobanana_repaint, gemini),
            "OpenAI": (ai_repaint.run_openai_repaint, {"data": [{"b64_json": b64}]}),
            "Ark": (ai_repaint.run_ark_repaint, {"data": [{"url": LINK}]}),
        }
        for label, (repaint, answer) in repaints.items():
            for failure, said in (
                (_json(answer, received=20), BROKE_OFF),
                (ConnectionResetError(54, "Connection reset by peer"), BROKE_OFF),
                (RemoteDisconnected("Remote end closed connection without response"), BROKE_OFF),
                (TimeoutError("The read operation timed out"), TIMED_OUT),
            ):
                with self.subTest(label, failure=failure):
                    provider = _Provider(failure)
                    self.through(provider)
                    with self.assertRaises(RuntimeError) as raised:
                        repaint(self.photo, self.out, "p", api_key="k")
                    self.assertEqual(str(raised.exception), f"{label} {said}")
                    self.assertEqual((len(provider.posts), provider.links), (1, []))
                    self.assertFalse(self.out.exists())

    def test_a_request_that_was_never_sent_whole_says_nothing_of_a_charge(self) -> None:
        provider = _Provider(URLError(TimeoutError("The write operation timed out")))
        self.through(provider)
        with self.assertRaisesRegex(RuntimeError, r"^Ark request failed: The write operation timed out$"):
            ai_repaint.run_ark_repaint(self.photo, self.out, "p", api_key="k")
        self.assertEqual(len(provider.posts), 1)

    def test_an_error_whose_words_are_cut_off_says_its_status(self) -> None:
        words = mock.Mock(read=mock.Mock(side_effect=IncompleteRead(b"{", 200)))
        self.through(_Provider(HTTPError("https://provider", 429, "Too Many Requests", Message(), words)))
        with self.assertRaisesRegex(RuntimeError, r"^Ark request failed: HTTP 429: Too Many Requests$"):
            ai_repaint.run_ark_repaint(self.photo, self.out, "p", api_key="k")


if __name__ == "__main__":
    unittest.main()
