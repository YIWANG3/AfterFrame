"""ICC profiles the app needs that Pillow can't make.

Display P3 is what the lightbox draws in, so what a soft proof is worked out
in (proofing.py).

A JPEG XL says its colour space as numbers, not as a profile, and FFmpeg hands
those over (jxl_image.py): coded_icc() makes the profile of them, and a grey
picture, which has only the curve, goes by coded_grey().

A camera set to Adobe RGB records that in EXIF (ColorSpace 0xFFFF,
"uncalibrated", with interoperability index R03) and renders its embedded
JPEG in Adobe RGB without an ICC profile. Shown as sRGB it looks flat. The
preview gets this profile so it shows as the camera rendered it.
"""

from __future__ import annotations

import struct
from collections.abc import Callable
from functools import cache

import numpy as np

# Adobe RGB (1998): its primaries adapted to the ICC's D50 connection space
# (Bradford), as in Adobe's own profile, and a pure gamma of 563/256.
_D50 = (0.9642, 1.0, 0.8249)
_D65_WHITE = (0.95045, 1.0, 1.08905)
_RED = (0.60974, 0.31111, 0.01947)
_GREEN = (0.20528, 0.62567, 0.06087)
_BLUE = (0.14919, 0.06322, 0.74457)
_GAMMA = 563  # u8Fixed8: 2.19921875

# Display P3: its primaries adapted to D50, as in Apple's own profile, and
# sRGB's curve.
_P3_RED = (0.51512, 0.24120, -0.00105)
_P3_GREEN = (0.29198, 0.69225, 0.04189)
_P3_BLUE = (0.15710, 0.06657, 0.78407)
_CURVE_POINTS = 4096


def _s15f16(value: float) -> bytes:
    return struct.pack(">i", round(value * 65536))


def _xyz(xyz: tuple[float, float, float]) -> bytes:
    return b"XYZ " + bytes(4) + b"".join(_s15f16(v) for v in xyz)


def _text(text: str) -> bytes:
    return b"text" + bytes(4) + text.encode("ascii") + b"\x00"


def _desc(text: str) -> bytes:
    ascii_text = text.encode("ascii") + b"\x00"
    # textDescriptionType: ASCII, then empty Unicode and ScriptCode parts.
    return b"desc" + bytes(4) + struct.pack(">I", len(ascii_text)) + ascii_text + bytes(4 + 4 + 2 + 1 + 67)


def _curve(gamma_u8f8: int) -> bytes:
    return b"curv" + bytes(4) + struct.pack(">IH", 1, gamma_u8f8) + bytes(2)


def _sampled_curve(light: Callable[[float], float]) -> bytes:
    points = [round(light(i / (_CURVE_POINTS - 1)) * 65535) for i in range(_CURVE_POINTS)]
    return b"curv" + bytes(4) + struct.pack(f">I{_CURVE_POINTS}H", _CURVE_POINTS, *points)


def _srgb_light(value: float) -> float:
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def _srgb_curve() -> bytes:
    return _sampled_curve(_srgb_light)


def _bt709_light(value: float) -> float:
    return value / 4.5 if value < 0.081 else ((value + 0.099) / 1.099) ** (1 / 0.45)


def _display_profile(
    name: str,
    red: tuple[float, float, float],
    green: tuple[float, float, float],
    blue: tuple[float, float, float],
    trc: bytes,
    white: tuple[float, float, float] = _D65_WHITE,
) -> bytes:
    """An ICC v2 matrix/TRC display profile."""
    tags = [
        (b"desc", _desc(name)),
        (b"cprt", _text("No copyright, use freely")),
        (b"wtpt", _xyz(white)),
        (b"rXYZ", _xyz(red)),
        (b"gXYZ", _xyz(green)),
        (b"bXYZ", _xyz(blue)),
        (b"rTRC", trc),
        (b"gTRC", trc),
        (b"bTRC", trc),
    ]
    offset = 128 + 4 + 12 * len(tags)
    table, data = [], b""
    shared: dict[bytes, int] = {}
    for signature, body in tags:
        if body in shared:  # the three TRCs share one curve
            table.append(struct.pack(">4sII", signature, shared[body], len(body)))
            continue
        while (offset + len(data)) % 4:
            data += b"\x00"
        shared[body] = offset + len(data)
        table.append(struct.pack(">4sII", signature, offset + len(data), len(body)))
        data += body
    body = struct.pack(">I", len(tags)) + b"".join(table) + data
    size = 128 + len(body)
    header = (
        struct.pack(">I", size) + b"none" + struct.pack(">I", 0x02100000) + b"mntr" + b"RGB " + b"XYZ "
        + bytes(12) + b"acsp" + b"APPL" + bytes(4) + bytes(4) + bytes(4) + bytes(8) + struct.pack(">I", 0)
        + b"".join(_s15f16(v) for v in _D50) + bytes(4) + bytes(16) + bytes(28)
    )
    assert len(header) == 128
    return header + body


@cache
def adobe_rgb_icc() -> bytes:
    """A profile equivalent to Adobe RGB (1998)."""
    return _display_profile("Adobe RGB (1998) compatible", _RED, _GREEN, _BLUE, _curve(_GAMMA))


@cache
def display_p3_icc() -> bytes:
    """A profile equivalent to Display P3."""
    return _display_profile("Display P3 compatible", _P3_RED, _P3_GREEN, _P3_BLUE, _srgb_curve())


# The transfer characteristics of ITU-T H.273 that are a plain curve, by their
# number. Not here: linear light (8) and the HDR ones (16, 18), which no 8-bit
# picture should be left in.
_CODED_LIGHT: dict[int, Callable[[float], float]] = {
    1: _bt709_light, 6: _bt709_light, 14: _bt709_light, 15: _bt709_light,
    4: lambda value: value**2.2, 5: lambda value: value**2.8, 17: lambda value: value**2.6,
    13: _srgb_light,
}


def _triple(values: np.ndarray) -> tuple[float, float, float]:
    x, y, z = values
    return float(x), float(y), float(z)


@cache
def coded_icc(chromaticities: tuple[float, ...], transfer: int) -> bytes | None:
    """The profile of an RGB space given as the x, y of its white, red, green
    and blue (a PNG's cHRM chunk) and its H.273 transfer. None for a transfer
    that is no plain curve, or chromaticities that span no colours."""
    light = _CODED_LIGHT.get(transfer)
    points = np.array(chromaticities, dtype=float).reshape(4, 2)
    if light is None or (points[:, 1] <= 0).any():
        return None
    xyz = np.column_stack([points[:, 0], points[:, 1], 1 - points.sum(axis=1)]) / points[:, 1:]
    white, primaries = xyz[0], xyz[1:].T
    if abs(np.linalg.det(primaries)) < 1e-6:
        return None
    # Each primary as bright as it is in the white, then all of it moved to the
    # ICC's D50 as the constants above are (Bradford).
    primaries = primaries * np.linalg.solve(primaries, white)
    bradford = np.array([[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]])
    adapted = np.linalg.inv(bradford) @ np.diag((bradford @ _D50) / (bradford @ white)) @ bradford @ primaries
    red, green, blue = map(_triple, adapted.T)
    return _display_profile("RGB", red, green, blue, _sampled_curve(light), _triple(white))


@cache
def coded_grey(transfer: int) -> tuple[int, ...] | None:
    """What each of 256 greys under an H.273 transfer is in sRGB; None for one
    that is no plain curve."""
    light = _CODED_LIGHT.get(transfer)
    if light is None:
        return None
    linear = (light(grey / 255) for grey in range(256))
    return tuple(round(255 * (v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055)) for v in linear)
