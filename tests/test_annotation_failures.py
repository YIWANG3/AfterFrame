"""What becomes of a photo sent to a service: the answers that can be used are,
whatever the model put around them, and any other ends with a code the app has a
sentence for (annotation.json `errors`), never with the service's own words.
The service is a real server on this machine."""
from __future__ import annotations

import io
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.request
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from media_workspace import annotation, cli
from media_workspace.db import connect, get_job, init_db
from media_workspace.db.jobs import create_job
from media_workspace.jobs.annotation_job import run_annotation_job

ROOT = Path(__file__).resolve().parents[1]
GOOD = json.dumps({"caption": "A garden", "tags": {"subject": ["garden"]}, "location": None, "detected_text": None})
SECRET = "sk-live-made-up"


def said(content, finish="stop", **message):
    return 200, {"choices": [{"finish_reason": finish, "message": {"role": "assistant", "content": content, **message}}]}


def refused(status, message, **error):
    return status, {"error": {"message": f"{message} ({SECRET})", **error}}


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.answer = said(GOOD)
        self.asked: list[dict] = []
        test = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                test.asked.append(body)
                status, answer = test.answer(body) if callable(test.answer) else test.answer
                raw = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
                self.send_response(status)
                self.send_header("content-length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1"
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.photo = self.root / "photo.jpg"
        Image.new("RGB", (40, 30), "green").save(self.photo)
        annotation._SHORT_ANSWERS.clear()

    def annotate(self, **change):
        return annotation.annotate(**{"image_paths": [self.photo], "provider": "openai_compatible", "api_key": SECRET,
                                      "model": "vision", "base_url": self.url, **change})

    def fails(self, answer=None, **change):
        """The code it ends with. Nothing the service said may be in the error."""
        if answer is not None:
            self.answer = answer
        with self.assertRaises(annotation.AnnotationError) as caught:
            self.annotate(**change)
        self.assertNotIn(SECRET, str(caught.exception))
        self.assertTrue(str(caught.exception).startswith(caught.exception.code))
        return caught.exception


class AnswerTest(ServiceTest):
    def test_the_answer_is_found_whatever_is_around_it(self):
        for name, answer in {
            "bare": said(GOOD),
            "fence": said(f"```json\n{GOOD}\n```"),
            "words": said(f"Here you go:\n{GOOD}\nHope this helps!"),
            "words with braces": said(f"Using {{subject}}:\n{GOOD}\nDone {{ok}}."),
            "thoughts": said(f"<think>I should answer {{caption, tags}}.</think>\n{GOOD}"),
            "thoughts without their first tag": said(f'Maybe {{"caption": "no"}}?</think>\n{GOOD}'),
            "thoughts beside it": said(GOOD, reasoning_content="Let me see {…}"),
            "parts": said([{"type": "text", "text": GOOD}]),
            "a list of one": said(f"[{GOOD}]"),
            "an example first": said(f'Example: {{"caption": "...", "tags": []}}\nFinal: {GOOD}'),
            "inside another": said(f'{{"result": {GOOD}}}'),
            "tags as objects": said('{"caption": "A garden", "tags": [{"tag": "garden"}]}'),
        }.items():
            with self.subTest(name):
                self.answer = answer
                result = self.annotate()
                self.assertEqual((result.caption, result.tags), ("A garden", ["garden"]))

    def test_no_usable_answer_says_so(self):
        for name, answer in {
            "nothing": said(""),
            "no text at all": said(None),
            "only thoughts": said("", "length", reasoning_content="Let me see"),
            "thoughts cut off": said("<think>I should look at", "length"),
            "a draft in thoughts cut off": said('<think>Try {"caption": "a beach"} or {"caption": "a pool"}? I', "length"),
            "prose": said("A nice garden."),
            "cut off": said(GOOD[:30], "length"),
            "no choices": (200, {"choices": []}),
        }.items():
            with self.subTest(name):
                self.assertEqual(self.fails(answer).code, "annotation_no_answer")

    def test_there_is_room_to_think(self):
        def thinks(body):
            return said(GOOD) if body["max_tokens"] >= 4000 else said("", "length", reasoning_content="Let me see")

        self.answer = thinks
        self.assertEqual(self.annotate().caption, "A garden")
        self.assertEqual(len(self.asked), 1)

    def test_a_service_that_allows_less_is_asked_as_before_and_remembered(self):
        for status, words in ((400, "Range of max_tokens should be [1, 2048]"), (422, "invalid parameter"),
                              (402, "requires more credits, or fewer max_tokens")):
            with self.subTest(words):
                annotation._SHORT_ANSWERS.clear()
                self.asked.clear()
                self.answer = lambda body, status=status, words=words: (
                    refused(status, words) if body["max_tokens"] > 1024 else said(GOOD))
                self.assertEqual(self.annotate().caption, "A garden")
                self.annotate()
                self.assertEqual([body["max_tokens"] for body in self.asked], [8192, 1024, 1024])

    def test_also_where_it_refuses_with_the_status_of_a_success(self):
        self.answer = lambda body: (200, {"error": {"message": "max_tokens must be less than or equal to 2048"}}) if (
            body["max_tokens"] > 1024) else said(GOOD)
        self.assertEqual(self.annotate().caption, "A garden")


class RefusalTest(ServiceTest):
    def test_each_refusal_has_its_reason(self):
        for status, words, code in (
            (401, "Incorrect API key provided", "annotation_key"),
            (403, "forbidden", "annotation_key"),
            (402, "Insufficient Balance", "annotation_balance"),
            (403, "Sorry, your account balance is insufficient", "annotation_balance"),
            (429, "You exceeded your current quota (insufficient_quota)", "annotation_balance"),
            (429, "余额不足或无可用资源包,请充值。", "annotation_balance"),
            (400, "Your credit balance is too low to access the API", "annotation_balance"),
            (403, "Arrearage: access denied", "annotation_balance"),
            (403, "AccountOverdueError", "annotation_balance"),
            (429, "Rate limit reached", "annotation_busy"),
            (429, "You exceeded your current quota. Quota exceeded for metric: requests per minute", "annotation_busy"),
            (503, "server busy, please try again", "annotation_busy"),
            (404, "model 'vision' not found", "annotation_model"),
            (400, "Model does not exist. Please check it carefully.", "annotation_model"),
            (400, "模型不存在，请检查模型代码。", "annotation_model"),
            (400, "this model does not support image input", "annotation_images"),
            (404, "No endpoints found that support image input", "annotation_images"),
            (400, "unknown variant `image_url`, expected `text`", "annotation_images"),
            (400, "Invalid content type. image_url is only supported by certain models.", "annotation_images"),
            (400, "vision is not a multimodal model", "annotation_images"),
            (400, "At most 0 image(s) may be provided in one request.", "annotation_images"),
            (400, "该模型不支持图片输入", "annotation_images"),
            (403, "Country, region, or territory not supported", "annotation_region"),
            (403, "This model is not available in your region.", "annotation_region"),
            (400, "User location is not supported for the API use.", "annotation_region"),
            (403, "error_type: content_policy_violation", "annotation_refused"),
            (403, "Your input was flagged", "annotation_refused"),
            (403, "limit_source: openrouter_guardrail_budget", "annotation_balance"),
            (400, "API key not valid. Please pass a valid API key.", "annotation_key"),
            (400, "图片包含敏感内容，请更换图片", "annotation_refused"),
            (400, "Invalid image_url: the image is too small", "annotation_service"),
            (400, "This image is not allowed by our content policy.", "annotation_refused"),
            (500, "image input is not supported", "annotation_images"),
            (500, "internal error", "annotation_service"),
            (400, "something else", "annotation_service"),
        ):
            with self.subTest(f"{status} {words}"):
                self.assertEqual(self.fails(refused(status, words)).code, code)

    def test_a_model_is_asked_for_where_the_service_needs_one(self):
        for status, words in ((400, "model is required"), (404, "The model `` does not exist.")):
            self.assertEqual(self.fails(refused(status, words), model="").code, "annotation_no_model")
        self.assertEqual(self.fails(refused(401, "no"), model="").code, "annotation_key")
        self.answer = said(GOOD)  # as of a server that runs one model
        self.assertEqual(self.annotate(model="").caption, "A garden")
        self.assertEqual(self.fails(provider="anthropic", model="").code, "annotation_no_model")

    def test_a_refusal_sent_as_a_success(self):
        self.assertEqual(self.fails((200, {"error": {"message": "Insufficient Balance", "code": 1113}})).code, "annotation_balance")

    def test_a_page_instead_of_an_answer_is_a_wrong_address(self):
        self.assertEqual(self.fails((200, b"<!doctype html><title>Home</title>")).code, "annotation_model")

    def test_nobody_there(self):
        self.server.shutdown()
        self.server.server_close()
        self.assertEqual(self.fails().code, "annotation_unreachable")

    def test_a_slow_answer_is_waited_for_and_then_called_slow(self):
        self.assertGreaterEqual(annotation.HTTP_TIMEOUT, 180)  # a local model is loaded first
        self.assertLess(annotation.HTTP_TIMEOUT, 600)  # a job without a sign of life that long is given up
        held = threading.Event()
        self.addCleanup(held.set)

        def slow(_body):
            held.wait(10)
            return said(GOOD)

        with patch.object(annotation, "HTTP_TIMEOUT", 0.3):
            self.assertEqual(self.fails(slow).code, "annotation_slow")

    def test_a_photo_that_cannot_be_read(self):
        self.assertEqual(self.fails(image_paths=[self.root / "gone.jpg"]).code, "annotation_photo")
        self.assertEqual(self.asked, [])

    def test_claude_is_worded_the_same(self):
        with patch.object(annotation, "ANTHROPIC_MESSAGES_URL", self.url):
            self.assertEqual(self.fails(refused(401, "invalid x-api-key"), provider="anthropic").code, "annotation_key")
            self.assertEqual(self.fails((200, {"content": []}), provider="anthropic").code, "annotation_no_answer")

    def test_testing_the_connection_ends_with_the_same_codes(self):
        def tested(**change):
            return annotation.test_connection(**{"provider": "openai_compatible", "api_key": SECRET, "base_url": self.url, **change})

        with patch.object(annotation, "fetch_openai_model_ids", return_value=["a", "b"]):
            self.assertEqual(tested(), {"ok": True, "count": 2})
        self.assertEqual(tested(provider="anthropic", api_key="")["code"], "annotation_key")
        with patch.object(annotation, "fetch_openai_model_ids", side_effect=ValueError(f"Invalid header value {SECRET}")):
            self.assertEqual(tested(), {"ok": False, "code": "annotation_model", "error": "ValueError"})
        self.server.shutdown()
        self.server.server_close()
        self.assertEqual(tested()["code"], "annotation_unreachable")

    def test_every_code_has_a_sentence_in_both_languages(self):
        source = (ROOT / "services/sidecar/src/media_workspace/annotation.py").read_text(encoding="utf-8")
        codes = set(annotation.re.findall(r'"(annotation_[a-z_]+)"', source))
        self.assertIn("annotation_key", codes)
        for locale in ("en", "zh-CN"):
            copy = json.loads((ROOT / f"apps/desktop/src/i18n/locales/{locale}/annotation.json").read_text(encoding="utf-8"))
            self.assertLessEqual(codes, set(copy["errors"]), locale)


class LocalAddressTest(ServiceTest):
    """With a system proxy on, macOS asks it also for localhost:11434, though localhost is on its list of exceptions."""

    def test_this_computer_and_the_network_around_it_are_asked_directly(self):
        from media_workspace.provider_http import _is_nearby

        for host in ("localhost", "127.0.0.1", "::1", "192.168.1.5", "10.0.0.8", "172.20.0.2", "studio.local", "nas"):
            self.assertTrue(_is_nearby(host), host)
        for host in ("api.openai.com", "8.8.8.8", "localhost.example.com", "2606:4700::1111"):
            self.assertFalse(_is_nearby(host), host)

    def test_a_proxy_is_not_asked_for_a_local_model(self):
        proxied = []

        class Proxy(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                self.rfile.read(int(self.headers["content-length"]))
                proxied.append(self.path)
                self.send_response(502)
                self.end_headers()

        proxy = ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
        threading.Thread(target=proxy.serve_forever, daemon=True).start()
        self.addCleanup(proxy.server_close)
        self.addCleanup(proxy.shutdown)
        with patch.object(urllib.request, "getproxies", lambda: {"http": f"http://127.0.0.1:{proxy.server_port}"}), \
             patch.object(urllib.request, "proxy_bypass", lambda *_args: False):
            self.assertEqual(self.annotate(base_url=self.url.replace("127.0.0.1", "localhost")).caption, "A garden")
            self.assertEqual(proxied, [])
            self.fails(base_url="http://service.invalid/v1")
        self.assertEqual(proxied, ["http://service.invalid/v1/chat/completions"])


class WhereItIsToldTest(ServiceTest):
    """One photo from the Inspector, and a batch: both end with the reason."""

    def setUp(self):
        super().setUp()
        self.catalog = self.root / "Library.afcatalog"
        self.catalog.mkdir()
        self.db = connect(self.catalog / "catalog.sqlite3")
        self.addCleanup(self.db.close)
        init_db(self.db)
        for i in range(4):
            photo = self.root / f"photo{i}.jpg"
            Image.new("RGB", (40, 30), (i, 0, 0)).save(photo)
            self.db.execute("""INSERT INTO assets
                (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key,
                 extension, fingerprint, file_size, modified_time, metadata_json)
                VALUES (?, 'image', ?, ?, ?, ?, '.jpg', ?, 1, '2026', '{}')""",
                (f"a{i}", str(photo), *[f"photo{i}"] * 3, f"fp{i}"))
        self.db.commit()

    def one(self):
        out = io.StringIO()
        with patch.dict(os.environ, {"MEDIA_WORKSPACE_API_KEY": SECRET, "MEDIA_WORKSPACE_BASE_URL": self.url}), redirect_stdout(out):
            code = cli.main(["--catalog", str(self.catalog), "annotate-asset", "--asset-id", "a0", "--image", str(self.photo),
                             "--provider", "openai_compatible", "--model", "vision"])
        self.assertEqual(code, 0)
        return json.loads(out.getvalue())

    def batch(self, max_workers=1, **change):
        job = create_job(self.db, "annotation", {})
        job_id = job["job_id"] if isinstance(job, dict) else job
        try:
            run_annotation_job(self.db, self.catalog, job_id, provider="openai_compatible", api_key=SECRET,
                               model="vision", base_url=self.url, max_workers=max_workers, **change)
        except annotation.AnnotationError:
            pass
        return get_job(self.db, job_id)

    def test_one_photo(self):
        self.assertEqual(self.one()["caption"], "A garden")
        self.answer = refused(401, "Incorrect API key provided")
        self.assertEqual(self.one(), {"problem": "annotation_key: HTTP 401"})
        self.assertEqual(len(self.asked), 2)

    def test_an_answer_with_nothing_to_keep_leaves_the_annotation_that_is_there(self):
        metadata = {"camera_make": "FUJIFILM", "gps_latitude": 20.87, "gps_longitude": -156.68}
        self.db.execute("UPDATE assets SET metadata_json = ? WHERE asset_id = 'a0'", (json.dumps(metadata),))
        self.db.commit()
        before = self.one()
        for name, answer in {
            "blank fields": '{"caption": "", "tags": []}',
            "blank after an example": 'Example: {"caption": "..."}\nFinal: {"caption": "", "tags": []}',
            "tags that can't be read": '[{"tags": "garden, snow"}]',
            "a blank form": '{"caption": "", "tags": {"weather": []}, "location": {"country": null, "confidence": 0}, "detected_text": null}',
            "tags without words": '{"tags": [{"tag": ""}]}',
            "a place, where the photo has its own": '{"location": {"country": "United Kingdom"}}',
            "a camera that it wasn't": '{"tags": {"gear": ["Canon"]}}',
        }.items():
            with self.subTest(name):
                self.answer = said(answer)
                self.assertEqual(self.one(), {"problem": "annotation_no_answer"})
                self.assertEqual(self.batch(asset_ids=["a0"], only_missing=False)["error"], "annotation_no_answer")
                self.assertEqual(annotation.get_annotation(self.db, "a0"), before)

        self.answer = said('{"location": {"country": " "}}')  # of a photo without a place of its own
        self.assertEqual(self.batch(asset_ids=["a1"])["error"], "annotation_no_answer")

    def test_a_photo_still_being_read_is_not_sent_once_the_service_refused(self):
        refusal, encode = threading.Event(), annotation.encode_image_for_llm
        mark_refused = annotation._refusal

        def encoded(path):
            if path.name != "photo0.jpg":
                refusal.wait(10)
                time.sleep(0.3)
            return encode(path)

        def told(*args):
            refusal.set()
            return mark_refused(*args)

        self.answer = refused(401, "no")
        with patch.object(annotation, "encode_image_for_llm", encoded), patch.object(annotation, "_refusal", told):
            self.assertEqual(self.batch(max_workers=3)["error"], "annotation_key: HTTP 401")
        self.assertEqual(len(self.asked), 1)

    def test_what_every_photo_would_end_with_ends_the_batch(self):
        for status, words, code in ((401, "no", "annotation_key"), (402, "no", "annotation_balance"),
                                    (404, "no", "annotation_model"), (403, "region not supported", "annotation_region"),
                                    (400, "API key not valid", "annotation_key"), (400, "image input is not supported", "annotation_images")):
            with self.subTest(code):
                self.asked.clear()
                self.answer = refused(status, words)
                job = self.batch()
                self.assertEqual(job["status"], "failed")
                self.assertEqual(job["error"].split(":")[0], code)
                self.assertEqual([error["asset_id"] for error in job["result"]["errors"]], ["a0"])
                # A second time only where fewer tokens may help.
                self.assertEqual(len(self.asked), 2 if code == "annotation_balance" else 1)

    def test_answers_on_their_way_are_kept_when_the_balance_runs_out(self):
        lock, refusing, count = threading.Lock(), threading.Event(), [0]

        def answer(body):
            with lock:
                count[0] += 1
                n = count[0]
            if n >= 3:  # the third photo, and its second try with fewer tokens
                if body["max_tokens"] == 1024:
                    refusing.set()
                return refused(402, "Insufficient Balance")
            refusing.wait(10)
            time.sleep(0.3)  # so that the batch hears of the refusal first
            return said(GOOD)

        self.answer = answer
        job = self.batch(max_workers=3)
        self.assertEqual((job["status"], job["error"]), ("failed", "annotation_balance: HTTP 402"))
        self.assertEqual((job["result"]["succeeded"], job["result"]["failed"]), (2, 1))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM asset_ai_annotations").fetchone()[0], 2)
        self.assertEqual(count[0], 4)  # the fourth photo was never sent

    def test_a_batch_in_which_nothing_worked_has_failed(self):
        self.answer = said("A nice garden.")
        job = self.batch()
        self.assertEqual((job["status"], job["error"]), ("failed", "annotation_no_answer"))
        self.assertEqual((job["result"]["succeeded"], job["result"]["failed"]), (0, 4))
        self.assertEqual({error["error"] for error in job["result"]["errors"]}, {"annotation_no_answer"})

    def test_a_photo_the_service_will_not_have_leaves_the_others_their_answers(self):
        self.answer = lambda _body: refused(400, "图片包含敏感内容，请更换图片") if len(self.asked) == 1 else said(GOOD)
        result = self.batch()["result"]
        self.assertEqual((result["succeeded"], result["failed"], result["reason"]), (3, 1, "annotation_refused: HTTP 400"))

    def test_one_bad_photo_leaves_the_others_their_answers(self):
        (self.root / "photo2.jpg").write_bytes(b"not a picture")
        job = self.batch()
        self.assertEqual((job["status"], job["result"]["succeeded"], job["result"]["failed"]), ("succeeded", 3, 1))
        self.assertEqual(job["result"]["errors"], [{"asset_id": "a2", "error": "annotation_photo"}])


if __name__ == "__main__":
    unittest.main()
