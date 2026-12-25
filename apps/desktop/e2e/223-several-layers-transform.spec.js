// Several layers of an edit, or a group, moved on the stage as one (docs/edit-document.md 3.8
// and 3.13): a drag by any of them takes them all, as one step and with no picture drawn anew; what
// the photo's own data says and logos keep their side, what is locked and selected by itself
// stays, what is locked or hidden in a group that goes, goes along; the edges and the middle of
// all of it snap to what stays, never to one another. What the user put on the artboard and
// drags wholly onto the photo is the photo's from then on. One box about all of it, with a
// handle at each corner and one to turn it, scales it from the corner across and turns it round
// its middle, strokes and shadows and all, and the file has it as the stage does. The panels
// line them up and make them as opaque, a group as one of them.
//
// A group is put in by loadDocument, as the user's ⌘G would make it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, atCiWindow, closeApp, openEditorOn, closeEditor, dismissToasts, expectSoundDocument } = require("./helpers/app");
const { atPhoto } = require("./helpers/document");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
// A camera, for a template's lines and a text that says it.
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
// The canvas snaps within 6 px (TextCanvas, snapAxis).
const SNAP_PX = 6;
// How far apart two boxes the page drew can be for one place: they are on parts of a px.
const SAME_PX = 0.5;

let ctx;
let tmp;
let photo;
let depth; // far on the left half, near on the right one
const squares = {}; // a picture of one colour, as a data URL, by its name

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const viewport = () => window().locator("[data-editor-viewport='true']");
const press = (keys) => window().keyboard.press(keys);
const boxed = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
const selected = async () => [...(await state()).selectedIds].sort();
const rowOf = (id) => window().getByTestId("layers-panel").locator(`[data-layer-row="${id}"]`);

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

// Nothing of the edit is another, after a while to make a step in.
async function noStep(edit) {
  const before = [await rendered(), await call("getDocument")];
  await edit();
  await window().waitForTimeout(400);
  const after = [await rendered(), await call("getDocument")];
  expect([after[0].historyIndex, after[1]]).toEqual([before[0].historyIndex, before[1]]);
}

// The layer canvas drawn from pictures of its size, the pointer off it.
async function settled() {
  await window().mouse.move(2, 2);
  await rendered();
  await expect.poll(async () => (await call("getLayerCanvas")).settled, { timeout: 10_000 }).toBe(true);
  return call("getLayerCanvas");
}

// ── Layers ───────────────────────────────────────────────────────────────────

// A square and a text, their middle at x, y of the photo they are on; or the user's own on the
// artboard, `at` that place of it. They are as large on either: `scale` and the text's size are
// against the photo's width there, and against its shorter side on the artboard.
const square = (id, colour, { x = 0.5, y = 0.5, at, scale = 0.08, ...over } = {}) => ({
  id, type: "image", src: squares[colour], natural: { w: 64, h: 64 },
  ...(at ? { at, height: (scale * W) / H } : { anchor: { u: x, v: y }, scale }),
  rotation: 0, opacity: 100, outlineWidth: 0, shadow: false, glow: false, ...over,
});
const words = (id, { x = 0.5, y = 0.5, at, ...over } = {}) => ({
  id, type: "text", text: "Words", ...(at ? { at } : { anchor: { u: x, v: y } }), rotation: 0, opacity: 100, align: "center",
  fontFamily: "Plus Jakarta Sans", fontSize: at ? (60 * W) / H : 60, fontWeight: 400, fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100,
  bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false, ...over,
});
// `at` of what has its middle at x, y of the photo, with the margins there are now.
const overPhoto = (x, y) => atPhoto(window(), x, y);

// These on it, nothing selected.
async function put(...layers) {
  await step(() => call("putLayers", layers));
  await call("selectLayers", []);
  for (const { id } of layers) await expect(boxed(id)).toBeAttached();
  return settled();
}

const photoIn = (doc) => doc.artboards[0].children.find((node) => node.id === doc.artboards[0].driver);
// Every node of the document by its id, and the side it is on.
function nodesIn(doc) {
  const nodes = {};
  const [board] = doc.artboards;
  const walk = (children, side) => {
    for (const node of children ?? []) {
      nodes[node.id] = { ...node, side };
      walk(node.children, node.id === board.driver ? "photo" : side);
    }
  };
  walk(board.children, "board");
  return nodes;
}
const nodesNow = async () => nodesIn(await call("getDocument"));

// The document with something else of it, as one step.
async function edited(change) {
  const doc = await call("getDocument");
  change(doc);
  await step(() => call("loadDocument", doc));
  return settled();
}
// These, next to each other on one side, in a group.
const grouped = (id, ids, more = {}) => edited((doc) => {
  const [board] = doc.artboards;
  const parent = board.children.some((node) => node.id === ids[0]) ? board : photoIn(doc);
  const at = parent.children.findIndex((node) => node.id === ids[0]);
  const children = parent.children.splice(at, ids.length);
  expect(children.map((node) => node.id)).toEqual(ids);
  parent.children.splice(at, 0, { id, type: "group", kind: "group", name: null, visible: true, locked: false, opacity: 100, blend: "normal", ...more, children });
});

// ── The pointer ──────────────────────────────────────────────────────────────

const boxOf = (id) => boxed(id).boundingBox();
const middleOf = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
async function placesOf(ids) {
  await rendered();
  return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, middleOf(await boxOf(id))])));
}
const click = (id, ...modifiers) => boxed(id).click({ modifiers });

