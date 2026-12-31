// What a template gives a photo, made layers of the user's own, looks as it did
// (docs/edit-document.md 8.6). The whole of it at once, from its row's menu and from the
// "⋯" of its panel: one step, the margin's in a group called what the template is, what
// was on the photo attached to it, no template left, and each still says the photo's own
// data. Then one element, as its inspector's Detach does it (161 is that button's own): the colours of a frame are the app's to give, for what is behind each
// thing, and by other rules to a template's than to what is the user's own. A line of a
// margin moved onto the photo went back to the template's colour once detached, a camera's
// logo in a colour chosen for it was coloured for the background, and so was a shadow whose
// colour was chosen. One of a hidden template was seen once detached. Held to the stage and to
// the saved file, on the catalog's Canon photo (54's) with its EXIF. The layers panel is open:
// CI collapses it.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument, galleryCards } = require("./helpers/app");
const { leafOf } = require("./helpers/document");
const { captureElement } = require("./helpers/screenshot");
const { crop, difference, readRaw } = require("./helpers/pixels");

const LANDSCAPE = "0Y1A6707-9"; // Canon EOS R6m2 (frame text: "Canon EOS R6 Mark II"), 2400 × 1600
const PORTRAIT = "B0016108"; // CFV 100C/907X
const RED = "#f55b5b"; // one of the picker's

let ctx;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-detach-frame-"));

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const cardPanel = (name) => window().locator(`[data-editor-panel="${name}"]`);
const inspectorOf = (id) => cardPanel("layer").locator(`[data-layer-inspector="${id}"]`);
const picker = () => window().getByTestId("color-picker-popover");
const viewport = () => window().locator("[data-editor-viewport='true']");
const rowOf = (id) => window().locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
const menuItem = (key) => window().getByTestId("layer-menu").locator(`[data-menu-item="${key}"]`);
// In the menu of the frame's "⋯".
const frameMore = () => cardPanel("frame").getByTestId("frame-more");
const detachAll = () => window().getByTestId("instance-detach-all");
const press = (keys) => window().keyboard.press(keys);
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

// A photo of the catalog, the frame's panel in the right card.
async function open(photo = LANDSCAPE) {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const row = await window().evaluate(
    (stem) => window.mediaWorkspace.browseImages({ status: "all", limit: 100, sort: "name-asc" }).then((rows) => rows.find((r) => r.stem === stem)),
    photo,
  );
  await openEditorOn(window(), row, "frame");
}

// A template put on, of the frame's panel, which is open, once what it shows is there.
async function putOn(template, element = "model") {
  await step(() => window().locator(`[data-frame-template="${template}"] > button`).click());
  await expect.poll(async () => (await state()).artboardLayers.some((layer) => layer.element === element)).toBe(true);
}

// The photo with `template` on, on a background of `color`.
async function withTemplate(template, color) {
  await open();
  await putOn(template);
  await onBackground(color);
}

