// Gallery and lightbox exports create copies only. Keep their per-run options
// separate from the editor's Save As, Overwrite and the shared preset store.
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("./sharp");
const { fitPhoto } = require("./photoCompression");
const { sampleSource, previewKey } = require("./photoPreview");
const { sharingPolicy, attach, verify } = require("./photoMetadata");
const { validCompression } = require("../shared/photoCompression.mjs");
const { isAnimatedPng, optimizePng } = require("./ipc/pngText");
const { fileIdentity } = require("./ipc/renditionInfo");
const { uprightSize, uprightSizeOf } = require("./ipc/saveFile");
const { photoSize, validSize } = require("../shared/photoSize.mjs");
const { writeNew } = require("./atomicReplace");
const { isSpaceError, requireSpace } = require("./diskSpace");
const { EXPORT_FORMATS, familyOf, kindOf } = require("../shared/formats.mjs");
const { DEFAULT_QUALITY, qualityOf } = require("../shared/saveQuality.mjs");

// What sharp can't decode and the sidecar can.
const SIDECAR_DECODES = new Set(["heif", "jxl"]);

// Also notice a replacement with the same length and modification time.
async function photoVersion(source) {
  const identity = await fileIdentity(source);
  const stat = identity && await fs.stat(source, { bigint: true }).catch(() => null);
  return stat ? [identity, stat.ino, stat.ctimeNs, stat.mtimeNs].join("|") : null;
}

