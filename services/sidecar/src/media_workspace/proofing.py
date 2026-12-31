"""Soft proofing: a printer's ICC profile as a table the lightbox recolours
photos with (docs/soft-proof-design.md).

The table is Display P3 in, Display P3 out, the colour space the lightbox
draws in. Its fourth channel is how far the paper is from the colour asked
for, which the gamut warning is drawn from.

Profiles come from outside (printer drivers, a paper maker's site), and this
is the only place they are parsed.
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
from collections import Counter
from collections.abc import Iterable, Iterator
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageCms

from .color_profiles import display_p3_icc

# The table's points along each axis. 49 and 65 are no closer to converting
# the photo directly.
GRID = 33
# The fourth channel holds the distance (Delta E 1976) times this.
DISTANCE_SCALE = 10
# Shadows darker than this are never warned about: with black point
# compensation the paper lifts them all together, and no detail is lost.
SHADOW_L = 20

INTENTS = {
    "relative": ImageCms.Intent.RELATIVE_COLORIMETRIC,
    "perceptual": ImageCms.Intent.PERCEPTUAL,
}
_SUFFIXES = {".icc", ".icm"}
_MAX_BYTES = 64 * 1024 * 1024
_HEADER_BYTES = 128
_MODES = {b"RGB ": "RGB", b"CMYK": "CMYK"}


class UnusableProfile(Exception):
    """Why a file can't be proofed with: not_printer, gray, unreadable or missing."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _mode_of(header: bytes) -> str:
    """RGB or CMYK, by a profile's first 128 bytes."""
    if len(header) < _HEADER_BYTES or header[36:40] != b"acsp":
        raise UnusableProfile("unreadable")
    if header[12:16] != b"prtr":
        raise UnusableProfile("not_printer")
    mode = _MODES.get(header[16:20])
    if mode is None:
        raise UnusableProfile("gray" if header[16:20] == b"GRAY" else "unreadable")
    return mode


def _read(path: Path) -> bytes:
    """A profile's bytes; its header is looked at before the rest is read."""
    try:
        with path.open("rb") as file:
            header = file.read(_HEADER_BYTES)
            _mode_of(header)
            data = header + file.read(_MAX_BYTES)
    except FileNotFoundError as error:
        raise UnusableProfile("missing") from error
    except OSError as error:
        raise UnusableProfile("unreadable") from error
    if len(data) > _MAX_BYTES:
        raise UnusableProfile("unreadable")
    return data


def _open(data: bytes) -> ImageCms.ImageCmsProfile:
    try:
        return ImageCms.ImageCmsProfile(BytesIO(data))
    except (ImageCms.PyCMSError, OSError, ValueError) as error:
        raise UnusableProfile("unreadable") from error


def _id_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:32]


def _name_of(data: bytes, path: Path) -> str:
    """What the profile calls itself, or its file's name."""
    text = _open(data).profile.profile_description or ""
    return re.sub(r"[\x00-\x1f\x7f\s]+", " ", text).strip()[:200] or path.stem


# ── the profiles on this computer ──


def _profile_files(folder: Path) -> Iterator[Path]:
    for where, _folders, names in os.walk(folder):
        for name in names:
            if Path(name).suffix.lower() in _SUFFIXES and not name.startswith("."):
                yield Path(where) / name


def list_profiles(folders: Iterable[tuple[str, Path]]) -> list[dict[str, Any]]:
    """The printer profiles in `folders` ((source, folder) pairs), by name.
    One found in several places is listed once, where it was found first."""
    found: dict[str, dict[str, Any]] = {}
    for source, folder in folders:
        for path in sorted(_profile_files(folder)):
            try:
                data = _read(path)
                key = _id_of(data)
                if key not in found:
                    found[key] = {
                        "id": key, "name": _name_of(data, path), "source": source,
                        "space": _mode_of(data), "path": str(path),
                    }
            except UnusableProfile:
                continue
    # A driver may give several papers one name; the file's tells them apart.
    names = Counter(entry["name"] for entry in found.values())
    for entry in found.values():
        stem = Path(entry["path"]).stem
        if names[entry["name"]] > 1 and stem != entry["name"]:
            entry["name"] = f"{entry['name']} ({stem})"
    return sorted(found.values(), key=lambda entry: (entry["name"].casefold(), entry["path"]))


