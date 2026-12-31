"""The models AI Repaint offers for OpenAI, the services compatible with it and
Ark, and what is sent to a model that takes other settings than its siblings.
No request leaves the machine: the answers are written from the providers'
documentation of December 2026."""
from __future__ import annotations

import base64
import contextlib
import io
import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError

from PIL import Image

from media_workspace import ai_repaint, cli


def _listed(provider: str, answer: dict, base_url: str | None = None) -> list[dict[str, str]]:
    with mock.patch.object(ai_repaint, "urlopen", lambda _request, timeout: io.BytesIO(json.dumps(answer).encode())):
        return ai_repaint.list_provider_models(provider, "k", base_url)


class ListingTest(unittest.TestCase):
    def test_a_service_compatible_with_openai_can_write_image_as_it_likes(self) -> None:
        answer = {"data": [{"id": name} for name in ("Qwen/Qwen-Image-Edit", "gpt-image-2.6-flare", "gpt-6-luna")]}
        self.assertEqual(
            [model["id"] for model in _listed("openai_compatible", answer, "https://service/v1")],
            ["Qwen/Qwen-Image-Edit", "gpt-image-2.6-flare"],
        )

    def test_the_default_comes_first(self) -> None:
        for provider, default in (("openai", ai_repaint.DEFAULT_OPENAI_MODEL), ("ark", ai_repaint.DEFAULT_ARK_MODEL)):
            others = ("gpt-image-2", "gpt-image-2.6-flare") if provider == "openai" else ("doubao-seedream-9-0-990101", "doubao-seedream-9-1-990101")
            answer = {"data": [{"id": others[0]}, {"id": default}, {"id": others[1]}]}
            with self.subTest(provider):
                self.assertEqual([model["id"] for model in _listed(provider, answer)], [default, *others])

    def test_ark_models_are_named_as_ark_names_them(self) -> None:
        answer = {"data": [
            {"id": f"{name}-{version}", "name": name, "version": version, "status": status}
            for name, version, status in (
                ("doubao-seedream-5-5", "261028", "Published"),
                ("doubao-seedream-5-0-flash", "260915", "Published"),
                ("doubao-seedream-5-0-pro", "260628", "Published"),
                ("doubao-seedream-4-0", "260415", "Published"),
                ("doubao-seedream-4-0", "250828", "Retiring"),
                ("doubao-seedream-4-5", "251128", "Shutdown"),
                ("doubao-seed-2-1-lite", "260915", "Published"),
            )
        ]}
        self.assertCountEqual(_listed("ark", answer), [
            {"id": "doubao-seedream-5-5-261028", "name": "Seedream 5.5"},
            {"id": "doubao-seedream-5-0-flash-260915", "name": "Seedream 5.0 Flash"},
            {"id": "doubao-seedream-5-0-pro-260628", "name": "Seedream 5.0 Pro"},
            {"id": "doubao-seedream-4-0-260415", "name": "Seedream 4.0"},
        ])

    def test_a_listing_that_fails_is_no_listing(self) -> None:
        # The app keeps the models it has. Given others in their place it took
        # them for the provider's, and changed the model that was picked.
        refused = HTTPError("https://provider", 401, "Unauthorized", Message(), io.BytesIO(b"{}"))
        self.addCleanup(refused.close)
        for provider in ("openai", "openai_compatible", "ark"):
            for error, words in ((refused, "HTTP Error 401: Unauthorized"), (URLError("offline"), "offline"), (TimeoutError("timed out"), "timed out")):
                said = io.StringIO()
                with self.subTest(provider, error=words), mock.patch.object(ai_repaint, "urlopen", side_effect=error), \
                        tempfile.TemporaryDirectory() as temp_dir, contextlib.redirect_stdout(said):
                    code = cli.main(["--catalog", str(Path(temp_dir) / "c.sqlite"), "list-ai-models", "--provider", provider, "--api-key", "secret"])
                    self.assertEqual(code, 0)  # with another the app runs it again, by itself
                    self.assertIn(words, json.loads(said.getvalue())["error"])

    def test_why_a_listing_failed_is_said_without_the_key(self) -> None:
        # A key pasted with a line break in it is no header, and what Python
        # says of it has all of it.
        for base_url in ("http://127.0.0.1:9/v1", "http://127.0.0.1:9/with a space"):
            said = io.StringIO()
            with self.subTest(base_url), tempfile.TemporaryDirectory() as temp_dir, contextlib.redirect_stdout(said):
                cli.main([
                    "--catalog", str(Path(temp_dir) / "c.sqlite"), "list-ai-models", "--provider", "openai_compatible",
                    "--api-key", "a-secret\nkey", "--base-url", base_url,
                ])
                self.assertTrue(json.loads(said.getvalue())["error"])
                self.assertNotIn("secret", said.getvalue())

    def test_a_listing_with_no_picture_model_is_empty(self) -> None:
        for provider in ("openai", "openai_compatible", "ark"):
            for answer in ({}, {"data": []}, {"data": [{"id": "gpt-6-luna"}]}):
                with self.subTest(provider, answer=answer):
                    self.assertEqual(_listed(provider, answer), [])


class SettingsTest(unittest.TestCase):
    """What a model is sent for the resolution and the strength picked."""

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.photo = Path(temp.name) / "photo.png"
        self.out = Path(temp.name) / "out.png"
        Image.new("RGB", (8, 6)).save(self.photo)
        self.answer = self.photo.read_bytes()

    def test_jimeng_is_told_the_strength_in_the_models_own_unit(self) -> None:
        scales: dict[str, list[float]] = {}

        def fake_submit(_vs, body, req_key):
            scales.setdefault(req_key, []).append(body["scale"])
            return self.answer, "image/png"

        with mock.patch.object(ai_repaint, "_jimeng_client", lambda ak, sk: object()), \
                mock.patch.object(ai_repaint, "_jimeng_submit_poll_extract", fake_submit):
            for model in ("jimeng_t2i_v40", "jimeng_seedream46_cvtob"):
                for scale in (0.0, 0.29, 1.0):
                    ai_repaint.run_jimeng_repaint(
                        self.photo, self.out, "p", access_key_id="a", secret_access_key="s", model=model, scale=scale,
                    )
        # 4.0 takes 0 to 1, 4.6 a whole number from 1 to 100.
        self.assertEqual(scales, {"jimeng_t2i_v40": [0.0, 0.29, 1.0], "jimeng_seedream46_cvtob": [1, 29, 100]})
        self.assertTrue(all(isinstance(scale, int) for scale in scales["jimeng_seedream46_cvtob"]))

    def test_a_base_url_may_end_in_a_slash(self) -> None:
        # The models are listed with it either way.
        urls: list[str] = []

        def fake_post(_label, url, *, data, headers):
            urls.append(url)
            return {"data": [{"b64_json": base64.b64encode(self.answer).decode()}]}

        with mock.patch.object(ai_repaint, "_post_image_api", fake_post):
            ai_repaint.run_openai_repaint(self.photo, self.out, "p", api_key="k", base_url="https://service/v1/")
            ai_repaint.run_openai_text_image(self.out, "p", api_key="k", base_url="https://service/v1/")
        self.assertEqual(urls, ["https://service/v1/images/edits", "https://service/v1/images/generations"])


if __name__ == "__main__":
    unittest.main()
