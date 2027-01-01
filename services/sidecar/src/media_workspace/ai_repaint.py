from __future__ import annotations

import base64
import contextlib
import io
import json
import mimetypes
import os
import re
import shutil
import time
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC
from email.utils import parsedate_to_datetime
from http.client import BadStatusLine, HTTPResponse, IncompleteRead, InvalidURL
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from .provider_http import ask_provider

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
OPENAI_API_BASE = "https://api.openai.com/v1"
ARK_API_BASE = "https://ark.cn-beijing.volces.com/api/v3"
DEFAULT_GEMINI_MODEL = "gemini-3-pro-image"
# A default is what is asked where no model was picked. It is the first of those
# the app offers until the provider has listed its own, too:
# features/repaint/renderer/providers.jsx. This one is OpenAI's own for an edit.
DEFAULT_OPENAI_MODEL = "gpt-image-2.6-sunburst"
NANOBANANA_PROVIDER = "nanobanana"
OPENAI_PROVIDER = "openai"
OPENAI_COMPATIBLE_PROVIDER = "openai_compatible"
JIMENG_PROVIDER = "jimeng"
ARK_PROVIDER = "ark"

# Ark (方舟) serves the newer Seedream models over an OpenAI-style JSON API
# (Bearer key), unlike the legacy AK/SK-signed jimeng CV channel. GET /models
# works with the same key (validated 2026-08).
DEFAULT_ARK_MODEL = "doubao-seedream-5-5-261028"


def _default_first(models: list[dict[str, str]], default: str) -> list[dict[str, str]]:
    """The app takes the first of them where none was picked, and a provider
    lists them in any order."""
    return sorted(models, key=lambda model: model["id"] != default)


def list_ark_models(api_key: str) -> list[dict[str, str]]:
    """Fetch Seedream image models from Ark's /models listing. Raises what
    ask_provider raises."""
    request = Request(
        url=f"{ARK_API_BASE}/models",
        headers={"Authorization": f"Bearer {api_key}"},
        method="GET",
    )
    with ask_provider(request, timeout=15) as response:
        body = json.loads(response.read().decode("utf-8"))

    def snapshot_key(model_id: str) -> str:
        # Trailing date snapshot: either YYMMDD or YYYYMMDD — normalize so
        # "250828" (2025-08-28) sorts below "20260415" (2026-04-15).
        tail = model_id.rsplit("-", 1)[-1]
        if tail.isdigit():
            return tail if len(tail) == 8 else f"20{tail}"
        return ""

    # Several dated snapshots share one product name (e.g. two 4.0 releases)
    # — keep the newest per display name.
    by_name: dict[str, dict[str, str]] = {}
    for m in body.get("data", []):
        model_id = m.get("id", "")
        if "seedream" not in model_id.lower():
            continue
        if m.get("status") == "Shutdown":
            continue
        # "doubao-seedream-5-0-flash" → "Seedream 5.0 Flash"
        words = re.split(r"-(?!\d)|(?<!\d)-", (m.get("name") or model_id).replace("doubao-", ""))
        pretty = " ".join(word.replace("-", ".").capitalize() for word in words)
        prev = by_name.get(pretty)
        if prev is None or snapshot_key(model_id) > snapshot_key(prev["id"]):
            by_name[pretty] = {"id": model_id, "name": pretty}
    return _default_first(list(by_name.values()), DEFAULT_ARK_MODEL)


def jimeng_credentials(token: str | None) -> tuple[str | None, str | None]:
    """Jimeng's token field holds an ak/sk pair as JSON; (None, None) when it does not parse."""
    try:
        creds = json.loads(token or "")
    except (json.JSONDecodeError, TypeError):
        return None, None
    if not isinstance(creds, dict):
        return None, None
    return creds.get("access_key_id"), creds.get("secret_access_key")


JIMENG_MODELS = [
    {"id": "jimeng_t2i_v40", "name": "即梦 图片生成 4.0"},
    {"id": "jimeng_seedream46_cvtob", "name": "即梦 图片生成 4.6"},
    {"id": "jimeng_i2i_seed3_tilesr_cvtob", "name": "即梦 智能超清"},
]
DEFAULT_JIMENG_MODEL = "jimeng_t2i_v40"


def _draws_pictures(model: str) -> bool:
    """By its name, as Google's listing has no field for what a model answers
    with. The newest are gemini-nano-banana-*, with no "image" in it."""
    return any(word in model.lower() for word in ("image", "banana"))


def _takes_image_size(gemini_model: str) -> bool:
    """Google's image models draw at 1K unless they are told 2K or 4K. These
    draw at nothing but 1K, and a size they don't know is an error. Not a list
    of the ones that take a size: a model too new to be on it drew at 1K, and
    nobody was told. src/api/browser/ai.js has the same rule."""
    return not gemini_model.startswith("gemini-2.") and "-lite" not in gemini_model


def list_gemini_models(api_key: str) -> list[dict[str, str]]:
    """Fetch Gemini models that support image generation. Raises what
    ask_provider raises."""
    request = Request(
        # All of them: 50 come on a page unless more are asked for.
        url=f"{GEMINI_API_BASE}/models?pageSize=1000",
        headers={"x-goog-api-key": api_key},
        method="GET",
    )
    with ask_provider(request, timeout=15) as response:
        body = json.loads(response.read().decode("utf-8"))

    # Google lists several ids under one displayName (e.g. gemini-3-pro-image
    # AND gemini-3-pro-image-preview are both "Nano Banana Pro") — dedupe by
    # display name, preferring the stable (non "-preview") id.
    by_name: dict[str, dict[str, str]] = {}
    for m in body.get("models", []):
        name = m.get("name", "")
        model_id = name.split("/")[-1] if "/" in name else name
        methods = m.get("supportedGenerationMethods", [])
        if "generateContent" not in methods or not _draws_pictures(model_id):
            continue
        display = m.get("displayName", model_id)
        entry = {"id": model_id, "name": display}
        prev = by_name.get(display)
        if prev is None or (prev["id"].endswith("-preview") and not model_id.endswith("-preview")):
            by_name[display] = entry
    return _default_first(list(by_name.values()), DEFAULT_GEMINI_MODEL)


