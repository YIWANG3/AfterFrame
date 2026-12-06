// A template's instance as U2 makes it (docs/edit-document.md 3.9, 7.4, 8.2, 8.6 and
// section 11's U2): which template is on, what of its elements was changed, putting them
// back and taking one out of the template. On the catalog's Canon photo (54's), opened by
// its browse row so that its EXIF is there for the template's lines, with bar-id on. The
// layers panel is open throughout: CI collapses it, and a row that is not drawn cannot be
// clicked.
//
// The reference the rest starts from: with bar-id on, its elements are rows under its
// instance's. The Frame panel around the template: the one that is on marked, Clear only
// then, its sections in 8.6's order, no inspector for nothing selected, and the "⋯" of a
// template or a logo of mine, and a camera logo's delete, always there.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument, galleryCards } = require("./helpers/app");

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
const framePanel = () => window().locator('[data-editor-panel="frame"]');
const sectionsShown = () => framePanel().locator("[data-editor-section]").evaluateAll((all) => all.map((el) => el.dataset.editorSection));
const templatesOfMine = () => window().evaluate(() => window.mediaWorkspace.listFrameTemplates());
const logosOfMine = () => window().evaluate(() => window.mediaWorkspace.listPersonalLogos()).then((res) => res.logos);
const menuItem = (name) => window().getByRole("menuitem", { name, exact: true });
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
  expect(await openTool(window(), "frame")).toEqual({ tool: "frame", panel: "frame" });
  await step(() => templateCell("bar-id").click());
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  const rows = await elementRows();
  expect(rows).toContain("frame/model");
  // Those the panel's tree has under it, in its order.
  const instance = await instanceRow().getAttribute("data-layer-id");
  expect(rows).toEqual((await call("getLayerTree")).filter(({ kind, parentId }) => kind === "element" && parentId === instance).map(({ id }) => id));
});

test("the template that is on is marked, and no other; Clear is there only while one is on", async () => {
  await open();
  await openTool(window(), "frame");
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

test("the Frame panel is the templates, the artboard, the camera under it, what to add; nothing selected, no inspector", async () => {
  await open();
  await openTool(window(), "frame");
  await step(() => templateCell("bar-id").click());
  await call("selectLayers", []);
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  // No text of the template's stands in for nothing selected.
  expect(await sectionsShown()).toEqual(["Templates", "Artboard", "Add to the frame"]);

  // One of its texts selected: its inspector under them.
  await call("selectLayers", ["frame/model"]);
  await expect(framePanel().locator('[data-editor-section="Content"] textarea')).toHaveValue("Canon EOS R6 Mark II");
  expect((await sectionsShown()).slice(0, 4)).toEqual(["Templates", "Artboard", "Add to the frame", "Content"]);

  // A camera: its section under the artboard's.
  await call("selectLayers", []);
  await expect(window().locator('[data-frame-template="camera-screen"] img')).toBeVisible({ timeout: 15_000 });
  await step(() => templateCell("camera-screen").click());
  await expect(window().locator("[data-frame-mockup-controls]")).toBeVisible({ timeout: 15_000 });
  expect(await sectionsShown()).toEqual(["Templates", "Artboard", "Camera", "Add to the frame"]);
});

test("a template of mine is renamed, duplicated and deleted from its ⋯, always shown", async () => {
  await open();
  await openTool(window(), "frame");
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
  await openTool(window(), "frame");
  // Uploaded from the row, as 56 does it: one alone is placed at once.
  const signature = svgFile("Signature.svg", 'viewBox="0 0 300 100"><path d="M20 70 C60 10 90 90 130 40 S200 80 280 30" stroke="#111" stroke-width="8" fill="none"/>');
  await ctx.app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked }); }, [signature]);
  await window().locator("[data-my-logos] [data-import-my-logo]").click();
  await expect.poll(async () => (await logosOfMine()).filter((logo) => logo.kind === "custom").length).toBe(1);
  const mine = (await logosOfMine()).find((logo) => logo.kind === "custom");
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
