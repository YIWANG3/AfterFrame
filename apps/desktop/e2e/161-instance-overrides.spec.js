// A template's instance as U2 makes it (docs/edit-document.md 3.9, 7.4, 8.2, 8.6 and
// section 11's U2): which template is on, what of its elements was changed, putting them
// back and taking one out of the template. On the catalog's Canon photo (54's), opened by
// its browse row so that its EXIF is there for the template's lines, with bar-id on. The
// layers panel is open throughout: CI collapses it, and a row that is not drawn cannot be
// clicked.
//
// The reference the rest starts from: with bar-id on, its elements are rows under its
// instance's. What of them is changed: a dot on its row and on its instance's, open or not,
// and a count under the templates; restored one at a time from its inspector or the deleted
// ones' menu, or all at once, each one step; detached, a layer of the user's own that the
// template never brings back. The artboard's panel around the template: the one that is on
// marked, Clear only then, its sections in 8.6's order, no inspector for nothing selected,
// and the "⋯" of a template or a logo of mine, and a camera logo's delete, always there.
// Which panel a row of the template opens: an element's its inspector, Restore and Detach on
// it, under the template's header; the instance's the template's.
// From the keys, the deleted ones' menu has them, and a control that goes with what it did
// hands the focus on in the card.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, openEditorOn, openTool, panelOf, closeEditor, expectSoundDocument, galleryCards } = require("./helpers/app");

const LANDSCAPE = "0Y1A6707-9"; // Canon EOS R6m2 (frame text: "Canon EOS R6 Mark II"), 2400 × 1600

let ctx;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-instance-overrides-"));
// A logo file of mine to import, made here.
const svgFile = (name, body) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" ${body}</svg>`);
  return file;
};

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const panel = () => window().getByTestId("layers-panel");
const instanceRow = () => panel().locator('[data-layer-kind="instance"]');
const templateCell = (id) => window().locator(`[data-frame-template="${id}"] > button`);
const cardPanel = (name) => window().locator(`[data-editor-panel="${name}"]`);
const sectionsShown = () => cardPanel("artboard").locator("[data-editor-section]").evaluateAll((all) => all.map((el) => el.dataset.editorSection));
const templatesOfMine = () => window().evaluate(() => window.mediaWorkspace.listFrameTemplates());
const logosOfMine = () => window().evaluate(() => window.mediaWorkspace.listPersonalLogos()).then((res) => res.logos);
const menuItem = (name) => window().getByRole("menuitem", { name, exact: true });
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const dots = () => panel().getByTestId("instance-override");
// Under the templates, in the artboard's panel: with nothing selected.
const changedCount = () => cardPanel("artboard").getByTestId("instance-changed");
const removedMenu = () => cardPanel("artboard").getByTestId("instance-removed");
const restoreAll = () => cardPanel("artboard").getByTestId("instance-restore-all");
const inspectorOf = (id) => cardPanel("layer").locator(`[data-layer-inspector="${id}"]`);
const layerOf = (s, id) => s.leaves.find((layer) => layer.id === id);
// Where the middle of an element is across the artboard, in fractions of it.
const acrossOf = async (id) => {
  const { x, w } = layerOf(await state(), id).box;
  return x + w / 2;
};
const boardNow = async () => (await call("getDocument")).artboards[0];
const frameNow = async () => (await boardNow()).children.find(({ type }) => type === "instance");
// What the user put on the artboard: neither the photo nor the template's instance.
const ownNow = async () => {
  const board = await boardNow();
  return board.children.filter(({ type, id }) => type !== "instance" && id !== board.driver);
};
const focusedIn = (selector) => window().evaluate((sel) => !!document.activeElement?.closest(sel), selector);
// The confirmation a delete asks for, answered.
const confirmDelete = () => window().getByRole("button", { name: "Delete", exact: true }).last().click();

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

