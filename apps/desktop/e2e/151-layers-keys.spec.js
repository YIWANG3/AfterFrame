// The arrow keys nudge what is selected (docs/edit-document.md 8.11): a screen pixel, ten
// with Shift, whatever panel of what is selected is open. A key held down is one step however
// long, and each press another. What can't be moved on the canvas is not nudged either, and
// the arrows a slider, a field or the photo's LUTs have stay theirs. A row clicked or dragged in
// the layers panel leaves the arrows to the nudge; only a row the keyboard is on walks
// the tree (150).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, lacks, openTool } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

let ctx;
let tmp;
let photo;
let squarePicture;

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const press = (keys) => window().keyboard.press(keys);
const panel = () => window().getByTestId("layers-panel");
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const selected = async () => [...(await state()).selectedIds].sort();
const focusedRow = () => window().evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);
const anyFocusRing = () => window().evaluate(() => !!document.querySelector(":focus-visible"));
const nodeNow = async (id) => {
  const [board] = (await call("getDocument")).artboards;
  const photoNode = board.children.find((node) => node.id === board.driver);
  return board.children.find((node) => node.id === id) ?? photoNode.children.find((node) => node.id === id) ?? null;
};

async function rendered() {
  await call("waitForRender");
  return state();
}

// Where a layer is shown, as a fraction of the output on screen, and that output's size.
async function placeOf(id) {
  const s = await rendered();
  const { x, y } = s.displayLayers.find((layer) => layer.id === id);
  return { x, y, width: s.outputRect.width, height: s.outputRect.height };
}

// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  return rendered();
}

// What does nothing to the edit: no step after a while to make one in, the document as it was.
async function nothing(edit) {
  const before = await rendered();
  const doc = await call("getDocument");
  await edit();
  await window().waitForTimeout(400);
  expect((await rendered()).historyIndex, "no step").toBe(before.historyIndex);
  expect(await call("getDocument"), "nothing moved").toEqual(doc);
}

// A square on the photo, its middle at `u` across it and halfway down.
const square = (id, u) => ({
  id, type: "image", src: squarePicture, natural: { w: 64, h: 64 },
  scale: 0.1, anchor: { u, v: 0.5 }, rotation: 0, opacity: 100, outlineWidth: 0, shadow: false, glow: false,
});

// The editor on the photo, with two squares on it and the last one selected.
async function open() {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, "none");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  await step(() => call("putLayers", [square("left", 0.3), square("right", 0.7)]));
  await call("selectLayers", ["right"]);
  await expect.poll(selected).toEqual(["right"]);
  return rendered();
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-layers-keys-")));
  ctx = await launchApp({ testName: "layers-keys", layersPanel: "open" });

  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 90, g: 96, b: 104 } } })
    .withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);
  const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
  squarePicture = `data:image/png;base64,${png.toString("base64")}`;

  const { layersPanel } = await open();
  expect(layersPanel.shown, "the panel shown beside the stage").toBe(true);
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("an arrow moves what is selected a screen pixel, ten with Shift; held down it is one step, each press another", async () => {
  await open();
  const start = await placeOf("right");
  const left = await placeOf("left");

  await step(() => press("ArrowRight"));
  let at = await placeOf("right");
  expect(at.x - start.x, "a pixel to the right").toBeCloseTo(1 / start.width, 6);
  expect(at.y).toBe(start.y);
  expect(await placeOf("left"), "what is not selected stays").toEqual(left);

  await step(() => press("Shift+ArrowDown"));
  let now = await placeOf("right");
  expect(now.y - at.y, "ten down").toBeCloseTo(10 / start.height, 6);
  expect(now.x).toBe(at.x);

  // Held down: a keydown repeated, longer than a run of a layer's waits (350 ms), then let go.
  at = now;
  const held = await rendered();
  await window().keyboard.down("ArrowLeft");
  for (let i = 0; i < 4; i++) {
    await window().waitForTimeout(150);
    await window().keyboard.down("ArrowLeft");
  }
  await window().waitForTimeout(500);
  expect((await rendered()).historyIndex, "no step while it is held").toBe(held.historyIndex);
  await window().keyboard.up("ArrowLeft");
  await expect.poll(async () => (await state()).historyIndex).toBe(held.historyIndex + 1);
  now = await placeOf("right");
  expect(at.x - now.x, "five pixels to the left").toBeCloseTo(5 / start.width, 6);
  await window().waitForTimeout(400);
  expect((await rendered()).historyIndex, "one step").toBe(held.historyIndex + 1);

  // Pressed twice: two steps; one undo takes back the second.
  at = now;
  await step(async () => {
    await press("ArrowUp");
    await press("ArrowUp");
  }, 2);
  expect(at.y - (await placeOf("right")).y).toBeCloseTo(2 / start.height, 6);
  await step(() => call("undo"), -1);
  expect(at.y - (await placeOf("right")).y).toBeCloseTo(1 / start.height, 6);
  expect(await selected()).toEqual(["right"]);

  // Both selected, with the stickers open too, which leave them selected.
  await call("selectLayers", ["left", "right"]);
  await openTool(window(), "stickers");
  expect(await selected()).toEqual(["left", "right"]);
  const before = [await placeOf("left"), await placeOf("right")];
  await step(() => press("ArrowRight"));
  const after = [await placeOf("left"), await placeOf("right")];
  for (const i of [0, 1]) expect(after[i].x - before[i].x).toBeCloseTo(1 / before[i].width, 6);
});