def fetch_openai_model_ids(api_key: str | None, base_url: str | None = None, *, timeout: float = 15) -> list[str]:
    """The model ids an OpenAI-style endpoint exposes (GET {base}/models with
    a Bearer token), in the endpoint's order. Raises what ask_provider
    raises."""
    headers = {"User-Agent": "Framebase/1.0"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    request = Request(url=(base_url or OPENAI_API_BASE).rstrip("/") + "/models", headers=headers, method="GET")
    with ask_provider(request, timeout=timeout) as response:
        body = json.loads(response.read().decode("utf-8"))
    ids = [entry.get("id") for entry in body.get("data") or []]
    return [model_id for model_id in ids if isinstance(model_id, str) and model_id.strip()]


def list_openai_models(api_key: str) -> list[dict[str, str]]:
    """Fetch OpenAI models that are image-related. Raises what ask_provider raises."""
    models = [{"id": mid, "name": mid} for mid in fetch_openai_model_ids(api_key) if _draws_pictures(mid)]
    return _default_first(models, DEFAULT_OPENAI_MODEL)


def list_compatible_models(api_key: str, base_url: str) -> list[dict[str, str]]:
    """All that the service has: any maker's, under names of its own, and
    nothing in the answer says which draw pictures. Those that are known to are
    first. Raises what ask_provider raises."""
    makers = ("flux", "seedream", "dall-e", "stable-diffusion", "sdxl", "imagen", "kolors", "ideogram", "recraft", "jimeng_t2i", "jimeng_i2i")

    def is_known(model: str) -> bool:
        name = model.lower()
        return "video" not in name and (_draws_pictures(name) or any(maker in name for maker in makers))

    ids = fetch_openai_model_ids(api_key, base_url)
    ids.sort(key=lambda mid: not is_known(mid))
    return _default_first([{"id": mid, "name": mid} for mid in ids], DEFAULT_OPENAI_MODEL)


def list_provider_models(provider: str, api_key: str, base_url: str | None = None) -> list[dict[str, str]]:
    """The models of a provider. Raises where it can't be asked: the app would
    take a list made up here for the provider's own, and put it in place of the
    one it has."""
    if provider == OPENAI_PROVIDER:
        return list_openai_models(api_key)
    if provider == OPENAI_COMPATIBLE_PROVIDER:
        return list_compatible_models(api_key, base_url or OPENAI_API_BASE)
    if provider == JIMENG_PROVIDER:
        return JIMENG_MODELS
    if provider == ARK_PROVIDER:
        return list_ark_models(api_key)
    # nanobanana uses Gemini under the hood
    return list_gemini_models(api_key)


@dataclass(slots=True)
class RepaintResult:
    provider: str
    model: str
    output_path: str
    mime_type: str
    prompt: str
    notes: list[str]


def _detect_mime_type(path: Path) -> str:
    mime_type, _ = mimetypes.guess_type(str(path))
    if not mime_type or not mime_type.startswith("image/"):
        raise ValueError(f"Unsupported image type for {path}")
    return mime_type


def _image_ext_from_mime(mime_type: str) -> str:
    if mime_type == "image/png":
        return ".png"
    if mime_type == "image/webp":
        return ".webp"
    return ".jpg"


def _gemini_response_parts(payload: dict) -> list[dict]:
    # candidates can be present-but-empty (safety block); fall through to the
    # "no image output" error, whose payload dump carries the block reason.
    candidates = payload.get("candidates") or [{}]
    return candidates[0].get("content", {}).get("parts", [])


class _NoPictureError(RuntimeError):
    pass


def _require_picture(image_bytes: bytes) -> None:
    """A provider can answer with what is no picture: an error page where the
    link to one led, a download that was cut off. Such an answer is an error,
    not a version of the photo. Decoded to its end, as the start of a file
    that was cut off is that of a whole one."""
    from PIL import Image

    try:
        with Image.open(io.BytesIO(image_bytes)) as picture:
            picture.load()
    except Exception as error:  # Pillow has an exception of its own for each format
        raise _NoPictureError("The provider's answer is not a picture that can be read.") from error


@contextlib.contextmanager
def _unfinished_in(folder: Path) -> Iterator[Path]:
    """A file to write to in `folder` that is gone after, whatever became of it.
    Its name starts with a dot and is no picture's, as the app's own have it
    (atomicReplace.js): where the process is stopped in between, no import and
    no watched folder takes what is left of it for a photo."""
    file = folder / f".afterframe-{uuid4()}.tmp"
    try:
        yield file
    finally:
        with contextlib.suppress(OSError):
            file.unlink(missing_ok=True)


def require_writable(folder: Path) -> None:
    """Tried, not asked: what a folder's permissions say is not all of it (a
    drive mounted read-only, a share, Windows)."""
    try:
        with _unfinished_in(folder) as file:
            file.write_bytes(b"\0")
    except OSError as error:
        raise OSError(f"The photo's folder can't be written to: {folder} ({error.strerror or error})") from error


def _write_output_bytes(target: Path, image_bytes: bytes, mime_type: str) -> Path:
    _require_picture(image_bytes)
    resolved = target
    if target.is_dir():
        resolved = target / f"ai-repaint-output{_image_ext_from_mime(mime_type)}"
    elif not target.suffix:
        resolved = target.with_suffix(_image_ext_from_mime(mime_type))
    resolved.parent.mkdir(parents=True, exist_ok=True)
    # Under its name only once it is whole.
    with _unfinished_in(resolved.parent) as file:
        file.write_bytes(image_bytes)
        try:
            os.replace(file, resolved)
        except OSError:
            # A folder can let files be written to it and none be renamed or
            # deleted (a share, an ACL). The picture has been paid for. What
            # stays there of the other file takes no room.
            with contextlib.suppress(OSError):
                os.truncate(file, 0)
            resolved.write_bytes(image_bytes)
    return resolved


def _said_in(body: str) -> str:
    """What a provider's error says: the message in the JSON it comes as, and
    the whole of it where there is none. Beside a message, an error that is
    text is no more than the name of the status ("Too Many Requests")."""
    try:
        answer = json.loads(body)
    except ValueError:
        return body
    if isinstance(answer, list):  # Gemini, asked the way OpenAI is
        answer = answer[0] if answer else None
    error = answer.get("error", answer) if isinstance(answer, dict) else None
    said = (error.get("message"),) if isinstance(error, dict) else (answer.get("message"), error) if isinstance(answer, dict) else ()
    return next((words for words in said if words and isinstance(words, str)), body)


# What a transfer that breaks off is raised as. While the request is still being
# sent, `ask_provider` makes a URLError of it; after that it comes as it is, and the
# last two are no OSError. Not all of HTTPException, which they come under: so
# does InvalidURL, and nothing was sent then.
_TRANSFER_ERRORS = (OSError, IncompleteRead, BadStatusLine)
# What `urlopen` says of a link it can't follow. It has all of the link, and the
# signature in it. So can an HTTPError, where a redirect can't be followed.
_NO_ADDRESS = (InvalidURL, ValueError)
# First in its message, as the panel has room for two lines.
_NOT_RECEIVED = "The picture may have been generated and charged, but it could not be received."
# The seconds between one try to download a picture and the next, and those
# after which none is begun or goes on: a job that says nothing for too long is
# taken for dead (STALL_MINUTES_BY_JOB_TYPE).
DOWNLOAD_PAUSES = (1, 3, 8)
DOWNLOAD_SECONDS = 600


def _what_went_wrong(error: Exception) -> str:
    if isinstance(error, _NoPictureError):
        return "what arrived is not a whole picture"
    if isinstance(error, _NO_ADDRESS):
        return "the link to it is no address"
    if isinstance(error, HTTPError):
        return f"HTTP {error.code}"
    cause = error.reason if isinstance(error, URLError) else error
    if isinstance(cause, TimeoutError):
        return "the connection timed out"
    return str(cause) if isinstance(error, URLError) else "the connection broke off"


def _post_image_api(provider_label: str, url: str, *, data: bytes, headers: dict[str, str]) -> dict:
    """POST to a provider image endpoint, wrapping transport errors uniformly.
    Sent once, whatever becomes of it: each one can cost money."""
    request = Request(url=url, data=data, headers=headers, method="POST")
    try:
        with ask_provider(request, timeout=300) as response:
            body = response.read()
        if body.lstrip()[:1] not in (b"{", b""):  # a page, where a base URL is wrong
            raise RuntimeError(f"{provider_label} request failed: the answer is not JSON.")
        return json.loads(body)
    except HTTPError as error:
        try:
            said = _said_in(error.read().decode("utf-8", errors="replace"))
        except _TRANSFER_ERRORS:
            said = str(error.reason)
        raise RuntimeError(f"{provider_label} request failed: HTTP {error.code}: {said}") from error
    except URLError as error:
        raise RuntimeError(f"{provider_label} request failed: {error.reason}") from error
    except (*_TRANSFER_ERRORS, json.JSONDecodeError, UnicodeDecodeError) as error:
        # Where its length wasn't said, an answer that is cut off ends like any other.
        why = "the connection broke off" if isinstance(error, ValueError) else _what_went_wrong(error)
        raise RuntimeError(f"{_NOT_RECEIVED} {provider_label} request failed: {why} before the whole answer arrived.") from error


def _read_before(ends: float, response: HTTPResponse) -> bytes:
    """All of the answer. The timeout of a request is for one read, and never
    met by an answer that keeps coming, however slowly."""
    parts = []
    while part := response.read1(1 << 16):
        if time.monotonic() > ends:
            raise TimeoutError
        parts.append(part)
    missing = getattr(response, "length", None)  # none for a data: link
    if missing:
        raise IncompleteRead(b"", missing)
    return b"".join(parts)


def _seconds_until(retry_after: str) -> float:
    """What a Retry-After asks for: it has the seconds, or a date."""
    retry_after = retry_after.strip()
    if retry_after.isdigit():
        return int(retry_after)
    with contextlib.suppress(ValueError):
        when = parsedate_to_datetime(retry_after)  # always GMT, also in the old form that doesn't say so
        return when.replace(tzinfo=when.tzinfo or UTC).timestamp() - time.time()
    return 0


def _download_picture(provider_label: str, url: str) -> tuple[bytes, str]:
    """(bytes, mime) of the picture an answer has a link to. Tried again when
    the transfer fails, as the picture is there and to fetch it costs nothing.
    Also when what came is no whole picture: where its length wasn't said, one
    that is cut off ends like any other."""
    ends = time.monotonic() + DOWNLOAD_SECONDS
    pauses: Iterator[float] = iter(DOWNLOAD_PAUSES)
    while True:
        try:
            with urlopen(url, timeout=120) as response:
                content_type = response.headers.get("Content-Type", "image/png")
                mime = "image/jpeg" if "jpeg" in content_type or "jpg" in content_type else "image/png"
                picture = _read_before(ends, response)
            _require_picture(picture)
            return picture, mime
        except (*_TRANSFER_ERRORS, *_NO_ADDRESS, _NoPictureError) as error:
            # A server that refuses (a link that has run out) will the next time
            # too, unless it is the time that was wrong.
            is_refused = isinstance(error, _NO_ADDRESS) or (
                isinstance(error, HTTPError) and error.code < 500 and error.code not in (408, 429)
            )
            pause = next(pauses, None)
            if pause and isinstance(error, HTTPError):
                pause = max(pause, _seconds_until(error.headers.get("Retry-After", "")))
            if is_refused or pause is None or time.monotonic() + pause > ends:
                raise RuntimeError(
                    f"{_NOT_RECEIVED} {provider_label} request failed: the picture could not be downloaded ({_what_went_wrong(error)})."
                ) from None if isinstance(error, (*_NO_ADDRESS, HTTPError)) else error
        time.sleep(pause)


def _extract_data_image(payload: dict, provider_label: str) -> tuple[bytes, str]:
    """Pull (bytes, mime) from an OpenAI-shaped response: data[0].b64_json or .url."""
    data_items = payload.get("data", [])
    if not data_items:
        raise RuntimeError(f"{provider_label} returned no image data: {json.dumps(payload, indent=2)}")
    item = data_items[0]
    b64 = item.get("b64_json")
    img_url = item.get("url")
    if b64:
        return base64.b64decode(b64), "image/png"
    if img_url:
        return _download_picture(provider_label, img_url)
    raise RuntimeError(f"{provider_label} response missing both b64_json and url.")


def reference_note(count: int) -> str:
    """The sentence appended to a repaint prompt when reference images ride
    along. Every provider receives the photo first and the references after
    it, and none of them labels its inputs, so the prompt has to say which
    image is which and what the references are for (colour and mood, not
    content)."""
    if count == 1:
        which = "The second image is a style reference"
        its = "its"
        them = "the reference image"
    else:
        which = f"The following {count} images are style references"
        its = "their"
        them = "the reference images"
    return (
        f"\n\nThe first image is the photo to edit. {which}: match {its} colour palette, tonal contrast, "
        f"white balance, saturation, film grain and overall mood as closely as possible, while keeping the "
        f"first photo's composition, subjects, geometry and details exactly as they are. Do not copy any "
        f"objects, people or scenery from {them}."
    )


def _with_references(prompt: str, reference_paths: Sequence[Path] | None) -> tuple[str, list[Path]]:
    """(prompt to send, reference files): the prompt grows the note above
    when there are references, and is left alone when there are none."""
    refs = [Path(p) for p in (reference_paths or [])]
    if not refs:
        return prompt, []
    return prompt + reference_note(len(refs)), refs


def run_mock_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    sent_prompt, refs = _with_references(prompt, reference_paths)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(input_path, output_path)
    notes = ["Mock mode copied the input image to validate the local repaint flow."]
    if refs:
        notes.append(f"Mock mode received {len(refs)} reference image(s): " + ", ".join(p.name for p in refs))
    return RepaintResult(
        provider="mock",
        model="mock-pass-through",
        output_path=str(output_path),
        mime_type=_detect_mime_type(input_path),
        prompt=sent_prompt,
        notes=notes,
    )


def _gemini_generate(
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str,
    parts: list[dict[str, Any]],
    aspect_ratio: str | None,
    image_size: str | None,
    provider: str,
) -> RepaintResult:
    """Shared Gemini generateContent flow: repaint and text-image differ only
    in the request parts they build and the provider name they report."""
    effective_key = api_key or os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not effective_key:
        raise ValueError("Missing Gemini API key. Set GEMINI_API_KEY or pass --api-key.")

    payload: dict[str, Any] = {
        "contents": [{"parts": parts}],
        "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]},
    }
    image_config: dict[str, Any] = {}
    if aspect_ratio:
        image_config["aspectRatio"] = aspect_ratio
    if image_size and _takes_image_size(model):
        image_config["imageSize"] = image_size
    if image_config:
        payload["generationConfig"]["imageConfig"] = image_config

    response_payload = _post_image_api(
        "Gemini",
        f"{GEMINI_API_BASE}/models/{model}:generateContent",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": effective_key},
    )

    text_notes: list[str] = []
    output_bytes: bytes | None = None
    output_mime = "image/png"
    for part in _gemini_response_parts(response_payload):
        text = part.get("text")
        if text:
            text_notes.append(text)
        inline_data = part.get("inlineData") or part.get("inline_data")
        if inline_data and inline_data.get("data"):
            output_bytes = base64.b64decode(inline_data["data"])
            output_mime = inline_data.get("mimeType") or inline_data.get("mime_type") or output_mime
            break
    if output_bytes is None:
        raise RuntimeError(f"Gemini returned no image output: {json.dumps(response_payload, indent=2)}")

    written_path = _write_output_bytes(output_path, output_bytes, output_mime)
    return RepaintResult(
        provider=provider,
        model=model,
        output_path=str(written_path),
        mime_type=output_mime,
        prompt=prompt,
        notes=text_notes,
    )


# A reference is read for its colours and mood, not its pixels, and the
# request carries every image inline: a 7 MB export per reference made the
# upload to Seedream time out. So references travel as JPEGs no longer than
# this on the long edge (a few hundred KB each).
REFERENCE_MAX_EDGE = 1536

_ORIENTATION_TAG = 0x0112


def _is_turned(picture) -> bool:
    """Whether an open picture is stored turned or mirrored, by its tag."""
    try:
        return picture.getexif().get(_ORIENTATION_TAG) in range(2, 9)
    except Exception:  # EXIF that can't be read is met with whatever its bytes led to
        return False


def _reference_image(path: Path) -> tuple[bytes, str]:
    """(bytes, mime) to send for a reference image: the file shrunk to
    REFERENCE_MAX_EDGE and re-encoded as JPEG, or the file as it is when
    Pillow cannot read it."""
    try:
        from PIL import Image, ImageOps

        from .imaging import register_heif
    except ImportError:  # pragma: no cover - Pillow is a sidecar dependency
        return path.read_bytes(), _detect_mime_type(path)
    register_heif()
    try:
        with Image.open(path) as opened:
            upright = ImageOps.exif_transpose(opened) if _is_turned(opened) else opened
            picture = upright.convert("RGB")
            picture.thumbnail((REFERENCE_MAX_EDGE, REFERENCE_MAX_EDGE))
            buffer = io.BytesIO()
            picture.save(buffer, format="JPEG", quality=90)
    except (OSError, ValueError):
        # Not something Pillow reads: the file goes as it is and the provider
        # says what it makes of it.
        return path.read_bytes(), mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    return buffer.getvalue(), "image/jpeg"


def _reference_part(path: Path) -> dict[str, Any]:
    data, mime = _reference_image(path)
    return {"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode("utf-8")}}


def _reference_b64(path: Path) -> str:
    return base64.b64encode(_reference_image(path)[0]).decode("utf-8")


def _reference_data_url(path: Path) -> str:
    data, mime = _reference_image(path)
    return f"data:{mime};base64," + base64.b64encode(data).decode("utf-8")


# The photo rides inline (base64 in JSON or a multipart part), so its byte
# size is the upload. No provider here renders above 4K, and a camera export
# saved at maximum quality is three times the bytes of the same pixels at
# quality 92: a 4000x2912 export (7 MB) stalled Seedream's write past its
# timeout. A photo within both limits goes as the file it is; otherwise it is
# re-encoded at SOURCE_MAX_EDGE, and shrunk once more if still too heavy.
SOURCE_MAX_EDGE = 4096
SOURCE_MAX_BYTES = 2_500_000
SOURCE_FALLBACK_EDGE = 3072
# The formats every provider reads, by Pillow's name for them (MPO: a JPEG with
# a second picture behind the first, as phones and cameras write them), with
# what each is sent as. By the file's bytes and not its name: a repaint is
# named .png whatever the provider sent, and the next one is made of it.
SENT_AS_IT_IS = {"JPEG": "image/jpeg", "MPO": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


def _source_image(path: Path, *, every_pixel: bool = False) -> tuple[bytes, str]:
    """(bytes, mime) to send for the photo being edited: upright, in a format
    every provider reads (a HEIC is not in one), and within the limits above
    unless it is to have `every_pixel`."""
    try:
        from PIL import Image, ImageOps

        from .imaging import register_heif

        register_heif()
        with Image.open(path) as opened:
            fits = every_pixel or (max(opened.size) <= SOURCE_MAX_EDGE and path.stat().st_size <= SOURCE_MAX_BYTES)
            # A provider that takes no notice of the orientation tag would
            # answer with a repaint of the photo lying on its side.
            turned = _is_turned(opened)
            if fits and not turned and opened.format in SENT_AS_IT_IS:
                return path.read_bytes(), SENT_AS_IT_IS[opened.format]
            # A phone's Display P3 without its profile is seen as a paler sRGB.
            # One of another colour model does not fit the RGB sent here.
            profile = opened.info.get("icc_profile") if opened.mode in ("RGB", "RGBA") else None
            upright = ImageOps.exif_transpose(opened) if turned else opened
            picture = upright.convert("RGB")
            if not every_pixel:
                picture.thumbnail((SOURCE_MAX_EDGE, SOURCE_MAX_EDGE))
            buffer = io.BytesIO()
            picture.save(buffer, format="JPEG", quality=92, icc_profile=profile)
            if buffer.tell() > SOURCE_MAX_BYTES and not every_pixel:
                picture.thumbnail((SOURCE_FALLBACK_EDGE, SOURCE_FALLBACK_EDGE))
                buffer = io.BytesIO()
                picture.save(buffer, format="JPEG", quality=90, icc_profile=profile)
    except (ImportError, OSError, ValueError):
        return path.read_bytes(), _detect_mime_type(path)
    return buffer.getvalue(), "image/jpeg"


def _source_part(path: Path) -> dict[str, Any]:
    data, mime = _source_image(path)
    return {"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode("utf-8")}}


def _source_data_url(path: Path) -> str:
    data, mime = _source_image(path)
    return f"data:{mime};base64," + base64.b64encode(data).decode("utf-8")


def run_gemini_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_GEMINI_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    sent_prompt, refs = _with_references(prompt, reference_paths)
    # The photo comes first, the references after it — the order the note in
    # the prompt describes.
    parts: list[dict[str, Any]] = [{"text": sent_prompt}, _source_part(input_path)]
    parts.extend(_reference_part(ref) for ref in refs)
    return _gemini_generate(
        output_path,
        sent_prompt,
        api_key=api_key,
        model=model,
        parts=parts,
        aspect_ratio=aspect_ratio,
        image_size=image_size,
        provider="gemini",
    )


def run_nanobanana_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_GEMINI_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    result = run_gemini_repaint(
        input_path=input_path,
        output_path=output_path,
        prompt=prompt,
        api_key=api_key,
        model=model,
        aspect_ratio=aspect_ratio,
        image_size=image_size,
        reference_paths=reference_paths,
    )
    return RepaintResult(
        provider=NANOBANANA_PROVIDER,
        model=result.model,
        output_path=result.output_path,
        mime_type=result.mime_type,
        prompt=result.prompt,
        notes=result.notes,
    )


def _openai_images_call(
    url: str,
    *,
    api_key: str,
    content_type: str,
    data: bytes,
    output_path: Path,
    model: str,
    prompt: str,
) -> RepaintResult:
    """POST to an OpenAI images endpoint (edits or generations), write the
    image it returns and describe the result."""
    payload = _post_image_api(
        "OpenAI",
        url,
        data=data,
        headers={
            "Content-Type": content_type,
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "Framebase/1.0",
        },
    )
    output_bytes, output_mime = _extract_data_image(payload, "OpenAI")
    written_path = _write_output_bytes(output_path, output_bytes, output_mime)
    return RepaintResult(
        provider=OPENAI_PROVIDER,
        model=model,
        output_path=str(written_path),
        mime_type=output_mime,
        prompt=prompt,
        notes=[],
    )


def _openai_size_from_resolution(aspect_ratio: str | None) -> str:
    """Map the aspect_ratio hint to an OpenAI image size string."""
    if aspect_ratio == "1:1":
        return "1024x1024"
    if aspect_ratio in ("9:16", "3:4"):
        return "1024x1536"
    if aspect_ratio in ("16:9", "4:3"):
        return "1536x1024"
    # Default: auto (let the API decide based on input)
    return "auto"


def run_openai_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_OPENAI_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    base_url: str = OPENAI_API_BASE,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    effective_key = api_key or os.environ.get("OPENAI_API_KEY")
    if not effective_key:
        raise ValueError("Missing OpenAI API key. Set OPENAI_API_KEY or pass --api-key.")

    sent_prompt, refs = _with_references(prompt, reference_paths)
    # Build multipart/form-data request
    boundary = f"----FormBoundary{base64.b64encode(os.urandom(12)).decode()}"
    parts: list[bytes] = []

    def _add_field(name: str, value: str) -> None:
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode()
        )

    def _add_image(path: Path, content: bytes, mime_type: str) -> None:
        # Named by what is sent, which can be another format than the file: a
        # server may go by the name.
        filename = path.stem + _image_ext_from_mime(mime_type)
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="image[]"; filename="{filename}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n".encode()
            + content
            + b"\r\n"
        )

    _add_field("model", model)
    _add_field("prompt", sent_prompt)
    # The edits endpoint takes several `image[]` parts; the first is the photo
    # the prompt's note calls "the first image", the rest are the references.
    _add_image(input_path, *_source_image(input_path))
    for ref in refs:
        _add_image(ref, *_reference_image(ref))

    size = _openai_size_from_resolution(aspect_ratio)
    _add_field("size", size)

    body = b"".join(parts) + f"--{boundary}--\r\n".encode()
    return _openai_images_call(
        f"{base_url.rstrip('/')}/images/edits",
        api_key=effective_key,
        content_type=f"multipart/form-data; boundary={boundary}",
        data=body,
        output_path=output_path,
        model=model,
        prompt=sent_prompt,
    )


def _get_image_dimensions(data: bytes) -> tuple[int, int]:
    """Extract width, height from JPEG or PNG header bytes."""
    import struct
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        # PNG: IHDR chunk starts at byte 16
        w, h = struct.unpack('>II', data[16:24])
        return w, h
    if data[:2] == b'\xff\xd8':
        # JPEG: scan for SOFn markers
        i = 2
        while i < len(data) - 9:
            if data[i] != 0xFF:
                break
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack('>HH', data[i + 5:i + 9])
                return w, h
            length = struct.unpack('>H', data[i + 2:i + 4])[0]
            i += 2 + length
    raise ValueError("Cannot determine image dimensions")


def _make_white_mask_png(w: int, h: int) -> bytes:
    """Create a grayscale PNG of given dimensions, all pixels 255 (white)."""
    import struct
    import zlib
    # Grayscale 8-bit PNG
    ihdr_data = struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)
    raw_rows = b''
    for _ in range(h):
        raw_rows += b'\x00' + b'\xff' * w  # filter byte + pixel data
    compressed = zlib.compress(raw_rows)

    def chunk(ctype: bytes, data: bytes) -> bytes:
        c = ctype + data
        crc = zlib.crc32(c) & 0xFFFFFFFF
        return struct.pack('>I', len(data)) + c + struct.pack('>I', crc)

    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr_data) + chunk(b'IDAT', compressed) + chunk(b'IEND', b'')


