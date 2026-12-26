// The Fill section of a text has a switch, as Stroke, Background and Shadow do (Sketch's
// checkbox, Figma's eye): off, the letters are hollow and their colour is kept for when it is
// on again. Before, only the Ghost preset had hollow letters, by a colour "transparent" that
// nobody could choose, and that the picker showed as #TRANSPARENT and made #NaNNaNNaN of.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, insertText } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { crop, readRaw } = require("./helpers/pixels");

const W = 1600;
const H = 1000;
const RED = "#f55b5b";
let ctx;
let tmp;
let photo;

const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const texts = async () => (await call("getState")).leaves.filter(({ type }) => type === "text");
const section = (label) => page().locator(`[data-editor-section="${label}"]`);
const switchOf = (label) => section(label).getByRole("switch");
const picker = () => page().getByTestId("color-picker-popover");

// A photo with no red pixel and none near black (each channel 40 to 140, or 110), so that both
// are the text's own: red its letters filled, black their stroke.
async function writePhoto(file) {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = Math.round(40 + (y / H) * 100);
      buf[i + 1] = Math.round(60 + (x / W) * 80);
      buf[i + 2] = 110;
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 92 }).toFile(file);
}

function redAndBlack({ data }) {
  let [red, black] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (r > 200 && g < 130 && b < 130) red++;
    if (Math.max(r, g, b) < 30) black++;
  }
  return { red, black };
}

// `doc` with the text `id` in it as an edit from before the switch has it: no fillEnabled.
function asBefore(doc, id, fields) {
  const visit = (node) => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== "object") return node;
    if (node.id === id && node.type === "text") {
      const { fillEnabled, ...rest } = node;
      return { ...rest, ...fields };
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, visit(value)]));
  };
  return visit(doc);
}

let saves = 0;
async function saved() {
  const file = path.join(tmp, `saved-${++saves}.png`);
  await call("saveAs", file);
  return redAndBlack(await readRaw(file));
}

// The red px of the photo on the stage with nothing selected (its handles are not the text's),
// the selection put back after. Of the photo alone: the panel over the stage has red of its own
// (a preset's tile, the fill's swatch).
async function redOnStage(id) {
  await call("selectLayers", []);
  await call("waitForRender");
  await expect.poll(async () => (await call("getLayerCanvas"))?.settled ?? null).toBe(true);
  const viewport = page().locator("[data-editor-viewport]");
  const shot = await readRaw(await captureElement(ctx.app, page(), viewport));
  const box = await viewport.boundingBox();
  const { x, y, width, height } = (await call("getState")).outputRect;
  const k = shot.width / box.width;
  const { red } = redAndBlack(crop(shot, { x: Math.ceil(x * k), y: Math.ceil(y * k), w: Math.floor(width * k), h: Math.floor(height * k) }));
  await call("selectLayers", [id]);
  await expect(switchOf("Fill")).toBeVisible();
  return red;
}

