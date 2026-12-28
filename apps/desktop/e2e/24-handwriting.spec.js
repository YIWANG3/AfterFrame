// AI handwriting sticker — full chain against the mock provider:
// modal → run-text-image-job (sidecar renders text locally) → luminance matte
// → colorize → sticker layer on the canvas. No network, no API keys. Then its colour
// picked again, which waits for the generation to be read: what is done to the layers
// meanwhile stays. And where it lands, with margins, and how large it is in one.
// It is asked for in the panel of a text, whose place it takes.

const path = require("node:path");
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, expectSoundDocument, openTool, insertText } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { leafOf } = require("./helpers/document");
const { ensureFixture } = require("./fixtures/make-fixture");

const state = (window) => window.evaluate(() => window.__afterframeTest.getState());
const layerCount = (window) => window.evaluate(() => window.__afterframeTest.getState().leaves.length);
const undo = (window) => window.evaluate(() => window.__afterframeTest.undo());
const rendered = (window) => window.evaluate(() => window.__afterframeTest.waitForRender());

const INK = "#f55b5b"; // one of the picker's presets; a sticker starts white

// Of a text just put in, whose own words are nobody's yet: none are in the modal.
async function openHandwriting(window) {
  await insertText(window);
  await window.getByTestId("text-handwriting").click();
  await expect(window.getByTestId("handwriting-text-input")).toHaveValue("");
}

// Through the modal, as a sticker in that text's place. A generation is read once and kept, so
// a test that holds the reading needs a text no other test has. Returns the layer's id.
async function addHandwriting(window, text) {
  const before = (await state(window)).leaves.map((l) => l.id);
  const added = async () => (await state(window)).leaves.filter((l) => !before.includes(l.id));
  await openHandwriting(window);
  await window.getByTestId("handwriting-text-input").fill(text);
  await window.getByTestId("handwriting-generate").click();
  await expect(window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
  await window.getByTestId("handwriting-add").click();
  await expect.poll(async () => (await added()).map(({ type }) => type)).toEqual(["image"]);
  const [{ id }] = await added();
  await expect.poll(async () => (await state(window)).selectedIds).toEqual([id]);
  return id;
}

// Holds the pictures the editor reads of a generation from now on, until released.
// `delivered` counts those that were read and worked on by then: this listener is added
// after the app's, whose promises are done before the next listener is called.
async function holdGenerations(window) {
  await window.evaluate(() => {
    const own = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    const held = [];
    const hold = { waiting: 0, delivered: 0 };
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...own,
      set(value) {
        if (!String(value).includes("handwriting-cache")) return own.set.call(this, value);
        held.push([this, value]);
        hold.waiting = held.length;
        return undefined;
      },
    });
    hold.release = () => {
      Object.defineProperty(HTMLImageElement.prototype, "src", own);
      for (const [image, value] of held) {
        image.addEventListener("load", () => { hold.delivered += 1; });
        image.src = value;
      }
    };
    window.__heldGenerations = hold;
  });
}
const heldGenerations = (window) => window.evaluate(() => {
  const { waiting, delivered } = window.__heldGenerations;
  return { waiting, delivered };
});
async function releaseGenerations(window) {
  await window.evaluate(() => window.__heldGenerations.release());
  await expect.poll(async () => (await heldGenerations(window)).delivered).toBe(1);
}

async function pickInk(window) {
  await window.locator('[data-editor-section="Fill"]').getByTitle("Edit color").click();
  const picker = window.getByTestId("color-picker-popover");
  await picker.getByTitle(INK, { exact: true }).click();
  await window.keyboard.press("Escape"); // it can cover the layers
  await expect(picker).toHaveCount(0);
}

// The colour of a sticker, off the picture the stage draws it from (R5's C4: the layer
// canvas's, getLayerPicture; before it the <img>'s): its most opaque pixel's.
const inkOf = (window, id) => window.evaluate(async (given) => {
  const src = window.__afterframeTest.getLayerPicture(given);
  if (!src) return null;
  const picture = new Image(); // the one on the page can be given another meanwhile
  picture.src = src;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  const context = canvas.getContext("2d");
  context.drawImage(picture, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let at = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > data[at + 3]) at = i;
  const hex = (v) => v.toString(16).padStart(2, "0");
  return `#${hex(data[at])}${hex(data[at + 1])}${hex(data[at + 2])}`;
}, id);

const hitBoxOf = (window, id) => window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();

