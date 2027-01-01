// Crop driven by the mouse — handles, pan, wheel zoom and the angle
// ruler. 18-editor-transform covers the same state through buttons and the
// backdoor; the pointer paths (useCropTool.beginCropResize / beginImagePan /
// handlePointerMove, useViewportWheel, AngleRuler's pointer handlers,
// cropMath.symmetricResize) had never run under e2e (coverage report B4).
// Coordinates: getState().cropRect is in viewport space; the viewport's
// bounding box turns it into page coordinates for Playwright's mouse.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, openEditorOn, closeEditor, expectSoundDocument, openTool } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { putLayers } = require("./helpers/document");
const { ensureFixture } = require("./fixtures/make-fixture");

let ctx;
let fixturePath;
let narrowDir; // the last test's photo and saves
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const history = async () => {
  const { historyIndex, historyLength } = await state();
  return [historyIndex, historyLength];
};
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");

async function geometry() {
  const box = await viewport().boundingBox();
  const s = await state();
  const r = s.cropRect;
  return {
    s, box, r,
    page: (x, y) => ({ x: box.x + x, y: box.y + y }),
    // Handle divs are 24 px squares glued to the frame's corners/edges.
    handle: (key) => {
      const cx = key.includes("w") ? r.x + 12 : key.includes("e") ? r.x + r.width - 12 : r.x + r.width / 2;
      const cy = key.includes("n") ? r.y + 12 : key.includes("s") ? r.y + r.height - 12 : r.y + r.height / 2;
      return { x: box.x + cx, y: box.y + cy };
    },
  };
}

async function drag(from, to, steps = 12) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps });
  await ctx.window.mouse.up();
}

// A slider the pointer dragged gives its focus up once the drag is handled
// (ui/pointerFocus.js): on a timer, or before the next key if a key comes
// first. On a busy runner input and test commands go ahead of timers, and the
// give-up was still pending when a test focused the slider itself: the first
// key then took that focus away, and both arrow keys reached the page instead
// (CI, 2026-12-01). Wait for the give-up, then focus the slider.
async function focusAfterDrag(slider) {
  await expect.poll(() => slider.evaluate((el) => document.activeElement === el), { timeout: 5_000 }).toBe(false);
  await slider.focus();
  await expect.poll(() => slider.evaluate((el) => document.activeElement === el)).toBe(true);
}

test.beforeAll(async () => {
  fixturePath = await ensureFixture();
  ctx = await launchApp({ testName: "crop-mouse" });
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "crop");
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free"));
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("free");
});

test.afterEach(() => expectSoundDocument(ctx.window));

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (narrowDir) fs.rmSync(narrowDir, { recursive: true, force: true });
});

test("dragging a corner handle shrinks the crop symmetrically and records one undo step", async () => {
  const before = await geometry();
  const from = before.handle("se");
  await drag(from, { x: from.x - 80, y: from.y - 60 });
  const after = await geometry();
  expect(after.r.width).toBeLessThan(before.r.width - 100);
  expect(after.r.height).toBeLessThan(before.r.height - 80);
  // Symmetric about the centre: the box's midpoint does not move.
  expect(Math.abs((after.r.x + after.r.width / 2) - (before.r.x + before.r.width / 2))).toBeLessThan(2);
  expect(after.s.historyLength).toBe(before.s.historyLength + 1);
  await expect(ctx.window.locator("[data-crop-handle]")).toHaveCount(8);
});

test("an edge handle changes one dimension only while the aspect is free", async () => {
  const before = await geometry();
  const from = before.handle("e");
  await drag(from, { x: from.x - 50, y: from.y + 40 });
  const after = await geometry();
  expect(after.r.width).toBeLessThan(before.r.width - 60);
  expect(Math.abs(after.r.height - before.r.height)).toBeLessThan(2);
});

test("a fixed aspect keeps the ratio through a corner drag", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
  const before = await geometry();
  expect(Math.abs(before.r.width - before.r.height)).toBeLessThan(2);
  const from = before.handle("nw");
  await drag(from, { x: from.x + 40, y: from.y + 10 });
  const after = await geometry();
  expect(after.r.width).toBeLessThan(before.r.width);
  expect(Math.abs(after.r.width - after.r.height)).toBeLessThan(2);
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free"));
});

