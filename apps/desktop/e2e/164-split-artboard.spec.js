// The split tool cuts the artboard (docs/edit-document.md, section 11, R3): its panels
// are whole-pixel windows of the picture Save As writes, side by side with no seam, and
// what the panel reads is what the files are. Each export goes into a folder of its own:
// libvips keeps a file it has read open, and on Windows the app could not write that
// name again. Save As goes through the backdoor (⇧⌘S opens the system's panel).
// The photos are made here (helpers/slices.js), none in e2e/fixtures.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument } = require("./helpers/app");
const { readRaw } = require("./helpers/pixels");
const { stitch, sameRaster, windowOf, spanOf, writeWaves, registerPhoto } = require("./helpers/slices");

let ctx;
let tmp;
const photos = {};
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const split = () => backdoor("getSplitState");

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-split-artboard-"));
  ctx = await launchApp({ testName: "split-artboard" });
  // 3000 × 1000: four 3:4 panels of 750 cover it exactly.
  photos.wide = path.join(tmp, "wide.png");
  await writeWaves(photos.wide, { width: 3000, height: 1000 });
  await registerPhoto(ctx.window, photos.wide);
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) await expectSoundDocument(ctx.window);
});

// The editor just opened on the photo, in the split tool, with its region there. The
// panel ratio is remembered: without the one another test picked.
async function openSplit(photo) {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  return split();
}

// The panels, into a folder of their own: the files the export gives, and how it went.
async function exportTo(folder) {
  const dir = path.join(tmp, folder);
  fs.mkdirSync(dir);
  const files = await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir);
  expect(files, `the export to ${folder}`).toBeTruthy();
  return { files, last: await backdoor("lastSplitExport") };
}

async function saveAs(file) {
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
}

// The anchor of the others: the artboard's whole pixels are Save As's. A bare photo, not
// cropped or turned, goes to the main process, which cuts the very raster Save As writes.
test("a bare photo's panels, side by side, are the block of it Save As writes", async () => {
  const s = await openSplit(photos.wide);
  expect(s.aspectKey).toBe("3:4");
  expect(s.count).toBe(4);
  expect(s.board).toEqual({ w: 3000, h: 1000 });
  expect(s.windows).toEqual([0, 750, 1500, 2250].map((left) => ({ left, top: 0, width: 750, height: 1000 })));

  const { files, last } = await exportTo("reference");
  expect(last.route).toBe("sharp");
  expect(last.paths).toEqual(files.map((file) => file.path));
  expect(last.board).toEqual(s.board);
  expect(last.windows).toEqual(s.windows);
  for (const [i, file] of files.entries()) {
    expect([file.width, file.height], `panel ${i + 1}`).toEqual([last.windows[i].width, last.windows[i].height]);
  }

  const whole = path.join(tmp, "reference-whole.png");
  await saveAs(whole);
  const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
  expect([panels.width, panels.height]).toEqual([3000, 1000]);
  expect(sameRaster(panels, block)).toBe(true);
  // Each file is its own window: side by side the seams could move and the row still match.
  for (const [i, at] of last.windows.entries()) {
    const [panel, own] = await Promise.all([readRaw(last.paths[i]), windowOf(whole, at)]);
    expect(sameRaster(panel, own), `panel ${i + 1}`).toBe(true);
  }
});
