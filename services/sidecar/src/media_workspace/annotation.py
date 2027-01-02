"""LLM auto-annotation: caption, tags, and location guess for an image.

Single-asset path (no job system) — keeps it simple for the MVP. Batch can
build on top by looping with a job for progress.

Providers:
    - anthropic            (Claude, vision via messages API)
    - openai               (GPT, vision via chat completions)
    - google               (Gemini vision)
    - openai_compatible    (Ollama or any OpenAI-compatible /v1 endpoint)
    - chatgpt              (the user's ChatGPT plan, Responses API, see call_chatgpt)

Schema written:
    asset_ai_annotations   one row per asset, latest only
    asset_tags             flat tag table, one row per (asset, tag)
"""

from __future__ import annotations

import base64
import io
import json
import re
import shutil
import sqlite3
import tempfile
import threading
import urllib.error
import urllib.request
from collections import Counter
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from http.client import HTTPException
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from . import raw_decode, video
from .ai_repaint import fetch_openai_model_ids
from .annotation_gear import GearCheck
from .annotation_location import asset_gps_location, effective_location, gps_location
from .db.annotations import (
    annotation_row,
    fillable_groups,
    forget_location_guess,
    location_source,
    metadata_json,
    put_annotation,
    replace_ai_tags,
)
from .db.tags import (  # noqa: F401 — the tag writes live in db/tags.py; re-exported for callers and tests
    TagResolver,
    add_asset_tag,
    add_asset_tags,
    ensure_tag,
    get_asset_tags,
    list_top_tags,
    normalize_tag,
    remove_asset_tag,
    reuse_hints,
)
from .file_types import is_raw_file
from .imaging import register_heif
from .provider_http import SentElsewhereError, ask_provider

try:
    from PIL import Image, ImageOps  # noqa: F401 — needed for image preprocessing
except ImportError as exc:  # pragma: no cover
    raise SystemExit("Pillow is required for annotation. Install: pip install Pillow") from exc

register_heif()  # lets PIL.Image.open handle HEIC/HEIF, and importing imaging JPEG XL

# Panoramas and stitched exports routinely exceed PIL's 89-megapixel
# decompression-bomb default (a ~98 MP pano warns today and would hard-fail at
# 2× the limit). These are the user's own local files and we downscale to
# THUMB_MAX_EDGE immediately, so the DoS guard doesn't apply here.
Image.MAX_IMAGE_PIXELS = None


# ── Constants ────────────────────────────────────────────────────────────────

THUMB_MAX_EDGE = 512
JPEG_QUALITY = 85
# How long a service may say nothing. A local one loads its model first, and one that
# thinks sends nothing until it is done. A job without a sign of life for ten
# minutes is given up (db/jobs.py), so it has to be less than that.
HTTP_TIMEOUT = 300
# The limit for a whole answer. Many models think before they answer, and that
# counts too.
MAX_ANSWER_TOKENS = 8192
# For a service that refuses so many: what all were asked for before.
SHORT_ANSWER_TOKENS = 1024
DEFAULT_MAX_TAGS = 10
DEFAULT_MAX_CAPTION_CHARS = 200
# v2: location gained structured admin1/locality (v1 had a fuzzy "region").
# The offline geo resolver reads both shapes.
ANNOTATION_SCHEMA_VERSION = 2

# The system prompt's text is data, shared with the web build (which has no
# sidecar): apps/desktop/src/api/browser/llm.js reads the same file through a
# Vite alias, so a wording change lands on both sides at once.
_PROMPT_PATH = Path(__file__).parent / "data" / "annotation_prompt.json"
_PROMPT: dict[str, Any] = json.loads(_PROMPT_PATH.read_text(encoding="utf-8"))
# How many existing tags to inject into the prompt as "prefer these"
TAG_REUSE_HINT_LIMIT = int(_PROMPT["tag_reuse_hint_limit"])


# ── Result type ──────────────────────────────────────────────────────────────

@dataclass
class AnnotationResult:
    caption: str
    tags: list[str]
    # The group the model put each tag under (a tag_groups id), when it
    # answered in groups; a tag it filed under "other" is absent here.
    tag_groups: dict[str, str] = field(default_factory=dict)
    location: dict[str, Any] | None = None  # v2: {"country", "admin1", "locality", "landmark", "confidence"}
    detected_text: str | None = None
    raw_response: str = ""
    provider: str = ""
    model: str = ""


# ── Failures ─────────────────────────────────────────────────────────────────

class AnnotationError(RuntimeError):
    """A photo got no annotation. `code` is what the app shows the user a sentence
    for (src/i18n …/annotation.json errors.*), and the message begins with it. What
    the service said is never in it: that can hold the key, or the whole request."""

    code = "annotation_failed"

    def __init__(self, message: str = "", *, code: str | None = None) -> None:
        self.code = code or self.code
        # For a batch: what became of its photos until then (the job's result).
        self.result: dict[str, Any] = {}
        super().__init__(f"{self.code}: {message}" if message else self.code)


class EveryPhotoError(AnnotationError):
    """A failure that every following request would hit too, so a batch stops
    instead of running through its queue."""


# What services say for the same thing, in their words and with their status.
# Checked in this order: "balance" before the key, as some answer 403 for both.
_NO_BALANCE = re.compile(
    r"insufficient.{0,20}(balance|quota|credit|fund)|(balance|credit|quota).{0,30}(insufficient|too low|exceeded|exhausted)"
    r"|exceeded.{0,20}quota|arrear|overdue|_budget|_key_limit|余额|欠费", re.IGNORECASE)
_PER_MINUTE = re.compile(r"per.?minute|rate.?limit", re.IGNORECASE)
# Of the model. That a service won't have one picture ("图片包含敏感内容") is another matter.
_NO_IMAGES = re.compile(
    r"\b(no|not|\w+n.t)\b.{0,30}(support|accept|allow).{0,30}(image|vision|multi-?modal|modalit)"
    r"|(image|vision|multi-?modal|modalit).{0,40}(not (supported|enabled)|unsupported|only supported)"
    r"|not a (multi-?modal|vision)|variant .?image_url|at most 0 image"
    r"|不支持.{0,12}(图|视觉|多模态)|(图片|图像|视觉|多模态).{0,12}不支持", re.IGNORECASE)
