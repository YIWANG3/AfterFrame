// A template's instance as U2 makes it (docs/edit-document.md 3.9, 7.4, 8.2, 8.6 and
// section 11's U2): which template is on, what of its elements was changed, putting them
// back and taking one out of the template. On the catalog's Canon photo (54's), opened by
// its browse row so that its EXIF is there for the template's lines, with bar-id on. The
// layers panel is open throughout: CI collapses it, and a row that is not drawn cannot be
// clicked.
//
// For now the reference the rest starts from: with bar-id on, its elements are rows under
// its instance's.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument, galleryCards } = require("./helpers/app");

const LANDSCAPE = "0Y1A6707-9"; // Canon EOS R6m2 (frame text: "Canon EOS R6 Mark II"), 2400 × 1600

let ctx;

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const panel = () => window().getByTestId("layers-panel");
const instanceRow = () => panel().locator('[data-layer-kind="instance"]');
const templateCell = (id) => window().locator(`[data-frame-template="${id}"] > button`);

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
