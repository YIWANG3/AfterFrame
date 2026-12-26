// The frame's canvas beyond a flat colour: a gradient taken from the photo's
// own colours (the Instagram-story look) and the photo blurred to fill the
// canvas. Also the photo's own rounded corners, drop shadow and inner border.
// All of it is drawn through composeArtboard, on screen, in the file and in
// the template thumbnails, so they can't drift apart.
//
// Sizes: blur, corner radius, shadow and inner border are fractions of the
// CONTENT's short edge (the cropped photo), like the margins, so a preview at
// screen size and the export at full resolution look the same.

import { backgroundMode } from "../doc/canvasCommands";
import { PHOTO_SIDES, innerBorderOf } from "../photoStyle";
import { IN_MEMORY, angledLinearGradient, parseCssColor, scratchCanvas } from "./canvasHelpers";
import { CANVAS_LIMIT, fitFactor, fitsCanvas } from "./canvasLimit";

export const PHOTO_BG_MODES = ["palette", "blur"];
export const DEFAULT_BG_BLUR = 50;
// 100 on the blur slider = a blur radius of 8% of the short edge.
const BLUR_FRACTION_AT_100 = 0.08;
// 100 on the corner slider = a radius of 10% of the short edge.
const RADIUS_FRACTION_AT_100 = 0.1;
// 100 on the inner border slider = a line 5% of the short edge wide.
const INNER_BORDER_FRACTION_AT_100 = 0.05;

/** Is a template's background, `mode` for what it is, made of the photo? Of an artboard's fill
 *  canvasCommands.isOfPhoto says it. */
export function bgUsesPhoto(bg) {
  return PHOTO_BG_MODES.includes(bg?.mode);
}

// ── Colours from the photo ──────────────────────────────────────────────────

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const HUE_BUCKETS = 18;
// A hue's average takes the pixels near a bucket's edge in part, from both sides of it: on
// the edge half, and all or nothing from half of this away (5° of a bucket's 20°). Taken
// whole or not at all, the many pixels of a photo that lie on an edge changed sides where
// the preview and the file differ by one level, and the average jumped. Wider is steadier,
// and moves the colours photos had further.
const SHARED_EDGE = 0.25;

/** The hues in rows y0..y1 of an RGBA buffer `width` wide, strongest first:
 *  saturated, mid-light pixels weigh most, and neighbouring hues count too, so
 *  a hue split across a bucket edge still wins. Each has its bucket `k`, its
 *  `weight` and its average `rgb` (SHARED_EDGE); `average` is the region's plain
 *  average and `count` how many pixels it has. */
function regionHues(data, width, y0, y1) {
  const B = HUE_BUCKETS;
  // `w`: of the pixels in it, which the hues are ranked by. `m`: of those in its average.
  const buckets = Array.from({ length: B }, () => ({ w: 0, m: 0, r: 0, g: 0, b: 0 }));
  const average = (bk, wt, r, g, b) => { bk.m += wt; bk.r += r * wt; bk.g += g * wt; bk.b += b * wt; };
  let ar = 0, ag = 0, ab = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      ar += r; ag += g; ab += b; n++;
      const [h, s, l] = rgbToHsl(r, g, b);
      const wt = s * (1 - Math.abs(l - 0.5) * 1.4);
      if (wt <= 0.02) continue;
      const at = h * B, k = Math.floor(at) % B, into = at - Math.floor(at);
      buckets[k].w += wt;
      const own = Math.min(1, 0.5 + Math.min(into, 1 - into) / SHARED_EDGE);
      average(buckets[k], wt * own, r, g, b);
      if (own < 1) average(buckets[(k + (into < 0.5 ? B - 1 : 1)) % B], wt * (1 - own), r, g, b);
    }
  }
  const hues = [];
  for (let k = 0; k < B; k++) {
    const bk = buckets[k];
    if (!bk.w) continue;
    const weight = bk.w + 0.5 * (buckets[(k + 1) % B].w + buckets[(k + B - 1) % B].w);
    hues.push({ k, weight, rgb: [bk.r / bk.m, bk.g / bk.m, bk.b / bk.m] });
  }
  hues.sort((a, b) => b.weight - a.weight);
  return { hues, average: n ? [ar / n, ag / n, ab / n] : [128, 128, 128], count: n };
}

/** A region's colour: its strongest hue, or its plain average when it is grey. */
function regionColor(region) {
  const best = region.hues[0];
  return best && best.weight >= region.count * 0.03 ? best.rgb : region.average;
}