_NOT_HERE = re.compile(
    r"(country|region|territory|location).{0,20}not (supported|available)|not available in your (country|region)"
    r"|unsupported.(country|region)", re.IGNORECASE)
_NOT_THIS_PHOTO = re.compile(
    r"content.?policy|content.?filter|moderation|flagged|safety|sensitive.?content|inappropriate|敏感|违规", re.IGNORECASE)
_BAD_KEY = re.compile(r"api.?key.{0,20}(not valid|invalid|expired)|invalid.{0,10}api.?key", re.IGNORECASE)
_NO_MODEL = re.compile(r"model.{0,80}(not found|not exist|no such)|(no such|unknown|invalid) model|模型不存在", re.IGNORECASE | re.DOTALL)


def _refusal(status: int | None, body: str) -> AnnotationError:
    """Why a service refused, from its status and what it said."""
    words = body
    try:
        error = json.loads(body)
        error = error.get("error") or error
        words = json.dumps(error, ensure_ascii=False) if isinstance(error, dict) else str(error)
    except (ValueError, AttributeError):
        pass
    if status and 300 <= status < 400:  # led elsewhere, and not followed: `body` is the status in words
        return EveryPhotoError(f"HTTP {status}: {body}", code="annotation_model")
    detail = f"HTTP {status}" if status else ""
    if status == 429 and _PER_MINUTE.search(words):  # Google calls this a quota too
        return AnnotationError(detail, code="annotation_busy")
    if status == 402 or _NO_BALANCE.search(words):
        return EveryPhotoError(detail, code="annotation_balance")
    if _NOT_HERE.search(words):
        return EveryPhotoError(detail, code="annotation_region")
    if status in (None, 400, 403, 422) and _NOT_THIS_PHOTO.search(words):
        return AnnotationError(detail, code="annotation_refused")
    if status in (401, 403) or _BAD_KEY.search(words):
        return EveryPhotoError(detail, code="annotation_key")
    if status in (429, 503, 529):
        return AnnotationError(detail, code="annotation_busy")
    if _NO_MODEL.search(words):
        return EveryPhotoError(detail, code="annotation_model")
    if _NO_IMAGES.search(words):
        return EveryPhotoError(detail, code="annotation_images")
    if status == 404:
        return EveryPhotoError(detail, code="annotation_model")
    return AnnotationError(detail, code="annotation_service")


@contextmanager
def _on_the_way() -> Iterator[None]:
    """Around a request and the reading of its answer: what the network does to
    them is an AnnotationError, a refusal stays an HTTPError."""
    try:
        yield
    except urllib.error.HTTPError:
        raise
    except SentElsewhereError as e:
        raise EveryPhotoError(str(e), code="annotation_moved") from e
    except urllib.error.URLError as e:  # before the request was there, also where that took too long
        raise AnnotationError(code="annotation_unreachable") from e
    except TimeoutError as e:
        raise AnnotationError(code="annotation_slow") from e
    except (OSError, HTTPException) as e:
        raise AnnotationError(code="annotation_unreachable") from e


def _ask(request: urllib.request.Request) -> dict[str, Any]:
    """The service's JSON answer."""
    with _on_the_way(), ask_provider(request, timeout=HTTP_TIMEOUT) as resp:
        body = resp.read().decode("utf-8", errors="replace")
    try:
        payload = json.loads(body)
    except ValueError:
        payload = None
    if not isinstance(payload, dict):  # a web page: the address is another than the service's
        raise EveryPhotoError("no JSON", code="annotation_model")
    return payload


def _words_of(error: urllib.error.HTTPError) -> str:
    with error:  # the error holds the response open until closed
        return error.read().decode("utf-8", errors="replace") if error.fp else ""


# ── Image preprocessing ──────────────────────────────────────────────────────

def encode_image_for_llm(image_path: Path, max_edge: int = THUMB_MAX_EDGE) -> tuple[str, str]:
    """Resize, strip EXIF, JPEG-encode, base64. Returns (b64_data, mime_type)."""
    # Bake in EXIF orientation BEFORE stripping metadata — otherwise a portrait
    # phone shot (orientation 6) reaches the model lying on its side, which
    # wrecks OCR in particular. Generated previews (sips/QuickLook) are already
    # upright, but `_batch_image_path` falls back to the untouched original when
    # no preview exists yet, and `annotate-asset --image` always passes one.
    if is_raw_file(image_path):
        img = _open_raw(image_path, max_edge)
    else:
        with Image.open(image_path) as source:
            img = ImageOps.exif_transpose(source).convert("RGB")  # strips alpha + drops most EXIF
    w, h = img.size
    if max(w, h) > max_edge:
        scale = max_edge / max(w, h)
        img = img.resize((round(w * scale), round(h * scale)), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii"), "image/jpeg"


# EXIF orientation → the transpose that makes the picture upright.
_UPRIGHT = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}


def _open_raw(path: Path, max_edge: int) -> Image.Image:
    """A RAW (.cr3, .arw, .nef…), which Pillow can't open, upright in RGB: the
    preview the camera embedded when it covers `max_edge` (most embed one at
    full size), else a LibRaw decode at that size in a child process, as the
    previews do, else whatever preview it embedded."""
    embedded = raw_decode.embedded_preview(path)
    if not (embedded and max(embedded.width, embedded.height) >= max_edge) and raw_decode.available():
        with tempfile.TemporaryDirectory(prefix="afraw-") as tmp:
            target = Path(tmp) / "decoded.jpg"
            try:
                raw_decode.decode_in_child(path, target, max_edge)
                with Image.open(target) as source:
                    return ImageOps.exif_transpose(source).convert("RGB")
            except Exception:
                if embedded is None:
                    raise
    if embedded is None:
        raise ValueError(f"{path.name}: no picture in this RAW could be read")
    # The embedded preview is stored unrotated; the orientation is the RAW's.
    with Image.open(io.BytesIO(embedded.data)) as source:
        img = source.convert("RGB")
    transpose = _UPRIGHT.get(embedded.orientation)
    return img.transpose(transpose) if transpose is not None else img


