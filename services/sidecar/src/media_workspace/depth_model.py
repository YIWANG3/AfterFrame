"""Scene depth with Depth Anything V2 Small through ONNX Runtime, where there is
no Core ML: what native/compute-depth.swift is on a Mac, with the same model and
the same answer (electron/ipc/depth.js). An edit keeps no depth map, only that
there is one, so a photo's has to come out alike on both.

The picture is read as that tool reads it: of the upright photo, squashed into
the model's 518x392 whatever its shape, what is see-through in it black. Measured
on 99 photos, the maps differ by 0.4 % of the depth on average.
"""
from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
from PIL import Image, ImageOps

from .preview_service import _cmyk_to_srgb

if TYPE_CHECKING:
    from numpy.typing import NDArray

WIDTH, HEIGHT = 518, 392
_ORIENTATION = 0x0112
# What the model was trained on: ImageNet's mean and deviation, of 0 to 1.
_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_DEVIATION = np.array([0.229, 0.224, 0.225], np.float32)
_THREADS = 4


def read_upright(source: Path, orientation: int) -> tuple[Image.Image, int, int]:
    """The photo as the model takes it, and the size of the whole upright photo.

    `orientation` is the one the editor turns the photo by. An AVIF is turned by
    its container, which nobody passes on: Pillow gives that turn as its tag, and
    for want of one the XMP's, which the editor does not read.
    """
    with Image.open(source) as image:
        image.info.pop("xmp", None)
        turn = image.getexif().get(_ORIENTATION, 1) if image.format == "AVIF" else orientation
        width, height = image.size[::-1] if turn >= 5 else image.size
        image.draft("RGB", (2 * WIDTH, 2 * WIDTH))  # a JPEG's decode, at an eighth to the whole of its size
        icc_profile = image.info.get("icc_profile")
        if image.mode == "CMYK" and icc_profile:
            frame = _cmyk_to_srgb(image, icc_profile)
        elif image.mode.startswith("I;16"):
            grey = np.asarray(image)
            shown = np.where(grey == image.info.get("transparency"), 0, grey)
            frame = Image.fromarray((shown // 257).astype(np.uint8)).convert("RGB")
        elif image.has_transparency_data:
            rgba = image.convert("RGBA")
            frame = Image.new("RGB", rgba.size)
            frame.paste(rgba, mask=rgba.getchannel("A"))
        else:
            frame = image.convert("RGB")
    small = frame.resize((HEIGHT, WIDTH) if turn >= 5 else (WIDTH, HEIGHT), Image.Resampling.BILINEAR)
    small.info.clear()  # the file's own EXIF, which may be none that can be read
    small.getexif()[_ORIENTATION] = turn
    return ImageOps.exif_transpose(small), width, height


def _infer(model: Path, pixels: NDArray[np.float32]) -> NDArray[np.float32]:
    import onnxruntime as ort

    options: Any = ort.SessionOptions()
    options.intra_op_num_threads = _THREADS
    options.inter_op_num_threads = 1
    # Both keep what one step needed for the next: 250 MB more at the peak, and hardly faster.
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    # Not ALL, the default: its layer-norm fusion fails on the casts this half-precision file gets.
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
    session = ort.InferenceSession(str(model), sess_options=options, providers=["CPUExecutionProvider"])
    return session.run(None, {session.get_inputs()[0].name: pixels})[0]


def compute_depth(source: Path, target: Path, model: Path, orientation: int = 1) -> dict[str, Any]:
    """Writes the photo's depth as a grey PNG, 255 the nearest, and says what it is of."""
    picture, width, height = read_upright(source, orientation)
    pixels = (np.asarray(picture, np.float32) / 255 - _MEAN) / _DEVIATION
    depth = _infer(model, np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])).reshape(HEIGHT, WIDTH).astype(np.float32)
    low, high = float(depth.min()), float(depth.max())
    if not np.isfinite([low, high]).all():
        raise ValueError("The depth model answered with no numbers")
    grey = np.rint((depth - low) / max(1e-4, high - low) * 255).astype(np.uint8)
    Image.fromarray(grey).convert("RGBA").save(target, format="PNG")
    return {"space": "S1", "width": WIDTH, "height": HEIGHT, "srcW": width, "srcH": height}