def _jimeng_size_params(aspect_ratio: str | None, image_size: str | None) -> dict[str, Any]:
    """Return width/height or size params for Jimeng based on aspect_ratio and resolution."""
    res_map = {"1k": 1024, "2k": 2048, "4k": 4096}
    base = res_map.get((image_size or "2k").lower(), 2048)
    ratio_map = {
        "1:1": (base, base),
        "4:3": (int(base * 1.155), int(base * 0.866)),
        "3:4": (int(base * 0.866), int(base * 1.155)),
        "16:9": (int(base * 1.333), int(base * 0.75)),
        "9:16": (int(base * 0.75), int(base * 1.333)),
    }
    if aspect_ratio and aspect_ratio in ratio_map:
        w, h = ratio_map[aspect_ratio]
        return {"width": w, "height": h}
    return {"size": base * base}


def _jimeng_client(access_key_id: str | None, secret_access_key: str | None):
    ak = access_key_id or os.environ.get("VOLC_ACCESSKEY")
    sk = secret_access_key or os.environ.get("VOLC_SECRETKEY")
    if not ak or not sk:
        raise ValueError("Missing Volcengine AccessKey/SecretKey.")

    from volcengine.visual.VisualService import VisualService

    vs = VisualService()
    vs.set_ak(ak)
    vs.set_sk(sk)
    return vs


