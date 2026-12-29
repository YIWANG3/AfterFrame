// A text, a sticker or handwriting on the photo that is dragged wholly into a margin is the
// artboard's from then on (docs/edit-document.md 13.3 item 8): it is among the artboard's, it
// is in front of the subject, Save as template keeps it, and one undo puts it back on the
// photo. Half over the margin it stays the photo's and is drawn as before, under the
// template's lines; in the margin it is over them. Whose it is goes by what is drawn of it,
// not by its middle. One that a drag took off the photo while it is open is the photo's
// again once it is dragged wholly back onto it, as deep as it was, also once the margins
// are gone; there and back in one drag is no step. Where a template has no margins nothing
// goes off the photo, and wholly past the artboard's edge, in no margin, it stays the
// photo's. While it changes hands it is drawn once at every frame, as large, where the
// pointer has it.
//
// And a copy of the user's own text, or of a template's line, whose colour was picked
// keeps that colour on another background, as the text does.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, pickTool, wideStage, layersPanelAsLaunched } = require("./helpers/app");
const { leafOf, putLayers } = require("./helpers/document");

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
// A layer's hit box on the stage (R5's C4: the layer canvas draws it under that).
const drawn = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
// Whether the stage hides it behind the subject (getLayerMask: the layer canvas's
// occlusion; before R5's C4 the wrapper's CSS mask).
const masked = (id) => call("getLayerMask", id).then((mask) => !!mask);
const templates = () => window().evaluate(() => window.mediaWorkspace.listFrameTemplates());

// The document's parts: the artboard, the photo on it and what is attached to the photo,
// and what the user put on the artboard.
const boardIn = (doc) => doc.artboards[0];
const photoIn = (doc) => boardIn(doc).children.find((node) => node.id === boardIn(doc).driver);
const attachedIn = (doc, id) => photoIn(doc).children.find((node) => node.id === id) ?? null;
const ownIn = (doc, id) => boardIn(doc).children.find((node) => node.id === id) ?? null;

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

// The editor on the photo, in Properties, with the given depth.
async function open() {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, "none");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  await call("loadTestDepth", depth);
  return rendered();
}

// A margin below the photo half as tall as the photo (pad is in its short edge).
async function withMargin() {
  await step(() => call("setPad", { bottom: 0.5 }));
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.5);
  return onScreen();
}

// Behind the subject, low on the photo and alone, so that no snap line is near it as it
// is dragged straight down.
const words = (over = {}) => ({
  id: "words", type: "text", text: "Margin", anchor: { u: 0.5, v: 0.9 }, occlusion: 0.5, rotation: 0, opacity: 100, align: "center",
  fontFamily: "Plus Jakarta Sans", fontSize: 90, fontWeight: 400, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100,
  bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false, ...over,
});
const sticker = (over = {}) => ({
  id: "sticker", type: "image", src: red, natural: { w: 64, h: 64 },
  scale: 0.06, anchor: { u: 0.3, v: 0.9 }, rotation: 0, opacity: 100, ...over,
});

async function put(layers) {
  await step(() => putLayers(window(), layers));
  await expect.poll(async () => (await state()).attachedLayers).toEqual(layers.map(({ id }) => id));
  return rendered();
}

// All of what is drawn of `id` is below the photo.
async function expectBelowPhoto(id, { photo: p }, label) {
  const box = await drawn(id).boundingBox();
  expect(box.y, `${label}: ${JSON.stringify(box)} below the photo's bottom at ${p.y + p.h}`).toBeGreaterThan(p.y + p.h);
}