test("the wheel zooms the view, box and photo together about the crop centre: the crop is the same, and it is no step", async () => {
  const before = await geometry();
  const centre = before.page(before.r.x + before.r.width / 2, before.r.y + before.r.height / 2);
  await ctx.window.mouse.move(centre.x, centre.y);
  // A small turn (deltaY 20 is about x1.06): the tests after this one drag the
  // crop's handles, which a full notch (x1.35) pushes out of a small window.
  await ctx.window.mouse.wheel(0, -20);
  await expect.poll(async () => (await state()).imageZoom, { timeout: 5_000 }).toBeGreaterThan(before.s.imageZoom * 1.05);
  const after = await geometry();
  const factor = after.s.imageZoom / before.s.imageZoom;
  expect(after.r.width / before.r.width).toBeCloseTo(factor, 2);
  expect(after.r.height / before.r.height).toBeCloseTo(factor, 2);
  expect(Math.abs((after.r.x + after.r.width / 2) - (before.r.x + before.r.width / 2))).toBeLessThan(1);
  expect(after.s.photo.geometry.crop).toEqual(before.s.photo.geometry.crop);
  // A pan of the photo is a step 160 ms after the wheel's last event.
  await ctx.window.waitForTimeout(300);
  expect(await history()).toEqual([before.s.historyIndex, before.s.historyLength]);
});

test("dragging inside the crop pans the photo and leaves the crop where it is", async () => {
  // setAspect re-centres a full-size crop, so shrink it first: the placement
  // clamp only leaves room to pan when the crop is smaller than the photo. By a share of
  // the box, so that its middle is clear of its handles on a small stage too.
  const full = await geometry();
  const corner = full.handle("se");
  await drag(corner, { x: corner.x - full.r.width * 0.2, y: corner.y - full.r.height * 0.2 });
  const before = await geometry();
  expect(before.r.width).toBeLessThan(before.s.imageRect.width - 100);
  // A south-east handle drag leaves the photo glued to the crop's top-left
  // corner, so the only slack is to the left/up; the clamp blocks the rest.
  const centre = before.page(before.r.x + before.r.width / 2, before.r.y + before.r.height / 2);
  await drag(centre, { x: centre.x - 30, y: centre.y - 20 });
  const after = await geometry();
  expect(after.r).toEqual(before.r);
  expect(before.s.imageOffsetX - after.s.imageOffsetX).toBeGreaterThan(20);
  expect(before.s.imageOffsetY - after.s.imageOffsetY).toBeGreaterThan(10);
  expect(after.s.historyLength).toBe(before.s.historyLength + 1);
});

test("beside the crop's box a drag pans the photo, and a click is done with Crop; at its edge a click is neither", async () => {
  // Smaller than the photo, as above: some of the photo shows beside the box.
  const full = await geometry();
  const corner = full.handle("se");
  await drag(corner, { x: corner.x - full.r.width * 0.2, y: corner.y - full.r.height * 0.2 });
  const before = await geometry();
  const beside = (px) => before.page(before.r.x + before.r.width + px, before.r.y + before.r.height / 2);
  await drag(beside(40), { x: beside(40).x - 20, y: beside(40).y - 10 });
  const panned = await geometry();
  expect(panned.r).toEqual(before.r);
  expect(before.s.imageOffsetX - panned.s.imageOffsetX).toBeGreaterThan(10);
  expect([panned.s.mode, panned.s.historyLength]).toEqual(["crop", before.s.historyLength + 1]);

  // Its handles are what is meant so near the box.
  const { x, y } = beside(8);
  await ctx.window.mouse.click(x, y);
  await ctx.window.waitForTimeout(100);
  expect((await state()).mode).toBe("crop");

  await ctx.window.mouse.click(beside(40).x, beside(40).y);
  await expect.poll(async () => (await state()).mode).toBe("properties");
  const left = await state();
  expect(left).toMatchObject({ panel: null, selectedIds: [] });
  expect(left.photo.geometry).toEqual(panned.s.photo.geometry);
  expect(await history()).toEqual([panned.s.historyIndex, panned.s.historyLength]);
  await openTool(ctx.window, "crop");
});

