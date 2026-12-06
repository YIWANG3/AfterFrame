// The editor's right card as U2 makes it (docs/edit-document.md 8.1, 8.3, 8.6 and section
// 11's U2): the artboard's section, the size it is exported at, the header's size, and
// which panel a row of the layers panel opens. On a photo made here, 3000 × 2000, red on
// its left half and blue on its right, without EXIF: the app's own fixture is smaller
// than any export size. The layers panel is open throughout: CI collapses it, and a row
// that is not drawn cannot be clicked.
//
// For now the reference the rest starts from: a row clicked in the crop tool is selected
// and the crop tool stays; the header says the photo's size.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, panelOf, closeEditor, expectSoundDocument } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [3000, 2000];
const RED = { r: 255, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };

let ctx;
let tmp;
let photo;

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const rowOf = (id) => window().locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
const header = () => window().locator(".editor-header-title");

async function rendered() {
  await call("waitForRender");
  return state();
}

// The editor on the photo, the layers panel shown: a window too narrow for it shows it
// collapsed until its button opens it for the photo.
async function open() {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item);
  if (!(await state()).layersPanel.shown) await window().getByTestId("layers-panel-open").click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
  return rendered();
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-artboard-inspector-")));
  photo = path.join(tmp, "u2-wide.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: BLUE } })
    .composite([{ input: { create: { width: W / 2, height: H, channels: 3, background: RED } }, left: 0, top: 0 }])
    .jpeg({ quality: 95 })
    .toFile(photo);
  ctx = await launchApp({ testName: "artboard-inspector", layersPanel: "open" });
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 15_000 },
  ).toBeTruthy();
  expect((await open()).layersPanel.shown, "the layers panel shown").toBe(true);
  await closeEditor(window());
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("reference: a row clicked in the crop tool is selected and the crop tool stays; the header says the photo's size", async () => {
  await open();
  expect(await openTool(window(), "crop")).toEqual({ tool: "crop", panel: "crop" });
  await expect(header()).toContainText(/3000 × 2000/);
  await rowOf("photo").click();
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  expect(await state()).toMatchObject({ tool: "crop", selectedIds: ["photo"] });
  expect(await panelOf(window())).toBe("crop");
  await expect(window().locator('[data-editor-panel="crop"]')).toBeVisible();
});
