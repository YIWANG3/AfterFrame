"""The ChatGPT plan adapter (annotation.call_chatgpt) against a local fake of
the Responses API, and how a batch treats plan-wide failures."""

import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from media_workspace import annotation
from media_workspace.db import connect, init_db

ANSWER = {"caption": "A tower at night", "tags": ["tower", "night"]}


def sse(*events):
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


def completed_stream(text):
    half = len(text) // 2
    return sse(
        {"type": "response.created", "response": {"id": "r1"}},
        {"type": "response.output_text.delta", "delta": text[:half]},
        {"type": "response.output_text.delta", "delta": text[half:]},
        {"type": "response.completed", "response": {"id": "r1", "usage": {"input_tokens": 500, "output_tokens": 120}}},
    )


class FakeResponses:
    """One scripted reply per test: (status, content-type, body bytes)."""

    def __init__(self):
        self.requests = []
        self.reply = (200, "text/event-stream", completed_stream(json.dumps(ANSWER)))
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"]))
                owner.requests.append({"path": self.path, "auth": self.headers.get("authorization"), "body": json.loads(body)})
                status, ctype, payload = owner.reply
                self.send_response(status)
                self.send_header("content-type", ctype)
                self.send_header("x-request-id", "req_test")
                self.send_header("content-length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class CallChatGPTTest(unittest.TestCase):
    def setUp(self):
        self.fake = FakeResponses()

    def tearDown(self):
        self.fake.close()

    def call(self):
        return annotation.call_chatgpt(
            access_token="tok", model="gpt-test", system_prompt="SYSTEM",
            images=[("aGVsbG8=", "image/jpeg")], prompt_text="Annotate", base_url=self.fake.base_url,
        )

    def test_streams_the_text_and_sends_what_the_plan_route_requires(self):
        self.assertEqual(json.loads(self.call()), ANSWER)
        req = self.fake.requests[0]
        self.assertEqual(req["path"], "/v1/responses")
        self.assertEqual(req["auth"], "Bearer tok")
        body = req["body"]
        self.assertIs(body["store"], False)
        self.assertIs(body["stream"], True)
        self.assertEqual(body["instructions"], "SYSTEM")
        self.assertEqual(body["model"], "gpt-test")
        content = body["input"][0]["content"]
        self.assertEqual(content[0], {"type": "input_image", "image_url": "data:image/jpeg;base64,aGVsbG8="})
        self.assertEqual(content[1], {"type": "input_text", "text": "Annotate"})
        for refused in ("temperature", "max_output_tokens", "metadata", "user", "previous_response_id"):
            self.assertNotIn(refused, body)
        self.assertNotIn("system", [item.get("role") for item in body["input"]])

    def test_usage_limit_before_the_stream(self):
        error = {"error": {"code": "subscription_sharing_usage_limit_exceeded", "message": "limit"}}
        self.fake.reply = (429, "application/json", json.dumps(error).encode())
        with self.assertRaises(annotation.ChatGPTUsageLimitError) as caught:
            self.call()
        self.assertTrue(str(caught.exception).startswith("chatgpt_usage_limit:"))

    def test_usage_limit_inside_the_stream(self):
        self.fake.reply = (200, "text/event-stream", sse(
            {"type": "response.output_text.delta", "delta": "{"},
            {"type": "response.failed", "response": {"error": {"code": "subscription_sharing_usage_limit_exceeded", "message": "limit"}}},
        ))
        with self.assertRaises(annotation.ChatGPTUsageLimitError):
            self.call()

    def test_refused_token_means_signed_out(self):
        self.fake.reply = (401, "application/json", json.dumps({"detail": "Unauthorized sk-made-up"}).encode())
        with self.assertRaises(annotation.ChatGPTAuthError) as caught:
            self.call()
        self.assertEqual(str(caught.exception), "chatgpt_signed_out: (request req_test)")

    def test_plan_not_eligible(self):
        error = {"error": {"code": "subscription_sharing_user_not_eligible", "message": "no"}}
        self.fake.reply = (403, "application/json", json.dumps(error).encode())
        with self.assertRaises(annotation.ChatGPTNotEligibleError):
            self.call()

    def test_other_errors_stay_per_photo(self):
        error = {"error": {"code": "subscription_sharing_unsupported_capability", "param": "reasoning"}}
        self.fake.reply = (400, "application/json", json.dumps(error).encode())
        with self.assertRaises(RuntimeError) as caught:
            self.call()
        self.assertNotIsInstance(caught.exception, annotation.ChatGPTPlanError)
        self.assertIn("subscription_sharing_unsupported_capability", str(caught.exception))

    def test_a_stream_that_ends_without_completed_is_a_failure(self):
        self.fake.reply = (200, "text/event-stream", sse({"type": "response.output_text.delta", "delta": "{}"}))
        with self.assertRaisesRegex(RuntimeError, "response.completed"):
            self.call()

    def test_annotate_routes_chatgpt_and_parses_the_answer(self):
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / "a.jpg"
            from PIL import Image
            Image.new("RGB", (32, 24), "navy").save(image)
            result = annotation.annotate(image_paths=[image], provider="chatgpt", api_key="tok",
                                         model="gpt-test", base_url=self.fake.base_url)
        self.assertEqual(result.caption, "A tower at night")
        self.assertEqual(result.tags, ["tower", "night"])
        self.assertEqual(result.provider, "chatgpt")

    def test_annotate_without_a_token_is_signed_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / "a.jpg"
            from PIL import Image
            Image.new("RGB", (8, 8)).save(image)
            with self.assertRaises(annotation.ChatGPTAuthError):
                annotation.annotate(image_paths=[image], provider="chatgpt", api_key=None, model="m")
        self.assertEqual(self.fake.requests, [])


class ChatGPTBatchTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.db = connect(self.root / "catalog.sqlite3")
        init_db(self.db)
        for i in range(5):
            self.db.execute("""INSERT INTO assets
                (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key,
                 extension, fingerprint, file_size, modified_time, metadata_json)
                VALUES (?, 'image', ?, ?, ?, ?, '.jpg', ?, 1, '2026', '{}')""",
                (f"a{i}", f"/photo{i}.jpg", f"photo{i}", f"photo{i}", f"photo{i}", f"fp{i}"))
        self.db.commit()
        self.rows = self.db.execute("SELECT * FROM assets ORDER BY asset_id").fetchall()

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def result(self):
        return annotation.AnnotationResult("caption", ["tag"], provider="chatgpt", model="m")

    def test_usage_limit_stops_the_batch_and_keeps_what_was_saved(self):
        calls = []

        def fake_annotate(**kwargs):
            calls.append(kwargs["image_paths"][0])
            if len(calls) > 2:
                raise annotation.ChatGPTUsageLimitError("limit")
            return self.result()

        with patch.object(annotation, "annotate", side_effect=fake_annotate):
            with self.assertRaises(annotation.ChatGPTUsageLimitError):
                annotation.annotate_batch(self.db, self.root, self.rows, provider="chatgpt",
                                          api_key="tok", model="m", max_workers=1)
        self.assertEqual(len(calls), 3, "the batch stops at the first limit, the rest never go out")
        saved = self.db.execute("SELECT COUNT(*) FROM asset_ai_annotations").fetchone()[0]
        self.assertEqual(saved, 2)

    def test_ordinary_failures_do_not_stop_the_batch(self):
        def fake_annotate(**kwargs):
            if kwargs["image_paths"][0].name == "photo1.jpg":
                raise RuntimeError("ChatGPT HTTP 400: bad image")
            return self.result()

        with patch.object(annotation, "annotate", side_effect=fake_annotate):
            out = annotation.annotate_batch(self.db, self.root, self.rows, provider="chatgpt",
                                            api_key="tok", model="m", max_workers=1)
        self.assertEqual((out["succeeded"], out["failed"]), (4, 1))

    def test_the_key_file_is_read_before_every_photo(self):
        key_file = self.root / "token"
        key_file.write_text("tok-1\n")
        seen = []

        def fake_annotate(**kwargs):
            seen.append(kwargs["api_key"])
            key_file.write_text(f"tok-{len(seen) + 1}")  # the app refreshed it meanwhile
            return self.result()

        with patch.object(annotation, "annotate", side_effect=fake_annotate):
            annotation.annotate_batch(self.db, self.root, self.rows[:3], provider="chatgpt",
                                      api_key=None, api_key_file=key_file, model="m", max_workers=1)
        self.assertEqual(seen, ["tok-1", "tok-2", "tok-3"])

    def test_a_missing_key_file_reads_as_signed_out(self):
        with self.assertRaises(annotation.ChatGPTAuthError):
            annotation.read_api_key_file(self.root / "gone")


if __name__ == "__main__":
    unittest.main()
