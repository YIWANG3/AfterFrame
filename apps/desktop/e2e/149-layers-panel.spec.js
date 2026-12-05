// The editor's layers panel (docs/edit-document.md 8.1, 8.2 and section 11's U1): every
// layer of the edit in one tree on the left, in the order they are drawn, the last on top.
//
// It starts with what the panel has to keep as it is, checked on the saved file: what is
// later among the photo's layers is drawn over what is earlier, and on the artboard what
// the user put there is drawn over the template's lines. Then the panel: its rows, beside
// the stage in CI's window, collapsed and remembered, the wheel, ⌘ click and the keys.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, atCiWindow, closeApp, openEditorOn, closeEditor, expectSoundDocument, lacks } = require("./helpers/app");
const { stageBox } = require("./helpers/stage");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
// A camera, for the template's lines.
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

let ctx;
let tmp;
let photo;
let saves = 0;
const squares = {}; // a picture of one colour, as a data URL, by its name

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const viewport = () => window().locator("[data-editor-viewport='true']");

// The panel and its rows: only its own, the Text and Frame tools list some of them too
// until they no longer do.
const panel = () => window().getByTestId("layers-panel");
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const rowIds = () => panel().locator("[data-layer-row]").evaluateAll((els) => els.map((el) => el.dataset.layerId));
const collapseButton = () => panel().getByTestId("layers-panel-collapse");
const openButton = () => window().getByTestId("layers-panel-open");
const remembered = () => window().evaluate(() => localStorage.getItem("afterframe.pref.editor.layersPanel"));
const focusedRow = () => window().evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);
const selected = async () => [...(await state()).selectedIds].sort();
const addText = () => window().getByTitle("Add text layer", { exact: true }).click();

async function drag(from, to) {
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  await window().mouse.move(to.x, to.y, { steps: 12 });
  await window().mouse.up();
}

async function rendered() {
  await call("waitForRender");
  return state();
}

// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  return rendered();
}

// The editor on the photo, in a tool.
async function open(tool = "text") {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, tool);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

async function dismissToasts() {
  const toasts = window().getByTestId("toast-card");
  await expect.poll(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
    return toasts.count();
  }, { timeout: 15_000 }).toBe(0);
}

// The edit saved: its pixels, [r, g, b] at fractions of it (`at`) and in a box of
// fractions of it (`inBox`).
async function save() {
  const file = path.join(tmp, `${saves += 1}.png`);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await dismissToasts();
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const at = (fx, fy) => pixel(Math.floor(fx * info.width), Math.floor(fy * info.height));
  // A px in from the box's edges.
  const inBox = ({ x, y, w, h }) => {
    const out = [];
    for (let py = Math.ceil(y * info.height) + 1; py < Math.floor((y + h) * info.height) - 1; py++) {
      for (let px = Math.ceil(x * info.width) + 1; px < Math.floor((x + w) * info.width) - 1; px++) out.push(pixel(px, py));
    }
    return out;
  };
  return { at, inBox, width: info.width, height: info.height };
}

// Which of the colours a pixel is, or what it is.
function colourOf(pixel) {
  const named = Object.entries({ red: RED, blue: BLUE, grey: GREY }).find(([, c]) => c.every((v, i) => Math.abs(v - pixel[i]) <= 24));
  return named ? named[0] : `rgb(${pixel.join(", ")})`;
}

// How many of `pixels` are well off the colour most of them are: what is drawn on a ground
// of one colour.
function drawnOn(pixels) {
  const counts = new Map();
  for (const pixel of pixels) counts.set(pixel.join(), (counts.get(pixel.join()) ?? 0) + 1);
  const ground = [...counts].sort(([, a], [, b]) => b - a)[0][0].split(",").map(Number);
  return pixels.filter((pixel) => pixel.some((v, i) => Math.abs(v - ground[i]) > 64)).length;
}

