// A text, a sticker or handwriting on the photo that is dragged wholly into a margin is the
// artboard's from then on (docs/edit-document.md 13.3 item 8): the Frame tool lists it, it
// is in front of the subject, Save as template keeps it, and one undo puts it back on the
// photo. Half over the margin it stays the photo's and is drawn as before. One that a drag
// took off the photo while it is open is the photo's again once it is dragged wholly back
// onto it, as deep as it was; there and back in one drag is no step. Where a template has
// no margins nothing goes anywhere. While it changes hands it is drawn once at every frame,
// where the pointer has it.
//
// And a copy of the user's own text whose colour was picked keeps that colour on another
// background, as the text does.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
// One of the colour picker's presets (textState.js COLOR_SWATCHES).
const RED = "#f55b5b";
// How far a pointer moves at a time where every frame is looked at, in px.
const STEP_PX = 3;
// The canvas snaps an edge or the middle of what is dragged to its own middle and edges
// within 6 px (TextCanvas, snapAxis): a drag looked at frame by frame stays well clear.
const CLEAR_OF_SNAP_PX = 16;

let ctx;
let tmp;
let photo;
let depth; // far on the left half, near on the right one
let red; // a sticker's pixels

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const documentNow = () => call("getDocument");
const viewport = () => window().locator("[data-editor-viewport='true']");
// A layer as the stage draws it: the wrapper, and what is drawn in it.
const wrapper = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`);
const drawn = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
const row = (id) => window().locator(`[data-layer-row="${id}"]`);
const hint = () => window().locator("[data-frame-layers-hint]");
const templates = () => window().evaluate(() => window.mediaWorkspace.listFrameTemplates());

// The document's parts: the artboard, the photo on it and what is attached to the photo,
// and what the user put on the artboard.
const boardIn = (doc) => doc.artboards[0];
const photoIn = (doc) => boardIn(doc).children.find((node) => node.id === boardIn(doc).driver);
const attachedIn = (doc, id) => photoIn(doc).children.find((node) => node.id === id) ?? null;
const ownIn = (doc, id) => boardIn(doc).children.find((node) => node.id === id) ?? null;

const layerOf = (s, id) => s.layers.find((layer) => layer.id === id);
const isOwnOnBoard = (s, id) => s.artboardLayers.some((layer) => layer.id === id && layer.kind === "own");

// How light a colour ("#rrggbb") is, 0 to 1.
function lightness(hex) {
  expect(hex, "a colour").toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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

// Until the page has drawn twice more.
const frames = () => window().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function pickTool(tool) {
  await window().getByTestId(`tool-${tool}`).click();
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

// The artboard and the photo on the screen, as they were drawn last.
async function onScreen() {
  const s = await rendered();
  const at = await viewport().boundingBox();
  const { outputRect: o, outputContentRect: c } = s;
  return {
    board: { x: at.x + o.x, y: at.y + o.y, w: o.width, h: o.height },
    photo: { x: at.x + c.x, y: at.y + c.y, w: c.width, h: c.height },
  };
}
const middleOf = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
// The middle of the margin below the photo.
const bottomMargin = ({ board, photo: p }) => ({ x: p.x + p.w / 2, y: (p.y + p.h + board.y + board.h) / 2 });
const photoMiddle = ({ photo: p }) => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 });

// A layer grabbed at its middle and put down with its middle at `to`.
async function dragTo(id, to, steps = 12) {
  const from = middleOf(await drawn(id).boundingBox());
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  await window().mouse.move(to.x, to.y, { steps });
  await window().mouse.up();
}

// The editor on the photo, in a tool, with the given depth.
async function open(tool = "text") {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, tool);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  await call("loadTestDepth", depth);
  return rendered();
}

// A margin below the photo half as tall as the photo (pad is in its short edge).
async function withMargin() {
  await step(() => call("setPad", { bottom: 0.5 }));
  await expect.poll(async () => (await state()).canvasPad?.bottom).toBe(0.5);
  return onScreen();
}

// Behind the subject, low on the photo and alone, so that no snap line is near it as it
// is dragged straight down.
const words = (over = {}) => ({
  id: "words", type: "text", text: "Margin", x: 0.5, y: 0.9, zPosition: 0.5, rotation: 0, opacity: 100, align: "center",
  fontFamily: "Plus Jakarta Sans", fontSize: 90, fontWeight: 400, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100,
  bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false, ...over,
});
const sticker = (over = {}) => ({
  id: "sticker", type: "sticker", stickerPath: red, naturalWidth: 64, naturalHeight: 64,
  scale: 0.06, x: 0.3, y: 0.9, rotation: 0, opacity: 100, zPosition: 1, ...over,
});

async function put(layers) {
  await step(() => call("setTestLayers", layers));
  await expect.poll(async () => (await state()).attachedLayers).toEqual(layers.map(({ id }) => id));
  return rendered();
}

// All of what is drawn of `id` is below the photo.
async function expectBelowPhoto(id, { photo: p }, label) {
  const box = await drawn(id).boundingBox();
  expect(box.y, `${label}: ${JSON.stringify(box)} below the photo's bottom at ${p.y + p.h}`).toBeGreaterThan(p.y + p.h);
}