// What the page drew of `id` at every frame from now on: how many of it, where the middle
// of the first is and how large it is, and whether that is the element it was drawn by
// when this began; and the layer canvas's nodes of it (R5's C4), the middle of each that
// was drawn.
async function watchFrames(id) {
  await window().evaluate((watched) => {
    const seen = { frames: [], on: true };
    const all = () => document.querySelectorAll(`[data-editor-layer-wrapper="${CSS.escape(watched)}"]`);
    const [first] = all();
    const tick = () => {
      if (!seen.on) return;
      const now = all();
      const box = now[0]?.querySelector(":scope > div")?.getBoundingClientRect();
      const nodes = window.__afterframeTest.getLayerCanvas()?.nodes.filter((node) => node.id === watched && node.drawn) ?? [];
      seen.frames.push({
        count: now.length, same: now[0] === first, at: box ? [box.x + box.width / 2, box.y + box.height / 2] : null, size: box ? [box.width, box.height] : null,
        canvas: nodes.map(({ box: b }) => (b ? [b.x + b.width / 2, b.y + b.height / 2] : null)),
      });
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
  await layersPanelAsLaunched(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("half over the margin a text is the photo's and drawn as before, behind the subject", async () => {
  await open();
  const screen = await withMargin();
  await put([words()]);
  await expect.poll(() => masked("words")).toBe(true);

  // Its middle off the photo, and a quarter of it still on it: by what is drawn, not its middle.
  const { height } = await drawn("words").boundingBox();
  const s = await step(() => dragTo("words", { x: screen.photo.x + screen.photo.w / 2, y: screen.photo.y + screen.photo.h + height / 4 }));
  const box = await drawn("words").boundingBox();
  const bottom = screen.photo.y + screen.photo.h;
  expect(box.y < bottom && box.y + box.height > bottom, `${JSON.stringify(box)} over the photo's bottom at ${bottom}`).toBe(true);
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z).toBe(0.5);
  await expect.poll(() => masked("words")).toBe(true);
});

test("wholly in the margin a text is the artboard's: drawn once at every frame where the pointer has it, among the artboard's, in front, and one undo puts it back", async () => {
  await open();
  const screen = await withMargin();
  // A sticker above it, high on the photo and out of the way.
  const before = await put([words(), sticker({ anchor: { u: 0.15, v: 0.25 } })]);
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
  const issued = [y0];
  const offset = { x: null, y: null };
  for (let y = y0 + STEP_PX; y <= Math.round(to.y); y += STEP_PX) {
    await window().mouse.move(x, y);
    issued.push(y);
    await call("waitForRender");
    await frames();
    const box = await drawn("words").boundingBox();
    const at = middleOf(box);
    if (offset.x === null) Object.assign(offset, { x: at.x - x, y: at.y - y });
    settled.push({ y, top: box.y, dx: at.x - x - offset.x, dy: at.y - y - offset.y, onPhoto: (await state()).attachedLayers.includes("words") });
  }
  await window().mouse.up();
  const seen = await watched();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);

  // It changed hands while it was dragged, and stayed under the pointer as it did.
  const change = settled.findIndex(({ onPhoto }) => !onPhoto);
  expect(change, JSON.stringify(settled)).toBeGreaterThan(0);
  expect(settled.slice(change).every(({ onPhoto }) => !onPhoto), JSON.stringify(settled)).toBe(true);
  for (const { y, dx, dy } of settled) expect(Math.hypot(dx, dy), `off the pointer by [${dx}, ${dy}] at y ${y}`).toBeLessThanOrEqual(1);
  // When none of what is drawn of it is on the photo any more, not when its middle is not:
  // its top passed the photo's bottom on the move it changed hands, and not before.
  const bottom = screen.photo.y + screen.photo.h;
  expect(settled[change].top, JSON.stringify(settled)).toBeGreaterThanOrEqual(bottom - STEP_PX);
  expect(settled[change - 1].top, JSON.stringify(settled)).toBeLessThan(bottom + STEP_PX);
  // Once at every frame, by the same element, as large, and where one of the pointer's moves
  // put it: straight down with the pointer, a move at a time.
  expect(seen.length).toBeGreaterThan(settled.length);
  expect(seen.filter(({ count, at }) => count !== 1 || !at), "frames without it once").toEqual([]);
  expect(seen.filter(({ same }) => !same), "frames where it is drawn by another element").toEqual([]);
  // The layer canvas drew it once at every frame, its middle where its hit box's is (R5's
  // plan 4.4: in the commit the hit box moves in).
  const offCanvas = seen.map(({ at, canvas }, i) => (canvas.length !== 1 || !canvas[0] ? `frame ${i}: drawn ${canvas.length} times`
    : Math.hypot(canvas[0][0] - at[0], canvas[0][1] - at[1]) > 1 ? `frame ${i}: its middle ${canvas[0].map((v) => v.toFixed(2))} on the canvas, ${at.map((v) => v.toFixed(2))} its hit box's` : null)).filter(Boolean);
  expect(offCanvas, "frames where the layer canvas has it not once, or not where its hit box is").toEqual([]);
  const [w0, h0] = seen[0].size;
  expect(seen.filter(({ size: [w, h] }) => Math.abs(w - w0) > 1 || Math.abs(h - h0) > 1), "frames where it is drawn at another size").toEqual([]);
  for (const [i, { at: [ax, ay] }] of seen.entries()) {
    const off = Math.min(...issued.map((py) => Math.hypot(ax - offset.x - x, ay - offset.y - py)));
    expect(off, `frame ${i} off every place the pointer put it`).toBeLessThanOrEqual(1);
  }
  for (let i = 1; i < seen.length; i += 1) {
    const [[x0, y1], [x1, y2]] = [seen[i - 1].at, seen[i].at];
    expect(Math.abs(x1 - x0), `frame ${i} across`).toBeLessThanOrEqual(1);
    expect(y2 - y1, `frame ${i} down`).toBeGreaterThanOrEqual(-1);
    expect(y2 - y1, `frame ${i} down`).toBeLessThanOrEqual(STEP_PX + 1);
  }

  const s = await rendered();
  await expectBelowPhoto("words", screen, "dropped");
  expect(s.attachedLayers).toEqual(["sticker"]);
  expect(isOwnOnBoard(s, "words")).toBe(true);
  expect(s.leaves.map(({ id }) => id), "in front of what is on the photo").toEqual(["sticker", "words"]);
  const doc = await documentNow();
  expect(attachedIn(doc, "words")).toBeNull();
  expect(ownIn(doc, "words")).toMatchObject({ type: "text", text: "Margin" });
  expect(ownIn(doc, "words").occlusion ?? null, "nothing is behind the subject on the artboard").toBeNull();
  await expect.poll(() => masked("words")).toBe(false);

  // What is on the artboard, the margin's one item.
  expect(s.artboardLayers.map(({ id }) => id)).toEqual(["words"]);

  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex);
  const back = await rendered();
  expect(await documentNow()).toEqual(was);
  expect(back.attachedLayers).toEqual(["words", "sticker"]);
  expect(isOwnOnBoard(back, "words")).toBe(false);
  expect(back.artboardLayers, "nothing in the margin").toEqual([]);
  await expect.poll(() => masked("words")).toBe(true);
});

test("dragged back wholly onto the photo, a text that came off it is the photo's again, as deep as it was; half on it, not yet; and so once the margins are gone", async () => {
  await open();
  const screen = await withMargin();
  await put([words()]);
  await step(() => dragTo("words", bottomMargin(screen)));
  expect((await rendered()).attachedLayers).toEqual([]);

  // Its middle on the photo, and a quarter of it still in the margin: not all of it is on
  // the photo, by what is drawn.
  const { height } = await drawn("words").boundingBox();
  let s = await step(() => dragTo("words", { x: screen.photo.x + screen.photo.w / 2, y: screen.photo.y + screen.photo.h - height / 4 }));
  expect(s.attachedLayers).toEqual([]);
  expect(isOwnOnBoard(s, "words")).toBe(true);
  await expect.poll(() => masked("words")).toBe(false);

  s = await step(() => dragTo("words", photoMiddle(screen)));
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z, "as deep as it was").toBe(0.5);
  await expect.poll(() => masked("words")).toBe(true);
  expect(s.artboardLayers.map(({ id }) => id)).not.toContain("words");

  // Into the margin again, and the margin taken away: pinned to the artboard's bottom, it is
  // over the photo now. Dragged onto its middle it is the photo's again all the same.
  await step(() => dragTo("words", bottomMargin(screen)));
  expect(isOwnOnBoard(await rendered(), "words")).toBe(true);
  await step(() => call("setPad", { bottom: 0 }));
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0);
  s = await step(async () => dragTo("words", photoMiddle(await onScreen())));
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z, "as deep as it was").toBe(0.5);
  expect(s.artboardLayers.map(({ id }) => id)).not.toContain("words");
});