function createPhotoExporter({ isAllowed, getCatalogState, rawEditSource, encodeCopy, transcodeImage, getUserDataPath, readSharingFields, fileLocation }) {
  // Check again at write time: a source can be replaced while the dialog is open.
  async function inspect(source) {
    if (!path.isAbsolute(source) || !["image", "raw"].includes(kindOf(source)) || !await isAllowed(source)) {
      return { problem: "unavailable" };
    }
    const version = await photoVersion(source);
    if (!version) return { problem: "missing" };
    if (kindOf(source) === "raw") return { version, raw: true };
    const heif = SIDECAR_DECODES.has(familyOf(source));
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
      // A HEIC or JPEG XL whose header Sharp cannot read still gets a full decode below.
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
    // profile. The same pillow-heif decoder ships on macOS and Windows; what
    // decodes a JPEG XL differs (jxl_image.py).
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

  // `gps`: where the user put the photo ({ latitude, longitude }). The file doesn't say it,
  // so a copy that does isn't the file's bytes.
  async function encode(options, gps, pixels, info, cancelled, original, keepMiss) {
    const { source, format, size, background, compression, metadata } = options;
    const target = photoSize(original, size);
    const unchanged = metadata === "keep" && !gps && info.upright && info.format === format && source === pixels.sourcePath &&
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
    const policy = metadata === "keep" ? null : await sharingPolicy(source, metadata, readSharingFields);
    // A fresh pipeline strips all metadata. Match the viewer's orientation
    // for WebP. Read allowed fields from the original even for RAW and HEIC.
    const base = policy
      ? sharp(pixels.sourcePath, { limitInputPixels: false, autoOrient: info.format !== "webp" }).withIccProfile("srgb")
      : await encodeCopy({ ...pixels, gps, quality: compression.quality ?? DEFAULT_QUALITY }, format);
    async function render(dim, quality) {
      const pipeline = base.clone();
      if (dim.width !== original.width || dim.height !== original.height) {
        pipeline.resize({ ...dim, fit: "fill" });
      }
      if (format === "jpeg" && info.alpha) pipeline.flatten({ background });
      if (format === "jpeg") pipeline.jpeg({ quality });
      if (format === "webp") pipeline.webp({ quality });
      if (format === "png") pipeline.png();
      const { data, info: output } = await pipeline.toBuffer({ resolveWithObject: true });
      if (output.width !== dim.width || output.height !== dim.height) throw new Error("Invalid photo dimensions");
      const fresh = policy ? attach(data, format, policy, dim) : { data };
      const final = compression.optimize && !cancelled() ? await optimizePng(fresh.data) : fresh.data;
      if (policy) await verify(final, format, policy, fresh.block);
      return final;
    }
    if (limit) return fitPhoto({ original, target, compression, render, cancelled, keepMiss });
    if (cancelled()) return { problem: "cancelled" };
    const data = await render(target, compression.quality);
    return { data, bytes: data.length, ...target, quality: compression.quality };
  }

  function checked(options) {
    const { format, background, quality, size = { mode: "original" }, metadata = "keep" } = options;
    if (!["keep", "location", "credit", "strip"].includes(metadata)) throw new Error("Invalid metadata choice");
    if (!validSize(size)) throw new Error("Invalid photo size");
    if (!Object.hasOwn(EXPORT_FORMATS, format)) throw new Error("Invalid photo export");
    if (format === "jpeg" && !/^#[0-9a-f]{6}$/i.test(background)) throw new Error("Invalid JPEG background");
    const compression = options.compression === undefined
      ? format === "png" ? { mode: "png", optimize: false } : { mode: "quality", quality: qualityOf(quality) }
      : options.compression;
    if (!validCompression(format, compression)) throw new Error("Invalid compression settings");
    return { ...options, compression, size, metadata };
  }

  const active = new Map();
  let current = null;
  let preparing = null;
  function clearPreview(owner) {
    if (current && (owner === undefined || owner === current.owner)) {
      active.delete(current.id);
      current = null;
    }
  }

  function cancel(id) {
    active.delete(id);
    if (current?.id === id) clearPreview();
  }

  async function isCurrent(id, owner) {
    const sample = current;
    if (!sample || sample.id !== id || sample.owner !== owner) return false;
    const version = await photoVersion(sample.source);
    if (current !== sample) return false;
    if (version !== sample.version) clearPreview(owner);
    return current === sample;
  }

  async function run(options, owner, deliver, sample = null) {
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
      const gps = options.metadata === "keep" ? await fileLocation(source) : null;
      const key = previewKey(options, gps, catalog, owner);
      const reuse = !sample && current?.result && current.id === options.previewId && current.key === key;
      let before;
      const result = reuse ? current.result : await withPixels(source, info, async (pixels) => {
        const original = await dimensions(info, pixels);
        const output = await encode(options, gps, pixels, info, cancelled, original, !!sample);
        if (sample && output.data && !cancelled()) {
          before = await sampleSource(source, pixels, original, output);
          if (!before) return { problem: "previewLarge" };
        }
        return output;
      });
      if (await photoVersion(source) !== version) return { problem: "changed" };
      if (cancelled()) return { problem: "cancelled" };
      if (sample && before) {
        if (sample !== current) return { problem: "cancelled" };
        if (!result.problem) {
          sample.key = key;
          sample.result = result;
        }
        return { before, after: { ...result, mime: EXPORT_FORMATS[options.format].mime } };
      }
      if (result.problem) return result;
      writing = true;
      return await deliver(result, cancelled);
    } catch (error) {
      if (isSpaceError(error)) throw error;
      if (cancelled()) return { problem: "cancelled" };
      if (!writing && options.metadata !== "keep") return { problem: "unverified" };
      return { problem: writing ? "write" : "decode" };
    } finally {
      if (active.get(id) === token) active.delete(id);
    }
  }

  async function preview(request, owner) {
    clearPreview();
    const options = checked(request);
    if (!options.id || typeof options.id !== "string") throw new Error("Missing preview id");
    const sample = { id: options.id, owner, source: options.source, version: options.version };
    current = sample;
    // Only the latest request waiting for a running encode may start.
    if (preparing) await preparing;
    if (sample !== current) return { problem: "cancelled" };
    const work = run(options, owner, null, sample);
    preparing = work.then(() => {}, () => {});
    try {
      return await work;
    } finally {
      if (sample === current) preparing = null;
    }
  }

  async function write(request, owner) {
    const options = checked(request);
    const { folder, format, source, compression } = options;
    if (!path.isAbsolute(folder)) throw new Error("Invalid photo export");
    const target = path.join(folder, path.parse(source).name + EXPORT_FORMATS[format].extension);
    return run(options, owner, async ({ data, ...details }, cancelled) => {
      if (compression.mode === "limit" && data.length > compression.bytes) throw new Error("File too large");
      const check = () => { if (cancelled()) throw new Error("Cancelled"); };
      const saved = await writeNew(target, async (temp) => {
        check();
        await fs.writeFile(temp, data, { flag: "wx" });
      }, { bytes: data.length, beforeRename: check });
      return { path: saved.path, ...details };
    });
  }

  // Clipboard consumers get only a new, verified, upright PNG in memory.
  // No options from the export dialog, no raw file URLs or catalog writes.
  async function smallImage({ source, id, catalog }, cancelled = () => false) {
    if (!catalog || catalog !== getCatalogState().currentCatalogPath) return { problem: "cancelled" };
    const info = await inspect(source);
    if (info.problem) return info;
    if (cancelled() || catalog !== getCatalogState().currentCatalogPath) return { problem: "cancelled" };
    const options = checked({
      source, id, version: info.version, format: "png", metadata: "strip", size: { mode: "edge", edge: 1600 },
    });
    return run(options, null, (result) => result);
  }

  return { inspectBatch, measure, preview, isCurrent, clearPreview, write, cancel, smallImage };
}

module.exports = { createPhotoExporter };