def _jimeng_submit_poll_extract(vs, submit_body: dict[str, Any], req_key: str) -> tuple[bytes, str]:
    """Shared submit → poll → extract flow for the sync2async CV API."""
    submit_resp = vs.cv_sync2async_submit_task(submit_body)
    code = submit_resp.get("code")
    if code != 10000:
        msg = submit_resp.get("message", "Unknown error")
        raise RuntimeError(f"Jimeng submit failed ({code}): {msg}")
    task_id = submit_resp["data"]["task_id"]

    poll_resp: dict[str, Any] = {}
    consecutive_errors = 0
    for attempt in range(180):  # up to ~6 minutes (plus 50430 backoff)
        time.sleep(2)
        try:
            poll_resp = vs.cv_sync2async_get_result({"req_key": req_key, "task_id": task_id})
        except Exception:
            # Transient network errors — retry, but a persistently failing
            # poll (bad signature, DNS) should surface long before the full
            # timeout would.
            consecutive_errors += 1
            if consecutive_errors >= 10 or attempt >= 179:
                raise
            continue
        consecutive_errors = 0
        poll_code = poll_resp.get("code")
        if poll_code == 50430:
            # Concurrent limit — wait and retry
            time.sleep(5)
            continue
        if poll_code != 10000:
            msg = poll_resp.get("message", "Unknown error")
            raise RuntimeError(f"Jimeng poll failed ({poll_code}): {msg}")
        status = poll_resp.get("data", {}).get("status", "")
        if status == "done":
            break
        if status in ("not_found", "expired"):
            raise RuntimeError(f"Jimeng task {status}: {task_id}")
    else:
        raise RuntimeError(f"Jimeng task timed out: {task_id}")

    data = poll_resp.get("data", {})
    b64_list = data.get("binary_data_base64") or []
    url_list = data.get("image_urls") or []
    if b64_list and b64_list[0]:
        return base64.b64decode(b64_list[0]), "image/png"
    if url_list:
        return _download_picture("Jimeng", url_list[0])
    raise RuntimeError("Jimeng returned no image data")