// What the page drew of `id` at every frame from now on: how many of it, where the middle
// of the first is, and whether that is the element it was drawn by when this began.
async function watchFrames(id) {
  await window().evaluate((watched) => {
    const seen = { frames: [], on: true };
    const all = () => document.querySelectorAll(`[data-editor-layer-wrapper="${CSS.escape(watched)}"]`);
    const [first] = all();
    const tick = () => {
      if (!seen.on) return;
      const now = all();
      const box = now[0]?.querySelector(":scope > div")?.getBoundingClientRect();
      seen.frames.push({ count: now.length, same: now[0] === first, at: box ? [box.x + box.width / 2, box.y + box.height / 2] : null });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__marginFrames = seen;
  }, id);
}
const watched = () => window().evaluate(() => {
  window.__marginFrames.on = false;
  return window.__marginFrames.frames;
});

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-text-into-margin-")));
  ctx = await launchApp({ testName: "text-into-margin" });

  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY[0], g: GREY[1], b: GREY[2] } } })
    .withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);

  const field = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
    .png().toBuffer();
  depth = `data:image/png;base64,${field.toString("base64")}`;
  red = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer()).toString("base64")}`;
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("half over the margin a text is the photo's and drawn as before, behind the subject", async () => {
  await open();
  const screen = await withMargin();
  await put([words()]);
  await expect(wrapper("words")).not.toHaveCSS("mask-image", "none");

  const s = await step(() => dragTo("words", { x: screen.photo.x + screen.photo.w / 2, y: screen.photo.y + screen.photo.h }));
  const box = await drawn("words").boundingBox();
  const bottom = screen.photo.y + screen.photo.h;
  expect(box.y < bottom && box.y + box.height > bottom, `${JSON.stringify(box)} over the photo's bottom at ${bottom}`).toBe(true);
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z).toBe(0.5);
  await expect(wrapper("words")).not.toHaveCSS("mask-image", "none");
});

test("wholly in the margin a text is the artboard's: drawn once at every frame where the pointer has it, listed in the Frame tool, in front, and one undo puts it back", async () => {
  await open();
  const screen = await withMargin();
  // A sticker above it, high on the photo and out of the way.
  const before = await put([words(), sticker({ x: 0.15, y: 0.25 })]);
  const was = await documentNow();
  const start = middleOf(await drawn("words").boundingBox());
  const to = bottomMargin(screen);
  const { height } = await drawn("words").boundingBox();
  // Clear of the artboard's middle and its bottom, where the canvas snaps (TextCanvas).
  const half = screen.board.y + screen.board.h / 2;
  expect(start.y - height / 2 - half, "the text's top below the artboard's middle").toBeGreaterThan(CLEAR_OF_SNAP_PX);
  expect(screen.board.y + screen.board.h - (to.y + height / 2), "its bottom above the artboard's").toBeGreaterThan(CLEAR_OF_SNAP_PX);
  expect(to.y - height / 2, "all of it in the margin at the end").toBeGreaterThan(screen.photo.y + screen.photo.h);

  // Straight down, a few px at a time, each drawn before the next: where it is drawn,
  // against the pointer, and whose it is.
  const [x, y0] = [Math.round(start.x), Math.round(start.y)];
  await window().mouse.move(x, y0);
  await window().mouse.down();
  await watchFrames("words");
  const settled = [];
  const offset = { x: null, y: null };
  for (let y = y0 + STEP_PX; y <= Math.round(to.y); y += STEP_PX) {
    await window().mouse.move(x, y);
    await call("waitForRender");
    await frames();
    const at = middleOf(await drawn("words").boundingBox());
    if (offset.x === null) Object.assign(offset, { x: at.x - x, y: at.y - y });
    settled.push({ y, dx: at.x - x - offset.x, dy: at.y - y - offset.y, onPhoto: (await state()).attachedLayers.includes("words") });
  }
  await window().mouse.up();
  const seen = await watched();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);

  // It changed hands while it was dragged, and stayed under the pointer as it did.
  const change = settled.findIndex(({ onPhoto }) => !onPhoto);
  expect(change, JSON.stringify(settled)).toBeGreaterThan(0);
  expect(settled.slice(change).every(({ onPhoto }) => !onPhoto), JSON.stringify(settled)).toBe(true);
  for (const { y, dx, dy } of settled) expect(Math.hypot(dx, dy), `off the pointer by [${dx}, ${dy}] at y ${y}`).toBeLessThanOrEqual(1);
  // Once at every frame, by the same element, and never further from one frame to the next
  // than the pointer.
  expect(seen.length).toBeGreaterThan(settled.length);
  expect(seen.filter(({ count, at }) => count !== 1 || !at), "frames without it once").toEqual([]);
  expect(seen.filter(({ same }) => !same), "frames where it is drawn by another element").toEqual([]);
  for (let i = 1; i < seen.length; i += 1) {
    const [[x0, y1], [x1, y2]] = [seen[i - 1].at, seen[i].at];
    expect(Math.hypot(x1 - x0, y2 - y1), `frame ${i}`).toBeLessThanOrEqual(STEP_PX + 1);
  }

  const s = await rendered();
  await expectBelowPhoto("words", screen, "dropped");
  expect(s.attachedLayers).toEqual(["sticker"]);
  expect(isOwnOnBoard(s, "words")).toBe(true);
  expect(s.layers.map(({ id }) => id), "in front of what is on the photo").toEqual(["sticker", "words"]);
  const doc = await documentNow();
  expect(attachedIn(doc, "words")).toBeNull();
  expect(ownIn(doc, "words")).toMatchObject({ type: "text", text: "Margin" });
  expect(ownIn(doc, "words").occlusion ?? null, "nothing is behind the subject on the artboard").toBeNull();
  await expect(wrapper("words")).toHaveCSS("mask-image", "none");

  // The Text tool lists what is on the photo, and counts it among the Frame tool's.
  await expect(row("words")).toHaveCount(0);
  await expect(hint()).toHaveText("1 item in the margin, in the Frame tool");
  await pickTool("frame");
  await expect(row("words")).toBeVisible();
  await pickTool("text");

  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex);
  const back = await rendered();
  expect(await documentNow()).toEqual(was);
  expect(back.attachedLayers).toEqual(["words", "sticker"]);
  expect(isOwnOnBoard(back, "words")).toBe(false);
  await expect(row("words")).toBeVisible();
  await expect(hint()).toHaveCount(0);
  await expect(wrapper("words")).not.toHaveCSS("mask-image", "none");
});

