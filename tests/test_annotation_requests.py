"""What the Anthropic and OpenAI-compatible adapters send, by service and model,
and where Claude's model list comes from."""

import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from media_workspace import annotation

CALL = {"api_key": "k", "system_prompt": "SYSTEM", "images": [("aGVsbG8=", "image/jpeg")], "prompt_text": "Annotate"}
LIMITS = ("max_tokens", "max_completion_tokens", "reasoning_effort", "output_config")
KNOWN = ["claude-sonnet-5-6", "claude-haiku-4-5", "claude-opus-5-6"]


def sent(call, reply, **kwargs):
    """The request's address, how it limits the answer, and the text read from the reply."""
    with patch.object(annotation, "ask_provider", return_value=io.BytesIO(json.dumps(reply).encode())) as ask:
        text = call(**CALL, **kwargs)
    request = ask.call_args.args[0]
    body = json.loads(request.data)
    assert body["model"] == kwargs["model"]
    return request.full_url, {key: body[key] for key in LIMITS if key in body}, text


class AnnotationRequestTest(unittest.TestCase):
    def openai(self, base_url, model):
        reply = {"choices": [{"message": {"content": "ANSWER"}}]}
        return sent(annotation.call_openai_compatible, reply, base_url=base_url, model=model)

    def test_openai_has_room_to_think_and_thinks_little(self):
        for host in ("api.openai.com", "eu.api.openai.com"):
            self.assertEqual(self.openai(f"https://{host}/v1", "gpt-6-luna"), (
                f"https://{host}/v1/chat/completions",
                {"max_completion_tokens": 8192, "reasoning_effort": "low"},
                "ANSWER",
            ))

    def test_openai_models_that_may_not_think_get_no_effort(self):
        for model in ("gpt-4o", "gpt-5.2-chat-latest"):
            _, limits, _ = self.openai("https://api.openai.com/v1", model)
            self.assertEqual(limits, {"max_completion_tokens": 8192}, model)

    def test_other_services_have_room_to_think_too(self):
        for base_url in (
            "http://localhost:11434/v1",
            "https://openrouter.ai/api/v1",
            "https://generativelanguage.googleapis.com/v1beta/openai",
            "https://notapi.openai.com.example/v1",
        ):
            _, limits, _ = self.openai(base_url, "gpt-6-luna")
            self.assertEqual(limits, {"max_tokens": 8192}, base_url)

    def test_claude_has_room_to_think_and_thinks_little(self):
        reply = {"content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "ANSWER"}]}
        room = {"max_tokens": 8192}
        low = {**room, "output_config": {"effort": "low"}}
        for model, limits in (
            ("claude-sonnet-5-6", low), ("claude-opus-5-6", low), ("claude-haiku-5-5", low),
            # These refuse the effort, or only think when asked to.
            ("claude-haiku-4-5", room), ("claude-haiku-4-5-20251001", room), ("claude-sonnet-4-6", room),
        ):
            self.assertEqual(sent(annotation.call_anthropic, reply, model=model),
                             ("https://api.anthropic.com/v1/messages", limits, "ANSWER"), model)

    def test_claude_models_come_from_the_service(self):
        listed = {"data": [{"id": "claude-sonnet-5-6"}, {"id": "claude-haiku-4-5-20251001"}]}
        with patch.object(annotation, "ask_provider", return_value=io.BytesIO(json.dumps(listed).encode())) as ask:
            models = annotation.list_models(provider="anthropic", api_key="k")
        self.assertEqual([m["id"] for m in models], ["claude-sonnet-5-6", "claude-haiku-4-5-20251001"])
        request = ask.call_args.args[0]
        self.assertEqual((request.get_method(), request.host, request.selector), ("GET", "api.anthropic.com", "/v1/models?limit=1000"))
        self.assertEqual(request.get_header("X-api-key"), "k")

    def test_claude_models_are_known_where_the_service_cannot_be_asked(self):
        known = [{"id": m, "label": m} for m in KNOWN]
        with patch.object(annotation, "ask_provider", side_effect=URLError("offline")):
            self.assertEqual(annotation.list_models(provider="anthropic", api_key="k"), known)
        with patch.object(annotation, "ask_provider") as ask:
            self.assertEqual(annotation.list_models(provider="anthropic", api_key=None), known)
        ask.assert_not_called()

    def test_testing_claude_needs_no_model(self):
        with patch.object(annotation, "ask_provider", return_value=io.BytesIO(b'{"data": []}')) as ask:
            self.assertEqual(annotation.test_connection(provider="anthropic", api_key="k"), {"ok": True, "count": 0})
        self.assertIsNone(ask.call_args.args[0].data)
        refused = HTTPError("https://api.anthropic.com/v1/models", 401, "Unauthorized", None, io.BytesIO(b"invalid x-api-key"))
        with patch.object(annotation, "ask_provider", side_effect=refused):
            self.assertEqual(annotation.test_connection(provider="anthropic", api_key="k"),
                             {"ok": False, "code": "annotation_key", "error": "HTTP 401: invalid x-api-key"})


if __name__ == "__main__":
    unittest.main()
