"""Which of Google's models AI Repaint offers, and which of them are told a
size. No request leaves the machine: the listing is one written here, with the
ids of Google's documentation of December 2026."""
from __future__ import annotations

import base64
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import URLError
from urllib.request import Request

from PIL import Image

from media_workspace import ai_repaint

PICTURES = ["generateContent", "countTokens", "batchGenerateContent"]
LISTING = [
    ("gemini-2.5-flash", "Gemini 2.5 Flash", PICTURES),
    ("gemini-2.5-flash-image", "Nano Banana", PICTURES),
    ("gemini-flash-latest", "Gemini Flash Latest", PICTURES),
    ("gemini-2.5-flash-preview-tts", "Gemini 2.5 Flash Preview TTS", PICTURES),
    ("gemini-3-pro-image-preview", "Nano Banana Pro", PICTURES),
    ("gemini-3-pro-image", "Nano Banana Pro", PICTURES),
    ("gemini-3.1-flash-image", "Nano Banana 2", PICTURES),
    ("gemini-3.1-flash-lite-image", "Nano Banana 2 Lite", PICTURES),
    ("gemini-nano-banana-2.1", "Nano Banana 2.1", PICTURES),
    ("gemini-nano-banana-3", "Nano Banana 3", PICTURES),
    ("gemini-embedding-001", "Gemini Embedding 1", ["embedContent"]),
    ("imagen-4.0-generate-001", "Imagen 4", ["predict"]),
]


class GeminiListingTest(unittest.TestCase):
    def test_the_models_that_draw_pictures_are_offered_and_no_others(self) -> None:
        asked: list[Request] = []

        def answer(request: Request, timeout: float) -> io.BytesIO:
            asked.append(request)
            return io.BytesIO(json.dumps({"models": [
                {"name": f"models/{model}", "displayName": name, "supportedGenerationMethods": methods}
                for model, name, methods in LISTING
            ]}).encode())

        with mock.patch.object(ai_repaint, "urlopen", answer):
            models = ai_repaint.list_provider_models("nanobanana", "k")
        self.assertEqual(models, [
            {"id": "gemini-2.5-flash-image", "name": "Nano Banana"},
            {"id": "gemini-3-pro-image", "name": "Nano Banana Pro"},
            {"id": "gemini-3.1-flash-image", "name": "Nano Banana 2"},
            {"id": "gemini-3.1-flash-lite-image", "name": "Nano Banana 2 Lite"},
            {"id": "gemini-nano-banana-2.1", "name": "Nano Banana 2.1"},
            {"id": "gemini-nano-banana-3", "name": "Nano Banana 3"},
        ])
        # Google lists more than the 50 that come unasked, and the rest would be missing.
        self.assertEqual([request.full_url for request in asked], [f"{ai_repaint.GEMINI_API_BASE}/models?pageSize=1000"])

    def test_without_the_listing_the_default_is_offered_first(self) -> None:
        with mock.patch.object(ai_repaint, "urlopen", side_effect=URLError("offline")):
            models = ai_repaint.list_provider_models("nanobanana", "k")
        self.assertEqual(models[0]["id"], ai_repaint.DEFAULT_GEMINI_MODEL)
        # Google shuts a preview down soon after its model is out.
        self.assertEqual([model["id"] for model in models if "preview" in model["id"]], [])


class GeminiImageSizeTest(unittest.TestCase):
    def test_a_size_is_sent_to_the_models_that_take_one(self) -> None:
        picture = io.BytesIO()
        Image.new("RGB", (8, 6)).save(picture, "PNG")
        inline = {"inlineData": {"mimeType": "image/png", "data": base64.b64encode(picture.getvalue()).decode()}}
        sent: list[dict] = []

        def fake_post(_label, _url, *, data, headers):
            sent.append(json.loads(data)["generationConfig"]["imageConfig"])
            return {"candidates": [{"content": {"parts": [inline]}}]}

        with tempfile.TemporaryDirectory() as temp_dir, mock.patch.object(ai_repaint, "_post_image_api", fake_post):
            photo = Path(temp_dir) / "photo.png"
            photo.write_bytes(picture.getvalue())
            for model, is_told in {
                "gemini-nano-banana-3": True,
                "gemini-nano-banana-2.1": True,
                "gemini-3.1-flash-image": True,
                "gemini-3-pro-image": True,
                "gemini-3-pro-image-preview": True,
                # At 1K alone.
                "gemini-3.1-flash-lite-image": False,
                "gemini-2.5-flash-image": False,
            }.items():
                with self.subTest(model):
                    ai_repaint.run_nanobanana_repaint(
                        photo, photo.with_name("out.png"), "p", api_key="k", model=model, aspect_ratio="4:3", image_size="4K",
                    )
                    self.assertEqual(sent.pop(), {"aspectRatio": "4:3", **({"imageSize": "4K"} if is_told else {})})


if __name__ == "__main__":
    unittest.main()
