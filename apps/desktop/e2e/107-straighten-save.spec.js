// A photo straightened and saved with no other edit takes the native path (sharp in the
// main process, electron/ipc/saveFile.js); one with a layer takes the canvas path. Both
// cut the same whole pixels (render/renderPlan.js, latticeOf; the main process's
// sharpLattice), turned about the same point: the files are the same size, the marks on
// the photo where each other's are to half a pixel, and the pictures as near as two ways
// of resampling come. The native one used to cut the crop from a box the size of the
// unturned photo: the picture came out shifted, with a black wedge in a corner. Saved as
// PNG, so that no encoder's noise is in the difference.
//
// Three straightened boxes: the one the angle ruler leaves (the most of the photo, out to
// its edges), one slid against the turned photo's edge, and one in the middle whose
// corner is on a half pixel (laid out with loadDocument).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, openEditorOn, closeEditor, expectSoundDocument, openTool } = require("./helpers/app");
const { clearLayers, putLayers } = require("./helpers/document");
const { writeExif, readExif } = require("./helpers/images");
const { readRaw, difference, markCentroid } = require("./helpers/pixels");

const W = 1200;
const H = 800;
// Marks on the photo, each a colour the waves never come near: 12 px squares about the
// middle, inside every box below.
const MARKS = [
  { at: [470, 330], rgb: [255, 0, 255] },
  { at: [730, 330], rgb: [0, 255, 255] },
  { at: [470, 470], rgb: [255, 255, 0] },
  { at: [730, 470], rgb: [255, 255, 255] },
];
// The largest mean difference (RGB, of 255) of the two paths' files, from R2's M4: twice
// what was measured on the plan's code (0.35 for each box, the largest difference of a
// channel 1), rounded up to half a level.
const MEAN_LEVELS = 1;

let ctx;
let tmp;
let fixturePath;
let mainLog = "";
const fallbacks = [];
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");

// Waves a few dozen pixels long: a shift of a few pixels changes every pixel, while the
// two paths' different resampling barely shows. Never near black, so an empty corner
// stands out.
async function writeFixture(file) {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = Math.round(128 + 45 * Math.sin((2 * Math.PI * x) / 47) + 45 * Math.sin((2 * Math.PI * y) / 31));
      buf[i + 1] = Math.round(128 + 80 * Math.sin((2 * Math.PI * (x + y)) / 83));
      buf[i + 2] = Math.round(60 + (x / W) * 120);
    }
  }
  for (const { at: [cx, cy], rgb } of MARKS) {
    for (let y = cy - 6; y < cy + 6; y++) {
      for (let x = cx - 6; x < cx + 6; x++) buf.set(rgb, (y * W + x) * 3);
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).png().toFile(file);
}

async function saveTo(file) {
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
}

// Mean of a corner's 4 × 4 pixels, all channels.
async function cornerMean(file, corner) {
  const { width, height } = await sharp(file).metadata();
  const left = corner.includes("r") ? width - 4 : 0;
  const top = corner.includes("b") ? height - 4 : 0;
  const px = await sharp(file).removeAlpha().extract({ left, top, width: 4, height: 4 }).raw().toBuffer();
  return px.reduce((a, b) => a + b, 0) / px.length;
}

// Whether a box (fractions of the photo, its centre and size) turned by `angle` is inside
// the photo: its corners, turned back, within the photo's rect.
function inside({ cx, cy, w, h }, angle) {
  const rad = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const [dx, dy] = [(cx - 0.5) * W, (cy - 0.5) * H];
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy]) => {
    const [x, y] = [dx + (sx * w * W) / 2, dy + (sy * h * H) / 2];
    return Math.abs(x * cos + y * sin) <= W / 2 && Math.abs(-x * sin + y * cos) <= H / 2;
  });
}

// The photo's geometry as the document has it, then laid out.
async function straighten(angle, crop) {
  const doc = await backdoor("getDocument");
  const photo = doc.artboards[0].children.find(({ id }) => id === "photo");
  photo.geometry = { ...photo.geometry, angle, crop };
  await backdoor("loadDocument", doc);
  expect((await state()).photo.geometry.angle).toBe(angle);
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-straighten-"));
  fixturePath = path.join(tmp, "level.png");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "straighten-save" });
  // Which path each save took: the main process logs every native save, the renderer
  // logs a native save that failed and fell back to the canvas.
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  ctx.window.on("console", (m) => { if (/Native sharp save failed/.test(m.text())) fallbacks.push(m.text()); });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "crop");
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  await expectSoundDocument(ctx.window);
});

// The edit as it is, saved by both paths and held one to the other.
async function bothPaths(name) {
  await clearLayers(ctx.window);
  await expect.poll(async () => (await state()).leaves.length).toBe(0);
  const nativeFile = path.join(tmp, `${name}-native.png`);
  await saveTo(nativeFile);
  await expect.poll(() => mainLog.includes(`→ ${nativeFile}`), { timeout: 5_000 }).toBe(true);
  expect(fallbacks).toEqual([]);

  // An invisible layer sends the next save down the canvas path.
  await putLayers(ctx.window, [{ id: "canvas-path", type: "shape", mode: "solid", color: "#000000", opacity: 0, coverage: 1 }]);
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const canvasFile = path.join(tmp, `${name}-canvas.png`);
  await saveTo(canvasFile);
  expect(mainLog.includes(`→ ${canvasFile}`)).toBe(false);

  const [native, canvas] = await Promise.all([readRaw(nativeFile), readRaw(canvasFile)]);
  expect([native.width, native.height], name).toEqual([canvas.width, canvas.height]);
  // The crop sits inside the turned photo: no corner is empty.
  for (const corner of ["tl", "tr", "bl", "br"]) {
    expect(await cornerMean(nativeFile, corner), `${name}: native ${corner}`).toBeGreaterThan(30);
  }
  const offsets = MARKS.map(({ rgb }) => {
    const [a, b] = [markCentroid(native, rgb), markCentroid(canvas, rgb)];
    expect(a?.count, `${name}: the mark ${rgb} on the native path`).toBeGreaterThan(60);
    expect(b?.count, `${name}: the mark ${rgb} on the canvas path`).toBeGreaterThan(60);
    return Math.hypot(a.x - b.x, a.y - b.y);
  });
  const { mean, max } = difference(native, canvas);
  console.log(`[107] ${name}: ${native.width}×${native.height}, marks ${offsets.map((d) => d.toFixed(3)).join(" ")} px apart, mean difference ${mean.toFixed(3)} (max ${max})`);
  for (const [i, offset] of offsets.entries()) expect(offset, `${name}: the mark ${MARKS[i].rgb}`).toBeLessThanOrEqual(0.5);
  expect(mean, name).toBeLessThanOrEqual(MEAN_LEVELS);
}

