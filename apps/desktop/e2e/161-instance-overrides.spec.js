// A template's instance (docs/edit-document.md 3.9, 7.4, 8.2, 8.6): which template is on, what
// of its elements was changed, putting them back and taking one out of the template. On the
// catalog's Canon photo (54's), opened by its browse row so that its EXIF is there for the
// template's lines, with bar-id on. The layers panel is open throughout: CI collapses it, and a
// row that is not drawn cannot be clicked.
//
// The reference the rest starts from: with bar-id on, its elements are rows under its
// instance's. What of them is changed: a dot on its row and on its instance's, open or not;
// restored one at a time from its inspector, a deleted one by what adds it in the frame's
// panel, or all at once from that panel's "⋯", there only while there is something to put
// back, each one step; detached, a layer of the user's own that the template never brings back.
// The frame's panel: the template that is on marked, else None, its sections in 8.6's order, no
// panel for nothing selected, and the "⋯" of a template or a logo of mine, and a camera logo's
// delete, always there. Which panel a row of the template opens: an element's its inspector,
// Restore and Detach on it, with a way back to the frame; the instance's the frame's.
// From the keys, the frame's "⋯" has them, and a control that goes with what it did hands the
// focus on in the card.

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
const sectionsShown = () => cardPanel("frame").locator("[data-editor-section]").evaluateAll((all) => all.map((el) => el.dataset.editorSection));
const templatesOfMine = () => window().evaluate(() => window.mediaWorkspace.listFrameTemplates());
const logosOfMine = () => window().evaluate(() => window.mediaWorkspace.listPersonalLogos()).then((res) => res.logos);
const menuItem = (name) => window().getByRole("menuitem", { name, exact: true });
const rowOf = (id) => panel().locator(`[data-layer-row="${id}"]`);
const dots = () => panel().getByTestId("instance-override");
// The frame's "⋯", where all of the template is put back, and the menu it opens.
const frameMore = () => cardPanel("frame").getByTestId("frame-more");
const moreMenu = () => window().locator("[data-frame-more-menu]");
const restoreAll = () => moreMenu().getByTestId("instance-restore-all");
// Under Info, what is not in the frame, by what it says of the photo: one deleted of the
// template comes back by it.
const chip = (token) => cardPanel("frame").locator(`[data-token-menu] [data-token="${token}"]`);
const infoRow = (id) => cardPanel("frame").locator(`[data-frame-info-row="${id}"]`);
const none = () => cardPanel("frame").locator("[data-frame-none] > button");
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
const focusedTestId = () => window().evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);
const focusedOn = (selector) => window().evaluate((sel) => !!document.activeElement?.matches(sel), selector);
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

// The frame's panel, the template's instance selected, or with none on what is to be one.
async function toFrame() {
  expect(await openTool(window(), "frame")).toEqual({ mode: "properties", page: null, panel: "frame" });
}

// Whether the frame's "⋯" offers to put all of the template back.
async function offersRestoreAll() {
  await frameMore().click();
  await expect(moreMenu()).toBeVisible();
  const isOffered = (await restoreAll().count()) === 1;
  await window().keyboard.press("Escape");
  await expect(moreMenu()).toHaveCount(0);
  return isOffered;
}
async function putAllBack() {
  await frameMore().click();
  await restoreAll().click();
}

// The photo in the frame's panel with `template` on, its elements' rows shown.
async function withTemplate(template = "bar-id") {
  await open();
  await toFrame();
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
  await toFrame();
  await step(() => templateCell("bar-id").click());
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const rows = await elementRows();
  expect(rows).toContain("frame/model");
  // Those the panel's tree has under it, in its order.
  const instance = await instanceRow().getAttribute("data-layer-id");
  expect(rows).toEqual((await call("getLayerTree")).filter(({ kind, parentId }) => kind === "element" && parentId === instance).map(({ id }) => id));
});

test("an element changed has a dot on its row, its instance one open or not, and the frame's ⋯ offers to put the template back", async () => {
  await withTemplate();
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  expect(await offersRestoreAll()).toBe(false);

  await enlarge("frame/model");
  await expect(rowOf("frame/model").getByTestId("instance-override")).toBeVisible();
  await expect(dots()).toHaveCount(1);
  await expect(instanceRow().getByTestId("instance-overridden")).toBeVisible();
  await toFrame();
  expect(await offersRestoreAll()).toBe(true);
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
  await toFrame();
  expect(await offersRestoreAll()).toBe(false);

  await step(() => call("undo"), -1);
  await expect(rowOf("frame/model").getByTestId("instance-override")).toBeVisible();
  expect(layerOf(await state(), "frame/model").fontSize).toBeGreaterThan(template);
});

