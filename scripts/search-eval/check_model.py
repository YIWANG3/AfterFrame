"""Checks what the app makes of a photo and a text against the usual way of
running the same model, step by step. Started by hand on a computer that has
the model:

    AFTERFRAME_SEMANTIC_DIR=模型的文件夹 PYTHONPATH=services/sidecar/src python scripts/search-eval/check_model.py 照片的文件夹 [--reference 官方权重的文件夹]

Without --reference it compares with ONNX Runtime's own way to load the same
files, and with the published tokenizer settings. With it (needs torch and
transformers, and Google's google/siglip2-base-patch16-224 already there;
nothing is downloaded) also with the published model."""
from __future__ import annotations

import argparse
import io
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from media_workspace import picture_model as model

TEXTS = ("sunset", "Sunset", "SUNSET!", "a cat asleep on a red sofa, next to a window", "日落", "海边的日落", "雾里的红色大桥", "旧金山 夜景", "東京タワー",
         "雪山 mountain with snow", "R5m2 night street", "¿dónde está la playa?", "猫", "a", "🐈", "café — naïve", "red  umbrella", "long " * 100, "很长的句子" * 40)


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


def far(one: np.ndarray, other: np.ndarray) -> str:
    return f"最大差 {np.abs(one - other).max():.2e}，余弦 {min(np.sum(one * other, -1) / np.linalg.norm(one, axis=-1) / np.linalg.norm(other, axis=-1)):.6f}"


def main() -> None:
    import onnxruntime as ort

    parser = argparse.ArgumentParser()
    parser.add_argument("photos", type=Path)
    parser.add_argument("--reference", type=Path)
    options = parser.parse_args()

    # ── photos ──
    photo, sent = model.PhotoEncoder(), []
    images = {name: ImageOps.exif_transpose(image).convert("RGB") for name, image in made_up().items()}
    files = sorted(path for path in options.photos.rglob("*") if path.suffix.lower() in (".jpg", ".jpeg"))
    files = files[:: max(1, len(files) // 20)][:20]
    quick = []
    for path in files:
        with Image.open(path) as source:
            images[path.name] = ImageOps.exif_transpose(source).convert("RGB")
        with Image.open(path) as source:  # as semantic.py opens it
            source.draft("RGB", (1024, 1024))
            quick.append(ImageOps.exif_transpose(source).convert("RGB"))
    session = photo._model
    run = session.run
    photo.__dict__["_model"] = type("Listening", (), {"run": staticmethod(lambda names, given: (sent.append(given["pixel_values"]), run(names, given))[1])})
    ours = np.stack([np.frombuffer(photo(image), "<f2").astype(np.float32) for image in images.values()])
    pixels = np.concatenate(sent)
    drafted = np.stack([np.frombuffer(photo(image), "<f2").astype(np.float32) for image in quick])
    plain = ort.InferenceSession(str(model.directory() / model.VISION), providers=["CPUExecutionProvider"])
    usual = np.concatenate([plain.run(["pooler_output"], {"pixel_values": one[None]})[0] for one in pixels])
    usual /= np.linalg.norm(usual, axis=-1, keepdims=True)
    mapped = np.concatenate([run(["pooler_output"], {"pixel_values": one[None]})[0] for one in pixels])
    mapped /= np.linalg.norm(mapped, axis=-1, keepdims=True)
    print(f"图片 {len(images)} 张（{len(files)} 张照片，{len(images) - len(files)} 张造的）")
    print("  权重留在文件里 / 照常载入：", far(mapped, usual))
    print("  存成 FP16 / 算出来的：    ", far(ours, mapped))
    print("  draft 解码 / 完整解码：   ", far(drafted, ours[len(images) - len(files):]))

    # ── texts ──
    text = model.TextEncoder()
    ids: list[np.ndarray] = []
    run_text = text._model.run
    text._model = type("Listening", (), {"run": staticmethod(lambda names, given: (ids.append(given["input_ids"]), run_text(names, given))[1])})
    said = np.stack([text(one) for one in TEXTS])
    ended = [np.flatnonzero(one[0] == model._END).tolist() == [np.count_nonzero(one[0]) - 1] and one.shape == (1, model._TOKENS) for one in ids]
    print(f"文字 {len(TEXTS)} 句")
    print(f"  送进模型的都是 {model._TOKENS} 个 token、一个 EOS 在文字末尾、其余补 0：{'是' if all(ended) else '否'}")
    plain = ort.InferenceSession(str(model.directory() / model.TEXT), providers=["CPUExecutionProvider"])
    usual_text = np.concatenate([plain.run(["pooler_output"], {"input_ids": one})[0] for one in ids])
    usual_text /= np.linalg.norm(usual_text, axis=-1, keepdims=True)
    print("  权重留在文件里 / 照常载入：", far(said, usual_text))
    order = lambda vectors: np.argsort(-(said @ vectors.T), axis=1)  # noqa: E731
    print(f"  每句最像的 5 张，FP16 前后一样的占 {100 * np.mean([len({*a[:5]} & {*b[:5]}) / 5 for a, b in zip(order(ours), order(usual), strict=True)]):.0f}%")

    if not options.reference:
        print("没有和官方实现比：用 --reference 指定 google/siglip2-base-patch16-224 的文件夹。")
        return
    import torch
    from transformers import AutoModel, AutoProcessor

    processor = AutoProcessor.from_pretrained(options.reference, local_files_only=True, use_fast=False)
    official = AutoModel.from_pretrained(options.reference, local_files_only=True, dtype=torch.float32).eval()
    theirs = processor(images=list(images.values()), return_tensors="pt")["pixel_values"]
    their_ids = processor(text=[one.lower() for one in TEXTS], padding="max_length", max_length=64, truncation=True, return_tensors="pt")["input_ids"]
    with torch.no_grad():
        seen = official.vision_model(pixel_values=theirs).pooler_output.numpy()
        read = official.text_model(input_ids=their_ids).pooler_output.numpy()
    print("和官方实现比")
    print(f"  图片张量最大差 {np.abs(theirs.numpy() - pixels).max():.2e}；input_ids 全部相同：{np.array_equal(their_ids.numpy(), np.concatenate(ids))}")
    print("  图片向量：", far(ours, seen / np.linalg.norm(seen, axis=-1, keepdims=True)))
    print("  文字向量：", far(said, read / np.linalg.norm(read, axis=-1, keepdims=True)))


if __name__ == "__main__":
    main()