// `id` pressed at its middle, and taken through each way from there: [dx, dy] in px.
async function pressAt(id) {
  const from = middleOf(await boxOf(id));
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  return ([dx, dy], steps = 10) => window().mouse.move(from.x + dx, from.y + dy, { steps });
}
async function drag(id, ...ways) {
  const to = await pressAt(id);
  for (const way of ways) await to(way);
  await window().mouse.up();
}

// How far each is from where it was.
const wayOf = (from, to) => Object.fromEntries(Object.keys(from).map((id) => [id, [to[id].x - from[id].x, to[id].y - from[id].y]]));
function expectWay([x, y], [dx, dy], what) {
  expect(Math.max(Math.abs(x - dx), Math.abs(y - dy)), `${what}: went ${x}, ${y}, not ${dx}, ${dy}`).toBeLessThan(SAME_PX);
}

// The artboard and the photo on the page, as they were drawn last.
async function onScreen() {
  const { outputRect: o, outputContentRect: c } = await rendered();
  const at = await viewport().boundingBox();
  return {
    board: { x: at.x + o.x, y: at.y + o.y, width: o.width, height: o.height },
    photo: { x: at.x + c.x, y: at.y + c.y, width: c.width, height: c.height },
  };
}

// A margin below the photo half as tall as the photo's short edge, or as given.
async function withMargin(pad = { bottom: 0.5 }) {
  await step(() => call("setPad", pad));
  return onScreen();
}

async function open(key = "artboard") {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, key);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-several-layers-")));
  ctx = await launchApp({ testName: "several-layers" });
  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY[0], g: GREY[1], b: GREY[2] } } })
    .withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);
  for (const [name, background] of Object.entries({ red: "#ff0000", blue: "#0000ff", green: "#00ff00" })) {
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background } }).png().toBuffer();
    squares[name] = `data:image/png;base64,${png.toString("base64")}`;
  }
  const near = await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const field = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } }).composite([{ input: near, left: 32, top: 0 }]).png().toBuffer();
  depth = `data:image/png;base64,${field.toString("base64")}`;
});