test("an element moved is changed, its eye turned off is not; Reset to the Template leaves the eye off", async () => {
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

  await toFrame();
  await step(putAllBack);
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  expect(await acrossOf("frame/lens")).toBe(at);
  expect((await frameNow()).overrides).toEqual({ model: { visible: false } });
  await expect(rowOf("frame/model").getByTestId("layer-visibility")).toHaveAttribute("aria-pressed", "true");
  expect(await offersRestoreAll(), "a hidden one is not changed").toBe(false);
});

test("an element deleted is out of the frame's panel, and put back by what adds it there, one step: the lens by its name, the camera's logo by its picture", async () => {
  await withTemplate();
  await expect(infoRow("frame/lens")).toBeVisible();
  await expect(chip("lens_model")).toHaveCount(0);
  await select("frame/lens");
  await step(() => window().keyboard.press("Delete"));
  await expect(rowOf("frame/lens")).toHaveCount(0);
  // Nothing is selected then, and there is no panel.
  expect(await state()).toMatchObject({ selectedIds: [], panel: null });
  await expect(instanceRow().getByTestId("instance-overridden")).toBeVisible();
  await expect(dots(), "deleted is not changed").toHaveCount(0);

  await toFrame();
  await expect(infoRow("frame/lens")).toHaveCount(0);
  expect(await offersRestoreAll()).toBe(true);
  await step(() => chip("lens_model").click());
  await expect(rowOf("frame/lens")).toHaveCount(1);
  expect(await elementRows()).toContain("frame/lens");
  await expect(infoRow("frame/lens")).toBeVisible();
  await expect(chip("lens_model")).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  expect(await offersRestoreAll()).toBe(false);

  // Canon has one mark, and the template's is that.
  const mark = cardPanel("frame").locator('[data-camera-logos] [data-place-camera-logo="brand"]');
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await infoRow("frame/logo").locator('[data-frame-info-remove="frame/logo"]').focus();
  await step(() => window().keyboard.press("Enter"));
  await expect(rowOf("frame/logo")).toHaveCount(0);
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  await step(() => mark.click());
  await expect(rowOf("frame/logo")).toHaveCount(1);
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  expect(await ownNow(), "no logo of the user's own").toEqual([]);
  expect(await offersRestoreAll(), "the template's again").toBe(false);
});