/** The colour that dominates rows y0..y1 of an RGBA buffer `width` wide: the
 *  strongest hue (saturated, mid-light pixels weigh most), or the plain
 *  average when the region is grey. */
export function dominantColor(data, width, y0, y1) {
  return regionColor(regionHues(data, width, y0, y1));
}

function vividHsl([r, g, b]) {
  const [h, s0, l0] = rgbToHsl(r, g, b);
  const s = s0 < 0.06 ? s0 : Math.min(0.9, s0 * 1.35 + 0.12);
  const l = Math.min(0.68, Math.max(0.32, l0));
  return [h, s, l];
}

/** A dominant colour made a little livelier: more saturation, lightness kept
 *  away from black and white. Greys stay grey. */
export function vividHex(rgb) {
  return hslToHex(...vividHsl(rgb));
}

/** CIE76 colour difference between two sRGB colours (about 2.3 is the
 *  smallest a person notices; two ends below MIN_PALETTE_DELTA read as one
 *  flat colour). */
export function colorDelta(a, b) {
  const lab = ([r, g, bl]) => {
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const [R, G, B] = [lin(r), lin(g), lin(bl)];
    const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
    const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
    const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const MIN_PALETTE_DELTA = 20;
// Two other hues may stand in for the strongest ones only when they are at
// least this far apart (buckets of 20°) and each has this share of its
// region's strongest weight, so a small accent never takes over an end.
const PAIR_MIN_BUCKETS = 3;
const PAIR_MIN_SHARE = 0.35;
// A one-hue photo's two ends: this far apart in lightness.
const LIGHTNESS_SPREAD = 0.22;

const hslToRgb = (h, s, l) => {
  const n = parseInt(hslToHex(h, s, l).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Two hues, one from each region, at least PAIR_MIN_BUCKETS apart, each
 *  strong in its own region; the pair strongest together, or null. */
function distinctPair(top, bottom) {
  const strong = (region) => region.hues.filter((h) => h.weight >= region.hues[0].weight * PAIR_MIN_SHARE);
  const topMax = top.hues[0]?.weight, bottomMax = bottom.hues[0]?.weight;
  if (!topMax || !bottomMax) return null;
  let best = null, bestScore = 0;
  for (const a of strong(top)) {
    for (const b of strong(bottom)) {
      const d = Math.abs(a.k - b.k);
      if (Math.min(d, HUE_BUCKETS - d) < PAIR_MIN_BUCKETS) continue;
      const score = a.weight / topMax + b.weight / bottomMax;
      if (score > bestScore) { bestScore = score; best = [a.rgb, b.rgb]; }
    }
  }
  return best;
}

/** { top, bottom } colours from an N×N RGBA sample of the photo: the
 *  strongest colour of its top 40% and of its bottom 40%. When those two come
 *  out about the same (a framed painting on a wall, a photo that is blue all
 *  over), the ends still differ: two other clearly different colours of the
 *  photo when it has them, else its one colour lighter at one end and darker
 *  at the other, the lighter where the photo is lighter. */
export function paletteFromPixels(data, size) {
  const top = regionHues(data, size, 0, Math.round(size * 0.4));
  const bottom = regionHues(data, size, Math.round(size * 0.6), size);
  let a = regionColor(top), b = regionColor(bottom);
  const close = () => colorDelta(hslToRgb(...vividHsl(a)), hslToRgb(...vividHsl(b))) < MIN_PALETTE_DELTA;
  if (close()) [a, b] = distinctPair(top, bottom) || [a, b];
  const t = vividHsl(a), u = vividHsl(b);
  if (close()) {
    const topLighter = rgbToHsl(...top.average)[2] >= rgbToHsl(...bottom.average)[2];
    const mid = Math.min(0.62, Math.max(0.34, (t[2] + u[2]) / 2));
    t[2] = mid + (topLighter ? 1 : -1) * LIGHTNESS_SPREAD / 2;
    u[2] = mid + (topLighter ? -1 : 1) * LIGHTNESS_SPREAD / 2;
  }
  return { top: hslToHex(...t), bottom: hslToHex(...u) };
}

const paletteCache = new WeakMap(); // source → part (photoPalette's) → palette
// What a photo whose pixels can't be read gets.
const NO_PALETTE = { top: "#888888", bottom: "#444444" };
const PALETTE_SAMPLE = 28;
// Each sample is the average of a block of this many pixels squared, of the
// photo scaled down with smoothing. Scaled straight to the sample without it, a
// canvas reads only a few of a big photo's pixels, others at each size, so on a
// noisy photo the preview and the export came out in different colours.
const PALETTE_BLOCK = 10;

/** An RGBA buffer `size * block` square averaged down to `size` square. */
export function averageBlocks(data, size, block) {
  const out = new Float32Array(size * size * 4);
  const from = size * block;
  for (let i = 0; i < from * from * 4; i++) {
    const x = (i >> 2) % from, y = Math.floor(i / 4 / from);
    out[(Math.floor(y / block) * size + Math.floor(x / block)) * 4 + (i & 3)] += data[i];
  }
  return out.map((sum) => sum / (block * block));
}

// The part of `source` that is the photo: `rect` ({ x, y, width, height }, its px), or all of it.
const partOf = (source, rect = null) => rect ?? ({
  x: 0, y: 0, width: source.naturalWidth || source.width, height: source.naturalHeight || source.height,
});

/** The pixels `source` (its part `rect`, all of it where not given) is judged by:
 *  PALETTE_SAMPLE square of RGBA averages; null when they can't be read. */
function paletteSample(source, rect = null) {
  const r = partOf(source, rect);
  const c = document.createElement("canvas");
  const edge = PALETTE_SAMPLE * PALETTE_BLOCK;
  c.width = edge;
  c.height = edge;
  const x = c.getContext("2d", IN_MEMORY);
  x.imageSmoothingQuality = "high";
  try {
    x.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, edge, edge);
    return averageBlocks(x.getImageData(0, 0, edge, edge).data, PALETTE_SAMPLE, PALETTE_BLOCK);
  } catch {
    return null;
  }
}

const paletteFromSample = (sample) => (sample ? paletteFromPixels(sample, PALETTE_SAMPLE) : NO_PALETTE);

/** The two colours the photo-colour gradient runs between, for `source` (an image
 *  or canvas, cut to the content, or of which `rect` is the content). Cached per source
 *  and part. */
export function photoPalette(source, rect = null) {
  if (!source) return NO_PALETTE;
  let ofSource = paletteCache.get(source);
  if (!ofSource) paletteCache.set(source, (ofSource = new Map()));
  const part = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : "";
  if (!ofSource.has(part)) ofSource.set(part, paletteFromSample(paletteSample(source, rect)));
  return ofSource.get(part);
}

const cutSamples = new WeakMap();
/** The pixels a cut of the photo is judged by (photoPalette's), kept as long as the
 *  cut is: one handed in here is not drawn on again. Null where they can't be read. */
export function paletteSampleOf(cut) {
  if (!cutSamples.has(cut)) cutSamples.set(cut, paletteSample(cut));
  return cutSamples.get(cut);
}

/** The palette of two samples (paletteSampleOf), the photo's without a LUT and with the
 *  whole of it (null: no LUT), mixed at the LUT's `strength` (0..1). */
export function paletteOfSamples(base, graded, strength) {
  return paletteFromSample(base && graded ? base.map((v, i) => v * (1 - strength) + graded[i] * strength) : base);
}

/** photoPalette of a photo under a LUT at `strength` (0..1), from its cut
 *  without the LUT and its cut with the whole of it (null: no LUT): the
 *  samples are mixed instead of the pictures, so a new strength reads no
 *  pixels back. */
export function mixedPalette(baseCut, gradedCut, strength) {
  const base = baseCut ? paletteSampleOf(baseCut) : null;
  const graded = base && gradedCut ? paletteSampleOf(gradedCut) : null;
  return paletteOfSamples(base, graded, strength);
}

/** The photo-colour gradient as a regular gradient (to hand the user an
 *  editable copy of it). */
export function paletteGradient(palette, angle = 180) {
  return { from: palette.top, to: palette.bottom, fromOpacity: 1, toOpacity: 1, angle };
}

// ── The photo, blurred, filling the canvas ─────────────────────────────────

export function bgBlurPx(fill, short) {
  return ((fill?.blur ?? DEFAULT_BG_BLUR) / 100) * BLUR_FRACTION_AT_100 * short;
}

/** Cover W×H with `source` (its part `rect`, all of it where not given) blurred by
 *  blurPx. Blurs a small copy and scales it up, so a big export costs about what the
 *  preview does; the copy carries a margin so the blur never pulls in a transparent edge.
 *  No canvas it makes is past `limit` (canvasLimit.js). */
export function drawBlurredCover(ctx, source, W, H, blurPx, { brightness = 1, saturate = 1, limit = CANVAS_LIMIT, rect = null } = {}) {
  if (!source) return;
  const radius = Math.max(0, blurPx);
  let k = radius > 10 ? 10 / radius : 1;
  let sw = Math.max(4, Math.round(W * k));
  let sh = Math.max(4, Math.round(H * k));
  const m = Math.ceil(radius * k * 3) + 1;
  // With its margin the copy is larger than W×H: of an output about as large as a canvas
  // draws (a save drawn smaller to fit) it would be past the limit, draw nothing, and leave
  // the background black. There it is made smaller; the margin still reaches past the blur.
  const padded = { w: sw + 2 * m, h: sh + 2 * m };
  if (!fitsCanvas(padded, limit)) {
    const f = fitFactor(padded, limit);
    sw = Math.max(1, Math.floor(padded.w * f) - 2 * m);
    sh = Math.max(1, Math.floor(padded.h * f) - 2 * m);
    k = sw / W;
  }
  const big = scratchCanvas(ctx, sw + 2 * m, sh + 2 * m);
  const bx = big.getContext("2d");
  bx.imageSmoothingQuality = "high";
  const r = partOf(source, rect);
  const s = Math.max(big.width / r.width, big.height / r.height);
  bx.drawImage(source, r.x, r.y, r.width, r.height,
    (big.width - r.width * s) / 2, (big.height - r.height * s) / 2, r.width * s, r.height * s);
  const small = scratchCanvas(ctx, sw, sh);
  const sx = small.getContext("2d");
  const filters = [];
  if (radius > 0) filters.push(`blur(${radius * k}px)`);
  if (saturate !== 1) filters.push(`saturate(${saturate})`);
  if (brightness !== 1) filters.push(`brightness(${brightness})`);
  if (filters.length) sx.filter = filters.join(" ");
  sx.drawImage(big, -m, -m);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, W, H);
  ctx.restore();
}

// ── Rounded rect geometry ───────────────────────────────────────────────────

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, rad);
  else ctx.rect(x, y, w, h);
}