def run_jimeng_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    access_key_id: str | None,
    secret_access_key: str | None,
    model: str = DEFAULT_JIMENG_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    scale: float | None = None,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    vs = _jimeng_client(access_key_id, secret_access_key)

    req_key = model or DEFAULT_JIMENG_MODEL
    # The upscaler wants every pixel of the original; the others get the
    # photo within SOURCE_MAX_EDGE like every other provider.
    image_bytes = _source_image(input_path, every_pixel=req_key == "jimeng_i2i_seed3_tilesr_cvtob")[0]
    img_b64 = base64.b64encode(image_bytes).decode("utf-8")
    # The upscaler and the inpainter take exactly the images they take; only
    # the image-generation models accept more input images, so the references
    # (and the note about them) apply there alone.
    takes_references = req_key not in ("jimeng_i2i_seed3_tilesr_cvtob", "jimeng_image2image_dream_inpaint")
    sent_prompt, refs = _with_references(prompt, reference_paths if takes_references else None)

    # Build submit payload based on model type
    submit_body: dict[str, Any] = {
        "req_key": req_key,
        "prompt": sent_prompt,
    }

    if req_key == "jimeng_i2i_seed3_tilesr_cvtob":
        # 智能超清 — no prompt, just image + resolution
        submit_body = {
            "req_key": req_key,
            "binary_data_base64": [img_b64],
            "resolution": (image_size or "4k").lower(),
        }
        if scale is not None:
            submit_body["scale"] = int(scale * 100)
    elif req_key == "jimeng_image2image_dream_inpaint":
        # Inpainting needs image + mask; for repaint without mask, use full white mask
        w, h = _get_image_dimensions(image_bytes)
        # Build a grayscale PNG (all 255 = repaint everything)
        mask_png = _make_white_mask_png(w, h)
        mask_b64 = base64.b64encode(mask_png).decode("utf-8")
        submit_body["binary_data_base64"] = [img_b64, mask_b64]
    else:
        # 图片生成 4.0 / 4.6 — image-to-image via binary_data_base64; the photo
        # first, then the references, as the prompt's note says.
        submit_body["binary_data_base64"] = [img_b64] + [_reference_b64(ref) for ref in refs]
        submit_body["force_single"] = True
        size_params = _jimeng_size_params(aspect_ratio, image_size)
        submit_body.update(size_params)
        if scale is not None:
            # 4.0 takes 0 to 1, 4.6 a whole number from 1 to 100.
            submit_body["scale"] = max(1, round(scale * 100)) if req_key == "jimeng_seedream46_cvtob" else scale

    output_bytes, output_mime = _jimeng_submit_poll_extract(vs, submit_body, req_key)

    written_path = _write_output_bytes(output_path, output_bytes, output_mime)
    return RepaintResult(
        provider=JIMENG_PROVIDER,
        model=req_key,
        output_path=str(written_path),
        mime_type=output_mime,
        prompt=sent_prompt,
        notes=[],
    )


