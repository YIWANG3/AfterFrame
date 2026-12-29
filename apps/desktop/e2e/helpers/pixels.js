// A saved file's pixels, read and compared, for the specs that hold a save to what it
// must be (159-save-document). Every pixel is RGBA: a file with no alpha reads as opaque.

const sharp = require("sharp");

/** The file (or the buffer of one) as { data, width, height }, 4 bytes a pixel. */
async function readRaw(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** [r, g, b, a] at (x, y). */
function pixelAt({ data, width }, x, y) {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

// Each pair of pixels of `a` and `b`, with b read (dx, dy) further on, over the region of
// `a` both have: `visit(pa, pb)` with each one's byte offset.
function overlap(a, b, dx, dy, visit) {
  const x0 = Math.max(0, -dx);
  const y0 = Math.max(0, -dy);
  const x1 = Math.min(a.width, b.width - dx);
  const y1 = Math.min(a.height, b.height - dy);
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      visit((y * a.width + x) * 4, ((y + dy) * b.width + x + dx) * 4);
      n += 1;
    }
  }
  return n;
}

/**
 * How far apart two pictures are where they overlap, `b` read (dx, dy) further on than
 * `a`: the mean of every channel's difference (`alpha`: of the alpha too, else RGB only),
 * the largest, and the region of `a` it is within, [left, top, right, bottom] in its px, or
 * null: they are the same. Null when they do not overlap.
 */
function difference(a, b, { dx = 0, dy = 0, alpha = false } = {}) {
  const channels = alpha ? 4 : 3;
  let sum = 0;
  let max = 0;
  let within = null;
  const n = overlap(a, b, dx, dy, (pa, pb) => {
    const before = sum;
    for (let c = 0; c < channels; c++) {
      const d = Math.abs(a.data[pa + c] - b.data[pb + c]);
      sum += d;
      if (d > max) max = d;
    }
    if (sum === before) return;
    const x = (pa / 4) % a.width;
    const y = Math.floor(pa / 4 / a.width);
    const [left, top, right, bottom] = within ?? [x, y, x, y];
    within = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
  });
  return n ? { mean: sum / (n * channels), max, within, pixels: n } : null;
}

/** The mean difference (RGB) of the two at the offset, of those up to `reach` px each way,
 *  where it is least: { dx, dy, mean }. */
function bestOffset(a, b, reach = 2) {
  let best = null;
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const diff = difference(a, b, { dx, dy });
      if (diff && (!best || diff.mean < best.mean)) best = { dx, dy, mean: diff.mean };
    }
  }
  return best;
}

/**
 * Where a mark of a colour is: the centroid of the pixels within `tolerance` of `rgb` on
 * every channel (and opaque), with how many there are. Null when there are none.
 */
function markCentroid(raw, rgb, tolerance = 40) {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      const i = (y * raw.width + x) * 4;
      if (raw.data[i + 3] < 128) continue;
      if (rgb.every((v, c) => Math.abs(raw.data[i + c] - v) <= tolerance)) {
        sx += x;
        sy += y;
        n += 1;
      }
    }
  }
  return n ? { x: sx / n, y: sy / n, count: n } : null;
}

/** The alpha of a column of pixels, top to bottom (a negative `x` counts from the right). */
function columnAlpha(raw, x) {
  const at = x < 0 ? raw.width + x : x;
  return Array.from({ length: raw.height }, (_, y) => raw.data[(y * raw.width + at) * 4 + 3]);
}

/** The alpha of a row of pixels, left to right (a negative `y` counts from the bottom). */
function rowAlpha(raw, y) {
  const at = y < 0 ? raw.height + y : y;
  return Array.from({ length: raw.width }, (_, x) => raw.data[(at * raw.width + x) * 4 + 3]);
}

/** The pixels of a rect, as a picture of its own. */
function crop(raw, { x, y, w, h }) {
  const data = Buffer.alloc(w * h * 4);
  for (let row = 0; row < h; row++) {
    raw.data.copy(data, row * w * 4, ((y + row) * raw.width + x) * 4, ((y + row) * raw.width + x + w) * 4);
  }
  return { data, width: w, height: h };
}

/**
 * How far apart two pictures are where either has ink: over `area` of `a` ({ x, y, w, h },
 * its px), `b` read (dx, dy) further on, the mean of the largest channel's difference (RGB)
 * over the pixels where either is more than 4 off `ground` (a grey) on a channel. Pixels
 * outside either picture are left out; Infinity where neither has ink.
 */
function inkApart(a, b, { area, ground, dx = 0, dy = 0 }) {
  let sum = 0;
  let inked = 0;
  for (let y = Math.max(0, area.y); y < Math.min(a.height, area.y + area.h); y++) {
    for (let x = Math.max(0, area.x); x < Math.min(a.width, area.x + area.w); x++) {
      const [bx, by] = [x + dx, y + dy];
      if (bx < 0 || by < 0 || bx >= b.width || by >= b.height) continue;
      const [i, j] = [(y * a.width + x) * 4, (by * b.width + bx) * 4];
      let diff = 0;
      let ink = 0;
      for (let c = 0; c < 3; c++) {
        diff = Math.max(diff, Math.abs(a.data[i + c] - b.data[j + c]));
        ink = Math.max(ink, Math.abs(a.data[i + c] - ground), Math.abs(b.data[j + c] - ground));
      }
      if (ink <= 4) continue;
      inked += 1;
      sum += diff;
    }
  }
  return inked ? sum / inked : Infinity;
}

/** Each channel's mean over a rect: [r, g, b, a]. */
function meanOf(raw, rect = { x: 0, y: 0, w: raw.width, h: raw.height }) {
  const sums = [0, 0, 0, 0];
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = (y * raw.width + x) * 4;
      for (let c = 0; c < 4; c++) sums[c] += raw.data[i + c];
    }
  }
  return sums.map((s) => s / (rect.w * rect.h));
}

/** A depth field of a test's own (131-depth-follows-geometry's), `size` px square: its right
 *  half near, its left far. A PNG's data URL, for the test api's loadTestDepth. */
async function nearOnTheRight(size = 64) {
  const px = Buffer.alloc(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px[y * size + x] = x >= size / 2 ? 255 : 0;
  const png = await sharp(px, { raw: { width: size, height: size, channels: 1 } }).toColourspace("srgb").png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

module.exports = { readRaw, pixelAt, difference, bestOffset, markCentroid, columnAlpha, rowAlpha, crop, inkApart, meanOf, nearOnTheRight };
