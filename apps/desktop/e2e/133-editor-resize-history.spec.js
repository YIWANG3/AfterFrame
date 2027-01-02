// The window's size is no part of the edit. The crop used to be kept in the window's
// pixels: a window made another size rewrote the state, every step of the history and
// what Reset goes back to, and moved a straightened crop that was at the photo's edge.
// Here all of it is the same in a smaller window, and a drag goes on there.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor } = require("./helpers/app");

const W = 1200;
const H = 800;
let ctx;
let tmp;
let fixturePath;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const edited = () => ctx.window.getByText("Edited", { exact: true });
const slider = () => ctx.window.getByRole("slider", { name: /image scale/i });

async function rendered() {
  await call("waitForRender");
  return state();
}

// All of the edit there is here, where the history is, and the crop tool's zoom.
const work = ({ photo: { geometry: { crop, angle: freeAngle, orient: { q: quarterTurns }, aspect: aspectKey } }, imageZoom, historyIndex, historyLength }) => (
  { crop, freeAngle, quarterTurns, aspectKey, imageZoom, historyIndex, historyLength }
);

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

// The middle of the crop box, on the page.
async function middle() {
  const { placement } = await rendered();
  const at = await viewport().boundingBox();
  return { x: at.x + placement.centerX, y: at.y + placement.centerY };
}

// What a gesture leaves, one step further than `before`.
async function step(gesture) {
  const before = await rendered();
  await gesture();
  await expect.poll(async () => (await state()).historyLength).toBe(before.historyLength + 1);
  return rendered();
}

// A corner of the box, by its handle: until the box is this much of its size. It
// stays in the middle of the stage, so that the corner goes half of it.
async function holdCorner() {
  const { x, y, width, height } = await ctx.window.locator('[data-crop-handle="se"]').boundingBox();
  await ctx.window.mouse.move(x + width / 2, y + height / 2);
  await ctx.window.mouse.down();
}
async function shrinkBox(by) {
  const { cropRectRendered: box } = await rendered();
  const at = await middle();
  await holdCorner();
  await ctx.window.mouse.move(at.x + (box.width * by) / 2, at.y + (box.height * by) / 2, { steps: 12 });
  await ctx.window.mouse.up();
}

async function pan(dx, dy) {
  const at = await middle();
  await drag(at, { x: at.x + dx, y: at.y + dy });
}

async function wheelIn() {
  const { imageZoom } = await rendered();
  const at = await middle();
  await ctx.window.mouse.move(at.x, at.y);
  await ctx.window.mouse.wheel(0, -60);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(imageZoom * 1.1);
}

// `check` in a smaller window. (Smaller, as a CI display can refuse growth. That
// display is as wide as the app's narrowest window: there it is only less high.)
async function inSmallerWindow(check) {
  const size = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const minimum = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  const { stageBounds: before } = await rendered();
  try {
    await ctx.app.evaluate(({ BrowserWindow }, target) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(...target);
    }, [Math.max(size[0] - 160, minimum[0]), size[1] - 120]);
    await expect.poll(async () => (await state()).stageBounds.height).toBeLessThan(before.height - 60);
    // Its width can be a measurement of its own.
    let last = null;
    await expect.poll(async () => {
      const now = JSON.stringify((await rendered()).placement);
      const still = now === last;
      last = now;
      return still;
    }).toBe(true);
    await check();
  } finally {
    await ctx.app.evaluate(({ BrowserWindow }, was) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(...was.minimum);
      win.setSize(...was.size);
    }, { size, minimum });
  }
  await expect.poll(async () => Math.abs((await state()).stageBounds.height - before.height)).toBeLessThan(2);
}

// Every step from the first, the way undo and redo show it, and back where it was.
async function everyStep() {
  const { historyIndex: at, historyLength } = await rendered();
  for (let i = at; i > 0; i--) await call("undo");
  const steps = [];
  for (let i = 0; i < historyLength; i++) {
    if (i) await call("redo");
    const { photo: { geometry: { crop, angle: freeAngle } }, imageZoom } = await rendered();
    steps.push({ crop, freeAngle, imageZoom });
  }
  for (let i = historyLength - 1; i > at; i--) await call("undo");
  await rendered();
  return steps;
}

