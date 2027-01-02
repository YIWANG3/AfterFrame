// The crop panel's Reset is of what the crop panel sets: the ratio, the angle, the turns
// and mirrors, and the crop. The margins with their background, the split and the LUT stay
// as they are: they used to go with it, the LUT apart. The split's slices stay unless the
// artboard's shape changes by more than 0.5% (R3): a region dragged on it is then the
// default one again, in the Reset's step. It is one step, and none where there is nothing
// to reset. A scroll or a zoom that is not recorded yet is a step before it.
//
// The frame panel's Reset is of the frame, and leaves what is on the photo. That goes
// by being deleted, which leaves the frame.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, lacks, pickTool } = require("./helpers/app");
const { comparable, mockupOf, putLayers } = require("./helpers/document");

const W = 1200;
const H = 800;
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };
const OPENED = { aspectKey: "free", freeAngle: 0, quarterTurns: 0, flipX: false, crop: WHOLE };

let ctx;
let tmp;
let fixturePath;
let camera; // the same picture with a camera, for the frame's texts, as the catalog has it
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const split = () => ctx.window.evaluate(() => window.__afterframeTest.getSplitState());
const lutState = () => ctx.window.evaluate(() => window.__afterframeTest.getLutState());
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const button = (name) => ctx.window.getByRole("button", { name, exact: true });
const edited = () => ctx.window.getByText("Edited", { exact: true });

async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}

// The edit, in what Reset is of and what it is not, and where the history is.
async function edit() {
  const s = await rendered();
  const { aspectKey, count, rect, auto } = await split();
  const { lut } = await lutState();
  return {
    geometry: {
      aspectKey: s.photo.geometry.aspect, freeAngle: s.photo.geometry.angle, quarterTurns: s.photo.geometry.orient.q, flipX: s.photo.geometry.orient.flop, crop: s.photo.geometry.crop,
    },
    kept: {
      pad: s.board.size.pad, bg: s.board.fill, aspect: s.board.size.aspect, photo: s.photo.style, mockup: mockupOf(s),
      split: { aspectKey, count, rect, auto }, lut,
    },
    zoom: s.imageZoom,
    at: [s.historyIndex, s.historyLength],
  };
}

// What a gesture leaves, one step further than before.
async function step(gesture) {
  const before = await rendered();
  await gesture();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  return rendered();
}

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

async function dragHandle(selector, dx, dy) {
  const { x, y, width, height } = await ctx.window.locator(selector).boundingBox();
  const at = { x: x + width / 2, y: y + height / 2 };
  await drag(at, { x: at.x + dx, y: at.y + dy });
}

// In Crop, with the wheel over the photo.
async function zoomIn() {
  const { imageZoom, placement } = await rendered();
  const at = await viewport().boundingBox();
  await ctx.window.mouse.move(at.x + placement.centerX, at.y + placement.centerY);
  await ctx.window.mouse.wheel(0, -60);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(imageZoom * 1.1);
}

// In Split: the region's corner dragged in.
async function dragRegion() {
  await expect(ctx.window.getByTestId("split-region")).toBeVisible();
  const { width } = (await split()).rect;
  await step(() => dragHandle('[data-testid="split-handle-se"]', -90, -45));
  expect((await split()).rect.width).toBeLessThan(width - 0.05);
}

// In the artboard's panel: margins of the photo's colours, with its corners rounded.
async function addMargins() {
  await step(() => ctx.window.locator('[data-bg-mode="palette"]').click());
  const { board: { size: { pad: canvasPad } }, photo: { style: canvasPhoto } } = await state();
  expect(canvasPad.top).toBeGreaterThan(0);
  expect(canvasPhoto.radius).toBeGreaterThan(0);
}

async function save(name) {
  const file = path.join(tmp, name);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-crop-reset-"));
  fixturePath = path.join(tmp, "ramps.jpg");
  // Red says how far across the photo a pixel is, green how far down.
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) pixels.set([20 + (215 * x) / W, 20 + (215 * y) / H, 128], (y * W + x) * 3);
  }
  const picture = sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 });
  await picture.clone().toFile(fixturePath);
  const cameraPath = path.join(tmp, "camera.jpg");
  await picture.clone().withExif({ IFD0: { Make: "Canon", Model: "Canon EOS R6m2" } }).toFile(cameraPath);
  ctx = await launchApp({ testName: "crop-reset" });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), cameraPath);
  await expect.poll(async () => {
    camera = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), cameraPath);
    return camera?.image_metadata?.camera_model;
  }, { timeout: 20_000 }).toBeTruthy();
  if (lacks("lut")) return;
  const pack = path.join(tmp, "Reset Pack");
  fs.mkdirSync(pack);
  const rows = [];
  for (const b of [1, 0]) for (const g of [1, 0]) for (const r of [1, 0]) rows.push(`${r} ${g} ${b}`);
  fs.writeFileSync(path.join(pack, "Invert.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
  const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
  expect(imported).toHaveLength(1);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  // The panel ratio is remembered: without the one another test picked.
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, fixturePath, "crop");
  await expect.poll(async () => (await state()).panel).toBe("crop");
});
test.afterEach(() => closeEditor(ctx.window));

