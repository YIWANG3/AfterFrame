// The graphics process going away under an open editor, as when Windows resets a display
// driver that faulted, and it being there but stopped, which every canvas the page draws then
// waits for (2026-12-29, an Intel UHD 630: the window never answered again).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, pickTool, insertText, insert } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { stopGpu, gpuPid } = require("./helpers/gpu");

let ctx;
let tmp;
let photo;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const rendered = async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
};

// A new app for each: one whose graphics process has ended a few times in an hour is drawn
// without the GPU, and in the end Chromium gives up on it.
test.beforeEach(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-gpu-lost-")));
  ctx = await launchApp({ testName: "gpu-lost" });
  const [w, h] = [2400, 1600];
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels.set([40 + (180 * x) / w, 60 + (120 * y) / h, 150], (y * w + x) * 3);
  photo = path.join(tmp, "ramp.jpg");
  await sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toFile(photo);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo), { timeout: 20_000 },
  ).toBeTruthy();
});
test.afterEach(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  ctx = null;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const stage = async (kept) => {
  const png = await captureElement(ctx.app, ctx.window, ctx.window.locator("[data-editor-viewport='true']"));
  if (kept) fs.writeFileSync(kept, png);
  return sharp(png).removeAlpha().raw().toBuffer();
};
// Off the buttons: the one last pressed is lit as long as the page takes the pointer to be over
// it, which it no longer does once the graphics process has been started again.
const pointerAway = async () => {
  const box = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  await ctx.window.mouse.move(box.x + 4, box.y + box.height - 4);
};
const saved = async (name) => {
  const file = path.join(tmp, name);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  return sharp(file).removeAlpha().raw().toBuffer();
};
// How far apart two pictures are: the mean and the share of samples more than 12 levels off.
function apart(a, b) {
  expect(b.length).toBe(a.length);
  let sum = 0, far = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > 12) far += 1; }
  return { mean: sum / a.length, far: far / a.length };
}

const backs = () => ctx.window.evaluate(() => window.__afterframeTest.getGraphicsBacks());
// The page has its canvases back, once more than `since`: 0.9 s after the graphics process has
// ended on the Mac mini, later on GitHub's Macs (after 2.3 s a LUT was not on the stage yet).
const canvasesBack = (since) => expect.poll(backs, { timeout: 15_000, message: "the canvases came back" }).toBeGreaterThan(since);
// From then on the stage is what it was as soon as all that is on it is made again, a LUT's
// grade last, and by itself: nothing is done meanwhile, and no file saved.
async function stageBack(before, kept) {
  const from = Date.now();
  let now;
  await expect.configure({ soft: true }).poll(async () => {
    now = apart(before, await stage(kept));
    return now.far;
  }, { timeout: 15_000, message: "the stage is what it was" }).toBeLessThan(0.001);
  return { ...now, ms: Date.now() - from };
}

