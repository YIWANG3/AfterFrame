// The small photos of the year wall: every photo of the try page once, square,
// in one sheet, eight across. docs/assets/film/wall.webp
//   node site/scripts/film/wall.cjs       (needs apps/desktop's dependencies)
const fs = require('node:fs'), path = require('node:path');
const APP = path.join(__dirname, '../../../apps/desktop/');
const sharp = require('node:module').createRequire(process.env.APP_MODULES || APP + 'package.json')('sharp');
const SIDE = 128, ACROSS = 8;
(async () => {
  const dir = APP + 'web-photos/', names = Object.keys(JSON.parse(fs.readFileSync(dir + 'manifest.json', 'utf8'))).length ? fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort() : [];
  const tiles = await Promise.all(names.map(async (name, i) => ({ input: await sharp(dir + name).rotate().resize(SIDE, SIDE, { fit: 'cover' }).toBuffer(), left: i % ACROSS * SIDE, top: Math.floor(i / ACROSS) * SIDE })));
  const out = path.join(__dirname, '../../../docs/assets/film/wall.webp');
  await sharp({ create: { width: ACROSS * SIDE, height: Math.ceil(names.length / ACROSS) * SIDE, channels: 3, background: '#111' } }).composite(tiles).webp({ quality: 68, effort: 6 }).toFile(out);
  console.log(names.length, `${Math.round(fs.statSync(out).size / 1024)} KB`);
})();
