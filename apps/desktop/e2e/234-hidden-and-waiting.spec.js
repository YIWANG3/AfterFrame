// A layer the user hid still has its inspector (docs/edit-document.md, 8.11), and what is
// written there stays.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");

// A camera, for the template's line.
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

let ctx;
let tmp;
let photo; // its row in the catalog, with its EXIF

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const rowOf = (id) => window().getByTestId("layers-panel").locator(`[data-layer-row="${id}"]`);
const eye = (id) => rowOf(id).getByTestId("layer-visibility");
const onStage = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`);

// What is attached to the photo of this id, as the edit's document has it.
async function attached(id) {
  const [board] = (await call("getDocument")).artboards;
  const { children } = board.children.find((node) => node.id === board.driver);
  return children.find((node) => node.id === id) ?? null;
}

// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const { historyIndex } = await state();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + count);
}

// The photo in the editor with `template` on, and its element `id` selected.
async function withElement(template, id) {
  await openEditorOn(window(), photo, "artboard");
  await step(() => call("applyFramePreset", template));
  await expect(onStage(id)).toHaveCount(1);
  await call("selectLayers", [id]);
}

test.beforeAll(async () => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-hidden-")));
  const file = path.join(tmp, "photo.jpg");
  await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: 90, g: 96, b: 104 } } })
    .withExif(CANON).jpeg({ quality: 92 }).toFile(file);
  ctx = await launchApp({ testName: "hidden-and-waiting", layersPanel: "open" });
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => {
    photo = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    return photo?.image_metadata?.camera_model;
  }, { timeout: 20_000 }).toBe("Canon EOS R6m2");
});

test.afterEach(async () => {
  if (!(await call("getEditorOpen"))) return;
  await expectSoundDocument(window());
  await closeEditor(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// Hidden, a text that says what the photo's data are was read as those again, over the words
// typed for it.
test("words typed for a hidden text on the photo stay, though it was of the photo's data", async () => {
  // A template's line over the photo, which is one of the photo's own layers once it is
  // detached, and says the exposure still.
  await withElement("overlay-exif", "frame/exif");
  await step(() => window().locator('[data-layer-inspector="frame/exif"]').getByTestId("instance-detach").click());
  const id = "detached-exif";
  await expect(rowOf(id)).toHaveCount(1);
  const words = window().locator(`[data-layer-inspector="${id}"]`).locator('[data-editor-section="Content"] textarea');
  await expect(words).toHaveValue(/ISO \| 400/);
  const exposure = await words.inputValue();
  expect((await attached(id)).bind, "of the photo's data").toBeTruthy();

  await step(() => eye(id).click());
  await expect(onStage(id)).toHaveCount(0);
  await expect(words).toHaveValue(exposure);
  await step(() => words.fill("My own words"));
  await expect(words).toHaveValue("My own words");
  expect(await attached(id)).toMatchObject({ text: "My own words", bind: null, visible: false });
  await expect(onStage(id), "hidden still").toHaveCount(0);

  await step(() => eye(id).click());
  await expect(onStage(id)).toHaveText("My own words");
  await expect(words).toHaveValue("My own words");
  expect(await attached(id)).toMatchObject({ text: "My own words", bind: null, visible: true });

  // Undone, it says the exposure again.
  await step(() => call("undo"), -1);
  await step(() => call("undo"), -1);
  await expect(words).toHaveValue(exposure);
  expect((await attached(id)).bind).toBeTruthy();
});

// The template is laid out on an artboard with its camera, and the one there is goes round no
// hidden one: a width in the pixels of the first is another in those of the second.
test("the glow of a hidden camera template's text is as wide as any other's", async () => {
  await withElement("camera-screen", "frame/model");
  const instance = window().getByTestId("layers-panel").locator('[data-layer-kind="instance"]').getByTestId("layer-visibility");
  const glow = window().locator('[data-layer-inspector="frame/model"]').locator('[data-editor-section="Glow"]');
  await expect(glow).toHaveCount(1);
  await step(() => instance.click());
  await expect(onStage("frame/model")).toHaveCount(0);

  await step(() => glow.getByRole("switch").click());
  const width = glow.getByRole("spinbutton", { name: "Width" });
  await expect(width).toHaveValue("24");
  await step(() => instance.click());
  await expect(onStage("frame/model")).toHaveCount(1);
  await expect(width).toHaveValue("24");
});