// The editor on the photo, the layers panel shown: a window too narrow for it shows it
// collapsed until its button opens it for the photo.
async function open() {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const row = await window().evaluate(
    (stem) => window.mediaWorkspace.browseImages({ status: "all", limit: 100, sort: "name-asc" }).then((rows) => rows.find((r) => r.stem === stem)),
    LANDSCAPE,
  );
  await openEditorOn(window(), row);
  if (!(await state()).layersPanel.shown) await window().getByTestId("layers-panel-open").click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
  return rendered();
}

// The instance's row open, its elements under it: their ids, top to bottom.
async function elementRows() {
  await expect(instanceRow()).toHaveCount(1);
  if ((await instanceRow().getAttribute("aria-expanded")) !== "true") {
    await instanceRow().getByRole("button", { name: "Expand", exact: true }).click();
  }
  await expect(instanceRow()).toHaveAttribute("aria-expanded", "true");
  const instance = await instanceRow().getAttribute("data-layer-id");
  return panel().locator(`[data-layer-kind="element"][data-layer-parent="${instance}"]`).evaluateAll((rows) => rows.map((row) => row.dataset.layerId));
}

// The artboard's panel, nothing selected.
async function toArtboard() {
  expect(await openTool(window(), "artboard")).toEqual({ mode: "properties", page: null, panel: "artboard" });
}

// The photo in the artboard's panel with `template` on, its elements' rows shown.
async function withTemplate(template = "bar-id") {
  await open();
  await toArtboard();
  await step(() => templateCell(template).click());
  await expect.poll(async () => (await state()).artboardLayers.some(({ kind }) => kind === "element")).toBe(true);
  await elementRows();
  return rendered();
}

// `id` selected, the keys the canvas's: no control has them.
async function select(id) {
  await call("selectLayers", [id]);
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  await window().evaluate(() => document.activeElement?.blur());
}

// An element's words made larger in its inspector, a step once it has landed. It stays selected.
async function enlarge(id) {
  await select(id);
  const size = cardPanel("layer").locator('[data-editor-section="Font"] input[type="number"]').first();
  const before = layerOf(await state(), id).fontSize;
  await step(async () => {
    await size.fill(String(Math.round(Number(await size.inputValue()) * 1.5)));
    await size.press("Enter");
  });
  expect(layerOf(await state(), id).fontSize).toBeGreaterThan(before);
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "instance-overrides", layersPanel: "open" });
  await expect(galleryCards(window()).first()).toBeVisible({ timeout: 15_000 });
  expect((await open()).layersPanel.shown, "the layers panel shown").toBe(true);
  await closeEditor(window());
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("reference: with bar-id on, its elements are rows under its instance's", async () => {
  await open();
  await toArtboard();
  await step(() => templateCell("bar-id").click());
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const rows = await elementRows();
  expect(rows).toContain("frame/model");
  // Those the panel's tree has under it, in its order.
  const instance = await instanceRow().getAttribute("data-layer-id");
  expect(rows).toEqual((await call("getLayerTree")).filter(({ kind, parentId }) => kind === "element" && parentId === instance).map(({ id }) => id));
});

test("an element changed has a dot on its row, its instance one open or not, and the templates say how many", async () => {
  await withTemplate();
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  await expect(changedCount()).toHaveCount(0);

  await enlarge("frame/model");
  await expect(rowOf("frame/model").getByTestId("instance-override")).toBeVisible();
  await expect(dots()).toHaveCount(1);
  await expect(instanceRow().getByTestId("instance-overridden")).toBeVisible();
  await toArtboard();
  await expect(changedCount()).toHaveText("Changed 1");
  await instanceRow().getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(instanceRow()).toHaveAttribute("aria-expanded", "false");
  await expect(instanceRow().getByTestId("instance-overridden")).toBeVisible();
});

