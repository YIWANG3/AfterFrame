"""Checks what the app makes of a photo and a text, step by step, and fails if
a step is further off than it may be. Started by hand on a computer that has
the model:

    AFTERFRAME_SEMANTIC_DIR=模型的文件夹 PYTHONPATH=services/sidecar/src python scripts/search-eval/check_model.py [--photos 照片的文件夹] [--reference model.safetensors]

It compares with ONNX Runtime's own way to load the same files. --reference is
the file of google/siglip2-base-patch16-224 as Google published it (not
downloaded here); with it also with the model itself, worked out below from
those weights without ONNX Runtime. That is not a run of Google's own code."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from media_workspace import picture_model as model

PUBLISHED = "612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b"
TEXTS = ("sunset", "Sunset", "SUNSET!", "a cat asleep on a red sofa, next to a window", "日落", "海边的日落", "雾里的红色大桥", "旧金山 夜景", "東京タワー",
         "雪山 mountain with snow", "R5m2 night street", "¿dónde está la playa?", "猫", "a", "🐈", "café — naïve", "red  umbrella", "long " * 100, "很长的句子" * 40)
PHOTOS = 20
failed = False


def made_up() -> dict[str, Image.Image]:
    """Shapes and modes a library rarely has all of."""
    noise = np.random.default_rng(7).integers(0, 255, (96, 128, 3), np.uint8)
    base = Image.fromarray(noise).resize((1600, 1200), Image.Resampling.BICUBIC)
    turned = Image.Exif()
    turned[0x0112] = 6
    kept = io.BytesIO()
    base.save(kept, "JPEG", exif=turned.tobytes(), quality=95)
    return {"横图": base, "竖图": base.rotate(90, expand=True), "长条": base.resize((3000, 200)), "灰度": base.convert("L"),
            "透明": Image.merge("RGBA", (*base.split(), base.convert("L"))), "EXIF 旋转": Image.open(io.BytesIO(kept.getvalue()))}


def verdict(what: str, fine: bool, seen: str) -> None:
    global failed
    failed |= not fine
    print(f"  {'✓' if fine else '✗'} {what}：{seen}")


def same(what: str, one: np.ndarray, other: np.ndarray, *, off: float, turned: float) -> None:
    """`off`: how far apart as a share of the vector's length, so that a wrong
    length shows as well. `turned`: how far the cosine may be from 1."""
    one, other = one.astype(np.float64), other.astype(np.float64)
    lengths = np.linalg.norm(one, axis=-1), np.linalg.norm(other, axis=-1)
    gap = (np.linalg.norm(one - other, axis=-1) / lengths[1]).max()
    cosine = (np.sum(one * other, -1) / lengths[0] / lengths[1]).min()
    verdict(what, bool(gap <= off and 1 - cosine <= turned), f"最多差 {gap:.1e}（容许 {off:.0e}），余弦最低 {cosine:.8f}")


# ── the model itself ────────────────────────────────────────────────────────

class Published:
    """SigLIP 2's two halves from the published weights: the layers as the
    paper and the configuration have them, one matrix after another."""

    def __init__(self, path: Path) -> None:
        with path.open("rb") as stream:
            size = int.from_bytes(stream.read(8), "little")
            self._places = json.loads(stream.read(size))
        self._data = np.memmap(path, np.uint8, "r", offset=8 + size)

    def _of(self, name: str) -> np.ndarray:
        place = self._places[name]
        assert place["dtype"] == "F32", name
        start, end = place["data_offsets"]
        return np.frombuffer(self._data[start:end], "<f4").reshape(place["shape"])

    def _line(self, name: str, x: np.ndarray) -> np.ndarray:
        return x @ self._of(f"{name}.weight").T + self._of(f"{name}.bias")

    def _norm(self, name: str, x: np.ndarray) -> np.ndarray:
        x = x - x.mean(-1, keepdims=True)
        return x / np.sqrt((x * x).mean(-1, keepdims=True) + 1e-6) * self._of(f"{name}.weight") + self._of(f"{name}.bias")

    def _mlp(self, name: str, x: np.ndarray) -> np.ndarray:
        x = self._line(f"{name}.fc1", x)
        return self._line(f"{name}.fc2", 0.5 * x * (1 + np.tanh(math.sqrt(2 / math.pi) * (x + 0.044715 * x**3))))

    @staticmethod
    def _attend(q: np.ndarray, k: np.ndarray, v: np.ndarray, heads: int = 12) -> np.ndarray:
        q, k, v = (part.reshape(*part.shape[:2], heads, -1).transpose(0, 2, 1, 3) for part in (q, k, v))
        near = q @ k.transpose(0, 1, 3, 2) / math.sqrt(q.shape[-1])
        near = np.exp(near - near.max(-1, keepdims=True))
        found = near / near.sum(-1, keepdims=True) @ v
        return found.transpose(0, 2, 1, 3).reshape(found.shape[0], found.shape[2], -1)

    def _layers(self, half: str, x: np.ndarray, last: str) -> np.ndarray:
        for number in range(12):
            name = f"{half}.encoder.layers.{number}"
            y = self._norm(f"{name}.layer_norm1", x)
            x = x + self._line(f"{name}.self_attn.out_proj", self._attend(*(self._line(f"{name}.self_attn.{part}_proj", y) for part in "qkv")))
            x = x + self._mlp(f"{name}.mlp", self._norm(f"{name}.layer_norm2", x))
        return self._norm(f"{half}.{last}", x)

    def photos(self, pixels: np.ndarray) -> np.ndarray:
        count, side, name = len(pixels), 224 // 16, "vision_model.embeddings"
        patches = pixels.reshape(count, 3, side, 16, side, 16).transpose(0, 2, 4, 1, 3, 5).reshape(count, side * side, -1)
        x = patches @ self._of(f"{name}.patch_embedding.weight").reshape(768, -1).T + self._of(f"{name}.patch_embedding.bias")
        x = self._layers("vision_model", x + self._of(f"{name}.position_embedding.weight"), "post_layernorm")
        name = "vision_model.head"
        weight, bias = (np.split(self._of(f"{name}.attention.in_proj_{part}"), 3) for part in ("weight", "bias"))
        probe = np.repeat(self._of(f"{name}.probe"), count, axis=0)
        x = self._line(f"{name}.attention.out_proj", self._attend(*(y @ w.T + b for y, w, b in zip((probe, x, x), weight, bias, strict=True))))
        return (x + self._mlp(f"{name}.mlp", self._norm(f"{name}.layernorm", x)))[:, 0]

    def texts(self, ids: np.ndarray) -> np.ndarray:
        name = "text_model.embeddings"
        x = self._of(f"{name}.token_embedding.weight")[ids] + self._of(f"{name}.position_embedding.weight")
        # Every place looks at every other, the empty ones too.
        return self._line("text_model.head", self._layers("text_model", x, "final_layer_norm")[:, -1])


# ── what the app does ───────────────────────────────────────────────────────

def listen(session: object, heard: list[np.ndarray], name: str) -> object:
    """The session, keeping what is put into it."""
    run = session.run  # type: ignore[attr-defined]
    return type("Listening", (), {"run": staticmethod(lambda names, given: (heard.append(given[name]), run(names, given))[1])})


def each(session: object, name: str, given: np.ndarray) -> np.ndarray:
    return np.concatenate([session.run(["pooler_output"], {name: one[None]})[0] for one in given])  # type: ignore[attr-defined]


def unit(vectors: np.ndarray) -> np.ndarray:
    return vectors / np.linalg.norm(vectors, axis=-1, keepdims=True)


def main() -> None:
    import onnxruntime as ort

    parser = argparse.ArgumentParser()
    parser.add_argument("--photos", type=Path, help="另外从这个文件夹里取 20 张 JPEG")
    parser.add_argument("--reference", type=Path, help="Google 发布的 model.safetensors")
    options = parser.parse_args()

    images = {name: ImageOps.exif_transpose(image).convert("RGB") for name, image in made_up().items()}
    quick: dict[str, Image.Image] = {}
    files = sorted(path for path in options.photos.rglob("*") if path.suffix.lower() in (".jpg", ".jpeg")) if options.photos else []
    for path in files[:: max(1, len(files) // PHOTOS)][:PHOTOS]:
        name = path.relative_to(options.photos).as_posix()  # two folders can have an IMG_0001.jpg
        with Image.open(path) as source:
            images[name] = ImageOps.exif_transpose(source).convert("RGB")
        with Image.open(path) as source:  # as semantic.py opens it
            source.draft("RGB", (1024, 1024))
            quick[name] = ImageOps.exif_transpose(source).convert("RGB")

    print(f"图片 {len(images)} 张（{len(quick)} 张照片，{len(images) - len(quick)} 张造的）")
    photo = model.PhotoEncoder()
    mapped, sent = photo._model, []
    photo.__dict__["_model"] = listen(mapped, sent, "pixel_values")
    stored = np.stack([np.frombuffer(photo(image), "<f2") for image in images.values()])
    pixels = np.concatenate(sent)
    usual = each(ort.InferenceSession(str(model.directory() / model.VISION), providers=["CPUExecutionProvider"]), "pixel_values", pixels)
    same("权重留在文件里，和照常载入比", each(mapped, "pixel_values", pixels), usual, off=1e-4, turned=1e-6)
    same("存成 FP16，和算出来的比", stored, unit(usual), off=1e-3, turned=1e-5)
    if quick:
        drafted = np.stack([np.frombuffer(photo(image), "<f2") for image in quick.values()])
        same("缩小解码，和完整解码比", drafted, stored[len(images) - len(quick):], off=0.1, turned=0.005)

    print(f"文字 {len(TEXTS)} 句")
    text = model.TextEncoder()
    mapped, sent = text._model, []
    text._model = listen(mapped, sent, "input_ids")
    said = np.stack([text(one) for one in TEXTS])
    ids = np.concatenate(sent)
    ended = [np.flatnonzero(one == model._END).tolist() == [np.count_nonzero(one) - 1] for one in ids]
    verdict(f"{model._TOKENS} 个 token，一个 EOS 在文字末尾，其余补 0", all(ended) and ids.shape == (len(TEXTS), model._TOKENS), f"{sum(ended)}/{len(ended)}")
    usual_text = each(ort.InferenceSession(str(model.directory() / model.TEXT), providers=["CPUExecutionProvider"]), "input_ids", ids)
    same("权重留在文件里，和照常载入比", each(mapped, "input_ids", ids), usual_text, off=1e-4, turned=1e-6)
    same("用的向量，和算出来的比", said, unit(usual_text), off=1e-4, turned=1e-6)
    first = [np.argsort(-(said @ vectors.T), axis=1)[:, :5] for vectors in (stored.astype(np.float32), unit(usual))]
    kept = np.mean([len({*a} & {*b}) / len(a) for a, b in zip(*first, strict=True)])
    verdict("每句最像的 5 张，FP16 前后一样", bool(kept >= 0.98), f"{100 * kept:.0f}%")

    if options.reference:
        with options.reference.open("rb") as stream:
            found = hashlib.file_digest(stream, "sha256").hexdigest()
        print("和 Google 发布的权重比（用 NumPy 另算一遍）")
        verdict("就是发布的那个文件", found == PUBLISHED, f"SHA-256 {found[:12]}…")
        published = Published(options.reference)
        same("图片向量", usual, np.concatenate([published.photos(pixels[at:at + 8]) for at in range(0, len(pixels), 8)]), off=1e-3, turned=1e-6)
        same("文字向量", usual_text, published.texts(ids), off=1e-3, turned=1e-6)
    else:
        print("没有和发布的权重比：用 --reference 指定 google/siglip2-base-patch16-224 的 model.safetensors。")
    if failed:
        sys.exit("有几步超出了容许的差别，见上面打 ✗ 的。")


if __name__ == "__main__":
    main()