test("the angle ruler straightens by drag and double-click resets to 0°", async () => {
  const ruler = ctx.window.getByTestId("angle-ruler");
  await expect(ruler).toBeVisible();
  const box = await ruler.boundingBox();
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const before = await state();
  expect(before.photo.geometry.angle).toBe(0);
  // 600 px track over ±45° → 6.67 px per degree; +50 px ≈ +7.5°.
  await drag(centre, { x: centre.x + 50, y: centre.y });
  const turned = await state();
  expect(turned.photo.geometry.angle).toBeGreaterThan(6.5);
  expect(turned.photo.geometry.angle).toBeLessThan(8.5);
  expect(turned.historyLength).toBe(before.historyLength + 1);

  await ctx.window.mouse.dblclick(centre.x, centre.y);
  await expect.poll(async () => (await state()).photo.geometry.angle, { timeout: 5_000 }).toBe(0);
  expect((await state()).historyLength).toBe(before.historyLength + 2);
  expect((await state()).mode, "a press on the ruler is none beside the box").toBe("crop");

  // Undo walks the same timeline back to the straightened state.
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.angle, { timeout: 5_000 }).toBeCloseTo(turned.photo.geometry.angle, 1);
});

test("the export honours a mouse-made crop", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-crop-mouse-"));
  try {
    await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
    // getState().cropRect is the state ref, updated synchronously by the
    // aspect commit; the save path reads the latest RENDER's crop. On the CI
    // VM the render lagged and the export used the previous test's crop
    // (300×220 from a 512×384 source: 80 px off). Wait for the rendered one.
    await expect.poll(async () => {
      const r = (await state()).cropRectRendered;
      return r ? Math.abs(r.width - r.height) : Infinity;
    }, { timeout: 5_000 }).toBeLessThanOrEqual(1);
    const out = path.join(tmp, "square.jpg");
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    await expect.poll(() => fs.existsSync(out), { timeout: 20_000 }).toBe(true);
    const sharp = require("sharp");
    const meta = await sharp(out).metadata();
    expect(Math.abs(meta.width - meta.height)).toBeLessThanOrEqual(1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The image scale slider moves the photo live while it drags and records one
// undo step when it is let go. It used to record every step of the drag:
// one drag filled the 80-step history, and Undo could no longer reach the
// edits made before it.
test("a zoom slider drag is one undo step, and Undo goes back to before it", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  // In a low window the panel's list ends over the "Saved" of the test before.
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  const before = await state();
  await ctx.window.mouse.move(box.x + 4, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(box.x + box.width * 0.3, y, { steps: 15 });
  // Mid-drag: the photo has zoomed, nothing is recorded yet.
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(before.imageZoom + 0.1);
  expect((await state()).historyIndex).toBe(before.historyIndex);
  await ctx.window.mouse.move(box.x + box.width * 0.6, y, { steps: 15 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(before.imageZoom + 0.5);
  const after = await state();
  expect(after.historyIndex).toBe(before.historyIndex + 1);
  expect(after.historyLength).toBe(before.historyIndex + 2);

  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(before.imageZoom, 3);

  // A key press on the slider is a step of its own. It steps from the value
  // the slider shows, which the undo's render sets a task later than the
  // state: wait for it.
  await focusAfterDrag(slider);
  await expect.poll(() => slider.evaluate((el) => Number(el.value))).toBeCloseTo(before.imageZoom, 2);
  const keyed = await state();
  const shown = await slider.evaluate((el) => Number(el.value));
  await ctx.window.keyboard.press("ArrowRight");
  await ctx.window.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state()).historyIndex).toBe(keyed.historyIndex + 2);
  expect((await state()).imageZoom).toBeCloseTo(shown + 0.02, 3);
});

// A drag of the slider that comes back to where it began is no step, and what was undone
// before it can still be redone. The crop it comes back to has to be the one it left to
// the bit, at the smallest zoom of a straightened photo too.
test("a zoom slider drag out and back to its end records nothing and keeps the redo steps", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  // As in the test below: turned already when the spec runs in order.
  if (Math.abs((await state()).photo.geometry.angle) <= 1) await drag(zero, { x: zero.x + 50, y: zero.y });
  await slider.evaluate((el) => el.blur());
  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  await drag({ x: box.x + 4, y }, { x: box.x - 40, y });
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const smallest = await state();
  // A step to redo.
  await ctx.window.getByRole("button", { name: "Flip H" }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(!smallest.photo.geometry.orient.flop);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(smallest.photo.geometry.orient.flop);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const before = await state();
  expect(before.historyIndex).toBe(before.historyLength - 2);

  await ctx.window.mouse.move(box.x + 4, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(box.x + box.width * 0.5, y, { steps: 10 });
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(before.imageZoom + 1);
  await ctx.window.mouse.move(box.x - 40, y, { steps: 10 });
  await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(before.imageZoom, 6);
  await ctx.window.mouse.up();
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  expect((await state()).photo.geometry.crop).toEqual(before.photo.geometry.crop);
  expect(await history()).toEqual([before.historyIndex, before.historyLength]);
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(!before.photo.geometry.orient.flop);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(before.photo.geometry.orient.flop);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
});

// A key released on the focused slider without moving it records nothing. The
// slider reports every key up as the end of a gesture, and recording the live
// state there cut off the redo steps. The live state differed from the step it was
// on in a smaller window, which raised the zoom of a straightened photo held at its
// smallest; a window's size is no part of the edit any more. It still does while the
// ruler is held.
test("a key released on the focused zoom slider keeps the redo steps, in a smaller window too", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  // Turned by the angle ruler test when the spec runs in order. Run on its
  // own (a retry starts the editor afresh) it turns the photo itself.
  if (Math.abs((await state()).photo.geometry.angle) <= 1) await drag(zero, { x: zero.x + 50, y: zero.y });
  expect(Math.abs((await state()).photo.geometry.angle)).toBeGreaterThan(1);
  // A slider that already has the focus, from the keyboard (an earlier test),
  // keeps it through a drag; focusAfterDrag wants one the drag focused.
  await slider.evaluate((el) => el.blur());
  // The slider all the way down: the smallest zoom the turned box allows.
  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  await drag({ x: box.x + 4, y }, { x: box.x - 40, y });
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const smallest = await state();
  await ctx.window.mouse.move(box.x + 4, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(box.x + box.width * 0.6, y, { steps: 10 });
  await ctx.window.mouse.up();
  const zoomed = await state();
  expect(zoomed.imageZoom).toBeGreaterThan(smallest.imageZoom + 1);

  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(smallest.imageZoom, 6);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const before = await state();
  expect(before.historyIndex).toBe(before.historyLength - 2); // the zoom, to redo
  const size = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const minimum = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  try {
    await ctx.app.evaluate(({ BrowserWindow }, target) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(...target);
    }, [size[0] - 160, size[1] - 120]); // both, whichever the photo is fitted by
    await expect.poll(async () => (await state()).stageBounds.height).toBeLessThan(before.stageBounds.height - 60);
    await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
    // The photo is smaller on screen, and nothing of the edit is another.
    const smaller = await state();
    expect(smaller.photo.geometry, "geometry").toEqual(before.photo.geometry);
    for (const key of ["imageZoom", "historyIndex", "historyLength"]) expect(smaller[key], key).toEqual(before[key]);

    await focusAfterDrag(slider);
    await ctx.window.keyboard.press("Shift");
    await ctx.window.keyboard.press("Meta");
    expect(await history()).toEqual([before.historyIndex, before.historyLength]);
    await ctx.window.evaluate(() => window.__afterframeTest.redo());
    await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(zoomed.imageZoom, 3);
    expect((await state()).photo.geometry.crop).toEqual(zoomed.photo.geometry.crop);
  } finally {
    await ctx.app.evaluate(({ BrowserWindow }, was) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(...was.minimum);
      win.setSize(...was.size);
    }, { size, minimum });
  }
  await expect.poll(async () => Math.abs((await state()).stageBounds.height - smallest.stageBounds.height)).toBeLessThan(2);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());

  // The ruler held, which is no step yet: the key does not make it one.
  await ctx.window.mouse.move(zero.x, zero.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(zero.x + 100, zero.y, { steps: 6 });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeGreaterThan(13);
  const held = await state();
  expect([held.historyIndex, held.historyLength]).toEqual([before.historyIndex + 1, before.historyLength]);
  await slider.focus();
  await ctx.window.keyboard.press("Shift");
  await ctx.window.keyboard.press("Meta");
  expect(await history()).toEqual([before.historyIndex + 1, before.historyLength]);
  await ctx.window.mouse.up();
  await expect.poll(history).toEqual([before.historyIndex + 2, before.historyLength + 1]);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.angle).toBe(zoomed.photo.geometry.angle);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
});

// Undo while the slider is still being dragged: the drag so far becomes a
// step and is what Undo takes back. Before, the zoom was dropped and the
// step before it undone as well.
test("Undo in the middle of a zoom slider drag undoes the drag, not the step before it", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  const before = await state();
  await ctx.window.getByRole("button", { name: "Flip H" }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(!before.photo.geometry.orient.flop);
  const flipped = await state();
  expect(flipped.historyIndex).toBe(before.historyIndex + 1);

  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  await ctx.window.mouse.move(box.x + 4, y);
  await ctx.window.mouse.down();
  // Somewhere the zoom, which the flip keeps, has not been yet: the test
  // before went to 0.6.
  const awayFromFlipped = async () => Math.abs((await state()).imageZoom - flipped.imageZoom);
  await ctx.window.mouse.move(box.x + box.width * 0.3, y, { steps: 10 });
  await expect.poll(awayFromFlipped).toBeGreaterThan(3);
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await ctx.window.mouse.up();

  await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(flipped.imageZoom, 3);
  const undone = await state();
  expect(undone.photo.geometry.orient.flop).toBe(flipped.photo.geometry.orient.flop);
  expect(undone.historyIndex).toBe(flipped.historyIndex);
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await expect.poll(awayFromFlipped).toBeGreaterThan(3);
});

// Redo while the slider is still being dragged: the drag so far becomes a
// step first, which leaves nothing to redo. Before, the redo restored the
// step it held and the drag was lost.
test("Redo in the middle of a zoom slider drag keeps the drag", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  const before = await state();
  await ctx.window.getByRole("button", { name: "Flip H" }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(!before.photo.geometry.orient.flop);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(before.photo.geometry.orient.flop);
  const waiting = await state();
  expect(waiting.historyLength).toBe(waiting.historyIndex + 2); // the flip, to redo

  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  await ctx.window.mouse.move(box.x + 4, y);
  await ctx.window.mouse.down();
  // Somewhere the zoom has not been yet (the drag above went to 0.3), so
  // the drag is an edit of its own.
  await ctx.window.mouse.move(box.x + box.width * 0.7, y, { steps: 10 });
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(waiting.imageZoom + 1);
  const dragged = await state();
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await ctx.window.mouse.up();

  const after = await state();
  expect(after.imageZoom).toBeCloseTo(dragged.imageZoom, 3);
  expect(after.photo.geometry.orient.flop).toBe(before.photo.geometry.orient.flop);
  expect(after.historyIndex).toBe(waiting.historyIndex + 1);
  expect(after.historyLength).toBe(after.historyIndex + 1);
});

// It closes and reopens the editor. A drag cut off by Esc (the first leaves
// Crop, with the drag so far a step, and the second closes the editor before
// the slider sees the mouse let go) leaves nothing behind for the next photo.
// A wheel zoom is no step, and what the slider's step is undone to
// has it. A pan by the wheel still waiting to be recorded (160 ms) when the slider
// moves is recorded as its own step first, so the slider step after it can be
// undone alone.
test("a slider drag cut off by closing leaves nothing behind; a wheel zoom before a slider step stays when that is undone, and a wheel pan is its own step", async () => {
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  let box = await slider.boundingBox();
  await ctx.window.mouse.move(box.x + 4, box.y + box.height / 2);
  await ctx.window.mouse.down();
  const { historyIndex } = await state();
  await ctx.window.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 5 });
  expect((await state()).historyIndex).toBe(historyIndex);
  await ctx.window.keyboard.press("Escape");
  await expect.poll(async () => (await state()).mode).toBe("properties");
  expect(await state()).toMatchObject({ panel: null, historyIndex: historyIndex + 1 });
  await expectSoundDocument(ctx.window);
  await ctx.window.keyboard.press("Escape");
  await ctx.window.mouse.up();
  await ctx.window.locator("[data-layer='confirm']").getByRole("button", { name: "Don’t Save" }).click();
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);

  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "crop");
  await expect(slider).toBeVisible();

  const g = await geometry();
  const centre = g.page(g.r.x + g.r.width / 2, g.r.y + g.r.height / 2);
  await slider.focus();
  await ctx.window.mouse.move(centre.x, centre.y);
  await ctx.window.mouse.wheel(0, -240);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(g.s.imageZoom + 0.05);
  const wheeled = await state();
  await ctx.window.keyboard.press("ArrowRight");
  await expect.poll(history).toEqual([g.s.historyIndex + 1, g.s.historyIndex + 2]);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.crop).toEqual(wheeled.photo.geometry.crop);
  expect((await state()).imageZoom).toBe(wheeled.imageZoom);

  // A square, which has room to pan in.
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const square = await state();
  await ctx.window.mouse.wheel(60, 0);
  await expect.poll(async () => (await state()).photo.geometry.crop.cx).toBeGreaterThan(square.photo.geometry.crop.cx + 0.01);
  const panned = await state();
  await ctx.window.keyboard.press("ArrowRight");
  // Two steps, the wheel's and the key's. With the wheel left pending, the
  // key's release recorded both as one and the timer found nothing left.
  await expect.poll(async () => (await state()).historyIndex).toBe(square.historyIndex + 2);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).photo.geometry.crop).toEqual(panned.photo.geometry.crop);
});

