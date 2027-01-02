"""A request with an API key is answered at the provider's own address or not at
all, whichever provider it is for and whatever is asked. Two real servers on
this machine, and made-up keys. `SERVICE` is the provider's; a server on another
host or port is somewhere else, and is never asked anything."""
from __future__ import annotations

import base64
import contextlib
import importlib.util
import io
import json
import os
import tempfile
import threading
import traceback
import unittest
from collections.abc import Callable
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.request import HTTPSHandler, Request

from PIL import Image

from media_workspace import ai_repaint, annotation, cli
from media_workspace.provider_http import ask_provider

KEY = "made-up-key"
KEY_HEADERS = ("authorization", "x-api-key", "x-goog-api-key")
# In the link a server passes a request on to, and never to be repeated.
SIGNATURE = "signature=s3cret"

Answer = tuple[int, dict[str, str], bytes]


class _Server:
    """`answer(method, path)` is what it says to a request."""

    def __init__(self, answer: Callable[[str, str], Answer]) -> None:
        self.asked: list[tuple[str, str, str]] = []  # method, path, and the key that came with it
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args: object) -> None:
                pass

            def respond(self) -> None:
                self.rfile.read(int(self.headers.get("content-length") or 0))
                keys = [self.headers[name] for name in KEY_HEADERS if self.headers[name]]
                owner.asked.append((self.command, self.path, " ".join(keys).removeprefix("Bearer ")))
                status, headers, body = answer(self.command, self.path)
                self.send_response(status)
                for name, value in {**headers, "content-length": str(len(body))}.items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(body)

            do_GET = do_POST = respond

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.01), daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()


def _json(answer: object) -> Answer:
    return 200, {"content-type": "application/json"}, json.dumps(answer).encode()


def _passed_on(link: str, status: int = 302) -> Answer:
    return status, {"location": link}, b""


STREAM = b"".join(f"data: {json.dumps(event)}\n\n".encode() for event in (
    {"type": "response.output_text.delta", "delta": "A tower"},
    {"type": "response.output_text.delta", "delta": " at night"},
    {"type": "response.completed"},
))


