// usage: node frames.cjs '[[photo number, "template id"], …]' <out dir> [long side]   (from the repository root)
// Photos in the app's own frames, drawn by the app's frame lab. work/list.json: { assets: [{ image_path, capture_time }] };
// work/src/NN.jpg: the same photos, as sRGB, 2400 px. Needs apps/desktop's dependencies and exiftool.
const { chromium } = require('../../../apps/desktop/node_modules/playwright');
const fs = require('fs'), cp = require('child_process'), path = require('path');
const N = 'work/';
const APP = path.join(__dirname, '../../../apps/desktop');
const XT = path.join(APP, 'native/exiftool/exiftool');
const list = JSON.parse(fs.readFileSync(N + 'list.json')).assets;
// [photo number, template id]
const jobs = JSON.parse(process.argv[2]), out = process.argv[3], W = +(process.argv[4] || 1400);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const vite = cp.spawn('npx', ['vite', '--port', '5297', '--strictPort', '--host', '127.0.0.1'], { cwd: APP, stdio: 'ignore', detached: true });
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await b.newPage();
    p.on('pageerror', (e) => console.log('ERR', e.message));
    for (let i = 0; i < 60; i += 1) { try { await p.goto('http://127.0.0.1:5297/frame-lab.html?brands=none', { timeout: 4000 }); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
    await p.waitForTimeout(3000);
    for (const [n, id] of jobs) {
      const x = list[n - 1];
      const e = JSON.parse(cp.execFileSync(XT, ['-j', '-n', '-Make', '-Model', '-LensModel', '-FNumber', '-ExposureTime', '-ISO', '-FocalLength', x.image_path]))[0];
      const exif = { make: e.Make, camera_make: e.Make, camera_model: e.Model, lens_model: e.LensModel, focal_length: e.FocalLength, aperture: e.FNumber, shutter_speed: e.ExposureTime, iso: e.ISO, capture_time: x.capture_time };
      const data = 'data:image/jpeg;base64,' + fs.readFileSync(N + `src/${String(n).padStart(2, '0')}.jpg`).toString('base64');
      const r = await p.evaluate(async ({ data, exif, id, W }) => {
        const { FRAME_TEMPLATES } = await import('/src/components/editor/frameTemplates.js');
        const L = await import('/src/components/editor/render/frameLogos.js');
        const R = await import('/src/components/editor/render/frameRender.js');
        const M = await import('/src/components/editor/render/mockupRender.js');
        const MK = await import('/src/components/editor/mockups.js');
        const manifest = (await import('/frame-logos/logos.json')).default;
        await Promise.all(['300', '400', '500', '600'].map((w) => document.fonts.load(`${w} 40px Outfit`)));
        const reg = L.buildLogoRegistry(manifest);
        const img = new Image(); img.src = data; await img.decode();
        const c = document.createElement('canvas'), k = W / Math.max(img.naturalWidth, img.naturalHeight);
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
        let template = FRAME_TEMPLATES.find((t) => t.id === id);
        const info = Object.keys(M).concat(Object.keys(MK), Object.keys(R));
        if (template.canvas?.mockup) { const r = await M.prepareMockup(template, exif, c.width, c.height); template = r?.template || (r?.canvas ? r : template) || template; if (!template.canvas.mockup || template.canvas.mockup.id === 'auto') template = M.withMockupFor(template, exif, c.width, c.height) || template; }
        const logoImages = new Map();
        for (const q of R.collectLogoNeeds(template, exif, reg, { outH: c.height })) {
          const txt = await (await fetch(`/frame-logos/${q.file}`)).text();
          logoImages.set(q.key, await L.prepareLogo(txt, { color: q.color, colorLocked: q.colorLocked, tintableColors: q.tintableColors, heightPx: q.heightPx }));
        }
        const o = R.renderFrame({ photo: c, exif, profile: {}, template, registry: reg, logoImages });
        return { w: o.width, h: o.height, url: o.toDataURL('image/png'), info };
      }, { data, exif, id, W });
      if (r.url) { fs.writeFileSync(`${out}/${String(n).padStart(2, '0')}-${id}.png`, Buffer.from(r.url.split(',')[1], 'base64')); console.log(n, id, r.w, r.h); } else console.log(n, id, r);
    }
  } finally { await b.close(); try { process.kill(-vite.pid); } catch {} }
})();
