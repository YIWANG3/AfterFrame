// The editor's edit is a document (shared/editDocument.mjs), and what the tools work on is
// read from it. Every step here is in it, undo and redo go from one document to the next,
// and a save, the zoom and the selection are no part of it. A save is of the edit there is
// when it is asked for, a sticker that has only just been put on the photo included.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, lacks } = require("./helpers/app");

const W = 1600;
const H = 1000;
const GREY = 120;
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };
const CAMERA = {
  IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
  IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" },
};

let ctx;
let tmp;
const photos = {}; // as the catalog has them
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const documentNow = () => call("getDocument");
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
// In a pack of its own: a LUT used before is under Recently used as well.
const invert = () => ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Invert']");

async function rendered() {
  await call("waitForRender");
  return state();
}

const detailOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);

async function writePhoto(name, exif = null) {
  const file = path.join(tmp, `${name}.jpg`);
  let image = sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY, g: GREY, b: GREY } } });
  if (exif) image = image.withExif(exif);
  await image.jpeg({ quality: 95 }).toFile(file);
  // In the catalog, so the editor may read it.
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => {
    photos[name] = await detailOf(file);
    return !!photos[name]?.asset_id && (!exif || !!photos[name].image_metadata?.camera_model);
  }, { timeout: 20_000 }).toBe(true);
}

// The editor just opened on the photo, in the crop tool, and its document.
async function open(photo) {
  await openEditorOn(ctx.window, photo, "crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  await rendered();
  return documentNow();
}

async function pickTool(tool) {
  await ctx.window.getByTestId(`tool-${tool}`).click();
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

// The document a gesture leaves, one step further than before.
async function step(gesture) {
  const before = await rendered();
  await gesture();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  await rendered();
  return documentNow();
}

async function drag(from, dx, dy) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  await ctx.window.mouse.up();
}

// About 12°: the ruler's 600 px are ±45°.
async function straighten() {
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  await drag({ x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 }, 80, 0);
}

async function pan(dx, dy) {
  const { placement } = await rendered();
  const at = await viewport().boundingBox();
  await drag({ x: at.x + placement.centerX, y: at.y + placement.centerY }, dx, dy);
}

// The photo's layer, with what is on the photo as its children.
const photoIn = (doc) => doc.artboards[0].children.find((node) => node.id === doc.artboards[0].driver);

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-edit-document-")));
  ctx = await launchApp({ testName: "edit-document" });
  await writePhoto("camera", CAMERA);
  await writePhoto("plain");
  if (lacks("lut")) return;
  const pack = path.join(tmp, "Document Pack");
  fs.mkdirSync(pack);
  const rows = [];
  for (const b of [1, 0]) for (const g of [1, 0]) for (const r of [1, 0]) rows.push(`${r} ${g} ${b}`);
  fs.writeFileSync(path.join(pack, "Invert.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
  const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
  expect(imported).toHaveLength(1);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);
});