def import_profile(source: Path, folder: Path) -> dict[str, Any]:
    """Copies a profile into `folder`, unless it is there already. What is
    checked is what is written: the file is read once."""
    data = _read(source)
    key = _id_of(data)
    name = _name_of(data, source)
    build_table(data, "relative", True)   # a profile without the tables a proof needs fails here
    for path in _profile_files(folder):
        try:
            if _id_of(_read(path)) == key:
                return {"id": key, "name": name}
        except UnusableProfile:
            continue
    folder.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r'[/\\:*?"<>|\x00-\x1f]', "_", source.stem).strip(" .")[:80] or "profile"
    number = 1
    while True:
        target = folder / (f"{stem}.icc" if number == 1 else f"{stem} ({number}).icc")
        try:
            with target.open("xb") as file:
                file.write(data)
            return {"id": key, "name": name}
        except FileExistsError:
            number += 1


# ── the table ──


def _grid() -> Image.Image:
    """Every point of the table as a picture. Red varies fastest, then green:
    the order a 3D texture is laid out in."""
    steps = np.rint(np.linspace(0, 255, GRID)).astype(np.uint8)
    blue, green, red = np.meshgrid(steps, steps, steps, indexing="ij")
    return Image.fromarray(np.stack([red, green, blue], axis=-1).reshape(GRID, GRID * GRID, 3))


def _apply(image: Image.Image, *transforms: ImageCms.ImageCmsTransform) -> Image.Image:
    for transform in transforms:
        converted = ImageCms.applyTransform(image, transform)
        assert converted is not None   # only an in-place conversion returns None
        image = converted
    return image


def _lab(image: Image.Image) -> np.ndarray:
    """L* 0 to 100, a* and b* signed, from Pillow's eight-bit LAB."""
    stored = np.frombuffer(image.tobytes(), np.uint8).reshape(-1, 3)
    opponents = stored[:, 1:].astype(np.int8).astype(np.float32)
    return np.column_stack([stored[:, 0] * (100 / 255), opponents]).astype(np.float32)


def build_table(data: bytes, intent: str, paper: bool) -> bytes:
    """GRID³ RGBA points. `paper`: with the paper's white and the ink's black;
    without, only what the printer can't print is changed."""
    mode = _mode_of(data)
    printer = _open(data)
    screen = _open(display_p3_icc())
    relative = INTENTS["relative"]
    compensated = ImageCms.Flags.BLACKPOINTCOMPENSATION
    grid = _grid()
    try:
        if paper:
            # The two intents are the other way round from what they sound
            # like: renderingIntent takes the photo to the printer, and
            # proofRenderingIntent the print to the screen. Swapped, nothing
            # fails, but the paper comes out pure white.
            shown = _apply(grid, ImageCms.buildProofTransform(
                screen, screen, printer, "RGB", "RGB",
                renderingIntent=INTENTS[intent],
                proofRenderingIntent=ImageCms.Intent.ABSOLUTE_COLORIMETRIC,
                flags=ImageCms.Flags.SOFTPROOFING | compensated,
            ))
        else:
            shown = _apply(
                grid,
                ImageCms.buildTransform(screen, printer, "RGB", mode, INTENTS[intent], compensated),
                ImageCms.buildTransform(printer, screen, mode, "RGB", relative, compensated),
            )
        lab = ImageCms.createProfile("LAB")
        asked = _lab(_apply(grid, ImageCms.buildTransform(screen, lab, "RGB", "LAB", relative)))
        printed = _lab(_apply(grid, ImageCms.buildProofTransform(
            screen, lab, printer, "RGB", "LAB",
            renderingIntent=relative, proofRenderingIntent=relative, flags=ImageCms.Flags.SOFTPROOFING,
        )))
    except (ImageCms.PyCMSError, OSError, ValueError) as error:
        raise UnusableProfile("unreadable") from error
    distance = np.linalg.norm(asked - printed, axis=1) * DISTANCE_SCALE
    distance[asked[:, 0] < SHADOW_L] = 0
    colours = np.asarray(shown).reshape(-1, 3)
    return np.column_stack([colours, np.clip(np.rint(distance), 0, 255).astype(np.uint8)]).tobytes()


def proof_table(path: Path, profile_id: str, intent: str, paper: bool) -> dict[str, Any]:
    """The table of the profile at `path`, which must still be the one asked for."""
    data = _read(path)
    if _id_of(data) != profile_id:
        raise UnusableProfile("missing")
    return {"size": GRID, "table": base64.b64encode(build_table(data, intent, paper)).decode("ascii")}