// ── The photo's corners, shadow and inner border ─────────────────────────────

export function photoRadiusPx(photoStyle, short) {
  return ((photoStyle?.radius || 0) / 100) * RADIUS_FRACTION_AT_100 * short;
}

/** Canvas shadow for the photo; null when there is none. */
export function photoShadow(photoStyle, short) {
  const k = (photoStyle?.shadow || 0) / 100;
  if (k <= 0) return null;
  return {
    color: `rgba(0,0,0,${(0.2 + 0.45 * k).toFixed(3)})`,
    blur: short * 0.09 * k,
    offsetY: short * 0.025 * k,
  };
}

/**
 * How wide the inner border is on each side, ctx px: its width where the side has it, no
 * wider than the margin there is, and nothing on the others.
 * @param {object} photoStyle  canvas.photo
 * @param {number} short       the photo's short edge
 * @param {object} margins     from the photo to the artboard's edges, { top, right, bottom, left }
 * @returns {object|null} { top, right, bottom, left }; null where no side has any
 */
export function innerBorderPx(photoStyle, short, margins) {
  const { width, sides } = innerBorderOf(photoStyle);
  const most = (Math.min(100, width) / 100) * INNER_BORDER_FRACTION_AT_100 * short;
  if (!(most > 0)) return null;
  const px = Object.fromEntries(PHOTO_SIDES.map((side) => [side, sides.includes(side) ? Math.max(0, Math.min(most, margins[side])) : 0]));
  return PHOTO_SIDES.some((side) => px[side] > 0) ? px : null;
}

