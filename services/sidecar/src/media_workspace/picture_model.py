"""SigLIP 2, which puts a photo and a description of it close together.

Optional: the app works without it, and Settings installs it. The weights are
the published ones, uncompressed, in two files: one half reads photos (the
index job, semantic.py), the other a search's text (find.py).

The text half is 1.1 GB, most of it a table of a quarter of a million words
that a query reads a few rows of. Loaded as usual it is copied into memory
whole, twice for a moment. Here the weights stay in the file (_outline): the
system reads what is used and takes it back when it needs the memory. Loading
takes a twentieth of a second, so the model can come and go with the search.
"""
from __future__ import annotations

import mmap
import os
from collections.abc import Iterator
from functools import cached_property
from importlib.util import find_spec
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import numpy as np
    from PIL import Image

# Pinned: electron/pictureModel.js downloads exactly these files and checks
# them. Change MODEL when the weights or the preprocessing change; vectors
# made by another are then made again.
REVISION = "dedd1e35000301332db9d8d769b3c0f9d5af72ad"
MODEL = f"siglip2-base-patch16-224:{REVISION}:1"
FILES = (
    ("onnx/vision_model.onnx", 371807752, "c0573e3f4140c3a7c4e9cc5912bd6b26a033b46a6a8e8af26cbea262b163bcad"),
    ("onnx/text_model.onnx", 1129469657, "baf12d941beabafafb14f7b4adb38dc15be18681b964a84410ec53d9d65e6293"),
    ("tokenizer.json", 34363039, "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322"),
)
VISION, TEXT, TOKENIZER = (Path(name).name for name, _, _ in FILES)
DIMENSIONS = 768
VECTOR_BYTES = DIMENSIONS * 2  # as stored, little-endian half floats
_SIDE = 224
_TOKENS = 64
_END = 1


# What is alike in every short text ("照片", "城市", "树"…), as the mean of 24
# common words' vectors by MODEL. Taking most of it off a query's leaves what
# is its own (find.py). scripts/search-eval/common_words.py makes it.
COMMON_PATH = Path(__file__).parent / "data" / "picture_common.f16"


def directory() -> Path:
    return Path(os.environ["AFTERFRAME_SEMANTIC_DIR"])


def _linked(path: Path) -> bool:
    # Windows junctions, including dangling ones, are not symlinks.
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def available() -> bool:
    return all(find_spec(module) for module in ("onnxruntime", "tokenizers"))


def installed() -> bool:
    """The installer checked every byte; that they are all still there is a
    matter of their size. The hash of 1.5 GB is not for every search."""
    try:
        folder = directory()
        return not _linked(folder) and all((folder / Path(name).name).stat().st_size == size for name, size, _ in FILES)
    except (KeyError, OSError):
        return False


# ── weights left in their file ──────────────────────────────────────────────
# An ONNX file is a protobuf message: ModelProto.graph (7) holds the weights as
# TensorProto initializers (5), each with its name (8) and bytes (raw_data, 9).
# A tensor can also name a file, an offset and a length instead (external_data,
# 13, with data_location, 14), and ONNX Runtime maps those.
_GRAPH, _INITIALIZER, _RAW, _EXTERNAL, _LOCATION = 7, 5, 9, 13, 14
_SMALL = 1024  # shapes and constants the graph's optimizer reads


def _varint(data: Any, at: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            return value, at


def _fields(data: Any, at: int, end: int) -> Iterator[tuple[int, int, int, int]]:
    """(number, start, start of the content, end) of each field of a message."""
    while at < end:
        start = at
        key, at = _varint(data, at)
        body = at
        if key & 7 == 0:
            _, at = _varint(data, at)
        elif key & 7 == 2:
            size, body = _varint(data, at)
            at = body + size
        else:
            at += 8 if key & 7 == 1 else 4
        if at > end:
            raise ValueError("Invalid search model")
        yield key >> 3, start, body, at


def _encoded(value: int) -> bytes:
    out = bytearray()
    while value > 127:
        out.append(value & 127 | 128)
        value >>= 7
    out.append(value)
    return bytes(out)


def _field(number: int, content: bytes) -> bytes:
    return _encoded(number << 3 | 2) + _encoded(len(content)) + content


def _entry(key: str, value: object) -> bytes:
    return _field(_EXTERNAL, _field(1, key.encode()) + _field(2, str(value).encode()))


def _outline(path: Path) -> bytes:
    """The model without its weights: each is a place in the file at `path`."""
    model: list[bytes] = []
    with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for number, start, body, end in _fields(data, 0, len(data)):
            if number != _GRAPH:
                model.append(data[start:end])
                continue
            graph: list[bytes] = []
            for part, part_start, part_body, part_end in _fields(data, body, end):
                if part != _INITIALIZER:
                    graph.append(data[part_start:part_end])
                    continue
                tensor: list[bytes] = []
                for item, item_start, item_body, item_end in _fields(data, part_body, part_end):
                    if item != _RAW or item_end - item_body < _SMALL:
                        tensor.append(data[item_start:item_end])
                        continue
                    tensor += [_entry("location", path.name), _entry("offset", item_body), _entry("length", item_end - item_body),
                               _encoded(_LOCATION << 3) + b"\x01"]
                graph.append(_field(_INITIALIZER, b"".join(tensor)))
            model.append(_field(_GRAPH, b"".join(graph)))
    return b"".join(model)


def _session(name: str) -> Any:
    import onnxruntime as ort

    if not installed():
        raise ValueError("Search model is not installed")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    # Weights packed for the matrix kernels are copies in memory, and an arena
    # never gives back what one run needed.
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    for key, value in (("session.disable_prepacking", "1"), ("session.intra_op.allow_spinning", "0"),
                       ("session.model_external_initializers_file_folder_path", str(directory()))):
        options.add_session_config_entry(key, value)
    return ort.InferenceSession(_outline(directory() / name), sess_options=options, providers=["CPUExecutionProvider"])


def _unit(vector: np.ndarray) -> np.ndarray:
    import numpy as np

    norm = np.linalg.norm(vector)
    if vector.shape != (DIMENSIONS,) or not np.isfinite(norm) or norm <= 0:
        raise ValueError("Invalid embedding")
    return vector / norm


class PhotoEncoder:
    @cached_property
    def _model(self) -> Any:
        return _session(VISION)

    def __call__(self, image: Image.Image) -> bytes:
        import numpy as np
        from PIL import Image

        # Stretched, not cropped: that is how the model saw its photos.
        pixels = np.asarray(image.resize((_SIDE, _SIDE), Image.Resampling.BILINEAR), dtype=np.float32) / 127.5 - 1
        found = self._model.run(["pooler_output"], {"pixel_values": np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])})
        return _unit(found[0][0]).astype("<f2").tobytes()


class TextEncoder:
    def __init__(self) -> None:
        from tokenizers import Tokenizer

        self._model = _session(TEXT)
        self._tokenizer = Tokenizer.from_file(str(directory() / TOKENIZER))
        self._tokenizer.no_padding()

    def __call__(self, text: str) -> np.ndarray:
        import numpy as np

        # The vector is read off the last of the 64 places. It was learned with
        # nothing there after a short text: the text's own end comes before.
        tokens = self._tokenizer.encode(text.lower()).ids
        if len(tokens) > _TOKENS:
            tokens = [*tokens[:_TOKENS - 1], _END]
        padded = np.array([tokens + [0] * (_TOKENS - len(tokens))], dtype=np.int64)
        return _unit(self._model.run(["pooler_output"], {"input_ids": padded})[0][0])