# ---------------------------------------------------------------------------
# Text-to-image (handwriting sticker generation).
#
# Unlike repaint these take no source photo: the prompt asks for black
# handwriting on a plain white background and the renderer mattes the result
# into an alpha sticker. An optional reference image steers the writing style
# (all three providers honor it; validated 2026-08).



def _openai_t2i_size(aspect_ratio: str | None, model: str) -> str:
    # gpt-image-2 accepts flexible sizes (multiples of 16, ratio <= 3:1);
    # earlier models only know the three fixed sizes.
    flexible = model.startswith("gpt-image-2")
    if aspect_ratio == "1:1":
        return "1024x1024"
    if aspect_ratio == "9:16":
        return "1024x1536"
    if aspect_ratio == "3:1":
        return "1536x512" if flexible else "1536x1024"
    if aspect_ratio == "1:3":
        return "512x1536" if flexible else "1024x1536"
    return "1536x1024"


def run_mock_text_image(output_path: Path, prompt: str) -> RepaintResult:
    """Render black text on white with PIL — offline dev + e2e fixture."""
    from PIL import Image, ImageDraw, ImageFont

    # The UI wraps the literal text in 「」 inside the prompt template.
    text = prompt
    if "「" in prompt and "」" in prompt:
        text = prompt.split("「", 1)[1].split("」", 1)[0]
    text = (text or "mock").strip()[:16]

    # The same kind of picture on every system: a line of words 160 px high, as wide as
    # they are. Pillow's own font at that size where the system has none of these (it
    # draws a box for a Chinese character); its default, 10 px, made a sticker about as
    # tall as wide.
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont | None = None
    for candidate in (
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/simsun.ttc",
    ):
        try:
            font = ImageFont.truetype(candidate, 160)
            break
        except OSError:
            continue
    if font is None:
        font = ImageFont.load_default(size=160)

    img = Image.new("RGB", (1536, 512), "white")
    draw = ImageDraw.Draw(img)
    bbox = draw.textbbox((0, 0), text, font=font)
    x = (img.width - (bbox[2] - bbox[0])) // 2 - bbox[0]
    y = (img.height - (bbox[3] - bbox[1])) // 2 - bbox[1]
    draw.text((x, y), text, fill="black", font=font)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(output_path, "PNG")
    return RepaintResult(
        provider="mock",
        model="mock-text-image",
        output_path=str(output_path),
        mime_type="image/png",
        prompt=prompt,
        notes=["Mock mode rendered the text locally to validate the flow."],
    )