# ── Prompt construction ──────────────────────────────────────────────────────

def _has_cjk(text: str) -> bool:
    """True if the string contains any CJK ideograph — our heuristic for a
    Chinese tag vs an English one."""
    return any("一" <= ch <= "鿿" for ch in text)


def filter_tags_by_language(tags: list[str], languages: list[str]) -> list[str]:
    """Keep only tags whose language is among the selected ones.

    The tag-reuse pool would otherwise leak Chinese tags from earlier
    bilingual runs into an English-only request (and vice versa), since the
    model is told to PREFER reusing them.
    """
    want_en = "en" in languages
    want_zh = "zh" in languages
    if want_en and want_zh:
        return tags
    out: list[str] = []
    for tag in tags:
        is_zh = _has_cjk(tag)
        if is_zh and want_zh:
            out.append(tag)
        elif not is_zh and want_en:
            out.append(tag)
    return out


def build_system_prompt(
    *,
    languages: list[str],
    max_tags: int,
    max_caption_chars: int,
    existing_tags: list[str] | None = None,
    custom_instructions: str | None,
    tag_groups: list[dict[str, Any]] | None = None,
) -> str:
    """The annotation system prompt: data/annotation_prompt.json filled in.

    With `tag_groups` (db.tags.reuse_hints: [{id, name, examples}]) the model
    answers tags by group and the groups are listed with the library's own
    tags in each; without, it answers a flat list and `existing_tags` is the
    flat reuse hint. Mirrored line for line by buildAnnotationSystemPrompt in
    the web build's llm.js — keep the two in step when the interpolation
    changes.
    """
    want_en = "en" in languages
    want_zh = "zh" in languages
    lang_clause = _PROMPT["lang_clause"]["en+zh" if want_en and want_zh else "en" if want_en else "zh"]
    shape = str(_PROMPT["tags_grouped" if tag_groups is not None else "tags_flat"]).replace("{max_tags}", str(max_tags))

    prompt = (
        str(_PROMPT["template"])
        .replace("{max_caption_chars}", str(max_caption_chars))
        .replace("{tags_shape}", shape)
        .replace("{lang_clause}", lang_clause)
    )

    if tag_groups is not None:
        lines = []
        for group in tag_groups:
            if str(group.get("id")) == "other":
                continue
            examples = filter_tags_by_language([str(t) for t in group.get("examples") or []], languages)
            line = str(_PROMPT["group_line" if examples else "group_line_bare"])
            lines.append(
                line.replace("{id}", str(group["id"])).replace("{name}", str(group.get("name") or group["id"]))
                .replace("{examples}", ", ".join(examples))
            )
        if lines:
            prompt += _PROMPT["groups_intro"] + "\n".join(lines)
    elif existing_tags:
        sample = filter_tags_by_language(existing_tags, languages)[:TAG_REUSE_HINT_LIMIT]
        if sample:
            prompt += _PROMPT["tag_pool_intro"] + ", ".join(sample)

    if custom_instructions:
        prompt += _PROMPT["custom_instructions_intro"] + custom_instructions.strip()

    return prompt


# ── Anthropic adapter ────────────────────────────────────────────────────────

ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models"


