"""Tones for a RAW decoded by LibRaw (raw_decode.py), on Windows.

LibRaw gives the light as the sensor measured it. Beside the JPEG the camera
embedded, or what macOS makes of the same file, that is dark and grey: every
camera brightens the middle tones and adds contrast. The photo gets the curve
cameras have on average, as a whole made brighter or darker within limits, so that
its mean level comes to that of the JPEG.

That one number is all the JPEG says. What is where in it, its colours and its
contrast are not looked at: it may be black and white, have a filter, show less
of the photo or another picture, and none of that can tint the photo or take its
contrast away. At worst the photo is as much too bright or too dark as the limits
let it be (_MOST).
"""

from __future__ import annotations

from io import BytesIO

import numpy as np
from PIL import Image

# What cameras do on average: the curves of 15 photos by 15 cameras (DJI,
# Fujifilm, Hasselblad, Panasonic, Sony). Both axes are sRGB levels; the
# values are at 33 even steps from black to white.
AVERAGE = np.array([
    0, 2.8, 7.3, 13.5, 23.2, 36.6, 52.0, 67.1, 82.7, 97.5, 111.4, 124.9, 137.1, 149.3, 161.3, 172.6, 182.5,
    192.0, 200.8, 209.3, 216.9, 222.8, 228.3, 233.8, 238.7, 243.0, 246.1, 248.4, 250.0, 251.3, 252.4, 253.5, 255,
]) / 255
_STEPS = np.linspace(0, 1, len(AVERAGE))
# How much brighter or darker than that the JPEG can make it: how many times the
# ratio of light to dark doubles. In the light that is a stop and a half where the
# photo is dark, one in the middle, and less where it is bright.
_MOST = 1.0
# How many pixels are looked at, and in how many levels they are counted.
_LOOKED_AT, _LEVELS = 1 << 18, 1024
# What a JPEG has beside its picture is as good as black.
_BLACK = 12
# A JPEG's own mix of the three channels' levels.
_GREY = np.array([0.299, 0.587, 0.114])


def _encoded(light: np.ndarray) -> np.ndarray:
    light = np.clip(light, 0, 1)
    return np.where(light <= 0.0031308, light * 12.92, 1.055 * light ** (1 / 2.4) - 0.055)


def _brighter(levels: np.ndarray, times: float) -> np.ndarray:
    """`levels` with the ratio of light to dark doubled that many times. Black and
    white stay, and so does the order of what is between them."""
    levels = np.clip(levels, 1e-6, 1 - 1e-6)
    more = 1 / (1 + 2.0**-times * (1 / levels - 1)) - levels
    # The nearer to white, the less is added, or a window in a dark room would be all white.
    return levels + np.where(more > 0, more * (1 - levels**4), more)


def _jpeg_mean(embedded: bytes, shape: float) -> float | None:
    """The mean level of the picture the camera embedded, without the black bars
    that fill up a small one of a photo with another `shape` (width to height).
    None for a placeholder, which is all of one level."""
    with Image.open(BytesIO(embedded)) as image:
        image.draft("RGB", (800, 800))
        grey = np.asarray(image.convert("L"))
    if grey.min() == grey.max():
        return None
    height, width = grey.shape
    x, y = max(0, round((width - height * shape) / 2)), max(0, round((height - width / shape) / 2))
    # The last pixels of a bar may be the picture's: it isn't always in the middle.
    left, top = max(0, x - 2), max(0, y - 2)
    bars = grey[:, :left], grey[:, width - left :], grey[:top], grey[height - top :]
    picture = grey[y : height - y, x : width - x]
    if picture.size and all(bar.mean() <= _BLACK for bar in bars if bar.size):
        grey = picture
    return float(grey.mean()) / 255


def _curve(pixels: np.ndarray, embedded: bytes) -> np.ndarray:
    height, width = pixels.shape[:2]
    wanted = _jpeg_mean(embedded, width / height)
    if wanted is None:
        return AVERAGE
    # Anywhere in the photo, as even steps could meet the same part of a pattern.
    at = np.random.default_rng(0)
    some = pixels[at.integers(height, size=_LOOKED_AT), at.integers(width, size=_LOOKED_AT)]
    counted = (_encoded(some / 65535) * (_LEVELS - 1) + 0.5).astype(int)
    share = sum(np.bincount(counted[:, c], minlength=_LEVELS) * part for c, part in enumerate(_GREY / _LOOKED_AT))

    def mean(curve: np.ndarray) -> float:
        return float(share @ np.interp(np.linspace(0, 1, _LEVELS), _STEPS, curve))

    # Never darker than without a curve, unless the average one is: a JPEG of
    # something else, or with black bars, would make the photo worse than it was.
    wanted = max(wanted, min(mean(_STEPS), mean(AVERAGE)))
    darker, brighter = -_MOST, _MOST
    for _ in range(10):
        times = (darker + brighter) / 2
        darker, brighter = (times, brighter) if mean(_brighter(AVERAGE, times)) < wanted else (darker, times)
    return _brighter(AVERAGE, (darker + brighter) / 2)


def curve_like(pixels: np.ndarray, embedded: bytes | None) -> np.ndarray:
    """The curve that makes `pixels` (16-bit linear sRGB) as bright as the picture
    the camera embedded; the average one without it."""
    try:
        return _curve(pixels, embedded) if embedded else AVERAGE
    except Exception:  # damaged: the RAW is still a photo
        return AVERAGE


def toned(pixels: np.ndarray, curve: np.ndarray) -> np.ndarray:
    """16-bit linear light as 8-bit sRGB levels, through the curve."""
    table = (np.interp(_encoded(np.arange(65536) / 65535), _STEPS, curve) * 255 + 0.5).astype(np.uint8)
    out = np.empty(pixels.shape, np.uint8)
    for y in range(0, len(pixels), 256):
        out[y : y + 256] = table[pixels[y : y + 256]]
    return out
