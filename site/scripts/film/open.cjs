// The opening's pictures: the photo it starts on (open-07.webp), and the ones
// that hang round it and are not in the window, squeezed to squares and put on
// two sheets, the nearest dozen (open-near.webp) larger than the rest
// (open-far.webp). Prints their shapes, film.js has them as SPARE.
//   node site/scripts/film/open.cjs       (needs apps/desktop's dependencies)
const fs = require('node:fs'), path = require('node:path');
const APP = path.join(__dirname, '../../../apps/desktop/'), OUT = path.join(__dirname, '../../../docs/assets/film/');
const sharp = require('node:module').createRequire(process.env.APP_MODULES || APP + 'package.json')('sharp');
const FIRST = 'B0014039.jpg';
// By their place on wall.webp, which has every photo of the try page in order.
const NEAR = [45, 13, 48, 40, 53, 27, 8, 20, 39, 15, 37, 36];
const FAR = [0, 18, 50, 24, 32, 5, 51, 21, 44, 1, 54, 10, 26, 38, 55, 25, 22, 11, 16, 52, 2, 49, 23, 17, 33, 43, 6, 4, 14, 46, 47];
(async () => {
  const dir = APP + 'web-photos/', names = fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort();
  const said = async (name) => console.log(name, `${Math.round(fs.statSync(OUT + name).size / 1024)} KB`);
  await sharp(dir + FIRST).rotate().resize(2400).webp({ quality: 80, effort: 6 }).toFile(OUT + 'open-07.webp'); await said('open-07.webp');
  const shapes = [];
  for (const [name, list, side, across] of [['open-near.webp', NEAR, 400, 4], ['open-far.webp', FAR, 200, 8]]) {
    const tiles = await Promise.all(list.map(async (n, i) => {
      const { data, info } = await sharp(dir + names[n]).rotate().toBuffer({ resolveWithObject: true });
      shapes[(list === FAR ? NEAR.length : 0) + i] = +(info.width / info.height).toFixed(2);
      return { input: await sharp(data).resize(side, side, { fit: 'fill' }).toBuffer(), left: i % across * side, top: Math.floor(i / across) * side };
    }));
    await sharp({ create: { width: across * side, height: Math.ceil(list.length / across) * side, channels: 3, background: '#111' } }).composite(tiles).webp({ quality: 70, effort: 6 }).toFile(OUT + name); await said(name);
  }
  console.log(JSON.stringify(shapes));
})();