test("dragged back wholly onto the photo, a text that came off it is the photo's again, as deep as it was; half on it, not yet", async () => {
  await open();
  const screen = await withMargin();
  await put([words()]);
  await step(() => dragTo("words", bottomMargin(screen)));
  expect((await rendered()).attachedLayers).toEqual([]);

  // Its middle on the photo's bottom edge: half of it is on the photo, which is not all.
  let s = await step(() => dragTo("words", { x: screen.photo.x + screen.photo.w / 2, y: screen.photo.y + screen.photo.h }));
  expect(s.attachedLayers).toEqual([]);
  expect(isOwnOnBoard(s, "words")).toBe(true);
  await expect(wrapper("words")).toHaveCSS("mask-image", "none");

  s = await step(() => dragTo("words", photoMiddle(screen)));
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z, "as deep as it was").toBe(0.5);
  await expect(wrapper("words")).not.toHaveCSS("mask-image", "none");
  await expect(row("words")).toBeVisible();
});

test("into the margin and back in one drag is no step: the photo's text as it was", async () => {
  await open();
  const screen = await withMargin();
  const before = await put([words()]);
  const was = await documentNow();
  const start = middleOf(await drawn("words").boundingBox());
  const [x, y] = [Math.round(start.x), Math.round(start.y)];
  const to = bottomMargin(screen);

  await window().mouse.move(x, y);
  await window().mouse.down();
  await window().mouse.move(to.x, to.y, { steps: 10 });
  // On the artboard while it is there.
  const there = await rendered();
  expect(there.attachedLayers).toEqual([]);
  expect(isOwnOnBoard(there, "words")).toBe(true);
  await window().mouse.move(x, y, { steps: 10 });
  await window().mouse.up();

  const s = await rendered();
  expect([s.historyIndex, s.historyLength]).toEqual([before.historyIndex, before.historyLength]);
  expect(await documentNow()).toEqual(was);
  expect(s.attachedLayers).toEqual(["words"]);
  await expect(wrapper("words")).not.toHaveCSS("mask-image", "none");
});