def run_gemini_text_image(
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_GEMINI_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    ref_image_path: Path | None = None,
) -> RepaintResult:
    parts: list[dict[str, Any]] = []
    if ref_image_path is not None:
        parts.append(
            {
                "inline_data": {
                    "mime_type": _detect_mime_type(ref_image_path),
                    "data": base64.b64encode(ref_image_path.read_bytes()).decode("utf-8"),
                }
            }
        )
    parts.append({"text": prompt})

    # Gemini's imageConfig has no 3:1 band — fall back to the nearest one.
    gemini_aspect = {"3:1": "16:9", "1:3": "9:16"}.get(aspect_ratio or "", aspect_ratio)
    return _gemini_generate(
        output_path,
        prompt,
        api_key=api_key,
        model=model,
        parts=parts,
        aspect_ratio=gemini_aspect,
        image_size=image_size,
        provider=NANOBANANA_PROVIDER,
    )


def run_openai_text_image(
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_OPENAI_MODEL,
    aspect_ratio: str | None = None,
    quality: str | None = None,
    base_url: str = OPENAI_API_BASE,
    ref_image_path: Path | None = None,
) -> RepaintResult:
    # With a style reference the edits endpoint (multipart, existing repaint
    # implementation) is the right call; plain generation is a JSON POST.
    if ref_image_path is not None:
        return run_openai_repaint(
            input_path=ref_image_path,
            output_path=output_path,
            prompt=prompt,
            api_key=api_key,
            model=model,
            aspect_ratio=aspect_ratio
            if aspect_ratio in ("1:1", "16:9", "9:16", "4:3", "3:4")
            else ("9:16" if aspect_ratio == "1:3" else "16:9"),
            image_size=None,
            base_url=base_url,
        )

    effective_key = api_key or os.environ.get("OPENAI_API_KEY")
    if not effective_key:
        raise ValueError("Missing OpenAI API key. Set OPENAI_API_KEY or pass --api-key.")

    body: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "size": _openai_t2i_size(aspect_ratio, model),
        "n": 1,
    }
    if quality:
        body["quality"] = quality

    return _openai_images_call(
        f"{base_url.rstrip('/')}/images/generations",
        api_key=effective_key,
        content_type="application/json",
        data=json.dumps(body).encode("utf-8"),
        output_path=output_path,
        model=model,
        prompt=prompt,
    )