class ProviderCase(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.photo = Path(temp.name) / "photo.jpg"
        self.out = Path(temp.name) / "out.png"
        # No proxy of this machine's, nor a login that an SDK finds on it.
        environment = mock.patch.dict(os.environ, {"no_proxy": "*", "HOME": temp.name, "NETRC": os.devnull})
        environment.start()
        self.addCleanup(environment.stop)
        for name in ("VOLC_ACCESSKEY", "VOLC_SECRETKEY"):
            os.environ.pop(name, None)
        Image.new("RGB", (32, 24), "navy").save(self.photo)
        self.picture = self.photo.read_bytes()

    def server(self, answer: Callable[[str, str], Answer]) -> _Server:
        server = _Server(answer)
        self.addCleanup(server.close)
        return server

    def service(self, answer: Callable[[str, str], Answer]) -> _Server:
        """The server that every provider's address leads to from here on."""
        server = self.server(answer)
        self.base = f"http://127.0.0.1:{server.port}/v1"
        for module, name, url in (
            (ai_repaint, "GEMINI_API_BASE", self.base), (ai_repaint, "OPENAI_API_BASE", self.base), (ai_repaint, "ARK_API_BASE", self.base),
            (annotation, "ANTHROPIC_MESSAGES_URL", f"{self.base}/messages"), (annotation, "ANTHROPIC_MODELS_URL", f"{self.base}/models"),
        ):
            patcher = mock.patch.object(module, name, url)
            patcher.start()
            self.addCleanup(patcher.stop)
        return server

    def requests(self) -> dict[str, Callable[[], object]]:
        """Every request the app sends with a key, by what it is for."""
        seen = {"model": "m", "system_prompt": "s", "images": [("aGk=", "image/jpeg")]}
        draw = {"api_key": KEY, "base_url": self.base}
        return {
            "the models of Gemini": lambda: ai_repaint.list_provider_models("nanobanana", KEY),
            "the models of OpenAI": lambda: ai_repaint.list_provider_models("openai", KEY),
            "the models of Ark": lambda: ai_repaint.list_provider_models("ark", KEY),
            "the models of a service": lambda: ai_repaint.list_provider_models("openai_compatible", KEY, self.base),
            "a repaint by Gemini": lambda: ai_repaint.run_nanobanana_repaint(self.photo, self.out, "p", api_key=KEY),
            "a repaint by OpenAI": lambda: ai_repaint.run_openai_repaint(self.photo, self.out, "p", **draw),
            "a repaint by Ark": lambda: ai_repaint.run_ark_repaint(self.photo, self.out, "p", api_key=KEY),
            "handwriting by Gemini": lambda: ai_repaint.run_gemini_text_image(self.out, "p", api_key=KEY),
            "handwriting by OpenAI": lambda: ai_repaint.run_openai_text_image(self.out, "p", **draw),
            "handwriting by OpenAI, in a style": lambda: ai_repaint.run_openai_text_image(self.out, "p", ref_image_path=self.photo, **draw),
            "handwriting by Ark": lambda: ai_repaint.run_ark_text_image(self.out, "p", api_key=KEY),
            "a description by Anthropic": lambda: annotation.call_anthropic(api_key=KEY, **seen),
            "a description by a service": lambda: annotation.call_openai_compatible(base_url=self.base, api_key=KEY, **seen),
            "a description by ChatGPT, streamed": lambda: annotation.call_chatgpt(base_url=self.base, access_token=KEY, **seen),
            "the models of Anthropic": lambda: annotation.fetch_anthropic_model_ids(KEY),
            "the models for descriptions": lambda: annotation.list_models(provider="openai_compatible", api_key=KEY, base_url=self.base),
        }

    def assert_kept(self, error: BaseException, address: str) -> None:
        """It says where the request was to go, and nothing else of the link or the key."""
        self.assertIn(f"The server passes requests on to {address}. Nothing was sent there.", str(error))
        self.assert_without_secrets("".join(traceback.format_exception(error)))

    def assert_without_secrets(self, said: str) -> None:
        for secret in (KEY, SIGNATURE, "/landed"):
            self.assertNotIn(secret, said)


class ElsewhereTest(ProviderCase):
    def test_no_request_with_a_key_goes_to_another_host(self) -> None:
        other = self.server(lambda *_: _json({}))
        address = f"http://localhost:{other.port}"
        statuses = iter(())
        service = self.service(lambda *_: _passed_on(f"{address}/landed?{SIGNATURE}", next(statuses)))
        for name, request in self.requests().items():
            for status in (301, 302, 303, 307, 308):
                with self.subTest(name, status=status):
                    statuses = iter((status,))
                    service.asked.clear()
                    with self.assertRaises(Exception) as raised:
                        request()
                    self.assertEqual([key for *_, key in service.asked], [KEY])
                    self.assertEqual(other.asked, [])
                    self.assert_kept(raised.exception, address)
        self.assertFalse(self.out.exists())

    def test_nor_to_another_port_of_the_host(self) -> None:
        other = self.server(lambda *_: _json({"data": []}))
        self.service(lambda *_: _passed_on(f"//127.0.0.1:{other.port}/landed?{SIGNATURE}"))
        with self.assertRaises(Exception) as raised:
            ai_repaint.fetch_openai_model_ids(KEY, self.base)
        self.assertEqual(other.asked, [])
        self.assert_kept(raised.exception, f"http://127.0.0.1:{other.port}")

    def test_nor_to_another_name_at_the_same_port(self) -> None:
        # The name is all there is to go by: on this machine it is the same server.
        service = self.service(lambda _method, path: (
            _passed_on(f"http://localhost:{service.port}/landed?{SIGNATURE}") if path == "/v1/models" else _json({"data": []})))
        with self.assertRaises(Exception) as raised:
            ai_repaint.fetch_openai_model_ids(KEY, self.base)
        self.assertEqual([path for _, path, _ in service.asked], ["/v1/models"])
        self.assert_kept(raised.exception, f"http://localhost:{service.port}")

    def test_nor_by_way_of_the_host_itself(self) -> None:
        other = self.server(lambda *_: _json({"data": []}))
        service = self.service(
            lambda _method, path: _passed_on("/second" if path == "/v1/models" else f"http://localhost:{other.port}/landed"))
        with self.assertRaises(Exception) as raised:
            ai_repaint.fetch_openai_model_ids(KEY, self.base)
        self.assertEqual([path for _, path, _ in service.asked], ["/v1/models", "/second"])
        self.assertEqual(other.asked, [])
        self.assert_kept(raised.exception, f"http://localhost:{other.port}")

    @unittest.skipUnless(importlib.util.find_spec("volcengine"), "Jimeng's SDK is an extra that is not installed here")
    def test_nor_does_the_key_of_jimeng_whose_sdk_sends_its_own(self) -> None:
        other = self.server(lambda *_: _json({}))
        service = self.service(lambda *_: _passed_on(f"http://localhost:{other.port}/landed", next(statuses)))
        jimeng = ai_repaint._jimeng_client(KEY, "made-up-secret")
        jimeng.service_info.host = f"127.0.0.1:{service.port}"
        statuses = iter((302, 307))
        for _ in range(2):
            with contextlib.suppress(Exception):
                jimeng.cv_sync2async_submit_task({"req_key": "m"})
        self.assertTrue(all(KEY in key for *_, key in service.asked))  # it is part of a signature
        self.assertEqual([key for *_, key in other.asked], ["", ""])

    def test_a_link_that_leads_nowhere_is_the_servers_error_and_not_repeated(self) -> None:
        other = self.server(lambda *_: _json({"data": []}))
        link = ""
        service = self.service(lambda *_: (302, {"location": link}, f'<a href="{link}">Found</a>'.encode()))
        for link in (
            f"app://back/landed?{SIGNATURE}",
            f"ftp://localhost/landed?{SIGNATURE}",
            f"https:///landed?{SIGNATURE}",
            f"https://localhost\\landed\\{SIGNATURE}",
            f"http://127.0.0.1:{SIGNATURE}/landed",  # no port
            f"http://[{SIGNATURE}]/landed",  # no host
            # Two hosts, and who reads it decides which: a proxy can take the first.
            f"http://127.0.0.1:{other.port}\\@127.0.0.1:{service.port}/landed?{SIGNATURE}",
            f"http://127.0.0.1:{other.port}@127.0.0.1:{service.port}/landed?{SIGNATURE}",
        ):
            for name, request in self.requests().items():
                with self.subTest(link, request=name):
                    service.asked.clear()
                    with self.assertRaises(Exception) as raised:
                        request()
                    self.assertEqual([path for _, path, _ in service.asked if "landed" in path], [])
                    self.assertIn("302", str(raised.exception))
                    self.assert_without_secrets("".join(traceback.format_exception(raised.exception)))
            with self.subTest(link):
                tested = annotation.test_connection(provider="openai_compatible", api_key=KEY, base_url=self.base)
                self.assertEqual(tested, {"ok": False, "code": "annotation_model", "error": "HTTP 302: Found"})
        self.assertEqual(other.asked, [])

    def test_a_redirect_that_is_not_followed_is_told_by_its_status_only(self) -> None:
        """The link is in its headers and its page, and can be in the server's own words."""
        link = f"/landed?{SIGNATURE}"
        page = f'<a href="{link}">Here</a>'.encode()
        words = ""
        plain = BaseHTTPRequestHandler.send_response
        in_its_words = mock.patch.object(BaseHTTPRequestHandler, "send_response", lambda handler, status: plain(handler, status, words))
        in_its_words.start()
        self.addCleanup(in_its_words.stop)
        for status, headers, said in (
            (307, {"location": link}, "Temporary Redirect"),  # a request like these is sent again only by hand
            (308, {"location": link}, "Permanent Redirect"),
            (302, {"location": link}, "Found"),  # in a loop
            (302, {}, "Found"),
            (300, {"location": link}, "Multiple Choices"),
            (399, {"location": link}, "Redirect"),
        ):
            self.service(lambda *_, answer=(status, headers, page): answer)
            for words in (None, f"Go to {link}"):
                for name in ("a repaint by OpenAI", "a description by Anthropic", "a description by a service", "a description by ChatGPT, streamed"):
                    with self.subTest(name, status=status, headers=headers, words=words), self.assertRaises(RuntimeError) as raised:
                        self.requests()[name]()
                    self.assertRegex(str(raised.exception), f"HTTP {status}.*: {said}$")
                    self.assert_without_secrets("".join(traceback.format_exception(raised.exception)))
                with self.assertRaises(HTTPError) as raised:
                    ask_provider(Request(self.base, b""), timeout=10)
                with raised.exception as error:
                    self.assertEqual((error.code, error.headers.items(), error.read().decode()), (status, [], said))

    def test_the_error_after_a_redirect_is_the_one_of_the_answer_there(self) -> None:
        refusal = json.dumps({"error": {"message": "Incorrect API key provided."}}).encode()
        self.service(lambda _method, path: (401, {}, refusal) if path == "/moved" else _passed_on("/moved"))
        with self.assertRaisesRegex(RuntimeError, r"^OpenAI request failed: HTTP 401: Incorrect API key provided\.$"):
            self.requests()["a repaint by OpenAI"]()

    def test_the_settings_are_told_where_to(self) -> None:
        other = self.server(lambda *_: _json({}))
        address = f"http://localhost:{other.port}"
        self.service(lambda *_: _passed_on(f"{address}/landed?{SIGNATURE}"))

        def said(command: str, provider: str) -> dict:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(cli.main([command, "--provider", provider, "--api-key", KEY, "--base-url", self.base]), 0)
            self.assert_without_secrets(out.getvalue())
            return json.loads(out.getvalue())

        for provider in ("nanobanana", "openai_compatible", "ark"):
            self.assertEqual(said("list-ai-models", provider), {"error": {"reason": "elsewhere", "status": None, "address": address}})
        for command, provider in (
            ("annotation-test-connection", "anthropic"), ("annotation-test-connection", "openai_compatible"),
            ("annotation-list-models", "anthropic"), ("annotation-list-models", "openai_compatible"),
        ):
            with self.subTest(command, provider=provider):
                answer = said(command, provider)
                self.assertEqual((answer["ok"], answer["reason"], answer["address"]), (False, "elsewhere", address))
        self.assertEqual(other.asked, [])


class SameServerTest(ProviderCase):
    def test_a_redirect_on_the_same_host_is_followed_with_the_key(self) -> None:
        passed_on = iter(())
        service = self.service(lambda _method, path: (
            _passed_on(*next(passed_on)) if path == "/v1/models" else _json({"data": [{"id": "flux"}]})))
        for link, moved in (("/moved", "/moved"), ("moved", "/v1/moved"), (f"http://127.0.0.1:{service.port}/moved", "/moved")):
            for status in (301, 302, 303, 307, 308):
                with self.subTest(link, status=status):
                    passed_on = iter(((link, status),))
                    service.asked.clear()
                    self.assertEqual(ai_repaint.fetch_openai_model_ids(KEY, self.base), ["flux"])
                    self.assertEqual(service.asked, [("GET", "/v1/models", KEY), ("GET", moved, KEY)])

    def test_so_is_that_of_a_streamed_answer(self) -> None:
        service = self.service(lambda _method, path: (
            _passed_on("/moved") if path == "/v1/responses" else (200, {"content-type": "text/event-stream"}, STREAM)))
        self.assertEqual(self.requests()["a description by ChatGPT, streamed"](), "A tower at night")
        self.assertEqual(service.asked, [("POST", "/v1/responses", KEY), ("GET", "/moved", KEY)])

    def test_the_answers_of_the_provider_itself_are_as_they_were(self) -> None:
        refusal = json.dumps({"error": {"message": "Incorrect API key provided."}}).encode()
        self.service(lambda *_: (401, {}, refusal))
        with self.assertRaisesRegex(RuntimeError, r"^OpenAI request failed: HTTP 401: Incorrect API key provided\.$"):
            self.requests()["a repaint by OpenAI"]()
        with self.assertRaisesRegex(annotation.ChatGPTAuthError, "chatgpt_signed_out"):
            self.requests()["a description by ChatGPT, streamed"]()


class EncryptionTest(ProviderCase):
    """An https address, whose server speaks plain http here: it is for the
    address to say which of the two it is, and there is no certificate to make."""

    def setUp(self) -> None:
        super().setUp()
        patcher = mock.patch.object(HTTPSHandler, "https_open", lambda handler, request: handler.do_open(HTTPConnection, request))
        patcher.start()
        self.addCleanup(patcher.stop)

    def ask(self, url: str) -> bytes:
        with ask_provider(Request(url, headers={"Authorization": f"Bearer {KEY}"}), timeout=10) as response:
            return response.read()

    def test_a_key_sent_encrypted_is_not_sent_in_the_clear(self) -> None:
        # To the same host and port, so that the scheme is all there is to go by.
        service = self.service(lambda _method, path: (
            _passed_on(f"http://127.0.0.1:{service.port}/landed?{SIGNATURE}") if path == "/v1/models" else _json({})))
        with self.assertRaises(Exception) as raised:
            self.ask(f"https://127.0.0.1:{service.port}/v1/models")
        self.assertEqual(service.asked, [("GET", "/v1/models", KEY)])
        self.assert_kept(raised.exception, f"http://127.0.0.1:{service.port}")

    def test_an_address_entered_without_https_leads_to_the_one_with_it(self) -> None:
        encrypted = self.server(lambda *_: _json({}))
        self.service(lambda *_: _passed_on(f"https://127.0.0.1:{encrypted.port}/v1/models"))
        self.assertEqual(self.ask(f"{self.base}/models"), b"{}")
        self.assertEqual(encrypted.asked, [("GET", "/v1/models", KEY)])


class PictureTest(ProviderCase):
    """A finished picture is on a host of its own, and its link has no key."""

    def test_a_picture_is_fetched_from_wherever_its_link_leads(self) -> None:
        store = self.server(lambda *_: (200, {"content-type": "image/jpeg"}, self.picture))
        link = self.server(lambda *_: _passed_on(f"http://localhost:{store.port}/picture?{SIGNATURE}"))
        self.service(lambda *_: _json({"data": [{"url": f"http://localhost:{link.port}/picture"}]}))
        for name in ("a repaint by OpenAI", "a repaint by Ark", "handwriting by Ark"):
            with self.subTest(name):
                self.out.unlink(missing_ok=True)
                self.requests()[name]()
                self.assertEqual(self.out.read_bytes(), self.picture)
        self.assertEqual({key for server in (link, store) for *_, key in server.asked}, {""})

    def test_a_picture_in_the_answer_needs_no_link(self) -> None:
        b64 = base64.b64encode(self.picture).decode()
        self.service(lambda *_: _json({"candidates": [{"content": {"parts": [{"inlineData": {"data": b64}}]}}]}))
        self.requests()["a repaint by Gemini"]()
        self.assertEqual(self.out.read_bytes(), self.picture)


if __name__ == "__main__":
    unittest.main()