test("a photo straightened with the ruler saves the same pixels on the native and the canvas path", async () => {
  const ruler = ctx.window.getByTestId("angle-ruler");
  await expect(ruler).toBeVisible();
  const box = await ruler.boundingBox();
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // 600 px track over ±45°: +40 px is about 6°.
  await ctx.window.mouse.move(centre.x, centre.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(centre.x + 40, centre.y, { steps: 10 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await state()).photo.geometry.angle, { timeout: 5_000 }).toBeGreaterThan(4);
  await bothPaths("ruler");
});

test("a straightened box against the turned photo's edge saves the same pixels on both paths", async () => {
  const angle = 5;
  const crop = { cx: 0.5, cy: 0.5, w: 0.6, h: 0.62 };
  // Slid right as far as it goes inside, then a pixel back.
  let [lo, hi] = [0.5, 1];
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (inside({ ...crop, cx: mid }, angle)) lo = mid;
    else hi = mid;
  }
  await straighten(angle, { ...crop, cx: lo - 1 / W });
  await bothPaths("edge");
});

test("a straightened box whose corner is on a half pixel saves the same pixels on both paths", async () => {
  // 801 × 601 px in the middle of 1200 × 800: its corner at (199.5, 99.5).
  const crop = { cx: 0.5, cy: 0.5, w: 801 / W, h: 601 / H };
  expect(inside(crop, -3)).toBe(true);
  await straighten(-3, crop);
  await bothPaths("half-pixel");
});

// Both paths carry the photo's own EXIF over. The canvas path used to write anew only the
// fields the library reads, so a text or a frame cost the photo its author and copyright.
test("a straightened photo keeps its EXIF and its XMP on both paths", async () => {
  const shot = path.join(tmp, "shot.jpg");
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Label="Keeper" /></rdf:RDF></x:xmpmeta>';
  await sharp(fixturePath).withXmp(xmp).jpeg({ quality: 95 }).toFile(shot);
  const exif = {
    "IFD0:Make": "Canon", "IFD0:Model": "Canon EOS R6m2", "IFD0:Artist": "林晓", "IFD0:Copyright": "© 2026 林晓", "IFD0:ImageDescription": "街头",
    "ExifIFD:LensModel": "RF 35mm", "ExifIFD:SerialNumber": "SN0123", "ExifIFD:DateTimeOriginal": "2026:03:04 05:06:07",
    "ExifIFD:OffsetTimeOriginal": "-05:00", "ExifIFD:ExposureTime": 1 / 6400, "ExifIFD:ExposureCompensation": -1, "ExifIFD:MeteringMode": 5,
    "ExifIFD:FocalLengthIn35mmFormat": 35,
  };
  const thumbnail = path.join(tmp, "thumbnail.jpg");
  await sharp(fixturePath).resize(160).jpeg().toFile(thumbnail);
  writeExif(shot, { ...exif, "IFD0:ImageWidth": W, "IFD0:ImageHeight": H, "IFD1:ThumbnailImage<": thumbnail });
  expect(readExif(shot)).toMatchObject({ ...exif, "IFD0:ImageWidth": W, "IFD1:Compression": 6 });
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), shot);
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, shot, "crop");
  await straighten(4, { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 });

  const native = path.join(tmp, "shot-native.jpg");
  await saveTo(native);
  await expect.poll(() => mainLog.includes(`→ ${native}`), { timeout: 5_000 }).toBe(true);
  await putLayers(ctx.window, [{ id: "canvas-path", type: "shape", mode: "solid", color: "#000000", opacity: 0, coverage: 1 }]);
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const canvas = ["jpg", "png", "webp"].map((format) => path.join(tmp, `shot-canvas.${format}`));
  for (const file of canvas) {
    await saveTo(file);
    expect(mainLog.includes(`→ ${file}`)).toBe(false);
  }

  for (const file of [native, ...canvas]) {
    // Read from memory: on Windows, libvips holding a WebP open keeps the folder.
    const { width, height, xmp: packet } = await sharp(fs.readFileSync(file)).metadata();
    expect([width, height], file).toEqual([Math.round(W * 0.7), Math.round(H * 0.7)]);
    expect(packet?.toString() ?? "", file).toContain("Keeper");
    const read = readExif(file);
    expect(read, file).toMatchObject(exif);
    expect([read["IFD0:Orientation"], read["ExifIFD:ExifImageWidth"], read["ExifIFD:ExifImageHeight"]], file).toEqual([1, width, height]);
  }
  // What was true of the photo's file alone: its size, and a thumbnail of it uncropped.
  for (const file of canvas) {
    expect(Object.keys(readExif(file)).filter((tag) => /^IFD1:|^IFD0:Image(Width|Height)$/.test(tag)), file).toEqual([]);
  }
});