test("Restore puts an element back as its template has it, one step; undo brings the change back", async () => {
  await withTemplate();
  const template = layerOf(await state(), "frame/model").fontSize;
  await enlarge("frame/model");
  const restore = inspectorOf("frame/model").getByTestId("instance-restore");
  await expect(restore).toBeEnabled();

  await step(() => restore.click());
  expect(layerOf(await state(), "frame/model").fontSize).toBe(template);
  await expect(dots()).toHaveCount(0);
  await expect(restore, "nothing more to restore").toBeDisabled();
  await toArtboard();
  await expect(changedCount()).toHaveCount(0);

  await step(() => call("undo"), -1);
  await expect(rowOf("frame/model").getByTestId("instance-override")).toBeVisible();
  expect(layerOf(await state(), "frame/model").fontSize).toBeGreaterThan(template);
});

test("an element moved is changed, its eye turned off is not; Restore all leaves the eye off", async () => {
  await withTemplate();
  // Moved by an arrow, a step once it is let go of.
  await select("frame/lens");
  const at = await acrossOf("frame/lens");
  await step(() => window().keyboard.press("ArrowRight"));
  expect(await acrossOf("frame/lens")).toBeGreaterThan(at);
  await expect(rowOf("frame/lens").getByTestId("instance-override")).toBeVisible();

  await step(() => rowOf("frame/model").getByTestId("layer-visibility").click());
  await expect(rowOf("frame/model").getByTestId("layer-visibility")).toHaveAttribute("aria-pressed", "true");
  await expect(rowOf("frame/model").getByTestId("instance-override")).toHaveCount(0);
  await expect(dots()).toHaveCount(1);

  await toArtboard();
  await expect(changedCount()).toHaveText("Changed 1");
  await step(() => restoreAll().click());
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  expect(await acrossOf("frame/lens")).toBe(at);
  expect((await frameNow()).overrides).toEqual({ model: { visible: false } });
  await expect(rowOf("frame/model").getByTestId("layer-visibility")).toHaveAttribute("aria-pressed", "true");
});

test("an element deleted is under Removed, and put back from there, one step", async () => {
  await withTemplate();
  await select("frame/lens");
  await step(() => window().keyboard.press("Delete"));
  await expect(rowOf("frame/lens")).toHaveCount(0);
  // Nothing is selected then: the artboard's panel is there.
  await expect(removedMenu()).toHaveText("Removed 1");
  await expect(instanceRow().getByTestId("instance-overridden")).toBeVisible();
  await expect(changedCount(), "deleted is not changed").toHaveCount(0);

  await removedMenu().click();
  await step(() => window().locator('[data-instance-removed="lens"]').click());
  await expect(rowOf("frame/lens")).toHaveCount(1);
  expect(await elementRows()).toContain("frame/lens");
  await expect(removedMenu()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
});

test("Restore all puts back what was changed and deleted, one step", async () => {
  await withTemplate();
  await enlarge("frame/model");
  await enlarge("frame/lens");
  await select("frame/logo");
  await step(() => window().keyboard.press("Delete"));
  await expect(changedCount()).toHaveText("Changed 2");
  await expect(removedMenu()).toHaveText("Removed 1");

  await step(() => restoreAll().click());
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  await expect(changedCount()).toHaveCount(0);
  await expect(removedMenu()).toHaveCount(0);
  await expect(restoreAll()).toHaveCount(0);
  expect(await elementRows()).toEqual(expect.arrayContaining(["frame/model", "frame/lens", "frame/logo"]));
});

test("Detach makes an element a layer of the user's own, one step, that the template never brings back", async () => {
  await withTemplate();
  const { historyIndex: start } = await rendered();
  const before = await call("getDocument");
  const artboard = await panel().getByTestId("artboard-row").getAttribute("data-layer-id");
  await select("frame/model");

  await step(() => inspectorOf("frame/model").getByTestId("instance-detach").click());
  await expect.poll(async () => (await state()).selectedIds).toEqual(["detached-model"]);
  await expect(rowOf("detached-model")).toHaveAttribute("data-layer-parent", artboard);
  await expect(rowOf("detached-model")).toHaveAttribute("aria-selected", "true");
  await expect(rowOf("frame/model")).toHaveCount(0);
  expect(await elementRows()).not.toContain("frame/model");
  // Its inspector is a text's, with no template's row on it.
  await expect(inspectorOf("detached-model").locator('[data-editor-section="Content"] textarea')).toHaveValue("Canon EOS R6 Mark II");
  await expect(cardPanel("layer").getByTestId("instance-detach")).toHaveCount(0);
  const node = (await ownNow()).find(({ id }) => id === "detached-model");
  expect(node).toMatchObject({ type: "text", place: expect.any(Object) });

  // Restore all, with something else to restore: not that one.
  await enlarge("frame/lens");
  await toArtboard();
  await step(() => restoreAll().click());
  await expect(rowOf("frame/model")).toHaveCount(0);
  expect((await frameNow()).detached).toEqual(["model"]);

  // The same template again, after another change: not a second one.
  await enlarge("frame/lens");
  await toArtboard();
  await step(() => templateCell("bar-id").click());
  expect((await state()).artboardLayers.filter(({ element }) => element === "model")).toEqual([]);
  expect((await ownNow()).map(({ id }) => id)).toEqual(["detached-model"]);

  // Another template: the node as it was, and that template's own camera name.
  await step(() => templateCell("bar-full").click());
  expect((await ownNow()).find(({ id }) => id === "detached-model")).toMatchObject({ text: node.text, place: node.place });
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);

  // And back, a step at a time, to before it was detached.
  while ((await state()).historyIndex > start) await step(() => call("undo"), -1);
  expect(await call("getDocument")).toEqual(before);
});

