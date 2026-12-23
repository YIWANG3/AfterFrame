// The stage's picture of the photo held to the file a save writes (e2e/173 and the specs
// R4 rewrote): the editor's own drawing of it, renderPreviewAt, decoded here, against the
// file resized to the same size. Pictures are RGBA, 4 bytes a pixel, as helpers/pixels.js
// reads them. The photos are made here, in a spec's own folder, of low-frequency patterns
// only (blocks, gradients, discs), none in e2e/fixtures.

const sharp = require("sharp");
const { meanDiff, markCentroids } = require("./slices");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

// Four discs in colours the blocks never come near, at fixed fractions of the photo as it
// is stored: where each lands on a picture says how the photo was turned to get there.
const DISCS = [
  { at: [0.22, 0.26], rgb: [255, 0, 255] },
  { at: [0.74, 0.3], rgb: [0, 255, 255] },
  { at: [0.3, 0.72], rgb: [255, 255, 0] },
  { at: [0.7, 0.68], rgb: [255, 255, 255] },
];
// `edge`'s stripes: black and white, this many px each, over the middle half of the photo
// across and the middle fifth down.
const EDGE_STRIPE = 16;
const EDGE_BAND = { x0: 0.25, x1: 0.75, y0: 0.4, y1: 0.6 };
const inEdgeBand = (x, y, width, height) => x >= EDGE_BAND.x0 * width && x < EDGE_BAND.x1 * width && y >= EDGE_BAND.y0 * height && y < EDGE_BAND.y1 * height;

/**
 * A photo of soft colour fields (blocks a third of the photo across, blended into each
 * other: nothing finer, so that two good ways of resampling it barely differ) with four
 * discs on it (DISCS), as stored: `orientation`, on a JPEG, is an EXIF tag that turns
 * how it is shown, written as e2e/07-depth writes one. `edge`: with black and white
 * stripes of hard edges in its middle (EDGE_BAND), what a picture drawn soft loses
 * (173's 11d); off by default, the photo of the other tests as it was.
 */
async function writeBlocks(file, { width, height, orientation = null, format = "jpeg", edge = false }) {
  const buf = Buffer.alloc(width * height * 3);
  const radius = Math.min(width, height) * 0.06;
  const discs = DISCS.map(({ at: [fx, fy], rgb }) => ({ cx: fx * width, cy: fy * height, rgb }));
  const wave = (v, period) => Math.sin((2 * Math.PI * v) / period);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (edge && inEdgeBand(x, y, width, height)) {
        buf.fill(Math.floor(x / EDGE_STRIPE) % 2 ? 240 : 16, i, i + 3);
        continue;
      }
      // Every channel within 68 to 188: far from the discs' colours.
      const field = [
        128 + 60 * wave(x, width / 1.5),
        128 + 60 * wave(y, height / 1.25),
        128 + 50 * wave(x + y, (width + height) / 2),
      ];
      // A disc's edge a pixel wide, as much of it as covers the pixel.
      let cover = 0;
      let rgb = null;
      for (const disc of discs) {
        const inside = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - disc.cx, y + 0.5 - disc.cy)));
        if (inside > cover) [cover, rgb] = [inside, disc.rgb];
      }
      for (let c = 0; c < 3; c++) buf[i + c] = Math.round(rgb ? rgb[c] * cover + field[c] * (1 - cover) : field[c]);
    }
  }
  const image = sharp(buf, { raw: { width, height, channels: 3 } });
  if (format === "png") {
    if (orientation) throw new Error("writeBlocks: an orientation tag is written on a JPEG");
    await image.png().toFile(file);
    return;
  }
  if (format !== "jpeg") throw new Error(`writeBlocks: format is "png" or "jpeg", not ${JSON.stringify(format)}`);
  await (orientation ? image.withMetadata({ orientation }) : image).jpeg({ quality: 95 }).toFile(file);
}

/** The discs of writeBlocks, for markCentroids: { rgb } each. */
const blockMarks = () => DISCS.map(({ rgb }) => ({ rgb }));

/**
 * A PNG part transparent: its alpha goes from 0 on the left to 255 on the right, its hue
 * round the colour wheel from top to bottom.
 */