test("the crop, the angle, the turns and mirrors go back; the margins, the split and the LUT stay; one undo brings it all back", async () => {
  const opened = await edit();
  expect([opened.geometry, opened.zoom]).toEqual([OPENED, 1]);

  // The margins and the 9:16 canvas first: that holds the artboard's shape through the
  // turns, mirrors, crop and Reset below, so the region dragged after them stays.
  await pickTool(ctx.window, "artboard");
  await addMargins();
  await step(() => ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "9:16" }).click());

  await pickTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-region")).toBeVisible();
  await step(() => button("1:1").click());
  await dragRegion();

  if (!lacks("lut")) {
    await pickTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    await step(() => ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Invert']").click());
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
  }

  const { kept } = await edit();
  expect(kept.split.aspectKey).toBe("1:1");
  expect(kept.split.auto).toBe(false);
  expect([kept.bg.mode, kept.aspect, kept.lut?.name]).toEqual(["palette", "9:16", lacks("lut") ? undefined : "Invert"]);
  const whole = await save("whole.png");
  expect(whole.size[0] / whole.size[1]).toBeCloseTo(9 / 16, 2);

  await pickTool(ctx.window, "crop");
  await step(() => button("90° R").click());
  await step(() => button("Flip H").click());
  await step(() => button("4:5").click());
  await step(async () => {
    const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    // 600 px track over ±45°: +80 px is 12°.
    await drag(zero, { x: zero.x + 80, y: zero.y });
  });
  await step(() => dragHandle('[data-crop-handle="se"]', -40, -50));
  await zoomIn();
  const before = await edit();
  expect(before.geometry).toMatchObject({ aspectKey: "4:5", freeAngle: expect.closeTo(12, 0), quarterTurns: 3, flipX: true });
  expect(before.geometry.crop.w).toBeLessThan(0.95);
  expect(before.zoom).toBeGreaterThan(1);
  await expect(edited()).toHaveCount(1);

  await step(() => button("Reset").click());
  expect(before.kept.split.auto).toBe(false);
  const after = await edit();
  expect(after).toEqual({ geometry: OPENED, kept, zoom: 1, at: [before.at[0] + 1, before.at[1] + 1] });
  expect(after.kept.split.auto).toBe(false);
  // What stays, the margins, the split and the LUT, is what whole.png was saved with.
  await expect(edited()).toHaveCount(0);

  // It is there in the panels it was set in, and in the file. Looking is no step.
  await pickTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-region")).toBeVisible();
  await expect(button("1:1")).toHaveAttribute("aria-pressed", "true");
  await expect(ctx.window.getByTestId("split-count")).toHaveText(String(kept.split.count));
  await pickTool(ctx.window, "artboard");
  await expect(ctx.window.locator('[data-bg-mode="palette"]')).toHaveAttribute("aria-pressed", "true");
  await expect(ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "9:16" })).toHaveAttribute("aria-pressed", "true");
  await pickTool(ctx.window, "crop");
  expect(await edit()).toEqual(after);
  const reset = await save("reset.png");
  expect(reset.size).toEqual(whole.size);
  let worst = 0;
  for (let i = 0; i < whole.pixels.length; i++) worst = Math.max(worst, Math.abs(whole.pixels[i] - reset.pixels[i]));
  expect(worst).toBeLessThan(4);

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(before.at[0]);
  expect(await edit()).toEqual({ ...before, at: [before.at[0], after.at[1]] });
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(after.at[0]);
  expect(await edit()).toEqual(after);
});

test("on the geometry the photo was opened with, only the zoom goes back, and what can be redone stays", async () => {
  await pickTool(ctx.window, "artboard");
  await addMargins();
  await pickTool(ctx.window, "crop");
  await step(() => button("90° R").click());
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(0);
  await zoomIn();
  const before = await edit();
  expect(before.at).toEqual([1, 3]);

  await expect(button("Reset")).toBeEnabled();
  await button("Reset").click();
  await expect.poll(async () => (await state()).imageZoom).toBe(1);
  expect(await edit()).toEqual({ ...before, zoom: 1 });
  await expect(edited()).toHaveCount(1);

  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
});