// The photo's are under the artboard's, the template's lines among them (plan 2 #11): half
// in the bar it is under the camera's name, and wholly in it over that.
test("a text over a template's line is under it while it is the photo's, and over it once it is the artboard's", async () => {
  await wideStage(window()); // room for the text in the bar in a small window
  await open();
  await put([words()]);
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const index = (s, id) => s.leaves.findIndex((layer) => layer.id === id);
  const screen = await onScreen();
  const { board } = screen;
  const model = (await rendered()).artboardLayers.find(({ element }) => element === "model").box;
  const line = {
    x: board.x + (model.x + model.w / 2) * board.w, y: board.y + (model.y + model.h / 2) * board.h, top: board.y + model.y * board.h,
  };
  const { height } = await drawn("words").boundingBox();
  // All of it below the photo with its middle on the line's, and over the line.
  expect(line.y - height / 2, "all of it in the bar").toBeGreaterThan(screen.photo.y + screen.photo.h);

  let s = await step(() => dragTo("words", { x: line.x, y: screen.photo.y + screen.photo.h }));
  expect(s.attachedLayers).toEqual(["words"]);
  expect(index(s, "words"), "under the camera's name").toBeLessThan(index(s, "frame/model"));
  // Grabbed above the line, which is not over it there.
  expect(middleOf(await drawn("words").boundingBox()).y).toBeLessThan(line.top);

  s = await step(() => dragTo("words", line));
  expect(s.attachedLayers).toEqual([]);
  expect(isOwnOnBoard(s, "words")).toBe(true);
  expect(index(s, "words"), "over the camera's name").toBeGreaterThan(index(s, "frame/model"));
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
  await expect.poll(() => masked("words")).toBe(true);
});

