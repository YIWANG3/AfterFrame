// The shapes put on a photo and on its artboard (docs/edit-document.md 3.7): a rectangle, an
// ellipse, a triangle, a polygon, a star, a line and an arrow, from the menu of the insert
// bar's Shape, where the wash over the photo is too. Each is put in the middle, is as wide and as
// high as its handles are taken, a line from its one end to its other, has a fill and a stroke
// of its own, goes behind what is nearer in the photo, and is in the file and in the edit
// opened again as it is on the stage.
//
// The photo is of one grey, so what is not that is a shape's.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, insert, layersPanelAsLaunched, openEditorOn, waitForEditor,
} = require("./helpers/app");
const { photoIn, nodeIn, boardIn, leafOf } = require("./helpers/document");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { captureElement } = require("./helpers/screenshot");
const { registerPhoto } = require("./helpers/slices");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const RED = [220, 30, 30];
const BLUE = [20, 40, 220];
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const AREAS = ["rect", "ellipse", "triangle", "polygon", "star"];
const LINES = ["line", "arrow"];

let ctx;
let dir;
let depth; // far on the left half, near on the right one
const inDir = (name) => path.join(dir, name);
const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const press = (keys) => page().keyboard.press(keys);
const viewport = () => page().locator("[data-editor-viewport='true']");
const inBar = () => page().getByTestId("insert-shape");
const menu = () => page().getByRole("menu", { name: "Shape" });
const boxed = (id) => page().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
const handle = (name) => page().locator(`[data-selection-handle="${name}"]`);
const rowOf = (id) => page().getByTestId("layers-panel").locator(`[data-layer-row="${id}"]`);
const section = (name) => page().locator(`[data-editor-panel="layer"] [data-editor-section="${name}"]`);
// The page draws them on parts of a px, and the photo on whole ones.
const SAME_PX = 0.75;
function expectBox(got, box, what = "the box") {
  for (const side of ["x", "y", "width", "height"]) expect(Math.abs(got[side] - box[side]), `${what}, ${side}: ${got[side]}, not ${box[side]}`).toBeLessThan(SAME_PX);
}
const focusedOn = () => page().evaluate(() => document.activeElement?.dataset.testid ?? null);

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

// ── The shapes ───────────────────────────────────────────────────────────────

// One of them, its middle at x, y of the photo; sizes in 1/1920 of the photo's width.
const shape = (id, kind, { x = 0.5, y = 0.5, ...over } = {}) => ({
  id, type: "shape", shape: kind, anchor: { u: x, v: y }, rotation: 0, opacity: 100, width: 300,
  ...(!LINES.includes(kind) && { height: 300, fillEnabled: true, fillMode: "solid", fillColor: hex(RED), fillOpacity: 100, strokeEnabled: false }),
  strokeWidth: 20, strokeColor: hex(BLUE), strokeOpacity: 100, shadow: false, ...over,
});
async function put(...nodes) {
  await step(() => call("putLayers", nodes));
  await call("selectLayers", []);
  return rendered();
}
const nodeNow = async (id) => nodeIn(await call("getDocument"), id);

async function open(name = "grey.png") {
  if (await call("getEditorOpen")) await closeEditor(page());
  await openEditorOn(page(), inDir(name), "none");
  return rendered();
}

// ── On the stage and in the file ─────────────────────────────────────────────