// A square of one colour, on the photo unless it is the user's own on the artboard
// (`fromPreset`). `scale` is its width in the photo's.
const square = (id, colour, over = {}) => ({
  id, type: "sticker", stickerPath: squares[colour], naturalWidth: 64, naturalHeight: 64,
  scale: 0.2, x: 0.5, y: 0.5, rotation: 0, opacity: 100, zPosition: 1, outlineWidth: 0, shadow: false, glow: false, ...over,
});

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-layers-panel-")));
  ctx = await launchApp({ testName: "layers-panel", layersPanel: "open" });

  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY[0], g: GREY[1], b: GREY[2] } } })
    .withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);

  for (const [name, [r, g, b]] of Object.entries({ red: RED, blue: BLUE })) {
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r, g, b, alpha: 1 } } }).png().toBuffer();
    squares[name] = `data:image/png;base64,${png.toString("base64")}`;
  }

  // Everything here is of the panel shown open: the stage keeps 280 px beside it, or it
  // shows collapsed.
  const { stageBounds, layersPanel } = await open();
  expect(layersPanel.shown, `the panel shown, in a viewport ${stageBounds.width + 440 + 264} px wide (440 + 264 + 280 at least)`).toBe(true);
  await closeEditor(window());
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("reference: of two squares on the photo that lie over each other, the later one is drawn on top", async () => {
  await open();
  // Side by side, each over half of the other: the middle of the photo is under both.
  const red = square("red-square", "red", { x: 0.45 });
  const blue = square("blue-square", "blue", { x: 0.55 });
  let s = await step(() => call("setTestLayers", [red, blue]));
  expect(s.attachedLayers).toEqual(["red-square", "blue-square"]);
  let file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "beside them, the red, both, the blue").toEqual(["grey", "red", "blue", "blue"]);

  s = await step(() => call("setTestLayers", [blue, red]));
  expect(s.attachedLayers).toEqual(["blue-square", "red-square"]);
  file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "the other way round").toEqual(["grey", "red", "red", "blue"]);
});

test("reference: a square the user put on the artboard is drawn over the template's lines", async () => {
  await open();
  // The camera's name where the template puts it, its letters in its box.
  let s = await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  let model = (await rendered()).artboardLayers.find(({ element }) => element === "model").box;
  expect(drawnOn((await save()).inBox(model)), "the camera's name is drawn in its box").toBeGreaterThan(20);
  await call("undo");
  await expect.poll(async () => (await state()).historyIndex).toBe(s.historyIndex - 1);
  await expect.poll(async () => (await state()).artboardLayers).toEqual([]);

  // The user's own, larger than the artboard will be, and then the template: put on under
  // what the user has there.
  s = await step(() => call("setTestLayers", [square("mine", "blue", { fromPreset: true, scale: 1.6 })]));
  expect(s.attachedLayers).toEqual([]);
  expect(s.artboardLayers.map(({ id, kind }) => [id, kind])).toEqual([["mine", "own"]]);
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  s = await rendered();
  expect(s.artboardLayers.at(-1).id, "drawn last").toBe("mine");
  model = s.artboardLayers.find(({ element }) => element === "model").box;

  const file = await save();
  const shown = file.inBox(model).map(colourOf);
  expect(shown.length).toBeGreaterThan(100);
  expect(shown.filter((colour) => colour !== "blue"), "none of the camera's name over the square").toEqual([]);
});

test("the panel lists the artboard, with the size it is saved at, and the photo; beside the stage, under the header", async () => {
  const s = await open();
  await expect(panel()).toBeVisible();
  expect(await rowIds()).toEqual(["artboard", "photo"]);
  await expect(rowOf("photo")).toHaveAttribute("data-layer-parent", "artboard");
  const card = await panel().boundingBox();
  const stage = await stageBox(window());
  expect(card.x + card.width, "the panel's right, the stage's left").toBeLessThanOrEqual(stage.x);
  // The viewport begins at the header's bottom.
  expect(card.y).toBeGreaterThanOrEqual((await viewport().boundingBox()).y + 8 - 1);
  expect(s.selectedIds).toEqual([]);
  // The size on the artboard's row is the saved file's.
  const file = await save();
  expect([file.width, file.height]).toEqual([W, H]);
  await expect(window().getByTestId("artboard-row")).toContainText(`${W} × ${H}`);
});

test("a text added is a row of the photo's, the last on top, and the one selected", async () => {
  await open();
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(1);
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(2);
  const [first, second] = (await rendered()).attachedLayers;
  expect(await rowIds()).toEqual(["artboard", "photo", second, first]);
  for (const id of [first, second]) {
    await expect(rowOf(id)).toHaveAttribute("data-layer-parent", "photo");
    await expect(rowOf(id)).toHaveAttribute("data-layer-depth", "2");
  }
  await expect(rowOf(second)).toHaveAttribute("aria-selected", "true");
  await expect(rowOf(first)).toHaveAttribute("aria-selected", "false");
});