async function writeTranslucent(file, { width = 1200, height = 800 } = {}) {
  const buf = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const hue = (y / height) * 6;
    const k = (n) => {
      const t = (n + hue) % 6;
      return 1 - Math.max(0, Math.min(t, 4 - t, 1));
    };
    const rgb = [k(5), k(3), k(1)].map((v) => Math.round(40 + 180 * v));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      buf.set(rgb, i);
      buf[i + 3] = Math.round((255 * x) / (width - 1));
    }
  }
  await sharp(buf, { raw: { width, height, channels: 4 } }).png().toFile(file);
}

/** A PNG of a gradient, opaque: red across, green down, blue a constant. */
async function writeGradient(file, { width = 1600, height = 1000 } = {}) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      buf[i] = Math.round(30 + (200 * x) / width);
      buf[i + 1] = Math.round(30 + (200 * y) / height);
      buf[i + 2] = 110;
    }
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

/**
 * The stage's picture of the photo as the editor draws it again (the test api's
 * renderPreviewAt: `scale` of the artboard's own pixels, `opts` { tier, raw }), as
 * { data, width, height }.
 */
async function previewRaw(window, scale, opts = {}) {
  const { width, height, png } = await window.evaluate(
    ([s, o]) => window.__afterframeTest.renderPreviewAt(s, o), [scale, opts],
  );
  const { data, info } = await sharp(Buffer.from(png, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height) {
    throw new Error(`previewRaw: the PNG is ${info.width} × ${info.height}, the backdoor said ${width} × ${height}`);
  }
  return { data, width, height };
}

/** A file (or the buffer of one) resized to w × h with lanczos3, as { data, width, height }. */
async function fileRaw(file, w, h) {
  const { data, info } = await sharp(file).ensureAlpha().resize(w, h, { fit: "fill", kernel: "lanczos3" })
    .raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** A picture { data, width, height } resized to w × h, as fileRaw resizes. */
async function resizedRaw(raw, w, h) {
  return fileRaw(await sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).png().toBuffer(), w, h);
}

/**
 * Two pictures of one size compared cell by cell (`cell` px a side): each cell's mean
 * difference (RGB, of 255), and of those the mean and the largest: { mean, max }.
 */
function gridDiff(a, b, cell = 24) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`gridDiff: ${a.width}×${a.height} against ${b.width}×${b.height}`);
  }
  const means = [];
  for (let top = 0; top < a.height; top += cell) {
    for (let left = 0; left < a.width; left += cell) {
      const w = Math.min(cell, a.width - left);
      const h = Math.min(cell, a.height - top);
      let sum = 0;
      for (let y = top; y < top + h; y++) {
        for (let x = left; x < left + w; x++) {
          const i = (y * a.width + x) * 4;
          for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
        }
      }
      means.push(sum / (w * h * 3));
    }
  }
  return { mean: means.reduce((s, m) => s + m, 0) / means.length, max: Math.max(...means) };
}

/** How sharp a picture is: the RMS of its Laplacian, on its grey, inside a border of a pixel. */
function laplacianRms({ data, width, height }) {
  const grey = (x, y) => {
    const i = (y * width + x) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  let sum = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const l = grey(x - 1, y) + grey(x + 1, y) + grey(x, y - 1) + grey(x, y + 1) - 4 * grey(x, y);
      sum += l * l;
      n += 1;
    }
  }
  return Math.sqrt(sum / n);
}

/** Where each disc is on two pictures, as fractions of each: the largest distance apart.
 *  A disc the crop left out of both is left out; one on a picture alone is an error. */
function discShift(a, b, marks = blockMarks()) {
  const [on, onB] = [markCentroids(a, marks), markCentroids(b, marks)];
  let most = 0;
  for (const [i, at] of on.entries()) {
    const there = onB[i];
    if (!at && !there) continue;
    if (!at || !there) throw new Error(`discShift: disc ${i} is on one of the pictures alone`);
    most = Math.max(most, Math.hypot(at.x / a.width - there.x / b.width, at.y / a.height - there.y / b.height));
  }
  return most;
}

/** A colour composed over an opaque backdrop: [r, g, b, a] over [r, g, b] → [r, g, b]. */
function over([r, g, b, a], backdrop) {
  const k = a / 255;
  return [r, g, b].map((v, c) => v * k + backdrop[c] * (1 - k));
}

module.exports = {
  DISCS, writeBlocks, blockMarks, writeTranslucent, writeGradient, previewRaw, fileRaw, resizedRaw,
  gridDiff, laplacianRms, discShift, over, meanDiff, markCentroids, EDGE_BAND,
};