// What is at each place { x, y }, fractions of the artboard, on the stage and in the file it is
// saved as: [[r, g, b], …] of both. The stage without the outline of what is selected.
let saves = 0;
async function coloursAt(places) {
  await call("selectLayers", []);
  await dismissToasts(page());
  await page().mouse.move(1, 1);
  await rendered();
  await expect.poll(async () => (await call("getPlanCanvas")).settled && (await call("getLayerCanvas")).settled, { timeout: 10_000 }).toBe(true);
  await page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
  const shot = await readRaw(await captureElement(ctx.app, page(), viewport()));
  const k = shot.width / (await viewport().boundingBox()).width;
  const { outputRect: o } = await state();
  const file = inDir(`saved-${saves += 1}.png`);
  await call("saveAs", file);
  const saved = await readRaw(file);
  const at = (picture, x, y) => pixelAt(picture, Math.floor(x), Math.floor(y)).slice(0, 3);
  return {
    stage: places.map(({ x, y }) => at(shot, (o.x + x * o.width) * k, (o.y + y * o.height) * k)),
    saved: places.map(({ x, y }) => at(saved, x * saved.width, y * saved.height)),
  };
}
// `places`: { "what it is": [x, y, the colour there] }. The stage is in the screen's colours.
async function expectColours(places) {
  const entries = Object.entries(places);
  const found = await coloursAt(entries.map(([, [x, y]]) => ({ x, y })));
  for (const [where, off] of [["stage", 12], ["saved", 3]]) {
    const wrong = entries.map(([what, [, , rgb]], i) => [what, found[where][i], rgb])
      .filter(([, got, rgb]) => got.some((v, c) => Math.abs(v - rgb[c]) > off));
    expect(wrong, where).toEqual([]);
  }
}
const half = (rgb) => rgb.map((v, i) => (v + GREY[i]) / 2);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "shapes", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  const [r, g, b] = GREY;
  await sharp({ create: { width: W, height: H, channels: 3, background: { r, g, b } } }).png().toFile(inDir("grey.png"));
  await registerPhoto(page(), inDir("grey.png"));
  const near = await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const field = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } }).composite([{ input: near, left: 32, top: 0 }]).png().toBuffer();
  depth = `data:image/png;base64,${field.toString("base64")}`;
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(page());
    expect([(await call("getPlanCanvas")).failed, (await call("getLayerCanvas"))?.failed ?? false], "drawn by its plan").toEqual([false, false]);
    await closeEditor(page());
  }
  await layersPanelAsLaunched(page());
});

test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("the insert bar's Shape asks which: each is put in the middle, a quarter as wide as the photo, one step, selected and called what it is", async () => {
  await open();
  await call("setLayersPanel", true); // its rows say what each is called
  await inBar().click();
  await expect(menu().getByRole("menuitem")).toHaveText(["Rectangle", "Ellipse", "Triangle", "Polygon", "Star", "Line", "Arrow", "Overlay"]);
  await expect(menu().getByRole("separator")).toHaveCount(2);
  // Closed again by its button, by a press beside it and by Escape, which leaves the editor.
  const { historyIndex } = await state();
  for (const close of [() => inBar().click(), () => page().mouse.click(5, 300), () => press("Escape")]) {
    await expect(menu()).toBeVisible();
    await close();
    await expect(menu()).toHaveCount(0);
    await inBar().click();
  }
  await press("Escape");
  await expect(menu()).toHaveCount(0);
  expect(await state()).toMatchObject({ historyIndex, leaves: [], panel: null });

  const names = { rect: "Rectangle", ellipse: "Ellipse", triangle: "Triangle", polygon: "Polygon", star: "Star", line: "Line", arrow: "Arrow" };
  for (const kind of [...AREAS, ...LINES]) {
    const now = await step(() => insert(page(), "shape", kind));
    const [id] = now.selectedIds;
    expect([kind, now.panel, leafOf(now, id).shape, leafOf(now, id).kind]).toEqual([kind, "layer", kind, "attached"]);
    await expect(rowOf(id)).toContainText(names[kind]);
    await expect(page().locator("[data-selection-handle]")).toHaveCount(LINES.includes(kind) ? 2 : 9);
    const [at, box, { outputContentRect: photo }] = [await viewport().boundingBox(), await boxed(id).boundingBox(), now];
    const width = photo.width / 4;
    expectBox(box, { ...box, x: at.x + photo.x + (photo.width - width) / 2, y: at.y + photo.y + (photo.height - box.height) / 2, width }, kind);
  }

  // The wash is over all of the photo, and has no box.
  const washed = await step(() => insert(page(), "shape", "wash"));
  const [wash] = washed.selectedIds;
  expect(leafOf(washed, wash)).toMatchObject({ shape: "wash", edge: expect.anything() });
  await expect(page().locator(`[data-editor-layer-wrapper="${wash}"]`)).toHaveCount(0);
});