// The wheel's zoom is the view's alone, however far in and whatever the angle, and a pan
// there stops at the photo's edges as at any zoom: no empty corner is saved.
test("zoomed in as far as it goes, the wheel and a pan leave a straightened crop inside the photo", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + 50, y: zero.y });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeGreaterThan(6.5);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const before = await state();
  // How far outside the photo the turned box reaches, in the photo's widths.
  const outside = ({ photo: { geometry: { crop, angle: freeAngle } }, imageRect }) => {
    const ratio = imageRect.height / imageRect.width;
    const [w, h] = [crop.w, crop.h * ratio];
    const rad = (Math.abs(freeAngle) * Math.PI) / 180;
    const halfX = (w * Math.cos(rad) + h * Math.sin(rad)) / 2;
    const halfY = (w * Math.sin(rad) + h * Math.cos(rad)) / 2;
    const cy = crop.cy * ratio;
    return Math.max(halfX - crop.cx, crop.cx + halfX - 1, halfY - cy, cy + halfY - ratio);
  };
  expect(outside(before)).toBeLessThan(1e-6);

  await ctx.window.evaluate(() => window.__afterframeTest.setView({ zoom: 20 }));
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const at = await viewport().boundingBox();
  const { placement } = await state();
  const middle = { x: at.x + placement.centerX, y: at.y + placement.centerY };
  await ctx.window.mouse.move(middle.x, middle.y);
  await ctx.window.mouse.wheel(0, -120);
  await ctx.window.waitForTimeout(300);
  const zoomed = await state();
  expect(zoomed.imageZoom).toBeCloseTo(20, 6);
  expect(zoomed.photo.geometry.crop).toEqual(before.photo.geometry.crop);
  expect(await history()).toEqual([before.historyIndex, before.historyLength]);

  for (const by of [-300, 600]) {
    const { photo: { geometry: { crop } } } = await state();
    await drag(middle, { x: middle.x + by, y: middle.y + by / 2 });
    await expect.poll(async () => (await state()).photo.geometry.crop.cx).not.toBe(crop.cx);
    expect(outside(await state()), `panned by ${by}`).toBeLessThan(1e-6);
  }
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-crop-zoomed-"));
  try {
    const out = path.join(tmp, "zoomed.png");
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    await expect.poll(() => fs.existsSync(out), { timeout: 20_000 }).toBe(true);
    const { data, info } = await require("sharp")(out).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // Every pixel of the photo has 80 of blue; an empty one is see-through, black or white.
    for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]]) {
      const i = (y * info.width + x) * info.channels;
      expect(data[i + 3], `the corner at ${x}, ${y}`).toBe(255);
      expect(Math.abs(data[i + 2] - 80), `the corner at ${x}, ${y}: blue ${data[i + 2]}`).toBeLessThan(30);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Where a mark is in a picture (raw RGB): the middle of its pixels and how many
// there are, looking only inside `within`, in the picture's pixels.
function findMark({ data, info }, isMark, within = { left: 0, top: 0, right: info.width, bottom: info.height }) {
  let x = 0;
  let y = 0;
  let count = 0;
  for (let j = Math.max(0, Math.ceil(within.top)); j < Math.min(info.height, within.bottom); j++) {
    for (let i = Math.max(0, Math.ceil(within.left)); i < Math.min(info.width, within.right); i++) {
      const p = (j * info.width + i) * info.channels;
      if (!isMark(data[p], data[p + 1], data[p + 2])) continue;
      x += i + 0.5;
      y += j + 0.5;
      count++;
    }
  }
  return { x: x / count, y: y / count, count };
}

// Last: it opens a photo of its own. The photo turns under the upright crop
// box, so a narrow box can be longer than the photo is high (here by a sixth).
// The save used to hold it to the photo's height: its two ends were missing
// from the file, though Crop showed them.
test("a straightened photo keeps the whole of a narrow crop when saved", async () => {
  const sharp = require("sharp");
  narrowDir = fs.mkdtempSync(path.join(os.tmpdir(), "af-crop-narrow-"));
  // Grey, with a red and a blue disc on the line that stands upright at 45°,
  // 525 px either side of the middle: past half the photo's height (500),
  // inside half the box (about 585).
  const W = 2000;
  const H = 1000;
  const reach = 525 * Math.SQRT1_2;
  const marks = [
    { name: "red", x: W / 2 - reach, y: H / 2 - reach, rgb: [230, 20, 20], is: (r, g, b) => r > 150 && g < 100 && b < 100 },
    { name: "blue", x: W / 2 + reach, y: H / 2 + reach, rgb: [20, 20, 230], is: (r, g, b) => b > 150 && r < 100 && g < 100 },
  ];
  const pixels = Buffer.alloc(W * H * 3, 128);
  for (const mark of marks) {
    for (let y = Math.floor(mark.y - 20); y <= mark.y + 20; y++) {
      for (let x = Math.floor(mark.x - 20); x <= mark.x + 20; x++) {
        if (Math.hypot(x + 0.5 - mark.x, y + 0.5 - mark.y) <= 20) pixels.set(mark.rgb, (y * W + x) * 3);
      }
    }
  }
  const photo = path.join(narrowDir, "marked.jpg");
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(photo);
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 10_000 },
  ).toBeTruthy();
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, photo, "crop");
  // The stage as wide as it goes: beside the layers panel, in a small window, the box below
  // would be narrower than a crop can be (48 px).
  await ctx.window.evaluate(() => window.__afterframeTest.setLayersPanel(false));
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free"));
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("free");
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());

  // Full height × 1:5, by the right handle: the box's edge goes where the
  // pointer is, and the box stays centred.
  const whole = await geometry();
  const middle = { x: whole.r.x + whole.r.width / 2, y: whole.r.y + whole.r.height / 2 };
  await drag(whole.handle("e"), whole.page(middle.x + whole.r.height / 10, middle.y));
  await expect.poll(async () => Math.abs((await state()).cropRectRendered.width - whole.r.height / 5)).toBeLessThan(2);
  const narrow = await geometry();
  expect(Math.abs(narrow.r.height - whole.r.height)).toBeLessThan(1);

  // That left the photo's left end in the box: bring its middle there. Taken
  // a quarter of the way down, clear of the handles.
  const grab = narrow.page(middle.x, narrow.r.y + narrow.r.height / 4);
  const photoMiddle = narrow.s.imageRect.x + narrow.s.imageRect.width / 2;
  await drag(grab, { x: grab.x - (photoMiddle - middle.x), y: grab.y });
  await expect.poll(async () => {
    const { imageRect } = await state();
    return Math.abs(imageRect.x + imageRect.width / 2 - middle.x);
  }).toBeLessThan(2);

  // The angle ruler past its end: 45°. Then the scale slider all the way
  // down: the turned box just fits the photo, the upright one is longer.
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + ruler.width / 2 + 10, y: zero.y });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBe(45);
  const zoom = ctx.window.getByRole("slider", { name: /image scale/i });
  await zoom.scrollIntoViewIfNeeded(); // as above, in a low window
  const slider = await zoom.boundingBox();
  const track = { x: slider.x + 4, y: slider.y + slider.height / 2 };
  await drag(track, { x: track.x - 40, y: track.y });
  await expect.poll(async () => {
    const { cropRectRendered, imageRect } = await state();
    return cropRectRendered.height / imageRect.height;
  }).toBeGreaterThan(1.1);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());

  const { cropRectRendered: crop, imageRect, photo: { geometry: { angle: freeAngle } } } = await state();
  const scale = W / imageRect.width; // photo pixels per screen pixel
  const size = { width: crop.width * scale, height: crop.height * scale };
  expect(size.height).toBeGreaterThan(H * 1.1);
  // Where Crop's geometry puts a mark in the saved file.
  const rad = (freeAngle * Math.PI) / 180;
  const inFile = (mark) => {
    const u = mark.x - (crop.x + crop.width / 2 - imageRect.x) * scale;
    const v = mark.y - (crop.y + crop.height / 2 - imageRect.y) * scale;
    return {
      x: size.width / 2 + u * Math.cos(rad) - v * Math.sin(rad),
      y: size.height / 2 + u * Math.sin(rad) + v * Math.cos(rad),
    };
  };

  // And where Crop shows it, inside the box, once that is painted.
  await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const shot = await sharp(await captureElement(ctx.app, ctx.window, viewport()))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const kx = shot.info.width / whole.box.width;
  const ky = shot.info.height / whole.box.height;
  const boxInShot = {
    left: crop.x * kx, top: crop.y * ky, right: (crop.x + crop.width) * kx, bottom: (crop.y + crop.height) * ky,
  };
  const shown = marks.map((mark) => {
    const at = findMark(shot, mark.is, boxInShot);
    expect(at.count, `${mark.name} in Crop`).toBeGreaterThan(20);
    return { x: at.x / kx, y: at.y / ky };
  });

  async function expectWhole(file, label) {
    const saved = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(Math.abs(saved.info.width - size.width), `${label}: width ${saved.info.width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(saved.info.height - size.height), `${label}: height ${saved.info.height}`).toBeLessThanOrEqual(1);
    for (const [i, mark] of marks.entries()) {
      const at = findMark(saved, mark.is);
      expect(at.count, `${label}: ${mark.name}`).toBeGreaterThan(800); // a disc of 1257 px, blurred at its edge
      const expected = inFile(mark);
      expect(Math.hypot(at.x - expected.x, at.y - expected.y), `${label}: ${mark.name} at ${at.x}, ${at.y}`).toBeLessThan(3);
      // The same spot on screen, to two screen pixels.
      const off = Math.hypot(crop.x + at.x / scale - shown[i].x, crop.y + at.y / scale - shown[i].y);
      expect(off, `${label}: ${mark.name} in the file and in Crop`).toBeLessThan(2);
    }
    // The box is inside the turned photo: its corners are grey, not empty.
    for (const [left, top] of [[0, 0], [saved.info.width - 4, 0], [0, saved.info.height - 4], [saved.info.width - 4, saved.info.height - 4]]) {
      const corner = await sharp(file).removeAlpha().extract({ left, top, width: 4, height: 4 }).raw().toBuffer();
      const mean = corner.reduce((a, b) => a + b, 0) / corner.length;
      expect(Math.abs(mean - 128), `${label}: corner at ${left}, ${top}`).toBeLessThan(12);
    }
  }

  // No layers: the native path (sharp). The main process logs each save it
  // makes, and a renderer that fell back to the canvas would not add one.
  let mainLog = "";
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  const nativeFile = path.join(narrowDir, "native.jpg");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), nativeFile);
  await expect.poll(() => mainLog.includes(`→ ${nativeFile}`), { timeout: 20_000 }).toBe(true);
  await expectWhole(nativeFile, "native");

  // A small text layer, in the middle: the canvas path.
  await putLayers(ctx.window, [{
    id: "canvas-path", type: "text", text: "Hm", fontFamily: "Inter", fontSize: 24, fontWeight: 800, align: "center",
    fillMode: "solid", fillColor: "#303030", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0,
    opacity: 100, rotation: 0, glow: false, shadow: false, anchor: { u: 0.5, v: 0.5 },
  }]);
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const canvasFile = path.join(narrowDir, "canvas.jpg");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), canvasFile);
  await expect.poll(() => fs.existsSync(canvasFile), { timeout: 20_000 }).toBe(true);
  expect(mainLog.includes(`→ ${canvasFile}`)).toBe(false);
  await expectWhole(canvasFile, "canvas");
});