test.afterEach(async () => {
  if (!(await call("getEditorOpen"))) return;
  await expectSoundDocument(window());
  expect([(await call("getPlanCanvas")).failed, (await call("getLayerCanvas"))?.failed ?? false], "drawn by its plan").toEqual([false, false]);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── Dragged ──────────────────────────────────────────────────────────────────

test("several dragged by one of them go as far, as one step, and nothing is drawn anew; one of them clicked is selected alone", async () => {
  await open();
  await put(square("a", "red", { x: 0.2, y: 0.3 }), square("b", "blue", { x: 0.42, y: 0.55 }), words("t", { x: 0.7, y: 0.4 }));
  await click("a");
  await click("b", "Shift");
  await click("t", "Shift");
  expect(await selected()).toEqual(["a", "b", "t"]);
  const [from, layers, base] = [await placesOf(["a", "b", "t"]), await settled(), await call("getPlanCanvas")];
  await step(() => drag("b", [33, 21], [64, 47]));
  const way = wayOf(from, await placesOf(["a", "b", "t"]));
  expect(Math.hypot(...way.b), "it was dragged").toBeGreaterThan(50);
  for (const id of ["a", "t"]) expectWay(way[id], way.b, id);
  expect((await settled()).rasters, "no picture of a layer made").toBe(layers.rasters);
  expect((await call("getPlanCanvas")).draws, "nor the photo drawn").toBe(base.draws);
  expect(await selected()).toEqual(["a", "b", "t"]);

  await noStep(() => click("t"));
  expect(await selected()).toEqual(["t"]);
});

test("one in a group and one outside it are dragged together, with ⌘ click (Ctrl on Windows) and ⇧ click; a click on it again leaves it alone", async () => {
  await open();
  await put(...["a", "b"].map((id, i) => square(id, "red", { at: [0.2 + 0.2 * i, 0.3] })), words("t", { at: [0.65, 0.6] }));
  await grouped("g", ["a", "b"]);
  // The group first; what is in it by ⌘, and by a double click.
  await click("a");
  expect(await selected()).toEqual(["g"]);
  await boxed("a").dblclick();
  expect(await selected()).toEqual(["a"]);
  await click("t");
  await click("a", "ControlOrMeta");
  await click("t", "Shift");
  expect(await selected()).toEqual(["a", "t"]);
  const from = await placesOf(["a", "b", "t"]);
  await step(() => drag("a", [57, 43]));
  const way = wayOf(from, await placesOf(["a", "b", "t"]));
  expectWay(way.t, way.a, "the one outside");
  expect(Math.hypot(...way.a)).toBeGreaterThan(50);
  expectWay(way.b, [0, 0], "the other in the group");
  await noStep(() => click("a"));
  expect(await selected()).toEqual(["a"]);

  // The group by one of it: the other goes too, and what was selected of it is one thing.
  await click("t");
  await click("b");
  expect(await selected()).toEqual(["g"]);
  const all = await placesOf(["a", "b", "t"]);
  await step(() => drag("b", [-41, 52]));
  const again = wayOf(all, await placesOf(["a", "b", "t"]));
  expectWay(again.a, again.b, "the other in the group");
  expectWay(again.t, [0, 0], "the one outside");
  // Dragged away from the other, it is in its group still.
  expect((await nodesNow()).g.children.map(({ id }) => id)).toEqual(["a", "b"]);
});

test("selected with a template, a text is dragged and the template stays; selected with a locked layer, that stays", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
  await step(() => call("putLayers", [words("t", { x: 0.3, y: 0.4 }), square("locked", "red", { x: 0.6, y: 0.4 })], { add: true }));
  await edited((doc) => { photoIn(doc).children.find((node) => node.id === "locked").locked = true; });
  const frame = async () => (await call("getDocument")).artboards[0].children.find((node) => node.type === "instance");
  const before = await frame();
  await call("selectLayers", [before.id, "t", "locked"]);
  // Only the text can go, so it has its own handles.
  await expect(box()).toHaveCount(0);
  await expect(ownHandles()).toHaveCount(9);
  const from = await placesOf(["t", "locked"]);
  await step(() => drag("t", [70, 45]));
  const way = wayOf(from, await placesOf(["t", "locked"]));
  expect(Math.hypot(...way.t)).toBeGreaterThan(60);
  expectWay(way.locked, [0, 0], "the locked one");
  expect(await frame()).toEqual(before);
  expect(await selected()).toEqual([before.id, "locked", "t"].sort());
  // The arrow keys move what the pointer does.
  await step(() => press("Shift+ArrowLeft"));
  const nudged = wayOf(from, await placesOf(["t", "locked"]));
  expectWay(nudged.t, [way.t[0] - 10, way.t[1]], "nudged");
  expectWay(nudged.locked, [0, 0], "the locked one");
  expect(await frame()).toEqual(before);
});

test("an arrow key held down moves all of them, and what is undone on the way does not come back", async () => {
  await open();
  await put(square("a", "red", { x: 0.3, y: 0.3 }), words("t", { x: 0.6, y: 0.6 }));
  await call("selectLayers", ["a", "t"]);
  const from = await placesOf(["a", "t"]);
  const held = async (times) => {
    for (let i = 0; i < times; i += 1) await window().keyboard.down("ArrowRight");
    return wayOf(from, await placesOf(["a", "t"]));
  };
  const { historyIndex } = await rendered();
  let way = await held(6);
  for (const id of ["a", "t"]) expectWay(way[id], [6, 0], `${id}, six times`);
  await press("ControlOrMeta+z");
  way = await held(1);
  for (const id of ["a", "t"]) expectWay(way[id], [1, 0], `${id}, once after an undo`);
  await window().keyboard.up("ArrowRight");
  await expect.poll(async () => (await rendered()).historyIndex, "one step").toBe(historyIndex + 1);
  await step(() => press("ControlOrMeta+z"), -1);
  way = wayOf(from, await placesOf(["a", "t"]));
  for (const id of ["a", "t"]) expectWay(way[id], [0, 0], `${id}, undone`);
});

test("one on the photo and one on the artboard are dragged into the margin and back: the photo's is the photo's again, as deep as it was", async () => {
  await open();
  await call("loadTestDepth", depth);
  const { photo: p, board } = await withMargin();
  await put(square("on", "red", { x: 0.3, y: 0.85, occlusion: 0.5 }), square("own", "blue", { at: await overPhoto(0.6, 1.12) }));
  expect((await nodesNow()).on.occlusion?.z).toBe(0.5);
  await click("own");
  await click("on", "Shift");
  const down = 0.32 * p.height;
  const before = await placesOf(["on", "own"]);
  await step(() => drag("on", [25, down]));
  let nodes = await nodesNow();
  expect([nodes.on.side, nodes.own.side]).toEqual(["board", "board"]);
  const there = await placesOf(["on", "own"]);
  expect(there.on.y).toBeGreaterThan(p.y + p.height);
  expect(there.own.y).toBeLessThan(board.y + board.height);
  const way = wayOf(before, there);
  expectWay(way.own, way.on, "as far");
  expect(await selected()).toEqual(["on", "own"]);
  await step(() => drag("own", [-25, -down]));
  nodes = await nodesNow();
  expect([nodes.on.side, nodes.on.occlusion?.z, nodes.own.side]).toEqual(["photo", 0.5, "board"]);

  // There and back in one drag is no step at all.
  await noStep(() => drag("on", [25, down], [0, 0]));
});

test("what is locked or hidden in a group goes with it, and is where the group is once it is shown", async () => {
  await open();
  await call("setLayersPanel", true);
  try {
    await put(...["a", "b", "c"].map((id, i) => square(id, "red", { at: [0.25 + 0.12 * i, 0.3 + 0.1 * i] })));
    await grouped("g", ["a", "b", "c"]);
    const from = await placesOf(["a", "b", "c"]);
    await edited((doc) => {
      const [, b, c] = doc.artboards[0].children.find((node) => node.id === "g").children;
      b.locked = true;
      c.visible = false;
    });
    await expect(boxed("c")).toHaveCount(0);
    await click("a");
    expect(await selected()).toEqual(["g"]);
    expectBox(await box().boundingBox(), await boxRound(["a", "b"]), "about what is seen of it");
    await step(() => drag("a", [83, 61]));
    await rowOf("g").getByRole("button", { name: "Expand", exact: true }).click();
    await step(() => rowOf("c").getByTestId("layer-visibility").click());
    const way = wayOf(from, await placesOf(["a", "b", "c"]));
    expect(Math.hypot(...way.a)).toBeGreaterThan(80);
    for (const id of ["b", "c"]) expectWay(way[id], way.a, id);
    const { b, c } = await nodesNow();
    expect([b.locked, c.visible]).toEqual([true, true]);
  } finally {
    await call("setLayersPanel", false);
  }
});

test("the edges of all that is dragged snap to what stays, and to nothing that goes along", async () => {
  await open();
  // Two that touch, and one far from them; a scale of 0.08 is 144 px of the photo's 1800.
  await put(square("a", "red", { x: 0.2, y: 0.3 }), square("b", "blue", { x: 0.28, y: 0.3 }), square("c", "green", { x: 0.8, y: 0.62 }));
  await call("selectLayers", ["a", "b"]);
  const [b, c] = [await boxOf("b"), await boxOf("c")];
  const gap = c.x - (b.x + b.width);
  // Their right edge to c's left one, from 4 px off.
  const to = await pressAt("a");
  await to([gap - SNAP_PX + 2, 40]);
  await rendered();
  await expect(window().locator('[data-snap-guide="x"]')).toBeAttached();
  const snapped = await boxOf("b");
  expect(Math.abs(snapped.x + snapped.width - c.x)).toBeLessThan(SAME_PX);
  // Near where they were, a px at a time: neither holds the other there.
  for (const d of [1, 2, 3]) {
    await to([d, d], 1);
    await rendered();
    expectWay([(await boxOf("b")).x - b.x, (await boxOf("b")).y - b.y], [d, d], `${d} px on`);
  }
  await window().mouse.up();
  await expect(window().locator("[data-snap-guide]")).toHaveCount(0);
});

test("a drag that is undone into, or held still for a while, is one step", async () => {
  await open();
  await put(square("a", "red", { x: 0.3, y: 0.3 }), square("b", "blue", { x: 0.4, y: 0.6 }), square("c", "green", { x: 0.7, y: 0.4 }));
  const start = await placesOf(["a", "b", "c"]);
  await step(() => drag("c", [40, 50]));
  await call("selectLayers", ["a", "b"]);
  const { historyIndex } = await rendered();
  const to = await pressAt("a");
  await to([30, 20]);
  await press("ControlOrMeta+z"); // c's
  await expect.poll(async () => (await rendered()).historyIndex).toBe(historyIndex - 1);
  await to([70, 45]);
  await window().waitForTimeout(500);
  await window().mouse.up();
  await expect.poll(async () => (await rendered()).historyIndex).toBe(historyIndex);
  await window().waitForTimeout(400);
  const { historyIndex: now, historyLength } = await rendered();
  expect([now, historyLength]).toEqual([historyIndex, historyIndex + 1]);
  const way = wayOf(start, await placesOf(["a", "b", "c"]));
  expect(Math.hypot(...way.a)).toBeGreaterThan(60);
  expectWay(way.b, way.a, "the other one");
  expectWay(way.c, [0, 0], "what was taken back");
  await step(() => press("ControlOrMeta+z"), -1);
  const undone = wayOf(start, await placesOf(["a", "b", "c"]));
  for (const id of ["a", "b", "c"]) expectWay(undone[id], [0, 0], id);
});

// ── Onto the photo ───────────────────────────────────────────────────────────

test("the user's own on the artboard is the photo's once it is dragged wholly onto it: not by half, not what says the photo's data, and not where it goes on into another margin", async () => {
  await open();
  const { photo: p } = await withMargin({ top: 0.4, bottom: 0.4 });
  await put(words("t", { at: await overPhoto(0.35, 1.12) }), words("bound", { at: await overPhoto(0.7, 1.12) }));
  await edited((doc) => {
    const [t, bound] = ["t", "bound"].map((id) => doc.artboards[0].children.find((node) => node.id === id));
    t.autoColor = true;
    bound.bind = { content: "{camera_model}", from: "driver" };
  });
  const height = (await boxOf("t")).height;
  const { y } = middleOf(await boxOf("t"));
  const [half, onPhoto, above] = [p.y + p.height - y, p.y + p.height * 0.6 - y, p.y - height - y];
  const coloured = (await nodesNow()).t;

  // Half of it over the edge: the artboard's.
  await step(() => drag("t", [22, half]));
  expect((await nodesNow()).t.side).toBe("board");
  await step(() => press("ControlOrMeta+z"), -1);

  // Over the photo and on into the margin above, in one go.
  await step(() => drag("t", [22, onPhoto], [22, above]));
  let nodes = await nodesNow();
  expect([nodes.t.side, nodes.t.autoColor, nodes.t.fillColor]).toEqual(["board", true, coloured.fillColor]);
  expect((await placesOf(["t"])).t.y).toBeLessThan(p.y);
  await step(() => press("ControlOrMeta+z"), -1);

  await step(() => drag("t", [22, onPhoto]));
  nodes = await nodesNow();
  expect([nodes.t.side, nodes.t.occlusion, nodes.t.autoColor]).toEqual(["photo", null, false]);
  expect((await rendered()).attachedLayers).toEqual(["t"]);
  await step(() => press("ControlOrMeta+z"), -1);
  expect((await nodesNow()).t.side).toBe("board");

  await step(() => drag("bound", [22, onPhoto]));
  expect((await placesOf(["bound"])).bound.y).toBeLessThan(p.y + p.height);
  expect((await nodesNow()).bound.side).toBe("board");
});

// ── The box about them ───────────────────────────────────────────────────────

const box = () => window().locator('[data-selection-box="true"]');
const handle = (name) => box().locator(`[data-selection-box-handle="${name}"]`);
const ownHandles = () => window().locator("[data-selection-handle]");
// A handle taken through each way from where it is, in px, and let go of.
async function pull(name, ...ways) {
  const from = middleOf(await handle(name).boundingBox());
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  for (const [dx, dy] of ways) await window().mouse.move(from.x + dx, from.y + dy, { steps: 10 });
  await window().mouse.up();
}
// The box round these as they are drawn on the stage.
async function boxRound(ids) {
  const all = await Promise.all(ids.map(boxOf));
  const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
  return { x, y, width: Math.max(...all.map((b) => b.x + b.width)) - x, height: Math.max(...all.map((b) => b.y + b.height)) - y };
}
function expectBox(got, want, what, by = 1) {
  for (const side of ["x", "y", "width", "height"]) expect(Math.abs(got[side] - want[side]), `${what}: ${JSON.stringify([got, want])}`).toBeLessThan(by);
}

// The edit saved, and the box round each of these colours on it, in px of the page: where the
// stage has it if it draws what the file has.
const IS = { red: (r, g, b) => r > 200 && g < 60 && b < 60, green: (r, g, b) => g > 200 && r < 60 && b < 60, blue: (r, g, b) => b > 200 && r < 60 && g < 60 };
let saves = 0;
async function saved(...colours) {
  const file = path.join(tmp, `${saves += 1}.png`);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await dismissToasts(window());
  const { data, info: { width, height, channels } } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { board } = await onScreen();
  return Object.fromEntries(colours.map((colour) => {
    let [left, top, right, bottom] = [width, height, 0, 0];
    for (let i = 0; i < width * height; i += 1) {
      if (!IS[colour](data[i * channels], data[i * channels + 1], data[i * channels + 2])) continue;
      const [x, y] = [i % width, Math.floor(i / width)];
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
    }
    const [kx, ky] = [board.width / width, board.height / height];
    return [colour, { x: board.x + left * kx, y: board.y + top * ky, width: (right - left) * kx, height: (bottom - top) * ky }];
  }));
}

test("several selected have one box about them, with a handle at each corner and one to turn it, and none of their own; so has a group", async () => {
  await open();
  await put(square("a", "red", { x: 0.2, y: 0.3 }), square("b", "blue", { x: 0.42, y: 0.55, rotation: 30 }), words("t", { x: 0.7, y: 0.4 }));
  await click("a");
  await expect(ownHandles()).toHaveCount(9);
  await expect(box()).toHaveCount(0);
  await click("b", "Shift");
  await click("t", "Shift");
  await expect(ownHandles()).toHaveCount(0);
  await expect(box().locator("[data-selection-box-handle]")).toHaveCount(5);
  expectBox(await box().boundingBox(), await boxRound(["a", "b", "t"]), "about all three");
  // It is not in the way of what is in it: the photo, there.
  const { x, y, width, height } = await box().boundingBox();
  await window().mouse.click(x + width * 0.75, y + height * 0.9);
  expect(await selected()).toEqual(["photo"]);
  await expect(box()).toHaveCount(0);

  await grouped("g", ["a", "b"]);
  await click("b");
  expect(await selected()).toEqual(["g"]);
  expectBox(await box().boundingBox(), await boxRound(["a", "b"]), "about the group");
  await expect(ownHandles()).toHaveCount(0);
  await boxed("b").dblclick();
  await expect(box()).toHaveCount(0);
  await expect(ownHandles()).toHaveCount(9);
});

test("pulled by a corner all of it is scaled from the one across: places, sizes, strokes and shadows alike, as one step, each on the side it was on, and the file has it so", async () => {
  await open();
  await withMargin();
  const ids = ["a", "b", "own", "t"];
  await put(
    square("a", "red", { x: 0.2, y: 0.3 }), square("b", "blue", { x: 0.5, y: 0.8, shadow: true, shadowX: 0, shadowY: 6, shadowBlur: 9 }),
    words("t", { x: 0.45, y: 0.45, strokeEnabled: true, strokeWidth: 3, strokeColor: "#202020", glow: true, glowBlur: 8 }), square("own", "green", { at: await overPhoto(0.35, 0.6) }),
  );
  await call("selectLayers", ids);
  const [before, from, was] = [await box().boundingBox(), await placesOf(ids), await nodesNow()];
  const file = await saved("red");
  expectBox(file.red, await boxOf("a"), "a, in the file as on the stage");
  await call("traceLayerCanvas", true);
  await step(() => pull("se", [before.width * 0.3, before.height * 0.3], [before.width * 0.6, before.height * 0.6]));
  const composes = await call("traceLayerCanvas", false);
  expect(composes.filter(({ held }) => ["b", "t"].every((id) => held?.includes(id))).length, "drawn from the pictures there are").toBeGreaterThan(2);
  await settled();
  const now = await nodesNow();
  const k = now.a.scale / was.a.scale;
  expect(k).toBeCloseTo(1.6, 2);
  const ratios = {
    b: now.b.scale / was.b.scale, own: now.own.height / was.own.height, "b's shadow": now.b.shadowBlur / was.b.shadowBlur,
    t: now.t.fontSize / was.t.fontSize, "t's stroke": now.t.strokeWidth / was.t.strokeWidth, "t's glow": now.t.glowBlur / was.t.glowBlur,
  };
  for (const [what, ratio] of Object.entries(ratios)) expect(ratio, what).toBeCloseTo(k, 9);
  // From the corner across, which has not moved.
  const to = await placesOf(ids);
  for (const id of ids) {
    expectWay([to[id].x - before.x, to[id].y - before.y], [k * (from[id].x - before.x), k * (from[id].y - before.y)], id);
  }
  expectBox(await box().boundingBox(), { ...before, width: k * before.width, height: k * before.height }, "the box");
  // Though b is all in the margin by now, and the artboard's own all on the photo.
  expect((await boxOf("b")).y).toBeGreaterThan((await onScreen()).photo.y + (await onScreen()).photo.height);
  expect(ids.map((id) => now[id].side)).toEqual(["photo", "photo", "board", "photo"]);
  const { red, blue, green } = await saved("red", "blue", "green");
  for (const [id, got] of [["a", red], ["b", blue], ["own", green]]) expectBox(got, await boxOf(id), `${id}, in the file as on the stage`);
  // What the canvas draws is where the boxes are.
  const { nodes } = await settled();
  for (const id of ids) {
    const [drawn, hit] = [nodes.find((node) => node.id === id).box, await boxOf(id)];
    expectWay([middleOf(drawn).x, middleOf(drawn).y], [middleOf(hit).x, middleOf(hit).y], `${id}, drawn`);
  }

  // With ⌥, about its middle; and back again is what it was.
  const large = await box().boundingBox();
  await step(async () => {
    await window().keyboard.down("Alt");
    await pull("nw", [large.width * 0.25, large.height * 0.25]);
    await window().keyboard.up("Alt");
  });
  const small = await box().boundingBox();
  expect(small.width / large.width).toBeCloseTo(0.5, 2);
  expectWay([middleOf(small).x, middleOf(small).y], [middleOf(large).x, middleOf(large).y], "its middle");
  await step(() => press("ControlOrMeta+z"), -1);
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await nodesNow()).toEqual(was);
});