test("the menu by the keys: Return opens it on its first, held is one press; what is picked is put in, and the button has the focus back", async () => {
  await open();
  await inBar().focus();
  await page().keyboard.down("Enter");
  await page().keyboard.down("Enter");
  await page().keyboard.up("Enter");
  await expect.poll(focusedOn).toBe("shape-rect");
  await press("ArrowUp");
  expect(await focusedOn()).toBe("shape-wash");
  await press("ArrowDown");
  await press("ArrowDown");
  await press("ArrowDown");
  expect(await focusedOn()).toBe("shape-triangle");
  expect((await state()).leaves).toEqual([]);
  const now = await step(() => press("Enter"));
  expect(now.leaves.map(({ shape: kind }) => kind)).toEqual(["triangle"]);
  await expect.poll(focusedOn).toBe("insert-shape");
  for (const key of ["Escape", "Tab"]) {
    await press("Enter");
    await expect.poll(focusedOn).toBe("shape-rect");
    await press(key);
    await expect(menu()).toHaveCount(0);
    await expect.poll(focusedOn).toBe("insert-shape");
  }
});

// A handle of what is selected taken by dx, dy px of the page, `keys` held.
async function pull(name, dx, dy, ...keys) {
  const { x, y, width, height } = await handle(name).boundingBox();
  const from = [x + width / 2, y + height / 2];
  await page().mouse.move(...from);
  await page().mouse.down();
  for (const key of keys) await page().keyboard.down(key);
  await page().mouse.move(from[0] + dx / 2, from[1] + dy / 2, { steps: 5 });
  await page().mouse.move(from[0] + dx, from[1] + dy, { steps: 5 });
  await page().mouse.up();
  for (const key of keys) await page().keyboard.up(key);
}
const boxOf = (id) => boxed(id).boundingBox();

test("a corner makes it as wide and as high as it is taken, the one across where it was, in its shape with ⇧; a side makes one of the two; each is one step", async () => {
  await open();
  await put(shape("r", "rect", { x: 0.4, y: 0.4, cornerRadius: 30 }));
  await call("selectLayers", ["r"]);
  const [was, node] = [await boxOf("r"), await nodeNow("r")];

  await step(() => pull("se", 60, -40));
  expectBox(await boxOf("r"), { ...was, width: was.width + 60, height: was.height - 40 });
  // Its corners and its stroke are not another for it.
  expect(await nodeNow("r")).toMatchObject({ cornerRadius: node.cornerRadius, strokeWidth: node.strokeWidth, rotation: 0 });
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await nodeNow("r")).toEqual(node);

  await step(() => pull("w", -50, 30));
  expectBox(await boxOf("r"), { ...was, x: was.x - 50, width: was.width + 50 });
  await step(() => press("ControlOrMeta+z"), -1);

  await step(() => pull("nw", -70, -20, "Shift"));
  const kept = await boxOf("r");
  expect(kept.width / kept.height).toBeCloseTo(was.width / was.height, 2);
  expect(kept.width).toBeGreaterThan(was.width + 10);
  expect(kept.x + kept.width).toBeCloseTo(was.x + was.width, 0);
  expect(kept.y + kept.height).toBeCloseTo(was.y + was.height, 0);
  await step(() => press("ControlOrMeta+z"), -1);

  // About its middle with ⌥.
  await step(() => pull("e", 40, 0, "Alt"));
  expectBox(await boxOf("r"), { ...was, x: was.x - 40, width: was.width + 80 });
});