test("a template is a row, closed; open, its elements, which can't be dragged; one clicked on the canvas opens it", async () => {
  await open("frame");
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const modelId = (await rendered()).artboardLayers.find(({ element }) => element === "model").id;
  const instance = panel().locator('[data-layer-kind="instance"]');
  await expect(instance).toHaveCount(1);
  await expect(instance).toHaveAttribute("aria-expanded", "false");
  await expect(instance).toHaveText(/^Frame · /);
  const elements = panel().locator('[data-layer-kind="element"]');
  await expect(elements).toHaveCount(0);

  await instance.getByRole("button", { name: "Expand", exact: true }).click();
  await expect(instance).toHaveAttribute("aria-expanded", "true");
  await expect(rowOf(modelId)).toBeVisible();
  const instanceId = await instance.getAttribute("data-layer-id");
  const listed = await elements.evaluateAll((els) => els.map((el) => [el.dataset.layerId, el.dataset.layerParent, el.getAttribute("draggable")]));
  expect(listed.length).toBeGreaterThan(1);
  expect(listed.filter(([, parent, draggable]) => parent !== instanceId || draggable !== "false"), "under the instance, not to be dragged").toEqual([]);

  // Closed again, and the camera's name clicked on the canvas: open, its row in sight and selected.
  await instance.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(elements).toHaveCount(0);
  const before = await rendered();
  await window().locator(`[data-editor-layer-wrapper="${modelId}"]`).locator("div").first().click();
  await expect.poll(async () => (await state()).selectedIds).toEqual([modelId]);
  await expect(instance).toHaveAttribute("aria-expanded", "true");
  await expect(rowOf(modelId)).toBeInViewport();
  await expect(rowOf(modelId)).toHaveAttribute("aria-selected", "true");
  expect((await rendered()).historyIndex, "a click is no edit").toBe(before.historyIndex);
});

test("the wheel over the rows scrolls them, and moves nothing of the photo", async () => {
  await open();
  const many = Array.from({ length: 40 }, (_, i) => square(`sq${i}`, i % 2 ? "red" : "blue", { x: 0.05 + i * 0.022, scale: 0.04 }));
  await step(() => call("setTestLayers", many));
  const list = panel().getByRole("tree");
  await expect.poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight + 100)).toBe(true);
  const before = await rendered();
  const box = await list.boundingBox();
  await window().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window().mouse.wheel(0, 240);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // A wheel on the stage would have zoomed by now, and a pan by it become a step.
  await window().waitForTimeout(400);
  const after = await rendered();
  expect([after.imageZoom, after.viewTransform, after.historyIndex]).toEqual([before.imageZoom, before.viewTransform, before.historyIndex]);
});

test("⌘ click (Ctrl on Windows) adds a layer to the selection and takes it away, on the panel and on the canvas", async () => {
  await open();
  await step(() => call("setTestLayers", [square("left", "red", { x: 0.3 }), square("right", "blue", { x: 0.7 })]));
  const before = await rendered();
  await rowOf("left").click();
  await expect.poll(selected).toEqual(["left"]);
  await rowOf("right").click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(selected).toEqual(["left", "right"]);
  await expect(rowOf("left")).toHaveAttribute("aria-selected", "true");
  await expect(rowOf("right")).toHaveAttribute("aria-selected", "true");
  await rowOf("right").click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(selected).toEqual(["left"]);

  const onCanvas = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
  await onCanvas("right").click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(selected).toEqual(["left", "right"]);
  await onCanvas("left").click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(selected).toEqual(["right"]);
  await expect(rowOf("left")).toHaveAttribute("aria-selected", "false");
  expect((await rendered()).historyIndex, "clicks are no edit").toBe(before.historyIndex);
});

test("Tab comes into the tree on the selected row; the arrows go through it with the selection, and its keys go to nothing else", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
  // A template is applied in the Frame tool; a text is added in the Text tool.
  await call("setTool", "text");
  await expect.poll(async () => (await state()).tool).toBe("text");
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(1);
  const [text] = (await rendered()).attachedLayers;
  const instance = panel().locator('[data-layer-kind="instance"]');
  const instanceId = await instance.getAttribute("data-layer-id");
  expect(await rowIds()).toEqual(["artboard", instanceId, "photo", text]);
  const into = async () => {
    await collapseButton().focus();
    await window().keyboard.press("Tab");
  };

  await into();
  expect(await focusedRow()).toBe(text);
  await window().keyboard.press("ArrowUp");
  await expect.poll(focusedRow).toBe("photo");
  await expect.poll(selected).toEqual(["photo"]);
  await window().keyboard.press("ArrowUp");
  await expect.poll(focusedRow).toBe(instanceId);
  await window().keyboard.press("ArrowRight");
  await expect(instance).toHaveAttribute("aria-expanded", "true");
  await window().keyboard.press("ArrowLeft");
  await expect(instance).toHaveAttribute("aria-expanded", "false");
  expect(await focusedRow()).toBe(instanceId);
  await window().keyboard.press("ArrowDown");
  await expect.poll(selected).toEqual(["photo"]);

  // In the crop tool Return on a row is not Done, and Space no hand.
  await call("setTool", "crop");
  await expect.poll(async () => (await state()).tool).toBe("crop");
  await into();
  expect(await focusedRow()).toBe("photo");
  const before = await rendered();
  await window().keyboard.press("Enter");
  await window().keyboard.down("Space");
  try {
    await window().waitForTimeout(300);
    await expect(viewport()).not.toHaveCSS("cursor", "grab");
  } finally {
    await window().keyboard.up("Space");
  }
  const after = await rendered();
  expect([after.tool, after.historyIndex]).toEqual(["crop", before.historyIndex]);
  expect(await focusedRow()).toBe("photo");
});

