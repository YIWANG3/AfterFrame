// The picture the editor edits and saves from, for a RAW (workspace:raw-edit-source).
//
// A RAW's HD preview is the camera's embedded JPEG whenever that is 2000 px or
// more (#149). Most cameras embed it at full size, but a Fuji GFX embeds
// 4000×3000 of an 11648×8735 sensor and a Hasselblad X2D 3888×2918, so an
// untouched save from the editor came out at a tenth of the pixels. When the
// HD falls short of the RAW's own size, the sidecar renders the RAW at full
// size (Image I/O on macOS, LibRaw otherwise), once, into a small cache in
// userData. The camera's own look (film simulations and the like) is not kept:
// a deliberate trade, since editing RAWs here is meant to be occasional. Its
// tones are, on Windows, where LibRaw's own are dark and grey (raw_tone.py).

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const originals = require("./media/originalFiles");
const { requireSpace, isSpaceError } = require("./diskSpace");

// Renders kept: enough to go back to the last few RAWs, not a second library.
const CACHE_KEEP = 6;
// Nor one used in the last ten minutes, however many there are: the editor and
// agents' calls (edit_asset, apply_frame, crop_assets, which run side by side)
// share the cache, and a render handed out is read once its turn to be drawn
// comes. A burst leaves more than CACHE_KEEP until a later render prunes them.
const CACHE_GRACE_MS = 10 * 60_000;

// Does the HD preview fall short of the RAW? Long edges are compared, so the
// orientation doesn't matter, with a little slack for the cropped borders
// renderers disagree on (11648×8736 from Image I/O, 11648×8735 from LibRaw).
function fullRenderNeeded(hdSize, rawSize) {
  const rawLong = Math.max(Number(rawSize?.width) || 0, Number(rawSize?.height) || 0);
  const hdLong = Math.max(Number(hdSize?.width) || 0, Number(hdSize?.height) || 0);
  if (!rawLong) return false; // nothing to compare against: keep the HD
  return hdLong < rawLong * 0.98;
}

// Raised when the sidecar's render_raw_full changes what it writes, so that a
// render from before is made again. 2: on Windows it has a camera's tones
// (raw_tone.py); macOS' renders are Apple's, as they were.
const RAW_RENDER_VERSION = process.platform === "win32" ? 2 : 1;

// A render belongs to one version of one file, and to how it was made.
function cacheName(rawPath, stat, version = RAW_RENDER_VERSION) {
  const made = version > 1 ? `|${version}` : "";
  const key = crypto.createHash("sha1").update(`${rawPath}|${stat.size}|${stat.mtimeMs}${made}`).digest("hex");
  return `${key.slice(0, 24)}.jpg`;
}

// Which renderer made a cached render ("image-io" for Apple's, "libraw"), kept
// beside it: the LUT page names the picture it grades (docs/lut-plan.md).
const rendererNote = (render) => render.replace(/\.jpg$/, ".json");

function readRenderer(render) {
  try {
    return JSON.parse(fs.readFileSync(rendererNote(render), "utf8")).renderer || null;
  } catch {
    return null;
  }
}

// The same of one whose note was lost: what there is on this system.
const rendererOf = (render) => readRenderer(render) ?? (process.platform === "darwin" ? "image-io" : "libraw");

function writeRenderer(render, renderer) {
  try {
    fs.writeFileSync(rendererNote(render), JSON.stringify({ renderer }));
  } catch {
    // Only what it was rendered by is lost: a label, and the notice where an edit of it is
    // opened on the other system.
  }
}

// Keeps the most recently used renders, and those used in the last `graceMs`,
// and deletes the rest.
function pruneCache(dir, keep = CACHE_KEEP, { graceMs = CACHE_GRACE_MS, now = Date.now() } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(dir)
      .filter((name) => name.endsWith(".jpg") && !name.startsWith("."))
      .map((name) => ({ file: path.join(dir, name), mtime: fs.statSync(path.join(dir, name)).mtimeMs }));
  } catch {
    return [];
  }
  const stale = entries.sort((a, b) => b.mtime - a.mtime).slice(keep).filter(({ mtime }) => now - mtime > graceMs);
  for (const { file } of stale) {
    fs.rmSync(file, { force: true });
    fs.rmSync(rendererNote(file), { force: true });
  }
  return stale.map(({ file }) => file);
}

// A file's pixel size, read from its header (sharp's metadata), or null.
async function headerSize(file) {
  const meta = await require("./sharp")(file).metadata().catch(() => null);
  return meta ? { width: meta.width, height: meta.height } : null;
}

/**
 * The picture a RAW is edited from, the one answer for the editor
 * (workspace:raw-edit-source) and for an agent (editSourceFor: edit_asset,
 * apply_frame, crop_assets).
 * @param {object} deps
 *   commands: the sidecar's (renderRawFull; ensureHdPreviews and assetDetail
 *     for editSourceFor); getUserDataPath() → where the renders are cached, or
 *     none (then a RAW is edited from its HD); addAllowedMediaDir(dir): the
 *     cache is read through media://; sizeOf(path) → { width, height } | null
 */
