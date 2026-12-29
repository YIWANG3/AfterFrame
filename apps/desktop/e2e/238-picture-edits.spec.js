// What is done to the pictures of an edit, each in the panel of its own: a picture put on the
// photo is cropped, graded and has round corners as the photo does, in the same Crop and LUT of
// the rail while it is selected, and the photo is left alone; the photo has corners, a shadow and
// a border, of another width on each side, in its panel, and a mark on its row that says which it
// is; and a text's panel has it written by hand, which takes the text's place.
//
// The photo is of one green, the picture put on it orange on its left half and blue on its right:
// what of it is kept is told from what is not, and its LUT, which swaps red and blue, from the
// photo's having it.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, insertText, lacks, layersPanelAsLaunched, openEditorOn, openTool, panelOf,
  pickTool, waitForEditor,
} = require("./helpers/app");
const { command, photoIn, nodeIn, leafOf } = require("./helpers/document");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { captureElement } = require("./helpers/screenshot");
const { registerPhoto, sameRaster } = require("./helpers/slices");
const { addSwapLut } = require("./helpers/swapLut");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREEN = [90, 120, 60];
const ORANGE = [200, 80, 40];
const BLUE = [60, 160, 220];
const RED = [245, 91, 91]; // #f55b5b, one of the picker's
const WHITE = [255, 255, 255];
// The LUTs are macOS-only for now: without them the picture is cropped and rounded all the same.
const HAS_LUTS = !lacks("lut");
const graded = ([r, g, b]) => (HAS_LUTS ? [b, g, r] : [r, g, b]);

let ctx;
let dir;
const inDir = (name) => path.join(dir, name);
const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const viewport = () => page().locator("[data-editor-viewport='true']");
const inPanel = (name) => page().locator(`[data-editor-panel="${name}"]`);
const rowOf = (id) => page().getByTestId("layers-panel").locator(`[data-layer-row="${id}"]`);
const nodeNow = async (id) => nodeIn(await call("getDocument"), id);
const photoNow = async () => photoIn(await call("getDocument"));

async function rendered() {
  await call("waitForRender");
  return state();
}
// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const { historyIndex } = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + count);
  return rendered();
}

async function open(name) {
  if (await call("getEditorOpen")) await closeEditor(page());
  await openEditorOn(page(), inDir(name), "none");
  await dismissToasts(page());
  return rendered();
}
// What was saved as `name`, opened again as the edit it was made with.
async function openAgain(name) {
  await expectSoundDocument(page());
  await closeEditor(page());
  await dismissToasts(page());
  const saved = (await page().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })))
    .find(({ image_path: file }) => path.basename(file) === name);
  expect(await call("openEditor", saved, { from: "original" })).toMatchObject({ opened: true, editing: "original" });
  await waitForEditor(page(), { preview: true });
  return rendered();
}

// ── On the stage and in the file ─────────────────────────────────────────────

// Which of `places` are of another colour in `picture`, by more than `off` on a channel.
// `places`: { "what it is": [x, y, the colour there, or what says whether it is one] }, in
// fractions of the artboard; `toPx`: where on the picture such a place is.
function wrongIn(picture, places, off, toPx) {
  return Object.entries(places).flatMap(([what, [x, y, wanted]]) => {
    const got = pixelAt(picture, ...toPx(x, y).map(Math.floor)).slice(0, 3);
    const isRight = typeof wanted === "function" ? wanted(got) : got.every((v, c) => Math.abs(v - wanted[c]) <= off);
    return isRight ? [] : [[what, got]];
  });
}
// The stage without the outline of what is selected. It is in the screen's colours.
async function wrongOnStage(places) {
  await rendered();
  const shot = await readRaw(await captureElement(ctx.app, page(), viewport()));
  const k = shot.width / (await viewport().boundingBox()).width;
  const { outputRect: o } = await state();
  return wrongIn(shot, places, 12, (x, y) => [(o.x + x * o.width) * k, (o.y + y * o.height) * k]);
}
// `places` on the stage and in the file it is saved as: → that file, as `name`, read.
let saves = 0;
async function expectColours(places, name = `saved-${saves += 1}.png`) {
  await call("selectLayers", []);
  await dismissToasts(page());
  await page().mouse.move(1, 1);
  await expect.poll(async () => (await call("getPlanCanvas")).settled && ((await call("getLayerCanvas"))?.settled ?? true), { timeout: 10_000 }).toBe(true);
  // A picture's LUT is worked out in its own time.
  await expect.poll(() => wrongOnStage(places), { timeout: 15_000, message: "the stage" }).toEqual([]);
  await call("saveAs", inDir(name));
  const saved = await readRaw(inDir(name));
  expect(wrongIn(saved, places, 3, (x, y) => [x * saved.width, y * saved.height]), "the file").toEqual([]);
  return saved;
}