test("Reset to the Template puts back what was changed and deleted, one step", async () => {
  await withTemplate();
  await enlarge("frame/model");
  await enlarge("frame/lens");
  await select("frame/logo");
  await step(() => window().keyboard.press("Delete"));
  await expect(dots()).toHaveCount(2);
  await expect(rowOf("frame/logo")).toHaveCount(0);

  await toFrame();
  await step(putAllBack);
  await expect(dots()).toHaveCount(0);
  await expect(instanceRow().getByTestId("instance-overridden")).toHaveCount(0);
  await expect(infoRow("frame/logo")).toBeVisible();
  expect(await offersRestoreAll()).toBe(false);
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

  // All of it put back, with something else to put back: not that one.
  await enlarge("frame/lens");
  await toFrame();
  await step(putAllBack);
  await expect(rowOf("frame/model")).toHaveCount(0);
  expect((await frameNow()).detached).toEqual(["model"]);

  // The same template again, after another change: not a second one.
  await enlarge("frame/lens");
  await toFrame();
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

test("from the keys, Reset to the Template gives the focus back to the ⋯ and Detach hands it on, not to the page", async () => {
  await withTemplate();
  await enlarge("frame/model");
  await toFrame();
  await frameMore().focus();
  await window().keyboard.press("Enter");
  await expect(moreMenu()).toBeVisible();
  await window().keyboard.press("ArrowDown");
  await expect(restoreAll()).toBeFocused();
  await step(() => window().keyboard.press("Enter"));
  await expect(dots()).toHaveCount(0);
  await expect(moreMenu()).toHaveCount(0);
  expect(await focusedTestId(), "its button").toBe("frame-more");

  await select("frame/model");
  await inspectorOf("frame/model").getByTestId("instance-detach").focus();
  await step(() => window().keyboard.press("Enter"));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["detached-model"]);
  expect(await focusedIn('[data-layer-inspector="detached-model"]'), "its inspector").toBe(true);
});

// A menu of the card's opened from the keys has them (docs/focus-design.md, rule 1): it is at
// the end of the page, where Tab would take a long way round to it.
test("from the keys, the frame's ⋯ has the focus: the arrows, Home and End through it, Escape and Tab back to its button; a deleted one put back by its chip hands the focus on", async () => {
  await withTemplate();
  for (const id of ["frame/lens", "frame/model"]) {
    await select(id);
    await step(() => window().keyboard.press("Delete"));
  }
  await toFrame();
  const focusedItem = () => window().evaluate(() => document.activeElement?.getAttribute("data-menu-item") ?? null);

  await frameMore().focus();
  await window().keyboard.press("Enter");
  await expect(moreMenu()).toBeVisible();
  const items = await moreMenu().getByRole("menuitem").evaluateAll((all) => all.map((el) => el.dataset.menuItem));
  expect(items).toEqual(["save", "restore", "detach"]);
  await expect.poll(focusedItem, "its first item").toBe("save");
  for (const [key, item] of [
    ["ArrowDown", "restore"], ["ArrowDown", "detach"], ["ArrowDown", "save"], ["ArrowUp", "detach"], ["Home", "save"], ["End", "detach"],
  ]) {
    await window().keyboard.press(key);
    await expect.poll(focusedItem, key).toBe(item);
  }
  // Escape closes the menu alone.
  await window().keyboard.press("Escape");
  await expect(moreMenu()).toHaveCount(0);
  expect(await call("getEditorOpen")).toBe(true);
  expect(await panelOf(window())).toBe("frame");
  await expect.poll(focusedTestId, "after Escape").toBe("frame-more");
  await window().keyboard.press("Enter");
  await expect.poll(focusedItem).toBe("save");
  await window().keyboard.press("Tab");
  await expect(moreMenu()).toHaveCount(0);
  await expect.poll(focusedTestId, "after Tab").toBe("frame-more");

  // One put back, one step: its chip is gone, and the template that is on has the focus.
  for (const [token, id] of [["lens_model", "frame/lens"], ["camera_model", "frame/model"]]) {
    await chip(token).focus();
    await step(() => window().keyboard.press("Enter"));
    await expect(chip(token)).toHaveCount(0);
    await expect(rowOf(id)).toHaveCount(1);
    await expect.poll(() => focusedOn('[data-frame-template="bar-id"] > button[aria-current="true"]'), `${token} put back`).toBe(true);
  }
});

// A control that goes with what it did, pressed from the keys, hands the focus on in the card,
// not to the page (rule 1): the way back from an element to the frame's panel, to the template
// that is on. None and the panel's Reset are there still, and so is the panel.
test("from the keys, None and the frame's Reset take the template off and keep the focus, and an element's way back to the frame hands it on", async () => {
  await withTemplate();
  const reset = () => cardPanel("frame").getByTestId("panel-reset");
  await none().focus();
  await step(() => window().keyboard.press("Enter"));
  expect(await frameNow()).toBeUndefined();
  expect(await panelOf(window())).toBe("frame");
  await expect.poll(() => focusedOn("[data-frame-none] > button"), "None").toBe(true);

  await step(() => templateCell("bar-id").click());
  await call("selectLayers", ["frame/model"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await window().getByTestId("panel-parent").focus();
  await window().keyboard.press("Enter");
  await expect.poll(() => panelOf(window())).toBe("frame");
  await expect.poll(() => focusedOn('[data-editor-panel="frame"] [data-frame-template="bar-id"] > button[aria-current="true"]'), "Back to Frame").toBe(true);

  await reset().focus();
  await step(() => window().keyboard.press("Enter"));
  expect(await frameNow()).toBeUndefined();
  expect(await panelOf(window())).toBe("frame");
  await expect.poll(focusedTestId, "Reset").toBe("panel-reset");
});

test("the template that is on is marked, and no other; None is while there is none, and takes it off", async () => {
  await open();
  await toFrame();
  const marked = window().locator("[data-frame-template] > button[aria-current]");
  await expect(marked).toHaveCount(0);
  await expect(none()).toHaveAttribute("aria-pressed", "true");

  await step(() => templateCell("bar-id").click());
  await expect(templateCell("bar-id")).toHaveAttribute("aria-current", "true");
  await expect(marked).toHaveCount(1);
  await expect(none()).toHaveAttribute("aria-pressed", "false");
  await step(() => templateCell("bar-full").click());
  await expect(templateCell("bar-full")).toHaveAttribute("aria-current", "true");
  await expect(marked).toHaveCount(1);

  await step(() => none().click());
  expect((await state()).artboardLayers.some(({ element }) => element)).toBe(false);
  await expect(marked).toHaveCount(0);
  await expect(none()).toHaveAttribute("aria-pressed", "true");
  expect(await panelOf(window())).toBe("frame");
});

test("the frame's panel is the templates, what it says of the photo, the camera under it, how the photo lies; an element's inspector in its place; nothing selected, no panel", async () => {
  await open();
  await toFrame();
  await step(() => templateCell("bar-id").click());
  expect((await state()).selectedIds).toEqual(["frame"]);
  expect(await sectionsShown()).toEqual(["Templates", "Info", "Layout"]);
  await expect(window().locator("[data-layer-inspector]")).toHaveCount(0);

  // One of its texts selected: its inspector in their place.
  await call("selectLayers", ["frame/model"]);
  await expect(inspectorOf("frame/model").locator('[data-editor-section="Content"] textarea')).toHaveValue("Canon EOS R6 Mark II");
  await expect(cardPanel("frame")).toHaveCount(0);
  await expect(window().locator("[data-frame-templates], [data-frame-canvas]")).toHaveCount(0);

  // No text of the template's stands in for nothing selected.
  await call("selectLayers", []);
  await expect.poll(() => panelOf(window())).toBeNull();
  await expect(window().locator("[data-editor-panel], [data-layer-inspector]")).toHaveCount(0);

  // A camera: its section after what the frame says.
  await toFrame();
  await expect(window().locator('[data-frame-template="camera-screen"] img')).toBeVisible({ timeout: 15_000 });
  await step(() => templateCell("camera-screen").click());
  await expect(window().locator("[data-frame-mockup-controls]")).toBeVisible({ timeout: 15_000 });
  expect(await sectionsShown()).toEqual(["Templates", "Info", "Camera", "Layout"]);
});

test("a template of mine is renamed, duplicated and deleted from its ⋯, always shown", async () => {
  await open();
  await toFrame();
  await step(() => templateCell("bar-id").click());
  await frameMore().click();
  await moreMenu().locator("[data-save-frame-template]").click();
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
  await toFrame();
  // Uploaded from my logos, as 55 does it: one alone is placed at once, and the panel stays.
  await cardPanel("frame").locator("[data-frame-my-logos]").click();
  const signature = svgFile("Signature.svg", 'viewBox="0 0 300 100"><path d="M20 70 C60 10 90 90 130 40 S200 80 280 30" stroke="#111" stroke-width="8" fill="none"/>');
  await ctx.app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked }); }, [signature]);
  await window().locator("[data-my-logos] [data-import-my-logo]").click();
  await expect.poll(async () => (await logosOfMine()).filter((logo) => logo.kind === "custom").length).toBe(1);
  const mine = (await logosOfMine()).find((logo) => logo.kind === "custom");
  await expect.poll(async () => (await ownNow()).map(({ type }) => type)).toEqual(["image"]);
  expect(await state()).toMatchObject({ panel: "frame", selectedIds: ["frame"] });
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

test("a row of the template picked: an element's opens its inspector, with Restore and Detach and the way back to the frame; the instance's the frame's panel", async () => {
  await withTemplate();
  const picked = async (id) => {
    await rowOf(id).click();
    await expect(rowOf(id)).toHaveAttribute("aria-selected", "true");
  };
  const back = () => cardPanel("layer").getByRole("button", { name: "Back to Frame", exact: true });
  await picked("frame/model");
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(back()).toBeVisible();
  await expect(inspectorOf("frame/model")).toBeVisible();
  await expect(inspectorOf("frame/model").getByTestId("instance-restore")).toHaveCount(1);
  await expect(inspectorOf("frame/model").getByTestId("instance-detach")).toHaveCount(1);

  const instance = await instanceRow().getAttribute("data-layer-id");
  await picked(instance);
  await expect.poll(() => panelOf(window())).toBe("frame");
  await expect(window().locator("[data-layer-inspector]")).toHaveCount(0);

  await picked("frame/model");
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(back()).toBeVisible();
  await expect(inspectorOf("frame/model")).toBeVisible();
});
