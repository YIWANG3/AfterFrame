// Gallery and lightbox exports create copies only. Keep their per-run options
// separate from the editor's Save As, Overwrite and the shared preset store.
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("./sharp");
const { isAnimatedPng } = require("./ipc/pngText");
const { fileIdentity } = require("./ipc/renditionInfo");
const { uprightSize, uprightSizeOf } = require("./ipc/saveFile");
const { photoSize, validSize } = require("../shared/photoSize.mjs");
const { writeNew } = require("./atomicReplace");
const { isSpaceError, requireSpace } = require("./diskSpace");
const { EXPORT_FORMATS, familyOf, kindOf } = require("../shared/formats.mjs");
const { qualityOf } = require("../shared/saveQuality.mjs");

function createPhotoExporter({ isAllowed, getCatalogState, rawEditSource, encodeCopy, transcodeImage, getUserDataPath }) {
  // Check again at write time: a source can be replaced while the dialog is open.
  async function inspect(source) {
    if (!path.isAbsolute(source) || !["image", "raw"].includes(kindOf(source)) || !await isAllowed(source)) {
      return { problem: "unavailable" };
    }
    const version = await fileIdentity(source);
    if (!version) return { problem: "missing" };
    if (kindOf(source) === "raw") return { version, raw: true };
    const heif = familyOf(source) === "heif";
    try {
      const meta = await sharp(source, { limitInputPixels: false }).metadata();
      if (meta.pages > 1 || (meta.format === "png" && await isAnimatedPng(source))) return { problem: "multiple" };
      // Sharp may read the container header without having an HEVC decoder.
      const { w, h } = uprightSizeOf(meta);
      return { version, width: w, height: h, alpha: meta.hasAlpha, heif: heif || meta.compression === "hevc" };
    } catch {
      // A HEIC whose header Sharp cannot read still gets a full decode below.
      return heif ? { version, heif, alpha: true } : { problem: "decode" };
    }
  }

  async function inspectBatch(sources) {
    if (!Array.isArray(sources) || sources.length > 16) throw new Error("Invalid photo batch");
    return Promise.all(sources.map(inspect));
  }

  async function withPixels(source, info, use) {
    if (info.raw) {
      const render = await rawEditSource({ path: source });
      if (!render?.full || !render.path) return { problem: "decode" };
      return use({ sourcePath: render.path, metadataPath: source });
    }
    if (!info.heif) return use({ sourcePath: source });
    // Decode the full-size primary image once, including its own EXIF and
    // profile. The same pillow-heif decoder ships on macOS and Windows.
    const home = getUserDataPath();
    await requireSpace(home);
    const dir = await fs.mkdtemp(path.join(home, "photo-export-"));
    try {
      const pixels = path.join(dir, "pixels.png");
      const result = await transcodeImage(source, pixels, { exportPng: true });
      if (result?.problem) return { problem: result.problem };
      return await use({ sourcePath: pixels });
    } finally {
      // A cleanup error must never invite a retry of an already saved photo.
      await fs.rm(dir, { recursive: true, force: true }).catch((err) => console.warn("[photo-export]", err.message));
    }
  }

  // A RAW header can describe an embedded thumbnail. Render only the example
  // requested by the user. The full-size RAW cache serves the export too.
  async function dimensions(info, pixels) {
    if (info.width && !info.heif) return { width: info.width, height: info.height };
    const { w, h } = await uprightSize(pixels.sourcePath);
    return { width: w, height: h };
  }

  async function measure({ source, version }) {
    const info = await inspect(source);
    if (info.problem || info.version !== version) return { problem: info.problem || "changed" };
    return withPixels(source, info, (pixels) => dimensions(info, pixels));
  }

  async function write({ source, folder, format, quality, background, version, size = { mode: "original" } }) {
    if (!validSize(size)) throw new Error("Invalid photo size");
    if (!Object.hasOwn(EXPORT_FORMATS, format) || !path.isAbsolute(folder)) throw new Error("Invalid photo export");
    if (format === "jpeg" && !/^#[0-9a-f]{6}$/i.test(background)) throw new Error("Invalid JPEG background");
    const requestedQuality = qualityOf(quality);
    const target = path.join(folder, path.parse(source).name + EXPORT_FORMATS[format].extension);
    const catalog = getCatalogState().currentCatalogPath;
    const info = await inspect(source);
    if (info.problem) return info;
    if (!catalog || info.version !== version) return { problem: "changed" };
    let writing = false;
    try {
      return await withPixels(source, info, async (pixels) => {
        const original = await dimensions(info, pixels);
        const targetSize = photoSize(original, size);
        const pipeline = await encodeCopy({ ...pixels, quality: requestedQuality }, format);
        if (targetSize.width !== original.width || targetSize.height !== original.height) {
          // Both axes already come from the same scale. Do not have the
          // encoder choose another scale from the rounded dimensions.
          pipeline.resize({ ...targetSize, fit: "fill" });
        }
        if (format === "jpeg" && info.alpha) pipeline.flatten({ background });
        const { data, info: output } = await pipeline.toBuffer({ resolveWithObject: true });
        if (output.width !== targetSize.width || output.height !== targetSize.height) return { problem: "decode" };
        if (getCatalogState().currentCatalogPath !== catalog || await fileIdentity(source) !== version) {
          return { problem: "changed" };
        }
        writing = true;
        const saved = await writeNew(target, (temp) => fs.writeFile(temp, data, { flag: "wx" }), { bytes: data.length });
        return { path: saved.path, width: output.width, height: output.height, bytes: data.length };
      });
    } catch (error) {
      if (isSpaceError(error)) throw error;
      return { problem: writing ? "write" : "decode" };
    }
  }

  return { inspectBatch, measure, write };
}

module.exports = { createPhotoExporter };
