// Makes the LUTs the app ships with (features/lut/builtIn/list.mjs), each from a formula of ours
// over encoded sRGB. Writes only those that have no file yet: one that shipped never changes.
//   node scripts/make-built-in-luts.mjs   (from apps/desktop)
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { BUILT_IN_LUTS, BUILT_IN_SIZE } from "../features/lut/builtIn/list.mjs";
import { film } from "./lib/film-look.mjs";

const clamp = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const gray = (y) => [y, y, y];
const sat = (c, k) => { const y = luma(c); return c.map((v) => lerp(y, v, k)); };
// More contrast about the middle; below 0, less.
const curve = (v, k) => lerp(v, v * v * (3 - 2 * v), k);
// Lighter or darker in the middle, black and white where they are.
const lift = (v, k) => v + k * 4 * v * (1 - v) * (1 - 0.5 * v);
// Black and white brought in: `lo` is what black becomes, `hi` white.
const matte = (v, lo, hi) => lo + v * (hi - lo);
// A colour added to the shadows, and one to the light.
const tone = (c, shadow, light) => {
  const y = clamp(luma(c));
  return c.map((v, i) => v + shadow[i] * (1 - y) ** 2 + light[i] * y ** 1.5);
};
// How much a colour is of a hue (degrees), 0 to 1: nothing for a gray, falling off smoothly to
// `width` degrees away, so that what it steers has no edge in a sky or on a cheek.
const ofHue = ([r, g, b], hue, width) => {
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (!chroma) return 0;
  const at = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI;
  const away = Math.abs(((at - hue + 540) % 360) - 180) / width;
  return away >= 1 ? 0 : (1 - (1 - Math.min(1, chroma * 2.5)) ** 2) * (0.5 + 0.5 * Math.cos(Math.PI * away));
};

export const LOOKS = {
  // Four of those in the site's film (site/scripts/film/luts.mjs), by the same formulas.
  "Violet Dusk": (c) => tone(sat(c, 0.95).map((v) => curve(v, 0.2)), [0.05, -0.02, 0.1], [0.06, -0.03, 0.02]),
  "Teal Orange": (c) => tone(sat(c, 1.12).map((v) => curve(v, 0.35)), [-0.05, 0.025, 0.06], [0.1, 0.02, -0.09]),
  "Warm Print": (c) => tone(sat(c, 0.82).map((v) => 0.055 + v * 0.91), [0.03, 0.005, -0.005], [0.07, 0.015, -0.1]),
  Mono: (c) => gray(curve(clamp(0.4 * c[0] + 0.45 * c[1] + 0.15 * c[2]), 0.55)),

  Silver: (c) => tone(sat(c, 0.42).map((v) => curve(v, 0.6)), [-0.012, 0, 0.016], [0.012, 0.004, -0.012]),
  "Clear Air": (c) => tone(sat(c, 0.9).map((v) => matte(lift(v, 0.1), 0.035, 0.985)), [-0.02, 0.012, 0.028], [-0.012, 0.006, 0.01]),
  "Soft Portrait": (c) => {
    const calm = sat(c, 0.94 - 0.22 * ofHue(c, 105, 70));
    return tone(calm.map((v) => matte(lift(v, 0.055), 0.03, 0.985)), [0.018, 0, 0.012], [0.02, 0.002, -0.012]);
  },
  "Bold Mono": (c) => gray(curve(clamp(0.72 * c[0] + 0.3 * c[1] - 0.02 * c[2]), 0.7)),

  "Rich Negative": film({
    turns: { green: 22, blue: 14, red: 8 }, dye: 0.36, skin: 0.25, sat: 1.04, contrast: 1.12, pivot: 0.36,
    light: [0.05, 0.02, -0.02], shadow: [-0.045, 0.012, 0.02], glow: [0.02, 0, -0.025],
    black: [0.036, 0.056, 0.06], white: [0.985, 0.968, 0.945],
  }),
  "Vivid Slide": film({
    turns: { green: 16, blue: 4, red: 6 }, dye: 0.56, skin: 0.05, sat: 1.04, contrast: 1.34, pivot: 0.42,
    light: [0, 0, 0], shadow: [0, 0, 0.012], glow: [0.01, 0, -0.004],
    black: [0.012, 0.014, 0.02], white: [0.99, 0.983, 0.975],
  }),
  Honey: film({
    turns: { green: 34, blue: 0, red: 14 }, dye: 0.4, skin: 0.2, sat: 0.92, contrast: 1.16, pivot: 0.4,
    light: [0.22, -0.02, -0.24], shadow: [0.02, 0, 0], glow: [0.03, -0.005, -0.05],
    black: [0.056, 0.036, 0.026], white: [0.99, 0.935, 0.84],
  }),
  "Tungsten Night": film({
    turns: { green: 6, blue: 20, red: 14 }, dye: 0.4, skin: 0.3, sat: 1.0, contrast: 1.2, pivot: 0.42,
    light: [-0.16, 0.05, 0.22], shadow: [-0.04, 0.014, 0.036], glow: [0.04, 0.01, -0.03],
    black: [0.02, 0.036, 0.062], white: [0.968, 0.98, 0.982],
  }),
  "Cinema Print": film({
    turns: { green: 30, blue: 24, red: 12 }, dye: 0.5, skin: 0.3, sat: 0.84, contrast: 1.4, pivot: 0.62,
    light: [0.02, 0, -0.06], shadow: [-0.03, 0.015, 0.008], glow: [0.025, 0, -0.022],
    black: [0.018, 0.026, 0.026], white: [0.925, 0.895, 0.85],
  }),
  "Old Album": film({
    turns: { green: 30, blue: 10, red: 6 }, dye: 0.34, skin: 0.3, sat: 1.0, contrast: 1.12, pivot: 0.4,
    light: [0.14, -0.04, -0.1], shadow: [0.02, -0.012, 0.012], glow: [0.025, 0, -0.03],
    black: [0.105, 0.078, 0.086], white: [0.975, 0.93, 0.855],
  }),
};

export function cubeOf(name, look, size = BUILT_IN_SIZE) {
  const rows = [`TITLE "${name}"`, `LUT_3D_SIZE ${size}`];
  const at = (i) => i / (size - 1);
  for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) {
    rows.push(look([at(r), at(g), at(b)]).map((v) => clamp(v).toFixed(5)).join(" "));
  }
  return `${rows.join("\n")}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { name, slug } of BUILT_IN_LUTS) {
    const file = new URL(`../features/lut/builtIn/${slug}.cube.br`, import.meta.url);
    if (!fs.existsSync(file)) fs.writeFileSync(file, brotliCompressSync(cubeOf(name, LOOKS[name])));
  }
}
