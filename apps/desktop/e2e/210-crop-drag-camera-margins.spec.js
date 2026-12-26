// A camera template's margins are so many of the camera's units, and the camera grows with
// a crop wider than the photo (机模 · 上下): a crop drag works them out again for every
// crop it comes to. Cmd+Z or Shift+Cmd+Z pressed while a side of the crop is held puts
// another step under the drag, with other margins. The drag goes on with the state it
// began with, and works its margins out from the document it began on. Until 2026-12-18
// they were written as they were after the undo or redo, for a camera of another size:
// the released crop had them thinner around the camera, nearly gone at a very wide crop,
// and the artboard on screen was of another shape.
//
// A margin typed into the artboard's panel and not entered is a step once the photo is
// clicked, on the way to Crop: no crop drag begins on margins that are no step yet.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, pickTool } = require("./helpers/app");
const { mockupOf } = require("./helpers/document");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const R5 = { IFD0: { Make: "Canon", Model: "Canon EOS R5" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
const EDGES = ["top", "right", "bottom", "left"];
// Where the south side is held to, in fractions of the crop box as it was when it was
// taken hold of: first, and after the undo or redo. Well above the crop's least height.
const [FIRST, LAST] = [0.75, 0.65];

let ctx;
let tmp;
let made = 0;

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const topField = () => window().locator('[data-frame-canvas] [title="Top"] input');

async function rendered() {
  await call("waitForRender");
  return state();
}

// A 3:2 Canon EOS R5 photo of its own, in the editor, its crop free, in 机模 · 上下.
async function framed() {
  made += 1;
  const file = path.join(tmp, `r5-${made}.jpg`);
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 90, g: 96, b: 104 } } }).withExif(R5).jpeg({ quality: 90 }).toFile(file);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const row = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
  await openEditorOn(window(), row, "crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  await call("setAspect", "free");
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("free");
  await pickTool(window(), "artboard");
  const before = (await rendered()).historyIndex;
  await call("applyFramePreset", "camera-screen-stack");
  await expect.poll(async () => (await state()).historyIndex).toBe(before + 1);
  await expect.poll(async () => mockupOf(await state())?.id ?? null).toBe("canon-eos-r5");
  return rendered();
}

// Top = 20 in the artboard's panel, entered: a step.
async function topOf20() {
  const { historyIndex } = await rendered();
  await topField().click();
  await topField().selectText();
  await window().keyboard.type("20");
  await window().keyboard.press("Enter");
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  await expect.poll(async () => (await state()).board.size.pad.top).toBeCloseTo(0.2, 9);
  return rendered();
}

// The artboard where Properties shows it, once it stays there.
async function onScreen() {
  let last = null;
  await expect.poll(async () => {
    const now = await rendered();
    const still = !!last && ["x", "y", "width", "height"].every((key) => Math.abs(now.outputRect[key] - last.outputRect[key]) < 0.01);
    last = now;
    return still;
  }).toBe(true);
  return last;
}

// In Crop, the south side held and dragged to FIRST, then `between` with the
// button still down, then to LAST and let go: what is there once the release is step
// `index`, and its artboard on screen in Properties.
async function dragSouth(index, between = async () => {}) {
  const atStart = await pickTool(window(), "crop");
  const handle = window().locator('[data-crop-handle="s"]');
  const at = await handle.boundingBox();
  const box = await handle.locator("..").boundingBox();
  const x = at.x + at.width / 2;
  await window().mouse.move(x, at.y + at.height / 2);
  await window().mouse.down();
  await window().mouse.move(x, box.y + box.height * FIRST, { steps: 6 });
  await expect.poll(async () => (await state()).photo.geometry.crop.h).toBeLessThan(atStart.photo.geometry.crop.h);
  await between();
  await window().mouse.move(x, box.y + box.height * LAST, { steps: 6 });
  await window().mouse.up();
  await expect.poll(async () => (await state()).historyIndex).toBe(index);
  await pickTool(window(), "artboard");
  return onScreen();
}

// The same crop, the same artboard on screen, and the same margins for it.
function expectSame(released, control) {
  for (const key of ["cx", "cy", "w", "h"]) expect(released.photo.geometry.crop[key], `crop.${key}`).toBeCloseTo(control.photo.geometry.crop[key], 9);
  // Wider than the photo, clear of the crop's least height: the camera is larger there.
  expect(released.photo.geometry.crop.h).toBeGreaterThan(0.15);
  expect(released.photo.geometry.crop.h).toBeLessThan(0.8);
  const margins = `top ${released.board.size.pad.top} against ${control.board.size.pad.top}`;
  for (const key of ["x", "y", "width", "height"]) {
    expect(Math.abs(released.outputRect[key] - control.outputRect[key]), `the artboard's ${key} on screen, ${margins}`).toBeLessThanOrEqual(1);
  }
  for (const edge of EDGES) expect(released.board.size.pad[edge], edge).toBeCloseTo(control.board.size.pad[edge], 6);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-crop-margins-")));
  ctx = await launchApp({ testName: "crop-drag-camera-margins" });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (ctx && (await call("getEditorOpen"))) await expectSoundDocument(window());
});

test("a margin typed and not entered is a step once the photo is clicked, and Crop opens on it", async () => {
  await framed();
  const { historyIndex } = await rendered();
  await topField().click();
  await topField().selectText();
  await window().keyboard.type("20");
  await expect.poll(async () => (await state()).board.size.pad.top).toBeCloseTo(0.2, 9);
  expect((await rendered()).historyIndex).toBe(historyIndex);
  await expect(topField()).toBeFocused();

  await window().locator("[data-editor-photo-pan-hotspot]").click();
  await expect.poll(async () => (await state()).selectedIds).toEqual(["photo"]);
  expect((await rendered()).historyIndex).toBe(historyIndex + 1);
  await window().getByTestId("image-crop").click();
  await expect.poll(async () => (await state()).mode).toBe("crop");
  const inCrop = await rendered();
  expect(inCrop.historyIndex).toBe(historyIndex + 1);
  expect(inCrop.board.size.pad.top).toBeCloseTo(0.2, 9);
});

test("Cmd+Z while a side of the crop is held: the released crop has the margins of a drag without it", async () => {
  await framed();
  const controlMargins = await topOf20();
  const control = await dragSouth(controlMargins.historyIndex + 1);

  await framed();
  const margins = await topOf20();
  // The release is a step in the place of the margins' that was undone.
  const released = await dragSouth(margins.historyIndex, async () => {
    await window().keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(margins.historyIndex - 1);
  });
  expectSame(released, control);
});

test("Shift+Cmd+Z while a side of the crop is held: the released crop has the margins of a drag without it", async () => {
  const controlAt = await framed();
  const control = await dragSouth(controlAt.historyIndex + 1);

  const at = await framed();
  await topOf20();
  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(at.historyIndex);
  // The release is a step after the margins' that was redone.
  const released = await dragSouth(at.historyIndex + 2, async () => {
    await window().keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(at.historyIndex + 1);
  });
  expectSame(released, control);
});
