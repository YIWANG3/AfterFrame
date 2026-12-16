"""Reject only identifiable capture equipment contradicted by this asset's EXIF.

The browser uses the same whole-name patterns and cases. An unknown body,
a technique ("telephoto"), or a longer description is not evidence.
"""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import NamedTuple

_RULES = json.loads((Path(__file__).parent / "data" / "annotation_gear.json").read_text(encoding="utf-8"))
_MAKES = {alias: make for make, aliases in _RULES["makes"].items() for alias in aliases}
_BODIES = {make: re.compile(pattern) for make, pattern in _RULES["bodies"].items()}
_CAPTURE = re.compile(r"^(?:(?:shot (?:on|with)|taken with|camera)(?:\s*[:：]\s*|\s+)|(?:拍摄设备|拍摄相机|相机)[:：]\s*)")


def _key(value: object) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"[\s._,‐‑–-]+", "", unicodedata.normalize("NFKC", value).lower().lstrip("#"))


class _Camera(NamedTuple):
    make: str
    body: str = ""
    version: str = ""


def _camera(key: str) -> _Camera | None:
    if key in _MAKES:
        return _Camera(_MAKES[key])
    for make, pattern in _BODIES.items():
        # Try the whole model before stripping a brand: "iphone" and
        # "sonyalpha" are also names in their own right.
        for prefix in ("", *_RULES["makes"][make]):
            if key.startswith(prefix) and (match := pattern.fullmatch(key[len(prefix):])):
                version = match[2] if match.lastindex == 2 else ""
                return _Camera(make, match[1], _RULES["versions"].get(version, version))
    return None


def _recorded_camera(metadata: dict) -> _Camera | None:
    maker = _key(metadata.get("camera_make"))
    make = _MAKES.get(maker)
    model = _key(metadata.get("camera_model"))
    # A short code like R7 can also be a phone. Never infer a brand over
    # an unrecognized manufacturer or from an ambiguous model alone.
    if maker and not make:
        return None
    camera = _camera(model)
    if not camera:
        return _Camera(make) if make else None
    if make:
        return camera if make == camera.make else None
    prefixes = _RULES["makes"][camera.make] + _RULES["modelPrefixes"]
    return camera if model.startswith(tuple(prefixes)) else None


class GearCheck:
    def __init__(self, metadata: dict):
        self.lens = _MAKES.get(_key(metadata.get("lens_make")))
        self.camera = _recorded_camera(metadata)

    def conflicts(self, raw: str, tag: str, group: str | None) -> bool:
        # A camera in the subject group can be in front of a different
        # camera. Flat replies need an explicit claim or a known gear group.
        if group and group != "gear":
            return False
        for spelling in {raw, tag}:
            text = spelling.strip().lower()
            claim = _CAPTURE.match(text)
            if not claim and group != "gear":
                continue
            key = _key(text[claim.end():] if claim else text)
            if key.endswith(("lens", "镜头")):
                lens = _MAKES.get(re.sub(r"(?:lens|镜头)$", "", key))
                if lens and self.lens and lens != self.lens:
                    return True
                continue
            body = re.sub(r"(?:camera|body|机身|相机)$", "", key)
            proposed = _camera(body)
            actual = self.camera
            if not proposed or not actual:
                continue
            if not proposed.body and not claim and body == key:
                # A bare brand may refer to a third-party or adapted lens.
                if proposed.make == self.lens or proposed.make in _RULES["lensBrands"]:
                    continue
            if proposed.make != actual.make:
                # A product and its manufacturer can carry different names.
                if any(proposed.make in pair and actual.make in pair for pair in _RULES["coBrands"]):
                    continue
                return True
            if proposed.body and actual.body and proposed.body != actual.body:
                return True
            # A missing generation can be an abbreviated name.
            if proposed.version and actual.version and proposed.version != actual.version:
                return True
        return False