def call_anthropic(
    *,
    api_key: str,
    model: str,
    system_prompt: str,
    images: list[tuple[str, str]],
    prompt_text: str = "Annotate this image as instructed.",
) -> str:
    """Call Anthropic Messages API with vision (one or more images)."""
    content: list[dict[str, Any]] = [
        {"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}}
        for (b64, mime) in images
    ]
    content.append({"type": "text", "text": prompt_text})
    body: dict[str, Any] = {
        "model": model,
        "max_tokens": MAX_ANSWER_TOKENS,
        "system": system_prompt,
        "messages": [{"role": "user", "content": content}],
    }
    # Describing a photo needs little thought. Before Claude 5, not every model
    # takes the field. The web app has this too (src/api/browser/annotation.js).
    if re.match(r"claude-[a-z]+-5\b", model):
        body["output_config"] = {"effort": "low"}
    req = urllib.request.Request(
        ANTHROPIC_MESSAGES_URL,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        method="POST",
    )
    try:
        payload = _ask(req)
    except urllib.error.HTTPError as e:
        raise _refusal(e.code, _words_of(e)) from None
    return _text_of(payload.get("content"))


# ── OpenAI-compatible adapter (covers OpenAI + Ollama + custom) ──────────────

def _is_openai(base_url: str) -> bool:
    """OpenAI itself (also eu.api.openai.com and the like), not a service that
    speaks its API."""
    host = urlsplit(base_url).hostname or ""
    return host == "api.openai.com" or host.endswith(".api.openai.com")


def _text_of(content: Any) -> str:
    """A message's text: a string, or the text among its parts."""
    if isinstance(content, list):
        return "".join(str(part.get("text") or "") for part in content if isinstance(part, dict) and part.get("type") == "text")
    return content if isinstance(content, str) else ""


# The services (address, model) that refused MAX_ANSWER_TOKENS and answered with fewer.
_SHORT_ANSWERS: set[tuple[str, str]] = set()


def call_openai_compatible(
    *,
    base_url: str,
    api_key: str | None,
    model: str,
    system_prompt: str,
    images: list[tuple[str, str]],
    prompt_text: str = "Annotate this image as instructed.",
) -> str:
    content: list[dict[str, Any]] = [
        {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}
        for (b64, mime) in images
    ]
    content.append({"type": "text", "text": prompt_text})
    body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": content},
        ],
    }
    if _is_openai(base_url):
        # OpenAI's models that think refuse max_tokens, which is all that many
        # other services know.
        body["max_completion_tokens"] = MAX_ANSWER_TOKENS
        # As for the ChatGPT plan below. A model that doesn't think refuses it.
        if model.startswith("gpt-6"):
            body["reasoning_effort"] = "low"
    else:
        body["max_tokens"] = SHORT_ANSWER_TOKENS if (base_url, model) in _SHORT_ANSWERS else MAX_ANSWER_TOKENS
    headers = {"content-type": "application/json"}
    if api_key:
        headers["authorization"] = f"Bearer {api_key}"
    url = f"{base_url.rstrip('/')}/chat/completions"

    def ask() -> tuple[dict[str, Any], tuple[int | None, str] | None]:
        """The answer, and the status and the words of a refusal."""
        try:
            payload = _ask(urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST"))
        except urllib.error.HTTPError as e:
            return {}, (e.code, _words_of(e))
        if not payload.get("choices") and payload.get("error"):  # refused, with the status of a success
            return {}, (None, json.dumps(payload, ensure_ascii=False))
        return payload, None

    payload, refused = ask()
    # So many tokens may be more than the model has, or than the balance pays
    # for, and not every service says that it is about them.
    if (refused and refused[0] in (None, 400, 402, 413, 422) and body.get("max_tokens") == MAX_ANSWER_TOKENS
            and _refusal(*refused).code in ("annotation_balance", "annotation_service")):
        body["max_tokens"] = SHORT_ANSWER_TOKENS
        payload, refused = ask()
        if not refused:
            _SHORT_ANSWERS.add((base_url, model))
    if refused:
        refusal = _refusal(*refused)
        # A service that runs one model may not need its name, so it is asked first.
        if not model and refusal.code in ("annotation_model", "annotation_service"):
            raise EveryPhotoError(code="annotation_no_model")
        raise refusal
    choices = payload.get("choices")
    message = choices[0].get("message") if isinstance(choices, list) and choices and isinstance(choices[0], dict) else None
    return _text_of(message.get("content")) if isinstance(message, dict) else ""


# ── ChatGPT plan adapter (Sign in with ChatGPT, plan usage) ──────────────────
# The user's ChatGPT plan pays, through the OAuth access token the main
# process holds (electron/chatgptAccount.js); the sidecar never sees the
# refresh token. OpenAI's rules for this route: the public Responses API only,
# `store: false` and `stream: true` on every request, the system prompt as
# `instructions` (a system-role message is rejected), and no temperature or
# max_output_tokens. Success is the `response.completed` event, nothing less.

CHATGPT_API_BASE = "https://api.openai.com/v1"


class ChatGPTPlanError(EveryPhotoError):
    """The plan can't be used. Its codes have their sentences in annotation.json
    chatgpt.errors.*."""

    code = "chatgpt_error"


class ChatGPTUsageLimitError(ChatGPTPlanError):
    """The plan, or the share of it the user gave AfterFrame, is used up for now."""

    code = "chatgpt_usage_limit"


class ChatGPTAuthError(ChatGPTPlanError):
    """The token was refused: signed out, disconnected in ChatGPT, or expired."""

    code = "chatgpt_signed_out"


class ChatGPTNotEligibleError(ChatGPTPlanError):
    """The account's plan can't be used by other apps (or not in this region)."""

    code = "chatgpt_not_eligible"


def _chatgpt_error(status: int | None, code: str | None, note: str = "") -> RuntimeError:
    """What it said is left out: only its code, and a `note` of ours."""
    code = str(code or "")
    detail = " ".join(filter(None, (code, note)))
    if code == "subscription_sharing_usage_limit_exceeded":
        return ChatGPTUsageLimitError(detail)
    if code == "subscription_sharing_user_not_eligible":
        return ChatGPTNotEligibleError(detail)
    if status == 401 or code in ("subscription_sharing_invalid_user", "invalid_api_key", "token_expired"):
        return ChatGPTAuthError(detail or "unauthorized")
    label = f"HTTP {status}" if status else "stream"
    return AnnotationError(f"ChatGPT {label}: {detail or 'request failed'}",
                           code="annotation_busy" if status == 429 else "annotation_service")


def _chatgpt_http_error(status: int, body: bytes, request_id: str | None) -> RuntimeError:
    text = body.decode("utf-8", errors="replace")
    try:
        error = json.loads(text).get("error")
    except (ValueError, AttributeError):
        error = None
    # Of one that leads elsewhere, `text` is the status in words (provider_http.py).
    note = text[:300] if 300 <= status < 400 else ""
    if request_id:
        note = f"{note} (request {request_id})".strip()
    return _chatgpt_error(status, error.get("code") if isinstance(error, dict) else None, note)


def _chatgpt_event_error(event: dict[str, Any]) -> RuntimeError:
    raw_response = event.get("response")
    response: dict[str, Any] = raw_response if isinstance(raw_response, dict) else {}
    error = response.get("error") or event.get("error") or event
    if not isinstance(error, dict):
        error = {}
    if event.get("type") == "response.incomplete":
        reason = (response.get("incomplete_details") or {}).get("reason") or "incomplete"
        return AnnotationError(f"ChatGPT response incomplete: {reason}", code="annotation_no_answer")
    return _chatgpt_error(None, error.get("code"))


def call_chatgpt(
    *,
    access_token: str,
    model: str,
    system_prompt: str,
    images: list[tuple[str, str]],
    prompt_text: str = "Annotate this image as instructed.",
    base_url: str | None = None,
) -> str:
    content: list[dict[str, Any]] = [
        {"type": "input_image", "image_url": f"data:{mime};base64,{b64}"}
        for (b64, mime) in images
    ]
    content.append({"type": "input_text", "text": prompt_text})
    body = {
        "model": model,
        "instructions": system_prompt,
        "input": [{"role": "user", "content": content}],
        # Describing a photo needs no deliberation; low is the cheapest level
        # every plan model lists, and it keeps the plan's usage down.
        "reasoning": {"effort": "low"},
        "store": False,
        "stream": True,
    }
    url = f"{(base_url or CHATGPT_API_BASE).rstrip('/')}/responses"
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "authorization": f"Bearer {access_token}",
            "content-type": "application/json",
            "accept": "text/event-stream",
        },
        method="POST",
    )
    try:
        with _on_the_way():
            resp = ask_provider(req, timeout=HTTP_TIMEOUT)
    except urllib.error.HTTPError as e:
        with e:  # the error holds the response open until closed
            error_body = e.read() if e.fp else b""
            request_id = e.headers.get("x-request-id") if e.headers else None
        raise _chatgpt_http_error(e.code, error_body, request_id) from None

    parts: list[str] = []
    completed = False
    with _on_the_way(), resp:
        for raw in resp:
            line = raw.decode("utf-8", errors="replace").strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if not data or data == "[DONE]":
                continue
            try:
                event = json.loads(data)
            except json.JSONDecodeError:
                continue
            kind = event.get("type")
            if kind == "response.output_text.delta":
                parts.append(str(event.get("delta") or ""))
            elif kind == "response.completed":
                completed = True
            elif kind in ("response.failed", "response.incomplete", "error"):
                raise _chatgpt_event_error(event)
    if not completed:
        raise AnnotationError("ChatGPT stream ended before response.completed", code="annotation_service")
    return "".join(parts)


