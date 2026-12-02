// A photo mirrored and cropped, saved with no other edit, takes the native
// path (sharp in the main process, electron/ipc/saveFile.js). It used to cut
// the crop before mirroring it, so the file held the other side of the photo
// from the one in the crop box. MCP's crop_assets cuts with the same code.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, waitForMcp, callToolOk } = require("./helpers/app");

const W = 1200;
const H = 800;
// Four flat columns, left to right: mirrored, the left half is 250, 170.
const COLUMNS = [10, 90, 170, 250];
let ctx;
let tmp;
let fixturePath;
let assetId;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());

// The grey in the middle of the saved file's left and right halves.
async function halves(file) {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const at = (fx) => data[(Math.floor(info.height / 2) * info.width + Math.floor(info.width * fx)) * info.channels];
  return [at(0.25), at(0.75)];
}

function expectGreys(actual, expected) {
  expected.forEach((grey, i) => expect(Math.abs(actual[i] - grey), `${actual} for ${expected}`).toBeLessThanOrEqual(4));
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-flip-crop-"));
  fixturePath = path.join(tmp, "columns.jpg");
  const pixels = Buffer.alloc(W * H);
  for (let i = 0; i < pixels.length; i++) pixels[i] = COLUMNS[Math.floor((i % W) / (W / 4))];
  await sharp(pixels, { raw: { width: W, height: H, channels: 1 } }).jpeg({ quality: 95 }).toFile(fixturePath);

  ctx = await launchApp({ testName: "flip-crop-save" });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(async () => {
    assetId = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath);
    return assetId;
  }, { timeout: 10_000 }).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("a mirrored photo cropped to its left half saves that half", async () => {
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save$/i })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await ctx.window.evaluate(() => window.__afterframeTest.setTool("crop"));
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free"));
  await expect.poll(async () => (await state()).aspectKey).toBe("free");

  await ctx.window.getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).flipX).toBe(true);

  // The crop box starts as the whole photo and stays centred, the photo glued
  // to its left edge: the right edge a quarter of the way in leaves the left half.
  const box = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const full = (await state()).cropRectRendered;
  const edge = { x: box.x + full.x + full.width - 12, y: box.y + full.y + full.height / 2 };
  await ctx.window.mouse.move(edge.x, edge.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(edge.x - full.width / 4, edge.y, { steps: 12 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await state()).cropRectRendered.width / full.width, { timeout: 5_000 }).toBeCloseTo(0.5, 1);
  const { cropRectRendered: crop, imageRect } = await state();
  expect(Math.abs(crop.x - imageRect.x)).toBeLessThan(2); // the photo's left edge
  expect(Math.abs(crop.width / imageRect.width - 0.5)).toBeLessThan(0.03);

  // The native path is the one under test: the main process logs every save
  // it makes, and a renderer that fell back to the canvas would not add one.
  let mainLog = "";
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  const file = path.join(tmp, "mirrored-left.jpg");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  await expect.poll(() => mainLog.includes(`→ ${file}`), { timeout: 20_000 }).toBe(true);

  const meta = await sharp(file).metadata();
  expect(Math.abs(meta.width - W / 2)).toBeLessThan(W * 0.03);
  expect(meta.height).toBe(H);
  expectGreys(await halves(file), [250, 170]);
});

test("crop_assets cuts a mirrored photo's left half", async () => {
  await waitForMcp(ctx.mcpPort);
  const { results } = await callToolOk(ctx.mcpPort, "crop_assets", {
    asset_ids: [assetId],
    rect: { x: 0, y: 0, w: 0.5, h: 1 },
    flip_x: true,
  });
  expect(results[0].error).toBeUndefined();
  const meta = await sharp(results[0].path).metadata();
  expect([meta.width, meta.height]).toEqual([W / 2, H]);
  expectGreys(await halves(results[0].path), [250, 170]);
});
