// The LUT scene's pictures: one photo as it is and through five of the LUTs the app
// comes with, graded by its own reader and kernel (docs/assets/film/lut*.webp).
//   node site/scripts/film/luts.mjs <photo.jpg> [out dir]   (needs apps/desktop's dependencies)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { parseCube } from '../../../apps/desktop/shared/cubeLut.mjs';
import { prepareLut, applyLut } from '../../../apps/desktop/shared/lutKernel.mjs';

const APP = fileURLToPath(new URL('../../../apps/desktop/', import.meta.url));
const LUTS = process.env.LUTS || `${APP}features/lut/builtIn`;
const sharp = createRequire(process.env.APP_MODULES || `${APP}package.json`)('sharp');
const [photo = `${APP}web-photos/B0021899.jpg`, out = fileURLToPath(new URL('../../../docs/assets/film/', import.meta.url))] = process.argv.slice(2);

// The strip, in its order: names the app's list has (builtIn/list.mjs). The film puts the first three on the photo.
export const LOOKS = ['Violet Dusk', 'Mono', 'Teal Orange', 'Warm Print', 'Honey'];
const cube = (name) => brotliDecompressSync(fs.readFileSync(path.join(LUTS, `${name.toLowerCase().replace(/ /g, '-')}.cube.br`))).toString();

const W = 1320, H = 880, TW = 288, TH = 192;
const take = (w, h) => sharp(photo).rotate().resize(w, h, { fit: 'cover' }).ensureAlpha().raw().toBuffer();
const save = async (px, w, h, name, quality) => {
  await sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 4 } }).removeAlpha().webp({ quality, effort: 6 }).toFile(path.join(out, name));
  console.log(name, `${Math.round(fs.statSync(path.join(out, name)).size / 1024)} KB`);
};
const [big, small] = [await take(W, H), await take(TW, TH)];
const only = process.env.BIG?.split(',').map(Number) ?? [0, 1, 2];
await save(big, W, H, 'lut.webp', 74);
for (const [i, name] of LOOKS.entries()) {
  const lut = prepareLut(parseCube(cube(name)));
  const graded = (px) => { const c = new Uint8ClampedArray(px); applyLut(c, lut); return c; };
  if (only.includes(i)) await save(graded(big), W, H, `lut-${i}.webp`, 74);
  await save(graded(small), TW, TH, `lut-tile-${i}.webp`, 76);
}
