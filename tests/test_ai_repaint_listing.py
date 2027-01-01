"""The models AI Repaint offers for OpenAI, the services compatible with it and
Ark, what a listing that failed says, and what is sent to a model that takes
other settings than its siblings. Google's are in test_ai_repaint_models.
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
from http.client import IncompleteRead
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError

from PIL import Image

from media_workspace import ai_repaint, cli


def _listed(provider: str, answer: dict, base_url: str | None = None) -> list[dict[str, str]]:
    with mock.patch.object(ai_repaint, "ask_provider", lambda _request, timeout: io.BytesIO(json.dumps(answer).encode())):
        return ai_repaint.list_provider_models(provider, "k", base_url)


class ListingTest(unittest.TestCase):
    def test_a_compatible_service_has_all_its_models_the_known_picture_models_first(self) -> None:
        names = ("gpt-6-luna", "jimeng_t2v_v30", "jimeng_i2v_first_v30", "wan-image-to-video", "Qwen/Qwen-Image-Edit", "a-new-one", "black-forest-labs/FLUX.2-pro", "doubao-seedream-5-5", "nano-banana-3", "jimeng_t2i_v40", "jimeng_i2i_seed3_tilesr_cvtob")
        answer = {"data": [{"id": name} for name in names]}
        self.assertEqual(
            [model["id"] for model in _listed("openai_compatible", answer, "https://service/v1")],
            ["Qwen/Qwen-Image-Edit", "black-forest-labs/FLUX.2-pro", "doubao-seedream-5-5", "nano-banana-3", "jimeng_t2i_v40",
             "jimeng_i2i_seed3_tilesr_cvtob", "gpt-6-luna", "jimeng_t2v_v30", "jimeng_i2v_first_v30", "wan-image-to-video", "a-new-one"],
        )

    def test_openai_has_its_picture_models(self) -> None:
        answer = {"data": [{"id": name} for name in ("gpt-6-luna", "gpt-image-2.6-flare", "sora-3")]}
        self.assertEqual([model["id"] for model in _listed("openai", answer)], ["gpt-image-2.6-flare"])

    def test_the_default_comes_first(self) -> None:
        for provider, default in (
            ("openai", ai_repaint.DEFAULT_OPENAI_MODEL), ("openai_compatible", ai_repaint.DEFAULT_OPENAI_MODEL), ("ark", ai_repaint.DEFAULT_ARK_MODEL),
        ):
            others = ("gpt-image-2", "gpt-image-2.6-flare") if provider != "ark" else ("doubao-seedream-9-0-990101", "doubao-seedream-9-1-990101")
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

    def test_a_listing_that_fails_says_why_and_is_no_list(self) -> None:
        # The app keeps the models it has. Given others in their place it took
        # them for the provider's, and changed the model that was picked.
        def refused(status: int) -> HTTPError:
            error = HTTPError("https://provider", status, "No", Message(), io.BytesIO(b"{}"))
            self.addCleanup(error.close)
            return error

        for provider, error, why in (
            *((provider, refused(401), {"reason": "key", "status": 401}) for provider in ("nanobanana", "openai", "openai_compatible", "ark")),
            ("nanobanana", refused(400), {"reason": "key", "status": 400}),  # what Google says of a wrong key
            ("openai", refused(400), {"reason": "refused", "status": 400}),
            ("openai", refused(403), {"reason": "refused", "status": 403}),  # the key can be right, and not for this
            ("openai", refused(503), {"reason": "refused", "status": 503}),
            ("ark", URLError("offline"), {"reason": "offline", "status": None}),
            ("ark", TimeoutError("timed out"), {"reason": "offline", "status": None}),
            ("openai", IncompleteRead(b""), {"reason": "offline", "status": None}),
        ):
            with self.subTest(provider, error=error), mock.patch.object(ai_repaint, "ask_provider", side_effect=error):
                self.assertEqual(self._said(provider), {"error": why})
        with mock.patch.object(ai_repaint, "ask_provider", lambda _request, timeout: io.BytesIO(b"<html>")):
            self.assertEqual(self._said("openai"), {"error": {"reason": "noList", "status": None}})

    def test_why_a_listing_failed_is_said_without_the_key(self) -> None:
        # A key pasted with a line break in it is no header, and what Python
        # says of it has all of it.
        for base_url in ("http://127.0.0.1:9/v1", "http://127.0.0.1:9/with a space", "no-address"):
            with self.subTest(base_url):
                self.assertEqual(self._said("openai_compatible", "a-secret\nkey", base_url), {"error": {"reason": "offline", "status": None}})

    def test_a_listing_in_no_known_shape_is_none(self) -> None:
        for provider, answer in (
            ("nanobanana", ["a list"]), ("nanobanana", {"models": ["gemini-image"]}),
            ("openai", ["a list"]), ("openai_compatible", {"data": ["flux"]}), ("ark", {"data": 1}),
        ):
            response = io.BytesIO(json.dumps(answer).encode())
            with self.subTest(provider, answer=answer), mock.patch.object(ai_repaint, "ask_provider", return_value=response):
                self.assertEqual(self._said(provider), {"error": {"reason": "noList", "status": None}})

    def test_a_model_without_a_name_is_left_out(self) -> None:
        data = [{"id": {"nested": "image"}}, {"id": " "}, {"id": None}, {}, {"id": "flux"}]
        self.assertEqual(_listed("openai_compatible", {"data": data}), [{"id": "flux", "name": "flux"}])

    def _said(self, provider: str, key: str = "k", base_url: str = "https://service/v1") -> object:
        said = io.StringIO()
        with tempfile.TemporaryDirectory() as temp_dir, contextlib.redirect_stdout(said):
            catalog = Path(temp_dir) / "c.afcatalog"
            code = cli.main([
                "--catalog", str(catalog), "list-ai-models", "--provider", provider, "--api-key", key, "--base-url", base_url,
            ])
            self.assertFalse(catalog.exists())  # Settings can be opened before a catalog is
        self.assertEqual(code, 0)  # with another the app runs it again, by itself
        return json.loads(said.getvalue())

    def test_a_listing_with_no_picture_model_is_empty(self) -> None:
        text = {"id": "gpt-6-luna", "name": "models/gemini-4-pro", "supportedGenerationMethods": ["generateContent"]}
        for provider, key in (("nanobanana", "models"), ("openai", "data"), ("ark", "data"), ("openai_compatible", "data")):
            # A compatible service has the text models too, as nothing says what they are.
            for answer in ({}, {key: []}, *([] if provider == "openai_compatible" else [{key: [text]}])):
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