test("turned by its handle all of it goes round the middle of the box, as far as the pointer, as one step, and the file has it so; the box is upright again", async () => {
  await open();
  const ids = ["a", "b", "t"];
  await put(square("a", "red", { x: 0.35, y: 0.35 }), square("b", "blue", { x: 0.6, y: 0.6, rotation: 20 }), words("t", { x: 0.55, y: 0.4 }));
  await grouped("g", ["a", "b"]);
  await call("selectLayers", ["g", "t"]);
  const [before, from, was] = [await box().boundingBox(), await placesOf(ids), await nodesNow()];
  const middle = middleOf(before);
  const grip = middleOf(await handle("rotate").boundingBox());
  const { historyIndex } = await rendered();
  const radius = middle.y - grip.y;
  const to = (degrees) => [middle.x + radius * Math.sin((degrees * Math.PI) / 180), middle.y - radius * Math.cos((degrees * Math.PI) / 180)];
  await window().mouse.move(grip.x, grip.y);
  await window().mouse.down();
  await window().mouse.move(...to(20), { steps: 5 });
  await window().mouse.move(...to(35), { steps: 5 });
  // The box goes round with them while it is held.
  await expect.poll(async () => (await box().evaluate((el) => el.style.transform))).toMatch(/^rotate\(3[45]/);
  await window().mouse.up();
  await expect.poll(async () => (await rendered()).historyIndex).toBe(historyIndex + 1);
  const now = await nodesNow();
  const turn = now.a.rotation;
  expect(Math.abs(turn - 35)).toBeLessThan(0.5);
  for (const id of ids) expect(now[id].rotation - was[id].rotation, id).toBeCloseTo(turn, 9);
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const round = await placesOf(ids);
  for (const id of ids) {
    const [x, y] = [from[id].x - middle.x, from[id].y - middle.y];
    expectWay([round[id].x - middle.x, round[id].y - middle.y], [x * cos - y * sin, x * sin + y * cos], id);
  }
  expect(await box().evaluate((el) => el.style.transform)).toBe("");
  expectBox(await box().boundingBox(), await boxRound(ids), "about them as they are now");
  const { red, blue } = await saved("red", "blue");
  for (const [id, got] of [["a", red], ["b", blue]]) expectBox(got, await boxOf(id), `${id}, in the file as on the stage`, 1.5);
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await nodesNow()).toEqual(was);
});

