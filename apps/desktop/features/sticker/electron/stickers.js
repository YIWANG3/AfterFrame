// Sticker extraction & library — the sticker feature module's main-process
// side (../manifest.mjs lists the channels). Manifest-based storage at
// <userData>/stickers/ with a library.json index. A precompiled Swift CLI
// (native/extract-sticker.swift → native/bin/extract-sticker, the manifest's
// `helper`) does the VisionKit segmentation, on a picture the renderer draws of
// what is on screen; the renderer bakes the outline into the PNG before save.

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { isAnyArrayBuffer } = require("util").types;
const { spawn } = require("child_process");
const { spawnSafely } = require("../../../electron/spawnSafely");
const { writeJsonAtomic } = require("../../../electron/settingsStore");
const sharp = require("../../../electron/sharp");

const THUMB_MAX_EDGE = 512;

// Detection's input has at least this many pixels each way. The renderer checks
// it first (MIN_REGION_EDGE) and says so in the user's language.
const MIN_INPUT_EDGE = 32;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The bytes the renderer sent, whichever way they came across.
function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (ArrayBuffer.isView(bytes)) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return isAnyArrayBuffer(bytes) ? Buffer.from(bytes) : Buffer.alloc(0);
}

// { width, height } from a PNG's signature and IHDR chunk, or null.
function pngSize(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// A detection's scratch folder in the temp dir is removed by the renderer
// when it is done with it (sticker-cleanup-scratch). One left behind by a
// window closed with detections on screen, or by a crash, is swept at the next
// start once it is this old: no detection is in use for a day, and the age
// keeps safe the folders of a second running copy (the dev app beside the
// installed one share the temp dir). Windows never empties it on its own
// (review 2026-11-27, disk growth).
const SCRATCH_PREFIX = "afterframe-sticker-";
const STALE_SCRATCH_MS = 24 * 60 * 60 * 1000;

async function sweepStaleScratch(tempDir, now = Date.now()) {
  let names;
  try {
    names = await fs.promises.readdir(tempDir);
  } catch {
    return [];
  }
  const removed = [];
  for (const name of names) {
    if (!name.startsWith(SCRATCH_PREFIX)) continue;
    const dir = path.join(tempDir, name);
    try {
      if (now - (await fs.promises.stat(dir)).mtimeMs < STALE_SCRATCH_MS) continue;
      await fs.promises.rm(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch {
      /* gone already, or not ours to remove */
    }
  }
  return removed;
}

function register({ app, ipcMain, nativeBin, platform = process.platform, media: { addAllowedMediaDir } }) {
  const stickerToolPath = path.join(nativeBin, "extract-sticker");

  const stickerLibraryDir = path.join(app.getPath("userData"), "stickers");
  try { fs.mkdirSync(stickerLibraryDir, { recursive: true }); } catch (_) {}
  void sweepStaleScratch(app.getPath("temp"));

  function manifestPath() {
    return path.join(stickerLibraryDir, "library.json");
  }
  function thumbFilenameFor(sha) { return `${sha}_thumb.png`; }
  function thumbPathFor(sha) { return path.join(stickerLibraryDir, thumbFilenameFor(sha)); }

  // Generate a 512px-max-edge thumbnail next to the full sticker. Stickers
  // smaller than the cap are copied as-is so the renderer never has to fall
  // back to the full file for grid views.
  async function generateThumb(fullPath, sha) {
    const outPath = thumbPathFor(sha);
    const meta = await sharp(fullPath, { limitInputPixels: false }).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (w <= THUMB_MAX_EDGE && h <= THUMB_MAX_EDGE) {
      await fs.promises.copyFile(fullPath, outPath);
    } else {
      await sharp(fullPath, { limitInputPixels: false })
        .resize({ width: THUMB_MAX_EDGE, height: THUMB_MAX_EDGE, fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 8 })
        .toFile(outPath);
    }
    return { filename: thumbFilenameFor(sha), path: outPath };
  }
  function readLibrary() {
    try {
      return JSON.parse(fs.readFileSync(manifestPath(), "utf-8"));
    } catch {
      return { stickers: [] };
    }
  }
  // Serialize manifest writes so concurrent saves can't trash the JSON.
  let writeQueue = Promise.resolve();
  // Atomic (temp file + rename): sticker-list reads outside the queue, and a
  // read that landed mid-write got a truncated file, which readLibrary turns
  // into an empty library.
  async function writeLibrary(data) {
    await writeJsonAtomic(manifestPath(), data);
  }
  function updateLibrary(mutate) {
    writeQueue = writeQueue.then(async () => {
      const lib = readLibrary();
      const next = mutate(lib) || lib;
      await writeLibrary(next);
      return next;
    });
    return writeQueue;
  }

  // Lazy backfill: any entry missing a thumb (or whose thumb file vanished)
  // gets one generated and the manifest is rewritten once at the end.
  ipcMain.handle("workspace:sticker-list", async () => {
    const lib = readLibrary();
    const stickers = Array.isArray(lib.stickers) ? lib.stickers : [];
    let dirty = false;
    for (const s of stickers) {
      const has = s.thumbPath && fs.existsSync(s.thumbPath);
      if (has) continue;
      if (!s.path || !fs.existsSync(s.path)) continue; // orphan entry — skip
      try {
        const thumb = await generateThumb(s.path, s.id);
        s.thumbFilename = thumb.filename;
        s.thumbPath = thumb.path;
        dirty = true;
      } catch (err) {
        console.warn("[stickers] thumb backfill failed for", s.id, err?.message || err);
      }
    }
    if (dirty) {
      await updateLibrary(() => ({ ...lib, stickers }));
    }
    return stickers;
  });

  // Run the segmentation tool, return manifest + extracted instance PNG paths.
  // Caller cleans up the scratch dir via sticker-cleanup-scratch.
  //
  // `pngBytes` is the picture to look in, drawn by the renderer: the selection
  // (or the crop) turned, mirrored and straightened as on screen. The photo's
  // file is not read: its pixels are not yet turned (not by its EXIF tag
  // either), and sharp cannot decode every one the editor can (HEIC).
  ipcMain.handle("workspace:sticker-detect", async (_event, options) => {
    if (platform !== "darwin") {
      throw new Error("Sticker extraction requires macOS.");
    }
    const png = toBuffer(options?.pngBytes);
    const size = pngSize(png);
    if (!size) {
      throw new Error("No picture to cut out from.");
    }
    if (size.width < MIN_INPUT_EDGE || size.height < MIN_INPUT_EDGE) {
      throw new Error("Selection is too small.");
    }
    if (!fs.existsSync(stickerToolPath)) {
      throw new Error(`Sticker tool missing at ${stickerToolPath}`);
    }

    const scratchDir = path.join(
      app.getPath("temp"),
      `${SCRATCH_PREFIX}${crypto.randomBytes(6).toString("hex")}`,
    );
    fs.mkdirSync(scratchDir, { recursive: true });
    try {
      return await detectInto(scratchDir, png);
    } catch (err) {
      // The folder never reaches the renderer, so nothing else would remove it.
      fs.rmSync(scratchDir, { recursive: true, force: true });
      throw err;
    }
  });

  async function detectInto(scratchDir, png) {
    // The renderer previews detected stickers via media:// — the scratch dir
    // is outside every baseline allowlist root (system temp), so admit it
    // explicitly the moment it exists.
    addAllowedMediaDir?.(scratchDir);

    const inputPath = path.join(scratchDir, "input.png");
    await fs.promises.writeFile(inputPath, png);

    await new Promise((resolve, reject) => {
      const child = spawnSafely(spawn, stickerToolPath, [inputPath, scratchDir]);
      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) reject(new Error(stderr.trim() || `Extraction failed (exit ${code}).`));
        else resolve();
      });
    });

    const swiftManifestPath = path.join(scratchDir, "manifest.json");
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(swiftManifestPath, "utf-8"));
    } catch {
      throw new Error("Extraction produced no manifest");
    }
    const instances = (manifest.instances || []).map((entry) => ({
      ...entry,
      absolutePath: path.join(scratchDir, entry.filename),
    }));
    return {
      scratchDir,
      sourceWidth: manifest.sourceWidth,
      sourceHeight: manifest.sourceHeight,
      instances,
    };
  }

  // Promote finished PNG bytes (outline already baked) into the permanent
  // library and return the catalog entry.
  ipcMain.handle("workspace:sticker-save", async (_event, options) => {
    const buffer = options?.bytes;
    if (!buffer) throw new Error("Missing sticker bytes");
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    // As large as the file is, outline and all: what the renderer says only where that
    // is not a PNG.
    const size = pngSize(bytes) ?? { width: Number(options?.width) || null, height: Number(options?.height) || null };
    const sha = crypto.createHash("sha1").update(bytes).digest("hex");
    const filename = `${sha}.png`;
    const fullPath = path.join(stickerLibraryDir, filename);
    await fs.promises.writeFile(fullPath, bytes);

    let thumbFilename = null;
    let thumbPath = null;
    try {
      const thumb = await generateThumb(fullPath, sha);
      thumbFilename = thumb.filename;
      thumbPath = thumb.path;
    } catch (err) {
      console.warn("[stickers] thumb generation failed for", sha, err?.message || err);
    }

    const entry = {
      id: sha,
      filename,
      path: fullPath,
      thumbFilename,
      thumbPath,
      name: options?.name || null,
      width: size.width,
      height: size.height,
      sourcePath: options?.sourcePath || null,
      sourceLabel: options?.sourceLabel || null,
      instanceIndex: Number.isFinite(options?.instanceIndex) ? options.instanceIndex : 0,
      outlineWidth: Number(options?.outlineWidth) || 0,
      outlineColor: options?.outlineColor || "#ffffff",
      starred: false,
      createdAt: new Date().toISOString(),
    };
    await updateLibrary((lib) => {
      const stickers = Array.isArray(lib.stickers) ? lib.stickers : [];
      // Dedupe by id (same content). Move to front if already present.
      const filtered = stickers.filter((s) => s.id !== sha);
      return { ...lib, stickers: [entry, ...filtered] };
    });
    return entry;
  });

  ipcMain.handle("workspace:sticker-delete", async (_event, stickerId) => {
    if (!stickerId) return false;
    let removed = null;
    await updateLibrary((lib) => {
      const stickers = Array.isArray(lib.stickers) ? lib.stickers : [];
      removed = stickers.find((s) => s.id === stickerId) || null;
      return { ...lib, stickers: stickers.filter((s) => s.id !== stickerId) };
    });
    if (removed?.path) {
      try { await fs.promises.unlink(removed.path); } catch (_) {}
    }
    if (removed?.thumbPath) {
      try { await fs.promises.unlink(removed.thumbPath); } catch (_) {}
    } else if (removed?.id) {
      try { await fs.promises.unlink(thumbPathFor(removed.id)); } catch (_) {}
    }
    return !!removed;
  });

  ipcMain.handle("workspace:sticker-toggle-star", async (_event, stickerId) => {
    let next = null;
    await updateLibrary((lib) => {
      const stickers = Array.isArray(lib.stickers) ? lib.stickers : [];
      const updated = stickers.map((s) => {
        if (s.id !== stickerId) return s;
        next = { ...s, starred: !s.starred };
        return next;
      });
      return { ...lib, stickers: updated };
    });
    return next;
  });

  ipcMain.handle("workspace:sticker-cleanup-scratch", async (_event, scratchDir) => {
    if (!scratchDir) return false;
    if (!scratchDir.includes(SCRATCH_PREFIX)) return false; // safety
    try {
      await fs.promises.rm(scratchDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  });
}

module.exports = { register, sweepStaleScratch };