// A step of its own: the edits of one signature are one until none has come for a moment.
async function step(act) {
  const { historyIndex } = await call("getState");
  await act();
  await expect.poll(async () => (await call("getState")).historyIndex).toBe(historyIndex + 1);
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-fill-"));
  photo = path.join(tmp, "photo.jpg");
  await writePhoto(photo);
  // The letters' px are counted: on a stage as wide as it gets.
  ctx = await launchApp({ testName: "text-fill-switch", layersPanel: "collapsed" });
  await page().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => page().evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.beforeEach(() => openEditorOn(page(), photo, "inspect"));

test.afterEach(async () => {
  await expectSoundDocument(page());
  await closeEditor(page());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("the Fill switch makes the letters hollow and keeps their colour, on the stage and in the saved file", async () => {
  await call("addTextLayer", "HOLLOW");
  await expect.poll(async () => (await texts()).length).toBe(1);
  const [{ id }] = await texts();
  await call("selectLayers", [id]);
  await step(async () => {
    await section("Fill").getByTitle("Edit color").click();
    await picker().getByTitle(RED, { exact: true }).click();
  });
  await page().keyboard.press("Escape");
  await expect(picker()).toHaveCount(0);
  await expect(switchOf("Fill")).toBeChecked();
  expect(await redOnStage(id), "filled on the stage").toBeGreaterThan(500);
  expect((await saved()).red, "filled in the file").toBeGreaterThan(5000);

  // Off: no letter filled, its colour kept, the whole text's opacity still there.
  await step(() => switchOf("Fill").click());
  await expect(switchOf("Fill")).not.toBeChecked();
  await expect(section("Fill").getByTitle("Edit color")).toHaveCount(0);
  await expect(section("Fill").getByText("Opacity", { exact: true })).toBeVisible();
  expect((await texts())[0]).toMatchObject({ fillEnabled: false, fillColor: RED });
  expect(await redOnStage(id), "none filled on the stage").toBe(0);
  expect(await saved(), "nothing of it in the file").toEqual({ red: 0, black: 0 });

  // Its stroke on, which had no width: seen at once, the letters still hollow.
  await step(() => switchOf("Stroke").click());
  expect((await texts())[0]).toMatchObject({ strokeEnabled: true });
  expect((await texts())[0].strokeWidth).toBeGreaterThan(0);
  expect(await redOnStage(id), "outlined, none filled").toBe(0);
  const outlined = await saved();
  expect(outlined.red).toBe(0);
  expect(outlined.black, "the outline in the file").toBeGreaterThan(1000);

  // On again: the colour it had. And each of these was a step.
  await step(() => switchOf("Fill").click());
  expect((await texts())[0]).toMatchObject({ fillEnabled: true, fillColor: RED });
  expect(await redOnStage(id), "filled again").toBeGreaterThan(500);
  expect((await saved()).red, "filled again in the file").toBeGreaterThan(5000);
  await call("undo");
  await expect.poll(async () => (await texts())[0].fillEnabled).toBe(false);
});

test("a gradient's fill goes off and on too, and a shadow is then the outline's alone, on the stage as in the file", async () => {
  await call("addTextLayer", "HOLLOW");
  await expect.poll(async () => (await texts()).length).toBe(1);
  const [{ id }] = await texts();
  await call("selectLayers", [id]);
  // 2049: letters of an orange to red gradient, and no stroke.
  await step(() => page().locator("button").filter({ has: page().locator("span", { hasText: /^2049$/ }) }).click());
  await expect(switchOf("Fill")).toBeChecked();
  expect(await redOnStage(id), "filled on the stage").toBeGreaterThan(200);
  expect((await saved()).red, "filled in the file").toBeGreaterThan(1000);
  await step(() => switchOf("Fill").click());
  expect(await redOnStage(id), "none filled on the stage").toBe(0);
  expect(await saved(), "none in the file").toEqual({ red: 0, black: 0 });
  await step(() => switchOf("Fill").click());
  expect(await redOnStage(id), "filled again").toBeGreaterThan(200);
  // Riso: near white letters and a red shadow of theirs, no stroke. With the fill off nothing is
  // drawn, so nothing casts one. (The shadow, 5 px of 1920 to the side, shows 213 red px in a
  // window of 1024 x 684 at dpr 1, 304 with the layers panel open at dpr 2.)
  await step(() => page().locator("button").filter({ has: page().locator("span", { hasText: /^Riso$/ }) }).click());
  expect(await redOnStage(id), "Riso").toBeGreaterThan(100);
  await step(() => switchOf("Fill").click());
  expect([await redOnStage(id), (await saved()).red], "neither letters nor a shadow, stage and file").toEqual([0, 0]);
});

test("Ghost is a text with its fill off; turned on it is white, and the picker gives it real colours", async () => {
  await insertText(page(), "GHOST");
  await expect.poll(async () => (await texts()).map(({ fillEnabled }) => fillEnabled !== false)).toEqual([true]);
  await step(() => page().locator("button").filter({ has: page().locator("span", { hasText: /^Ghost$/ }) }).click());
  expect(await texts()).toHaveLength(1);
  await expect(switchOf("Fill")).not.toBeChecked();
  await expect(switchOf("Stroke")).toBeChecked();

  await step(() => switchOf("Fill").click());
  expect((await texts())[0].fillColor).toBe("#ffffff");
  await section("Fill").getByTitle("Edit color").click();
  const hex = picker().locator("input:not([type=number])").first();
  await expect(hex).toHaveValue("FFFFFF");
  await picker().getByTitle(RED, { exact: true }).click();
  await expect(hex).toHaveValue("F55B5B");
  const hue = await picker().getByTestId("color-picker-hue-slider").boundingBox();
  await page().mouse.click(hue.x + hue.width / 2, hue.y + hue.height / 2);
  await expect.poll(async () => (await texts())[0].fillColor).toMatch(/^#5b(f[0-9a-f])(f[0-9a-f])$/);
  await page().keyboard.press("Escape");
  await expect(picker()).toHaveCount(0);
});

test("a text saved with the colour \"transparent\" has its fill off, and a short hex is read as its colour", async () => {
  await call("addTextLayer", "OLD");
  await expect.poll(async () => (await texts()).length).toBe(1);
  const [{ id }] = await texts();
  await call("waitForRender");
  await call("loadDocument", asBefore(await call("getDocument"), id, { fillColor: "transparent", strokeEnabled: true, strokeWidth: 3, strokeColor: "#fff" }));
  await call("waitForRender");
  await call("selectLayers", [id]);
  await expect(switchOf("Fill")).not.toBeChecked();
  await step(() => switchOf("Fill").click());
  expect((await texts())[0]).toMatchObject({ fillEnabled: true, fillColor: "#ffffff" });

  // Its stroke's colour in the picker, and the hue moved: a colour still, where it was #NaNNaNNaN.
  await section("Stroke").getByTitle("Edit color").click();
  const hex = picker().locator("input:not([type=number])").first();
  await expect(hex).toHaveValue("FFFFFF");
  const hue = await picker().getByTestId("color-picker-hue-slider").boundingBox();
  await page().mouse.click(hue.x + hue.width / 2, hue.y + hue.height / 2);
  await expect(hex).toHaveValue("FFFFFF");
  await page().keyboard.press("Escape");
  await expect(picker()).toHaveCount(0);
  expect(JSON.stringify(await call("getDocument"))).not.toMatch(/#nan/i);
});