// ── A picture put on the photo ───────────────────────────────────────────────

// By the insert bar's Image, its dialog answered with added.png: → its id. It is selected.
async function addPicture() {
  await ctx.app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, inDir("added.png"));
  const { selectedIds: [id] } = await step(() => page().getByTestId("insert-image").click());
  expect(await nodeNow(id)).toMatchObject({ type: "image", natural: { w: 3000, h: 2000 } });
  return id;
}
// Its panel is there again, and what a tool made of it.
async function backOn(id) {
  await expect.poll(async () => {
    const { panel, selectedIds } = await state();
    return { panel, selectedIds };
  }).toEqual({ panel: "layer", selectedIds: [id] });
  return nodeNow(id);
}
// The added picture cropped to a square, with round corners and, where there are LUTs, under the
// one that swaps red and blue: a step each. → its id and what it was after each, first as it was
// put there.
async function editedPicture() {
  const id = await addPicture();
  const nodes = [await nodeNow(id)];
  await pickTool(page(), "crop");
  await step(() => inPanel("crop").locator('[data-aspect="1:1"]').click());
  await page().getByTestId("crop-done").click();
  nodes.push(await backOn(id));
  await step(() => page().getByTestId("picture-radius").fill("100"));
  nodes.push(await nodeNow(id));
  if (HAS_LUTS) {
    await pickTool(page(), "lut");
    await step(() => page().locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap']").click());
    await page().getByTestId("panel-done").click();
    nodes.push(await backOn(id));
  }
  return { id, nodes };
}
// It is put in the middle, half as wide as the photo: 900 × 600 of 1800 × 1200. The square is
// the middle 600 × 600 of it, its corners round by a tenth of that.
const AS_PUT = {
  "the photo": [0.1, 0.5, GREEN],
  "the picture's left edge": [0.29, 0.5, ORANGE],
  "its right edge": [0.71, 0.5, BLUE],
  "its corner": [458 / W, 308 / H, ORANGE],
};
const EDITED = {
  "the photo": [0.1, 0.5, GREEN],
  "what the crop left out on the left": [0.29, 0.5, GREEN],
  "and on the right": [0.71, 0.5, GREEN],
  "the picture's left half": [0.4, 0.5, graded(ORANGE)],
  "its right half": [0.6, 0.5, graded(BLUE)],
  "past its round corner": [608 / W, 308 / H, GREEN],
  "inside it": [630 / W, 330 / H, graded(ORANGE)],
};

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "picture-edits", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  const plain = (width, height, [r, g, b]) => sharp({ create: { width, height, channels: 3, background: { r, g, b } } }).png();
  await plain(W, H, GREEN).toFile(inDir("green.png"));
  await registerPhoto(page(), inDir("green.png"));
  await plain(3000, 2000, ORANGE).composite([{ input: await plain(1500, 2000, BLUE).toBuffer(), left: 1500, top: 0 }]).toFile(inDir("added.png"));
  if (HAS_LUTS) await addSwapLut(page(), ctx.userDataDir);
  await page().evaluate(() => window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" } }));
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(page());
    expect([(await call("getPlanCanvas")).failed, (await call("getLayerCanvas"))?.failed ?? false], "drawn as the edit has it").toEqual([false, false]);
    await closeEditor(page());
  }
  await layersPanelAsLaunched(page());
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("Crop, the corners and the LUT are of the added picture that is selected, a step each, and the photo is as it was", async () => {
  test.setTimeout(120_000);
  await open("green.png");
  const photo = await photoNow();
  const { id, nodes } = await editedPicture();
  expect(nodes[1].geometry.crop).toMatchObject({ cx: expect.closeTo(0.5, 3), cy: expect.closeTo(0.5, 3), w: expect.closeTo(2 / 3, 3), h: expect.closeTo(1, 3) });
  expect(nodes[2].style).toMatchObject({ radius: 100 });
  if (HAS_LUTS) expect(nodes[3].adjustments).toMatchObject([{ kind: "lut", lut: { name: "Swap" } }]);
  // What is kept of it stays where it was, as large as it was.
  const { x, y, w, h } = leafOf(await rendered(), id).box;
  expect([x, y, w, h]).toEqual([1 / 3, 1 / 4, 1 / 3, 1 / 2].map((v) => expect.closeTo(v, 2)));
  expect(await photoNow()).toEqual(photo);
  const made = await expectColours(EDITED);
  expect([made.width, made.height]).toEqual([W, H]);

  for (let i = nodes.length - 2; i >= 0; i -= 1) {
    await step(() => call("undo"), -1);
    expect(await nodeNow(id), `undone to ${i}`).toEqual(nodes[i]);
  }
  await expectColours(AS_PUT);
  for (let i = 1; i < nodes.length; i += 1) {
    await step(() => call("redo"));
    expect(await nodeNow(id), `redone to ${i}`).toEqual(nodes[i]);
  }
  expect(await photoNow()).toEqual(photo);
  expect(sameRaster(await expectColours(EDITED), made)).toBe(true);
});

test("View's zoom commands are of the picture that Crop is of, not of the photo's crop", async () => {
  await open("green.png");
  const { cropView } = await call("getView"); // the photo's
  await addPicture();
  await pickTool(page(), "crop");
  const zoom = async () => Number(await inPanel("crop").getByRole("slider", { name: "Image scale" }).evaluate((el) => el.value ?? el.getAttribute("aria-valuenow")));
  const menu = (id) => ctx.app.evaluate(({ Menu, BrowserWindow }, item) => {
    Menu.getApplicationMenu().getMenuItemById(item).click(undefined, BrowserWindow.getAllWindows()[0]);
  }, id);
  const whole = await zoom();
  await menu("view-zoom-in");
  await expect.poll(zoom).toBeGreaterThan(whole * 1.2);
  await menu("view-zoom-out");
  await expect.poll(zoom).toBeCloseTo(whole, 2);
  expect((await call("getView")).cropView).toEqual(cropView);
  await page().getByTestId("crop-done").click();
});

test("an edited picture is the same in what is saved, in that opened again from the original, and in what that is saved as", async () => {
  test.setTimeout(120_000);
  await open("green.png");
  const { id, nodes } = await editedPicture();
  const photo = await photoNow();
  const made = await expectColours(EDITED, "edited.png");

  await openAgain("edited.png");
  // The LUT's file has been looked at by the save: its hash comes with it.
  const plain = ({ adjustments = [], source: _source, ...node }) => ({ ...node, luts: adjustments.map(({ strength, lut }) => ({ strength, id: lut.id })) });
  expect(plain(await nodeNow(id))).toEqual(plain(nodes.at(-1)));
  const again = await photoNow();
  for (const field of ["geometry", "adjustments", "style"]) expect(again[field], field).toEqual(photo[field]);
  expect(sameRaster(await expectColours(EDITED, "edited-again.png"), made)).toBe(true);
});

// ── The photo's own ──────────────────────────────────────────────────────────

// A slider of its panel let go of at `value`.
const slide = (testId, value) => step(async () => {
  const slider = inPanel("photo").getByTestId(testId);
  await slider.fill(String(value));
  await slider.dispatchEvent("pointerup");
});
const border = () => inPanel("photo").locator("[data-frame-inner-border]");

test("the photo's row says that it is the main one, and its panel has its corners, its shadow and a border of another width on each side", async () => {
  test.setTimeout(120_000);
  await open("green.png");
  const { id } = await photoNow();
  await call("setLayersPanel", true);
  await expect(page().getByTestId("layer-main")).toHaveCount(1);
  const mark = rowOf(id).getByTestId("layer-main");
  await expect(mark).toHaveText("Main");
  await expect(mark).toHaveAttribute("title", "Main photo: it sets the artboard’s size and stays at the bottom");
  await rowOf(id).click();
  await expect.poll(() => panelOf(page())).toBe("photo");
  await call("setLayersPanel", false);

  // The corners are there always, the shadow and the border once they can be seen.
  await expect(inPanel("photo").getByTestId("frame-photo-shadow")).toHaveCount(0);
  await expect(border()).toHaveCount(0);
  await slide("frame-photo-radius", 100);
  await expect(inPanel("photo").getByTestId("frame-photo-shadow")).toBeVisible();
  await expect(border()).toHaveCount(0);
  // Round by a tenth of the short edge, 120 px.
  await expectColours({ "past a round corner": [8 / W, 8 / H, WHITE], "inside it": [60 / W, 60 / H, GREEN], "the middle": [0.5, 0.5, GREEN] });

  // Margins of a fifth of the short edge, 240 px on each side.
  await step(() => call("setPad", { top: 0.2, right: 0.2, bottom: 0.2, left: 0.2 }));
  const [outW, outH] = [W + 480, H + 480];
  const at = (x, y, rgb) => [x / outW, y / outH, rgb]; // a px of the file
  await openTool(page(), "photo");
  await expect(border()).toBeVisible();
  await slide("frame-photo-shadow", 100);
  const framed = await expectColours({
    "the shadow, under the photo": at(1140, 1460, (rgb) => rgb.every((v) => v > 60 && v < 215)),
    "the artboard's corner": at(30, 30, WHITE),
    "past the photo's round corner, in the shadow": at(248, 1432, (rgb) => rgb.every((v) => v < 235) && Math.abs(rgb[1] - rgb[2]) < 13),
    "the photo": at(1140, 840, GREEN),
  });
  expect([framed.width, framed.height]).toEqual([outW, outH]);
  await step(() => call("undo"), -1);

  // One width each, once they are not linked. 100 is a twentieth of the short edge, 60 px.
  await openTool(page(), "photo");
  const link = border().locator("button[aria-pressed]");
  await expect(link).toHaveAttribute("aria-pressed", "true");
  await link.click();
  await expect(link).toHaveAttribute("aria-pressed", "false");
  for (const [side, width] of [["Top", 100], ["Right", 60], ["Left", 30]]) {
    const field = border().getByRole("spinbutton", { name: side, exact: true });
    await step(async () => {
      await field.fill(String(width));
      await field.press("Enter");
    });
  }
  await border().getByTitle("Border color").click();
  const picker = page().getByTestId("color-picker-popover");
  await step(() => picker.getByTitle("#f55b5b", { exact: true }).click());
  await page().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  expect((await photoNow()).style).toMatchObject({
    radius: 100, shadow: 0, innerBorderWidths: { top: 100, right: 60, bottom: 0, left: 30 }, innerBorderColor: "#f55b5b",
  });
  await expectColours({
    "the border above the photo": at(1140, 210, RED),
    "and past it": at(1140, 165, WHITE),
    "the border on the right": at(2058, 840, RED),
    "past it": at(2091, 840, WHITE),
    "the border on the left": at(231, 840, RED),
    "past that": at(207, 840, WHITE),
    "none below": at(1140, 1455, WHITE),
    "the photo's top": at(1140, 255, GREEN),
    "its left": at(255, 840, GREEN),
  });
});

// ── Handwriting ──────────────────────────────────────────────────────────────

// The text's words written by hand, in its panel's dialog: these, or those it comes with. → the
// picture's id. It is selected.
async function writeByHand(words = null) {
  await inPanel("layer").getByTestId("text-handwriting").click();
  const input = page().getByTestId("handwriting-text-input");
  await expect(input).toHaveValue("Harbour");
  if (words !== null) await input.fill(words);
  await page().getByTestId("handwriting-generate").click();
  await expect(page().getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
  const { selectedIds: before } = await state();
  await step(() => page().getByTestId("handwriting-add").click());
  await expect(input).toHaveCount(0);
  await expect.poll(async () => (await state()).selectedIds).not.toEqual(before);
  const { selectedIds } = await rendered();
  expect(selectedIds).toHaveLength(1);
  return selectedIds[0];
}

test("a text written by hand from its panel is a picture in its place, one step; other words are one beside it", async () => {
  test.setTimeout(120_000);
  await open("green.png");
  await insertText(page(), "Harbour");
  const [id] = (await rendered()).selectedIds;
  const { anchor } = await nodeNow(id);
  await command(page(), "setNodeFields", id, { anchor: { ...anchor, u: 0.3, v: 0.35 }, rotation: -12 });
  const text = await nodeNow(id);
  expect(text).toMatchObject({ type: "text", text: "Harbour", rotation: -12, anchor: { u: 0.3, v: 0.35 } });

  const picture = await writeByHand();
  const now = await rendered();
  expect(now.leaves.map((leaf) => leaf.id)).toEqual([picture]);
  expect(leafOf(now, picture)).toMatchObject({ type: "image", picture: "data", generation: { kind: "handwriting", text: "Harbour", provider: "mock" } });
  expect(await nodeNow(picture)).toMatchObject({ anchor: text.anchor, rotation: -12 });
  expect(now.panel).toBe("layer");

  // One undo has the text back and takes the picture away.
  await step(() => call("undo"), -1);
  expect((await state()).leaves.map((leaf) => leaf.id)).toEqual([id]);
  expect(await nodeNow(id)).toEqual(text);
  await step(() => call("redo"));
  expect((await state()).leaves.map((leaf) => leaf.id)).toEqual([picture]);
  await step(() => call("undo"), -1);

  // Other words are no version of that text: it stays, and they are put in the middle.
  await call("selectLayers", [id]);
  const other = await writeByHand("Low tide");
  expect((await state()).leaves.map((leaf) => leaf.id).sort()).toEqual([id, other].sort());
  expect(await nodeNow(id)).toEqual(text);
  expect(await nodeNow(other)).toMatchObject({ type: "image", rotation: 0, anchor: { u: expect.closeTo(0.5, 6), v: expect.closeTo(0.5, 6) } });
});