// ── Lined up, and seen through ───────────────────────────────────────────────

const alignBy = (how) => window().locator(`[data-align="${how}"]`).click();
const edgesOf = (box) => ({ left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height });

// Two layers by themselves are 162's.
test("a group is lined up as one, by the edges of what is seen of it, what is locked or hidden in it too; three are spread with the same gap between them", async () => {
  await open();
  await put(square("a", "red", { x: 0.45, y: 0.2 }), square("b", "red", { x: 0.6, y: 0.35 }), square("c", "red", { x: 0.3, y: 0.3 }), words("t", { x: 0.3, y: 0.6 }), square("wide", "blue", { x: 0.85, y: 0.8, scale: 0.16 }));
  await grouped("g", ["a", "b", "c"]);
  const from = await placesOf(["a", "b", "c", "t", "wide"]);
  await edited((doc) => {
    const [, b, c] = photoIn(doc).children.find((node) => node.id === "g").children;
    b.locked = true;
    c.visible = false;
  });
  await call("selectLayers", ["g", "t"]);
  const [seen, t] = [edgesOf(await boxRound(["a", "b"])), edgesOf(await boxOf("t"))];
  expect(seen.left - t.left, "the text is to the left of it").toBeGreaterThan(40);
  await step(() => alignBy("left"));
  expect(Math.abs(edgesOf(await boxRound(["a", "b"])).left - t.left), "their left edges").toBeLessThan(SAME_PX);
  // All of it by the same way, what is hidden as well.
  await edited((doc) => { photoIn(doc).children.find((node) => node.id === "g").children[2].visible = true; });
  const way = wayOf(from, await placesOf(["a", "b", "c", "t", "wide"]));
  for (const id of ["a", "b", "c"]) expectWay(way[id], [t.left - seen.left, 0], id);
  for (const id of ["t", "wide"]) expectWay(way[id], [0, 0], id);
  await step(() => press("ControlOrMeta+z"), -1);
  await step(() => press("ControlOrMeta+z"), -1);

  await call("selectLayers", ["g", "t", "wide"]);
  const last = edgesOf(await boxOf("wide"));
  await step(() => alignBy("distributeV"));
  const [g, text, wide] = [edgesOf(await boxRound(["a", "b"])), edgesOf(await boxOf("t")), edgesOf(await boxOf("wide"))];
  expect(text.top - g.bottom, "a gap").toBeGreaterThan(20);
  expect(Math.abs((text.top - g.bottom) - (wide.top - text.bottom)), "and the other").toBeLessThan(SAME_PX);
  expectWay([g.top, wide.top], [seen.top, last.top], "the ones at the ends stay");
});