test("in the LUT tool the arrows on a row the keyboard is on go through the tree, not through the LUTs", async () => {
  test.skip(lacks("lut"), "this build has no LUT tool");
  const cube = (f) => {
    const rows = [];
    for (let b = 0; b < 5; b++) for (let g = 0; g < 5; g++) for (let r = 0; r < 5; r++) rows.push(f(r / 4, g / 4, b / 4).map((v) => v.toFixed(6)).join(" "));
    return `TITLE "e2e"\nLUT_3D_SIZE 5\n${rows.join("\n")}\n`;
  };
  const pack = path.join(tmp, "Panel Pack");
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, "Invert.cube"), cube((r, g, b) => [1 - r, 1 - g, 1 - b]));
  fs.writeFileSync(path.join(pack, "Swap RB.cube"), cube((r, g, b) => [b, g, r]));
  expect((await window().evaluate((p) => window.mediaWorkspace.importLuts([p]), pack)).failed).toEqual([]);

  await open("lut");
  await call("refreshLuts");
  const cells = window().locator("[data-lut-cell]");
  await expect(cells).toHaveCount(2, { timeout: 10_000 });
  const first = await cells.first().getAttribute("data-lut-name");
  await cells.first().click();
  await expect.poll(async () => (await call("getLutState")).lut?.name, { timeout: 5_000 }).toBe(first);

  await call("selectLayers", ["artboard"]);
  await collapseButton().focus();
  await window().keyboard.press("Tab");
  expect(await focusedRow()).toBe("artboard");
  await window().keyboard.press("ArrowDown");
  await expect.poll(selected).toEqual(["photo"]);
  await window().waitForTimeout(300);
  expect((await call("getLutState")).lut?.name).toBe(first);
});

