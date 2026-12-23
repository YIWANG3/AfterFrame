// Gallery and lightbox exports create copies only. Keep their per-run options
// separate from the editor's Save As, Overwrite and the shared preset store.
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("./sharp");
const { fitPhoto } = require("./photoCompression");
const { validCompression } = require("../shared/photoCompression.mjs");
const { isAnimatedPng, optimizePng } = require("./ipc/pngText");
const { fileIdentity } = require("./ipc/renditionInfo");
const { uprightSize, uprightSizeOf } = require("./ipc/saveFile");
const { photoSize, validSize } = require("../shared/photoSize.mjs");
const { writeNew } = require("./atomicReplace");
const { isSpaceError, requireSpace } = require("./diskSpace");
const { EXPORT_FORMATS, familyOf, kindOf } = require("../shared/formats.mjs");
const { DEFAULT_QUALITY, qualityOf } = require("../shared/saveQuality.mjs");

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
      return {
        version, width: w, height: h, alpha: meta.hasAlpha, heif: heif || meta.compression === "hevc",
        format: meta.format, upright: !meta.orientation || meta.orientation === 1,
      };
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

  async function encode(options, pixels, info, cancelled) {
    const { source, format, size, background, compression } = options;
    const original = await dimensions(info, pixels);
    const target = photoSize(original, size);
    const unchanged = info.upright && info.format === format && source === pixels.sourcePath &&
      original.width === target.width && original.height === target.height && !(format === "jpeg" && info.alpha);
    const limit = compression.mode === "limit";
    if (unchanged && (compression.optimize || (limit && (await fs.stat(source)).size <= compression.bytes))) {
      const input = await fs.readFile(source);
      // A header alone doesn't prove the complete image decodes. Never
      // promote a truncated file to a successful byte-for-byte copy.
      await sharp(input, { failOn: "warning", limitInputPixels: false }).stats();
      if (cancelled()) return { problem: "cancelled" };
      const data = compression.optimize ? await optimizePng(input) : input;
      if (!limit || data.length <= compression.bytes) {
        return { data, bytes: data.length, ...target, copied: data === input };
      }
    }

    // Build the oriented source with its metadata once, then clone the
    // unencoded pipeline for each trial, never a previous JPEG.
    const base = await encodeCopy({ ...pixels, quality: compression.quality ?? DEFAULT_QUALITY }, format);
    async function render(dim, quality) {
      const pipeline = base.clone();
      if (dim.width !== original.width || dim.height !== original.height) {
        pipeline.resize({ ...dim, fit: "fill" });
      }
      if (format === "jpeg" && info.alpha) pipeline.flatten({ background });
      if (format === "jpeg") pipeline.jpeg({ quality });
      if (format === "webp") pipeline.webp({ quality });
      const { data, info: output } = await pipeline.toBuffer({ resolveWithObject: true });
      if (output.width !== dim.width || output.height !== dim.height) throw new Error("Invalid photo dimensions");
      return data;
    }
    if (limit) return fitPhoto({ original, target, compression, render, cancelled });
    if (cancelled()) return { problem: "cancelled" };
    const encoded = await render(target, compression.quality);
    const data = compression.optimize && !cancelled() ? await optimizePng(encoded) : encoded;
    return { data, bytes: data.length, ...target, quality: compression.quality };
  }

  function checked(options) {
    const { format, background, quality, size = { mode: "original" } } = options;
    if (!validSize(size)) throw new Error("Invalid photo size");
    if (!Object.hasOwn(EXPORT_FORMATS, format)) throw new Error("Invalid photo export");
    if (format === "jpeg" && !/^#[0-9a-f]{6}$/i.test(background)) throw new Error("Invalid JPEG background");
    const compression = options.compression === undefined
      ? format === "png" ? { mode: "png", optimize: false } : { mode: "quality", quality: qualityOf(quality) }
      : options.compression;
    if (!validCompression(format, compression)) throw new Error("Invalid compression settings");
    return { ...options, compression, size };
  }

  const active = new Map();
  function cancel(id) {
    active.delete(id);
  }

  async function run(options, deliver) {
    const { source, version, id = Symbol() } = options;
    const catalog = getCatalogState().currentCatalogPath;
    const token = {};
    active.set(id, token);
    const cancelled = () => active.get(id) !== token || getCatalogState().currentCatalogPath !== catalog;
    let writing = false;
    try {
      const info = await inspect(source);
      if (info.problem) return info;
      if (!catalog || info.version !== version) return { problem: "changed" };
      if (cancelled()) return { problem: "cancelled" };
      const result = await withPixels(source, info, (pixels) => encode(options, pixels, info, cancelled));
      if (await fileIdentity(source) !== version) return { problem: "changed" };
      if (cancelled()) return { problem: "cancelled" };
      if (result.problem) return result;
      writing = true;
      return await deliver(result, cancelled);
    } catch (error) {
      if (isSpaceError(error)) throw error;
      if (cancelled()) return { problem: "cancelled" };
      return { problem: writing ? "write" : "decode" };
    } finally {
      if (active.get(id) === token) active.delete(id);
    }
  }

  async function write(request) {
    const options = checked(request);
    const { folder, format, source, compression } = options;
    if (!path.isAbsolute(folder)) throw new Error("Invalid photo export");
    const target = path.join(folder, path.parse(source).name + EXPORT_FORMATS[format].extension);
    return run(options, async ({ data, ...details }, cancelled) => {
      if (compression.mode === "limit" && data.length > compression.bytes) throw new Error("File too large");
      const check = () => { if (cancelled()) throw new Error("Cancelled"); };
      const saved = await writeNew(target, async (temp) => {
        check();
        await fs.writeFile(temp, data, { flag: "wx" });
      }, { bytes: data.length, beforeRename: check });
      return { path: saved.path, ...details };
    });
  }

  return { inspectBatch, measure, write, cancel };
}

module.exports = { createPhotoExporter };