test("lined up with what is in the margin, one on the photo is the artboard's from then on; one on the artboard lined up onto the photo stays the artboard's", async () => {
  await open();
  await withMargin();
  await put(square("on", "red", { x: 0.3, y: 0.7 }), square("own", "blue", { at: await overPhoto(0.6, 1.2), scale: 0.12 }));
  await call("selectLayers", ["on", "own"]);
  const from = await placesOf(["on", "own"]);
  await step(() => alignBy("top"));
  let nodes = await nodesNow();
  expect([nodes.on.side, nodes.own.side]).toEqual(["photo", "board"]);
  expect(Math.abs((await boxOf("own")).y - (await boxOf("on")).y), "their upper edges").toBeLessThan(SAME_PX);
  await step(() => press("ControlOrMeta+z"), -1);

  await step(() => alignBy("bottom"));
  nodes = await nodesNow();
  expect([nodes.on.side, nodes.own.side]).toEqual(["board", "board"]);
  const [on, below] = [edgesOf(await boxOf("on")), edgesOf(await boxOf("own"))];
  expect(Math.abs(on.bottom - below.bottom), "their lower edges").toBeLessThan(SAME_PX);
  await step(() => press("ControlOrMeta+z"), -1);
  expect((await nodesNow()).on.side).toBe("photo");
  const way = wayOf(from, await placesOf(["on", "own"]));
  for (const id of ["on", "own"]) expectWay(way[id], [0, 0], `${id}, undone`);
});

