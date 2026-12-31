// How a photo looks on paper (docs/soft-proof-design.md): what the lightbox
// draws a soft proof with.
//
// A paper is a table, SIZE³ RGBA points, Display P3 in and out, red varying
// fastest. The fourth channel is how far the paper is from the colour asked
// for (Delta E × DISTANCE_SCALE). A printer's profile is made into one by the
// sidecar (proofing.py); the presets below are made here, so the web build,
// which has no sidecar, has them too.

import { applyLut, prepareLut } from "./lutKernel.mjs";

const SIZE = 33;
const DISTANCE_SCALE = 10;

// The warning: from this far off (Delta E) it fades in, and by the second it
// is all there. Over the picture as it prints, in Display P3.
const WARNS_FROM = 4.5, WARNS_BY = 5.5;
const WARNING = [1, 0.15, 0.15];
// Black and white, as CSS grayscale(1) has it.
const LUMA = [0.2126, 0.7152, 0.0722];

// Two numbers a paper: how white it is (Lab) and how black ink gets on it
// (L*). Gloss's white is that of the HP photo papers measured; the inks are
// densities usual for each kind (2.4, 1.65, 1.6). None of them says which
// colours a paper can print, so a preset has no warning.
export const PRESETS = {
  glossy: { paper: [96, 0, -3], ink: 4 },
  matte: { paper: [95, 1, -3], ink: 17 },
  fineArt: { paper: [96, 0, 3], ink: 18 },
};

// Display P3 to CIE XYZ under D50, as the sidecar's profile has it.
const TO_XYZ = [[0.51512, 0.29198, 0.1571], [0.2412, 0.69225, 0.06657], [-0.00105, 0.04189, 0.78407]];
const D50 = [0.9642, 1, 0.8249];
const TO_P3 = inverse(TO_XYZ);

function inverse([[a, b, c], [d, e, f], [g, h, i]]) {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ].map((row) => row.map((value) => value / det));
}
const times = (matrix, [x, y, z]) => matrix.map(([a, b, c]) => a * x + b * y + c * z);
const decoded = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);

function xyzOf([l, a, b]) {
  const y = (l + 16) / 116;
  return [y + a / 500, y, y - b / 200].map((f, i) => D50[i] * (f > 6 / 29 ? f ** 3 : (f - 4 / 29) * 3 * (6 / 29) ** 2));
}

const made = new Map();

/** A preset's table: printed = ink + (paper − ink) × asked, in light. */
export function presetTable(name) {
  if (made.has(name)) return made.get(name);
  const { paper, ink } = PRESETS[name];
  const white = xyzOf(paper), black = xyzOf([ink, 0, 0]);
  const table = new Uint8Array(SIZE ** 3 * 4);
  let at = 0;
  for (let b = 0; b < SIZE; b++) {
    for (let g = 0; g < SIZE; g++) {
      for (let r = 0; r < SIZE; r++) {
        // The points are whole eight-bit values, as the sidecar's are.
        const asked = times(TO_XYZ, [r, g, b].map((v) => decoded(Math.round((v / (SIZE - 1)) * 255) / 255)));
        const printed = times(TO_P3, asked.map((v, i) => black[i] + (white[i] - black[i]) * (v / D50[i])));
        for (const value of printed) table[at++] = byte(encoded(Math.max(0, value)));
        at++;
      }
    }
  }
  const result = { size: SIZE, table };
  made.set(name, result);
  return result;
}

/** What the paper itself looks like: [r, g, b] in Display P3, 0..1. */
export function paperWhite({ table }) {
  return [...table.subarray(table.length - 4, table.length - 1)].map((v) => v / 255);
}

// A look is { size, table, warn, gray, original }: a paper's table; whether
// what it can't print is marked; whether the photo is seen in black and
// white; and whether the photo is shown as it is, off the paper, meanwhile.

/** The end of a fragment shader: `stored(v)` is the photo, the sampler is `s`. */
export const LOOK_WGSL = `
@group(0) @binding(3) var<uniform> look: vec4f;   // the table's points, on the paper, warned, black and white
@group(0) @binding(4) var paper: texture_3d<f32>;
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let photo = stored(v).rgb;
  let asked = mix(photo, vec3f(dot(photo, vec3f(${LUMA.join(", ")}))), look.w);
  let printed = textureSampleLevel(paper, s, (asked * (look.x - 1.0) + 0.5) / look.x, 0.0);
  let warned = smoothstep(${WARNS_FROM}, ${WARNS_BY}, printed.a * ${(255 / DISTANCE_SCALE).toFixed(1)}) * look.z;
  return vec4f(mix(mix(asked, printed.rgb, look.y), vec3f(${WARNING.map((v) => v.toFixed(2)).join(", ")}), warned), 1.0);
}`;
export const lookUniform = ({ size, warn, gray, original }) => new Float32Array([size, original ? 0 : 1, warn && !original ? 1 : 0, gray ? 1 : 0]);

// The table as two the LUT kernel takes: the colours, and the distance.
const prepared = new WeakMap();
function lutsOf({ size, table }) {
  if (!prepared.has(table)) {
    const colours = new Float32Array(size ** 3 * 3), distances = new Float32Array(size ** 3 * 3);
    for (let i = 0; i < size ** 3; i++) {
      for (let c = 0; c < 3; c++) {
        colours[i * 3 + c] = table[i * 4 + c] / 255;
        distances[i * 3 + c] = table[i * 4 + 3] / 255;
      }
    }
    prepared.set(table, { colours: prepareLut({ size, table: colours }), distances: prepareLut({ size, table: distances }) });
  }
  return prepared.get(table);
}

/** The same without a GPU, on Display P3 pixels (RGBA, 0..255) in place. */
export function proofPixels(pixels, look) {
  if (look.gray) {
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = LUMA[0] * pixels[i] + LUMA[1] * pixels[i + 1] + LUMA[2] * pixels[i + 2];
    }
  }
  if (look.original) return pixels;
  const { colours, distances } = lutsOf(look);
  const off = look.warn ? applyLut(new Uint8ClampedArray(pixels), distances) : null;
  applyLut(pixels, colours);
  if (!off) return pixels;
  for (let i = 0; i < pixels.length; i += 4) {
    const over = Math.min(1, Math.max(0, (off[i] / DISTANCE_SCALE - WARNS_FROM) / (WARNS_BY - WARNS_FROM)));
    if (!over) continue;
    const mixed = over * over * (3 - 2 * over);   // smoothstep
    for (let c = 0; c < 3; c++) pixels[i + c] += (WARNING[c] * 255 - pixels[i + c]) * mixed;
  }
  return pixels;
}
