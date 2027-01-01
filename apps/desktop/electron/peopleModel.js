// The ArcFace R100 face model that ships inside AfterFrame.
//
// Up to 0.5.5 it was a 110 MB download from Hugging Face on first use, which
// fails from mainland China (#127). It now ships in Resources/native/ next to
// the depth model. Like every bundled model it isn't committed: at build time
// scripts/fetch-models.mjs downloads it from AfterFrame's own `models` release
// on GitHub (scripts/bundled-models.mjs), checks it and puts it in native/,
// and electron-builder copies the allowlisted packages into the app.
//
// Up to 0.6.3 the package was someone else's conversion of the same weights,
// much slower for how it spelled out one kind of layer. This one is made by
// scripts/models/convert-face-model.py at the repository root.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BUNDLED_ARCFACE_R100 = Object.freeze({
  id: "arcface-r100-coreml",
  // Faces in a catalog are filed under id and version, and only compared with
  // faces filed under the same. So these two name the embeddings, not the
  // file: another conversion of the same weights keeps both, or every library
  // would have to be scanned again.
  version: "b51b655",
  name: "ArcFace R100 · Core ML",
  kind: "arcface",
  license: "Apache-2.0",
  license_url: "https://github.com/onnx/models/tree/main/validated/vision/body_analysis/arcface",
  archive_url: "https://github.com/YIWANG3/AfterFrame/releases/download/models/FaceEmbedding-arcface-r100-da001f48.mlpackage.tar.gz",
  archive_sha256: "da001f48b5f4ffa27feed55d81e4e0d303fdc9a55229055ba59dc4cbf75ac7e1",
  archive_bytes: 110111481,
  model_path: "FaceEmbedding.mlpackage",
  // pathDigest() of the unpacked package.
  manifest_hash: "fbda8b7fc1069380a346e99776a51dca3e543bf9762a355659be4e05ed65cd16",
  size_bytes: 130583500,
  embedding_dimensions: 512,
  input_name: "faceImage",
  output_name: "embedding",
  // An ML Program with Core ML specification version 8 (Core ML 7). Older
  // macOS can't load it, though people-worker itself runs from macOS 12.
  min_macos: 14,
});

// pathDigest() of the packages that were this model before, with the same id
// and version. Settings and unfinished tasks still name them.
const EARLIER_MANIFEST_HASHES = Object.freeze([
  "743cae41246e637e62e67224211bafd71f2b297dcc696523ed8b4aeaa7613d6c", // 0.5.5's download, bundled from 0.5.7 to 0.6.3
]);

// os.release() is the Darwin version: 23 = macOS 14, 24 = macOS 15, 25 = macOS 26.
const MIN_DARWIN_MAJOR = 23;

const BUNDLED_MODEL_KEY = modelKey(
  BUNDLED_ARCFACE_R100.id,
  BUNDLED_ARCFACE_R100.version,
  BUNDLED_ARCFACE_R100.manifest_hash,
);

const EARLIER_BUNDLED_MODEL_KEYS = Object.freeze(EARLIER_MANIFEST_HASHES.map((hash) => (
  modelKey(BUNDLED_ARCFACE_R100.id, BUNDLED_ARCFACE_R100.version, hash))));

function modelKey(id, version, manifestHash) {
  return `${id}@${version}@${String(manifestHash).slice(0, 16)}`;
}

// AFTERFRAME_BUNDLED_PEOPLE_MODEL lets E2E runs choose whether a model is
// present, independent of whether this checkout has fetched it.
function bundledModelPath({ isPackaged, resourcesPath, desktopDir, env = process.env }) {
  if (env.AFTERFRAME_BUNDLED_PEOPLE_MODEL) return path.resolve(env.AFTERFRAME_BUNDLED_PEOPLE_MODEL);
  const nativeDir = isPackaged ? path.join(resourcesPath, "native") : path.join(desktopDir, "native");
  return path.join(nativeDir, BUNDLED_ARCFACE_R100.model_path);
}

function canLoadBundledModel({ platform = process.platform, osRelease = os.release() } = {}) {
  return platform === "darwin" && Number.parseInt(osRelease, 10) >= MIN_DARWIN_MAJOR;
}

// Same shape as the records installModel persists for a chosen model.
function bundledRecord(modelPath) {
  const model = BUNDLED_ARCFACE_R100;
  return {
    id: model.id,
    version: model.version,
    name: model.name,
    kind: model.kind,
    source: "bundled",
    license: model.license,
    licenseUrl: model.license_url,
    manifestHash: model.manifest_hash,
    sizeBytes: model.size_bytes,
    installedAt: null,
    embeddingDimensions: model.embedding_dimensions,
    inputName: model.input_name,
    outputName: model.output_name,
    modelPath,
  };
}

// Whether this names the bundled model, in the package shipped now or an earlier one.
function isBundledModel({ modelId, modelVersion, manifestHash }) {
  return modelId === BUNDLED_ARCFACE_R100.id
    && modelVersion === BUNDLED_ARCFACE_R100.version
    && [BUNDLED_ARCFACE_R100.manifest_hash, ...EARLIER_MANIFEST_HASHES].includes(manifestHash);
}

async function pathDigest(targetPath) {
  const hash = crypto.createHash("sha256");
  let totalBytes = 0;

  async function visit(currentPath, relativePath) {
    const stat = await fs.promises.lstat(currentPath);
    if (stat.isSymbolicLink()) throw new Error("Model packages may not contain symbolic links.");
    if (stat.isDirectory()) {
      hash.update(`dir:${relativePath}\n`);
      const entries = await fs.promises.readdir(currentPath);
      for (const entry of entries.sort((a, b) => a.localeCompare(b))) {
        await visit(path.join(currentPath, entry), path.posix.join(relativePath, entry));
      }
      return;
    }
    if (!stat.isFile()) throw new Error("Model package contains an unsupported filesystem entry.");
    hash.update(`file:${relativePath}:${stat.size}\n`);
    totalBytes += stat.size;
    // Done once the file is closed, not at "end", which comes first: the
    // directory read here is often renamed next (fetch-models installs the
    // model it has just hashed), and Windows refuses to rename a directory
    // while a file in it is open.
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(currentPath);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", reject);
      stream.on("close", resolve);
    });
  }

  await visit(targetPath, path.basename(targetPath));
  return { sha256: hash.digest("hex"), sizeBytes: totalBytes };
}

module.exports = {
  BUNDLED_ARCFACE_R100,
  BUNDLED_MODEL_KEY,
  EARLIER_BUNDLED_MODEL_KEYS,
  modelKey,
  bundledModelPath,
  bundledRecord,
  canLoadBundledModel,
  isBundledModel,
  pathDigest,
};
