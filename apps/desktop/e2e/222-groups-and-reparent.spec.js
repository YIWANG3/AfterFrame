// Layers put in a group, taken out of it, and under another parent (docs/edit-document.md 3.8,
// 8.2 and 13.3): by the keys (⌘G, ⇧⌘G), by the menu of the layers panel's rows, and by a row
// dragged. A group is where the lowest of what is in it was, looks as what is in it did, and
// is hidden, locked, faded, copied, moved and deleted as one. What goes onto the photo or off
// it is where it was, says what it said and looks as it did, in the saved file too. Each is
// one step. A text dragged into a margin with no template on lands where it is let go of.
// The canvas picks a group first, and what is in it by double clicks or ⌘ click; that is then
// changed by itself. The layers panel is open: CI's window collapses it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, atCiWindow, closeApp, openEditorOn, openTool, closeEditor, dismissToasts, expectSoundDocument, lacks } = require("./helpers/app");
const { atPhoto, leafOf } = require("./helpers/document");
const { captureElement } = require("./helpers/screenshot");
const { crop, difference, pixelAt, readRaw } = require("./helpers/pixels");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const CAMERAS = {
  canon: { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } },
  lens: { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400", LensModel: "RF50mm F1.8 STM" } },
  sony: { IFD0: { Make: "SONY", Model: "ILCE-7M4" }, IFD2: { FNumber: "40/10", ExposureTime: "1/125", ISOSpeedRatings: "200" } },
};

let ctx;
let tmp;
let saves = 0;
const photos = {}; // a grey photo of each camera
const squares = {}; // a picture of one colour, as a data URL, by its name

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const press = (keys) => window().keyboard.press(keys);
const GROUP = "ControlOrMeta+g";
const UNGROUP = "ControlOrMeta+Shift+g";