test("on overlay-exif the scrim and the logo on the photo can't be detached, and say why; its words on the photo can", async () => {
  await withTemplate("overlay-exif");
  await select("frame/scrim");
  const scrim = inspectorOf("frame/scrim").getByTestId("instance-detach");
  await expect(scrim).toBeDisabled();
  await expect(scrim).toHaveAttribute("title", "A scrim can’t be detached");
  await select("frame/logo");
  const logo = inspectorOf("frame/logo").getByTestId("instance-detach");
  await expect(logo).toBeDisabled();
  await expect(logo).toHaveAttribute("title", "A logo on the photo can’t be detached");

  const [board] = (await call("getDocument")).artboards;
  await select("frame/exif");
  await step(() => inspectorOf("frame/exif").getByTestId("instance-detach").click());
  await expect.poll(async () => (await state()).selectedIds).toEqual(["detached-exif"]);
  await expect(rowOf("detached-exif")).toHaveAttribute("data-layer-parent", board.driver);
  expect((await state()).attachedLayers).toContain("detached-exif");
  await expect(rowOf("frame/exif")).toHaveCount(0);
});

test("from the keys, Restore all and Detach hand the focus on, not to the page", async () => {
  await withTemplate();
  await enlarge("frame/model");
  await toArtboard();
  await restoreAll().focus();
  await step(() => window().keyboard.press("Enter"));
  await expect(restoreAll()).toHaveCount(0);
  expect(await focusedIn("[data-frame-template]"), "the first template").toBe(true);

  await select("frame/model");
  await inspectorOf("frame/model").getByTestId("instance-detach").focus();
  await step(() => window().keyboard.press("Enter"));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["detached-model"]);
  expect(await focusedIn('[data-layer-inspector="detached-model"]'), "its inspector").toBe(true);
});