def read_api_key_file(path: Path) -> str:
    """The current key from a file the app keeps fresh (a ChatGPT access token
    lasts an hour; a batch can run longer). Read per request, never cached."""
    try:
        key = path.read_text(encoding="utf-8").strip()
    except OSError as e:
        raise ChatGPTAuthError(f"token file unreadable: {e.strerror or e}") from e
    if not key:
        raise ChatGPTAuthError("token file is empty")
    return key


# ── Response parsing ─────────────────────────────────────────────────────────

_THOUGHTS_BEGIN = re.compile(r"<think(?:ing)?>", re.IGNORECASE)
_THOUGHTS_END = re.compile(r"</think(?:ing)?>", re.IGNORECASE)
_PLACE_KEYS = ("country", "admin1", "locality", "region", "landmark")


def parse_llm_json(text: str) -> dict[str, Any]:
    """The annotation in the model's response, whatever is around it: thoughts
    (some templates leave out the tag they begin with), a code fence, a sentence.
    Thoughts that were cut off are none: what they have is a draft. Of several the
    last counts, as an example or a draft comes before the answer. The web build's
    parseLlmJson (src/api/browser/llm.js) does the same."""
    text = _THOUGHTS_BEGIN.split(_THOUGHTS_END.split(text)[-1])[0]
    decoder = json.JSONDecoder()
    answer = None
    brace = text.find("{")
    while brace >= 0:
        end = brace + 1
        try:
            found, after = decoder.raw_decode(text, brace)
            if any(key in found for key in ("caption", "tags", "location", "detected_text")):
                answer, end = found, after
        except ValueError:
            pass
        brace = text.find("{", end)
    if answer is None:
        raise AnnotationError(code="annotation_no_answer")
    return answer


def parse_tags(raw: Any, max_tags: int) -> tuple[list[str], dict[str, str]]:
    """The model's tags as (tags in order, tag → group id). Grouped output
    is an object keyed by group id; a flat array (an older prompt, a model
    that ignored the shape) has no groups. "other" is no group. Capped at
    max_tags over everything."""
    tags: list[str] = []
    groups_of: dict[str, str] = {}

    def take(value: Any, group: str | None) -> None:
        if isinstance(value, dict):  # {"tag": "garden"}, as parseTags of the web build
            value = value.get("tag")
        text = str(value).strip() if value is not None else ""
        if group == "subject":
            # A subject also listed as gear stays a subject, even at the tag cap.
            for previous in tags:
                if groups_of.get(previous) == "gear" and normalize_tag(previous) == normalize_tag(text):
                    groups_of[previous] = group
                    return
        if not text or text in tags or len(tags) >= max_tags:
            return
        tags.append(text)
        if group and group != "other":
            groups_of[text] = group

    if isinstance(raw, dict):
        for group, values in raw.items():
            if isinstance(values, list):
                for value in values:
                    take(value, str(group))
            elif isinstance(values, str):
                take(values, str(group))
    elif isinstance(raw, list):
        for value in raw:
            take(value, None)
    return tags, groups_of


# ── Top-level annotate entry point ───────────────────────────────────────────