function createRawEditSource({ commands, getUserDataPath, addAllowedMediaDir, sizeOf = headerSize }) {
  // The editor can open while a lightbox zoom is still decoding this RAW.
  // Share the write, keeping each caller's own HD fallback on failure.
  const rendering = new Map();
  async function render(rawPath, dir, target) {
    await fs.promises.mkdir(dir, { recursive: true });
    await requireSpace(dir, 0, { background: true });
    const renderer = (await commands.renderRawFull(rawPath, target))?.renderer || null;
    if (renderer) writeRenderer(target, renderer);
    pruneCache(dir);
    return renderer;
  }

  /**
   * @param {object} options  { path, hdPath, width, height, neutral }: the RAW, its HD
   *   preview, the RAW's size; `neutral`: always the full render, never the camera's
   *   embedded JPEG (a LUT's, docs/lut-plan.md)
   * @returns {Promise<object|null>} { path, full, renderer } ("image-io", "libraw";
   *   null for the HD), with `error`, `width` and `height` (the HD's) where a render
   *   that was needed failed; null where there is no RAW to read
   */
  async function rawEditSource(options) {
    const rawPath = options?.path ? String(options.path) : "";
    const rawStat = rawPath ? await originals.statOrNull(rawPath) : null;
    if (!rawStat) return null;
    const hdPath = options?.hdPath ? String(options.hdPath) : "";
    if (!options?.neutral && hdPath && fs.existsSync(hdPath)) {
      const hdSize = await sizeOf(hdPath);
      if (!fullRenderNeeded(hdSize, { width: options.width, height: options.height })) return { path: hdPath, full: false };
    }
    if (!getUserDataPath) return hdPath ? { path: hdPath, full: false } : null;
    const dir = path.join(getUserDataPath(), "raw-edit-cache");
    const target = path.join(dir, cacheName(rawPath, rawStat));
    let renderer;
    if (fs.existsSync(target)) {
      const now = new Date();
      fs.utimesSync(target, now, now); // most recently used
      renderer = rendererOf(target);
    } else {
      try {
        if (!rendering.has(target)) {
          rendering.set(target, render(rawPath, dir, target).finally(() => rendering.delete(target)));
        }
        renderer = await rendering.get(target);
      } catch (err) {
        // The HD is still something to edit; a render that failed is no reason
        // to keep the editor from opening. Its size goes with it, so the editor
        // can say a save will have that many pixels and not the RAW's (a JPEG
        // XL DNG on Windows, whose LibRaw has no JPEG XL decoder).
        console.warn("[workspace:raw-edit-source] full render failed:", err?.message || err);
        if (!hdPath && isSpaceError(err)) throw err;
        if (!hdPath) return null;
        const hdSize = await sizeOf(hdPath);
        return {
          path: hdPath, full: false, renderer: null, error: String(err?.message || err),
          width: hdSize?.width || null, height: hdSize?.height || null,
        };
      }
    }
    // Some decoders can return just the embedded image. Don't label that
    // full resolution, or stretch a differently cropped render over the HD.
    if (options?.forZoom) {
      const size = await sizeOf(target);
      const short = Math.min(Number(options.width), Number(options.height));
      if (!size || fullRenderNeeded(size, options) || Math.min(size.width, size.height) < short * 0.98) {
        return { path: hdPath, full: false };
      }
    }
    addAllowedMediaDir?.(dir);
    return { path: target, full: true, renderer };
  }

  // A RAW's HD preview is made on demand, not at import: made here where it is
  // missing (as the MCP server's withRawHdPreviews does), and the asset read again.
  async function withHdPreview(detail) {
    if (detail.image_preview_hd_path || detail.preview_hd_path) return detail;
    await commands.ensureHdPreviews?.([detail.image_path]).catch(() => null);
    const fresh = await commands.assetDetail?.({ assetId: detail.asset_id }).catch(() => null);
    return fresh?.image_path ? fresh : detail;
  }

  /**
   * The file an agent's edit of an asset reads its pixels from: the asset's own
   * file, or for a RAW, which nothing in the renderer decodes, the picture the
   * editor would edit (rawEditSource). What the result is a version of, and
   * whose EXIF it has, is the asset's own file all the same: the caller's.
   * @param {object} detail  the asset (commands.assetDetail)
   * @param {object} [options]
   *   withHd(detail) → the asset with its HD preview made (withHdPreview, by default)
   * @returns {Promise<object>} { path, source, error? }: source "original" (the
   *   asset's file), "full-render" (the RAW rendered at full size, cached) or "hd"
   *   (its HD preview: as large as the RAW, or the render failed or the RAW is not
   *   on disk, which `error` says)
   */
  async function editSourceFor(detail, { withHd = withHdPreview } = {}) {
    if (detail?.asset_type === "audio") throw new Error("An audio track has no image to edit.");
    if (detail?.asset_type !== "raw") return { path: detail.image_path, source: "original" };
    const raw = await withHd(detail);
    const hdPath = raw.image_preview_hd_path || raw.preview_hd_path || null;
    // On a drive that is not there: its HD preview, as the editor edits it from then
    // (useRawEditSource).
    if (!(await originals.exists(raw.image_path))) {
      if (hdPath && fs.existsSync(hdPath)) return { path: hdPath, source: "hd", error: "the RAW file is not on disk" };
      throw new Error(`${raw.image_path}: the RAW file is not on disk, and it has no HD preview`);
    }
    const answer = await rawEditSource({
      path: raw.image_path, hdPath,
      width: Number(raw.image_metadata?.width) || 0, height: Number(raw.image_metadata?.height) || 0,
    });
    if (!answer?.path) throw new Error(`${raw.image_path}: the RAW has no picture to edit (no HD preview, no render)`);
    return { path: answer.path, source: answer.full ? "full-render" : "hd", ...(answer.error ? { error: answer.error } : null) };
  }

  return { rawEditSource, editSourceFor };
}

module.exports = { CACHE_GRACE_MS, RAW_RENDER_VERSION, cacheName, createRawEditSource, fullRenderNeeded, pruneCache, readRenderer, rendererOf, writeRenderer };