const TIGHT = "a tight crop of a large photo";
const EDITS = {
  "the photo, cropped": async () => {},
  "a text and a shape on it": async () => {
    await insertText(ctx.window, "Graphics lost");
    await insert(ctx.window, "shape");
    await rendered();
  },
  "a frame of the photo blurred": async () => {
    await pickTool(ctx.window, "frame");
    await ctx.window.locator('[data-frame-template="bar-full"] > button').click();
    await rendered();
  },
  "a LUT on it": async () => {
    const pack = path.join(tmp, "pack");
    fs.mkdirSync(pack);
    // Red and blue the other way round.
    const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${b} ${g} ${r}`)));
    fs.writeFileSync(path.join(pack, "Swapped.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
    await ctx.window.evaluate((dir) => window.mediaWorkspace.importLuts([dir]), pack);
    await openTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus"))); // back from Finder
    await ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swapped']").click();
    await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getLutState().gradedReady), { timeout: 15_000 }).toBe(true);
  },
  // Of a photo larger than its preview (2200 px): what is seen is a raster of its own.
  [TIGHT]: async () => {
    await ctx.window.evaluate(() => {
      const doc = window.__afterframeTest.getDocument();
      doc.artboards[0].children.find(({ id }) => id === "photo").geometry.crop = { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 };
      window.__afterframeTest.loadDocument(doc);
    });
    await openTool(ctx.window, "crop");
    await openTool(ctx.window, "artboard");
    await insertText(ctx.window, "Graphics lost");
    await sharpRaster();
  },
  "Split open": async () => {
    await insertText(ctx.window, "Graphics lost");
    await openTool(ctx.window, "split");
    await splitDrawn();
  },
};
const splitDrawn = () => expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getSplitState()?.picture?.status), { timeout: 15_000 }).toBe("ready");
const sharpRaster = () => expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getRoi().shown), { timeout: 15_000 }).toBe(true);

for (const [name, edit] of Object.entries(EDITS)) test(`the graphics process ends with ${name}: the stage and the file are as they were`, async ({}, testInfo) => {
  test.skip(name === "a LUT on it" && process.platform !== "darwin", "the LUTs are macOS-only for now");
  if (name === TIGHT) {
    const large = path.join(tmp, "large.jpg");
    await sharp(photo).resize(6000).jpeg({ quality: 95 }).toFile(large);
    await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), large);
    photo = large;
  }
  await openEditorOn(ctx.window, photo);
  await pickTool(ctx.window, "none");
  await edit();
  if (name !== "Split open") await pickTool(ctx.window, "none");
  await pointerAway();
  await rendered();
  await ctx.window.waitForTimeout(800);
  const [stageBefore, fileBefore] = [await stage(testInfo.outputPath("stage-before.png")), await saved("before.png")];
  const since = await backs();
  const from = Date.now();
  process.kill(await gpuPid(ctx.app));
  await canvasesBack(since);
  const back = Date.now() - from;
  const stageAfter = await stageBack(stageBefore, testInfo.outputPath("stage-after.png"));
  const file = apart(fileBefore, await saved("after.png"));
  console.log(name, JSON.stringify({ back, stage: stageAfter, file }));
  expect.soft(file.far, "the file").toBeLessThan(0.001);
});

// Each at other moments of the save: before it draws, while it does, while its pixels are read.
for (const waits of [[0, 5], [15, 30], [60, 120]]) test(`the graphics process ends ${waits.join(" and ")} ms into a save: the file is as it would have been`, async () => {
  await openEditorOn(ctx.window, photo);
  await pickTool(ctx.window, "none");
  await insertText(ctx.window, "Graphics lost");
  await insert(ctx.window, "shape");
  await rendered();
  const before = await saved("during-before.png");
  const said = [];
  for (const wait of waits) {
    const [was, since] = [await gpuPid(ctx.app), await backs()];
    const file = path.join(tmp, `during-${wait}.png`);
    const saving = ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p).then(() => "saved", (error) => String(error)), file);
    await new Promise((resolve) => { setTimeout(resolve, wait); });
    process.kill(was, "SIGKILL");
    const answer = await saving;
    const made = fs.existsSync(file) ? apart(before, await sharp(file).removeAlpha().raw().toBuffer()).far : null;
    said.push({ wait, answer, made });
    await canvasesBack(since);
  }
  console.log("during", JSON.stringify(said));
  for (const { wait, answer, made } of said) {
    expect.soft(answer, `after ${wait} ms`).toBe("saved");
    expect.soft(made, `after ${wait} ms`).toBeLessThan(0.001);
  }
});

test("the graphics process stops: the window answers again by itself, with the edit", async ({}, testInfo) => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await pickTool(ctx.window, "none");
  await insertText(ctx.window, "Graphics stopped");
  await pointerAway();
  await rendered();
  await ctx.window.waitForTimeout(800);
  const [stageBefore, fileBefore] = [await stage(testInfo.outputPath("stage-before.png")), await saved("stopped-before.png")];
  const [was, since] = [await gpuPid(ctx.app), await backs()];
  stopGpu(was);
  const from = Date.now();
  const held = path.join(tmp, "stopped-held.png");
  let saving;
  try {
    // The save begins with it stopped, and draws: as on that night.
    saving = ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p).then(() => "saved", (error) => String(error)), held);
    await expect.poll(() => gpuPid(ctx.app), { timeout: 60_000, message: "the stopped process was not ended" }).not.toBe(was);
  } finally {
    try { process.kill(was, "SIGKILL"); } catch { /* ended by the app */ }
  }
  expect(await saving).toBe("saved");
  console.log("held for", Date.now() - from, "ms");
  expect(apart(fileBefore, await sharp(held).removeAlpha().raw().toBuffer()).far).toBeLessThan(0.001);
  await canvasesBack(since);
  await stageBack(stageBefore, testInfo.outputPath("stage-after.png"));
  await ctx.window.keyboard.press("ControlOrMeta+z"); // the edit can be gone on with
  await rendered();
  expect(apart(fileBefore, await saved("stopped-undone.png")).far).toBeGreaterThan(0.001);
});

test("a window held by a dialog of its own, with the graphics well, is left alone", async () => {
  test.setTimeout(60_000);
  const was = await gpuPid(ctx.app);
  // As long as it is open the page answers nothing, and uses no CPU.
  const asked = new Promise((resolve) => { ctx.window.once("dialog", resolve); });
  const answer = ctx.window.evaluate(() => window.confirm("held"));
  const dialog = await asked;
  await new Promise((resolve) => { setTimeout(resolve, 20_000); });
  expect(await gpuPid(ctx.app)).toBe(was);
  await dialog.accept();
  expect(await answer).toBe(true);
});