async function save(name) {
  const file = path.join(tmp, name);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  // It says so, over the panel in a small window.
  const dismiss = ctx.window.getByTestId("toast-card").getByRole("button", { name: "Dismiss" });
  await expect.poll(async () => {
    await dismiss.first().click({ timeout: 500 }).catch(() => {});
    return dismiss.count();
  }).toBe(0);
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { pixels: data, size: [info.width, info.height] };
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-resize-history-"));
  fixturePath = path.join(tmp, "ramps.jpg");
  // Red says how far across the photo a pixel is, green how far down.
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) pixels.set([20 + (215 * x) / W, 20 + (215 * y) / H, 128], (y * W + x) * 3);
  }
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(fixturePath);
  ctx = await launchApp({ testName: "editor-resize-history" });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(() => openEditorOn(ctx.window, fixturePath, "crop"));
test.afterEach(() => closeEditor(ctx.window));

test("a window made smaller changes neither the crop nor a step, nor Reset, nor what is saved", async () => {
  const opened = await rendered();
  // The whole photo turned: the box is at its edges, where it used to be moved.
  await step(async () => {
    const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    // 600 px track over ±45°: +80 px is 12°.
    await drag(zero, { x: zero.x + 80, y: zero.y });
  });
  const cropped = await step(() => shrinkBox(0.6));
  const panned = await step(() => pan(-30, -20));
  expect(panned.photo.geometry.crop.cx).toBeGreaterThan(cropped.photo.geometry.crop.cx);
  await wheelIn();
  await step(() => shrinkBox(0.8));
  await step(() => call("setAspect", "1:1"));
  // A step to redo.
  await call("undo");
  const before = await rendered();
  expect(before.photo.geometry.angle).toBeCloseTo(12, 0);
  expect(before.historyIndex).toBe(before.historyLength - 2);
  const steps = await everyStep();
  expect(work(await rendered())).toEqual(work(before));
  // In no file yet, and in one: the window's size changes neither.
  await expect(edited()).toHaveCount(1);
  await inSmallerWindow(() => expect(edited()).toHaveCount(1));
  const saved = await save("before.png");
  await expect(edited()).toHaveCount(0);

  await inSmallerWindow(async () => {
    expect(work(await rendered())).toEqual(work(before));
    await expect(edited()).toHaveCount(0);
    expect(await everyStep()).toEqual(steps);
    const now = await save("smaller.png");
    expect(now.size).toEqual(saved.size);
    expect(now.pixels.equals(saved.pixels)).toBe(true);

    await shrinkBox(0.9); // in the place of the one to redo
    await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
    await expect(edited()).toHaveCount(1);
    await ctx.window.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(edited()).toHaveCount(0);
    const { photo: { geometry: { crop, angle: freeAngle } } } = await rendered();
    expect([crop, freeAngle]).toEqual([opened.photo.geometry.crop, 0]);
    expect(crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
  });
  await expect(edited()).toHaveCount(0);
});

test("a photo that was only looked at is not edited by the window's size, nor by the zoom", async () => {
  const opened = await rendered();
  expect(opened.historyLength).toBe(1);
  await wheelIn();
  const zoomed = await rendered();
  await inSmallerWindow(async () => {
    expect(work(await rendered())).toEqual({ ...work(opened), imageZoom: zoomed.imageZoom });
    await expect(edited()).toHaveCount(0);
  });
  // Reset has nothing to undo: only the zoom goes back.
  await ctx.window.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(async () => (await state()).imageZoom).toBe(opened.imageZoom);
  expect(work(await rendered())).toEqual(work(opened));
});

test("the photo held under the box goes on with the pointer in a smaller window", async () => {
  await step(() => shrinkBox(0.5));
  const before = await step(() => pan(-60, -40));
  const from = await middle();
  const was = await viewport().boundingBox();
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x - 20, from.y - 10, { steps: 6 });
  await expect.poll(async () => (await state()).photo.geometry.crop.cx).toBeGreaterThan(before.photo.geometry.crop.cx);

  await inSmallerWindow(async () => {
    const at = await viewport().boundingBox();
    const to = { x: from.x - 30, y: from.y - 18 };
    await ctx.window.mouse.move(to.x, to.y, { steps: 4 });
    // As far as the pointer is from where it took hold, on the photo as it is now.
    const dx = to.x - at.x - (from.x - was.x);
    const dy = to.y - at.y - (from.y - was.y);
    await expect.poll(async () => {
      const { photo: { geometry: { crop } }, imageRect } = await rendered();
      return Math.max(
        Math.abs((crop.cx - before.photo.geometry.crop.cx) * imageRect.width + dx),
        Math.abs((crop.cy - before.photo.geometry.crop.cy) * imageRect.height + dy),
      );
    }).toBeLessThan(1);
    const held = await rendered();
    expect([held.photo.geometry.crop.w, held.photo.geometry.crop.h]).toEqual([before.photo.geometry.crop.w, before.photo.geometry.crop.h]);
    expect(held.historyLength).toBe(before.historyLength);
    await ctx.window.mouse.up();
    await expect.poll(async () => (await state()).historyLength).toBe(before.historyLength + 1);
    await call("undo");
    expect((await rendered()).photo.geometry.crop).toEqual(before.photo.geometry.crop);
  });
});