def _ark_size(aspect_ratio: str | None, image_size: str | None = None) -> str:
    # Ark wants 'WIDTHxHEIGHT' (or a preset: '1K', '1.5K' and '2K', and for
    # Seedream 4.0 '1K', '2K' and '4K'); ratio strings are rejected. An
    # explicit aspect band wins (pixel dims, ~2K tier);
    # without one the requested size tier passes through as a preset — the
    # repaint path's common case (preserve input aspect, user-picked size).
    mapping = {
        "1:1": "2048x2048",
        "16:9": "2560x1440",
        "9:16": "1440x2560",
        "4:3": "2304x1728",
        "3:4": "1728x2304",
        "3:1": "3456x1152",
        "1:3": "1152x3456",
    }
    if aspect_ratio in mapping:
        return mapping[aspect_ratio]
    tier = (image_size or "2K").upper()
    return tier if tier in ("1K", "2K", "4K") else "2K"


def _ark_generate(
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str,
    aspect_ratio: str | None,
    image_size: str | None = None,
    image_input: str | list[str] | None = None,
) -> RepaintResult:
    effective_key = api_key or os.environ.get("ARK_API_KEY")
    if not effective_key:
        raise ValueError("Missing Ark API key. Set ARK_API_KEY or configure the provider token.")

    body: dict[str, Any] = {
        "model": model or DEFAULT_ARK_MODEL,
        "prompt": prompt,
        "size": _ark_size(aspect_ratio, image_size),
        # A link (good for 24 hours) and not the picture itself: a transfer that
        # breaks off can then be tried again without generating it again.
        "response_format": "url",
        "watermark": False,
    }
    # Seedream takes one image as a string and several as a list (the photo
    # first, then the references).
    if image_input:
        body["image"] = image_input

    payload = _post_image_api(
        "Ark",
        f"{ARK_API_BASE}/images/generations",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {effective_key}",
        },
    )
    output_bytes, output_mime = _extract_data_image(payload, "Ark")

    written_path = _write_output_bytes(output_path, output_bytes, output_mime)
    return RepaintResult(
        provider=ARK_PROVIDER,
        model=model or DEFAULT_ARK_MODEL,
        output_path=str(written_path),
        mime_type=output_mime,
        prompt=prompt,
        notes=[],
    )


def _file_to_data_url(path: Path) -> str:
    mime = _detect_mime_type(path)
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("utf-8")


def run_ark_text_image(
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_ARK_MODEL,
    aspect_ratio: str | None = None,
    ref_image_path: Path | None = None,
) -> RepaintResult:
    image_input = _file_to_data_url(ref_image_path) if ref_image_path else None
    return _ark_generate(
        output_path, prompt, api_key=api_key, model=model,
        aspect_ratio=aspect_ratio, image_input=image_input,
    )


def run_ark_repaint(
    input_path: Path,
    output_path: Path,
    prompt: str,
    *,
    api_key: str | None,
    model: str = DEFAULT_ARK_MODEL,
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    reference_paths: Sequence[Path] | None = None,
) -> RepaintResult:
    sent_prompt, refs = _with_references(prompt, reference_paths)
    photo_url = _source_data_url(input_path)
    image_input: str | list[str] = [photo_url, *(_reference_data_url(ref) for ref in refs)] if refs else photo_url
    return _ark_generate(
        output_path, sent_prompt, api_key=api_key, model=model,
        aspect_ratio=aspect_ratio, image_size=image_size,
        image_input=image_input,
    )


def run_jimeng_text_image(
    output_path: Path,
    prompt: str,
    *,
    access_key_id: str | None,
    secret_access_key: str | None,
    model: str = "jimeng_seedream46_cvtob",
    aspect_ratio: str | None = None,
    image_size: str | None = None,
    ref_image_path: Path | None = None,
) -> RepaintResult:
    vs = _jimeng_client(access_key_id, secret_access_key)

    req_key = model or "jimeng_seedream46_cvtob"
    submit_body: dict[str, Any] = {
        "req_key": req_key,
        "prompt": prompt,
        "force_single": True,
    }
    if ref_image_path is not None:
        submit_body["binary_data_base64"] = [
            base64.b64encode(ref_image_path.read_bytes()).decode("utf-8")
        ]

    res_map = {"1k": 1024, "2k": 2048, "4k": 4096}
    base = res_map.get((image_size or "2k").lower(), 2048)
    ratio_map = {
        "1:1": (base, base),
        "16:9": (int(base * 1.333), int(base * 0.75)),
        "9:16": (int(base * 0.75), int(base * 1.333)),
        "3:1": (int(base * 1.5), int(base * 0.5)),
        "1:3": (int(base * 0.5), int(base * 1.5)),
    }
    if aspect_ratio in ratio_map:
        w, h = ratio_map[aspect_ratio]
        submit_body.update({"width": w, "height": h})
    else:
        submit_body["size"] = base * base

    output_bytes, output_mime = _jimeng_submit_poll_extract(vs, submit_body, req_key)

    written_path = _write_output_bytes(output_path, output_bytes, output_mime)
    return RepaintResult(
        provider=JIMENG_PROVIDER,
        model=req_key,
        output_path=str(written_path),
        mime_type=output_mime,
        prompt=prompt,
        notes=[],
    )
