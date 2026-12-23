// What a template gives a photo, made layers of the user's own, looks as it did
// (docs/edit-document.md 8.6). One element first, as its inspector's Detach does it (161 is
// that button's own): the colours of a frame are the app's to give, for what is behind each
// thing, and by other rules to a template's than to what is the user's own. A line of a
// margin moved onto the photo went back to the template's colour once detached, a camera's
// logo in a colour chosen for it was coloured for the background, and so was a shadow whose
// colour was chosen. One of a hidden template was seen once detached. Held to the stage and to the saved file, on the catalog's Canon photo
// (54's) with its EXIF. The layers panel is open: CI collapses it.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument, galleryCards } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { crop, difference, readRaw } = require("./helpers/pixels");

const LANDSCAPE = "0Y1A6707-9"; // Canon EOS R6m2 (frame text: "Canon EOS R6 Mark II"), 2400 × 1600
const RED = "#f55b5b"; // one of the picker's

let ctx;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-detach-frame-"));

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const framePanel = () => window().locator('[data-editor-panel="frame"]');
const inspectorOf = (id) => framePanel().locator(`[data-layer-inspector="${id}"]`);
const picker = () => window().getByTestId("color-picker-popover");
const viewport = () => window().locator("[data-editor-viewport='true']");
const layerOf = (s, id) => s.layers.find((layer) => layer.id === id);
const boxOf = (s, element) => s.artboardLayers.find((layer) => layer.element === element).box;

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

// The photo in the Frame tool with `template` on, on a background of `color`.
async function withTemplate(template, color) {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const row = await window().evaluate(
    (stem) => window.mediaWorkspace.browseImages({ status: "all", limit: 100, sort: "name-asc" }).then((rows) => rows.find((r) => r.stem === stem)),
    LANDSCAPE,
  );
  await openEditorOn(window(), row);
  await openTool(window(), "frame");
  await step(() => window().locator(`[data-frame-template="${template}"] > button`).click());
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  return onBackground(color);
}

// The artboard on `color`, one of the panel's.
async function onBackground(color) {
  await select(null);
  if ((await rendered()).canvasBg?.color === color) return state();
  return step(() => framePanel().locator(`[data-frame-canvas] [data-bg-color="${color}"]`).click());
}

// `id` selected, the keys the canvas's: no control has them.
async function select(id) {
  await call("selectLayers", id ? [id] : []);
  await expect.poll(async () => (await state()).selectedIds).toEqual(id ? [id] : []);
  await window().evaluate(() => document.activeElement?.blur());
}

// Where the middle of a box of the artboard, in fractions of it, is on the page.
async function onScreen(box) {
  const at = await viewport().boundingBox();
  const { outputRect: o } = await state();
  return { x: at.x + o.x + (box.x + box.w / 2) * o.width, y: at.y + o.y + (box.y + box.h / 2) * o.height };
}

// The artboard as it is on the stage, with nothing selected over it and the pointer nowhere
// on it (what it is over has an outline), and as it is saved.
let saves = 0;
async function pictures() {
  await select(null);
  await window().mouse.move(1, 1);
  await rendered();
  await expect.poll(async () => (await call("getPlanCanvas")).settled, { timeout: 10_000 }).toBe(true);
  expect((await call("getPlanCanvas")).failed, "the plan").toBeFalsy();
  const shot = await readRaw(await captureElement(ctx.app, window(), viewport()));
  const { width } = await viewport().boundingBox();
  const { outputRect: o } = await state();
  const k = shot.width / width;
  const stage = crop(shot, { x: Math.ceil(o.x * k), y: Math.ceil(o.y * k), w: Math.floor(o.width * k) - 1, h: Math.floor(o.height * k) - 1 });
  const file = path.join(tmp, `saved-${++saves}.png`);
  await call("saveAs", file);
  return { stage, saved: await readRaw(file) };
}

// The colour a text or a logo is seen in, and what the document has of a node.
const colorOf = (s, id) => { const { type, fillColor, logoRef } = layerOf(s, id); return type === "text" ? fillColor : logoRef.color; };
const nodeOf = async (id) => (await call("getDocument")).artboards[0].children.find((node) => node.id === id);

// The element made a layer of the user's own from its inspector: one step, and the picture
// is as it was.
async function detachAndCompare(key) {
  const before = await pictures();
  await select(`frame/${key}`);
  await step(() => inspectorOf(`frame/${key}`).getByTestId("instance-detach").click());
  await expect.poll(async () => (await state()).selectedIds).toEqual([`detached-${key}`]);
  const now = await pictures();
  for (const kind of ["stage", "saved"]) {
    expect([now[kind].width, now[kind].height], kind).toEqual([before[kind].width, before[kind].height]);
    expect(difference(before[kind], now[kind]).max, `the ${kind === "stage" ? "stage" : "saved file"}`).toBeLessThanOrEqual(2);
  }
}

// Likewise, and in the colour it was. → that colour
async function keepsColor(key) {
  const was = colorOf(await rendered(), `frame/${key}`);
  await detachAndCompare(key);
  expect(colorOf(await state(), `detached-${key}`), "its colour").toBe(was);
  return was;
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "detach-frame", layersPanel: "open" });
  await expect(galleryCards(window()).first()).toBeVisible({ timeout: 15_000 });
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("a line of the margin moved onto the photo keeps the colour it has there once detached", async () => {
  await withTemplate("palette-45", "#ffffff");
  const model = boxOf(await state(), "model");
  const from = await onScreen(model);
  await step(async () => {
    await window().mouse.move(from.x, from.y);
    await window().mouse.down();
    await window().mouse.move(from.x, (await onScreen({ x: 0, y: 0, w: 1, h: 0.8 })).y, { steps: 12 });
    await window().mouse.up();
  });
  // White is the template's; dark, what it was given on a white margin, which it keeps on the photo.
  expect(await keepsColor("model")).toBe("#1a1a1a");
});

test("a camera's logo in a colour chosen for it keeps it once detached, on this background and the next", async () => {
  await withTemplate("bar-id", "#000000");
  const doc = await call("getDocument");
  const dark = { tint: { color: "#141414" } };
  await call("loadDocument", {
    ...doc,
    artboards: doc.artboards.map((board) => ({ ...board, children: board.children.map((node) => (node.type === "instance" ? { ...node, overrides: { ...node.overrides, logo: dark } } : node)) })),
  });
  expect(await keepsColor("logo")).toBe("#141414");
  await onBackground("#ffffff");
  expect(colorOf(await rendered(), "detached-logo")).toBe("#141414");
});

test("a shadow in a colour chosen for it keeps it once detached", async () => {
  await withTemplate("bar-id", "#000000");
  await select("frame/model");
  const shadow = inspectorOf("frame/model").locator('[data-editor-section="Shadow"]');
  await step(() => shadow.getByRole("switch").click());
  await step(async () => {
    await shadow.getByTitle("Edit color").click();
    await picker().getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker()).toHaveCount(0);
  expect(await keepsColor("model")).toBe("#f4f4f4");
  expect(await nodeOf("detached-model")).toMatchObject({ fillColor: "#f4f4f4", shadow: true, shadowColor: RED });
});

test("a line of a hidden template stays hidden once detached", async () => {
  await withTemplate("bar-id", "#ffffff");
  const row = window().locator('[data-layer-row="frame"]');
  await step(() => row.getByTestId("layer-visibility").click());
  await detachAndCompare("model");
  expect((await nodeOf("detached-model")).visible).toBe(false);
});