def annotate(
    *,
    image_paths: list[Path],
    provider: str,
    api_key: str | None,
    model: str,
    base_url: str | None = None,
    languages: list[str] | None = None,
    max_tags: int = DEFAULT_MAX_TAGS,
    max_caption_chars: int = DEFAULT_MAX_CAPTION_CHARS,
    custom_instructions: str | None = None,
    existing_tags: list[str] | None = None,
    tag_groups: list[dict[str, Any]] | None = None,
    is_video: bool = False,
    location_hint: str | None = None,
    location_context: dict[str, Any] | None = None,
    before_sending: Callable[[], None] = lambda: None,
) -> AnnotationResult:
    """Annotate one asset from one or more frames. Pure: no DB writes.

    Images pass a single frame; videos pass several sampled frames in one
    multi-image call so the caption/tags describe the whole clip.
    """
    languages = languages or ["en", "zh"]
    existing_tags = existing_tags or []
    if not image_paths:
        raise RuntimeError("no frames to annotate")
    if not model and provider != "openai_compatible":
        raise EveryPhotoError(code="annotation_no_model")

    try:
        images = [encode_image_for_llm(p) for p in image_paths]
    except Exception as e:  # noqa: BLE001 — gone, on a drive that isn't connected, or not a picture
        raise AnnotationError(code="annotation_photo") from e
    system = build_system_prompt(
        languages=languages,
        max_tags=max_tags,
        max_caption_chars=max_caption_chars,
        existing_tags=existing_tags,
        tag_groups=tag_groups,
        custom_instructions=custom_instructions,
    )
    prompt_text = (
        f"These {len(images)} images are frames sampled in order from a single short video clip. "
        "Describe the clip as a whole and annotate it as instructed."
        if is_video and len(images) > 1
        else "Annotate this image as instructed."
    )
    if location_hint and location_hint.strip():
        # User correction flow ("wrong location? tell the AI"): the hint
        # outranks visual inference for the location fields.
        prompt_text += (
            "\n\nUser correction: this photo was taken at/in: "
            f"{location_hint.strip()}. "
            "Trust this over visual inference when filling the location fields, "
            "and reconsider the caption and tags accordingly."
        )

    if location_context:
        system += (
            "\n\nThis asset has EXIF GPS. The supplied coordinates take priority over visual "
            "guesses and conflicting location hints. Nearby gazetteer names are approximate, "
            "not verified boundaries or landmarks. Keep caption and tags consistent with GPS; "
            "do not invent a specific landmark. Return location: null (the app supplies GPS location)."
        )
        prompt_text += "\n\nEXIF GPS context:\n" + json.dumps(location_context, ensure_ascii=False)

    before_sending()
    if provider == "anthropic":
        if not api_key:
            raise EveryPhotoError(code="annotation_key")
        text = call_anthropic(api_key=api_key, model=model, system_prompt=system, images=images, prompt_text=prompt_text)
    elif provider in ("openai", "openai_compatible"):
        url = base_url or "https://api.openai.com/v1"
        text = call_openai_compatible(base_url=url, api_key=api_key, model=model, system_prompt=system, images=images, prompt_text=prompt_text)
    elif provider == "chatgpt":
        if not api_key:
            raise ChatGPTAuthError("not signed in to ChatGPT")
        text = call_chatgpt(access_token=api_key, model=model, system_prompt=system, images=images,
                            prompt_text=prompt_text, base_url=base_url)
    else:
        raise RuntimeError(f"Unsupported provider for annotation: {provider}")

    parsed = parse_llm_json(text)

    caption = str(parsed.get("caption") or "").strip()[:max_caption_chars]
    tags, groups_of = parse_tags(parsed.get("tags"), max_tags)

    location = parsed.get("location")
    if not isinstance(location, dict):
        location = None
    else:
        # Provenance and coordinates are application-owned, never model output.
        location = {key: value for key, value in location.items()
                    if key in (*_PLACE_KEYS, "confidence")}
    if location_context:
        location = dict(location_context)  # Never trust model compliance for location fields.

    detected_text = parsed.get("detected_text")
    if not isinstance(detected_text, str):
        detected_text = None

    return AnnotationResult(
        caption=caption,
        tags=tags,
        tag_groups=groups_of,
        location=location,
        detected_text=detected_text,
        raw_response=text,
        provider=provider,
        model=model,
    )


# ── Persistence ──────────────────────────────────────────────────────────────

def save_annotation(connection: sqlite3.Connection, asset_id: str, result: AnnotationResult) -> dict[str, Any]:
    """Write annotation + tags. Replaces any existing annotation for the asset,
    unless nothing of the answer is left to replace it with."""
    now = datetime.now(UTC).isoformat()
    # Use the catalog record at write time, even when the actual model input
    # was a downscaled preview without metadata.
    stored = metadata_json(connection, asset_id)
    try:
        metadata = json.loads(stored) if stored else None
    except (ValueError, TypeError):
        metadata = None
    if not isinstance(metadata, dict):
        metadata = {}
    gear = GearCheck(metadata)
    # Each tag in the library's spelling, with a `tags` row. The model's
    # group only places a tag that has none yet, and only into a group the
    # model may fill (ai_fill); a vocabulary tag takes the vocabulary's group.
    fillable = fillable_groups(connection)
    resolver = TagResolver(connection)
    merged_tags: list[str] = []
    for raw in result.tags:
        resolved = resolver.resolve(raw)
        if resolved is None or resolved.tag in merged_tags:
            continue
        suggested = result.tag_groups.get(raw)
        if gear.conflicts(raw, resolved.tag, suggested or resolved.group_id):
            continue
        if resolved.is_new and resolved.group_id not in fillable:
            resolved.group_id = None  # a vocabulary concept of a group the model may not fill lands ungrouped
        ensure_tag(connection, resolved, group_id=suggested if suggested in fillable else None, resolver=resolver)
        merged_tags.append(resolved.tag)
    gps = gps_location(metadata)
    location = gps or result.location
    if not (result.caption or merged_tags or (result.detected_text or "").strip()
            or not gps and any(str((location or {}).get(key) or "").strip() for key in _PLACE_KEYS)):
        raise AnnotationError(code="annotation_no_answer")

    put_annotation(
        connection,
        asset_id,
        provider=result.provider,
        model=result.model,
        schema_version=ANNOTATION_SCHEMA_VERSION,
        caption=result.caption,
        tags_json=json.dumps(merged_tags, ensure_ascii=False),
        location_json=json.dumps(location, ensure_ascii=False) if location else None,
        detected_text=result.detected_text,
        raw_response=result.raw_response,
        now=now,
    )
    replace_ai_tags(connection, asset_id, merged_tags, now)

    # Resolve the location guess to map coordinates (offline gazetteer) so the
    # asset appears on the map right after annotation — no separate backfill
    # needed for new annotations. Resolver problems must never break the
    # annotation write itself.
    try:
        if not location or location.get("source") != "exif":
            _sync_ai_location(connection, asset_id, location)
    except Exception:  # noqa: BLE001 — best-effort by design
        pass
    connection.commit()

    return get_annotation(connection, asset_id) or {}