// How many of the stage's pixels in a layer's hit box are of a colour ("#rrggbb", within 40
// on each channel): the ink the layer canvas drew there.
async function inkOnStage(app, window, id, color) {
  await rendered(window);
  await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled)) ?? true).toBe(true);
  const view = window.locator("[data-editor-viewport='true']");
  const at = await view.boundingBox();
  const hit = await hitBoxOf(window, id);
  const { data, info } = await sharp(await captureElement(app, window, view)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const k = info.width / at.width;
  const want = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  let count = 0;
  for (let y = Math.max(0, Math.floor((hit.y - at.y) * k)); y < Math.min(info.height, Math.ceil((hit.y + hit.height - at.y) * k)); y++) {
    for (let x = Math.max(0, Math.floor((hit.x - at.x) * k)); x < Math.min(info.width, Math.ceil((hit.x + hit.width - at.x) * k)); x++) {
      const i = (y * info.width + x) * info.channels;
      if (want.every((v, c) => Math.abs(data[i + c] - v) <= 40)) count += 1;
    }
  }
  return count;
}

const placeOf = async (window, id) => leafOf(await state(window), id).anchor;

// How large a selected sticker is, wherever that is said: the size field (%), its hit box
// and where the stage draws its picture (css px).
async function sizesOf(window, id) {
  await rendered(window);
  await expect.poll(() => window.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled)).toBe(true);
  const { width: w, height: h } = await hitBoxOf(window, id);
  const drawn = await window.evaluate((given) => window.__afterframeTest.getLayerCanvas().nodes.find((node) => node.id === given).box, id);
  return { field: Number(await sizeField(window).inputValue()), hit: [w, h], drawn: [drawn.width, drawn.height] };
}
const sizeField = (window) => window.locator('[data-editor-section="Transform"] input[type="range"]').first();

// Within a css px, which is what a box's edges on whole px of the screen can leave.
function expectSizes(now, then, what, k = 1) {
  for (const key of ["hit", "drawn"]) {
    for (const [i, side] of ["width", "height"].entries()) {
      expect(Math.abs(now[key][i] - then[key][i] * k), `${what}: the ${key} box's ${side}, ${now[key][i]} for ${then[key][i] * k}`).toBeLessThan(1);
    }
  }
}

// Drags a layer by the middle of it, by a part of the output.
async function dragLayer(window, id, dx, dy) {
  await rendered(window);
  const { displayLayers, outputRect } = await state(window);
  const box = await window.locator("[data-editor-viewport='true']").boundingBox();
  const layer = displayLayers.find((l) => l.id === id);
  const x = box.x + outputRect.x + layer.x * outputRect.width;
  const y = box.y + outputRect.y + layer.y * outputRect.height;
  await window.mouse.move(x, y);
  await window.mouse.down();
  await window.mouse.move(x + dx * outputRect.width, y + dy * outputRect.height, { steps: 12 });
  await window.mouse.up();
  await rendered(window);
}