// Of layers by themselves it is 162's.
test("a group is as opaque as it is set to with what is selected beside it, locked or not, what is in it as it was; no panel has anything of one layer for it, by itself or with a text", async () => {
  await open();
  await put(square("a", "red", { x: 0.25, y: 0.3 }), square("b", "red", { x: 0.35, y: 0.3 }), square("c", "blue", { x: 0.6, y: 0.6 }), words("t", { x: 0.5, y: 0.8 }));
  await grouped("g", ["a", "b"], { opacity: 60 });
  await edited((doc) => { Object.assign(photoIn(doc).children.find((node) => node.id === "c"), { locked: true, opacity: 30 }); });
  const field = () => window().getByTestId("selection-opacity-input");
  const opacities = async () => { const { g, a, b, c, t } = await nodesNow(); return [g, a, b, c, t].map(({ opacity }) => opacity); };
  await call("selectLayers", ["g", "c"]);
  await expect(field()).toHaveValue("");
  await expect(field()).toHaveAttribute("placeholder", "Mixed");
  await step(async () => {
    await field().fill("50");
    await field().press("Enter");
  });
  await expect(field()).toHaveValue("50");
  expect(await opacities()).toEqual([50, 100, 100, 50, 100]);
  // Half of it, half of the grey under it: in the file, and in what the stage draws.
  const file = path.join(tmp, `${saves += 1}.png`);
  await call("saveAs", file);
  await dismissToasts(window());
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const [[x, y], colour] of [[[0.25, 0.3], [255, 0, 0]], [[0.35, 0.3], [255, 0, 0]], [[0.6, 0.6], [0, 0, 255]]]) {
    const at = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3;
    const pixel = [...data.subarray(at, at + 3)];
    expect(pixel.every((v, i) => Math.abs(v - (colour[i] + GREY[i]) / 2) < 6), `${pixel}`).toBe(true);
  }
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await opacities()).toEqual([60, 100, 100, 30, 100]);

  // Nothing of one layer: it would be of one in the group, or of the text beside it, alone.
  const ofOne = () => window().locator("[data-editor-section='Font'], [data-editor-section='Content']");
  await call("selectLayers", ["t"]);
  await expect(ofOne()).toHaveCount(2);
  await call("selectLayers", ["g"]);
  await expect(field()).toHaveValue("60");
  await expect(ofOne()).toHaveCount(0);
  await expect(window().locator("[data-align]"), "nothing to line it up with").toHaveCount(0);
  await call("selectLayers", ["g", "t"]);
  await expect(field()).toHaveAttribute("placeholder", "Mixed");
  await expect(ofOne()).toHaveCount(0);
  await expect(window().locator("[data-align]")).toHaveCount(8);
});

