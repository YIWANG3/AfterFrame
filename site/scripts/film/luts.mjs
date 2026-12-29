// The LUT scene's pictures: one photo as it is and through LUTs, graded by the
// app's own reader and kernel (docs/assets/film/lut*.webp). The LUTs are made here (the app ships none).
//   node site/scripts/film/luts.mjs <photo.jpg> [out dir]   (needs apps/desktop's dependencies)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { parseCube } from '../../../apps/desktop/shared/cubeLut.mjs';
import { prepareLut, applyLut } from '../../../apps/desktop/features/lut/renderer/lut/lutKernel.js';

const APP = fileURLToPath(new URL('../../../apps/desktop/', import.meta.url));
const sharp = createRequire(process.env.APP_MODULES || `${APP}package.json`)('sharp');
const [photo = `${APP}web-photos/B0021899.jpg`, out = fileURLToPath(new URL('../../../docs/assets/film/', import.meta.url))] = process.argv.slice(2);

const clamp = (v) => Math.min(1, Math.max(0, v)), lerp = (a, b, t) => a + (b - a) * t;
const luma = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
const sat = (c, k) => { const y = luma(c); return c.map((v) => lerp(y, v, k)); };
const curve = (v, k) => lerp(v, v * v * (3 - 2 * v), k); // more contrast about the middle
const tone = (c, shadow, light) => { const y = clamp(luma(c)); return c.map((v, i) => v + shadow[i] * (1 - y) ** 2 + light[i] * y ** 1.5); };
export const LOOKS = [
  ['Violet Dusk', (c) => tone(sat(c, .95).map((v) => curve(v, .2)), [.05, -.02, .1], [.06, -.03, .02])],
  ['Mono', (c) => { const y = clamp(.4 * c[0] + .45 * c[1] + .15 * c[2]); return [0, 1, 2].map(() => curve(y, .55)); }],
  ['Teal Orange', (c) => tone(sat(c, 1.12).map((v) => curve(v, .35)), [-.05, .025, .06], [.1, .02, -.09])],
  ['Warm Print', (c) => tone(sat(c, .82).map((v) => .055 + v * .91), [.03, .005, -.005], [.07, .015, -.1])],
  ['Faded Green', (c) => tone(sat(c, .62).map((v) => .1 + v * .82), [-.03, .03, .01], [.02, .03, -.05])],
];
const cube = ([name, look], n = 33) => {
  const rows = [`TITLE "${name}"`, `LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b += 1) for (let g = 0; g < n; g += 1) for (let r = 0; r < n; r += 1) rows.push(look([r, g, b].map((v) => v / (n - 1))).map((v) => clamp(v).toFixed(6)).join(' '));
  return rows.join('\n');
};

const W = 1320, H = 880, TW = 288, TH = 192;
const take = (w, h) => sharp(photo).rotate().resize(w, h, { fit: 'cover' }).ensureAlpha().raw().toBuffer();
const save = async (px, w, h, name, quality) => {
  await sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 4 } }).removeAlpha().webp({ quality, effort: 6 }).toFile(path.join(out, name));
  console.log(name, `${Math.round(fs.statSync(path.join(out, name)).size / 1024)} KB`);
};
const [big, small] = [await take(W, H), await take(TW, TH)];
const only = process.env.BIG?.split(',').map(Number) ?? [0, 1, 2];
await save(big, W, H, 'lut.webp', 74);
for (const [i, entry] of LOOKS.entries()) {
  const lut = prepareLut(parseCube(cube(entry)));
  const graded = (px) => { const c = new Uint8ClampedArray(px); applyLut(c, lut); return c; };
  if (only.includes(i)) await save(graded(big), W, H, `lut-${i}.webp`, 74);
  await save(graded(small), TW, TH, `lut-tile-${i}.webp`, 76);
}
