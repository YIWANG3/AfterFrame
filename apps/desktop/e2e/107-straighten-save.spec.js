// A photo straightened with the angle ruler and saved with no other edit
// takes the native path (sharp in the main process, electron/ipc/saveFile.js);
// one with a layer takes the canvas path. Both must cut the same pixels. The
// native one used to cut the crop from a box the size of the unturned photo:
// the picture came out shifted, with a black wedge in a corner.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor } = require("./helpers/app");

const W = 1200;
const H = 800;
let ctx;
let tmp;
let fixturePath;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());

// Waves a few dozen pixels long: a shift of a few pixels changes every pixel,
// while the two paths' different resampling barely shows. Never near black,
// so an empty corner stands out.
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
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(file);
}

async function saveTo(file) {
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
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

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-straighten-"));
  fixturePath = path.join(tmp, "level.jpg");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "straighten-save" });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await ctx.window.evaluate(() => window.__afterframeTest.setTool("crop"));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("a straightened photo saves the same pixels on the native and the canvas path", async () => {
  const ruler = ctx.window.getByTestId("angle-ruler");
  await expect(ruler).toBeVisible();
  const box = await ruler.boundingBox();
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // 600 px track over ±45°: +40 px is about 6°.
  await ctx.window.mouse.move(centre.x, centre.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(centre.x + 40, centre.y, { steps: 10 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await state()).freeAngle, { timeout: 5_000 }).toBeGreaterThan(4);

  // Which path each save took: the main process logs every native save, the
  // renderer logs a native save that failed and fell back to the canvas.
  let mainLog = "";
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  const fallbacks = [];
  ctx.window.on("console", (m) => { if (/Native sharp save failed/.test(m.text())) fallbacks.push(m.text()); });

  const nativeFile = path.join(tmp, "native.jpg");
  await saveTo(nativeFile);
  await expect.poll(() => mainLog.includes(`→ ${nativeFile}`), { timeout: 5_000 }).toBe(true);
  expect(fallbacks).toEqual([]);

  // An invisible layer sends the next save down the canvas path.
  await ctx.window.evaluate(() => window.__afterframeTest.setTestLayers([
    { id: "canvas-path", type: "overlay", mode: "solid", color: "#000000", opacity: 0, coverage: 1 },
  ]));
  await expect.poll(async () => (await state()).layers.length).toBe(1);
  const canvasFile = path.join(tmp, "canvas.jpg");
  await saveTo(canvasFile);
  expect(mainLog.includes(`→ ${canvasFile}`)).toBe(false);

  const native = await sharp(nativeFile).metadata();
  const canvas = await sharp(canvasFile).metadata();
  expect(Math.abs(native.width - canvas.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(native.height - canvas.height)).toBeLessThanOrEqual(1);
  // The crop sits inside the turned photo: no corner is empty.
  for (const corner of ["tl", "tr", "bl", "br"]) {
    expect(await cornerMean(nativeFile, corner), `native ${corner}`).toBeGreaterThan(30);
  }

  const w = Math.min(native.width, canvas.width);
  const h = Math.min(native.height, canvas.height);
  const [a, b] = await Promise.all([nativeFile, canvasFile].map((f) => (
    sharp(f).removeAlpha().extract({ left: 0, top: 0, width: w, height: h }).raw().toBuffer()
  )));
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  expect(sum / a.length).toBeLessThan(6);
});