const viewport = () => window().locator("[data-editor-viewport='true']");
const panel = () => window().getByTestId("layers-panel");
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const rowIds = () => panel().locator("[data-layer-row]").evaluateAll((els) => els.map((el) => el.dataset.layerId));
const instanceRow = () => panel().locator('[data-layer-kind="instance"]');
const menu = () => window().getByTestId("layer-menu");
const menuItem = (key) => menu().locator(`[data-menu-item="${key}"]`);
const onCanvas = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`).locator("div").first();
const click = (id, ...modifiers) => onCanvas(id).click({ modifiers });
const typing = () => window().locator("[data-editor-layer-wrapper] [contenteditable]");
const opacityField = () => window().getByTestId("selection-opacity-input");
const focusedRow = () => window().evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);
const selected = async () => [...(await state()).selectedIds].sort();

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

// What does nothing to the edit: no step after a while to make one in, the document as it was.
async function nothing(edit) {
  const before = await rendered();
  const doc = await call("getDocument");
  await edit();
  await window().waitForTimeout(400);
  expect((await rendered()).historyIndex, "no step").toBe(before.historyIndex);
  expect(await call("getDocument"), "nothing changed").toEqual(doc);
}

// `edit` as one step, which an undo takes back whole and a redo makes again. → what it left
// selected, as it is again
async function undoable(edit) {
  const before = await call("getDocument");
  const { selectedIds } = await step(edit);
  const after = await call("getDocument");
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await call("getDocument"), "undone").toEqual(before);
  await step(() => press("ControlOrMeta+Shift+z"));
  expect(await call("getDocument"), "made again").toEqual(after);
  await select(...selectedIds);
  return [...selectedIds].sort();
}

// The nodes by their ids: { parentId, type, opacity, quad … }, and what is in one, the lowest
// first.
const nodes = async () => new Map((await call("getNodes")).map((node) => [node.id, node]));
const childrenOf = async (id) => (await call("getNodes")).filter((node) => node.parentId === id).map((node) => node.id);
const parentOf = async (id) => (await nodes()).get(id)?.parentId;
const groups = async () => (await call("getNodes")).filter(({ type }) => type === "group").map(({ id }) => id);
// A node of the document as it is stored.
async function nodeNow(id) {
  const find = (node) => (node.id === id ? node : (node.children ?? []).map(find).find(Boolean));
  return find((await call("getDocument")).artboards[0]);
}
// Whether the photo has it, in a group of its or not.
async function isOnPhoto(id) {
  const all = await nodes();
  for (let at = all.get(id); at; at = all.get(at.parentId)) if (at.parentId === "photo") return true;
  return false;
}

// The editor on a photo, its right card at `key` (openTool): with none, nothing is selected.
async function open(key = "none", file = photos.canon) {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
  await openEditorOn(window(), item, key);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

// A text and a square of one colour of the test's, their middle at x, y of the photo they are
// on, or on the artboard `at` that place of it. They are as large on either: a text's sizes are
// against the photo's width there, and against its shorter side on the artboard. `scale` is the
// square's width in the photo's.
const text = (id, { x = 0.5, y = 0.5, at: onBoard, fontSize = 70, ...over } = {}) => {
  const k = onBoard ? W / H : 1;
  return {
    id, type: "text", text: id, fontFamily: "Inter", fontSize: fontSize * k, fontWeight: 600, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, bgMode: "none",
    strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0,
    shadow: false, shadowColor: "#000000", shadowX: 0, shadowY: 2 * k, shadowBlur: 8 * k, shadowOpacity: 60,
    ...(onBoard ? { at: onBoard } : { anchor: { u: x, v: y } }), ...over,
  };
};
const square = (id, colour, { x = 0.5, y = 0.5, at: onBoard, scale = 0.2, ...over } = {}) => ({
  id, type: "image", src: squares[colour], natural: { w: 64, h: 64 },
  ...(onBoard ? { at: onBoard, height: (scale * W) / H } : { anchor: { u: x, v: y }, scale }),
  rotation: 0, opacity: 100, outlineWidth: 0, shadow: false, glow: false, ...over,
});
// These are all there is, but for a template's elements; or these too.
const put = (...layers) => step(() => call("putLayers", layers));
const putToo = (...layers) => step(() => call("putLayers", layers, { add: true }));
// `at` of what has its middle at x, y of the photo, with the margins there are now.
async function overPhoto(x, y) {
  await rendered();
  return atPhoto(window(), x, y);
}

// These selected, the keys the editor's: no control has them.
async function select(...ids) {
  await call("selectLayers", ids);
  await expect.poll(selected).toEqual([...ids].sort());
  await window().evaluate(() => document.activeElement?.blur());
  for (const id of ids) if (await rowOf(id).count()) await expect(rowOf(id)).toHaveAttribute("aria-selected", "true");
}

// These in a group, by the key. → its id
async function grouped(...ids) {
  await select(...ids);
  await step(() => press(GROUP));
  const [id] = (await state()).selectedIds;
  expect((await nodeNow(id)).type).toBe("group");
  return id;
}

// What this button of the frame's panel puts on the artboard, a step. It is not selected: the
// panel stays. → its id
async function added(button) {
  await openTool(window(), "frame");
  const had = new Set((await nodes()).keys());
  await step(() => window().locator(`[data-editor-panel="frame"] ${button}`).first().click());
  const ids = [...(await nodes()).keys()].filter((id) => !had.has(id));
  expect(ids, button).toHaveLength(1);
  expect(await selected(), button).toEqual(["frame"]);
  await select();
  return ids[0];
}

// Where each layer is across, in shares of the photo.
const across = async () => (await rendered()).displayLayers.map(({ x }) => x);

// The tree's keys on this row, as Tab gives them to it.
async function keysOn(id) {
  await select(id);
  await expect(rowOf(id)).toHaveAttribute("tabindex", "0");
  await panel().getByTestId("layers-panel-collapse").focus();
  await press("Tab");
  expect(await focusedRow()).toBe(id);
}

const expand = async (id) => {
  if ((await rowOf(id).getAttribute("aria-expanded")) !== "true") await rowOf(id).getByRole("button", { name: "Expand", exact: true }).click();
  await expect(rowOf(id)).toHaveAttribute("aria-expanded", "true");
};

// The menu of a row, for all that is selected where it is one of them, and an item of it.
async function openMenu(id) {
  await rowOf(id).click({ button: "right" });
  await expect(menu()).toBeVisible();
}
async function choose(id, key) {
  await openMenu(id);
  await menuItem(key).click();
  await expect(menu()).toHaveCount(0);
}
async function closeMenu() {
  await press("Escape");
  await expect(menu()).toHaveCount(0);
}

// A row dragged by the mouse onto a part of another, `part` of its height down.
async function dragRow(from, to, part) {
  const box = await rowOf(to).boundingBox();
  await rowOf(from).dragTo(rowOf(to), { targetPosition: { x: box.width / 2, y: box.height * part } });
}
// A row pressed, and with the button down over a part of another.
async function holdRow(id) {
  const box = await rowOf(id).boundingBox();
  await window().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window().mouse.down();
}
async function overRow(id, part) {
  const box = await rowOf(id).boundingBox();
  await window().mouse.move(box.x + box.width / 2, box.y + box.height * part, { steps: 6 });
  await rendered();
}
// Where it would go, as it is drawn.
const dropLine = () => panel().locator("[data-layer-drop-line]");

const middleOf = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
async function drag(from, to) {
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  await window().mouse.move(to.x, to.y, { steps: 12 });
  await window().mouse.up();
}

// What the page has now is on the screen, and nothing of what it had: a picture of the window
// taken right after nothing is selected any more can still have the outline, and on a screen of
// one px to the css px a handle at a part of a px leaves the px at its corner (8 levels off,
// where both of the stage's canvases have none of it) until the stage is painted anew. So it
// is, hidden for a frame.
async function onScreen() {
  const drawn = () => window().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
  await viewport().evaluate((stage) => { stage.style.visibility = "hidden"; });
  await drawn();
  await viewport().evaluate((stage) => { stage.style.visibility = ""; });
  await drawn();
}
// The artboard as it is on the stage, with nothing selected over it and the pointer nowhere on
// it, and as it is saved.
async function pictures() {
  const had = (await state()).selectedIds;
  await call("selectLayers", []);
  await window().mouse.move(1, 1);
  await rendered();
  await expect.poll(async () => [(await call("getPlanCanvas")).settled, (await call("getLayerCanvas"))?.settled ?? true], { timeout: 10_000 }).toEqual([true, true]);
  await planned();
  await onScreen();
  const shot = await readRaw(await captureElement(ctx.app, window(), viewport()));
  const { width } = await viewport().boundingBox();
  const { outputRect: o } = await state();
  const k = shot.width / width;
  const stage = crop(shot, { x: Math.ceil(o.x * k), y: Math.ceil(o.y * k), w: Math.floor(o.width * k) - 1, h: Math.floor(o.height * k) - 1 });
  const file = path.join(tmp, `${saves += 1}.png`);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await dismissToasts(window());
  await call("selectLayers", had);
  return { stage, saved: await readRaw(file) };
}
// The largest difference of the stage and of the file, in 255ths.
function apart(before, after) {
  for (const kind of ["stage", "saved"]) expect([after[kind].width, after[kind].height], kind).toEqual([before[kind].width, before[kind].height]);
  return { stage: difference(before.stage, after.stage).max, saved: difference(before.saved, after.saved).max };
}
async function expectSame(before, what) {
  const { stage, saved } = apart(before, await pictures());
  expect(stage, `${what}: the stage`).toBeLessThanOrEqual(2);
  expect(saved, `${what}: the saved file`).toBeLessThanOrEqual(1);
}
const at = (raw, fx, fy) => pixelAt(raw, Math.floor(fx * raw.width), Math.floor(fy * raw.height)).slice(0, 3);
const near = (a, b, by = 6) => a.every((v, i) => Math.abs(v - b[i]) <= by);

// The plan of the document could be drawn: where it could not, the stage keeps the last one.
async function planned() {
  expect((await call("getPlanCanvas")).failed, "the plan").toBeFalsy();
  expect((await call("getLayerCanvas"))?.failed, "the layers' plan").toBeFalsy();
}

// These where they were, in fractions of the artboard.
async function expectStill(before, ids, by = 1e-6) {
  const now = await nodes();
  for (const id of ids) {
    const [was, is] = [before.get(id).quad.flat(), now.get(id).quad.flat()];
    expect(Math.max(...is.map((v, i) => Math.abs(v - was[i]))), `${id} where it was`).toBeLessThan(by);
  }
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-groups-")));
  ctx = await launchApp({ testName: "groups-and-reparent", layersPanel: "open" });
  for (const [name, exif] of Object.entries(CAMERAS)) {
    photos[name] = path.join(tmp, `${name}.jpg`);
    await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY[0], g: GREY[1], b: GREY[2] } } })
      .withExif(exif).jpeg({ quality: 95 }).toFile(photos[name]);
    await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
    await expect.poll(async () => {
      const meta = (await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos[name]))?.image_metadata;
      return !!meta?.camera_model && (!exif.IFD2.LensModel || !!meta.lens_model);
    }, { timeout: 20_000 }).toBe(true);
  }
  for (const [name, [r, g, b]] of Object.entries({ red: [255, 0, 0], blue: [0, 0, 255] })) {
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r, g, b, alpha: 1 } } }).png().toBuffer();
    squares[name] = `data:image/png;base64,${png.toString("base64")}`;
  }
});

test.afterEach(async () => {
  if (!(await call("getEditorOpen"))) return;
  await rendered();
  await planned();
  await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("⌘G groups two texts where the lower one is, on the artboard and on the photo, in one step; ⇧⌘G has them back, selected", async () => {
  await open();
  await call("setPad", { bottom: 0.3 });
  const under = await Promise.all([0.2, 0.5, 0.8].map((x) => overPhoto(x, 1.15)));
  await put(...["a", "b", "c"].map((id, i) => text(id, { y: 0.2 + i * 0.2 })), ...["x", "y", "z"].map((id, i) => text(id, { at: under[i] })));
  for (const [parent, [low, mid, high]] of [["artboard", ["x", "y", "z"]], ["photo", ["a", "b", "c"]]]) {
    const before = await nodes();
    const order = await childrenOf(parent);
    await select(low, high);
    const [group] = await undoable(() => press(GROUP));
    expect(await childrenOf(parent), "where the lowest of them was").toEqual(order.map((id) => (id === low ? group : id)).filter((id) => id !== high));
    expect(await childrenOf(group)).toEqual([low, high]);
    await expectStill(before, [low, mid, high]);
    // One row, closed, called what it is, and what is in it under it once it is opened.
    await expect(rowOf(group)).toHaveAttribute("aria-selected", "true");
    await expect(rowOf(group)).toHaveAttribute("aria-expanded", "false");
    await expect(rowOf(group)).toContainText("Group");
    await expect(rowOf(low)).toHaveCount(0);
    await expand(group);
    const ids = await rowIds();
    expect(ids.slice(ids.indexOf(group), ids.indexOf(group) + 3)).toEqual([group, high, low]);
    expect(await selected(), "opened, nothing else is selected").toEqual([group]);

    expect(await undoable(() => press(UNGROUP)), "what was in it is selected").toEqual([low, high]);
    expect(await childrenOf(parent), "in their order, where the group was").toEqual(order.filter((id) => id !== high).flatMap((id) => (id === low ? [low, high] : [id])));
    await expectStill(before, [low, mid, high]);
  }
});

test("a group of 100 % is saved as what is in it was, to the pixel; one of 50 % undone looks as it did", async () => {
  await open();
  await put(text("a", { x: 0.3, y: 0.3 }), square("red", "red", { x: 0.6, y: 0.3, scale: 0.15 }), text("b", { x: 0.3, y: 0.7, rotation: 20, shadow: true }));
  const apiece = await pictures();
  const group = await grouped("a", "red", "b");
  expect(apart(apiece, await pictures()).saved, "the saved file").toBe(0);
  await step(async () => {
    await opacityField().fill("50");
    await opacityField().press("Enter");
  });
  expect((await nodeNow(group)).opacity).toBe(50);
  const faded = await pictures();
  expect(apart(apiece, faded).saved, "seen through").toBeGreaterThan(50);
  await select(group);
  await step(() => press(UNGROUP));
  expect(await groups()).toEqual([]);
  expect((await nodeNow("a")).opacity).toBe(50);
  await expectSame(faded, "undone");
});

test("two squares over one another in a group of 50 %: as deep where both are as where one is, on the stage and in the file", async () => {
  await open();
  await put(square("left", "red", { x: 0.45 }), square("right", "red", { x: 0.55 }));
  await select("left", "right");
  // Each by itself of 50 %, both are seen where they are over one another.
  await step(async () => {
    await opacityField().fill("50");
    await opacityField().press("Enter");
  });
  const where = [[0.4, 0.5], [0.5, 0.5], [0.6, 0.5]];
  for (const raw of Object.values(await pictures())) {
    const [one, both, other] = where.map(([x, y]) => at(raw, x, y));
    expect([near(one, other), near(one, both, 40)]).toEqual([true, false]);
  }
  await step(() => press("ControlOrMeta+z"), -1);
  await grouped("left", "right");
  await step(async () => {
    await opacityField().fill("50");
    await opacityField().press("Enter");
  });
  for (const [kind, raw] of Object.entries(await pictures())) {
    const [one, both, other] = where.map(([x, y]) => at(raw, x, y));
    expect(near(one, both) && near(both, other), `${kind}: ${JSON.stringify([one, both, other])}`).toBe(true);
    expect(near(one, [172, 48, 52], 12), `${kind}: half red: ${one}`).toBe(true);
  }
});

test("the row's menu does the same; greyed, it says why; of one on the photo and one on the artboard the group is on the photo and looks the same", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  await putToo(text("a", { x: 0.3, y: 0.3 }), text("b", { x: 0.6, y: 0.5 }), square("mine", "blue", { at: await overPhoto(0.7, 0.3), scale: 0.1 }));
  // Of the stage before anything on it was selected: the browser can leave a hundredth of a
  // handle's colour in a pixel beside where it was.
  const [before, looked] = [await nodes(), await pictures()];

  await select("a", "b");
  const [group] = await undoable(() => choose("a", "group"));
  expect(await childrenOf(group)).toEqual(["a", "b"]);
  expect(await undoable(() => choose(group, "ungroup"))).toEqual(["a", "b"]);

  await expand("frame");
  for (const [id, why] of [["photo", "The photo and the artboard can’t be grouped"], ["frame", "Detach the frame first"], ["frame/model", "Detach it from the frame first"]]) {
    await openMenu(id);
    await expect(menuItem("group")).toBeDisabled();
    await expect(menuItem("group")).toHaveAttribute("title", why);
    await expect(menuItem("ungroup")).toBeDisabled();
    await closeMenu();
    await nothing(async () => {
      await press(GROUP);
      await press(UNGROUP);
    });
  }

  await select("a", "mine");
  const [mixed] = await undoable(() => choose("mine", "group"));
  expect([await parentOf(mixed), await childrenOf(mixed)]).toEqual(["photo", ["a", "mine"]]);
  await expectStill(before, ["a", "mine"]);
  await expectSame(looked, "one of each");
});

test("a group hidden is not on the stage nor in the file; locked, the canvas neither picks nor drags what is in it and the arrows leave it, its row picks it", async () => {
  await open();
  await put(square("red", "red", { x: 0.4 }), square("blue", "blue", { x: 0.6 }));
  const group = await grouped("red", "blue");
  // The arrows move it as long as it is not locked.
  const was = await across();
  await step(() => press("ArrowRight"));
  expect((await across()).every((x, i) => x > was[i])).toBe(true);
  await step(() => press("ControlOrMeta+z"), -1);
  const eye = () => rowOf(group).getByTestId("layer-visibility");
  await step(() => eye().click());
  for (const [kind, raw] of Object.entries(await pictures())) expect([at(raw, 0.4, 0.5), at(raw, 0.6, 0.5)].every((pixel) => near(pixel, GREY)), kind).toBe(true);
  expect((await nodeNow("red")).visible, "its own eye is as it was").not.toBe(false);
  await step(() => eye().click());
  for (const [kind, raw] of Object.entries(await pictures())) expect(near(at(raw, 0.4, 0.5), [255, 0, 0], 12), kind).toBe(true);

  await step(() => rowOf(group).getByTestId("layer-lock").click());
  await select();
  await nothing(async () => {
    const from = middleOf(await onCanvas("red").boundingBox());
    await window().mouse.click(from.x, from.y);
    // It goes through to the photo under it.
    expect(await selected()).toEqual(["photo"]);
    await drag(from, { x: from.x + 60, y: from.y + 40 });
    await select(group);
    await press("ArrowRight");
  });
  await rowOf(group).click();
  await expect.poll(selected).toEqual([group]);
  await step(() => press("ControlOrMeta+Shift+KeyL"));
  expect((await nodeNow(group)).locked).toBe(false);
});

test("a row of the artboard's dragged with the mouse onto the photo's is attached where it was, one step, also where nothing is on the photo", async () => {
  await open();
  for (const [id, others] of [["first", []], ["second", [text("on")]]]) {
    await put(...others, text(id, { at: [0.5, 0.8] }));
    const [before, looked] = [await nodes(), await pictures()];
    expect(await isOnPhoto(id)).toBe(false);
    await undoable(() => dragRow(id, "photo", 0.5));
    expect(await childrenOf("photo")).toEqual([...others.map((on) => on.id), id]);
    await expectStill(before, [id]);
    await expectSame(looked, "attached");
    // What a command put on the photo stays there.
    await select(id);
    await step(() => press("ArrowDown"));
    expect(await isOnPhoto(id)).toBe(true);
  }
});

test("a text behind the subject whose row is dragged among the artboard's is the artboard's and no longer hidden", async () => {
  test.skip(lacks("depth"), "this build has no scene depth");
  await open();
  // Near on its right half, where the text is.
  const ramp = Buffer.alloc(64 * 64, 0);
  for (let y = 0; y < 64; y++) ramp.fill(255, y * 64 + 32, y * 64 + 64);
  await call("loadTestDepth", `data:image/png;base64,${(await sharp(ramp, { raw: { width: 64, height: 64, channels: 1 } }).png().toBuffer()).toString("base64")}`);
  await put(square("behind", "red", { x: 0.75, occlusion: 0.5 }), square("mine", "blue", { at: [0.2, 0.5], scale: 0.1 }));
  for (const [kind, raw] of Object.entries(await pictures())) expect(near(at(raw, 0.75, 0.5), GREY, 12), `${kind}: hidden`).toBe(true);
  const before = await nodes();
  await undoable(() => dragRow("behind", "mine", 0.1));
  expect(await childrenOf("artboard")).toEqual(["photo", "mine", "behind"]);
  await expectStill(before, ["behind"]);
  for (const [kind, raw] of Object.entries(await pictures())) expect(near(at(raw, 0.75, 0.5), [255, 0, 0], 12), `${kind}: seen`).toBe(true);
  // Onto the photo again it is as far behind as it was.
  await undoable(() => dragRow("behind", "photo", 0.5));
  for (const [kind, raw] of Object.entries(await pictures())) expect(near(at(raw, 0.75, 0.5), GREY, 12), `${kind}: hidden again`).toBe(true);
});

test("a row is dragged into a group and out of it, the last one out takes it away; onto a template's element there is no line and no step", async () => {
  await open();
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  await putToo(text("a", { y: 0.2 }), text("b", { y: 0.4 }), text("c", { y: 0.6 }));
  const group = await grouped("a", "b");
  const before = await nodes();
  await expand(group);
  await undoable(() => dragRow("c", "b", 0.9));
  expect(await childrenOf(group), "between them").toEqual(["a", "c", "b"]);
  await undoable(() => dragRow("c", group, 0.1));
  expect([await childrenOf(group), await childrenOf("photo")]).toEqual([["a", "b"], [group, "c"]]);
  await undoable(() => dragRow("c", group, 0.5));
  expect(await childrenOf(group), "on the group itself: on top in it").toEqual(["a", "b", "c"]);
  for (const id of ["a", "b"]) await step(() => dragRow(id, group, 0.1));
  expect(await childrenOf(group)).toEqual(["c"]);
  await undoable(() => dragRow("c", "a", 0.9));
  expect(await groups(), "nothing left in it").toEqual([]);
  await expectStill(before, ["a", "b", "c"]);

  await expand("frame");
  await expect(rowOf("frame/model"), "nor is an element itself dragged").toHaveAttribute("draggable", "false");
  await nothing(async () => {
    await holdRow("a");
    for (const part of [0.2, 0.5, 0.8]) {
      await overRow("frame", 0.1);
      await expect(dropLine(), "over the template").toHaveAttribute("data-layer-drop-line", "above");
      await overRow("frame/model", part);
      await expect(dropLine()).toHaveCount(0);
    }
    await window().mouse.up();
  });
});

test("Attach to Photo and Detach from Photo: a text, one of the camera's data and the camera's logo are where they were and look the same, one step each; a nudge leaves them there", async () => {
  test.setTimeout(120_000);
  // The panel adds what the template has not: this one has no logo and no lens.
  for (const [template, token] of [["text-margin", "lens_model"], [null, "camera_model"]]) {
    await open("none", photos.lens);
    if (template) {
      await step(() => call("applyFramePreset", template));
      await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
    }
    await putToo(text("plain", { at: await overPhoto(0.3, 0.3) }));
    const bound = await added(`[data-token="${token}"]`);
    const logo = await added("[data-place-camera-logo]");
    expect((await nodeNow(logo)).source.kind).toBe("brand-logo");
    for (const id of ["plain", bound, logo]) {
      const what = `${id}, ${template ?? "no template"}`;
      expect(await isOnPhoto(id), what).toBe(false);
      const [before, looked] = [await nodes(), await pictures()];
      expect(await undoable(() => choose(id, "attach"))).toEqual([id]);
      expect(await isOnPhoto(id), what).toBe(true);
      await expectStill(before, [id]);
      await expectSame(looked, `${what} attached`);
      await select(id);
      await step(() => press("ArrowDown"));
      expect(await isOnPhoto(id), `${what}, nudged`).toBe(true);
      await step(() => press("ControlOrMeta+z"), -1);

      await openMenu(id);
      await expect(menuItem("attach"), "on the photo it can only come off it").toHaveCount(0);
      await closeMenu();
      await undoable(() => choose(id, "detach"));
      expect(await isOnPhoto(id), what).toBe(false);
      await expectStill(before, [id]);
      await expectSame(looked, `${what} detached`);
      await select(id);
      await step(() => press("ArrowDown"));
      expect(await isOnPhoto(id), `${what}, nudged`).toBe(false);
      await step(() => press("ControlOrMeta+z"), -1);
    }
    expect((await nodeNow(logo)).source.kind, "the camera's still").toBe("brand-logo");
  }
});

test("with nothing else on the artboard, a text and the camera's logo come off the photo where they are, the logo the camera's still", async () => {
  await open();
  await put(text("plain", { x: 0.3, y: 0.3 }));
  const logo = await added("[data-place-camera-logo]");
  await step(() => choose(logo, "attach"));
  expect(await childrenOf("artboard"), "the photo alone").toEqual(["photo"]);
  const looked = await pictures();
  for (const id of ["plain", logo]) {
    const { x, y } = (await rendered()).displayLayers.find((layer) => layer.id === id);
    await undoable(() => choose(id, "detach"));
    const now = (await rendered()).displayLayers.find((layer) => layer.id === id);
    expect(Math.hypot(now.x - x, now.y - y), `${id} where it was`).toBeLessThan(1e-6);
    await step(() => choose(id, "attach"));
  }
  await step(() => choose(logo, "detach"));
  expect((await nodeNow(logo)).source.kind).toBe("brand-logo");
  await expectSame(looked, "off the photo");
});

test("a text of the camera's name pasted from another camera's photo says the same words before it is attached, after, and in the file", async () => {
  await open("none", photos.sony);
  const copied = await added('[data-token="camera_model"]');
  const says = async (id) => (await rendered()).leaves.find((layer) => layer.id === id).text;
  const sony = await says(copied);
  await select(copied);
  await press("ControlOrMeta+c");
  await open();
  await step(() => press("ControlOrMeta+v"));
  const [id] = (await state()).selectedIds;
  const words = await says(id);
  expect(words).not.toBe(sony);
  expect(words).toContain("R6");
  const [before, looked] = [await nodes(), await pictures()];
  await undoable(() => choose(id, "attach"));
  expect(await says(id)).toBe(words);
  await expectStill(before, [id]);
  await expectSame(looked, "attached");
});

test("⌘G held down makes one group; from a row the keys are on, the group's row has them, and after ⇧⌘G what was in it; from the canvas no row has them", async () => {
  await open();
  await put(square("low", "red", { x: 0.3, scale: 0.1 }), square("high", "blue", { x: 0.7, scale: 0.1 }));
  await select("low", "high");
  await step(async () => {
    await window().keyboard.down("ControlOrMeta");
    for (let i = 0; i < 6; i++) await window().keyboard.down("g");
    await rendered();
    await window().keyboard.up("g");
    await window().keyboard.up("ControlOrMeta");
  });
  const [group] = await groups();
  expect(await groups(), "one group").toHaveLength(1);
  expect(await focusedRow(), "no row has the keys").toBeNull();
  // The arrows are the layers' then: all of the group goes, as far, and so does what was in it.
  for (const from of [[group], ["high", "low"]]) {
    if (from.length > 1) await step(() => press(UNGROUP));
    expect(await focusedRow()).toBeNull();
    expect(await selected()).toEqual(from);
    const was = await across();
    expect(await undoable(() => press("Shift+ArrowRight"))).toEqual(from);
    const [low, high] = (await across()).map((x, i) => x - was[i]);
    expect(low, "to the right").toBeGreaterThan(0);
    expect(high, "both as far").toBeCloseTo(low, 9);
  }

  await keysOn("low");
  await step(() => press(GROUP));
  const [one] = await groups();
  expect(one).not.toBe(group);
  await expect.poll(focusedRow).toBe(one);
  expect(await selected()).toEqual([one]);
  await step(() => press(UNGROUP));
  await expect.poll(focusedRow).toBe("low");
  expect(await selected()).toEqual(["low"]);
  // From there the arrows walk the tree.
  await press("ArrowUp");
  await expect.poll(focusedRow).toBe("high");
  // An undo that takes the group away leaves them on a row.
  await keysOn("low");
  await step(() => press(GROUP));
  await step(() => press("ControlOrMeta+z"), -1);
  await expect.poll(async () => ["photo", "low", "high"].includes(await focusedRow())).toBe(true);
});

test("a layer whose row the pointer is over is not left outlined once ⌘G has it in a closed group", async () => {
  await open();
  await put(square("low", "red", { x: 0.3, scale: 0.1 }), square("high", "blue", { x: 0.7, scale: 0.1 }));
  const outlined = () => window().locator('[data-editor-layer-wrapper="low"]').evaluate((wrapper) => [wrapper, ...wrapper.querySelectorAll("*")]
    .some((el) => getComputedStyle(el).outlineStyle === "solid"));
  await rowOf("low").hover();
  await expect.poll(outlined).toBe(true);
  await call("selectLayers", ["low", "high"]);
  await expect.poll(selected).toEqual(["high", "low"]);
  await step(() => press(GROUP));
  await expect(rowOf("low")).toHaveCount(0);
  await call("selectLayers", []);
  await expect.poll(selected).toEqual([]);
  await expect.poll(outlined).toBe(false);
});

test("a group is copied and pasted with ids of its own in it too, onto another photo as well, and deleted with all that is in it", async () => {
  await open();
  await put(text("a", { x: 0.3, y: 0.3 }), square("s", "red", { x: 0.5, y: 0.3, scale: 0.1 }), text("c", { y: 0.8 }));
  const group = await grouped("a", "s");
  await step(async () => {
    await opacityField().fill("40");
    await opacityField().press("Enter");
  });
  await select(group);
  await press("ControlOrMeta+c");
  const [copy, ...others] = await undoable(() => press("ControlOrMeta+v"));
  expect([(await groups()).includes(copy), copy !== group, others], "what is pasted is selected").toEqual([true, true, []]);
  expect((await nodeNow(copy)).opacity).toBe(40);
  const inCopy = await childrenOf(copy);
  expect(inCopy).toHaveLength(2);
  expect(inCopy.filter((id) => ["a", "s", "c"].includes(id))).toEqual([]);

  await step(() => press("Delete"));
  expect([await groups(), await childrenOf("photo")]).toEqual([[group], [group, "c"]]);
  await select(group);
  await undoable(() => choose(group, "delete"));
  expect(await childrenOf("photo")).toEqual(["c"]);

  await open("none", photos.sony);
  await step(() => press("ControlOrMeta+v"));
  const [there] = await groups();
  expect((await nodeNow(there)).opacity).toBe(40);
  expect((await childrenOf(there)).length).toBe(2);
  for (const [kind, raw] of Object.entries(await pictures())) {
    const s = (await rendered()).displayLayers.find(({ id }) => id.startsWith("sticker"));
    expect(near(at(raw, s.x, s.y), [156, 58, 62], 14), `${kind}: ${at(raw, s.x, s.y)}`).toBe(true);
  }
});

test("saved as a template with a group on the artboard and put on again it looks the same; a line dragged onto the photo first is said to be left out, and is", async () => {
  // Twice: until an edit with the camera's logo was saved and closed the stage scales that a
  // little differently (the file is the same), and it is looked at in another edit below.
  for (let i = 0; i < 2; i++) {
    await open();
    await step(() => call("applyFramePreset", "bar-id"));
    await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
    await pictures();
  }
  const { box } = (await rendered()).artboardLayers.find(({ element }) => element === "model");
  const inBar = await Promise.all([0.45, 0.6].map((x) => overPhoto(x, 1.06)));
  await putToo(...["one", "two"].map((id, i) => text(id, { fontSize: 30, fillColor: "#c03030", at: inBar[i] })), text("third", { at: await overPhoto(0.5, 0.4) }));
  expect(box.y, "the bar is under the photo").toBeGreaterThan(0.7);
  const group = await grouped("one", "two");
  await step(async () => {
    await opacityField().fill("60");
    await opacityField().press("Enter");
  });
  const save = async (name) => {
    await openTool(window(), "frame");
    await window().getByTestId("frame-more").click();
    await window().locator("[data-save-frame-template]").click();
    const field = window().locator("[data-frame-template-name] input");
    await field.fill(name);
    await field.press("Enter");
    await expect.poll(async () => (await window().evaluate(() => window.mediaWorkspace.listFrameTemplates())).some((one) => one.name === name)).toBe(true);
    return (await window().evaluate(() => window.mediaWorkspace.listFrameTemplates())).find((one) => one.name === name);
  };
  const looked = await pictures();
  const whole = await save("With a group");
  expect(whole.layers.filter(({ text: words }) => ["one", "two", "third"].includes(words))).toHaveLength(3);
  await dismissToasts(window());

  // Dragged onto the photo it is the photo's.
  await dragRow("third", "photo", 0.5);
  await expect.poll(() => isOnPhoto("third")).toBe(true);
  const less = await save("Without the line");
  await expect(window().getByTestId("toast-card").filter({ hasText: "1 layer(s) on the photo were left out" })).toBeVisible();
  expect(less.layers.some(({ text: words }) => words === "third")).toBe(false);
  expect(less.layers.filter(({ text: words }) => ["one", "two"].includes(words))).toHaveLength(2);
  await dismissToasts(window());
  expect(await groups()).toEqual([group]);

  await open("frame");
  await step(() => window().locator(`[data-frame-template="${whole.id}"] > button`).first().click());
  await expect.poll(async () => (await rendered()).leaves.filter(({ text: words }) => ["one", "two", "third"].includes(words)).length).toBe(3);
  await expectSame(looked, "put on again");
});

test("in Split ⌘G and ⇧⌘G do nothing and a row has no menu; the same selection in Properties is grouped", async () => {
  await open();
  await put(text("a", { y: 0.3 }), text("b", { y: 0.6 }));
  await openTool(window(), "split");
  await select("a", "b");
  await nothing(async () => {
    await press(GROUP);
    await press(UNGROUP);
    await rowOf("a").click({ button: "right" });
  });
  await expect(menu()).toHaveCount(0);
  await openTool(window(), "inspect");
  await select("a", "b");
  await step(() => press(GROUP));
  expect(await groups()).toHaveLength(1);
  // Its panel has how opaque it is, and nothing of one layer.
  await expect.poll(async () => (await state()).panel).toBe("group");
  await expect(opacityField()).toHaveValue("100");
  await expect(window().locator('[data-editor-section="Content"]')).toHaveCount(0);
});

test("a text in a group has its size, colour and words changed as one by itself, a step each; dragged off the photo it is in it still, on the photo's side, and what is dragged onto the group is not", async () => {
  await open();
  await step(() => call("setPad", { bottom: 0.5 }));
  await put(text("a", { x: 0.3, y: 0.3 }), text("b", { x: 0.7, y: 0.3 }), square("other", "red", { x: 0.5, y: 0.8, scale: 0.1 }));
  const group = await grouped("a", "b");
  const other = await nodeNow("b");
  await click("a", "ControlOrMeta");
  await expect.poll(selected).toEqual(["a"]);
  const section = (name) => window().locator(`[data-editor-section="${name}"]`);
  const layer = async (id) => leafOf(await rendered(), id);
  const picker = () => window().getByTestId("color-picker-popover");
  const changes = {
    fontSize: [90, async () => {
      const size = section("Font").locator('input[type="number"]').first();
      await size.fill("90");
      await size.press("Enter");
    }],
    fillColor: ["#f55b5b", async () => {
      await section("Fill").getByTitle("Edit color").click();
      await picker().getByTitle("#f55b5b", { exact: true }).click();
      await press("Escape");
      await expect(picker()).toHaveCount(0);
    }],
    text: ["Kyoto", async () => {
      await onCanvas("a").dblclick();
      await typing().selectText();
      await window().keyboard.type("Kyoto");
      await press("ControlOrMeta+Enter");
      await expect(typing()).toHaveCount(0);
    }],
  };
  for (const [field, [value, change]] of Object.entries(changes)) {
    expect((await layer("a"))[field], field).not.toBe(value);
    await undoable(change);
    expect((await layer("a"))[field], field).toBe(value);
    expect(await childrenOf(group), field).toEqual(["a", "b"]);
  }
  expect(await nodeNow("b"), "the other in it").toEqual(other);

  // Into the margin and out of the photo altogether.
  const { outputRect: o, outputContentRect: c } = await state();
  const view = await viewport().boundingBox();
  const from = middleOf(await onCanvas("a").boundingBox());
  await undoable(() => drag(from, { x: from.x, y: view.y + (c.y + c.height + o.y + o.height) / 2 }));
  expect((await onCanvas("a").boundingBox()).y, "under the photo").toBeGreaterThan(view.y + c.y + c.height);
  expect([await childrenOf(group), await isOnPhoto("a")]).toEqual([["a", "b"], true]);
  await undoable(async () => drag(middleOf(await onCanvas("other").boundingBox()), middleOf(await onCanvas("b").boundingBox())));
  expect([await childrenOf(group), await childrenOf("photo")]).toEqual([["a", "b"], [group, "other"]]);
});

test("⌘] and ⌘[ move a group among the others, what is in it in its order; one in a group stops at its ends; a double click on its row names it", async () => {
  await open();
  await put(...["a", "b", "c", "d"].map((id, i) => text(id, { y: 0.2 + i * 0.2 })));
  const group = await grouped("a", "b");
  expect(await childrenOf("photo")).toEqual([group, "c", "d"]);
  await undoable(() => press("ControlOrMeta+BracketRight"));
  expect([await childrenOf("photo"), await childrenOf(group)]).toEqual([["c", group, "d"], ["a", "b"]]);
  await undoable(() => press("ControlOrMeta+BracketLeft"));
  expect([await childrenOf("photo"), await childrenOf(group)]).toEqual([[group, "c", "d"], ["a", "b"]]);

  await select("a");
  await expect(rowOf(group), "opened to show what is selected in it").toHaveAttribute("aria-expanded", "true");
  await undoable(() => press("ControlOrMeta+BracketRight"));
  expect(await childrenOf(group)).toEqual(["b", "a"]);
  await nothing(() => press("ControlOrMeta+BracketRight"));

  await undoable(async () => {
    await rowOf(group).locator("span.truncate").dblclick();
    await rowOf(group).locator("input").fill("Caption");
    await press("Enter");
  });
  await expect(rowOf(group)).toContainText("Caption");
  expect((await nodeNow(group)).name).toBe("Caption");
});

test("a click on the canvas is of a group, each double click goes one further in, to the words of a text; ⌘ click is of the layer itself, whose groups open, ⇧⌘ click adds it or takes it out", async () => {
  await open();
  await put(square("s", "red", { x: 0.3, y: 0.3, scale: 0.1 }), text("a", { x: 0.5, y: 0.5 }), square("b", "blue", { x: 0.7, y: 0.3, scale: 0.1 }), text("out", { x: 0.5, y: 0.8 }));
  const inner = await grouped("s", "a");
  const outer = await grouped(inner, "b");
  const expectPicked = async (what, ...ids) => {
    await expect.poll(selected, { message: what }).toEqual([...ids].sort());
    for (const id of ids) await expect(rowOf(id), what).toHaveAttribute("aria-selected", "true");
  };
  await select();
  await nothing(async () => {
    await expect(rowOf("a"), "in closed groups").toHaveCount(0);
    await click("a", "ControlOrMeta");
    await expectPicked("⌘ click", "a");
    for (const group of [inner, outer]) await expect(rowOf(group)).toHaveAttribute("aria-expanded", "true");
    await click("s", "ControlOrMeta", "Shift");
    await expectPicked("⇧⌘ click", "a", "s");
    await click("a", "ControlOrMeta", "Shift");
    await expectPicked("⇧⌘ click again", "s");
    // The group that s is in is open: b is as far in as that, and ⇧ click takes what is there.
    await click("b", "Shift");
    await expectPicked("⇧ click", "b", "s");

    await click("out");
    await expectPicked("a click outside them", "out");
    await click("a");
    await expectPicked("a click", outer);
    for (const [id, words] of [["a", 1], ["s", 0]]) {
      await click("out");
      await onCanvas(id).dblclick();
      await expectPicked("a double click", inner);
      await onCanvas(id).dblclick();
      await expectPicked("another", id);
      await expect(typing()).toHaveCount(0);
      await onCanvas(id).dblclick();
      await expectPicked("a third", id);
      await expect(typing(), "typed in, where it is a text").toHaveCount(words);
      if (words) await press("Escape");
      await expect(typing()).toHaveCount(0);
      await expectPicked("no longer typed in", id);
    }
    // One in its group, clicked: that one, no further out.
    await click("a");
    await expectPicked("a click beside it", "a");
  });
});

test("Escape lets go of what is in a group for the group, then of that, and closes the editor last", async () => {
  await open();
  await put(text("a", { y: 0.3 }), text("b", { y: 0.5 }), text("c", { y: 0.7 }));
  const inner = await grouped("a", "b");
  const outer = await grouped(inner, "c");
  await select("a");
  for (const next of [[inner], [outer], []]) {
    await press("Escape");
    await expect.poll(selected).toEqual(next);
  }
  expect(await call("getEditorOpen")).toBe(true);
  await planned();
  await expectSoundDocument(window());
  await press("Escape"); // what is in no file is asked about first
  await window().locator("[data-layer='confirm']").getByRole("button", { name: "Don’t Save" }).click();
  await expect.poll(() => call("getEditorOpen")).toBe(false);
});

// With no template on nothing was laid out before the first layer was in a margin, and its
// width was not known: it was pinned by its middle, and jumped by half of itself.
test("with no template on, a text dragged into a margin is where it was let go of", async () => {
  await open();
  await step(() => call("setPad", { top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 }));
  await put(text("a long line of words", { x: 0.5, y: 0.5, fontSize: 60 }));
  const id = "a long line of words";
  expect(await isOnPhoto(id)).toBe(true);
  await select(id);
  const box = await onCanvas(id).boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const { outputRect: o } = await state();
  // Into the lower margin, off its middle, where it is pinned to an edge.
  const view = await viewport().boundingBox();
  const to = { x: from.x + o.width * 0.13, y: view.y + o.y + o.height * 0.92 };
  await step(() => drag(from, to));
  expect(await isOnPhoto(id)).toBe(false);
  const now = await onCanvas(id).boundingBox();
  expect(Math.abs(now.x + now.width / 2 - to.x), "across").toBeLessThan(8);
  expect(Math.abs(now.y + now.height / 2 - to.y), "down").toBeLessThan(8);
  expect(Math.abs(now.width - box.width)).toBeLessThan(2);
});

test("in CI's window two are grouped and ungrouped by the keys, a text in them is typed in by double clicks, and a row is dragged onto the photo's", async () => {
  await atCiWindow(ctx, async () => {
    await open();
    await put(text("a", { y: 0.3 }), text("b", { y: 0.5 }), text("mine", { at: [0.5, 0.8] }));
    await select("a", "b");
    const [group] = await undoable(() => press(GROUP));
    expect(await childrenOf(group)).toEqual(["a", "b"]);
    await select();
    await onCanvas("a").dblclick();
    await expect.poll(selected).toEqual(["a"]);
    await onCanvas("a").dblclick();
    await expect(typing()).toHaveCount(1);
    await press("Escape");
    await expect(typing()).toHaveCount(0);
    await select(group);
    expect(await undoable(() => press(UNGROUP))).toEqual(["a", "b"]);
    await undoable(() => dragRow("mine", "photo", 0.5));
    expect(await childrenOf("photo")).toEqual(["a", "b", "mine"]);
  });
});