test.describe("AI handwriting sticker (mock provider)", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "handwriting" }));

    // The modal lists provider instances from aiPreferences; the "mock" type
    // can't be created through the UI, so seed it through the app's own
    // settings IPC (a raw settings.json write races the app's startup writes).
    await window.evaluate(() =>
      window.mediaWorkspace.updateAiPreferences({
        kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" },
      })
    );
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await openTool(window, "none");
  });
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  test("generate via mock → matte → add as sticker layer", async () => {
    await openHandwriting(window);
    const input = window.getByTestId("handwriting-text-input");
    await expect(input).toBeVisible({ timeout: 5_000 });
    await input.fill("让子弹飞");

    // Mock provider needs no key, so Generate must be enabled without any
    // token configured.
    const generate = window.getByTestId("handwriting-generate");
    await expect(generate).toBeEnabled({ timeout: 5_000 });
    await generate.click();

    // The candidate renders as a recolored alpha sticker once the sidecar job
    // finishes (local PIL render — seconds, not minutes).
    await expect(window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });

    // In the place of the text: that is gone, in the same step.
    const step = (await state(window)).historyIndex;
    await window.getByTestId("handwriting-add").click();
    await expect.poll(async () => (await state(window)).leaves.map(({ type }) => type), { timeout: 5_000 }).toEqual(["image"]);

    const s = await state(window);
    expect(s.historyIndex).toBe(step + 1);
    const layer = s.leaves[0];
    expect(layer.picture).toBe("data");
    expect(layer.generation).toMatchObject({ kind: "handwriting", text: "让子弹飞", provider: "mock" });
    expect(layer.natural.w).toBeGreaterThan(0);
    expect(layer.natural.h).toBeGreaterThan(0);
  });

  test("by the keys: closed once it has made something, the focus is on its row again; added, in the sticker's panel; undone, the text is back", async () => {
    const pressOn = async (testId) => {
      await window.getByTestId(testId).focus();
      await window.keyboard.press("Enter");
    };
    const make = async () => {
      await pressOn("text-handwriting");
      await window.getByTestId("handwriting-text-input").focus();
      await window.keyboard.type("by key");
      await pressOn("handwriting-generate");
      await expect(window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
    };
    const types = async () => (await state(window)).leaves.map(({ type }) => type);
    const before = await types();
    await insertText(window);
    await make();
    // Generate was off meanwhile, and has given the focus up.
    expect(await window.evaluate(() => document.activeElement === document.body)).toBe(true);
    await window.keyboard.press("Escape");
    await expect(window.getByTestId("handwriting-text-input")).toHaveCount(0);
    await expect(window.getByTestId("text-handwriting")).toBeFocused();

    await make();
    await pressOn("handwriting-add");
    await expect.poll(types).toEqual([...before, "image"]);
    await expect(window.locator('[data-editor-panel="layer"] :focus')).toHaveCount(1);
    await undo(window);
    await expect.poll(types).toEqual([...before, "text"]);
    await undo(window);
    await expect.poll(types).toEqual(before);
  });

  test("a layer moved while a new colour waits for the generation stays where it was put", async () => {
    const note = await window.evaluate(() => window.__afterframeTest.addTextLayer("Note").id);
    await dragLayer(window, note, -0.3, -0.3); // clear of the sticker, which comes in the middle
    const sticker = await addHandwriting(window, "风起云涌");
    const white = await inkOf(window, sticker);
    const before = { place: await placeOf(window, note), step: (await state(window)).historyIndex };

    await holdGenerations(window);
    await pickInk(window);
    await expect.poll(async () => (await heldGenerations(window)).waiting).toBe(1);
    await dragLayer(window, note, 0.1, 0.05);
    const moved = await placeOf(window, note);
    expect(moved.u - before.place.u).toBeGreaterThan(0.05);
    expect((await state(window)).historyIndex).toBe(before.step + 1);

    await releaseGenerations(window);
    await expect.poll(() => inkOf(window, sticker)).toBe(INK);
    expect(await placeOf(window, note)).toEqual(moved);
    // And the stage draws it so, in its hit box.
    expect(await inkOnStage(app, window, sticker, INK), "its ink on the stage").toBeGreaterThan(50);

    // Two steps: one undo takes back the colour, the next the drag.
    await expect.poll(async () => (await state(window)).historyIndex).toBe(before.step + 2);
    await undo(window);
    await expect.poll(() => inkOf(window, sticker)).toBe(white);
    expect(await inkOnStage(app, window, sticker, INK), "none of that ink on the stage").toBe(0);
    expect(await placeOf(window, note)).toEqual(moved);
    await undo(window);
    await expect.poll(() => placeOf(window, note)).toEqual(before.place);
    expect(await inkOf(window, sticker)).toBe(white);
    await expectSoundDocument(window);
  });

  test("a sticker deleted while a new colour waits for the generation stays deleted", async () => {
    const sticker = await addHandwriting(window, "海阔天空");
    const white = await inkOf(window, sticker);
    const step = (await state(window)).historyIndex;

    await holdGenerations(window);
    await pickInk(window);
    await expect.poll(async () => (await heldGenerations(window)).waiting).toBe(1);
    // Selected and deleted by its key.
    await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), sticker);
    await window.keyboard.press("Delete");
    const ids = async () => (await state(window)).leaves.map((l) => l.id);
    await expect.poll(ids).not.toContain(sticker);

    await releaseGenerations(window);
    await rendered(window);
    expect(await ids()).not.toContain(sticker);

    // The deletion is the last step. A colour still waiting to become one would be
    // ended by the undo, and undone in its place.
    expect((await state(window)).historyIndex).toBe(step + 1);
    await undo(window);
    await expect.poll(ids).toContain(sticker);
    expect((await state(window)).historyIndex).toBe(step);
    expect(await inkOf(window, sticker)).toBe(white);
    await expectSoundDocument(window);
  });

  test("with a margin below the photo it lands in the middle of the photo, as a new text does", async () => {
    await window.evaluate(() => window.__afterframeTest.setPad({ bottom: 0.3 }));
    await expect.poll(async () => (await state(window)).board.size.pad.bottom).toBe(0.3);
    const sticker = await addHandwriting(window, "星垂平野");
    const before = await layerCount(window);
    await insertText(window);
    await expect.poll(() => layerCount(window)).toBe(before + 1);
    await rendered(window);
    const { leaves: layers, displayLayers } = await state(window);
    const { id: text } = layers.at(-1);
    const shown = (id) => displayLayers.find((l) => l.id === id);
    // The photo is the upper 1 / 1.3 of the output: its short edge is its height.
    for (const id of [sticker, text]) {
      expect(shown(id).x).toBeCloseTo(0.5, 9);
      expect(shown(id).y).toBeCloseTo(0.5 / 1.3, 9);
    }
    await expectSoundDocument(window);
  });

  // Issue 615's M3. One character's ink is about as wide as high, the picture it was
  // generated as three times as wide: laid out by its ink until that was read, and by that
  // from then on, it grew as it was dropped here, from 8 % to 68 %.
  test("dropped into the margin it stays as large as it was, there and back", async () => {
    const id = await addHandwriting(window, "永");
    await sizeField(window).fill("8");
    await expect.poll(async () => leafOf(await state(window), id).scale).toBeCloseTo(0.08, 9);
    const { natural: { w: naturalWidth, h: naturalHeight } } = (await state(window)).leaves.find((l) => l.id === id);
    expect(naturalWidth / naturalHeight, "one character's ink").toBeLessThan(1.5);
    const onPhoto = await sizesOf(window, id);
    expect(onPhoto.field).toBe(8);
    expect(onPhoto.hit[0] / onPhoto.hit[1], "the hit box is the ink's shape").toBeCloseTo(naturalWidth / naturalHeight, 1);

    // The first thing in a margin: until now nothing was laid out that has a picture. What
    // the layout reads is waited for (waitForRender), and what the stage draws meanwhile
    // is traced: each compose's size of it.
    expect((await state(window)).artboardLayers).toEqual([]);
    const { sizes } = await window.evaluate(() => window.__afterframeTest.traceLayerCanvas(true));
    await dragLayer(window, id, 0, 0.5); // from the photo's middle to the margin's
    expect((await state(window)).artboardLayers).toMatchObject([{ id, kind: "own" }]);
    const dropped = await sizesOf(window, id);
    const composes = await window.evaluate(() => window.__afterframeTest.traceLayerCanvas(false));
    expect(dropped.field, "the size field once it is dropped").toBe(8);
    expectSizes(dropped, onPhoto, "once it is dropped");
    expect(composes.length).toBeGreaterThan(0);
    for (const compose of composes) expect(compose.sizes[id], "its size in every picture the stage drew").toBeCloseTo(sizes[id], 6);

    // Resized by its corner it is larger by as much everywhere, and as before undone.
    const step = (await state(window)).historyIndex;
    const corner = await window.locator(`[data-editor-layer-wrapper="${id}"] [data-selection-handle="resize"]`).last().boundingBox();
    const [x, y] = [corner.x + corner.width / 2, corner.y + corner.height / 2];
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x + 12, y + 12, { steps: 6 });
    await window.mouse.up();
    await expect.poll(async () => (await state(window)).historyIndex).toBe(step + 1);
    // The artboard is as wide as the photo, its one margin being below: so its box says how
    // wide it is of the photo there too.
    const widthInMargin = async () => leafOf(await state(window), id).box.w;
    const scale = await widthInMargin();
    expect(scale).toBeGreaterThan(0.09);
    const resized = await sizesOf(window, id);
    expect(resized.field).toBe(Math.round(scale * 100));
    expectSizes(resized, onPhoto, "resized", scale / 0.08);
    await undo(window);
    await expect.poll(widthInMargin).toBeCloseTo(0.08, 9);
    expectSizes(await sizesOf(window, id), onPhoto, "the resize undone");

    await dragLayer(window, id, 0, -0.6);
    expect((await state(window)).artboardLayers, "back on the photo").toEqual([]);
    const back = await sizesOf(window, id);
    expect(back.field).toBe(8);
    expectSizes(back, onPhoto, "back on the photo");
    await expectSoundDocument(window);
  });
});
