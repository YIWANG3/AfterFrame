const fs = require("node:fs/promises");
const sharp = require("./sharp");

// One sample in memory. No file is staged in the destination, catalog or a
// preview directory. The renderer decodes the actual candidate as a Blob.
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_PIXELS = 100_000_000;

async function sampleSource(source, pixels, original, result) {
  const file = pixels.sourcePath;
  const { size: bytes } = await fs.stat(source);
  const available = MAX_BYTES - result.data.length;
  if (original.width * original.height > MAX_PIXELS || (await fs.stat(file)).size > available) return null;
  const meta = await sharp(file, { limitInputPixels: false }).metadata();
  const direct = ["jpeg", "png", "webp", "gif", "avif"].includes(meta.format);
  const data = direct ? await fs.readFile(file) : await sharp(file).autoOrient().png().toBuffer();
  if (data.length > available) return null;
  return { ...original, bytes, data, mime: direct ? "image/" + meta.format : "image/png" };
}

// A change of destination alone never affects the pixels or the byte count.
function previewKey({ source, version, format, background, size, compression, metadata }, gps, catalog, owner) {
  return JSON.stringify([catalog, owner, source, version, format, format === "jpeg" && background, size, compression, metadata, gps]);
}

module.exports = { sampleSource, previewKey };