/**
 * The photo's rect grown by `grow` on each side ({ top, right, bottom, left }, ctx px; less
 * than nothing takes away), and its corners, clockwise from the top left. As CSS draws a
 * border's: a square corner stays square, and a round one's radius grows by the width at
 * either end of it, so between a side with a line and one without the line runs out along
 * the corner.
 */
export function grownPhoto(rect, radius, { top, right, bottom, left }) {
  const corner = (across, down) => (radius > 0 ? { x: Math.max(0, radius + across), y: Math.max(0, radius + down) } : { x: 0, y: 0 });
  return {
    x: rect.x - left, y: rect.y - top, width: rect.width + left + right, height: rect.height + top + bottom,
    corners: [corner(left, top), corner(right, top), corner(right, bottom), corner(left, bottom)],
  };
}

// The photo's radius, as roundRectPath has it: half the photo at most.
const radiusOn = (rect, photoStyle, short) => Math.max(0, Math.min(photoRadiusPx(photoStyle, short), rect.width / 2, rect.height / 2));

function addGrown(ctx, { x, y, width, height, corners }) {
  if (corners.some((corner) => corner.x > 0) && typeof ctx.roundRect === "function") ctx.roundRect(x, y, width, height, corners);
  else ctx.rect(x, y, width, height);
}

