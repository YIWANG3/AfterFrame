// Pinned models: Core ML packages for the Mac app, an ONNX file for the
// Windows one. Only the basics ship in Resources/native/ next to the helpers
// that run them. None is committed: scripts/fetch-models.mjs downloads each
// from AfterFrame's own `models` release on GitHub, checks it, unpacks it into
// native/, and electron-builder copies only the allowlisted ones into the app
// (package.json). Fetch pets explicitly for native tests. End users can
// install it from Local Models.
//
// The release is a pre-release, so it never becomes "latest" (the site's
// download button points at releases/latest). Files on it are only ever
// added: never replaced or deleted, so every row an old checkout pins keeps
// working. A new model, or a new version of one, is a new file on the
// release and a row here.
//
// One row per model:
//   id            its name on the command line: fetch-models.mjs <id>
//   platform      whose app it is for, as process.platform has it
//   url           the archive (.tar.gz), or a model that is one file as it is;
//                 its last path segment is also its file name in native/.cache/
//   fallbackUrls  tried in order when url can't be fetched or serves other bytes
//   sha256, bytes the archive's
//   license       and where the model comes from, in the comment above the row
//   target        the directory it unpacks to in native/; the archive holds
//                 that one directory and nothing else. Or the one file's name
//   dirHash       pathDigest() (electron/peopleModel.js) of what is in native/
//   missing       what doesn't work without it (dev runs carry on, with this warning)
//   selfTest      optional: { tool, check(toolPath, modelPath, scratchDir) },
//                 run when native/bin/<tool> is built (macOS)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { BUNDLED_ARCFACE_R100: FACE } = require("../electron/peopleModel.js");
const { BUNDLED_DINOV2_SMALL: PET } = require("../electron/petModel.js");
const { parseToolLine } = require("../electron/ipc/depth.js");
const { pngSize } = require("../electron/ipc/pngText.js");

const DESKTOP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const MODELS_RELEASE = "https://github.com/YIWANG3/AfterFrame/releases/download/models";

export const MODELS = Object.freeze([
  // ArcFace R100 for people recognition, converted to Core ML from the ONNX
  // Model Zoo's arcfaceresnet100-8.onnx (Apache-2.0). Its pins live in
  // electron/peopleModel.js, because the app keys face indexes by them. The
  // archive is byte for byte the one on Hugging Face, which stays as the
  // fallback.
  {
    id: "face",
    platform: "darwin",
    url: FACE.archive_url,
    fallbackUrls: ["https://huggingface.co/RuiSumida/ArcFace-R100-CoreML/resolve/b51b655da6b4acc72bfdbfdcd316b3cf4f698e4e/FaceEmbedding.mlpackage.tar.gz"],
    sha256: FACE.archive_sha256,
    bytes: FACE.archive_bytes,
    license: FACE.license,
    target: FACE.model_path,
    dirHash: FACE.manifest_hash,
    missing: "People recognition needs a model chosen in Settings until this succeeds.",
    selfTest: {
      tool: "people-worker",
      check(tool, model) {
        const result = JSON.parse(execFileSync(tool, ["--model", model, "--self-test"], { encoding: "utf8" }).trim());
        if (!result?.ok || Number(result.embedding_dimensions) !== FACE.embedding_dimensions) {
          throw new Error(`people-worker self-test failed: ${JSON.stringify(result)}`);
        }
      },
    },
  },
  // DINOv2 Small for telling one cat or dog from another (Meta, Apache-2.0),
  // converted by scripts/models/convert-pet-model.py at the repository root.
  // Its pins live in electron/petModel.js, because the app keys pet indexes by
  // them. Only on the models release: there is no other copy to fall back to.
  {
    id: "pet",
    platform: "darwin",
    onDemand: true,
    url: PET.archive_url,
    sha256: PET.archive_sha256,
    bytes: PET.archive_bytes,
    license: PET.license,
    target: PET.model_path,
    dirHash: PET.manifest_hash,
    missing: "Pet recognition needs a model chosen in Settings until this succeeds.",
    selfTest: {
      tool: "people-worker",
      check(tool, model) {
        const result = JSON.parse(execFileSync(tool, ["--pet-model", model, "--self-test"], { encoding: "utf8" }).trim());
        if (!result?.ok || result.kind !== "pet" || Number(result.embedding_dimensions) !== PET.embedding_dimensions) {
          throw new Error(`people-worker pet self-test failed: ${JSON.stringify(result)}`);
        }
      },
    },
  },
  // Depth Anything V2 Small (F16) for scene depth behind text, Apple's Core ML
  // conversion (apple/coreml-depth-anything-v2-small on Hugging Face,
  // Apache-2.0). Run by native/compute-depth (electron/ipc/depth.js).
  {
    id: "depth",
    platform: "darwin",
    url: `${MODELS_RELEASE}/DepthAnythingV2SmallF16-c0c84db5.mlpackage.tar.gz`,
    sha256: "c0c84db536218b3103c9dafdec4bf0e8d26da86cc758bb85bc2b96056035aea8",
    bytes: 45821437,
    license: "Apache-2.0",
    target: "DepthAnythingV2SmallF16.mlpackage",
    dirHash: "a846ba9a5c2400b2d14f8ba84827015f0acfa602c7657aaf3b15a196de0dc174",
    missing: "Scene depth can't run until this succeeds.",
    selfTest: {
      tool: "compute-depth",
      check(tool, model, scratch) {
        const output = path.join(scratch, "depth.png");
        const photo = path.join(DESKTOP_DIR, "sample-photos", "sample-01.jpg");
        const stdout = execFileSync(tool, [photo, output, model], { encoding: "utf8", stdio: "pipe" });
        const size = fs.existsSync(output) ? pngSize(fs.readFileSync(output)) : null;
        if (!size?.width || !size?.height) throw new Error("compute-depth self-test wrote no depth map");
        // Of the upright photo, and saying so: one built before it did is out of date.
        const said = parseToolLine(stdout);
        if (said?.width !== size.width || said.height !== size.height) {
          throw new Error(`compute-depth self-test: run npm run build:native, it did not say what it made: ${stdout.trim()}`);
        }
      },
    },
  },
  // The same Depth Anything V2 Small in half precision for ONNX Runtime, which the
  // sidecar runs on Windows (media_workspace/depth_model.py). Byte for byte
  // onnx/model_fp16.onnx of onnx-community/depth-anything-v2-small on Hugging
  // Face (Apache-2.0), which stays as the fallback.
  {
    id: "depth-onnx",
    platform: "win32",
    url: `${MODELS_RELEASE}/DepthAnythingV2SmallF16-2df6223f.onnx`,
    fallbackUrls: ["https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx"],
    sha256: "2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04",
    bytes: 49642442,
    license: "Apache-2.0",
    target: "DepthAnythingV2SmallF16.onnx",
    dirHash: "ae03673575a34bc7caea2c5fbc304bbaa306706ba1fc01c4ce8ccdae6f95f511",
    missing: "Scene depth can't run until this succeeds.",
  },
]);

// What the app for `platform` ships.
export const bundledFor = (platform) => MODELS.filter((model) => model.platform === platform && !model.onDemand);

// The archive's file name: the last path segment of its URL.
export function archiveName(model) {
  return path.posix.basename(new URL(model.url).pathname);
}