// A turn back gives the artboard its shape again, and the region dragged on the turned
// one is the default again in that turn's step (R3's 0.5% rule): there is nothing of the
// split for Reset to make a step of.
test("a region that Split made anew is no step of Reset's", async () => {
  await step(() => button("90° R").click());
  await pickTool(ctx.window, "split");
  await dragRegion();
  await pickTool(ctx.window, "crop");
  await step(() => button("90° L").click());
  await pickTool(ctx.window, "split");
  await expect.poll(async () => (await split()).rect.width).toBeCloseTo(1, 2);
  await pickTool(ctx.window, "crop");
  await zoomIn();
  const before = await edit();
  expect(before.geometry).toEqual(OPENED);
  await button("Reset").click();
  await expect.poll(async () => (await state()).imageZoom).toBe(1);
  expect(await edit()).toEqual({ ...before, zoom: 1 });
});

// Without a ratio canvas the artboard is the crop: Reset gives it the photo's shape again,
// and a region dragged on the cropped one is the default again, in the Reset's step.
test("of a cropped photo, Reset makes a dragged region the default one again in its step, and one undo brings both back", async () => {
  await step(() => dragHandle('[data-crop-handle="se"]', -160, -20));
  await pickTool(ctx.window, "split");
  await dragRegion();
  await pickTool(ctx.window, "crop");
  const dragged = await edit();
  expect(dragged.geometry.crop.w).toBeLessThan(0.9);
  expect(dragged.kept.split.auto).toBe(false);

  await step(() => button("Reset").click());
  const after = await edit();
  expect(after.geometry).toEqual(OPENED);
  expect(after.kept.split.auto).toBe(true);
  expect(after.at).toEqual([dragged.at[0] + 1, dragged.at[1] + 1]);

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(dragged.at[0]);
  expect(await edit()).toEqual({ ...dragged, at: [dragged.at[0], after.at[1]] });
});

// In one go, as a scroll is recorded only a moment after it rests.
test("a scroll that moved the photo just before is a step of its own, which the undo goes back to", async () => {
  await step(() => dragHandle('[data-crop-handle="se"]', -80, -60));
  const cropped = await rendered();
  const { panned, reset } = await ctx.window.evaluate(() => {
    const stage = document.querySelector("[data-editor-viewport='true']");
    stage.dispatchEvent(new WheelEvent("wheel", { deltaX: 30, bubbles: true, cancelable: true }));
    const seen = window.__afterframeTest.getState();
    [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Reset").click();
    return { panned: seen, reset: window.__afterframeTest.getState() };
  });
  expect(panned.photo.geometry.crop.cx).toBeGreaterThan(cropped.photo.geometry.crop.cx);
  expect(panned.historyIndex).toBe(cropped.historyIndex);
  expect(reset.photo.geometry.crop).toEqual(WHOLE);
  expect(reset.historyIndex).toBe(cropped.historyIndex + 2);
  await rendered();
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(cropped.historyIndex + 1);
  expect((await rendered()).photo.geometry.crop).toEqual(panned.photo.geometry.crop);
});

// The scale slider records its step when the key is let go.
test("a zoom by an arrow key still held down is a step of its own, which the undo goes back to", async () => {
  const cropped = await step(() => dragHandle('[data-crop-handle="se"]', -80, -60));
  await ctx.window.getByRole("slider", { name: /image scale/i }).focus();
  await ctx.window.keyboard.down("ArrowRight");
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(cropped.imageZoom + 0.004);
  const held = await rendered();
  expect(held.photo.geometry.crop.w).toBeLessThan(cropped.photo.geometry.crop.w); // the box stays, over less of the photo
  expect(held.historyIndex).toBe(cropped.historyIndex);
  await button("Reset").click();
  await expect.poll(async () => (await state()).historyIndex).toBe(cropped.historyIndex + 2);
  await ctx.window.keyboard.up("ArrowRight");
  const reset = await rendered();
  expect([reset.photo.geometry.crop, reset.imageZoom, reset.historyIndex]).toEqual([WHOLE, 1, cropped.historyIndex + 2]);

  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect([undone.photo.geometry.crop, undone.imageZoom, undone.historyIndex]).toEqual([held.photo.geometry.crop, held.imageZoom, cropped.historyIndex + 1]);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const before = await rendered();
  expect([before.photo.geometry.crop, before.imageZoom, before.historyIndex]).toEqual([cropped.photo.geometry.crop, cropped.imageZoom, cropped.historyIndex]);
});

// ── The frame panel's ────────────────────────────────────────────────────────

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const furthest = (a, b) => {
  expect(a.size).toEqual(b.size);
  let most = 0;
  for (let i = 0; i < a.pixels.length; i++) most = Math.max(most, Math.abs(a.pixels[i] - b.pixels[i]));
  return most;
};
// What of the frame is not a layer.
const canvasOf = (s) => ({ pad: s.board.size.pad, fill: s.board.fill, aspect: s.board.size.aspect, photo: s.photo.style, mockup: mockupOf(s) });
const ofFrame = (layer) => layer.kind !== "attached";

async function openWithCamera() {
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, camera, "frame");
}