test("a line goes from its one end to where its other is taken, at a whole 45° with ⇧, and is as wide as it was", async () => {
  await open();
  await put(shape("l", "line", { x: 0.4, y: 0.5 }));
  await call("selectLayers", ["l"]);
  const { width: long } = await boxOf("l");
  const startAt = async () => {
    const { x, y, width, height } = await handle("start").boundingBox();
    return [x + width / 2, y + height / 2];
  };
  const from = await startAt();
  await step(() => pull("end", -long, long));
  const down = await nodeNow("l");
  expect(down).toMatchObject({ rotation: expect.closeTo(90, 1), width: expect.closeTo(300, 0), strokeWidth: 20 });
  const at = await startAt();
  expect(Math.hypot(at[0] - from[0], at[1] - from[1]), "its other end stays").toBeLessThan(1);
  await step(() => press("ControlOrMeta+z"), -1);
  await step(() => pull("end", -0.1 * long, 0.8 * long, "Shift"));
  expect((await nodeNow("l")).rotation).toBeCloseTo(45, 6);
});

test("each is on the stage and in the file as it says: its outline, its stroke inside it, turned, half seen through, without a fill", async () => {
  await open();
  // In fractions of the photo, `w` of 1920 across is w/1920 and down 1.5 times that.
  const [ex, ey] = [150 / 1920, (150 / 1920) * (W / H)];
  await put(
    shape("rect", "rect", { x: 0.12, y: 0.25, strokeEnabled: true }),
    shape("ellipse", "ellipse", { x: 0.36, y: 0.25 }),
    shape("triangle", "triangle", { x: 0.6, y: 0.25 }),
    shape("star", "star", { x: 0.84, y: 0.25, points: 5, inner: 0.38 }),
    shape("ring", "ellipse", { x: 0.12, y: 0.72, fillEnabled: false, strokeEnabled: true, strokeWidth: 40 }),
    shape("turned", "rect", { x: 0.36, y: 0.72, height: 60, rotation: 90, opacity: 50 }),
    shape("line", "line", { x: 0.6, y: 0.72, strokeWidth: 30 }),
    shape("arrow", "arrow", { x: 0.84, y: 0.72, strokeWidth: 16 }),
  );
  const on = (x, y, dx, dy) => [x + dx * ex, y + dy * ey];
  await expectColours({
    "the rectangle": [...on(0.12, 0.25, 0, 0), RED],
    "its corner": [...on(0.12, 0.25, 0.95, 0.95), BLUE],
    "its stroke, inside": [...on(0.12, 0.25, -0.93, 0), BLUE],
    "past its stroke": [...on(0.12, 0.25, -0.8, 0), RED],
    "beside it": [...on(0.12, 0.25, -1.06, 0), GREY],
    "the ellipse": [...on(0.36, 0.25, 0.65, 0.65), RED],
    "beyond its curve": [...on(0.36, 0.25, 0.8, 0.8), GREY],
    "the triangle's foot": [...on(0.6, 0.25, 0.85, 0.94), RED],
    "beside its tip": [...on(0.6, 0.25, 0.3, -0.8), GREY],
    "the star": [...on(0.84, 0.25, 0, -0.8), RED],
    "between its points": [...on(0.84, 0.25, 0.5, -0.7), GREY],
    "the ring": [...on(0.12, 0.72, 0.87, 0), BLUE],
    "through the ring": [...on(0.12, 0.72, 0, 0), GREY],
    "turned, half seen through": [...on(0.36, 0.72, 0, 0.9), half(RED)],
    "where it was before it was turned": [...on(0.36, 0.72, 0.6, 0), GREY],
    "the line": [...on(0.6, 0.72, 0.95, 0.05), BLUE],
    "over the line": [...on(0.6, 0.72, 0.95, 0.2), GREY],
    "the arrow": [...on(0.84, 0.72, -0.95, 0), BLUE],
    // 45° back from the tip.
    "its head": [...on(0.84, 0.72, 0.65, 0.27), BLUE],
    "beside the arrow": [...on(0.84, 0.72, -0.6, 0.27), GREY],
  });
});