test("where a template has no margins nothing goes off the photo", async () => {
  await open();
  await put([words(), sticker()]);
  await step(() => call("applyFramePreset", "overlay-exif"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const s0 = await rendered();
  expect(Object.values(s0.canvasPad ?? {}).every((value) => value === 0), JSON.stringify(s0.canvasPad)).toBe(true);
  const screen = await onScreen();
  expect(Math.abs(screen.board.h - screen.photo.h), "no margin drawn").toBeLessThan(1);

  // All of it below the photo, which is not on the artboard either.
  for (const id of ["words", "sticker"]) {
    const { height } = await drawn(id).boundingBox();
    const below = { x: screen.photo.x + screen.photo.w / 2 + (id === "words" ? -40 : 40), y: screen.photo.y + screen.photo.h + height };
    const s = await step(() => dragTo(id, below));
    await expectBelowPhoto(id, screen, id);
    expect(s.attachedLayers, id).toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(false);
  }
});

test("a sticker and handwriting go into the margin and back as a text does", async () => {
  await open();
  const screen = await withMargin();
  const hand = sticker({ id: "hand", x: 0.7, handwriting: { text: "hi", provider: "mock", styleId: "brush" } });
  await put([sticker(), hand]);

  for (const id of ["sticker", "hand"]) {
    const margin = bottomMargin(screen);
    let s = await step(() => dragTo(id, { x: margin.x + (id === "hand" ? 60 : -60), y: margin.y }));
    await expectBelowPhoto(id, screen, id);
    expect(s.attachedLayers, id).not.toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(true);
    expect(layerOf(s, id).stickerPathKind, id).toBe("data");

    s = await step(() => dragTo(id, photoMiddle(screen)));
    expect(s.attachedLayers, id).toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(false);
  }
  const s = await rendered();
  expect(layerOf(s, "hand").handwriting).toEqual({ text: "hi", provider: "mock", styleId: "brush" });
  expect(layerOf(s, "hand").stickerPathKind).toBe("data");
});

test("Save as template keeps a photo text dragged into the margin, and not one left on the photo", async () => {
  await open();
  const screen = await withMargin();
  await put([words({ text: "In the margin" }), words({ id: "stays", text: "On the photo", x: 0.5, y: 0.3, zPosition: 1 })]);
  await step(() => dragTo("words", bottomMargin(screen)));
  expect((await rendered()).attachedLayers).toEqual(["stays"]);

  await pickTool("frame");
  const had = (await templates()).length;
  await window().locator("[data-save-frame-template]").click();
  const name = window().locator("[data-frame-template-name] input");
  await name.fill("Words in the margin");
  await name.press("Enter");
  await expect.poll(async () => (await templates()).length).toBe(had + 1);
  const saved = (await templates()).find((tpl) => tpl.name === "Words in the margin");
  const texts = saved.layers.filter((layer) => layer.type === "text").map((layer) => layer.text);
  expect(texts).toContain("In the margin");
  expect(JSON.stringify(saved)).not.toContain("On the photo");
  expect(saved.canvas.pad.bottom).toBeCloseTo(0.5, 6);
});

test("a copy of the user's own text whose colour was picked keeps that colour on another background", async () => {
  await open("frame");
  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const own = async () => (await state()).artboardLayers.filter(({ kind }) => kind === "own").map(({ id }) => id);

  // Two of the user's own texts: one keeps the colour the app gives it.
  await step(() => window().locator("[data-frame-text]").click());
  const [picked] = await own();
  await step(() => window().locator("[data-frame-text]").click());
  const auto = (await own()).find((id) => id !== picked);
  const ink = async (id) => lightness(layerOf(await rendered(), id).fillColor);
  expect(await ink(auto), "the app's colour on white").toBeLessThan(0.3);

  // The other one red. The pick is a step once nothing more has come for a moment.
  await call("selectLayers", [picked]);
  await expect.poll(async () => (await state()).selectedIds).toEqual([picked]);
  const picker = window().getByTestId("color-picker-popover");
  await step(async () => {
    await window().locator('[data-editor-section="Fill"]').getByTitle("Edit color").click();
    await picker.getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  expect(ownIn(await documentNow(), picked).autoColor, "picked").toBe(false);

  // Copied and pasted: a text of the user's own on the artboard, red too.
  await pickTool("text");
  await pickTool("frame");
  expect((await state()).selectedIds).toEqual([picked]);
  const copied = await rendered();
  await window().keyboard.press("ControlOrMeta+c");
  await window().keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await state()).layers.length).toBe(copied.layers.length + 1);
  await expect.poll(async () => (await state()).selectedIds).not.toEqual([picked]);
  const [copy] = (await rendered()).selectedIds;
  expect(isOwnOnBoard(await rendered(), copy)).toBe(true);
  expect(layerOf(await rendered(), copy).fillColor, "the copy on white").toBe(RED);
  expect(ownIn(await documentNow(), copy).autoColor, "the copy's colour is picked").toBe(false);

  // On black the app's colour goes light, the picked one stays.
  await step(() => window().locator('[data-frame-canvas] [data-bg-color="#000000"]').click());
  expect(await ink(auto), "the app's colour on black").toBeGreaterThan(0.7);
  expect(layerOf(await rendered(), picked).fillColor, "the text on black").toBe(RED);
  expect(layerOf(await rendered(), copy).fillColor, "the copy on black").toBe(RED);
});