test("what can't be dragged on the canvas is not nudged: a locked layer, the photo, the artboard, the template; nor in Crop", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const instance = await panel().locator('[data-layer-kind="instance"]').getAttribute("data-layer-id");

  await step(() => rowOf("left").getByTestId("layer-lock").click());
  for (const ids of [["left"], ["photo"], ["artboard"], [instance]]) {
    await call("selectLayers", ids);
    await expect.poll(selected).toEqual([...ids].sort());
    await nothing(async () => {
      await press("ArrowRight");
      await press("Shift+ArrowDown");
    });
  }

  // The template's element is moved as a drag moves it, while the template is not locked.
  const model = (await rendered()).artboardLayers.find(({ element }) => element === "model").id;
  await call("selectLayers", [model]);
  const from = await placeOf(model);
  await step(() => press("ArrowRight"));
  const moved = (await placeOf(model)).x - from.x;
  expect(moved, "about a pixel").toBeGreaterThan(0.5 / from.width);
  expect(moved).toBeLessThan(1.5 / from.width);

  await call("selectLayers", ["right"]);
  await openTool(window(), "crop");
  await nothing(() => press("ArrowRight"));
});

test("the arrows a slider or a field has stay theirs", async () => {
  await open();
  const start = await placeOf("right");

  // A slider the keyboard is on steps; the square stays.
  const opacity = window().getByRole("slider", { name: "Opacity", exact: true });
  await opacity.focus();
  await step(() => press("ArrowLeft"));
  await expect.poll(() => opacity.evaluate((el) => Number(el.value))).toBe(99);
  expect(await placeOf("right")).toEqual(start);
  await opacity.blur();

  // Naming a row: the arrow moves the caret.
  await rowOf("right").dblclick();
  const field = rowOf("right").locator("input");
  await expect(field).toBeFocused();
  await nothing(() => press("ArrowLeft"));
  await expect(field).toBeFocused();
  await press("Escape");
  await expect(field).toHaveCount(0);
});

test("with the photo's LUTs open the arrows go through them, and nothing is nudged", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  const cube = (f) => {
    const rows = [];
    for (let b = 0; b < 5; b++) for (let g = 0; g < 5; g++) for (let r = 0; r < 5; r++) rows.push(f(r / 4, g / 4, b / 4).map((v) => v.toFixed(6)).join(" "));
    return `TITLE "e2e"\nLUT_3D_SIZE 5\n${rows.join("\n")}\n`;
  };
  const pack = path.join(tmp, "Keys Pack");
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, "Invert.cube"), cube((r, g, b) => [1 - r, 1 - g, 1 - b]));
  fs.writeFileSync(path.join(pack, "Swap RB.cube"), cube((r, g, b) => [b, g, r]));
  expect((await window().evaluate((p) => window.mediaWorkspace.importLuts([p]), pack)).failed).toEqual([]);

  // With a picture selected they are that picture's; with nothing, the photo's.
  await open();
  await call("selectLayers", []);
  await openTool(window(), "lut");
  await call("refreshLuts");
  const cells = window().locator("[data-lut-cell]:not([data-lut-cell^='builtin:'])");
  await expect(cells).toHaveCount(2, { timeout: 10_000 });
  const [first, second] = await cells.evaluateAll((els) => els.map((el) => el.dataset.lutName));
  await cells.first().click();
  await expect.poll(async () => (await call("getLutState")).lut?.name, { timeout: 5_000 }).toBe(first);
  expect(await selected(), "the photo's").toEqual(["photo"]);
  const square = await nodeNow("right");

  await press("ArrowRight");
  await expect.poll(async () => (await call("getLutState")).lut?.name, { timeout: 5_000 }).toBe(second);
  expect(await nodeNow("right"), "the square stays").toEqual(square);

  // The square selected closes them: the arrow is its again, and the LUT stays.
  await call("selectLayers", ["right"]);
  await expect.poll(async () => (await state()).page).toBe(null);
  const start = await placeOf("right");
  await step(() => press("ArrowRight"));
  expect((await placeOf("right")).x - start.x).toBeCloseTo(1 / start.width, 6);
  expect((await call("getLutState")).lut?.name).toBe(second);
});

test("a row clicked, and at once an arrow: no ring, the layer moved, the selection where it was", async () => {
  await open();
  const start = await placeOf("left");
  await rowOf("left").click();
  await press("ArrowRight");
  await expect.poll(async () => (await placeOf("left")).x - start.x).toBeCloseTo(1 / start.width, 6);
  expect(await anyFocusRing(), "no focus ring").toBe(false);
  expect(await selected()).toEqual(["left"]);
});

test("a row dragged with the mouse, and at once an arrow: the layer moved, the selection not walked through the tree", async () => {
  await open();
  // `right` is drawn over `left`: its row is the upper one. `left` dropped on its upper half goes on top.
  expect((await rendered()).attachedLayers).toEqual(["left", "right"]);
  const target = await rowOf("right").boundingBox();
  await step(() => rowOf("left").dragTo(rowOf("right"), { targetPosition: { x: target.width / 2, y: target.height * 0.25 } }));
  expect((await rendered()).attachedLayers, "dragged on top").toEqual(["right", "left"]);

  const start = await placeOf("right");
  await step(() => press("ArrowRight"));
  expect((await placeOf("right")).x - start.x).toBeCloseTo(1 / start.width, 6);
  expect(await selected()).toEqual(["right"]);
  expect(await focusedRow(), "the dragged row gave its focus up").toBe(null);
});
