"""A connection that breaks off while a provider's answer comes in. The request
is sent once, as each one can cost money; the picture it leads to, where the
answer has a link to it, is fetched again. `ask_provider` and `urlopen` are
stood in for, and what they give is http.client's own response, so that one that
is cut off fails as a real one does."""
from __future__ import annotations

import base64
import io
import json
import tempfile
import traceback
import unittest
from collections.abc import Callable
from datetime import UTC, datetime
from email.message import Message
from http.client import HTTPResponse, IncompleteRead, InvalidURL, RemoteDisconnected
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from PIL import Image

from media_workspace import ai_repaint
from media_workspace.catalog import ensure_catalog
from media_workspace.db import connect, create_job, get_job, init_db, list_repaint_history, set_catalog_path
from media_workspace.db.jobs import STALL_MINUTES_BY_JOB_TYPE
from media_workspace.derived import register_image_file
from media_workspace.jobs.ai_repaint_job import run_ai_repaint_job

LINK = "https://pictures.example/repaint.jpeg?signature=s"
NOT_RECEIVED = "The picture may have been generated and charged, but it could not be received."
BROKE_OFF = "request failed: the connection broke off before the whole answer arrived."
TIMED_OUT = "request failed: the connection timed out before the whole answer arrived."


def _response(
    body: bytes, content_type: str, *, received: int | None = None, sized: bool = True, file: type[io.BytesIO] = io.BytesIO,
) -> HTTPResponse:
    """The answer with `body`, of which `received` bytes come before the
    connection is gone. Not `sized`, nothing says that there was more."""
    size = f"Content-Length: {len(body)}\r\n" if sized else ""
    head = f"HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\n{size}\r\n".encode()
    connection = mock.Mock()
    connection.makefile.return_value = file(head + body[:received])
    response = HTTPResponse(connection)
    response.begin()
    return response


def _json(answer: object, **cut: int) -> HTTPResponse:
    return _response(json.dumps(answer).encode(), "application/json", **cut)


