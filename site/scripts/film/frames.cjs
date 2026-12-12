// usage: node frames.cjs '[[photo number, "template id"], …]' <out dir> [long side]   (from the repository root)
// Photos in the app's own frames, drawn as the editor draws them: the template put on a document of the photo
// (doc/frameDocument.js), laid out once everything it is drawn with has come (state/frameEnv.js) and drawn by
// the render plan's canvas executor, in a page of the dev server (apps/desktop/frame-lab.html, which loads the
// app's own fonts). work/list.json: { assets: [{ image_path, capture_time }] }; work/src/NN.jpg: the same photos,
// as sRGB, 2400 px. Needs apps/desktop's dependencies and exiftool.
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
    for (let i = 0; i < 60; i += 1) { try { await p.goto('http://127.0.0.1:5297/frame-lab.html', { timeout: 4000 }); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
    await p.waitForFunction(() => window.frameHostReady, null, { timeout: 60000 });
    // The text is in the template's fonts, not a fallback that looks much the same: a face of Outfit has loaded
    // (document.fonts.check alone says yes where no face of it is declared at all).
    const outfit = await p.evaluate(async () => {
      await document.fonts.load('400 40px Outfit');
      const faces = [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === 'Outfit');
      return { declared: faces.length, loaded: faces.filter((f) => f.status === 'loaded').length, check: document.fonts.check('400 40px Outfit') };
    });
    if (!outfit.loaded || !outfit.check) throw new Error(`Outfit is not loaded: ${JSON.stringify(outfit)}`);
    for (const [n, id] of jobs) {
      const x = list[n - 1];
      const e = JSON.parse(cp.execFileSync(XT, ['-j', '-n', '-Make', '-Model', '-LensModel', '-FNumber', '-ExposureTime', '-ISO', '-FocalLength', x.image_path]))[0];
      const exif = { make: e.Make, camera_make: e.Make, camera_model: e.Model, lens_model: e.LensModel, focal_length: e.FocalLength, aperture: e.FNumber, shutter_speed: e.ExposureTime, iso: e.ISO, capture_time: x.capture_time };
      const data = 'data:image/jpeg;base64,' + fs.readFileSync(N + `src/${String(n).padStart(2, '0')}.jpg`).toString('base64');
      const r = await p.evaluate(async ({ data, exif, id, W }) => {
        const { installBridge } = await import('/src/api/client.js');
        const { editorMethods } = await import('/src/api/browser/editor.js');
        // The logos as the web build has them, and no watermark profile: no author, no logos of the user's.
        installBridge({ ...editorMethods, getWatermarkProfile: async () => null });
        const { FRAME_TEMPLATES } = await import('/src/components/editor/frameTemplates.js');
        const { loadLogoRegistry } = await import('/src/components/editor/render/brandLogos.js');
        const { createBlobStore } = await import('/src/components/editor/doc/blobStore.js');
        const { photoOf } = await import('/src/components/editor/doc/commands.js');
        const { framedDocument } = await import('/src/components/editor/doc/frameDocument.js');
        const { photoDoc } = await import('/src/components/editor/doc/photoDoc.js');
        const { envFor } = await import('/src/components/editor/state/frameEnv.js');
        const { planDocument } = await import('/src/components/editor/render/renderPlan.js');
        const { canvas2d } = await import('/src/components/editor/render/executors/index.js');
        const { layerDrawer } = await import('/src/components/editor/render/drawLayers.js');
        const { loadMockupImage } = await import('/src/components/editor/mockups.js');
        const img = new Image(); img.src = data; await img.decode();
        const c = document.createElement('canvas'), k = W / Math.max(img.naturalWidth, img.naturalHeight);
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
        const template = FRAME_TEMPLATES.find((t) => t.id === id);
        const s1 = { w: c.width, h: c.height };
        const base = photoDoc({ s1 });
        const { sid } = photoOf(base).source;
        const blobs = createBlobStore();
        // The photo as it is seen, for the colours of what is drawn over it: a copy, which the env lets go of.
        const cut = () => { const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height; copy.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0); return copy; };
        const frame = envFor({ sid, source: c, cut, photoKey: `film-${data.length}-${c.width}x${c.height}`, exif, profile: {}, logos: await loadLogoRegistry(), blobs });
        const doc = framedDocument(base, template, { exif: frame.exif });
        const layout = await frame.settle(doc);
        const plan = planDocument(doc, layout, { kind: 'export' }, { sources: { [sid]: s1 } });
        const { canvas: o } = await canvas2d.run(plan, { picture: c, pictures: layerDrawer(frame.pictures), mockupImage: loadMockupImage, blobs, inMemory: true }, { kind: 'raster' });
        return { w: o.width, h: o.height, url: o.toDataURL('image/png') };
      }, { data, exif, id, W });
      if (r.url) { fs.writeFileSync(`${out}/${String(n).padStart(2, '0')}-${id}.png`, Buffer.from(r.url.split(',')[1], 'base64')); console.log(n, id, r.w, r.h); } else console.log(n, id, r);
    }
  } finally { await b.close(); try { process.kill(-vite.pid); } catch {} }
})();