test("a handle held goes on with the pointer in a smaller window", async () => {
  const before = await rendered();
  const { x, y } = await middle();
  const { width, height } = before.cropRectRendered;
  await holdCorner();
  await ctx.window.mouse.move(x + width * 0.4, y + height * 0.4, { steps: 6 });
  await expect.poll(async () => (await state()).photo.geometry.crop.w).toBeLessThan(0.9);

  await inSmallerWindow(async () => {
    const at = await viewport().boundingBox();
    const now = await middle();
    const to = { x: now.x + width * 0.2, y: now.y + height * 0.25 };
    await ctx.window.mouse.move(to.x, to.y, { steps: 4 });
    // The box's corner is where the pointer is.
    await expect.poll(async () => {
      const { cropRectRendered: box } = await rendered();
      return Math.max(Math.abs(at.x + box.x + box.width - to.x), Math.abs(at.y + box.y + box.height - to.y));
    }).toBeLessThan(2);
    const held = await rendered();
    // And its opposite one still the photo's.
    expect(held.photo.geometry.crop.cx - held.photo.geometry.crop.w / 2).toBeCloseTo(0, 6);
    expect(held.photo.geometry.crop.cy - held.photo.geometry.crop.h / 2).toBeCloseTo(0, 6);
    expect(held.historyLength).toBe(before.historyLength);
    await ctx.window.mouse.up();
    await expect.poll(async () => (await state()).historyLength).toBe(before.historyLength + 1);
    await call("undo");
    expect((await rendered()).photo.geometry.crop).toEqual(before.photo.geometry.crop);
  });
});

test("the zoom slider held is the same gesture in a smaller window, and one step", async () => {
  const before = await step(() => shrinkBox(0.6));
  await slider().focus();
  // Held, as a key is that repeats.
  for (let i = 0; i < 8; i++) await ctx.window.keyboard.down("ArrowRight");
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(before.imageZoom);
  const held = await rendered();
  expect(held.photo.geometry.crop.w).toBeLessThan(before.photo.geometry.crop.w);
  expect(held.historyLength).toBe(before.historyLength);

  await inSmallerWindow(async () => {
    expect(work(await rendered())).toEqual(work(held));
    await ctx.window.keyboard.up("ArrowRight");
    await expect.poll(async () => (await state()).historyLength).toBe(before.historyLength + 1);
    expect((await rendered()).photo.geometry.crop).toEqual(held.photo.geometry.crop);
    await call("undo");
    const undone = await rendered();
    expect([undone.photo.geometry.crop, undone.imageZoom]).toEqual([before.photo.geometry.crop, before.imageZoom]);
  });
});

// The layers panel opened and closed is the stage made narrower and wider again: none of
// the edit changes.
test("the layers panel opened and closed changes neither the crop nor a step, as a narrower window does not", async () => {
  await call("setLayersPanel", false);
  await expect.poll(async () => (await state()).stageBounds.left).toBe(0);
  await step(() => shrinkBox(0.6));
  const closed = await rendered();
  await expect(edited()).toHaveCount(1);

  await call("setLayersPanel", true);
  await expect.poll(async () => (await state()).stageBounds.left).toBe(264);
  const open = await rendered();
  expect(work(open)).toEqual(work(closed));
  await expect(edited()).toHaveCount(1);
  // The stage gives up 264 px on its left; its middle moves half that.
  expect(closed.stageBounds.width - open.stageBounds.width).toBeCloseTo(264, 6);
  expect(open.stageBounds.height).toBe(closed.stageBounds.height);
  expect(open.placement.centerX - closed.placement.centerX).toBeCloseTo(132, 6);

  await call("setLayersPanel", false);
  await expect.poll(async () => (await state()).stageBounds.left).toBe(0);
  const again = await rendered();
  expect(work(again)).toEqual(work(closed));
  expect(again.stageBounds).toEqual(closed.stageBounds);
  expect(again.placement).toEqual(closed.placement);
  await expect(edited()).toHaveCount(1);
});