def _sync_ai_location(connection: sqlite3.Connection, asset_id: str, location: dict | None) -> None:
    """Keep asset_locations in step with this annotation's location guess.

    Resolvable → upsert an ai row (never touching manual/exif). Unresolvable →
    drop a stale ai row from a previous annotation run, if any."""
    from .db.locations import delete_asset_location, upsert_ai_asset_location
    from .geo_resolver import RESOLVER_VERSION, resolve_location

    resolved = resolve_location(location)
    if resolved is not None:
        upsert_ai_asset_location(
            connection, asset_id, resolved,
            location=location, resolver_version=RESOLVER_VERSION,
        )
        return
    if location_source(connection, asset_id) == "ai":
        delete_asset_location(connection, asset_id)


# ── Batch annotation ─────────────────────────────────────────────────────────

def _batch_image_path(catalog_root: Path, row: sqlite3.Row) -> Path:
    """Pick the best on-disk image to send to the LLM for a batch row.

    Prefer a generated preview JPEG (already downsized + sidesteps HEIC/RAW
    decode), falling back to the original canonical file. The LLM encoder
    downsizes again to THUMB_MAX_EDGE either way.
    """
    keys = row.keys() if hasattr(row, "keys") else []
    for rel_key in ("preview_hd_relative_path", "preview_relative_path"):
        rel = row[rel_key] if rel_key in keys else None
        if rel:
            candidate = catalog_root / rel
            if candidate.exists():
                return candidate
    return Path(row["canonical_path"])


class _NotSent(Exception):
    """A photo of a batch that has stopped."""


def annotate_batch(
    connection: sqlite3.Connection,
    catalog_root: Path,
    assets: Sequence[sqlite3.Row],
    *,
    provider: str,
    api_key: str | None,
    model: str,
    base_url: str | None = None,
    languages: list[str] | None = None,
    max_tags: int = DEFAULT_MAX_TAGS,
    max_caption_chars: int = DEFAULT_MAX_CAPTION_CHARS,
    custom_instructions: str | None = None,
    video_frame_interval: float = 0.0,
    progress_callback: Callable[[dict[str, int]], None] | None = None,
    max_workers: int = 3,
    api_key_file: Path | None = None,
) -> dict[str, Any]:
    """Annotate many assets concurrently.

    Mirrors PreviewService.generate_batch: the network-bound annotate() runs in
    worker threads (no DB access), while every DB write (save_annotation) happens
    on the calling thread as futures complete — keeps the sqlite connection
    single-threaded. Per-asset failures are collected, not fatal, except a
    EveryPhotoError (a refused key, no balance, the plan's limit): every queued
    request would fail the same way, so the batch stops there and raises it,
    keeping what it saved. One in which no photo worked raises the commonest
    reason. `api_key_file` replaces `api_key` and is read per asset.
    """
    total = len(assets)
    succeeded = 0
    failed = 0
    processed = 0
    errors: list[dict[str, str]] = []
    reasons: Counter[str] = Counter()
    # The tag groups and their reuse hints, fetched once and shared by all workers.
    tag_groups = reuse_hints(connection)
    # Resolve before worker threads start: SQLite stays on the caller thread.
    gps_contexts = {str(row["asset_id"]): asset_gps_location(connection, str(row["asset_id"])) for row in assets}

    def report() -> None:
        if progress_callback:
            progress_callback({
                "processed": processed,
                "total": total,
                "succeeded": succeeded,
                "failed": failed,
            })

    report()
    if total == 0:
        return {"total": 0, "succeeded": 0, "failed": 0, "errors": []}

    # Set by the first such failure, so workers stop picking up queued
    # photos at once rather than when the main thread gets round to cancelling.
    refused = threading.Event()

    def stop_if_refused() -> None:
        if refused.is_set():
            raise _NotSent

    def work(row: sqlite3.Row) -> AnnotationResult | None:
        try:
            stop_if_refused()
            return annotate_row(row)
        except _NotSent:
            return None
        except EveryPhotoError:
            refused.set()
            raise

    def annotate_row(row: sqlite3.Row) -> AnnotationResult:
        keys = row.keys() if hasattr(row, "keys") else []
        is_video = "asset_type" in keys and str(row["asset_type"]) == "video"
        tmp_dir: str | None = None
        try:
            if is_video:
                # Sample frames from the original clip (default: first/middle/last)
                # and send them as one multi-image call describing the whole video.
                tmp_dir = tempfile.mkdtemp(prefix="afvframes-")
                interval = video_frame_interval if video_frame_interval and video_frame_interval > 0 else None
                frames = video.frames(Path(row["canonical_path"]), Path(tmp_dir), interval=interval)
                image_paths = [Path(tmp_dir) / f["filename"] for f in frames]
                if not image_paths:  # tool missing / failed → fall back to poster
                    image_paths = [_batch_image_path(catalog_root, row)]
                    is_video = False
            else:
                image_paths = [_batch_image_path(catalog_root, row)]
            return annotate(
                image_paths=image_paths,
                provider=provider,
                api_key=read_api_key_file(api_key_file) if api_key_file else api_key,
                model=model,
                base_url=base_url,
                languages=languages,
                max_tags=max_tags,
                max_caption_chars=max_caption_chars,
                custom_instructions=custom_instructions,
                tag_groups=tag_groups,
                is_video=is_video,
                location_context=gps_contexts[str(row["asset_id"])],
                before_sending=stop_if_refused,  # another one may have been while this was read
            )
        finally:
            if tmp_dir:
                shutil.rmtree(tmp_dir, ignore_errors=True)

    # All futures are submitted upfront; if the progress callback raises
    # (cooperative job cancellation) cancel the queued API calls before
    # unwinding so the executor's exit handler doesn't run the whole batch.
    stopped: EveryPhotoError | None = None
    with ThreadPoolExecutor(max_workers=max(1, max_workers)) as pool:
        futures = {pool.submit(work, row): row for row in assets}
        try:
            for future in as_completed(futures):
                row = futures[future]
                try:
                    result = future.result()
                    if result is None:  # skipped after one that stops the batch
                        continue
                    save_annotation(connection, str(row["asset_id"]), result)
                    succeeded += 1
                except EveryPhotoError as exc:
                    # Nothing new is asked (refused), and the requests in flight
                    # are waited for: their answers may have been paid for.
                    stopped = stopped or exc
                    failed += 1
                    if exc is stopped:
                        errors.insert(0, {"asset_id": str(row["asset_id"]), "error": str(exc)})
                    elif len(errors) < 50:
                        errors.append({"asset_id": str(row["asset_id"]), "error": str(exc)})
                except Exception as exc:  # noqa: BLE001 — one bad asset must not kill the batch
                    failed += 1
                    why = str(exc) if isinstance(exc, AnnotationError) else f"{AnnotationError.code}: {type(exc).__name__}"
                    reasons[why] += 1
                    if len(errors) < 50:
                        errors.append({"asset_id": str(row["asset_id"]), "error": why})
                processed += 1
                report()
        except BaseException:
            pool.shutdown(wait=False, cancel_futures=True)
            raise

    outcome: dict[str, Any] = {"total": total, "succeeded": succeeded, "failed": failed, "errors": errors}
    if reasons:
        outcome["reason"] = reasons.most_common(1)[0][0]
    if stopped is None and not succeeded:
        code, _, detail = outcome["reason"].partition(": ")
        stopped = EveryPhotoError(detail, code=code)
    if stopped is not None:
        stopped.result = outcome
        raise stopped
    return outcome


