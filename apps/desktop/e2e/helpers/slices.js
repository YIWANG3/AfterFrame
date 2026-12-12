// The split tool's panels, read back and held to what they must be: put side by side
// they are the very block of the artboard that Save As writes (e2e/164-split-artboard).
// Pictures are RGBA, 4 bytes a pixel, as helpers/pixels.js reads them, so its
// difference and markCentroid work on them too. The photos the specs split are made
// here, in the spec's own folder, none in e2e/fixtures.

const sharp = require("sharp");
const { expect } = require("@playwright/test");
const { readRaw, difference, markCentroid } = require("./pixels");

// libvips keeps a file it has read open: on Windows the app then cannot write that
// name again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

/** The files left to right, as one picture { data, width, height }. All are as high. */
async function stitch(paths) {
  const parts = await Promise.all(paths.map((file) => readRaw(file)));
  const height = parts[0].height;
  for (const [i, part] of parts.entries()) {
    if (part.height !== height) throw new Error(`stitch: ${paths[i]} is ${part.height} px high, the first ${height}`);
  }
  const width = parts.reduce((sum, part) => sum + part.width, 0);
  const data = Buffer.alloc(width * height * 4);
  let left = 0;
  for (const part of parts) {
    for (let y = 0; y < height; y++) {
      part.data.copy(data, (y * width + left) * 4, y * part.width * 4, (y + 1) * part.width * 4);
    }
    left += part.width;
  }
  return { data, width, height };
}

/** Whether two pictures are the same size and the same in every byte. */
function sameRaster(a, b) {
  return a.width === b.width && a.height === b.height && a.data.equals(b.data);
}

/** The mean difference of two pictures of one size (RGB, of 255). */
function meanDiff(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`meanDiff: ${a.width}×${a.height} against ${b.width}×${b.height}`);
  }
  return difference(a, b).mean;
}

/** Where each mark ({ rgb }) is on the picture: markCentroid's { x, y, count }, or null. */
function markCentroids(raster, marks) {
  return marks.map(({ rgb }) => markCentroid(raster, rgb));
}

/** A block of a file, { left, top, width, height } in its pixels, as a picture. */
async function windowOf(file, rect) {
  const { data, info } = await sharp(file).ensureAlpha().extract(rect).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** The block a row of panels covers, side by side: { left, top, width, height }. */
function spanOf(windows) {
  const first = windows[0];
  const last = windows[windows.length - 1];
  return { left: first.left, top: first.top, width: last.left + last.width - first.left, height: first.height };
}

// Ten colours far apart, for the stripes.
const STRIPES = [
  [230, 40, 40], [40, 160, 60], [40, 70, 220], [240, 200, 30], [160, 40, 200],
  [30, 200, 210], [250, 130, 20], [110, 110, 110], [250, 250, 250], [20, 20, 20],
];

function encode(image, format, orientation) {
  if (format === "png") {
    if (orientation) throw new Error("writeStriped: an orientation tag is written on a JPEG");
    return image.png();
  }
  if (format !== "jpeg") throw new Error(`writeStriped: format is "png" or "jpeg", not ${JSON.stringify(format)}`);
  return (orientation ? image.withMetadata({ orientation }) : image).jpeg({ quality: 95 });
}

/**
 * A photo of upright stripes, a colour every 100 px, as stored (an `orientation` tag,
 * on a JPEG, turns how it is shown, as e2e/07-depth writes one).
 */
async function writeStriped(file, { width, height, orientation = null, format = "png" }) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) buf.set(STRIPES[Math.floor(x / 100) % STRIPES.length], (y * width + x) * 3);
  }
  await encode(sharp(buf, { raw: { width, height, channels: 3 } }), format, orientation).toFile(file);
}

/**
 * A PNG of smooth waves a few dozen px long (e2e/107-straighten-save), with `marks`
 * ({ at: [x, y], rgb }, 12 px squares in colours the waves never come near): a shift
 * of a pixel changes every pixel, while two ways of resampling barely differ.
 */
async function writeWaves(file, { width, height, marks = [] }) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      buf[i] = Math.round(128 + 45 * Math.sin((2 * Math.PI * x) / 47) + 45 * Math.sin((2 * Math.PI * y) / 31));
      buf[i + 1] = Math.round(128 + 80 * Math.sin((2 * Math.PI * (x + y)) / 83));
      buf[i + 2] = Math.round(60 + (x / width) * 120);
    }
  }
  for (const { at: [cx, cy], rgb } of marks) {
    for (let y = cy - 6; y < cy + 6; y++) {
      for (let x = cx - 6; x < cx + 6; x++) buf.set(rgb, (y * width + x) * 3);
    }
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

/** A photo made for a spec, in the catalog, so the editor can open it and its panels join it. */
async function registerPhoto(window, file) {
  await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(
    () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), file),
    { timeout: 20_000 },
  ).toBeTruthy();
}

module.exports = {
  stitch, sameRaster, meanDiff, markCentroids, windowOf, spanOf, writeStriped, writeWaves, registerPhoto,
};