class _Provider:
    """In place of both: each request gets the next of `answers`, made or raised."""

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
        self.now = 0.0
        self.today = 0.0

    def sleep(self, seconds: float) -> None:
        self.pauses.append(seconds)
        self.now += seconds

    def through(self, provider: _Provider) -> None:
        """Every request from here on goes to `provider`, and no pause is waited for."""
        clock = mock.Mock(sleep=self.sleep, monotonic=lambda: self.now, time=lambda: self.today)
        for name, stand_in in (("ask_provider", provider), ("urlopen", provider), ("time", clock)):
            patcher = mock.patch.object(ai_repaint, name, stand_in)
            patcher.start()
            self.addCleanup(patcher.stop)

    def cut_off(self, *, sized: bool = True) -> HTTPResponse:
        return _response(self.picture, "image/jpeg", received=len(self.picture) // 2, sized=sized)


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
        # The second one ends as a whole one does, for all that http.client can tell.
        provider = _Provider(
            _json({"data": [{"url": LINK, "size": "80x60"}]}), self.cut_off(), self.cut_off(sized=False),
            _response(self.picture, "image/jpeg", sized=False),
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
        self.assertEqual(provider.links, [LINK, LINK, LINK])
        self.assertEqual(self.pauses, [1, 3])

    def test_a_download_that_keeps_breaking_off_says_the_picture_may_be_charged(self) -> None:
        failures: dict[str, Callable[[], HTTPResponse | Exception]] = {
            "what arrived is not a whole picture": lambda: self.cut_off(sized=False),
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
                    job["error"], f"{NOT_RECEIVED} Ark request failed: the picture could not be downloaded ({why}).",
                )
                self.assertEqual((len(provider.posts), len(provider.links)), (1, 4))
                self.assertEqual(self.pauses, [1, 3, 8])
                self.assertFalse(self.out.exists())

    def test_a_link_that_is_refused_is_not_tried_again(self) -> None:
        provider = _Provider(_json({"data": [{"url": LINK}]}), HTTPError(LINK, 403, "Forbidden", Message(), None))
        self.through(provider)
        self.assertEqual(
            self.repaint()["error"], f"{NOT_RECEIVED} Ark request failed: the picture could not be downloaded (HTTP 403).",
        )
        self.assertEqual((len(provider.posts), len(provider.links), self.pauses), (1, 1, []))

    def test_a_host_that_is_busy_is_asked_again(self) -> None:
        provider = _Provider(
            _json({"data": [{"url": LINK}]}), *(HTTPError(LINK, code, "Later", Message(), None) for code in (429, 408)),
            _response(self.picture, "image/jpeg"),
        )
        self.through(provider)
        self.assertEqual(self.repaint()["status"], "succeeded")
        self.assertEqual((len(provider.posts), self.pauses), (1, [1, 3]))

    def test_a_busy_host_says_when(self) -> None:
        def later(seconds: str) -> HTTPError:
            headers = Message()
            headers["Retry-After"] = seconds
            return HTTPError(LINK, 429, "Later", headers, None)

        self.today = datetime(2026, 12, 31, 12, tzinfo=UTC).timestamp()
        for said, pauses, status in (
            ("30 ", [30], "succeeded"), ("Thu, 31 Dec 2026 12:00:30 GMT", [30], "succeeded"), ("soon", [1], "succeeded"),
            ("Thu Dec 31 12:00:30 2026", [30], "succeeded"), ("Thu, 31 Dec 2026 11:00:00 GMT", [1], "succeeded"), ("3600", [], "failed"),
        ):
            with self.subTest(said):
                after = [_response(self.picture, "image/jpeg")] if pauses else []
                provider = _Provider(_json({"data": [{"url": LINK}]}), later(said), *after)
                self.through(provider)
                self.pauses.clear()
                self.out.unlink(missing_ok=True)
                self.assertEqual((self.repaint()["status"], self.pauses), (status, pauses))
                self.assertEqual(len(provider.posts), 1)

    def test_a_picture_short_of_its_last_bytes_is_fetched_again(self) -> None:
        # Pillow has all it needs of such a file, and others refuse it.
        whole = io.BytesIO()
        Image.new("RGB", (80, 60), (10, 20, 30)).save(whole, "PNG")
        picture = whole.getvalue()
        provider = _Provider(
            _json({"data": [{"url": LINK}]}), _response(picture, "image/png", received=len(picture) - 12), _response(picture, "image/png"),
        )
        self.through(provider)
        self.assertEqual(self.repaint()["status"], "succeeded")
        self.assertEqual(self.out.read_bytes(), picture)

    def test_a_link_that_is_no_address_is_told_without_its_signature(self) -> None:
        for refusal in (
            InvalidURL("URL can't contain control characters. '/a picture?signature=s' (found at least ' ')"),
            ValueError("unknown url type: 'pictures.example/picture?signature=s'"),
        ):
            with self.subTest(refusal=refusal):
                provider = _Provider(_json({"data": [{"url": LINK}]}), refusal)
                self.through(provider)
                self.assertEqual(
                    self.repaint()["error"],
                    f"{NOT_RECEIVED} Ark request failed: the picture could not be downloaded (the link to it is no address).",
                )
                self.assertEqual((len(provider.links), self.pauses), (1, []))

    def test_a_download_ends_long_before_its_job_is_taken_for_dead(self) -> None:
        """A minute for every few bytes: never too long for the one read, and
        with each try as long as the last."""
        case = self

        class Slow(io.BytesIO):
            def read1(self, _size: int | None = -1) -> bytes:
                case.now += 60
                return super().read1(8)

        # The first try is all there is time for, or breaks off just before the end.
        for received, count in ((200, 1), (64, 2)):
            with self.subTest(received=received):
                tries = [_response(self.picture, "image/jpeg", received=received, file=Slow) for _ in range(count)]
                provider = _Provider(_json({"data": [{"url": LINK}]}), *tries)
                self.through(provider)
                self.now = 0
                error = self.repaint()["error"]
                assert isinstance(error, str)
                self.assertTrue(error.startswith(f"{NOT_RECEIVED} Ark request failed: the picture could not be downloaded ("), error)
                self.assertLess(self.now, ai_repaint.DOWNLOAD_SECONDS + 2 * 120)
                self.assertEqual((len(provider.posts), len(provider.links)), (1, count))
        self.assertLess(ai_repaint.DOWNLOAD_SECONDS, STALL_MINUTES_BY_JOB_TYPE["ai_repaint"] * 60 / 2)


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
                    self.assertEqual(str(raised.exception), f"{NOT_RECEIVED} {label} {said}")
                    self.assertEqual((len(provider.posts), provider.links), (1, []))
                    self.assertFalse(self.out.exists())

    def test_an_answer_cut_off_where_its_length_was_not_said(self) -> None:
        answer = json.dumps({"data": [{"b64_json": "é" * 20}]}, ensure_ascii=False).encode()
        for received in (0, 12, answer.index("é".encode()) + 1):
            with self.subTest(received=received):
                provider = _Provider(_response(answer, "application/json", received=received, sized=False))
                self.through(provider)
                with self.assertRaises(RuntimeError) as raised:
                    ai_repaint.run_openai_repaint(self.photo, self.out, "p", api_key="k")
                self.assertEqual(str(raised.exception), f"{NOT_RECEIVED} OpenAI {BROKE_OFF}")
                self.assertEqual(len(provider.posts), 1)

    def test_an_answer_that_is_a_page_says_nothing_of_a_charge(self) -> None:
        """What a base URL that is wrong leads to."""
        self.through(_Provider(_response(b"<!doctype html><title>Home</title>", "text/html")))
        with self.assertRaisesRegex(RuntimeError, r"^OpenAI request failed: the answer is not JSON\.$"):
            ai_repaint.run_openai_repaint(self.photo, self.out, "p", api_key="k")

    def test_jimengs_link_is_followed_like_any_other(self) -> None:
        service = mock.Mock()
        service.cv_sync2async_submit_task.return_value = {"code": 10000, "data": {"task_id": "t"}}
        service.cv_sync2async_get_result.return_value = {"code": 10000, "data": {"status": "done", "image_urls": [LINK]}}
        provider = _Provider(self.cut_off(), _response(self.picture, "image/jpeg"))
        self.through(provider)
        self.assertEqual(ai_repaint._jimeng_submit_poll_extract(service, {}, "key"), (self.picture, "image/jpeg"))
        self.assertEqual(provider.links, [LINK, LINK])

    def test_a_picture_can_be_in_the_link_itself(self) -> None:
        link = f"data:image/jpeg;base64,{base64.b64encode(self.picture).decode()}"
        self.through(_Provider(_json({"data": [{"url": link}]}), urlopen(link)))
        ai_repaint.run_openai_repaint(self.photo, self.out, "p", api_key="k")
        self.assertEqual(self.out.read_bytes(), self.picture)

    def test_a_link_is_not_in_the_traceback_either(self) -> None:
        for refusal in (
            InvalidURL("URL can't contain control characters. '/a picture?signature=s'"),
            HTTPError("app://a?signature=s", 302, "Found - Redirection to url 'app://a?signature=s' is not allowed", Message(), None),
        ):
            with self.subTest(refusal=refusal):
                self.through(_Provider(refusal))
                with self.assertRaises(RuntimeError) as raised:
                    ai_repaint._download_picture("Ark", LINK)
                self.assertNotIn("signature", "".join(traceback.format_exception(raised.exception)))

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