// The artboard on `color`, one of the frame's panel's, and nothing selected then.
async function onBackground(color) {
  await openTool(window(), "frame");
  if ((await rendered()).board.fill?.color !== color) {
    await step(() => cardPanel("frame").locator(`[data-frame-canvas] [data-bg-color="${color}"]`).click());
  }
  await select(null);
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
  // The texts and the logo are on a canvas of their own, whose pictures are made over several frames.
  await expect.poll(async () => [(await call("getPlanCanvas")).settled, (await call("getLayerCanvas"))?.settled ?? true], { timeout: 10_000 }).toEqual([true, true]);
  expect((await call("getPlanCanvas")).failed, "the plan").toBeFalsy();
  // What the page has now is on the screen: the outline of what was selected can still be.
  await window().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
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
const colorOf = (s, id) => { const { type, fillColor, tint } = leafOf(s, id); return type === "text" ? fillColor : tint.color; };
const nodeOf = async (id) => (await call("getDocument")).artboards[0].children.find((node) => node.id === id);

// The stage and the saved file as they were.
async function expectSame(before) {
  const now = await pictures();
  for (const kind of ["stage", "saved"]) {
    expect([now[kind].width, now[kind].height], kind).toEqual([before[kind].width, before[kind].height]);
    expect(difference(before[kind], now[kind]).max, `the ${kind === "stage" ? "stage" : "saved file"}`).toBeLessThanOrEqual(2);
  }
}

// The element made a layer of the user's own from its inspector: one step, and the picture
// is as it was.
async function detachAndCompare(key) {
  const before = await pictures();
  await select(`frame/${key}`);
  await step(() => inspectorOf(`frame/${key}`).getByTestId("instance-detach").click());
  await expect.poll(async () => (await state()).selectedIds).toEqual([`detached-${key}`]);
  await expectSame(before);
}

// What the artboard and the photo have in them, the lowest first.
const boardNow = async () => (await call("getDocument")).artboards[0];
const idsIn = (node) => node.children.map(({ id }) => id);
const photoIn = (board) => board.children.find(({ id }) => id === board.driver);
const instanceIn = (board) => board.children.find(({ type }) => type === "instance") ?? null;

// Detach Frame from the menu of the template's row.
async function detachFromMenu() {
  await rowOf("frame").click({ button: "right" });
  await menuItem("detachFrame").click();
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

test("Detach Frame from the row's menu: one step, the margin's in a group called what the template is, the picture as it was; an undo has the template back", async () => {
  await withTemplate("bar-id", "#ffffff");
  await expect(rowOf("frame")).toContainText("Bar · Model");
  const elements = (await call("getLayerTree")).filter(({ parentId }) => parentId === "frame").map(({ id }) => id);
  expect(elements.length).toBeGreaterThan(1);
  const [before, looked] = [await boardNow(), await pictures()];
  await step(detachFromMenu);
  const board = await boardNow();
  expect(instanceIn(board)).toBeNull();
  const [group] = (await state()).selectedIds;
  expect(idsIn(board), "in the template's place").toEqual(["photo", group]);
  expect(board.children[1]).toMatchObject({ type: "group", name: "Bar · Model" });
  expect(idsIn(board.children[1])).toEqual(elements.map((id) => id.replace("frame/", "detached-")));
  await expect(rowOf(group).locator("span.truncate")).toHaveText("Bar · Model");
  await expect(rowOf("frame")).toHaveCount(0);
  await expectSame(looked);
  await step(() => press("ControlOrMeta+z"), -1);
  expect(await boardNow()).toEqual(before);
  await expect(rowOf("frame")).toHaveCount(1);
  await step(() => press("ControlOrMeta+Shift+z"));
  await expectSame(looked);
});

test("what was detached says the data of the photo it is on: pasted onto another camera's, that camera's name", async () => {
  await withTemplate("bar-id", "#ffffff");
  await step(detachFromMenu);
  const words = (s) => s.leaves.filter(({ type }) => type === "text").map(({ text }) => text);
  expect(words(await rendered())).toContain("Canon EOS R6 Mark II");
  await press("ControlOrMeta+c");
  await open(PORTRAIT);
  await select(null);
  await step(() => press("ControlOrMeta+v"));
  const now = words(await rendered());
  expect(now.length).toBeGreaterThan(0);
  expect(now.join(), "none of the Canon's").not.toContain("Canon");
  expect(now.join()).toMatch(/907X|CFV/);
});

test("what a template has on the photo is attached to it in no group, its wash under its words and its logo and all of it under the user's own; the picture is as it was", async () => {
  await open();
  await putOn("overlay-exif", "exif");
  // The user's own looks as the template's line does.
  const { kind, element, template, picture, box, ...look } = leafOf(await rendered(), "frame/exif");
  await step(() => call("putLayers", [{ ...look, id: "mine", text: "Mine", anchor: { ...look.anchor, v: 0.3 } }], { add: true }));
  const looked = await pictures();
  await step(detachFromMenu);
  const board = await boardNow();
  expect(instanceIn(board)).toBeNull();
  expect(idsIn(board), "nothing in the margin, no group").toEqual(["photo"]);
  expect(idsIn(photoIn(board))).toEqual(["detached-scrim", "detached-logo", "detached-exif", "mine"]);
  expect([...(await state()).selectedIds].sort()).toEqual(["detached-exif", "detached-logo", "detached-scrim"]);
  await expectSame(looked);
});

test("Detach Frame in the frame's panel, from the keys: the focus goes on in the card; another template then leaves what was detached", async () => {
  await withTemplate("bar-id", "#ffffff");
  const looked = await pictures();
  await select("frame");
  await frameMore().focus();
  await press("Enter");
  await expect(detachAll()).toBeEnabled();
  await press("End");
  await expect(detachAll(), "the last of its menu").toBeFocused();
  await step(() => press("Enter"));
  const [group] = (await state()).selectedIds;
  await expect.poll(async () => (await state()).panel).toBe("group");
  await expect.poll(() => window().evaluate(() => !!document.activeElement?.closest("[data-editor-panel]")), { message: "the keys are in the card" }).toBe(true);
  await expectSame(looked);

  await openTool(window(), "frame");
  await putOn("bar-full");
  const board = await boardNow();
  expect(instanceIn(board)).not.toBeNull();
  expect(idsIn(board)).toContain(group);
  expect(idsIn(board.children.find(({ id }) => id === group)).length).toBeGreaterThan(1);
});

test("one element detached before and the whole after it: each once, and the picture as it was", async () => {
  await withTemplate("bar-id", "#ffffff");
  await detachAndCompare("model");
  const looked = await pictures();
  await step(detachFromMenu);
  const board = await boardNow();
  const all = [...idsIn(board), ...board.children.flatMap((node) => (node.children ? idsIn(node) : []))];
  expect(all.filter((id) => id.startsWith("detached-model"))).toEqual(["detached-model"]);
  expect(new Set(all).size).toBe(all.length);
  expect((await rendered()).leaves.filter(({ text }) => text === "Canon EOS R6 Mark II")).toHaveLength(1);
  await expectSame(looked);
});

test("a camera around the photo can't be detached: the menu and the panel are greyed and say why", async () => {
  await open();
  await expect(window().locator('[data-frame-template="camera-screen"] img')).toBeVisible({ timeout: 15_000 });
  await step(() => window().locator('[data-frame-template="camera-screen"] > button').click());
  const why = "A camera frame can’t be grouped or detached";
  await rowOf("frame").click({ button: "right" });
  await expect(menuItem("detachFrame")).toBeDisabled();
  await expect(menuItem("detachFrame")).toHaveAttribute("title", why);
  await press("Escape");
  await select("frame");
  await frameMore().click();
  await expect(detachAll()).toBeDisabled();
  await expect(detachAll()).toHaveAttribute("title", why);
  await press("Escape");
  await expect(detachAll()).toHaveCount(0);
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
