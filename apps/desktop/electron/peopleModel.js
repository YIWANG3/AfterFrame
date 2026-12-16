// The ArcFace R100 face model that ships inside AfterFrame.
//
// Up to 0.5.5 it was a 110 MB download from Hugging Face on first use, which
// fails from mainland China (#127). It now ships in Resources/native/ next to
// the depth model. Like every bundled model it isn't committed: at build time
// scripts/fetch-models.mjs downloads it from AfterFrame's own `models` release
// on GitHub (scripts/bundled-models.mjs), checks it and puts it in native/,
// and electron-builder copies the allowlisted packages into the app. The archive on
// the release is byte for byte the one on Hugging Face (now the fallback), so
// archive_sha256 and manifest_hash, and with them BUNDLED_MODEL_KEY and every
// face index built so far, are the same as before.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BUNDLED_ARCFACE_R100 = Object.freeze({
  id: "arcface-r100-coreml",
  version: "b51b655",
  name: "ArcFace R100 · Core ML",
  kind: "arcface",
  license: "Apache-2.0",
  license_url: "https://huggingface.co/RuiSumida/ArcFace-R100-CoreML",
  archive_url: "https://github.com/YIWANG3/AfterFrame/releases/download/models/FaceEmbedding-arcface-r100-b51b655.mlpackage.tar.gz",
  archive_sha256: "3644ff110ba03a082515d3a9fa22dbc8c1eb66054bb6bbbc0e84eb62b4771f2b",
  archive_bytes: 110376172,
  model_path: "FaceEmbedding.mlpackage",
  // pathDigest() of the unpacked package. 0.5.5 recorded the same hash for its
  // downloaded copy, so the bundled model gets the same key and face indexes
  // built with the download stay valid.
  manifest_hash: "743cae41246e637e62e67224211bafd71f2b297dcc696523ed8b4aeaa7613d6c",
  size_bytes: 130796743,
  embedding_dimensions: 512,
  input_name: "faceImage",
  output_name: "embedding",
  // An ML Program with Core ML specification version 8 (Core ML 7). Older
  // macOS can't load it, though people-worker itself runs from macOS 12.
  min_macos: 14,
});

// os.release() is the Darwin version: 23 = macOS 14, 24 = macOS 15, 25 = macOS 26.
const MIN_DARWIN_MAJOR = 23;

const BUNDLED_MODEL_KEY = modelKey(
  BUNDLED_ARCFACE_R100.id,
  BUNDLED_ARCFACE_R100.version,
  BUNDLED_ARCFACE_R100.manifest_hash,
);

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

function isBundledModel({ modelId, modelVersion, manifestHash }) {
  return modelId === BUNDLED_ARCFACE_R100.id
    && modelVersion === BUNDLED_ARCFACE_R100.version
    && manifestHash === BUNDLED_ARCFACE_R100.manifest_hash;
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
  modelKey,
  bundledModelPath,
  bundledRecord,
  canLoadBundledModel,
  isBundledModel,
  pathDigest,
};