test("behind what is nearer in the photo it is hidden there, on the stage and in the file", async () => {
  await open();
  await call("loadTestDepth", depth);
  await put(shape("wide", "rect", { width: 1200, height: 200 }));
  await call("selectLayers", ["wide"]);
  await expect(section("Scene Depth")).toBeVisible();
  await expectColours({ "at the left": [0.3, 0.5, RED], "at the right": [0.7, 0.5, RED] });
  await step(() => call("command", "setOcclusion", "wide", 0.5));
  await expectColours({ "far, at the left": [0.3, 0.5, RED], "near, at the right": [0.7, 0.5, GREY] });
});

test("the panel has what is this kind's: a polygon's sides, a rectangle's corners; a line none, and no fill", async () => {
  await open();
  await put(shape("p", "polygon", { sides: 6, cornerRadius: 0 }), shape("l", "line", { y: 0.8 }));
  await call("selectLayers", ["p"]);
  const field = (name) => section("Appearance").getByRole("spinbutton", { name, exact: true });
  await step(async () => {
    await field("Sides").click();
    await press("ControlOrMeta+a");
    await page().keyboard.type("8");
    await press("Enter");
  });
  expect((await nodeNow("p")).sides).toBe(8);
  await expect(field("Radius")).toBeVisible();
  await expect(field("Points")).toHaveCount(0);
  await step(() => section("Stroke").getByRole("switch", { name: "Stroke" }).click());
  expect(await nodeNow("p")).toMatchObject({ strokeEnabled: true, strokeWidth: 20 });

  await call("selectLayers", ["l"]);
  await expect(section("Stroke")).toBeVisible();
  await expect(section("Stroke").getByRole("switch")).toHaveCount(0);
  await expect(section("Fill")).toHaveCount(0);
  await expect(section("Appearance").getByRole("spinbutton")).toHaveCount(1); // its opacity's
});

test("on the photo and in its margin, in a group, they are in the edit opened again as they were; one dragged off the photo is the artboard's", async () => {
  await open();
  await step(() => call("setPad", { bottom: 0.5 }));
  await put(shape("a", "star", { x: 0.3, y: 0.4, points: 7, inner: 0.5, cornerRadius: 12 }), shape("b", "arrow", { x: 0.6, y: 0.4, rotation: 20 }), shape("c", "rect", { x: 0.8, y: 0.8, width: 150, height: 150 }));
  await step(() => call("groupLayers", ["a", "b"]));

  // Taken wholly into the margin, it is the artboard's.
  const { outputContentRect: photo } = await rendered();
  const { x, y, width, height } = await boxOf("c");
  await step(async () => {
    await page().mouse.move(x + width / 2, y + height / 2);
    await page().mouse.down();
    await page().mouse.move(x + width / 2, y + height / 2 + photo.height * 0.42, { steps: 12 });
    await page().mouse.up();
  });
  const doc = await call("getDocument");
  expect(boardIn(doc).children.map(({ id }) => id)).toContain("c");
  expect(photoIn(doc).children.map(({ type }) => type)).toEqual(["group"]);
  const after = await boxOf("c");
  expect([after.width, after.height]).toEqual([expect.closeTo(width, 0), expect.closeTo(height, 0)]);

  await call("saveAs", inDir("kept.png"));
  await expectSoundDocument(page());
  await closeEditor(page());
  await dismissToasts(page());
  const kept = (await page().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })))
    .find(({ image_path: file }) => path.basename(file) === "kept.png");
  expect(await call("openEditor", kept, { from: "original" })).toMatchObject({ opened: true, editing: "original" });
  await waitForEditor(page(), { preview: true });
  await rendered();
  const again = await call("getDocument");
  for (const id of ["a", "b", "c"]) expect(nodeIn(again, id), id).toEqual(nodeIn(doc, id));
});