// A menu of the card's opened from the keys has them (docs/focus-design.md, rule 1): it is at
// the end of the page, where Tab would take a long way round to it.
test("from the keys, the deleted ones' menu has the focus: the arrows, Home and End through it, Escape and Tab back to its button, and what is put back hands it on", async () => {
  await withTemplate();
  for (const id of ["frame/lens", "frame/model"]) {
    await select(id);
    await step(() => window().keyboard.press("Delete"));
  }
  await expect(removedMenu()).toHaveText("Removed 2");
  const menu = () => window().locator("[data-frame-more-menu]");
  const focusedItem = () => window().evaluate(() => document.activeElement?.getAttribute("data-instance-removed") ?? null);
  const onItsButton = () => window().evaluate(() => document.activeElement?.getAttribute("data-testid") === "instance-removed");

  await removedMenu().focus();
  await window().keyboard.press("Enter");
  await expect(menu()).toBeVisible();
  const items = await menu().locator("[data-instance-removed]").evaluateAll((all) => all.map((el) => el.dataset.instanceRemoved));
  expect(items).toHaveLength(2);
  await expect.poll(focusedItem, "its first item").toBe(items[0]);
  for (const [key, at] of [["ArrowDown", 1], ["ArrowDown", 0], ["ArrowUp", 1], ["Home", 0], ["End", 1]]) {
    await window().keyboard.press(key);
    await expect.poll(focusedItem, key).toBe(items[at]);
  }
  // Escape closes the menu alone.
  await window().keyboard.press("Escape");
  await expect(menu()).toHaveCount(0);
  expect(await call("getEditorOpen")).toBe(true);
  await expect.poll(onItsButton, "after Escape").toBe(true);
  await window().keyboard.press("Enter");
  await expect.poll(focusedItem).toBe(items[0]);
  await window().keyboard.press("Tab");
  await expect(menu()).toHaveCount(0);
  await expect.poll(onItsButton, "after Tab").toBe(true);

  // One put back, one step: the menu's button is still there and has the focus. The last
  // put back: its button is gone, and a template has it.
  await window().keyboard.press("Enter");
  await expect.poll(focusedItem).toBe(items[0]);
  await step(() => window().keyboard.press("Enter"));
  await expect(removedMenu()).toHaveText("Removed 1");
  await expect.poll(onItsButton, "one of two put back").toBe(true);
  await window().keyboard.press("Enter");
  await expect.poll(focusedItem).toBe(items[1]);
  await step(() => window().keyboard.press("Enter"));
  await expect(removedMenu()).toHaveCount(0);
  expect(await elementRows()).toEqual(expect.arrayContaining(["frame/lens", "frame/model"]));
  await expect.poll(() => focusedIn("[data-frame-template]"), "the last put back").toBe(true);
});

