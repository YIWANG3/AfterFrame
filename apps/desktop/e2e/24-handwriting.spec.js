// AI handwriting sticker — full chain against the mock provider:
// modal → run-text-image-job (sidecar renders text locally) → luminance matte
// → colorize → sticker layer on the canvas. No network, no API keys. Then its colour
// picked again, which waits for the generation to be read: what is done to the layers
// meanwhile stays. And where it lands, with margins.

const path = require("node:path");
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, expectSoundDocument } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { ensureFixture } = require("./fixtures/make-fixture");

const state = (window) => window.evaluate(() => window.__afterframeTest.getState());
const layerCount = (window) => window.evaluate(() => window.__afterframeTest.getLayerCount());
const undo = (window) => window.evaluate(() => window.__afterframeTest.undo());
const rendered = (window) => window.evaluate(() => window.__afterframeTest.waitForRender());

const INK = "#f55b5b"; // one of the picker's presets; a sticker starts white

// Through the modal, as a sticker of its own. A generation is read once and kept, so a
// test that holds the reading needs a text no other test has. Returns the layer's id.
async function addHandwriting(window, text) {
  const before = (await state(window)).layers.map((l) => l.id);
  await window.getByTitle("AI handwriting").click();
  await window.getByTestId("handwriting-text-input").fill(text);
  await window.getByTestId("handwriting-generate").click();
  await expect(window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
  await window.getByTestId("handwriting-add").click();
  await expect.poll(() => layerCount(window)).toBe(before.length + 1);
  const { layers } = await state(window);
  const { id } = layers.find((l) => !before.includes(l.id));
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

// How many of the stage's pixels in a layer's hit box are of a colour ("#rrggbb", within 40
// on each channel): the ink the layer canvas drew there.
async function inkOnStage(app, window, id, color) {
  await rendered(window);
  await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled)) ?? true).toBe(true);
  const view = window.locator("[data-editor-viewport='true']");
  const at = await view.boundingBox();
  const hit = await window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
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

const placeOf = async (window, id) => {
  const { x, y } = (await state(window)).layers.find((l) => l.id === id);
  return { x, y };
};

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
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  test("generate via mock → matte → add as sticker layer", async () => {
    await window.getByTitle("AI handwriting").click();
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

    await window.getByTestId("handwriting-add").click();
    await expect.poll(() => layerCount(window), { timeout: 5_000 }).toBe(1);

    const s = await state(window);
    const layer = s.layers[0];
    expect(layer.type).toBe("sticker");
    expect(layer.stickerPathKind).toBe("data");
    expect(layer.handwriting?.text).toBe("让子弹飞");
    expect(layer.handwriting?.provider).toBe("mock");
    expect(layer.naturalWidth).toBeGreaterThan(0);
    expect(layer.naturalHeight).toBeGreaterThan(0);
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
    expect(moved.x - before.place.x).toBeGreaterThan(0.05);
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
    // Selected and deleted by its key: the Text tool lists no rows any more.
    await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), sticker);
    await window.keyboard.press("Delete");
    const ids = async () => (await state(window)).layers.map((l) => l.id);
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

  test("with a margin below the photo it lands in the middle of the output, a new text in the photo's", async () => {
    await window.evaluate(() => window.__afterframeTest.setPad({ bottom: 0.3 }));
    await expect.poll(async () => (await state(window)).canvasPad?.bottom).toBe(0.3);
    const sticker = await addHandwriting(window, "星垂平野");
    const before = await layerCount(window);
    await window.getByTitle("Add text layer", { exact: true }).click();
    await expect.poll(() => layerCount(window)).toBe(before + 1);
    await rendered(window);
    const { layers, displayLayers } = await state(window);
    const { id: text } = layers.at(-1);
    const shown = (id) => displayLayers.find((l) => l.id === id);
    // The photo is the upper 1 / 1.3 of the output: its short edge is its height.
    expect(shown(sticker).x).toBeCloseTo(0.5, 9);
    expect(shown(sticker).y).toBeCloseTo(0.5, 9);
    expect(shown(text).x).toBeCloseTo(0.5, 9);
    expect(shown(text).y).toBeCloseTo(0.5 / 1.3, 9);
    await expectSoundDocument(window);
  });
});