/** Draw the photo's shadow (under where the photo goes): with an inner border (`border`,
 *  innerBorderPx), the shadow of the two together. */
export function drawPhotoShadow(ctx, rect, photoStyle, short, border = null) {
  const sh = photoShadow(photoStyle, short);
  if (!sh) return;
  ctx.save();
  ctx.shadowColor = sh.color;
  ctx.shadowBlur = sh.blur;
  ctx.shadowOffsetY = sh.offsetY;
  ctx.fillStyle = "#000";
  if (border) {
    ctx.beginPath();
    addGrown(ctx, grownPhoto(rect, radiusOn(rect, photoStyle, short), border));
  } else {
    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, photoRadiusPx(photoStyle, short));
  }
  ctx.fill();
  ctx.restore();
}

// How far the inner border goes in under the photo, ctx px. Where the photo's edge is a part
// of a pixel, or its corner is round, the background would show between the two.
const UNDER_PHOTO = 1;

/** Draw the inner border: a line from the photo's edge outward, as wide on each side as
 *  `border` (innerBorderPx) has it. The photo is drawn after it, over its inner edge. */
export function drawInnerBorder(ctx, rect, photoStyle, short, border) {
  if (!border) return;
  const radius = radiusOn(rect, photoStyle, short);
  // A side without a line has no edge under the photo either: it would show through there.
  const under = Object.fromEntries(PHOTO_SIDES.map((side) => [side, border[side] > 0 ? -UNDER_PHOTO : 0]));
  ctx.save();
  ctx.fillStyle = parseCssColor(innerBorderOf(photoStyle).color).hex;
  ctx.beginPath();
  addGrown(ctx, grownPhoto(rect, radius, border));
  addGrown(ctx, grownPhoto(rect, radius, under));
  ctx.fill("evenodd");
  ctx.restore();
}

/** Clip ctx to the photo's (rounded) rect. Caller saves/restores. */
export function clipToPhoto(ctx, rect, photoStyle, short) {
  roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, photoRadiusPx(photoStyle, short));
  ctx.clip();
}

// ── The whole background ────────────────────────────────────────────────────

/**
 * Paint the canvas background into ctx (0,0)-(W,H).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object|null} fill     the artboard's, null for none (white). It has to be said: one
 *   that is undefined is a mistake of who draws, which white would hide
 * @param {object} g
 * @param {number} g.W
 * @param {number} g.H
 * @param {CanvasImageSource} [g.source]   the photo (for photo-based modes),
 *   cut to the content
 * @param {object|null} [g.sourceRect]     the part of `source` that is the content, its
 *   px; all of it where not given
 * @param {number} g.short                 the content's short edge, ctx px
 * @param {object} [g.palette]             the photo's colours ({ top, bottom }),
 *   when the caller has them; sampled from `source` otherwise
 * @param {object} [g.limit]               how large a canvas draws (canvasLimit.js),
 *   Chromium's by default: the blurred photo is worked on none larger
 */
export function drawCanvasBackground(ctx, fill, { W, H, source, sourceRect = null, short, palette, limit }) {
  if (fill === undefined) throw new TypeError("drawCanvasBackground: an artboard is drawn with its fill, or with null for none");
  const mode = backgroundMode(fill);
  if (mode === "palette" && (palette || source)) {
    const p = palette || photoPalette(source, sourceRect);
    ctx.fillStyle = angledLinearGradient(ctx, paletteGradient(p, fill.angle ?? 180), W, H);
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (mode === "blur" && source) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    drawBlurredCover(ctx, source, W, H, bgBlurPx(fill, short), { brightness: 0.94, limit, rect: sourceRect });
    return;
  }
  ctx.fillStyle = mode === "gradient" && fill.gradient
    ? angledLinearGradient(ctx, fill.gradient, W, H, { fromDefault: "#ffffff", toDefault: "#000000" })
    : fill?.color || "#ffffff";
  ctx.fillRect(0, 0, W, H);
}

// ── A text layer's background box ───────────────────────────────────────────

/** Corner radius of a text background box: bgRadius is 0..100 % of half the
 *  short side (100 = a pill), square by default. */
export function textBgRadius(layer, w, h) {
  const pct = layer.bgRadius ?? 0;
  return (Math.max(0, Math.min(100, pct)) / 100) * (Math.min(w, h) / 2);
}