// A control that goes with what it did, pressed from the keys, hands the focus on in the
// card, not to the page (rule 1): Clear in the artboard's panel; Change template (the
// template's panel, the template that is on) and that panel's Reset and Clear (the
// artboard's panel, its templates).
test("from the keys, Clear, Change template and the template's panel's Reset and Clear hand the focus on, not to the page", async () => {
  await withTemplate();
  const focusedOn = (selector) => window().evaluate((sel) => !!document.activeElement?.matches(sel), selector);
  const clear = window().locator("[data-frame-templates]").getByRole("button", { name: "Clear", exact: true });
  await clear.focus();
  await step(() => window().keyboard.press("Enter"));
  await expect(clear).toHaveCount(0);
  expect(await frameNow()).toBeUndefined();
  await expect.poll(() => focusedOn("[data-frame-template] > button"), "Clear in the artboard's panel").toBe(true);

  const inInstance = (name) => window().locator('[data-editor-panel="instance"]').getByRole("button", { name, exact: true });
  const artboardTemplate = '[data-editor-panel="artboard"] [data-frame-template] > button';
  await step(() => templateCell("bar-id").click());
  await call("selectLayers", ["frame/model"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await window().getByTestId("instance-switch").focus();
  await window().keyboard.press("Enter");
  await expect.poll(() => panelOf(window())).toBe("instance");
  await expect.poll(() => focusedOn('[data-editor-panel="instance"] [data-frame-template="bar-id"] > button[aria-current="true"]'), "Change template").toBe(true);

  await inInstance("Reset").focus();
  await step(() => window().keyboard.press("Enter"));
  await expect.poll(() => panelOf(window())).toBe("artboard");
  expect(await frameNow()).toBeUndefined();
  await expect.poll(() => focusedOn(artboardTemplate), "Reset").toBe(true);

  await step(() => templateCell("bar-id").click());
  await call("selectLayers", [(await frameNow()).id]);
  await expect.poll(() => panelOf(window())).toBe("instance");
  await inInstance("Clear").focus();
  await step(() => window().keyboard.press("Enter"));
  await expect.poll(() => panelOf(window())).toBe("artboard");
  expect(await frameNow()).toBeUndefined();
  await expect.poll(() => focusedOn(artboardTemplate), "Clear in the template's panel").toBe(true);
});

test("the template that is on is marked, and no other; Clear is there only while one is on", async () => {
  await open();
  await toArtboard();
  const marked = window().locator("[data-frame-template] > button[aria-current]");
  const clear = window().locator("[data-frame-templates]").getByRole("button", { name: "Clear", exact: true });
  await expect(marked).toHaveCount(0);
  await expect(clear).toHaveCount(0);

  await step(() => templateCell("bar-id").click());
  await expect(templateCell("bar-id")).toHaveAttribute("aria-current", "true");
  await expect(marked).toHaveCount(1);
  await step(() => templateCell("bar-full").click());
  await expect(templateCell("bar-full")).toHaveAttribute("aria-current", "true");
  await expect(marked).toHaveCount(1);

  await step(() => clear.click());
  expect((await state()).artboardLayers.some(({ element }) => element)).toBe(false);
  await expect(marked).toHaveCount(0);
  await expect(clear).toHaveCount(0);
});

test("the artboard's panel is the templates, the artboard, the camera under it, what to add; nothing selected, no inspector", async () => {
  await open();
  await toArtboard();
  await step(() => templateCell("bar-id").click());
  expect((await state()).selectedIds).toEqual([]);
  // No text of the template's stands in for nothing selected.
  expect(await sectionsShown()).toEqual(["Templates", "Artboard", "Add to the frame"]);
  await expect(window().locator("[data-layer-inspector]")).toHaveCount(0);

  // One of its texts selected: its inspector in their place.
  await call("selectLayers", ["frame/model"]);
  await expect(inspectorOf("frame/model").locator('[data-editor-section="Content"] textarea')).toHaveValue("Canon EOS R6 Mark II");
  await expect(cardPanel("artboard")).toHaveCount(0);
  await expect(window().locator("[data-frame-templates], [data-frame-canvas]")).toHaveCount(0);

  // A camera: its section under the artboard's.
  await toArtboard();
  await expect(window().locator('[data-frame-template="camera-screen"] img')).toBeVisible({ timeout: 15_000 });
  await step(() => templateCell("camera-screen").click());
  await expect(window().locator("[data-frame-mockup-controls]")).toBeVisible({ timeout: 15_000 });
  expect(await sectionsShown()).toEqual(["Templates", "Artboard", "Camera", "Add to the frame"]);
});

test("a template of mine is renamed, duplicated and deleted from its ⋯, always shown", async () => {
  await open();
  await toArtboard();
  await step(() => templateCell("bar-id").click());
  await window().locator("[data-save-frame-template]").click();
  const name = window().locator("[data-frame-template-name] input");
  await name.fill("Mine");
  await name.press("Enter");
  await expect.poll(async () => (await templatesOfMine()).length).toBe(1);
  const [mine] = await templatesOfMine();
  const more = window().locator(`[data-frame-template-more="${mine.id}"]`);
  await expect(more).toBeVisible();

  await more.click();
  await menuItem("Rename").click();
  await name.fill("Mine, renamed");
  await name.press("Enter");
  await expect.poll(async () => (await templatesOfMine()).map((tpl) => [tpl.id, tpl.name])).toEqual([[mine.id, "Mine, renamed"]]);
  await expect(window().locator(`[data-frame-template="${mine.id}"]`)).toContainText("Mine, renamed");

  await more.click();
  await menuItem("Duplicate").click();
  await expect.poll(async () => (await templatesOfMine()).map((tpl) => tpl.name).sort()).toEqual(["Mine, renamed", "Mine, renamed copy"]);
  const copy = (await templatesOfMine()).find((tpl) => tpl.id !== mine.id);
  await expect(window().locator(`[data-frame-template="${copy.id}"]`)).toContainText("Mine, renamed copy");

  for (const { id } of [mine, copy]) {
    await window().locator(`[data-frame-template-more="${id}"]`).click();
    await menuItem("Delete").click();
    await confirmDelete();
    await expect(window().locator(`[data-frame-template="${id}"]`)).toHaveCount(0);
  }
  expect(await templatesOfMine()).toEqual([]);
});

test("a logo of mine is renamed and deleted from its ⋯; a camera logo's delete is always shown", async () => {
  const camera = await window().evaluate((filePath) => window.mediaWorkspace.importPersonalLogo({ filePath, kind: "camera", brand: "canon" }),
    svgFile("Round.svg", 'viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/>')).then((res) => res.logo);
  await open();
  await toArtboard();
  // Uploaded from the row, as 56 does it: one alone is placed at once, and selected.
  const signature = svgFile("Signature.svg", 'viewBox="0 0 300 100"><path d="M20 70 C60 10 90 90 130 40 S200 80 280 30" stroke="#111" stroke-width="8" fill="none"/>');
  await ctx.app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked }); }, [signature]);
  await window().locator("[data-my-logos] [data-import-my-logo]").click();
  await expect.poll(async () => (await logosOfMine()).filter((logo) => logo.kind === "custom").length).toBe(1);
  const mine = (await logosOfMine()).find((logo) => logo.kind === "custom");
  await expect.poll(() => panelOf(window())).toBe("layer");
  await toArtboard();
  const cell = window().locator(`[data-my-logo="${mine.id}"]`);
  const more = window().locator(`[data-my-logo-more="${mine.id}"]`);
  await expect(more).toBeVisible();

  await more.click();
  await menuItem("Rename").click();
  const name = cell.locator("input");
  await name.fill("Studio");
  await name.press("Enter");
  await expect(cell).toContainText("Studio");
  expect((await logosOfMine()).find((logo) => logo.id === mine.id).name).toBe("Studio");

  await more.click();
  await menuItem("Delete").click();
  await confirmDelete();
  await expect(cell).toHaveCount(0);
  expect((await logosOfMine()).some((logo) => logo.id === mine.id)).toBe(false);

  // The brand's chooser: each camera logo of mine with its delete, the pointer elsewhere.
  await window().locator('[data-camera-logos] [data-change-camera-logo="brand"]').click();
  const remove = window().locator(`[data-logo-picker] [data-delete-logo="${camera.id}"]`);
  await window().mouse.move(0, 0);
  await expect(remove).toBeVisible();
  await remove.click();
  await confirmDelete();
  await expect.poll(async () => (await logosOfMine()).some((logo) => logo.id === camera.id)).toBe(false);
  await expect(remove).toHaveCount(0);
});

test("a row of the template picked: an element's opens its inspector, with Restore and Detach, under the template's header; the instance's the template's panel", async () => {
  await withTemplate();
  const picked = async (id) => {
    await rowOf(id).click();
    await expect(rowOf(id)).toHaveAttribute("aria-selected", "true");
  };
  await picked("frame/model");
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(cardPanel("layer").getByTestId("instance-header")).toBeVisible();
  await expect(inspectorOf("frame/model")).toBeVisible();
  await expect(inspectorOf("frame/model").getByTestId("instance-restore")).toHaveCount(1);
  await expect(inspectorOf("frame/model").getByTestId("instance-detach")).toHaveCount(1);

  const instance = await instanceRow().getAttribute("data-layer-id");
  await picked(instance);
  await expect.poll(() => panelOf(window())).toBe("instance");
  await expect(window().locator("[data-layer-inspector]")).toHaveCount(0);

  await picked("frame/model");
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(cardPanel("layer").getByTestId("instance-header")).toBeVisible();
  await expect(inspectorOf("frame/model")).toBeVisible();
});
