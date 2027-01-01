#!/usr/bin/env python3
"""Build AfterFrame's face identity model: ArcFace R100 as a Core ML package.

The People Worker (`--model`) aligns each face to 112x112 and feeds it to this
package as an RGB image; `embedding` is the 512 numbers two faces are compared
by. See docs/people-recognition-design.md.

The weights are the ONNX Model Zoo's arcfaceresnet100-8.onnx, whose graph
takes raw 0-255 pixels and normalises them itself. The package shipped up to
0.6.3 had the same weights, but each of its 50 PReLU activations was spelled
out as masks, gathers and scatters. Here each is one `prelu`, and on an M3 Pro
a face takes 3.5 ms instead of 127. The embeddings agree (over 1,228
photographed faces the cosine was 0.99997 in the median and 0.9985 at the
lowest), so the model keeps its id and version in electron/peopleModel.js and
libraries need no new scan. Other weights would need a new version there.

Output is an fp16 ML Program for macOS 14. Run it in a throwaway venv:

    python3.11 -m venv /tmp/convert && /tmp/convert/bin/pip install \
        coremltools==9.0 onnx==1.22.0 onnxruntime==1.27.0 pillow
    /tmp/convert/bin/python scripts/models/convert-face-model.py \
        --onnx arcfaceresnet100-8.onnx --out FaceEmbedding.mlpackage \
        --archive FaceEmbedding.mlpackage.tar.gz

Converting twice gives the same numbers but not the same bytes (Core ML
writes fresh ids into the package), so the build pins the published
archive's hash, not this script's output.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import tarfile
from pathlib import Path

import coremltools as ct
import numpy as np
import onnx
from coremltools.converters.mil import Builder as mb
from onnx import numpy_helper

SIZE = 112
SOURCE = "https://github.com/onnx/models/tree/main/validated/vision/body_analysis/arcface"
SOURCE_SHA256 = "f3a6bc281e72f88862f5748b53be3d76b3b48f8f1ab1f4a537941bdc4e1b01da"


def build(graph: onnx.GraphProto):
    """The ONNX graph, operation by operation, as a Core ML program."""
    weights = {item.name: numpy_helper.to_array(item) for item in graph.initializer}
    image_input = next(item.name for item in graph.input if item.name not in weights)

    @mb.program(input_specs=[mb.TensorSpec(shape=(1, 3, SIZE, SIZE))], opset_version=ct.target.macOS14)
    def program(faceImage):
        values = {image_input: faceImage}
        for node in graph.node:
            attributes = {item.name: onnx.helper.get_attribute_value(item) for item in node.attribute}
            args = [values.get(name, weights.get(name)) for name in node.input]
            if node.op_type == "Reshape":  # only PReLU slopes are reshaped
                weights[node.output[0]] = args[0].reshape([int(size) for size in args[1]])
                continue
            if node.op_type in ("Identity", "Dropout"):
                result = args[0]
            elif node.op_type in ("Sub", "Mul"):  # the input's normalisation
                result = getattr(mb, node.op_type.lower())(x=args[0], y=np.float32(args[1].reshape(-1)[0]))
            elif node.op_type == "Conv":
                if attributes.get("group", 1) != 1 or any(rate != 1 for rate in attributes.get("dilations", [])):
                    raise SystemExit(f"{node.name}: grouped or dilated convolutions aren't handled")
                top, left, bottom, right = attributes.get("pads", [0, 0, 0, 0])
                result = mb.conv(x=args[0], weight=args[1], strides=list(attributes["strides"]),
                                 pad_type="custom", pad=[top, bottom, left, right],
                                 **({"bias": args[2]} if len(args) > 2 else {}))
            elif node.op_type == "BatchNormalization":
                flat = args[0].rank == 2
                x = mb.reshape(x=args[0], shape=[1, -1, 1, 1]) if flat else args[0]
                result = mb.batch_norm(x=x, gamma=args[1], beta=args[2], mean=args[3], variance=args[4],
                                       epsilon=np.float32(attributes["epsilon"]))
                if flat:
                    result = mb.reshape(x=result, shape=[1, -1])
            elif node.op_type == "PRelu":
                result = mb.prelu(x=args[0], alpha=args[1].reshape(-1))
            elif node.op_type == "Add":
                result = mb.add(x=args[0], y=args[1])
            elif node.op_type == "Flatten":
                result = mb.reshape(x=args[0], shape=[1, -1])
            elif node.op_type == "Gemm":
                if attributes.get("transB", 0) != 1:
                    raise SystemExit(f"{node.name}: expected a transposed weight")
                result = mb.linear(x=args[0], weight=args[1], bias=args[2])
            else:
                raise SystemExit(f"{node.name}: {node.op_type} isn't handled")
            values[node.output[0]] = result
        return mb.identity(x=values[graph.output[0].name], name="embedding")

    program.functions["main"].input_types = [
        ct.ImageType(name="faceImage", shape=(1, 3, SIZE, SIZE), color_layout=ct.colorlayout.RGB, channel_first=True),
    ]
    return program


def check(onnx_path: Path, package: Path) -> None:
    """The same images through Core ML and through the ONNX file: the
    conversion is right when these agree (fp16 keeps cosine above 0.998)."""
    import onnxruntime
    from PIL import Image, ImageFilter

    session = onnxruntime.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    model = ct.models.MLModel(str(package))
    noise = np.random.default_rng(0)
    cosines = []
    for blur in range(1, 9):
        image = Image.fromarray(noise.integers(0, 256, (SIZE, SIZE, 3), dtype=np.uint8)).filter(ImageFilter.GaussianBlur(blur))
        pixels = np.asarray(image, dtype=np.float32)
        pixels = ((pixels - pixels.min()) / (pixels.max() - pixels.min()) * 255).round()
        want = session.run(None, {session.get_inputs()[0].name: pixels.transpose(2, 0, 1)[None]})[0].reshape(-1)
        got = np.asarray(model.predict({"faceImage": Image.fromarray(pixels.astype(np.uint8))})["embedding"]).reshape(-1)
        cosines.append(float(got @ want / (np.linalg.norm(got) * np.linalg.norm(want))))
    worst = np.min(cosines)  # nan if any is
    print(f"saved {package}: {got.size} dimensions, lowest cosine(Core ML, ONNX) = {worst:.5f}")
    if not worst >= 0.998:
        raise SystemExit("conversion check failed: Core ML and ONNX disagree")


def pack(package: Path, archive: Path) -> None:
    """A tar.gz of the package alone: sorted, no owners, times or extended attributes."""
    with archive.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as zipped:
        with tarfile.open(fileobj=zipped, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for entry in [package, *sorted(package.rglob("*"))]:
                info = tar.gettarinfo(entry, arcname=str(Path(package.name) / entry.relative_to(package)))
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ""
                info.mode = 0o755 if entry.is_dir() else 0o644
                if entry.is_dir():
                    tar.addfile(info)
                else:
                    with entry.open("rb") as content:
                        tar.addfile(info, content)
    print(f"packed {archive}: {archive.stat().st_size} bytes, sha256 {hashlib.sha256(archive.read_bytes()).hexdigest()}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--onnx", type=Path, required=True, help="arcfaceresnet100-8.onnx from the ONNX Model Zoo")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--archive", type=Path, help="also pack it as the build downloads it")
    args = parser.parse_args()

    digest = hashlib.sha256(args.onnx.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise SystemExit(f"{args.onnx} is not the expected arcfaceresnet100-8.onnx (sha256 {digest})")

    mlmodel = ct.convert(
        build(onnx.load(str(args.onnx)).graph),
        convert_to="mlprogram",
        compute_precision=ct.precision.FLOAT16,
        minimum_deployment_target=ct.target.macOS14,
        skip_model_load=True,
    )
    mlmodel.short_description = "Face identity embedding: ArcFace R100, 112x112 RGB in"
    mlmodel.license = "Apache-2.0 (as published in the ONNX Model Zoo)"
    mlmodel.input_description["faceImage"] = "A face aligned to ArcFace's five-point template, raw 0-255 RGB"
    mlmodel.output_description["embedding"] = "512 numbers; L2-normalise before comparing"
    mlmodel.user_defined_metadata["source"] = f"{SOURCE} arcfaceresnet100-8.onnx sha256:{digest}"
    args.out.parent.mkdir(parents=True, exist_ok=True)
    mlmodel.save(str(args.out))

    check(args.onnx, args.out)
    if args.archive:
        pack(args.out, args.archive)


if __name__ == "__main__":
    main()
