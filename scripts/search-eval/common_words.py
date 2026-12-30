"""Makes services/sidecar/src/media_workspace/data/picture_common.f16: what the
picture model says of any short text, as the mean of common words' vectors.
find.py takes most of it off every query. Made again only for another model.

    AFTERFRAME_SEMANTIC_DIR=模型的文件夹 PYTHONPATH=services/sidecar/src python scripts/search-eval/common_words.py [--write]"""
from __future__ import annotations

import sys

import numpy as np

from media_workspace import picture_model

WORDS = "照片 风景 人 城市 街道 建筑 天空 海 山 夜晚 白天 室内 食物 动物 植物 汽车 文字 黑白照片 树 水 人像 房间 云 灯光".split()


def main() -> None:
    encoder = picture_model.TextEncoder()
    common = np.mean([encoder(word) for word in WORDS], axis=0).astype("<f2")
    kept = np.frombuffer(picture_model.COMMON_PATH.read_bytes(), "<f2")
    print(f"和现有文件最大相差 {np.abs(common.astype(np.float32) - kept.astype(np.float32)).max():.5f}")
    if "--write" in sys.argv:
        picture_model.COMMON_PATH.write_bytes(common.tobytes())


if __name__ == "__main__":
    main()