// A wash, a sticker and a text. Back to the frame's panel, the text is selected as it is put on.
async function putOnPhoto() {
  const data = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer();
  await step(() => putLayers(ctx.window, [
    { id: "wash", type: "shape", name: "wash", mode: "solid", color: "#000000", opacity: 60, edge: "right", coverage: 0.2 },
    {
      id: "sticker", type: "image", src: `data:image/png;base64,${data.toString("base64")}`,
      natural: { w: 64, h: 64 }, scale: 0.2, anchor: { u: 0.3, v: 0.4 }, rotation: 0, opacity: 100,
    },
  ]));
  const put = await step(() => call("addTextLayer", "On the photo"));
  await call("selectLayers", ["frame"]);
  return put;
}

// The bar has the camera's name and its logo on it.
async function applyBar() {
  const framed = await step(() => call("applyFramePreset", "bar-id"));
  expect(framed.panel).toBe("frame");
  expect(framed.leaves.filter(ofFrame).map((layer) => layer.element)).toEqual(expect.arrayContaining(["model", "logo"]));
  expect(framed.board.size.pad.bottom).toBeGreaterThan(0.05);
  return framed;
}

// `press` again, with nothing left for it, is no step. One undo brings back what there was.
async function expectOneStep(press, before, after, file) {
  await press();
  const again = await rendered();
  expect([again.historyIndex, again.historyLength]).toEqual([after.historyIndex, after.historyLength]);
  await call("undo");
  const undone = await rendered();
  expect([undone.historyIndex, comparable(undone), canvasOf(undone)]).toEqual([before.historyIndex, comparable(before), canvasOf(before)]);
  expect(furthest(await save(`${file.name}-undone.png`), file)).toBeLessThan(4);
  await call("redo");
  const redone = await rendered();
  expect([comparable(redone), canvasOf(redone)]).toEqual([comparable(after), canvasOf(after)]);
  await expectSoundDocument(ctx.window);
}

test("the texts, stickers and washes on the photo, deleted at once, leave the frame", async () => {
  await openWithCamera();
  await applyBar();
  const frameAlone = await save("frame-alone.png");
  await call("undo");
  await rendered();

  await putOnPhoto();
  const before = await applyBar();
  expect(before.leaves.filter((layer) => !ofFrame(layer)).map(({ type }) => type)).toEqual(["shape", "image", "text"]);
  const both = { name: "text", ...(await save("text.png")) };
  expect(furthest(both, frameAlone)).toBeGreaterThan(60);

  await call("selectLayers", before.leaves.filter((layer) => !ofFrame(layer)).map(({ id }) => id));
  await expect.poll(async () => (await state()).panel).toBe("multi");
  const press = () => ctx.window.keyboard.press("Delete");
  const after = await step(press);
  expect(after.leaves).toEqual(before.leaves.filter(ofFrame));
  expect([canvasOf(after), after.panel]).toEqual([canvasOf(before), null]); // nothing selected
  await expect(edited()).toHaveCount(1);
  // The bar, the camera's name and its logo are in the file as they were.
  expect(furthest(await save("deleted.png"), frameAlone)).toBeLessThan(4);
  await expect(edited()).toHaveCount(0);
  await expectOneStep(press, before, after, both);
});

test("the frame panel's Reset takes the frame away, and leaves what is on the photo", async () => {
  await openWithCamera();
  const bare = await putOnPhoto();
  const photoAlone = await save("photo-alone.png");
  expect(photoAlone.size).toEqual([W, H]);

  const before = await applyBar();
  const both = { name: "frame", ...(await save("frame.png")) };
  expect(both.size[1]).toBeGreaterThan(H + 40);

  const press = () => button("Reset").click();
  const after = await step(press);
  expect(comparable(after)).toEqual(comparable(bare));
  expect([canvasOf(after), after.panel]).toEqual([canvasOf(bare), "frame"]);
  // Neither the bar nor anything on it is in the file.
  expect(furthest(await save("frame-reset.png"), photoAlone)).toBeLessThan(4);
  await expectOneStep(press, before, after, both);
});
