const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const { cacheName } = require("./rawEditSource");
const originals = require("./media/originalFiles");

// One speculative crop at a time. Never queue old viewports, write previews to
// disk or hand this result to the editor. The full render still owns the cache.
function createRawZoomRegion({ platform, nativeBin, commands, getUserDataPath, run = promisify(execFile) }) {
  let active = null;
  return async function region(options) {
    if (options?.cancel) {
      if (active?.id === options.cancel) active.controller.abort();
      return null;
    }
    if (active || platform !== "darwin" || !options?.assetId) return null;
    const { assetId, width, height, x, y, w, h } = options;
    const numbers = [width, height, x, y, w, h];
    if (!numbers.every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 100000)
        || !w || !h || x + w > width || y + h > height || w * h > 12_000_000) return null;
    const controller = new AbortController();
    active = { id: options.requestId, controller };
    try {
      // Resolve by ID, never trust a renderer-supplied file path.
      const item = await commands.assetDetail({ assetId, catalogSource: true });
      if (item?.asset_type !== "raw" || item.image_path !== options.path) return null;
      const source = item.image_path;
      const stat = await originals.statOrNull(source);
      if (!stat || controller.signal.aborted || fs.existsSync(path.join(getUserDataPath(), "raw-edit-cache", cacheName(source, stat)))) return null;
      const { stdout } = await run(path.join(nativeBin, "image-features"),
        ["--raw-region", source, ...numbers.map(String)], { signal: controller.signal, encoding: "buffer", timeout: 3000, maxBuffer: 16 * 1024 * 1024 });
      if (stdout[0] !== 0xff || stdout[1] !== 0xd8) return null;
      return "data:image/jpeg;base64," + stdout.toString("base64");
    } catch {
      return null; // Unsupported camera, disconnected drive or missing helper.
    } finally {
      active = null;
    }
  };
}

module.exports = { createRawZoomRegion };