test("where a template has no margins nothing goes off the photo", async () => {
  await open();
  await put([words(), sticker()]);
  await step(() => call("applyFramePreset", "overlay-exif"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const s0 = await rendered();
  expect(Object.values(s0.board.size.pad).every((value) => value === 0), JSON.stringify(s0.board.size.pad)).toBe(true);
  const screen = await onScreen();
  expect(Math.abs(screen.board.h - screen.photo.h), "no margin drawn").toBeLessThan(1);

  // All of it below the photo, which is past the artboard's edge too: in no margin.
  for (const id of ["words", "sticker"]) {
    const { height } = await drawn(id).boundingBox();
    const below = { x: screen.photo.x + screen.photo.w / 2 + (id === "words" ? -40 : 40), y: screen.photo.y + screen.photo.h + height };
    const s = await step(() => dragTo(id, below));
    await expectBelowPhoto(id, screen, id);
    expect(s.attachedLayers, id).toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(false);
  }
});

// Off the photo and in no margin: above bar-full, which has none there, all of it past the
// artboard's top. It stays the photo's, as it always was.
test("wholly past the artboard's edge a text stays the photo's: not among the artboard's, and one undo puts it back", async () => {
  await open();
  await put([words()]);
  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const screen = await onScreen();
  expect(Math.abs(screen.photo.y - screen.board.y), "no margin above the photo").toBeLessThan(1);
  // What is on the artboard: the template's lines.
  const counted = (await rendered()).artboardLayers.map(({ id }) => id);
  expect(counted).not.toContain("words");
  const was = await documentNow();

  // Straight up, its bottom well above the artboard's top, clear of where the canvas snaps.
  const { height } = await drawn("words").boundingBox();
  const to = { x: screen.board.x + screen.board.w / 2, y: screen.board.y - CLEAR_OF_SNAP_PX - height / 2 };
  const s = await step(() => dragTo("words", to));
  const box = await drawn("words").boundingBox();
  expect(box.y + box.height, `${JSON.stringify(box)} above the artboard's top at ${screen.board.y}`).toBeLessThan(screen.board.y);
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z, "behind the subject still").toBe(0.5);
  expect(s.artboardLayers.map(({ id }) => id), "what is on the artboard, without it").toEqual(counted);

  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(s.historyIndex - 1);
  expect(await documentNow()).toEqual(was);
  expect((await rendered()).attachedLayers).toEqual(["words"]);
});

// Through bar-full's bar and on past the artboard's bottom in one drag: the artboard's while
// it is in the bar, and the photo's again where it is let go of, as deep as it was.
test("through the bar and on past the artboard's edge in one drag a text is the photo's at the end: behind the subject, one step", async () => {
  await wideStage(window()); // room for the text in the bar in a small window
  await open();
  await put([words()]);
  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const screen = await onScreen();
  const counted = (await rendered()).artboardLayers.map(({ id }) => id);
  expect(counted).not.toContain("words");
  const was = await documentNow();
  const head = await rendered();
  const { height } = await drawn("words").boundingBox();
  const start = middleOf(await drawn("words").boundingBox());
  const [below, bottom] = [screen.photo.y + screen.photo.h, screen.board.y + screen.board.h];
  // Wholly in the bar at its middle, though the canvas snaps it by up to 6 px (TextCanvas).
  expect((bottom - below - height) / 2, "room in the bar").toBeGreaterThan(6);
  const x = screen.board.x + screen.board.w / 2;

  await window().mouse.move(start.x, start.y);
  await window().mouse.down();
  await window().mouse.move(x, (below + bottom) / 2, { steps: 8 });
  const there = await rendered();
  expect(there.attachedLayers, "the artboard's in the bar").toEqual([]);
  expect(isOwnOnBoard(there, "words")).toBe(true);
  // All of it past the artboard's bottom, clear of where the canvas snaps.
  await window().mouse.move(x, bottom + CLEAR_OF_SNAP_PX + height / 2, { steps: 4 });
  await window().mouse.up();
  await expect.poll(async () => (await state()).historyIndex).toBe(head.historyIndex + 1);

  const s = await rendered();
  const box = await drawn("words").boundingBox();
  expect(box.y, `${JSON.stringify(box)} below the artboard's bottom at ${bottom}`).toBeGreaterThan(bottom);
  expect(s.attachedLayers).toEqual(["words"]);
  expect(isOwnOnBoard(s, "words")).toBe(false);
  expect(attachedIn(await documentNow(), "words")?.occlusion?.z, "as deep as it was").toBe(0.5);
  await expect.poll(() => masked("words")).toBe(true);
  expect(s.artboardLayers.map(({ id }) => id), "what is on the artboard, without it").toEqual(counted);

  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(head.historyIndex);
  expect(await documentNow()).toEqual(was);
  expect((await rendered()).attachedLayers).toEqual(["words"]);
});

test("a sticker and handwriting go into the margin and back as a text does", async () => {
  await open();
  const screen = await withMargin();
  // Made of a file, and drawn of what was cut out of that.
  const hand = sticker({
    id: "hand", anchor: { u: 0.7, v: 0.9 }, source: { kind: "file", path: "/hand.png" },
    generation: { kind: "handwriting", text: "hi", provider: "mock", styleId: "brush" },
  });
  await put([sticker(), hand]);

  for (const id of ["sticker", "hand"]) {
    const margin = bottomMargin(screen);
    let s = await step(() => dragTo(id, { x: margin.x + (id === "hand" ? 60 : -60), y: margin.y }));
    await expectBelowPhoto(id, screen, id);
    expect(s.attachedLayers, id).not.toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(true);
    expect(leafOf(s, id).picture, id).toBe("data");

    s = await step(() => dragTo(id, photoMiddle(screen)));
    expect(s.attachedLayers, id).toContain(id);
    expect(isOwnOnBoard(s, id), id).toBe(false);
  }
  const s = await rendered();
  expect(leafOf(s, "hand").generation).toEqual({ kind: "handwriting", text: "hi", provider: "mock", styleId: "brush" });
  expect(leafOf(s, "hand").picture).toBe("data");
});

test("Save as template keeps a photo text dragged into the margin, and not one left on the photo", async () => {
  await open();
  const screen = await withMargin();
  await put([words({ text: "In the margin" }), words({ id: "stays", text: "On the photo", anchor: { u: 0.5, v: 0.3 }, occlusion: 1 })]);
  await step(() => dragTo("words", bottomMargin(screen)));
  expect((await rendered()).attachedLayers).toEqual(["stays"]);

  await pickTool(window(), "frame");
  const had = (await templates()).length;
  await window().getByTestId("frame-more").click();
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

test("a copy of the user's own text whose colour was picked keeps that colour on another background, and so does a copy of a template's line", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  const own = async () => (await state()).artboardLayers.filter(({ kind }) => kind === "own").map(({ id }) => id);

  // Two of the user's own texts: one keeps the colour the app gives it.
  await pickTool(window(), "frame");
  await step(() => window().locator("[data-frame-text]").click());
  const [picked] = await own();
  await step(() => window().locator("[data-frame-text]").click());
  const auto = (await own()).find((id) => id !== picked);
  const ink = async (id) => lightness(leafOf(await rendered(), id).fillColor);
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
  expect((await state()).selectedIds).toEqual([picked]);
  const copied = await rendered();
  await window().keyboard.press("ControlOrMeta+c");
  await window().keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await state()).leaves.length).toBe(copied.leaves.length + 1);
  await expect.poll(async () => (await state()).selectedIds).not.toEqual([picked]);
  const [copy] = (await rendered()).selectedIds;
  expect(isOwnOnBoard(await rendered(), copy)).toBe(true);
  expect(leafOf(await rendered(), copy).fillColor, "the copy on white").toBe(RED);
  expect(ownIn(await documentNow(), copy).autoColor, "the copy's colour is picked").toBe(false);

  // The camera's name red too, copied and pasted: a text of the user's own, red as well.
  await call("selectLayers", ["frame/model"]);
  await expect.poll(async () => (await state()).selectedIds).toEqual(["frame/model"]);
  await step(async () => {
    await window().locator('[data-editor-section="Fill"]').getByTitle("Edit color").click();
    await picker.getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  expect((await state()).selectedIds).toEqual(["frame/model"]);
  const lined = await rendered();
  await window().keyboard.press("ControlOrMeta+c");
  await window().keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await state()).leaves.length).toBe(lined.leaves.length + 1);
  await expect.poll(async () => (await state()).selectedIds).not.toEqual(["frame/model"]);
  const [line] = (await rendered()).selectedIds;
  expect(isOwnOnBoard(await rendered(), line)).toBe(true);
  expect(leafOf(await rendered(), line).fillColor, "the line's copy on white").toBe(RED);
  expect(ownIn(await documentNow(), line).autoColor, "the line's copy's colour is picked").toBe(false);

  // On black the app's colour goes light, the picked ones stay.
  await pickTool(window(), "artboard");
  await step(() => window().locator('[data-frame-canvas] [data-bg-color="#000000"]').click());
  expect(await ink(auto), "the app's colour on black").toBeGreaterThan(0.7);
  expect(leafOf(await rendered(), picked).fillColor, "the text on black").toBe(RED);
  expect(leafOf(await rendered(), copy).fillColor, "the copy on black").toBe(RED);
  expect(leafOf(await rendered(), "frame/model").fillColor, "the line on black").toBe(RED);
  expect(leafOf(await rendered(), line).fillColor, "the line's copy on black").toBe(RED);
});
