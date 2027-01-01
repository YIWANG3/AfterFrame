// The editor's layers panel (docs/edit-document.md 8.1, 8.2 and section 11's U1): every
// layer of the edit in one tree on the left, in the order they are drawn, the last on top.
//
// It starts with what the panel has to keep as it is, checked on the saved file: what is
// later among the photo's layers is drawn over what is earlier, and on the artboard what
// the user put there is drawn over the template's lines; a row dragged turns each round.
// Then the panel: its rows; hiding, locking, naming, ordering, deleting, copying and
// pasting a row, and which of those is something to overwrite; the artboard fitted to the
// stage with a camera's template hidden or shown; the outlines on the stage; what a row
// picked does to the right card (its panel opens, out of Crop, Split or a page); Escape;
// beside the stage in CI's window, collapsed and remembered, the wheel, ⌘ click and ⇧ click, the
// keys and where their focus goes.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, atCiWindow, closeApp, openEditorOn, closeEditor, expectSoundDocument, insertText, lacks, panelOf, openTool } = require("./helpers/app");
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

// The panel and its rows.
const panel = () => window().getByTestId("layers-panel");
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const rowIds = () => panel().locator("[data-layer-row]").evaluateAll((els) => els.map((el) => el.dataset.layerId));
const collapseButton = () => panel().getByTestId("layers-panel-collapse");
const openButton = () => window().getByTestId("layers-panel-open");
const remembered = () => window().evaluate(() => localStorage.getItem("afterframe.pref.editor.layersPanel"));
const focusedRow = () => window().evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);
const selected = async () => [...(await state()).selectedIds].sort();
const addText = () => insertText(window());
const press = (keys) => window().keyboard.press(keys);
const wrapperOf = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`);
const onCanvas = (id) => wrapperOf(id).locator("div").first();
const labelOf = (id) => rowOf(id).locator("span.truncate");
const menu = () => window().getByTestId("layer-menu");
const menuItem = (key) => menu().locator(`[data-menu-item="${key}"]`);
const instanceRow = () => panel().locator('[data-layer-kind="instance"]');
const edited = () => window().getByText("Edited", { exact: true });
const content = () => window().locator('[data-editor-section="Content"]');
const overwriteButton = () => window().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const question = () => window().locator("[data-layer='confirm']");
const headerTitle = () => window().locator(".editor-header-title");
const stageOutline = (kind) => window().locator(kind ? `[data-stage-outline="${kind}"]` : "[data-stage-outline]");
const focusedTestId = () => window().evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);

// A node of the edit's document: on the artboard, or attached to its photo.
function nodeIn(doc, id) {
  const [board] = doc.artboards;
  const photoNode = board.children.find((node) => node.id === board.driver);
  return board.children.find((node) => node.id === id) ?? photoNode.children.find((node) => node.id === id) ?? null;
}
const nodeNow = async (id) => nodeIn(await call("getDocument"), id);
const instanceNow = async () => (await call("getDocument")).artboards[0].children.find((node) => node.type === "instance") ?? null;

// A row dragged onto the upper or the lower half of another, or its middle, as the panel's
// drags go: the HTML5 drag events, sent by hand as 41 and 54 do, the dragover twice a frame
// apart.
// → the line the panel drew where it would go, null for none.
async function dragRow(from, to, half = "above") {
  const box = await rowOf(to).boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height * { above: 0.25, middle: 0.5, below: 0.75 }[half] };
  return window().evaluate(async ({ from, to, x, y }) => {
    const rowIn = (id) => document.querySelector(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
    const [source, target] = [rowIn(from), rowIn(to)];
    const dataTransfer = new DataTransfer();
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y }));
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    fire(source, "dragstart");
    await frame();
    fire(target, "dragenter");
    fire(target, "dragover");
    await frame();
    fire(target, "dragover");
    await frame();
    await frame();
    const line = document.querySelector('[data-testid="layers-panel"] [data-layer-drop-line]')?.getAttribute("data-layer-drop-line") ?? null;
    fire(target, "drop");
    fire(source, "dragend");
    return line;
  }, { from, to, ...at });
}

// A key that does nothing to the edit: no step, after a while to make one in.
async function noStep(edit) {
  const before = await rendered();
  await edit();
  await window().waitForTimeout(400);
  const after = await rendered();
  expect(after.historyIndex, "no step").toBe(before.historyIndex);
  return after;
}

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

// The artboard as the stage draws it (outputRect), fitted as the view fits it: 94 % of the
// stage the long way, about the middle the photo is placed at (128's expectFitted). → it.
async function expectFitted(what) {
  await expect.poll(async () => {
    const { outputRect: r, stageBounds, placement } = await rendered();
    return {
      fill: Math.round(Math.max(r.width / stageBounds.width, r.height / stageBounds.height) * 1000) / 1000,
      off: Math.round(Math.hypot(r.x + r.width / 2 - placement.centerX, r.y + r.height / 2 - placement.centerY)),
    };
  }, { message: `fitted: ${what}`, timeout: 5_000 }).toEqual({ fill: 0.94, off: 0 });
  return (await state()).outputRect;
}

// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  return rendered();
}

// The editor on the photo, or on another, its right card at `key` (openTool).
async function open(key = "none", file = photo) {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
  await openEditorOn(window(), item, key);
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
  return { at, inBox, width: info.width, height: info.height, data };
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

// A square of one colour, its middle at x, y of what it is on: the photo, its width `scale` of
// the photo's; or `onBoard`, the user's own on the artboard, which without margins is as large
// as the photo, its size there against the shorter side.
const square = (id, colour, { x = 0.5, y = 0.5, scale = 0.2, onBoard = false } = {}) => ({
  id, type: "image", src: squares[colour], natural: { w: 64, h: 64 },
  ...(onBoard ? { at: [x, y], height: (scale * W) / H } : { anchor: { u: x, v: y }, scale }),
  rotation: 0, opacity: 100, outlineWidth: 0, shadow: false, glow: false,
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
  expect(layersPanel.shown, `the panel shown, in a viewport ${stageBounds.width + 410 + 264} px wide (410 + 264 + 280 at least)`).toBe(true);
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
  let s = await step(() => call("putLayers", [red, blue]));
  expect(s.attachedLayers).toEqual(["red-square", "blue-square"]);
  let file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "beside them, the red, both, the blue").toEqual(["grey", "red", "blue", "blue"]);

  s = await step(() => call("putLayers", [blue, red]));
  expect(s.attachedLayers).toEqual(["blue-square", "red-square"]);
  file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "the other way round").toEqual(["grey", "red", "red", "blue"]);

  // The blue square's row dragged over the red's: the blue on top again.
  let line;
  s = await step(async () => { line = await dragRow("blue-square", "red-square", "above"); });
  expect(line, "the line where it goes").toBe("above");
  expect(s.attachedLayers).toEqual(["red-square", "blue-square"]);
  file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "dragged in the panel").toEqual(["grey", "red", "blue", "blue"]);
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
  s = await step(() => call("putLayers", [square("mine", "blue", { onBoard: true, scale: 1.6 })]));
  expect(s.attachedLayers).toEqual([]);
  expect(s.artboardLayers.map(({ id, kind }) => [id, kind])).toEqual([["mine", "own"]]);
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  s = await rendered();
  expect(s.artboardLayers.at(-1).id, "drawn last").toBe("mine");
  model = s.artboardLayers.find(({ element }) => element === "model").box;

  let file = await save();
  const shown = file.inBox(model).map(colourOf);
  expect(shown.length).toBeGreaterThan(100);
  expect(shown.filter((colour) => colour !== "blue"), "none of the camera's name over the square").toEqual([]);

  // The template's row dragged over the square's: its lines are drawn over the square.
  const instanceId = await instanceRow().getAttribute("data-layer-id");
  let line;
  s = await step(async () => { line = await dragRow(instanceId, "mine", "above"); });
  expect(line).toBe("above");
  expect(s.artboardLayers[0].id, "drawn first").toBe("mine");
  model = s.artboardLayers.find(({ element }) => element === "model").box;
  file = await save();
  expect(drawnOn(file.inBox(model)), "the camera's name is drawn over the square").toBeGreaterThan(20);
});

test("the panel lists the artboard and the photo, marked as the main one; beside the stage, under the header, which says the size it is saved at", async () => {
  const s = await open();
  await expect(panel()).toBeVisible();
  expect(await rowIds()).toEqual(["artboard", "photo"]);
  await expect(rowOf("photo")).toHaveAttribute("data-layer-parent", "artboard");
  await expect(rowOf("photo").getByTestId("layer-main")).toHaveText("Main");
  await expect(panel().getByTestId("layer-main")).toHaveCount(1);
  const card = await panel().boundingBox();
  const stage = await stageBox(window());
  expect(card.x + card.width, "the panel's right, the stage's left").toBeLessThanOrEqual(stage.x);
  // The viewport begins at the header's bottom.
  expect(card.y).toBeGreaterThanOrEqual((await viewport().boundingBox()).y + 8 - 1);
  expect(s.selectedIds).toEqual([]);
  // The size in the header is the saved file's; the artboard's row is its name alone.
  const file = await save();
  expect([file.width, file.height]).toEqual([W, H]);
  await expect(headerTitle()).toContainText(`· ${W} × ${H}`);
  await expect(window().getByTestId("artboard-row")).toHaveText("Artboard");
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
  // The template's name in the editor's language, on its row and on its cell's tooltip.
  await expect(instance).toHaveText("Frame · Bar · Model");
  await expect(window().locator('[data-frame-template="bar-id"] > button')).toHaveAttribute("title", "Bar · Model");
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

  // The card is its own inspector: what else is in the margin the panel lists.
  await expect(window().locator(`[data-editor-panel="layer"] [data-layer-inspector="${modelId}"]`)).toBeVisible();
});

test("a group is a row, closed; open, what is in it, a level in; its keys open and close it, what is selected in it opens it", async () => {
  await open();
  await step(() => call("putLayers", ["a", "b", "c"].map((id, i) => square(id, "red", { onBoard: true, x: 0.2 + 0.2 * i, scale: 0.1 }))));
  const doc = await call("getDocument");
  const [board] = doc.artboards;
  const [photoNode, a, b, c] = board.children;
  board.children = [photoNode, { id: "g", type: "group", kind: "group", name: null, visible: true, locked: false, opacity: 100, blend: "normal", children: [a, b] }, c];
  await step(() => call("loadDocument", doc));
  const expanded = () => rowOf("g").getAttribute("aria-expanded");
  expect(await rowIds()).toEqual(["artboard", "c", "g", "photo"]);
  await expect(labelOf("g")).toHaveText("Group");
  expect(await expanded()).toBe("false");

  await rowOf("g").getByRole("button", { name: "Expand", exact: true }).click();
  await expect.poll(rowIds).toEqual(["artboard", "c", "g", "b", "a", "photo"]);
  await expect(rowOf("a")).toHaveAttribute("aria-level", "3");
  expect(await selected(), "its arrow selects nothing").toEqual([]);

  // ← closes it, → opens it and goes in, ← goes back to it.
  await call("selectLayers", ["g"]);
  await expect(rowOf("g")).toHaveAttribute("tabindex", "0");
  await collapseButton().focus();
  await press("Tab");
  expect(await focusedRow()).toBe("g");
  await press("ArrowLeft");
  await expect.poll(expanded).toBe("false");
  await press("ArrowRight");
  await expect.poll(expanded).toBe("true");
  await press("ArrowRight");
  await expect.poll(async () => [await focusedRow(), await selected()]).toEqual(["b", ["b"]]);
  await press("ArrowLeft");
  await expect.poll(focusedRow).toBe("g");
  await press("ArrowLeft");
  await expect.poll(expanded).toBe("false");

  await call("selectLayers", ["a"]);
  await expect.poll(expanded).toBe("true");
  await expect(rowOf("a")).toHaveAttribute("aria-selected", "true");

  // Dragged, a row changes places in it, comes into it and leaves it (222); it is not dropped
  // into itself.
  const childIds = async () => (await nodeNow("g")).children.map(({ id }) => id);
  let line;
  await step(async () => { line = await dragRow("a", "b", "above"); });
  expect([line, await childIds()]).toEqual(["above", ["b", "a"]]);
  await noStep(async () => expect(await dragRow("g", "a", "above"), "g onto what is in it").toBeNull());
  await step(async () => { line = await dragRow("c", "a", "above"); });
  expect([line, await childIds()]).toEqual(["above", ["b", "a", "c"]]);
  await step(async () => { line = await dragRow("c", "g", "above"); });
  expect([line, await childIds()]).toEqual(["above", ["b", "a"]]);
  expect(await rowIds()).toEqual(["artboard", "c", "g", "a", "b", "photo"]);

  // Locked, it locks what is in it: that has no lock of its own to press.
  const lock = (id) => rowOf(id).getByTestId("layer-lock");
  await step(() => lock("g").click());
  for (const id of ["a", "b"]) await expect(lock(id)).toBeDisabled();
  await expect(lock("a")).toHaveAttribute("aria-pressed", "true");
  await expect(lock("c")).toBeEnabled();
});

test("the wheel over the rows scrolls them, and moves nothing of the photo", async () => {
  await open();
  const many = Array.from({ length: 40 }, (_, i) => square(`sq${i}`, i % 2 ? "red" : "blue", { x: 0.05 + i * 0.022, scale: 0.04 }));
  await step(() => call("putLayers", many));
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

test("⌘ click (Ctrl on Windows) on the panel, and ⇧ click on the canvas, adds a layer to the selection and takes it away", async () => {
  await open();
  await step(() => call("putLayers", [square("left", "red", { x: 0.3 }), square("right", "blue", { x: 0.7 })]));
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
  await onCanvas("right").click({ modifiers: ["Shift"] });
  await expect.poll(selected).toEqual(["left", "right"]);
  await onCanvas("left").click({ modifiers: ["Shift"] });
  await expect.poll(selected).toEqual(["right"]);
  await expect(rowOf("left")).toHaveAttribute("aria-selected", "false");
  expect((await rendered()).historyIndex, "clicks are no edit").toBe(before.historyIndex);
});

test("Tab comes into the tree on the selected row; the arrows go through it with the selection, and its keys go to nothing else", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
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
  // The photo's panel opens for it, the keys still in the tree.
  await expect.poll(async () => (await state()).panel).toBe("photo");
  expect(await focusedRow()).toBe("photo");
  await window().keyboard.press("ArrowUp");
  await expect.poll(focusedRow).toBe(instanceId);
  await window().keyboard.press("ArrowRight");
  await expect(instance).toHaveAttribute("aria-expanded", "true");
  await window().keyboard.press("ArrowLeft");
  await expect(instance).toHaveAttribute("aria-expanded", "false");
  expect(await focusedRow()).toBe(instanceId);
  await window().keyboard.press("ArrowDown");
  await expect.poll(selected).toEqual(["photo"]);

  // In Crop Space on a row is no hand, and Return is not Done: it names the row
  // (Escape ends that, and the keys are on the row again).
  await openTool(window(), "crop");
  await into();
  expect(await focusedRow()).toBe("photo");
  const before = await rendered();
  await window().keyboard.down("Space");
  try {
    await window().waitForTimeout(300);
    await expect(viewport()).not.toHaveCSS("cursor", "grab");
  } finally {
    await window().keyboard.up("Space");
  }
  await window().keyboard.press("Enter");
  const field = rowOf("photo").locator("input");
  await expect(field).toBeFocused();
  await window().keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  const after = await rendered();
  expect([after.panel, after.historyIndex]).toEqual(["crop", before.historyIndex]);
  await expect.poll(focusedRow).toBe("photo");
});

test("with the photo's LUTs open the arrows on a row the keyboard is on go through the tree, not through the LUTs", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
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

  await open();
  await step(() => call("putLayers", [square("sq", "red")]));
  await openTool(window(), "lut");
  await call("refreshLuts");
  const cells = window().locator("[data-lut-cell]:not([data-lut-cell^='builtin:'])");
  await expect(cells).toHaveCount(2, { timeout: 10_000 });
  const first = await cells.first().getAttribute("data-lut-name");
  await cells.first().click();
  await expect.poll(async () => (await call("getLutState")).lut?.name, { timeout: 5_000 }).toBe(first);

  // The photo is selected, whose LUTs these are: the Tab stop is its row.
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  await collapseButton().focus();
  await window().keyboard.press("Tab");
  expect(await focusedRow()).toBe("photo");
  expect((await state()).page).toBe("lut");
  await window().keyboard.press("ArrowDown");
  await expect.poll(selected).toEqual(["sq"]);
  await window().waitForTimeout(300);
  expect((await call("getLutState")).lut?.name).toBe(first);
});

test("hidden by its eye or ⇧⌘H: not drawn, nor saved, a step each, undone; what is hidden stays as it is", async () => {
  await open();
  await step(() => call("putLayers", [square("red-square", "red", { x: 0.45 }), square("blue-square", "blue", { x: 0.55 })]));
  const eye = (id) => rowOf(id).getByTestId("layer-visibility");
  await step(() => eye("blue-square").click());
  expect((await nodeNow("blue-square")).visible).toBe(false);
  await expect(wrapperOf("blue-square")).toHaveCount(0);
  // Pressed: it is hidden.
  await expect(eye("blue-square")).toHaveAttribute("aria-pressed", "true");
  let file = await save();
  expect([0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "the blue square not saved").toEqual(["red", "red", "grey"]);
  await step(() => press("ControlOrMeta+z"), -1);
  expect((await nodeNow("blue-square")).visible).toBe(true);
  await expect(wrapperOf("blue-square")).toHaveCount(1);

  // ⇧⌘H, on what is selected.
  await rowOf("red-square").click();
  await expect.poll(selected).toEqual(["red-square"]);
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  expect((await nodeNow("red-square")).visible).toBe(false);
  await expect(wrapperOf("red-square")).toHaveCount(0);
  const hidden = await nodeNow("red-square");

  // A text added, the blue square dragged, a copy of it pasted: the hidden one is still
  // there, first, as it was.
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(3);
  const [, , text] = (await rendered()).attachedLayers;
  const blue = await nodeNow("blue-square");
  // Above the text, which is over the square's middle.
  const box = await onCanvas("blue-square").boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height * 0.12 };
  await step(() => drag(from, { x: from.x + 40, y: from.y + 30 }));
  expect(await nodeNow("blue-square")).not.toEqual(blue);
  await rowOf("blue-square").click();
  await press("ControlOrMeta+c");
  const s = await step(() => press("ControlOrMeta+v"));
  expect(s.attachedLayers.slice(0, 3)).toEqual(["red-square", "blue-square", text]);
  expect(s.attachedLayers).toHaveLength(4);
  expect(await nodeNow("red-square")).toEqual(hidden);

  // A text selected and hidden: its inspector stays (8.11). What is put in it is one step
  // of the text, which is hidden still: not drawn, nor saved. ⇧⌘H on its row shows it
  // again, and it says it.
  await rowOf(text).click();
  await expect(content()).toHaveCount(1);
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  await expect(content()).toHaveCount(1);
  const unwritten = await save();
  const words = content().locator("textarea");
  await step(() => words.fill("Hidden words"));
  await noStep(async () => {});
  await expect(words).toHaveValue("Hidden words");
  expect((await nodeNow(text)).visible).toBe(false);
  await expect(wrapperOf(text)).toHaveCount(0);
  expect((await save()).data.equals(unwritten.data), "the hidden text not saved").toBe(true);
  await rowOf(text).click();
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  expect((await nodeNow(text)).visible).toBe(true);
  await expect(wrapperOf(text)).toHaveCount(1);
  expect((await rendered()).leaves.find(({ id }) => id === text).text).toBe("Hidden words");
  await expect(content()).toHaveCount(1);

  // A template's element: hidden by its instance's say, its row dimmed, not drawn.
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const model = (await rendered()).artboardLayers.find(({ element }) => element === "model");
  expect(drawnOn((await save()).inBox(model.box))).toBeGreaterThan(20);
  await instanceRow().getByRole("button", { name: "Expand", exact: true }).click();
  await step(() => eye(model.id).click());
  expect((await rendered()).artboardLayers.find(({ id }) => id === model.id)).toMatchObject({ shown: false, box: null });
  await expect(wrapperOf(model.id)).toHaveCount(0);
  await expect(labelOf(model.id)).toHaveClass(/opacity-40/);
  expect(drawnOn((await save()).inBox(model.box)), "the camera's name not saved").toBeLessThan(3);
});

// Plan 12.2 #1: a name or a lock is the edit's, not the picture's. Each is a step and
// Edited, and nothing to overwrite the photo with; hidden, a layer is not in the picture.
test("named or locked, nothing is there to overwrite the photo with; hidden, there is", async () => {
  test.setTimeout(90_000);
  // A photo of its own: this one is written over.
  const own = path.join(tmp, "grey-overwritten.jpg");
  fs.copyFileSync(photo, own);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), own);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), own))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);
  await open("none", own);
  await expect(edited()).toHaveCount(0);
  await expect(overwriteButton()).toBeDisabled();

  // The photo's row named: Edited, a step, and still nothing to overwrite.
  await step(() => call("setLayerFields", ["photo"], { name: "Grey" }));
  expect((await nodeNow("photo")).name).toBe("Grey");
  await expect(edited()).toHaveCount(1);
  await expect(overwriteButton()).toBeDisabled();

  // Two squares, written into the photo: nothing new.
  await step(() => call("putLayers", [square("red-square", "red", { x: 0.45 }), square("blue-square", "blue", { x: 0.55 })]));
  await expect(overwriteButton()).toBeEnabled();
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });

  // One named in place, the other locked by its button: steps, nothing to overwrite.
  await rowOf("red-square").dblclick();
  const field = rowOf("red-square").locator("input");
  await expect(field).toBeFocused();
  await field.fill("Red");
  await step(() => press("Enter"));
  expect((await nodeNow("red-square")).name).toBe("Red");
  await step(() => rowOf("blue-square").getByTestId("layer-lock").click());
  expect((await nodeNow("blue-square")).locked).toBe(true);
  await expect(edited()).toHaveCount(1);
  await expect(overwriteButton()).toBeDisabled();

  // Hidden by its eye: there is. Undone, there is not again.
  await step(() => rowOf("red-square").getByTestId("layer-visibility").click());
  await expect(overwriteButton()).toBeEnabled();
  await step(() => press("ControlOrMeta+z"), -1);
  await expect(overwriteButton()).toBeDisabled();
});

// 8.4: the photo, the template and the artboard have no box of their own on the stage. With the
// pointer on their row they are outlined there in Properties, the photo round itself, the other
// two round all of it; being selected gives them no line. Any other row outlines its layer.
test("a row the pointer is over outlines on the stage what it is of; the photo, the template or the artboard selected is not outlined", async () => {
  await open();
  await step(() => call("putLayers", [square("red-square", "red", { x: 0.3 }), square("blue-square", "blue", { x: 0.7 })]));
  // A bar under the photo: the artboard is larger than it.
  await step(() => call("applyFramePreset", "bar-id"));
  const instanceId = await instanceRow().getAttribute("data-layer-id");
  // Nothing has moved the pointer since the test before: off the rows first.
  const offTheRows = () => panel().locator("h2").hover();
  await offTheRows();
  await expect(stageOutline()).toHaveCount(0);
  const at = await viewport().boundingBox();
  const near = (box, rect) => [box.x - (at.x + rect.x), box.y - (at.y + rect.y), box.width - rect.width, box.height - rect.height]
    .every((d) => Math.abs(d) <= 2);

  // Selected, from outside the panel: its panel, and no line.
  for (const [id, shown] of [["photo", "photo"], ["artboard", "artboard"], [instanceId, "frame"]]) {
    await call("selectLayers", [id]);
    await expect(rowOf(id)).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => panelOf(window())).toBe(shown);
    await rendered();
    await expect(stageOutline(), `${id} selected`).toHaveCount(0);
  }
  await call("selectLayers", []);

  const { outputContentRect, outputRect } = await rendered();
  expect(outputRect.height - outputContentRect.height, "the bar").toBeGreaterThan(10);
  for (const [id, kind, rect] of [["photo", "photo", outputContentRect], ["artboard", "frame", outputRect], [instanceId, "frame", outputRect]]) {
    await rowOf(id).hover();
    await expect(stageOutline(kind), id).toHaveCount(1);
    await expect(stageOutline()).toHaveCount(1);
    expect(near(await stageOutline(kind).boundingBox(), rect), `round ${id}`).toBe(true);
    await offTheRows();
    await expect(stageOutline(), `off ${id}`).toHaveCount(0);
  }

  // Not in Crop; back in Properties, it is there again.
  await openTool(window(), "crop");
  await rowOf("photo").hover();
  await rendered();
  await expect(stageOutline()).toHaveCount(0);
  await openTool(window(), "none");
  await expect(stageOutline("photo")).toHaveCount(1);
  await offTheRows();
  await expect(stageOutline()).toHaveCount(0);

  // The pointer over a layer's row: that layer outlined, faintly; away from it, not.
  const hoverOutlined = (id) => wrapperOf(id).evaluate((wrapper) => [wrapper, ...wrapper.querySelectorAll("*")]
    .some((el) => getComputedStyle(el).outlineStyle === "solid" && getComputedStyle(el).outlineColor === "rgba(210, 160, 90, 0.5)"));
  await expect.poll(() => hoverOutlined("blue-square")).toBe(false);
  await rowOf("blue-square").hover();
  await expect.poll(() => hoverOutlined("blue-square")).toBe(true);
  expect(await hoverOutlined("red-square")).toBe(false);
  await expect(stageOutline()).toHaveCount(0);
  await offTheRows();
  await expect.poll(() => hoverOutlined("blue-square")).toBe(false);

  // The photo's row clicked: the photo's panel, and the line goes with the pointer.
  await rowOf("photo").click();
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => panelOf(window())).toBe("photo");
  await expect(stageOutline("photo")).toHaveCount(1);
  await offTheRows();
  await expect(stageOutline()).toHaveCount(0);
});

test("the camera's template hidden: saved without its camera, as the header says; shown, with it again", async () => {
  await open("frame");
  await step(() => call("applyFramePreset", "camera-screen"));
  const controls = window().locator("[data-frame-mockup-controls]");
  await expect(controls).toHaveCount(1, { timeout: 15_000 });
  const size = headerTitle();
  const withCamera = await save();
  await expect(size).toContainText(`${withCamera.width} × ${withCamera.height}`);

  await step(() => instanceRow().getByTestId("layer-visibility").click());
  expect((await instanceNow()).visible).toBe(false);
  await expect(controls).toHaveCount(0);
  const without = await save();
  expect([without.width, without.height], "another size without the camera's body").not.toEqual([withCamera.width, withCamera.height]);
  await expect(size).toContainText(`${without.width} × ${without.height}`);

  await step(() => instanceRow().getByTestId("layer-visibility").click());
  await expect(controls).toHaveCount(1);
  const again = await save();
  expect([again.width, again.height]).toEqual([withCamera.width, withCamera.height]);
  await expect(size).toContainText(`${again.width} × ${again.height}`);
});

// The view is fitted by the edit's margins and the stage draws the layout's: hidden, the
// camera's body is in neither, or the artboard was fitted too small and off the middle.
test("the camera's template hidden or shown by its eye, ⇧⌘H, an undo or a redo: the artboard fitted to the stage; so it is by a double click, a smaller window, the panel collapsed and opened", async () => {
  test.setTimeout(120_000);
  await open("frame");
  await step(() => call("applyFramePreset", "camera-screen"));
  await expect(window().locator("[data-frame-mockup-controls]")).toHaveCount(1, { timeout: 15_000 });
  const eye = () => instanceRow().getByTestId("layer-visibility");
  const shown = async () => (await instanceNow()).visible;
  const withCamera = await expectFitted("with the camera");

  await step(() => eye().click());
  expect(await shown()).toBe(false);
  const without = await expectFitted("hidden by its eye");
  expect(Math.abs(without.width / without.height - withCamera.width / withCamera.height), "another shape without the body").toBeGreaterThan(0.02);
  await step(() => call("undo"), -1);
  expect(await shown()).toBe(true);
  await expectFitted("its hiding undone");
  await step(() => call("redo"));
  expect(await shown()).toBe(false);
  await expectFitted("its hiding redone");

  // Moved by a sideways wheel, and fitted again by a double click.
  const at = await viewport().boundingBox();
  const { placement } = await rendered();
  const middle = { x: at.x + placement.centerX, y: at.y + placement.centerY };
  await window().mouse.move(middle.x, middle.y);
  await window().mouse.wheel(60, 0);
  await expect.poll(async () => Math.round(Math.abs((await state()).outputRect.x - without.x))).toBeGreaterThan(20);
  await window().mouse.dblclick(middle.x, middle.y);
  await expectFitted("a double click");

  // In a smaller window, and in the one there was.
  const win = await ctx.app.browserWindow(window());
  const was = await win.evaluate((w) => ({ size: w.getSize(), minimum: w.getMinimumSize() }));
  const { stageBounds: before } = await rendered();
  try {
    await win.evaluate((w, [width, height]) => {
      w.setMinimumSize(800, 480);
      w.setSize(width, height);
    }, [was.size[0], was.size[1] - 120]);
    await expect.poll(async () => (await state()).stageBounds.height).toBeLessThan(before.height - 60);
    await expectFitted("a smaller window");
  } finally {
    await win.evaluate((w, { size, minimum }) => {
      w.setMinimumSize(...minimum);
      w.setSize(...size);
    }, was);
  }
  await expect.poll(async () => Math.abs((await state()).stageBounds.height - before.height)).toBeLessThan(2);
  await expectFitted("the window as it was");

  await collapseButton().click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(false);
  await expectFitted("the layers panel collapsed");
  await openButton().click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
  await expectFitted("the layers panel opened");

  // ⇧⌘H on its row shows it and hides it; its eye shows it again.
  await instanceRow().click();
  await expect.poll(selected).toEqual(["frame"]);
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  expect(await shown()).toBe(true);
  await expectFitted("shown by ⇧⌘H");
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  expect(await shown()).toBe(false);
  await expectFitted("hidden by ⇧⌘H");
  await step(() => eye().click());
  expect(await shown()).toBe(true);
  const again = await expectFitted("shown by its eye");
  for (const key of ["x", "y", "width", "height"]) expect(Math.abs(again[key] - withCamera[key]), key).toBeLessThan(1);
});

test("locked by its button or ⇧⌘L: not picked or moved on the canvas; selected, unlocked and deleted from its row", async () => {
  await open();
  await step(() => call("putLayers", [square("left", "red", { x: 0.3 }), square("right", "blue", { x: 0.7 })]));
  await step(() => rowOf("left").getByTestId("layer-lock").click());
  expect((await nodeNow("left")).locked).toBe(true);
  await expect(wrapperOf("left")).toHaveAttribute("data-layer-locked", "true");

  // A click on it goes through to the photo, which it selects; a drag of it moves nothing of it.
  await call("selectLayers", []);
  const box = await wrapperOf("left").boundingBox();
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const node = await nodeNow("left");
  await noStep(async () => {
    await window().mouse.click(middle.x, middle.y);
    await window().waitForTimeout(300);
    expect(await selected()).toEqual(["photo"]);
    await drag(middle, { x: middle.x + 50, y: middle.y + 40 });
  });
  expect(await nodeNow("left")).toEqual(node);

  // Its row selects it; ⇧⌘L unlocks it, and it is picked and moved again.
  await rowOf("left").click();
  await expect.poll(selected).toEqual(["left"]);
  await step(() => press("ControlOrMeta+Shift+KeyL"));
  expect((await nodeNow("left")).locked).toBe(false);
  await expect(wrapperOf("left")).not.toHaveAttribute("data-layer-locked", "true");
  await call("selectLayers", []);
  await onCanvas("left").click();
  await expect.poll(selected).toEqual(["left"]);
  const at = await onCanvas("left").boundingBox();
  const from = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  await step(() => drag(from, { x: from.x + 50, y: from.y + 40 }));
  expect(await nodeNow("left")).not.toEqual(node);

  // Locked again, Delete takes it away all the same.
  await step(() => press("ControlOrMeta+Shift+KeyL"));
  expect((await nodeNow("left")).locked).toBe(true);
  const s = await step(() => press("Delete"));
  expect(s.attachedLayers).toEqual(["right"]);

  // The photo's row has no lock, and ⇧⌘L on it is nothing.
  await expect(rowOf("photo").getByTestId("layer-lock")).toHaveCount(0);
  await rowOf("photo").click();
  await expect.poll(selected).toEqual(["photo"]);
  await noStep(() => press("ControlOrMeta+Shift+KeyL"));
});

test("named in place: a double click, a name and Return; Escape keeps the name; emptied, it is called by what it says", async () => {
  await open();
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(1);
  const [id] = (await rendered()).attachedLayers;
  const called = (await labelOf(id).textContent()).trim();
  const field = rowOf(id).locator("input");
  const rename = async (name) => {
    await rowOf(id).dblclick();
    await expect(field).toBeFocused();
    await field.fill(name);
  };

  await step(async () => {
    await rename("Headline");
    await press("Enter");
  });
  expect((await nodeNow(id)).name).toBe("Headline");
  await expect(field).toHaveCount(0);
  await expect(labelOf(id)).toHaveText("Headline");
  await step(() => press("ControlOrMeta+z"), -1);
  expect((await nodeNow(id)).name ?? null).toBeNull();
  await expect(labelOf(id)).toHaveText(called);

  await noStep(async () => {
    await rename("Other");
    await press("Escape");
    await expect(field).toHaveCount(0);
  });
  expect(await call("getEditorOpen")).toBe(true);
  await expect(labelOf(id)).toHaveText(called);

  await step(async () => {
    await rename("Headline");
    await press("Enter");
  });
  await step(async () => {
    await rename("");
    await press("Enter");
  });
  expect((await nodeNow(id)).name ?? null).toBeNull();
  await expect(labelOf(id)).toHaveText(called);
});

test("dragged among its siblings a row is drawn there; ⌘] and ⌘[ step it; the user's own square and the template change places", async () => {
  await open();
  await step(() => call("putLayers", [square("red-square", "red", { x: 0.45 }), square("blue-square", "blue", { x: 0.55 })]));
  let line;
  let s = await step(async () => { line = await dragRow("red-square", "blue-square", "above"); });
  expect(line).toBe("above");
  expect(s.attachedLayers).toEqual(["blue-square", "red-square"]);
  expect(colourOf((await save()).at(0.5, 0.5)), "the red over the blue").toBe("red");

  await rowOf("red-square").click();
  s = await step(() => press("ControlOrMeta+BracketLeft"));
  expect(s.attachedLayers).toEqual(["red-square", "blue-square"]);
  s = await step(() => press("ControlOrMeta+BracketRight"));
  expect(s.attachedLayers).toEqual(["blue-square", "red-square"]);
  // On top already: no step.
  await noStep(() => press("ControlOrMeta+BracketRight"));
  expect(colourOf((await save()).at(0.5, 0.5))).toBe("red");
});

test("a row is dropped among the photo's and among the artboard's, whichever it was of", async () => {
  await open();
  // With nothing attached to it, the photo's row has nothing under it, and takes what is dropped there.
  await step(() => call("putLayers", [square("first", "blue", { onBoard: true, x: 0.2, scale: 0.1 })]));
  await expect(rowOf("photo")).not.toHaveAttribute("aria-expanded", "true");
  expect((await step(async () => expect(await dragRow("first", "photo", "below")).toBe("into"))).attachedLayers).toEqual(["first"]);
  await step(() => call("putLayers", [square("on-photo", "red"), square("mine", "blue", { onBoard: true, x: 0.2, scale: 0.1 })]));
  let line;
  let s = await step(async () => { line = await dragRow("on-photo", "mine", "above"); });
  expect([line, s.attachedLayers, s.artboardLayers.map(({ id }) => id)]).toEqual(["above", [], ["mine", "on-photo"]]);
  s = await step(async () => { line = await dragRow("on-photo", "photo", "middle"); });
  expect([line, s.attachedLayers, s.artboardLayers.map(({ id }) => id)]).toEqual(["into", ["on-photo"], ["mine"]]);
  s = await step(async () => { line = await dragRow("mine", "on-photo", "below"); });
  expect([line, s.attachedLayers, s.artboardLayers]).toEqual(["below", ["mine", "on-photo"], []]);
});

test("a row is not dropped into the template, and an element of that nowhere", async () => {
  await open();
  await step(() => call("putLayers", [square("on-photo", "red"), square("mine", "blue", { onBoard: true, x: 0.2, scale: 0.1 })]));
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const instanceId = await instanceRow().getAttribute("data-layer-id");
  await instanceRow().getByRole("button", { name: "Expand", exact: true }).click();
  const modelId = (await rendered()).artboardLayers.find(({ element }) => element === "model").id;
  const doc = await call("getDocument");
  await noStep(async () => {
    for (const [from, to, half] of [
      ["on-photo", instanceId, "below"], ["mine", modelId, "above"], ["on-photo", modelId, "below"], [modelId, "mine", "above"], [modelId, "on-photo", "above"], [modelId, "photo", "middle"],
    ]) expect(await dragRow(from, to, half), `${from} onto the ${half} half of ${to}`).toBeNull();
  });
  expect(await call("getDocument")).toEqual(doc);
});

test("Delete, and Delete in a row's menu, take away a text, a sticker, an element, the template; not the photo or the artboard", async () => {
  await open();
  await step(() => call("putLayers", [square("sq", "red", { x: 0.3 }), square("mine", "blue", { onBoard: true, x: 0.2, scale: 0.1 })]));
  await addText();
  await expect.poll(async () => (await state()).attachedLayers.length).toBe(2);
  let s = await step(() => press("Delete"));
  expect([s.attachedLayers, s.selectedIds]).toEqual([["sq"], []]);

  await rowOf("sq").click({ button: "right" });
  await expect(menu()).toBeVisible();
  await expect.poll(selected).toEqual(["sq"]);
  s = await step(() => menuItem("delete").click());
  await expect(menu()).toHaveCount(0);
  expect(s.attachedLayers).toEqual([]);

  // Their rows clicked, their panels: Delete is nothing there.
  for (const [id, shown] of [["photo", "photo"], ["artboard", "artboard"]]) {
    await rowOf(id).click();
    await expect.poll(selected).toEqual([id]);
    await expect.poll(async () => (await state()).panel).toBe(shown);
    expect((await noStep(() => press("Delete"))).selectedIds, `${id} stays selected`).toEqual([id]);
  }

  // A template's element: deleted of its template.
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const modelId = (await rendered()).artboardLayers.find(({ element }) => element === "model").id;
  await call("selectLayers", [modelId]);
  await step(() => press("Delete"));
  expect((await instanceNow()).hidden).toContain("model");
  // The template, as Clear has it: the user's own square stays.
  await instanceRow().click();
  s = await step(() => press("Delete"));
  expect(await instanceNow()).toBeNull();
  expect(s.artboardLayers.map(({ id }) => id)).toEqual(["mine"]);

  // The template and one of its elements at once: one step.
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  await call("selectLayers", [await instanceRow().getAttribute("data-layer-id"), modelId]);
  await step(() => press("Delete"));
  expect(await instanceNow()).toBeNull();

  // Another template chosen, its camera's picture on its way, and the template deleted
  // before it has come: none comes after, and one ⌘Z brings back the one before.
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const before = await rendered();
  await call("holdResource", "mockups", 3000);
  try {
    await window().evaluate(() => { window.__afterframeTest.applyFramePreset("camera-screen"); });
    await call("selectLayers", [await instanceRow().getAttribute("data-layer-id")]);
    // Selected from outside any event, it is drawn a task later, and a key can come first
    // (the dev build): Delete once it is.
    await expect(instanceRow()).toHaveAttribute("aria-selected", "true");
    await press("Delete");
    await expect.poll(instanceNow).toBeNull();
    await window().waitForTimeout(3500);
  } finally {
    await call("holdResource", "mockups", null);
  }
  expect(await instanceNow(), "the template chosen did not come after").toBeNull();
  expect((await rendered()).historyIndex).toBe(before.historyIndex + 1);
  await step(() => press("ControlOrMeta+z"), -1);
  const back = await rendered();
  expect(back.leaves.filter(({ template }) => template).map(({ template }) => template)[0]).toBe("bar-id");

  // In Crop Delete deletes too, and with the picture it crops, Crop goes; in Split it does not.
  await step(() => call("putLayers", [square("cropped", "red")]));
  await rowOf("cropped").click();
  await expect.poll(selected).toEqual(["cropped"]);
  await openTool(window(), "crop");
  s = await step(() => press("Delete"));
  expect(s.attachedLayers).not.toContain("cropped");
  await expect.poll(() => panelOf(window())).toBe(null);
  await step(() => call("putLayers", [square("split", "red")]));
  await openTool(window(), "split");
  await call("selectLayers", ["split"]);
  expect((await noStep(() => press("Delete"))).attachedLayers).toContain("split");
  await openTool(window(), "inspect");
});

test("copied and pasted by kind; a copy goes where what it is a copy of was, whatever is selected", async () => {
  await open();
  const start = (await rendered()).historyIndex;
  await step(() => call("putLayers", [square("red-square", "red", { x: 0.3, y: 0.3 }), square("mine", "blue", { onBoard: true, x: 0.85, scale: 0.1 })]));
  const pasteOf = async (keys = "ControlOrMeta+v") => {
    const before = (await rendered()).attachedLayers.concat((await rendered()).artboardLayers.map(({ id }) => id));
    const s = await step(() => press(keys));
    const ids = s.attachedLayers.concat(s.artboardLayers.map(({ id }) => id)).filter((id) => !before.includes(id));
    expect(ids).toHaveLength(1);
    return { s, id: ids[0] };
  };

  // A sticker is pasted as a sticker, beside the one copied.
  await rowOf("red-square").click();
  await press("ControlOrMeta+c");
  let { s, id } = await pasteOf();
  expect(id).toMatch(/^sticker-/);
  expect(s.attachedLayers).toContain(id);
  const layer = s.leaves.find((l) => l.id === id);
  expect(layer).toMatchObject({ type: "image", picture: "data" });
  expect([layer.text ?? null, layer.fontSize ?? null]).toEqual([null, null]);
  expect(colourOf((await save()).at(0.41, 0.46)), "the copy's corner, off the square copied").toBe("red");

  // A text of the photo's, with nothing selected, or the user's own square on the
  // artboard: on the photo all the same.
  await addText();
  await expect.poll(async () => (await state()).selectedIds.length).toBe(1);
  await press("ControlOrMeta+c");
  await press("Escape");
  await expect.poll(selected).toEqual([]);
  expect(await call("getEditorOpen")).toBe(true);
  ({ s, id } = await pasteOf());
  expect(s.attachedLayers).toContain(id);
  await rowOf("mine").click();
  ({ s, id } = await pasteOf());
  expect(s.attachedLayers).toContain(id);
  // The user's own on the artboard is pasted there.
  await rowOf("mine").click();
  await press("ControlOrMeta+c");
  ({ s, id } = await pasteOf());
  expect(s.artboardLayers.map(({ id: one }) => one)).toContain(id);

  // A hidden one is pasted shown.
  await rowOf("red-square").click();
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  await press("ControlOrMeta+c");
  ({ id } = await pasteOf());
  expect((await nodeNow(id)).visible).toBe(true);

  // Undone to before the square was there, and pasted: its picture is there still.
  await rowOf(id).click();
  await press("ControlOrMeta+c");
  while ((await rendered()).historyIndex > start) {
    const at = (await state()).historyIndex;
    await call("undo");
    await expect.poll(async () => (await state()).historyIndex).toBe(at - 1);
  }
  expect((await rendered()).attachedLayers).toEqual([]);
  ({ s, id } = await pasteOf());
  expect(s.leaves.find((l) => l.id === id)).toMatchObject({ type: "image", picture: "data" });
  const file = await save();
  expect(colourOf(file.at(0.32, 0.32)), "the copy's picture").toBe("red");
});

test("what is selected stays under the stickers; a row clicked in Crop or Split is selected and its panel opens, as one clicked over the photo's LUTs does; ⇧⌘H is there in Crop too", async () => {
  await open();
  await step(() => call("putLayers", [square("sq", "red")]));
  await rowOf("sq").click();
  for (const key of ["stickers", "inspect"]) {
    await openTool(window(), key);
    expect(await selected()).toEqual(["sq"]);
  }
  for (const mode of ["crop", "split"]) {
    await call("selectLayers", []);
    await openTool(window(), mode);
    await rowOf("sq").click();
    await expect(rowOf("sq")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => panelOf(window()), `out of ${mode}`).toBe("layer");
  }
  // In Crop, which is of the picture selected: hidden, and Crop stays.
  await openTool(window(), "crop");
  await step(() => press("ControlOrMeta+Shift+KeyH"));
  expect((await nodeNow("sq")).visible).toBe(false);
  expect(await panelOf(window())).toBe("crop");
  await rowOf("artboard").click();
  await expect.poll(selected).toEqual(["artboard"]);
  await expect.poll(() => panelOf(window())).toBe("artboard");
  // The LUTs are the photo's: another row picked, they close, and the sticker's inspector is
  // there, hidden as it is.
  if (!lacks("lut")) {
    await openTool(window(), "lut");
    await rowOf("sq").click();
    await expect.poll(selected).toEqual(["sq"]);
    await expect.poll(() => panelOf(window())).toBe("layer");
    await expect(window().locator('[data-editor-panel="layer"] [data-layer-inspector="sq"]')).toBeVisible();
    expect((await nodeNow("sq")).visible).toBe(false);
  }
});

test("Escape lets go of what is selected first, and closes the editor only then", async () => {
  await open();
  await step(() => call("putLayers", [square("sq", "red")]));
  await rowOf("sq").click();
  await expect.poll(selected).toEqual(["sq"]);
  await press("Escape");
  await expect.poll(selected).toEqual([]);
  expect(await call("getEditorOpen")).toBe(true);
  await expectSoundDocument(window());
  // The square is in no file: that is asked about, and Escape there stays.
  await press("Escape");
  await expect(question()).toBeVisible();
  await press("Escape");
  await expect(question()).toHaveCount(0);
  expect(await call("getEditorOpen")).toBe(true);
  await press("Escape");
  await question().getByRole("button", { name: "Don’t Save" }).click();
  await expect.poll(() => call("getEditorOpen")).toBe(false);
});

test("on a row the keyboard is on, Return or F2 names it and the focus comes back; ⌘] moves it and the focus stays", async () => {
  await open();
  await step(() => call("putLayers", [square("low", "red", { x: 0.3 }), square("high", "blue", { x: 0.7 })]));
  await call("selectLayers", ["low"]);
  // The tree's Tab stop is on it once that is drawn.
  await expect(rowOf("low")).toHaveAttribute("tabindex", "0");
  await collapseButton().focus();
  await press("Tab");
  expect(await focusedRow()).toBe("low");
  const field = rowOf("low").locator("input");

  // In the field the arrows and Space are the field's.
  await press("Enter");
  await expect(field).toBeFocused();
  await window().keyboard.type("a b");
  await press("ArrowUp");
  await press("ArrowDown");
  await expect(field).toHaveValue("a b");
  await expect(field).toBeFocused();
  await step(() => press("Enter"));
  expect((await nodeNow("low")).name).toBe("a b");
  await expect.poll(focusedRow).toBe("low");

  // F2, and Escape: the name stays, the editor and what is selected too.
  await press("F2");
  await expect(field).toBeFocused();
  await press("Escape");
  await expect(field).toHaveCount(0);
  await expect.poll(focusedRow).toBe("low");
  expect([await call("getEditorOpen"), await selected()]).toEqual([true, ["low"]]);

  // ⌘]: a place up, the keyboard still on its row, whose ↓ goes on from there.
  let s = await step(() => press("ControlOrMeta+BracketRight"));
  expect(s.attachedLayers).toEqual(["high", "low"]);
  await expect.poll(focusedRow).toBe("low");
  await press("ArrowDown");
  await expect.poll(focusedRow).toBe("high");

  // Up and down again: the keys stay on the row, also where its own element is the one
  // moved among the others (⌘[ here).
  s = await step(() => press("ControlOrMeta+BracketRight"));
  expect(s.attachedLayers).toEqual(["low", "high"]);
  await expect.poll(focusedRow).toBe("high");
  s = await step(() => press("ControlOrMeta+BracketLeft"));
  expect(s.attachedLayers).toEqual(["high", "low"]);
  await expect.poll(focusedRow).toBe("high");
  expect(await selected()).toEqual(["high"]);
});

// docs/focus-design.md: a control that goes away hands the keys on, not to the page; and
// while a row's menu is open the tree's keys are not the tree's (8.11).
test("from the keys, collapsing and opening the panel hand the focus between its buttons; a row's menu keeps the tree's keys; a row deleted hands it to the next one", async () => {
  await open();
  await step(() => call("putLayers", [square("low", "red", { x: 0.3 }), square("mid", "blue", { x: 0.5 }), square("high", "red", { x: 0.7 })]));
  expect(await rowIds()).toEqual(["artboard", "photo", "high", "mid", "low"]);

  await collapseButton().focus();
  await press("Enter");
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(false);
  await expect.poll(focusedTestId).toBe("layers-panel-open");
  await press("Enter");
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
  await expect.poll(focusedTestId).toBe("layers-panel-collapse");
  expect(await remembered()).toBe('"open"');

  // The menu from the keys (the menu key, ⇧F10 on Windows: a contextmenu at 0, 0): ↓ is
  // not the tree's while it is open.
  await call("selectLayers", ["mid"]);
  // The tree's Tab stop is on it once that is drawn.
  await expect(rowOf("mid")).toHaveAttribute("tabindex", "0");
  await press("Tab");
  expect(await focusedRow()).toBe("mid");
  await rowOf("mid").dispatchEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
  await expect(menu()).toBeVisible();
  await press("ArrowDown");
  await press("F2");
  await window().waitForTimeout(200);
  expect([await focusedRow(), await selected()]).toEqual(["mid", ["mid"]]);
  await expect(rowOf("mid").locator("input")).toHaveCount(0);
  await press("Escape");
  await expect(menu()).toHaveCount(0);
  expect([await call("getEditorOpen"), await focusedRow(), await selected()]).toEqual([true, "mid", ["mid"]]);

  // Delete: the next row down has the keys and is selected, else the one above.
  let s = await step(() => press("Delete"));
  expect(s.attachedLayers).toEqual(["low", "high"]);
  await expect.poll(focusedRow).toBe("low");
  await expect.poll(selected).toEqual(["low"]);
  s = await step(() => press("Delete"));
  expect(s.attachedLayers).toEqual(["high"]);
  await expect.poll(focusedRow).toBe("high");
  await expect.poll(selected).toEqual(["high"]);
  // And on: ↓ goes from there.
  await press("ArrowUp");
  await expect.poll(focusedRow).toBe("photo");

  // Something else still selected: the keys go to that, not to the next one, and nothing more
  // is selected.
  await step(() => call("putLayers", [square("low", "red", { x: 0.3 }), square("high", "red", { x: 0.7 })]));
  await press("ArrowDown");
  await expect.poll(focusedRow).toBe("high");
  await call("selectLayers", ["photo", "high"]);
  s = await step(() => press("Delete"));
  expect(s.attachedLayers).toEqual(["low"]);
  await expect.poll(async () => [await focusedRow(), await selected()]).toEqual(["photo", ["photo"]]);
});

test("in CI's window the panel is beside the stage: the angle ruler, Space and a drag, a sticker's box are of the stage; a larger UI collapses it, its button opens it", async () => {
  await open("crop");
  await atCiWindow(ctx, async () => {
    await expect.poll(async () => (await state()).stageBounds.width).toBe(1024 - 410 - 264);
    await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
    const card = await panel().boundingBox();
    const stage = await stageBox(window());
    expect(card.x + card.width).toBeLessThan(stage.x);

    // The angle ruler: 600 px over ±45°, its middle on the stage's.
    const ruler = await window().getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    expect(zero.x).toBeGreaterThan(card.x + card.width + 80);
    await step(() => drag(zero, { x: zero.x + 80, y: zero.y }));
    expect((await rendered()).photo.geometry.angle).toBeCloseTo(12, 0);

    // Space and a drag from the stage's left edge moves the view, and nothing of the edit.
    await openTool(window(), "none");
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

    // A box drawn for the cut-out is where it was drawn.
    if (!lacks("stickerExtract")) {
      await openTool(window(), "cutout");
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
      await openTool(window(), "none");
    }

    // A larger UI leaves the stage less than 280 px beside the panel: it shows collapsed,
    // and is remembered open. Its button opens it for this photo, where a hidden layer's eye
    // shows it again; collapsed, it is back to that. (Its square is in the upper left of what
    // the photo, straightened above, is cropped to.)
    await step(() => call("putLayers", [square("eye", "red", { x: 0.165, y: 0.3, scale: 0.05 })]));
    await step(() => call("setLayerFields", ["eye"], { visible: false }));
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
      await step(() => rowOf("eye").getByTestId("layer-visibility").click());
      expect((await nodeNow("eye")).visible).toBe(true);
      await collapseButton().click();
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: false });
      expect(await remembered()).toBe('"open"');

      // Chosen collapsed, it stays so: opened here, it is for this photo, and nothing is
      // written over the choice (8.1).
      await call("setLayersPanel", false);
      await expect.poll(remembered).toBe('"collapsed"');
      await openButton().click();
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: false, shown: true });
      expect(await remembered()).toBe('"collapsed"');
      await collapseButton().click();
      await expect.poll(async () => (await state()).layersPanel).toEqual({ open: false, shown: false });
      expect(await remembered()).toBe('"collapsed"');
    } finally {
      await scale(1);
    }
    // Wide enough again, as it was chosen.
    await expect.poll(async () => (await state()).layersPanel).toEqual({ open: false, shown: false });
    await call("setLayersPanel", true);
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
  expect(closed.stageBounds.width).toBeCloseTo(wide - 410, 3);
  expect([closed.photo.geometry.crop, closed.historyIndex, closed.photo.geometry.aspect]).toEqual([before.photo.geometry.crop, before.historyIndex, before.photo.geometry.aspect]);
  await expect(edited).toHaveCount(1);
  expect(await remembered()).toBe('"collapsed"');

  await openButton().click();
  await expect.poll(async () => (await state()).layersPanel).toEqual({ open: true, shown: true });
  const opened = await rendered();
  expect(closed.stageBounds.width - opened.stageBounds.width).toBeCloseTo(264, 3);
  expect([opened.photo.geometry.crop, opened.historyIndex]).toEqual([before.photo.geometry.crop, before.historyIndex]);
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
    await openEditorOn(first.window, item, "none");
    await expect.poll(() => first.window.evaluate(() => window.__afterframeTest.getState().layersPanel)).toEqual({ open: true, shown: true });
    await expect(first.window.getByTestId("layers-panel")).toBeVisible();
    expect(await first.window.evaluate(() => localStorage.getItem("afterframe.pref.editor.layersPanel"))).toBeNull();
    await expectSoundDocument(first.window);
  } finally {
    await closeApp(first.app, first.userDataDir);
  }
});