test("in CI's window the panel is beside the stage: the angle ruler, Space and a drag, a sticker's box are of the stage; a larger UI collapses it", async () => {
  await open("crop");
  await atCiWindow(ctx, async () => {
    await expect.poll(async () => (await state()).stageBounds.width).toBe(1024 - 440 - 264);
    await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
    const card = await panel().boundingBox();
    const stage = await stageBox(window());
    expect(card.x + card.width).toBeLessThan(stage.x);

    // The angle ruler: 600 px over ±45°, its middle on the stage's.
    const ruler = await window().getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    expect(zero.x).toBeGreaterThan(card.x + card.width + 80);
    await step(() => drag(zero, { x: zero.x + 80, y: zero.y }));
    expect((await rendered()).freeAngle).toBeCloseTo(12, 0);

    // Space and a drag from the stage's left edge moves the view, and nothing of the edit.
    await call("setTool", "text");
    const before = await rendered();
    const from = { x: stage.clear.x + 6, y: stage.y + stage.height / 2 };
    await window().keyboard.down("Space");
    try {
      await expect(viewport()).toHaveCSS("cursor", "grab");
      await drag(from, { x: from.x + 60, y: from.y + 30 });
    } finally {
      await window().keyboard.up("Space");
    }
    await expect.poll(async () => (await state()).viewTransform.x).toBeCloseTo(before.viewTransform.x + 60, -1);
    expect((await rendered()).historyIndex).toBe(before.historyIndex);

    // A box drawn for the sticker tool is where it was drawn.
    if (!lacks("stickerExtract")) {
      await call("setTool", "sticker");
      await expect.poll(async () => (await state()).tool).toBe("sticker");
      const { outputRect } = await rendered();
      const at = await viewport().boundingBox();
      const boxFrom = { x: at.x + outputRect.x + outputRect.width * 0.3, y: at.y + outputRect.y + outputRect.height * 0.3 };
      const boxTo = { x: at.x + outputRect.x + outputRect.width * 0.6, y: at.y + outputRect.y + outputRect.height * 0.6 };
      expect(boxFrom.x).toBeGreaterThan(card.x + card.width);
      await drag(boxFrom, boxTo);
      await expect.poll(() => call("getStickerSelection")).not.toBeNull();
      const marquee = await viewport().locator('div[style*="dashed"]').boundingBox();
      for (const [got, want] of [[marquee.x, boxFrom.x], [marquee.y, boxFrom.y], [marquee.x + marquee.width, boxTo.x], [marquee.y + marquee.height, boxTo.y]]) {
        expect(Math.abs(got - want), `${got} for ${want}`).toBeLessThan(1.5);
      }
      await call("setTool", "text");
    }

    // A larger UI leaves the stage less than 280 px beside the panel: it shows collapsed,
    // and is remembered open. Its button opens it for this photo; collapsed, it is back to that.
    const scale = async (to) => {
      await window().evaluate((s) => window.mediaWorkspace.setUiScale(s), to);
      await expect.poll(() => window().evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom").trim())).toBe(String(to));
    };
    try {
      await scale(1.25);
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: false });
      await expect(panel()).toHaveCount(0);
      expect(await remembered()).toBe('"open"');
      await openButton().click();
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
      await expect(panel()).toBeVisible();
      expect((await state()).stageBounds.width).toBe(200);
      expect(await remembered()).toBe('"open"');
      await collapseButton().click();
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: false });
      expect(await remembered()).toBe('"open"');
    } finally {
      await scale(1);
    }
    await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
  });
});

// Last: it starts the app again.
test("collapsed and opened again, the stage is as wide again and nothing of the edit changes; it is remembered", async () => {
  test.setTimeout(150_000);
  await open("crop");
  await step(() => call("setAspect", "1:1"));
  const edited = window().getByText("Edited", { exact: true });
  await expect(edited).toHaveCount(1);
  const before = await rendered();
  const { w: wide } = (await call("getView")).viewport;

  await collapseButton().click();
  await expect.poll(async () => (await state()).layersPanel).toEqual({ open: false, shown: false });
  await expect(panel()).toHaveCount(0);
  await expect(openButton()).toBeVisible();
  const closed = await rendered();
  expect(closed.stageBounds.width).toBeCloseTo(wide - 440, 3);
  expect([closed.crop, closed.historyIndex, closed.aspectKey]).toEqual([before.crop, before.historyIndex, before.aspectKey]);
  await expect(edited).toHaveCount(1);
  expect(await remembered()).toBe('"collapsed"');

  await openButton().click();
  await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
  const opened = await rendered();
  expect(closed.stageBounds.width - opened.stageBounds.width).toBeCloseTo(264, 3);
  expect([opened.crop, opened.historyIndex]).toEqual([before.crop, before.historyIndex]);
  await expect(edited).toHaveCount(1);
  expect(await remembered()).toBe('"open"');

  // Collapsed, it is so when the editor is opened again, and when the app is.
  await collapseButton().click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(false);
  expect((await open()).layersPanel).toEqual({ open: false, shown: false });
  await closeEditor(window());
  const dir = ctx.userDataDir;
  await closeApp(ctx.app, null);
  ctx = await launchApp({ testName: "layers-panel", reuseUserDataDir: dir, keepCatalog: true, layersPanel: null });
  expect((await open()).layersPanel).toEqual({ open: false, shown: false });
  await expect(openButton()).toBeVisible();
  await closeEditor(window());

  // On a first run it is open, and nothing is written until it is collapsed.
  const first = await launchApp({ testName: "layers-panel-first-run", layersPanel: null });
  try {
    await first.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
    let item = null;
    await expect.poll(async () => {
      item = await first.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
      return !!item;
    }, { timeout: 20_000 }).toBe(true);
    await openEditorOn(first.window, item, "text");
    await expect.poll(() => first.window.evaluate(() => window.__afterframeTest.getState().layersPanel)).toEqual({ open: true, shown: true });
    await expect(first.window.getByTestId("layers-panel")).toBeVisible();
    expect(await first.window.evaluate(() => localStorage.getItem("afterframe.pref.editor.layersPanel"))).toBeNull();
    await expectSoundDocument(first.window);
  } finally {
    await closeApp(first.app, first.userDataDir);
  }
});