def get_annotation(connection: sqlite3.Connection, asset_id: str) -> dict[str, Any] | None:
    row = annotation_row(connection, asset_id)
    if not row:
        return None
    return {
        "asset_id": row["asset_id"],
        "provider": row["provider"],
        "model": row["model"],
        "schema_version": row["schema_version"],
        "caption": row["caption"],
        # The photo's tags, hand-added and AI alike (asset_tags); ai_tags is
        # what the last annotation run proposed.
        "tags": get_asset_tags(connection, asset_id),
        "ai_tags": json.loads(row["tags_json"] or "[]"),
        "location": effective_location(row["metadata_json"], json.loads(row["location_json"]) if row["location_json"] else None),
        "detected_text": row["detected_text"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def clear_ai_location(connection: sqlite3.Connection, asset_id: str) -> dict[str, Any] | None:
    """User veto of a wrong AI location guess.

    Nulls the annotation's location_json AND drops the resolved AI point —
    both must go, because resolve-ai-locations (the backfill that runs on
    map open) would otherwise re-create the point from location_json.
    Manual/EXIF locations are never touched. Re-annotating the asset can
    produce a fresh guess afterwards.
    """
    from .db.locations import delete_asset_location

    if location_source(connection, asset_id) == "ai":
        delete_asset_location(connection, asset_id)
    forget_location_guess(connection, asset_id)
    connection.commit()
    return get_annotation(connection, asset_id)


# ── Provider health checks + model listing ───────────────────────────────────

# Shown where Anthropic can't be asked for its list.
ANTHROPIC_MODELS = ["claude-sonnet-5-6", "claude-haiku-4-5", "claude-opus-5-6"]


def fetch_anthropic_model_ids(api_key: str, *, timeout: float = 15) -> list[str]:
    """The models this key can use, newest first. Raises what ask_provider raises."""
    req = urllib.request.Request(
        f"{ANTHROPIC_MODELS_URL}?limit=1000",
        headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
    )
    with ask_provider(req, timeout=timeout) as resp:
        entries = json.loads(resp.read().decode("utf-8")).get("data") or []
    return [entry["id"] for entry in entries]


def not_asked(error: Exception) -> dict[str, Any]:
    """Why a service didn't tell its models: `code` as an AnnotationError has it, or
    {reason, address}. The app has a sentence for each, and `error` is for the log."""
    if isinstance(error, SentElsewhereError):
        return {"ok": False, "reason": "elsewhere", "address": error.address, "error": str(error)}
    if isinstance(error, urllib.error.HTTPError):
        return {"ok": False, "code": _refusal(error.code, _words_of(error)).code, "error": f"HTTP {error.code}: {error.reason}"}
    if isinstance(error, OSError | HTTPException):
        return {"ok": False, "code": "annotation_unreachable", "error": f"Cannot reach endpoint: {getattr(error, 'reason', error)}"}
    # No list of models, as where the address is a web page's.
    return {"ok": False, "code": "annotation_model", "error": type(error).__name__}


def test_connection(*, provider: str, api_key: str | None, base_url: str | None = None) -> dict[str, Any]:
    """Send a minimal request to verify reachability + auth. Returns {ok, count}, how
    many models there are, or not_asked()."""
    try:
        if provider == "anthropic":
            if not api_key:
                return {"ok": False, "code": "annotation_key", "error": "API key required for Anthropic."}
            return {"ok": True, "count": len(fetch_anthropic_model_ids(api_key))}
        elif provider in ("openai", "openai_compatible"):
            return {"ok": True, "count": len(fetch_openai_model_ids(api_key, base_url))}
        else:
            return {"ok": False, "error": f"Unsupported provider: {provider}"}
    except Exception as e:  # noqa: BLE001
        return not_asked(e)


def list_models(*, provider: str, api_key: str | None, base_url: str | None = None) -> list[dict[str, str]]:
    """Return [{id, label}] for the provider. Local providers proxy /v1/models."""
    if provider == "anthropic":
        try:
            models = fetch_anthropic_model_ids(api_key, timeout=20) if api_key else []
        except SentElsewhereError:
            raise
        except Exception:  # noqa: BLE001 — offline, or a key Test connection says more about
            models = []
        return [{"id": m, "label": m} for m in models or ANTHROPIC_MODELS]

    if provider in ("openai", "openai_compatible"):
        return [{"id": mid, "label": mid} for mid in sorted(fetch_openai_model_ids(api_key, base_url, timeout=20))]

    raise RuntimeError(f"Unsupported provider for list_models: {provider}")