// Of single layers, and of the same one dragged at once, it is 162's; of words typed on the canvas, 41's.
test("an opacity typed for two, a group's name in its row, and words typed in one of it are theirs when another is pressed on the canvas; a group's own opacity too as the group is scaled at once", async () => {
  await open();
  await call("setLayersPanel", true);
  try {
    await put(words("a", { x: 0.35, y: 0.3 }), words("b", { x: 0.35, y: 0.5 }), square("c", "blue", { x: 0.65, y: 0.3 }), square("d", "blue", { x: 0.65, y: 0.6 }));
    await grouped("g", ["a", "b"]);
    const field = () => window().getByTestId("selection-opacity-input");
    const onPage = () => window().evaluate(() => document.activeElement === document.body);
    const opacities = async () => { const { g, c, d } = await nodesNow(); return [g, c, d].map(({ opacity }) => opacity); };
    await call("selectLayers", ["c", "d"]);
    await step(async () => {
      await field().click();
      await window().keyboard.type("40");
      await click("a");
    });
    expect([await selected(), await onPage()]).toEqual([["g"], true]);
    await expect(field(), "the group's own").toHaveValue("100");
    expect(await opacities()).toEqual([100, 40, 40]);

    const { g: { children: [{ fontSize }] } } = await nodesNow();
    await step(async () => {
      await field().click();
      await window().keyboard.type("60");
      await pull("se", [70, 50]);
    }, 2);
    expect((await nodesNow()).a.fontSize).toBeGreaterThan(fontSize * 1.1);
    expect(await opacities()).toEqual([60, 40, 40]);
    await step(() => press("ControlOrMeta+z"), -1);
    expect([(await nodesNow()).a.fontSize, await opacities()]).toEqual([fontSize, [60, 40, 40]]);

    // Its row, named; the layer pressed is the one the keys are for.
    await rowOf("g").dblclick();
    await rowOf("g").locator("input").fill("Title");
    await step(() => click("c"));
    expect([(await nodesNow()).g.name, await selected(), await onPage()]).toEqual(["Title", ["c"], true]);
    await step(() => press("Delete"));
    expect(Object.keys(await nodesNow())).not.toContain("c");

    // Of two in a group, one typed in and then the other: a double click in the group, and one more.
    const editor = () => window().locator("[contenteditable]");
    await boxed("a").dblclick();
    await boxed("a").dblclick();
    await expect(editor()).toBeFocused();
    await window().keyboard.type("Typed");
    await step(() => boxed("b").dblclick());
    await expect(editor()).toHaveCount(1);
    await expect(editor()).toBeFocused();
    const { a, b } = await nodesNow();
    expect([a.text, b.text]).toEqual(["Typed", "Words"]);
    await press("Escape");
    await expect(editor()).toHaveCount(0);
  } finally {
    await call("setLayersPanel", false);
  }
});

test("with the photo or the artboard among what is selected there are no handles, and only the rest is dragged", async () => {
  await open();
  await put(square("a", "red", { x: 0.3, y: 0.3 }), square("b", "blue", { x: 0.5, y: 0.5 }));
  const doc = await call("getDocument");
  const { id: board, driver } = doc.artboards[0];
  const isAt = async () => { const { board: b, photo: p } = await onScreen(); return [b, p, photoIn(await call("getDocument")).geometry]; };
  const stays = await isAt();
  for (const other of [driver, board]) {
    await call("selectLayers", [other, "a", "b"]);
    await expect.poll(selected).toEqual([other, "a", "b"].sort());
    await expect(box()).toHaveCount(0);
    await expect(ownHandles()).toHaveCount(0);
    const from = await placesOf(["a", "b"]);
    await step(() => drag("a", [30, 60]));
    const way = wayOf(from, await placesOf(["a", "b"]));
    expect(Math.hypot(...way.a)).toBeGreaterThan(50);
    expectWay(way.b, way.a, "the other");
    expect(await isAt()).toEqual(stays);
  }
  await call("selectLayers", ["a", "b"]);
  await expect(box()).toHaveCount(1);
});

test("in CI's window, the layers panel open, each corner of the box can be pulled", async () => {
  await atCiWindow(ctx, async () => {
    await open();
    await call("setLayersPanel", true);
    try {
      await put(square("a", "red", { x: 0.3, y: 0.35 }), words("t", { x: 0.6, y: 0.6 }));
      await call("selectLayers", ["a", "t"]);
      const { a } = await nodesNow();
      const inwards = { nw: [30, 20], ne: [-30, 20], se: [-30, -20], sw: [30, -20] };
      for (const [name, way] of Object.entries(inwards)) {
        const at = middleOf(await handle(name).boundingBox());
        const under = await window().evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dataset.selectionBoxHandle ?? null, at);
        expect(under, "it is what is under the pointer there").toBe(name);
        await step(() => pull(name, way));
        expect((await nodesNow()).a.scale, name).toBeLessThan(a.scale * 0.97);
        await step(() => press("ControlOrMeta+z"), -1);
      }
    } finally {
      await call("setLayersPanel", false);
    }
  });
});

test("one layer's own handles turn it and scale it about its middle as it is on the page", async () => {
  await open();
  await put(square("a", "red", { x: 0.4, y: 0.5, scale: 0.12 }));
  await click("a");
  const middle = middleOf(await boxOf("a"));
  const from = middleOf(await window().locator('[data-selection-handle="rotate"]').boundingBox());
  // Round it by 60°, clockwise.
  const [far, angle] = [Math.hypot(from.x - middle.x, from.y - middle.y), Math.atan2(from.y - middle.y, from.x - middle.x) + Math.PI / 3];
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  await window().mouse.move(middle.x + far * Math.cos(angle), middle.y + far * Math.sin(angle), { steps: 12 });
  await step(() => window().mouse.up());
  expect(Math.abs((await nodesNow()).a.rotation - 60), `turned to ${(await nodesNow()).a.rotation}`).toBeLessThan(1);

  await step(() => press("ControlOrMeta+z"), -1);
  await click("a");
  const corner = middleOf(await window().locator('[data-selection-handle="resize"]').last().boundingBox());
  await window().mouse.move(corner.x, corner.y);
  await window().mouse.down();
  await window().mouse.move(middle.x + 1.5 * (corner.x - middle.x), middle.y + 1.5 * (corner.y - middle.y), { steps: 12 });
  await step(() => window().mouse.up());
  expect(Math.abs((await nodesNow()).a.scale / 0.12 - 1.5), `scaled to ${(await nodesNow()).a.scale}`).toBeLessThan(0.02);
});