test("the photo as it is opened, and every step of its edit, is a document; undo and redo go back and forth between them", async () => {
  const opened = await open(photos.camera);
  expect(opened).toMatchObject({ schema: "afterframe.edit", version: 2 });
  expect(Object.values(opened.sources)).toMatchObject([
    { assetId: photos.camera.asset_id, path: photos.camera.image_path, s1Aspect: W / H },
  ]);
  expect(opened.artboards).toHaveLength(1);
  expect(opened.artboards[0].children).toHaveLength(1);
  expect(opened.artboards[0]).not.toHaveProperty("legacyFrame");
  expect(opened.components).toEqual({});
  expect(photoIn(opened)).toMatchObject({
    geometry: { orient: { q: 0, flop: false }, angle: 0, crop: WHOLE, aspect: "free" }, adjustments: [], children: [],
  });
  const documents = [opened];
  const took = async (gesture) => {
    documents.push(await step(gesture));
    return documents.at(-1);
  };

  // The crop tool's are the photo's geometry.
  await took(() => call("setAspect", "1:1"));
  await took(() => pan(-60, 0));
  const { geometry } = photoIn(await took(straighten));
  const { crop, freeAngle } = await state();
  expect(geometry).toMatchObject({ angle: freeAngle, crop, aspect: "1:1" });
  expect(geometry.angle).toBeCloseTo(12, 0);
  expect((geometry.crop.w * W) / (geometry.crop.h * H)).toBeCloseTo(1, 2);
  expect(Math.abs(geometry.crop.cx - 0.5)).toBeGreaterThan(0.02);

  // A text is on the photo: at the point of it that the middle of the crop shows.
  await pickTool("text");
  const [text] = photoIn(await took(() => call("addTextLayer", "Harbour"))).children;
  expect(text).toMatchObject({ type: "text", text: "Harbour" });
  const { u, v } = text.anchor;
  const [x, y] = await ctx.window.evaluate((at) => window.__afterframeTest.getFrames("full").P("S1n", "S3n")(at), [u, v]);
  expect(x).toBeCloseTo(0.5, 3);
  expect(y).toBeCloseTo(0.5, 3);
  expect(Math.hypot(u - 0.5, v - 0.5)).toBeGreaterThan(0.02);

  if (!lacks("lut")) {
    await pickTool("lut");
    await call("refreshLuts");
    await expect(invert()).toHaveCount(1, { timeout: 10_000 });
    const graded = await took(() => invert().click());
    expect(photoIn(graded).adjustments).toMatchObject([{ kind: "lut", enabled: true, strength: 1, lut: { name: "Invert" } }]);
  }

  // The frame is an instance of the template, next to the photo; its layers are the
  // template's elements, after what is on the photo.
  await pickTool("frame");
  const framed = await took(() => call("applyFramePreset", "bar-id"));
  const { layers, canvasPad } = await state();
  const ofFrame = layers.filter((layer) => layer.fromPreset).map((layer) => layer.id);
  expect(ofFrame.length).toBeGreaterThan(0);
  expect(framed.artboards[0].size.pad).toEqual(canvasPad);
  expect(canvasPad.bottom).toBeGreaterThan(0.05);
  const [, frame, ...placed] = framed.artboards[0].children;
  expect(frame).toMatchObject({
    id: "frame", type: "instance", component: expect.any(String),
    slots: { photo: framed.artboards[0].driver }, overrides: {}, hidden: [],
  });
  expect(placed).toEqual([]);
  expect(Object.keys(framed.components)).toEqual([frame.component]);
  for (const id of ofFrame) expect(id.startsWith("frame/"), id).toBe(true);
  expect(layers.map((layer) => layer.id)).toEqual([text.id, ...ofFrame]);
  expect(photoIn(framed).children.map((node) => node.id)).toEqual([text.id]);

  for (let i = documents.length - 2; i >= 0; i--) {
    await call("undo");
    await rendered();
    expect(await documentNow(), `undone to ${i}`).toEqual(documents[i]);
  }
  expect((await state()).historyIndex).toBe(0);
  for (let i = 1; i < documents.length; i++) {
    await call("redo");
    await rendered();
    expect(await documentNow(), `redone to ${i}`).toEqual(documents[i]);
  }
  expect(await call("getDocumentProblems")).toEqual([]);

  // How the edit is looked at is none of it, and a save leaves it as it is.
  await pickTool("text");
  await call("selectLayers", [text.id]);
  await rendered();
  expect(await call("getView")).toMatchObject({ tool: "text", selection: [text.id] });
  await pickTool("crop");
  await call("setView", { zoom: 1.5 });
  await rendered();
  expect(await call("getView")).toMatchObject({ tool: "crop", cropView: { zoom: 1.5 } });
  const file = path.join(tmp, "framed.png");
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const { historyIndex, historyLength } = await rendered();
  expect(await documentNow()).toEqual(framed);
  expect([historyIndex, historyLength]).toEqual([documents.length - 1, documents.length]);
});

test("another photo has a document of its own", async () => {
  await open(photos.camera);
  await step(() => call("setAspect", "1:1"));
  await pickTool("text");
  await step(() => call("addTextLayer", "Harbour"));
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);

  const plain = await open(photos.plain);
  expect(Object.values(plain.sources)).toMatchObject([{ assetId: photos.plain.asset_id, path: photos.plain.image_path }]);
  expect(photoIn(plain)).toMatchObject({ geometry: { crop: WHOLE, aspect: "free" }, children: [] });
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(plain);
  expect(await state()).toMatchObject({ historyIndex: 0, historyLength: 1 });
});

test("a save waits for the picture of a sticker that has only just been put on", async () => {
  await open(photos.plain);
  const red = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ff0000" } }).png().toBuffer();
  const sticker = {
    id: "just-put-on", type: "sticker", stickerPath: `data:image/png;base64,${red.toString("base64")}`, naturalWidth: 64, naturalHeight: 64,
    scale: 0.3, x: 0.5, y: 0.5, rotation: 0, opacity: 100, zPosition: 1,
  };
  const file = path.join(tmp, "sticker.png");
  // Its picture takes a while: it is there for who has waited for it, for no one else.
  await ctx.window.evaluate((src) => {
    const { prototype } = HTMLImageElement;
    const complete = Object.getOwnPropertyDescriptor(prototype, "complete");
    const { decode } = prototype;
    const waitedFor = new WeakSet();
    Object.defineProperty(prototype, "complete", {
      ...complete,
      get() { return complete.get.call(this) && (this.src !== src || waitedFor.has(this)); },
    });
    prototype.decode = async function () {
      await decode.call(this);
      if (this.src !== src) return;
      await new Promise((done) => { setTimeout(done, 300); });
      waitedFor.add(this);
    };
    window.__restorePictures = () => {
      Object.defineProperty(prototype, "complete", complete);
      prototype.decode = decode;
    };
  }, sticker.stickerPath);
  try {
    await ctx.window.evaluate(([layer, p]) => {
      window.__afterframeTest.setTestLayers([layer]);
      return window.__afterframeTest.saveAs(p);
    }, [sticker, file]);
    await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  } finally {
    await ctx.window.evaluate(() => window.__restorePictures());
  }

  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const isNear = (pixel, color) => pixel.every((value, i) => Math.abs(value - color[i]) <= 8);
  expect([info.width, info.height]).toEqual([W, H]);
  expect(isNear(at(0.5, 0.5), [255, 0, 0]), `the sticker: ${at(0.5, 0.5)}`).toBe(true);
  expect(isNear(at(0.1, 0.1), [GREY, GREY, GREY]), `the photo: ${at(0.1, 0.1)}`).toBe(true);
});
