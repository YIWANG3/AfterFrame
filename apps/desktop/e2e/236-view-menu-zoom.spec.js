// View ▸ Zoom In / Zoom Out / Actual Size, on ⌘= / ⌘- / ⌘0 (Ctrl elsewhere), zoom the
// picture in front (#778): the lightbox's photo, the editor's view, and in the gallery the
// thumbnails. Never the interface, which View ▸ Interface Scale and Settings scale (91),
// and nothing under a dialog.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, galleryCards, openEditorOn, openTool } = require("./helpers/app");

const STEP = 1.35; // utils/wheelZoom.js, a notch of the wheel
const PHOTO = [3000, 2000];
let ctx;
let tmp;
let photo;

const interfaceZoom = () => ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
// Synthetic key presses reach the page, not the native menu: the item is clicked the way its
// accelerator would.
const menu = (id) => ctx.app.evaluate(({ Menu, BrowserWindow }, itemId) => {
  Menu.getApplicationMenu().getMenuItemById(itemId).click(undefined, BrowserWindow.getAllWindows()[0]);
}, id);
// The number pad is caught in the main process (before-input-event), which Playwright's
// presses skip; sendInputEvent goes that way.
const numpad = (keyCode) => ctx.app.evaluate(({ BrowserWindow }, key) => {
  const modifiers = [process.platform === "darwin" ? "meta" : "control"];
  const contents = BrowserWindow.getAllWindows()[0].webContents;
  contents.sendInputEvent({ type: "keyDown", keyCode: key, modifiers });
  contents.sendInputEvent({ type: "keyUp", keyCode: key, modifiers });
}, keyCode);

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "view-menu-zoom" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-view-zoom-"));
  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: PHOTO[0], height: PHOTO[1], channels: 3, background: "#808080" } }).jpeg().toFile(photo);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 20_000 },
  ).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("the three items carry the keys", async () => {
  const items = await ctx.app.evaluate(({ Menu }) => ["view-zoom-in", "view-zoom-out", "view-actual-size"].map((id) => {
    const { label, accelerator } = Menu.getApplicationMenu().getMenuItemById(id);
    return [label, accelerator];
  }));
  expect(items).toEqual([["Zoom In", "CmdOrCtrl+="], ["Zoom Out", "CmdOrCtrl+-"], ["Actual Size", "CmdOrCtrl+0"]]);
});

test("in the gallery they size the thumbnails", async () => {
  const width = async () => (await galleryCards(ctx.window).first().boundingBox()).width;
  const size = () => ctx.window.evaluate(() => Number(localStorage.getItem("afterframe.pref.gallery.thumbSize") ?? 180));
  const before = await width();
  await menu("view-zoom-in");
  await menu("view-zoom-in");
  await expect.poll(size).toBe(220);
  await expect.poll(width).toBeGreaterThan(before);
  await menu("view-zoom-out");
  await menu("view-zoom-out");
  await expect.poll(size).toBe(180);
  await expect.poll(width).toBeCloseTo(before, 0);
  expect(await interfaceZoom()).toBe(1);
});

test("in the lightbox they zoom the photo, from the number pad too, and not under Settings", async () => {
  await galleryCards(ctx.window).first().dblclick();
  const lightbox = ctx.window.locator("[data-layer='lightbox']");
  const preview = lightbox.locator("[data-lightbox-layer='preview']");
  await expect(preview).toBeVisible({ timeout: 5_000 });
  const scale = () => preview.evaluate((image) => Number(/scale\(([^)]+)\)/.exec(image.style.transform)?.[1] || 0));
  // Fitted, and at rest: two reads agree.
  let fitted = 0;
  await expect.poll(async () => { const last = fitted; fitted = await scale(); return fitted > 0 && fitted === last; }).toBe(true);

  await menu("view-zoom-in");
  await expect.poll(scale).toBeCloseTo(fitted * STEP, 4);
  await menu("view-zoom-out");
  await expect.poll(scale).toBeCloseTo(fitted, 4);
  await menu("view-actual-size");
  await expect.poll(scale).toBe(1);
  await expect(lightbox.getByTitle(/reset to fit/i)).toHaveText("100%");

  await numpad("numadd");
  await expect.poll(scale).toBeCloseTo(STEP, 4);
  await numpad("numsub");
  await expect.poll(scale).toBeCloseTo(1, 4);
  await numpad("numadd");
  await numpad("num0");
  await expect.poll(scale).toBe(1);

  await ctx.window.keyboard.press("ControlOrMeta+,");
  await expect(ctx.window.getByTestId("ui-scale")).toBeVisible();
  await menu("view-zoom-in");
  await ctx.window.waitForTimeout(300);
  expect(await scale()).toBe(1);
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByTestId("ui-scale")).toHaveCount(0);

  expect(await interfaceZoom()).toBe(1);
  await ctx.window.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);
});

test("in the editor they zoom the view, in Crop its zoom, and are no step of the edit", async () => {
  await openEditorOn(ctx.window, photo, "photo");
  const width = async () => (await state()).outputRect.width;
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const { outputRect: fitted, historyLength } = await state();
  await menu("view-zoom-in");
  await expect.poll(width).toBeCloseTo(fitted.width * STEP, 1);
  await menu("view-zoom-out");
  await expect.poll(width).toBeCloseTo(fitted.width, 1);
  await menu("view-actual-size");
  await expect.poll(width).toBeCloseTo(PHOTO[0], 0);

  await openTool(ctx.window, "crop");
  const zoom = async () => (await state()).imageZoom;
  const before = await zoom();
  await menu("view-zoom-in");
  await expect.poll(zoom).toBeCloseTo(before * STEP, 4);
  await menu("view-actual-size");
  // The whole photo is the crop: its box is as wide as the photo.
  await expect.poll(async () => (await state()).cropRect.width).toBeCloseTo(PHOTO[0], 0);

  expect((await state()).historyLength).toBe(historyLength);
  expect(await interfaceZoom()).toBe(1);
  await closeEditor(ctx.window);
});
