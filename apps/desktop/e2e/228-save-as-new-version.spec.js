// Save as New Version: the photo with what is on it becomes a file of its own, a version of the
// photo, and the edit goes on over that file, its frame live; no other save is made until it
// does. And what else a save does of a photo that is drawn from another picture of it than its
// file: whose camera a file says it is of where the photo is gone, a RAW, a split whose editor
// is closed first. The repaints come from a provider this spec serves (helpers/repaint.js).

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, openEditorOn, openTool, waitForEditor, closeEditor, dismissToasts, expectSoundDocument, importAndWait, lacks,
} = require("./helpers/app");
const { standInForDetect } = require("./helpers/detection");
const { command } = require("./helpers/document");
const { writeExif, readExif, writeSyntheticDng } = require("./helpers/images");
const { DISCS, writeBlocks, gridDiff } = require("./helpers/parity");
const { readRaw } = require("./helpers/pixels");
const { repaintPicture, fakeRepaintProvider, addRepaintProvider, startRepaint, repaintEnd, repaint } = require("./helpers/repaint");
const { captureComposed } = require("./helpers/screenshot");
const { registerPhoto } = require("./helpers/slices");
const { addSwapLut } = require("./helpers/swapLut");

const PHOTO = { width: 1200, height: 900 };
const BLUE = [20, 40, 120];
const RED = [110, 20, 30];
const CAMERA = ["Canon", "Canon EOS R5m2", "2026:05:04 18:05:00"];

let ctx;
let provider;
let dir;
let swap = null; // the LUT that swaps red and blue, as the photo has it on; null where there are none

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const detailOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
const inDir = (name) => path.join(dir, name);
const photoNode = (doc) => doc.artboards[0].children.find(({ id }) => id === "photo");
const near = (a, b, tolerance = 3) => !!a && a.slice(0, 3).every((value, i) => Math.abs(value - b[i]) <= tolerance);
const cameraOf = (file) => {
  const exif = readExif(file);
  return [exif["IFD0:Make"], exif["IFD0:Model"], exif["ExifIFD:DateTimeOriginal"]];
};

// What the photo is drawn from, where the edit is in its history, and the words on it.
async function editNow() {
  await call("waitForRender");
  const { historyIndex, historyLength, attachedLayers, leaves: layers } = await call("getState");
  const texts = layers.filter(({ id }) => attachedLayers.includes(id)).map(({ text }) => text);
  return { sid: photoNode(await call("getDocument")).source.sid, at: [historyIndex, historyLength], texts };
}
const sidNow = async () => (await editNow()).sid;
const stepsNow = async () => (await editNow()).at;

// A photo of a camera, in the library.
async function photoFor(name) {
  const file = inDir(`${name}.jpg`);
  await writeBlocks(file, PHOTO);
  writeExif(file, { "IFD0:Make": CAMERA[0], "IFD0:Model": CAMERA[1], "ExifIFD:DateTimeOriginal": CAMERA[2] });
  await registerPhoto(ctx.window, file);
  return file;
}

// The photo in the editor, by its row in the library, which a template reads the camera of,
// with a text on it: one step.
async function openWithText(file) {
  await openEditorOn(ctx.window, await detailOf(file));
  await call("addTextLayer", "kept");
  await expect.poll(stepsNow).toEqual([1, 2]);
}

let saves = 0;
async function saved() {
  saves += 1;
  const file = path.join(ctx.userDataDir, `saved-${saves}.png`);
  await call("saveAs", file);
  return file;
}

// Save As, as its button does it, under `file`: what it says once it is done.
async function saveAsTo(file) {
  await dismissToasts(ctx.window);
  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
  await expect(toastWith(path.basename(file))).toHaveCount(1, { timeout: 30_000 });
}

const toastWith = (hasText) => ctx.window.getByTestId("toast-card").filter({ hasText });
// The card of the photo's versions, under its name in the top bar. The editor's keys do nothing
// while it is open.
const versionsCard = () => ctx.window.locator("[data-header-popover='versions-menu']");
async function openVersions() {
  if (!(await versionsCard().count())) await ctx.window.getByTestId("versions-menu").click();
  await expect(newVersionButton()).toBeVisible();
}
async function closeVersions() {
  await ctx.window.keyboard.press("Escape");
  await expect(versionsCard()).toHaveCount(0);
}
const versionRow = (sid) => versionsCard().locator(`[data-version='${sid}']`);
const newVersionButton = () => versionsCard().getByTestId("image-new-version");

// Save as New Version, in that card, which is closed again.
async function pressNewVersion() {
  await dismissToasts(ctx.window);
  await openVersions();
  await newVersionButton().click();
  await closeVersions();
}
// The same, back once the edit is on it.
async function newVersion() {
  const { at: [index] } = await editNow();
  await pressNewVersion();
  await expect.poll(stepsNow, { timeout: 30_000 }).toEqual([index + 1, index + 2]);
}

// A repaint of the photo asked for on its AI Repaint page, back once it is what the photo is drawn from.
async function repainted(ground) {
  const before = await sidNow();
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground }));
  await openTool(ctx.window, "repaint");
  expect((await repaint(ctx.window, "make it dusk")).status).toBe("succeeded");
  await expect.poll(sidNow).not.toBe(before);
}

// Between holdWrites() and letWrite() a save waits as it is about to write its file.
const WRITES = ["workspace:save-image", "workspace:process-and-save"];
const holdWrites = () => ctx.app.evaluate(({ ipcMain }, channels) => {
  const held = { ...Promise.withResolvers(), begun: 0, real: new Map() };
  globalThis.heldWrites = held;
  for (const channel of channels) {
    held.real.set(channel, ipcMain._invokeHandlers.get(channel));
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => {
      held.begun += 1;
      await held.promise;
      return held.real.get(channel)(...args);
    });
  }
}, WRITES);
const isWriting = () => expect.poll(() => ctx.app.evaluate(() => globalThis.heldWrites.begun), { timeout: 15_000 }).toBe(1);
const letWrite = () => ctx.app.evaluate(({ ipcMain }) => {
  const { real, resolve } = globalThis.heldWrites ?? {};
  globalThis.heldWrites = null;
  for (const [channel, handler] of real ?? []) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }
  resolve?.();
});

// Between holdDecode(name) and letDecode() the window doesn't get to see a picture whose file is
// called so: it is on its way, and waits as it is decoded.
const holdDecode = (name) => ctx.window.evaluate((called) => {
  const real = HTMLImageElement.prototype.decode;
  const held = { ...Promise.withResolvers(), begun: 0, real };
  window.heldDecode = held;
  HTMLImageElement.prototype.decode = async function decode() {
    await real.call(this);
    if (!decodeURIComponent(this.src).includes(called)) return;
    held.begun += 1;
    await held.promise;
  };
}, name);
const isDecoding = () => expect.poll(() => ctx.window.evaluate(() => window.heldDecode.begun), { timeout: 30_000 }).toBeGreaterThan(0);
const letDecode = () => ctx.window.evaluate(() => {
  const { real, resolve } = window.heldDecode ?? {};
  window.heldDecode = null;
  if (real) HTMLImageElement.prototype.decode = real;
  resolve?.();
});

// The system's dialog, answered with the name it is offered, or with `file`; and those names.
const answerDialog = (file = null) => ctx.app.evaluate(({ dialog }, answer) => {
  globalThis.offered = [];
  dialog.showSaveDialog = async (...args) => {
    const { defaultPath } = args.at(-1);
    globalThis.offered.push(defaultPath);
    return { canceled: false, filePath: answer ?? defaultPath };
  };
}, file);
const offeredNames = async () => (await ctx.app.evaluate(() => globalThis.offered)).map((file) => path.basename(file));

// What the stage shows of the artboard, nothing selected: the mean of each cell of 20 by 16.
// Not single px: a text's strokes are on whole px, live and in the new file a px or two apart at
// some sizes of the stage (184 #7), and a px on the edge of one says nothing.
async function stageNow() {
  await openTool(ctx.window, "none");
  await call("waitForRender");
  await ctx.window.waitForTimeout(400); // the sharp raster comes once the edit is at rest
  const at = await captureComposed(ctx.app, ctx.window);
  const { width, height } = await call("getArtboard");
  const sums = [...Array(20 * 16)].map(() => [0, 0, 0, 0]);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = sums[Math.floor((20 * x) / width) + 20 * Math.floor((16 * y) / height)];
    at((x + 0.5) / width, (y + 0.5) / height).forEach((value, c) => { sum[c] += value; });
    sum[3] += 1;
  }
  return sums.map(([r, g, b, n]) => [r / n, g / n, b / n]);
}
const mostApart = (a, b) => Math.max(...a.map((rgb, i) => Math.max(...rgb.map((value, c) => Math.abs(value - b[i][c])))));

test.beforeAll(async () => {
  provider = await fakeRepaintProvider();
  ctx = await launchApp({ testName: "new-version", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  await addRepaintProvider(ctx.window, provider);
  if (!lacks("lut")) swap = await addSwapLut(ctx.window, ctx.userDataDir);
});

test.afterEach(async () => {
  await letWrite();
  await letDecode();
  await provider.settle(ctx.window);
  if (await call("getEditorOpen")) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
  await dismissToasts(ctx.window);
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  provider?.close();
});

test("a photo with a crop, a LUT and a text becomes a file of its own, under the frame and what is seen as they were", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("quay");
  const bytes = fs.readFileSync(photo);
  await openEditorOn(ctx.window, await detailOf(photo), "none");
  // Nothing of it is anything but its file.
  await openVersions();
  await expect(newVersionButton()).toHaveAttribute("aria-disabled", "true");
  await expect(newVersionButton()).toHaveAttribute("title", "No changes on the photo to save");
  await closeVersions();

  await call("setAspect", "3:2");
  await call("addTextLayer", "kept");
  if (swap) {
    const doc = await call("getDocument");
    photoNode(doc).adjustments = swap;
    await call("loadDocument", doc);
  }
  await openTool(ctx.window, "frame");
  await call("applyFramePreset", "bar-id");
  const before = { ...(await editNow()), doc: await call("getDocument"), stage: await stageNow() };
  expect(before.texts).toEqual(["kept"]);
  const wasSaved = await readRaw(await saved());

  await newVersion();
  const [index, length] = before.at;
  await expect(toastWith("quay_version.jpg")).toContainText("Saved");
  expect(await editNow()).toEqual({ sid: "s2", at: [index + 1, length + 1], texts: [] });
  const doc = await call("getDocument");
  expect(doc.sources.s2).toMatchObject({ path: inDir("quay_version.jpg"), s1Aspect: 1.5 });
  expect(photoNode(doc).sourceVersions).toMatchObject([{ source: { sid: "s2" }, via: "flatten" }]);
  // The photo whole and plain, and the frame the very one there was.
  expect(photoNode(doc)).toMatchObject({ adjustments: [], geometry: { angle: 0, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 } } });
  expect(doc.artboards[0].children.filter(({ id }) => id !== "photo")).toEqual(before.doc.artboards[0].children.filter(({ id }) => id !== "photo"));
  // (In CI's window on a Mac 5, the text a px off; 33 without it.)
  expect(mostApart(before.stage, await stageNow())).toBeLessThanOrEqual(12);
  const isSaved = gridDiff(wasSaved, await readRaw(await saved()));
  expect(isSaved.mean).toBeLessThan(1);
  expect(isSaved.max).toBeLessThan(4);

  // A version of the photo in the library, with its camera and its date, beside it.
  const [original, made] = [await detailOf(photo), await detailOf(inDir("quay_version.jpg"))];
  expect(made).toMatchObject({ resource_set_id: original.resource_set_id, image_metadata: { width: 1200, height: 800 } });
  expect(original.resource_set_id).toBeTruthy();
  expect(cameraOf(made.image_path)).toEqual(CAMERA);
  expect(fs.readFileSync(photo).equals(bytes)).toBe(true);
  await openVersions();
  await expect(versionRow("s2")).toContainText("New version 1");
  await expect(versionRow("s2")).toContainText("1200 × 800");
  await expect(versionRow("s2").getByTestId("version-use")).toHaveAttribute("aria-pressed", "true");
  await expect(newVersionButton()).toHaveAttribute("aria-disabled", "true");
  await closeVersions();

  // Another one goes on from there. One undo has what is in a file back, live, and so to before
  // both; the next has a name of its own also where the first one's file is gone, which a redo
  // can still come to.
  await call("addTextLayer", "more");
  await newVersion();
  await expect(toastWith("quay_version 2.jpg")).toHaveCount(1);
  await call("undo");
  expect(await editNow()).toMatchObject({ sid: "s2", texts: ["more"] });
  await call("undo");
  await call("undo");
  expect(await editNow()).toEqual({ sid: "s1", at: [index, index + 4], texts: ["kept"] });
  expect(photoNode(await call("getDocument"))).toEqual(photoNode(before.doc));
  fs.rmSync(inDir("quay_version.jpg"));
  await newVersion();
  const newest = async () => {
    const { sources } = await call("getDocument");
    return sources[await sidNow()].path;
  };
  expect(await newest()).toBe(inDir("quay_version 3.jpg"));
  expect(fs.readdirSync(dir).filter((name) => name.startsWith("quay"))).toEqual(["quay.jpg", "quay_version 2.jpg", "quay_version 3.jpg"]);

  // By then no step has the first any more: its name is free, and the picture of that name is
  // the one that is written now.
  await call("undo");
  await call("putLayers", [{ id: "wash", type: "shape", mode: "solid", color: "#6e141e", opacity: 100, coverage: 1 }], { add: true });
  await newVersion();
  expect(await newest()).toBe(inDir("quay_version.jpg"));
  expect(near(await call("sampleSourcePixel"), RED, 4)).toBe(true);
});

test("what is done to the frame while the file is written stays, and a photo that is another by then is not drawn from it", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("mole");
  await openWithText(photo);
  const wide = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
  await call("setPad", wide);

  // It says that it goes on, and can't be asked for twice. The margins, the ground and the
  // photo's corners are changed under it.
  await holdWrites();
  await pressNewVersion();
  await isWriting();
  await openVersions();
  await expect(newVersionButton()).toHaveAttribute("aria-disabled", "true");
  await expect(newVersionButton()).toContainText("Saving…");
  await closeVersions();
  await openTool(ctx.window, "artboard");
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await openTool(ctx.window, "photo");
  await ctx.window.locator("[data-frame-photo-style] input[type='range']").first().press("ArrowRight");
  await call("setPad", { ...wide, bottom: 0.3 });
  const { at: [index] } = await editNow();
  const { fill, children } = (await call("getDocument")).artboards[0];
  const { style } = children.find(({ id }) => id === "photo");
  expect(fill).toEqual({ kind: "solid", color: "#000000" });
  expect(style.radius).toBeGreaterThan(0);
  await letWrite();
  await expect.poll(sidNow, { timeout: 15_000 }).toBe("s2");
  expect(await editNow()).toEqual({ sid: "s2", at: [index + 1, index + 2], texts: [] });
  const on = await call("getDocument");
  expect([on.artboards[0].fill, photoNode(on).style]).toEqual([fill, style]);
  expect((await call("getState")).board.size.pad).toMatchObject({ ...wide, bottom: 0.3 });
  await expect(toastWith("mole_version.jpg")).toHaveCount(1);
  await call("undo");
  expect(await editNow()).toEqual({ sid: "s1", at: [index, index + 2], texts: ["kept"] });

  // The text moved; and, over the photo's edge where there was no room beside it, margins
  // opened there: either way the file is there, is said, and is no picture of the edit.
  const { id, anchor } = (await call("getState")).leaves.find(({ text }) => text === "kept");
  const moveTo = (u) => command(ctx.window, "setNodeFields", id, { anchor: { ...anchor, u } });
  const cases = [
    ["mole_version 2.jpg", async () => {}, () => moveTo(anchor.u + 0.1)],
    ["mole_version 3.jpg", async () => { await call("setPad", { top: 0, right: 0, bottom: 0, left: 0 }); await moveTo(0); }, () => call("setPad", wide)],
  ];
  for (const [name, prepare, change] of cases) {
    await prepare();
    await holdWrites();
    await pressNewVersion();
    await isWriting();
    await change();
    const edit = [await editNow(), await call("getDocument")];
    await letWrite();
    await expect(toastWith(`Saved as ${name}. This edit doesn’t use it.`)).toHaveCount(1, { timeout: 15_000 });
    expect([await editNow(), await call("getDocument")]).toEqual(edit);
    expect(edit[0]).toMatchObject({ sid: "s1", texts: ["kept"] });
    expect(fs.existsSync(inDir(name))).toBe(true);
    await openVersions();
    await expect(newVersionButton()).toHaveText("Save as New Version");
    await closeVersions();
  }
});

test("a new version of a photo that is closed while it is written is saved, and the next photo is as it is", async () => {
  const [photo, next] = [await photoFor("weir"), await photoFor("lock")];
  const { resource_set_id: stackOfNext } = await detailOf(next);
  for (const [name, over] of [["weir_version.jpg", false], ["weir_version 2.jpg", true]]) {
    await openWithText(photo);
    await holdWrites();
    await pressNewVersion();
    await isWriting();
    if (!over) await closeEditor(ctx.window);
    await call("openEditor", await detailOf(next));
    await expect(ctx.window.locator(".editor-header-title")).toContainText("lock.jpg");
    await waitForEditor(ctx.window, { preview: true });
    const before = [await editNow(), await call("getDocument")];
    expect(before[0]).toEqual({ sid: "s1", at: [0, 1], texts: [] });
    await letWrite();
    await expect(toastWith(name)).toHaveCount(1, { timeout: 15_000 });
    await expect(toastWith("This edit doesn’t use it.")).toHaveCount(0);
    expect([await editNow(), await call("getDocument")]).toEqual(before);
    expect((await detailOf(inDir(name))).resource_set_id).toBe((await detailOf(photo)).resource_set_id);
    await closeEditor(ctx.window);
    await dismissToasts(ctx.window);
  }
  expect((await detailOf(next)).resource_set_id).toBe(stackOfNext);
});

test("no other save is made until the edit is on the new version's file, but for one of the next photo", async () => {
  test.setTimeout(120_000);
  const [photo, next] = [await photoFor("wharf"), await photoFor("dyke")];
  const header = ctx.window.locator("[data-layer='editor']");
  const saveAs = header.getByRole("button", { name: /^Save As…$/ });
  const overwrite = header.getByRole("button", { name: "Overwrite", exact: true });
  const question = ctx.window.locator("[data-layer='confirm']");
  await openWithText(photo);
  await openTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();
  await openTool(ctx.window, "none");
  await answerDialog();

  // Written, and still to be read: the edit doesn't know the file as its own yet.
  await holdDecode("wharf_");
  await pressNewVersion();
  await isDecoding();
  const made = fs.readdirSync(dir).find((name) => name.startsWith("wharf_"));
  const bytes = fs.readFileSync(inDir(made));
  await expect(saveAs).toBeDisabled();
  await expect(overwrite).toBeDisabled();
  for (const keys of ["ControlOrMeta+s", "ControlOrMeta+Shift+s"]) await ctx.window.keyboard.press(keys);
  await openTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-export")).toBeDisabled();
  await ctx.window.waitForTimeout(500);
  await expect(question).toHaveCount(0);
  expect(await offeredNames()).toEqual([]);
  expect(fs.readFileSync(inDir(made)).equals(bytes)).toBe(true);
  await letDecode();
  await expect.poll(editNow, { timeout: 15_000 }).toEqual({ sid: "s2", at: [2, 3], texts: [] });
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();

  // From then on it is one: it is not what is offered, and is not written over.
  expect(made).toBe("wharf_version.jpg");
  await expect(saveAs).toBeEnabled();
  await answerDialog(inDir(made));
  await saveAs.click();
  await expect(toastWith("This photo uses that file. Choose another name.")).toHaveCount(1, { timeout: 15_000 });
  expect(await offeredNames()).toEqual(["wharf_edited.jpg"]);
  expect(fs.readFileSync(inDir(made)).equals(bytes)).toBe(true);

  // The photo left while the file is read: the next one is saved at once.
  await call("addTextLayer", "more");
  await holdDecode("wharf_version 2");
  await pressNewVersion();
  await isDecoding();
  await openWithText(next);
  await saveAsTo(inDir("dyke-post.jpg"));
  expect(fs.existsSync(inDir("dyke-post.jpg"))).toBe(true);
  await letDecode();
  await ctx.window.waitForTimeout(500);
  expect(await editNow()).toEqual({ sid: "s1", at: [1, 2], texts: ["kept"] });
});

test("the name Save As offers is not that of a file saved edits are on", async () => {
  const photo = await photoFor("stile");
  const offeredFor = async (file) => {
    await openWithText(file);
    await answerDialog();
    await dismissToasts(ctx.window);
    await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
    await expect.poll(async () => (await offeredNames()).length).toBe(1);
    const [name] = await offeredNames();
    await expect(toastWith(name)).toHaveCount(1, { timeout: 30_000 });
    await closeEditor(ctx.window);
    return name;
  };
  expect(await offeredFor(photo)).toBe("stile_edited.jpg");
  expect(await offeredFor(photo)).toBe("stile_edited.jpg"); // replaced, as ever
  expect(await offeredFor(inDir("stile_edited.jpg"))).toBe("stile_edited 2.jpg"); // made of that file
  expect(await offeredFor(photo)).toBe("stile_edited 3.jpg");
});

test("a new version in a folder that can't be written to is sent to Save As", async () => {
  test.skip(process.platform === "win32", "a folder of another's is not made by its mode there");
  const folder = inDir("locked");
  fs.mkdirSync(folder);
  const photo = await photoFor("locked/sill");
  await openWithText(photo);
  fs.chmodSync(folder, 0o555);
  try {
    await pressNewVersion();
    await expect(toastWith("This folder can’t be written to. Use Save As to choose another.")).toContainText("Save failed", { timeout: 30_000 });
    expect(await editNow()).toEqual({ sid: "s1", at: [1, 2], texts: ["kept"] });
    await saveAsTo(inDir("sill-post.jpg"));
    expect(fs.existsSync(inDir("sill-post.jpg"))).toBe(true);
  } finally {
    fs.chmodSync(folder, 0o755);
  }
  expect(fs.readdirSync(folder)).toEqual(["sill.jpg"]);
});

test("a repaint that is done while a new version is written comes first, and the file is only saved", async () => {
  await openWithText(await photoFor("spill"));
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await openTool(ctx.window, "repaint");
  await startRepaint(ctx.window, "make it dusk");
  await holdWrites();
  await pressNewVersion();
  await isWriting();
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");
  await expect.poll(() => call("getPicturesRead"), { timeout: 15_000 }).toContain("s2");
  expect(await editNow()).toEqual({ sid: "s1", at: [1, 2], texts: ["kept"] });
  await letWrite();
  await expect(toastWith("Saved as spill_version.jpg. This edit doesn’t use it.")).toHaveCount(1, { timeout: 15_000 });
  expect(await editNow()).toEqual({ sid: "s2", at: [2, 3], texts: ["kept"] });
  expect(near(await call("sampleSourcePixel"), BLUE)).toBe(true);
});

test("a repaint that is done once the edit went on from a new version changes nothing of it, and waits to be used", async () => {
  const photo = await photoFor("sluice");
  await openWithText(photo);
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await openTool(ctx.window, "repaint");
  await startRepaint(ctx.window, "make it dusk");
  await expect.poll(() => provider.requests.length, { timeout: 30_000 }).toBe(1);
  await newVersion();
  // Something to undo, and something to redo.
  await call("addTextLayer", "one");
  await call("addTextLayer", "two");
  await call("undo");
  const before = [await editNow(), await call("getDocument")];
  expect(before[0]).toEqual({ sid: "s2", at: [3, 5], texts: ["one"] });
  await dismissToasts(ctx.window);
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");

  const ready = toastWith("The repaint is ready");
  await expect(ready).toContainText("The photo now uses the new version you saved.", { timeout: 15_000 });
  expect([await editNow(), await call("getDocument")]).toEqual(before);
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(editNow).toEqual({ sid: "s2", at: [2, 5], texts: [] });
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(editNow).toEqual({ sid: "s2", at: [4, 5], texts: ["one", "two"] });
  await ready.getByRole("button", { name: "Use This Repaint" }).click();
  await expect.poll(sidNow, { timeout: 15_000 }).not.toBe("s2");
  const repaint = await sidNow();
  expect(near(await call("sampleSourcePixel"), BLUE)).toBe(true);
  expect(await stepsNow()).toEqual([5, 6]);

  // Listed over the new version, which was made before it, under its name and on the AI Repaint page.
  await openVersions();
  const listed = versionsCard().locator("[data-version]");
  await expect(listed).toHaveCount(3);
  expect(await listed.evaluateAll((rows) => rows.map((row) => row.dataset.version))).toEqual(["s1", repaint, "s2"]);
  await closeVersions();
  await openTool(ctx.window, "repaint");
  const names = ["Original", "Repaint 1", "New version 1"];
  await expect(ctx.window.locator("[data-editor-panel='repaint']").getByTestId("repaint-version")).toHaveText(names);

  // Undone, the edit has none of it, and it is one of the photo's repaints in the library.
  await call("undo");
  expect(await editNow()).toEqual({ sid: "s2", at: [4, 6], texts: ["one", "two"] });
  const [{ output_path: made }] = await ctx.window.evaluate((p) => window.mediaWorkspace.listRepaintHistory(p), photo);
  const versions = ctx.window.locator("[data-editor-panel='repaint']").getByTestId("repaint-version");
  await expect(versions).toHaveText(["Original", /^Repaint \w+ \d+, .*\d+:\d\d/, "New version 1"]);
  expect((await versions.nth(1).getAttribute("title")).split("\n").at(-1)).toBe(path.basename(made));
});

test("an edit on a new version is opened again on it, and a file says whose camera it is of for as long as one that knows is there", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("abbey");
  await openWithText(photo);
  await newVersion();
  await call("addTextLayer", "over it");
  await saveAsTo(inDir("abbey-post.jpg"));
  await closeEditor(ctx.window);

  // Of a repaint, which knows no camera: a file saved while the photo is there, and one after.
  await openEditorOn(ctx.window, await detailOf(photo));
  await repainted(BLUE);
  await saveAsTo(inDir("abbey-dusk.jpg"));
  expect(cameraOf(inDir("abbey-dusk.jpg"))).toEqual(CAMERA);
  const away = `${photo}.away`;
  fs.renameSync(photo, away);
  const without = () => toastWith("Saved without the camera’s data");
  await saveAsTo(inDir("abbey-late.jpg"));
  await expect(without()).toContainText("The original’s file isn’t there to read it from.");
  expect(cameraOf(inDir("abbey-late.jpg"))).toEqual([undefined, undefined, undefined]);
  await closeEditor(ctx.window);

  for (const [name, again, texts] of [["abbey-post.jpg", "abbey-post2.jpg", ["over it"]], ["abbey-dusk.jpg", "abbey-dusk2.jpg", []]]) {
    await dismissToasts(ctx.window);
    expect(await call("openEditor", await detailOf(inDir(name)), { from: "original" })).toMatchObject({ opened: true, editing: "original" });
    await waitForEditor(ctx.window, { preview: true });
    expect(await editNow()).toEqual({ sid: "s2", at: [0, 1], texts });
    await saveAsTo(inDir(again));
    await expect(without()).toHaveCount(0);
    expect(cameraOf(inDir(again))).toEqual(CAMERA);
    const [was, is] = [await readRaw(inDir(name)), await readRaw(inDir(again))];
    expect(gridDiff(was, is).max).toBeLessThan(2);
    await closeEditor(ctx.window);
  }
});

test("a new version of a RAW is a JPEG of the RAW's camera", async () => {
  test.setTimeout(120_000);
  const raws = inDir("raws");
  fs.mkdirSync(raws);
  const raw = path.join(raws, "late.dng");
  await writeSyntheticDng(raw, { width: 2048, height: 1152, previewWidth: 2048, previewHeight: 1152 });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [raws] })).status).toBe("succeeded");
  await openWithText(raw);
  await newVersion();
  const file = path.join(raws, "late_version.jpg");
  expect(await sharp(file).metadata()).toMatchObject({ format: "jpeg", width: 2048, height: 1152 });
  expect(cameraOf(file).slice(0, 2)).toEqual(["AfterFrame", "Synthetic DNG"]);
  const { sid, texts } = await editNow();
  expect([sid, texts]).toEqual(["s2", []]);
  // The RAW is still there to go back to.
  await openVersions();
  await versionRow("s1").getByTestId("version-use").click();
  await expect.poll(sidNow, { timeout: 30_000 }).toBe("s1");
});

test("the panels of a split of a repaint are written also where the editor is closed first", async () => {
  test.setTimeout(90_000);
  const photo = await photoFor("river");
  const svg = path.join(ctx.userDataDir, "round.svg");
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/></svg>');
  const { logo } = await ctx.window.evaluate((o) => window.mediaWorkspace.importPersonalLogo(o), { filePath: svg, kind: "camera", brand: "canon" });
  await openEditorOn(ctx.window, await detailOf(photo));
  await repainted(RED);
  await openTool(ctx.window, "frame");
  await call("applyFramePreset", "bar-id");
  await call("waitForRender");
  // A logo that is on its way, which the export waits for.
  await call("holdResource", "logos", 4000);
  try {
    await ctx.window.locator('[data-camera-logos] [data-change-camera-logo="brand"]').click();
    await ctx.window.locator(`[data-camera-logos] [data-logo-picker] [data-pick-logo="${logo.id}"]`).click();
    await openTool(ctx.window, "split");
    await expect.poll(async () => (await call("getSplitState")).windows?.length ?? 0, { timeout: 10_000 }).toBeGreaterThan(1);
    const { windows, resolvedOutputDir } = await call("getSplitState");
    await dismissToasts(ctx.window);
    await ctx.window.getByTestId("split-export").click();
    await expect.poll(async () => (await call("getSplitState")).exporting).toBe(true);
    await closeEditor(ctx.window);
    await expect(toastWith(`Exported ${windows.length} panels`)).toHaveCount(1, { timeout: 20_000 });
    const panels = fs.readdirSync(resolvedOutputDir).sort();
    expect(panels).toHaveLength(windows.length);
    // Of the repaint, by its ground in the first one's corner, and of the photo's camera.
    const first = path.join(resolvedOutputDir, panels[0]);
    expect(near([...(await readRaw(first)).data.subarray(0, 3)], RED, 4)).toBe(true);
    expect(cameraOf(first)).toEqual(CAMERA);
  } finally {
    await call("holdResource", "logos", null).catch(() => {});
  }
});

test("a picture put in use while a subject is found in the other, or cut out of it, lets go of it", async () => {
  test.skip(lacks("stickerExtract"), "this build has no cut-out");
  await openEditorOn(ctx.window, await photoFor("cliff"));
  await repainted(BLUE);
  const { at } = await editNow();
  // The first disc is what is found in the picture that was looked at.
  const [{ at: [fx, fy], rgb }] = DISCS;
  const r = 50;
  const size = 2 * r + 2;
  const file = inDir("cliff-disc.png");
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${r + 1}" cy="${r + 1}" r="${r}" fill="rgb(${rgb})"/></svg>`)).png().toFile(file);
  const instances = [{ index: 1, absolutePath: file, width: size, height: size, bbox: { x: Math.round(fx * 1536) - r, y: Math.round(fy * 1024) - r, w: 2 * r, h: 2 * r } }];
  const detection = await standInForDetect(ctx.app);
  const detect = ctx.window.getByRole("button", { name: "Detect subjects", exact: true });
  const place = ctx.window.getByTestId("place-cutout");

  await openTool(ctx.window, "cutout");
  await detect.click();
  await detection.asked();
  await call("undo");
  await expect(detect).toBeVisible();
  // The answer is heard, and nobody's: the folder that came with it goes.
  const scratchDir = fs.mkdtempSync(inDir("afterframe-sticker-"));
  await detection.answer({ scratchDir, instances });
  await expect.poll(() => fs.existsSync(scratchDir)).toBe(false);
  await expect(place).toHaveCount(0);
  expect(await editNow()).toEqual({ sid: "s1", at: [at[0] - 1, at[1]], texts: [] });

  await call("redo");
  await call("waitForRender");
  await detect.click();
  await detection.answer({ scratchDir: null, instances });
  await expect(place).toBeVisible();
  await ctx.window.evaluate(() => {
    // The last of what is done for its pixels.
    const { readAsDataURL } = FileReader.prototype;
    window.__cutOut = new Promise((done) => {
      FileReader.prototype.readAsDataURL = function (blob) {
        FileReader.prototype.readAsDataURL = readAsDataURL;
        this.addEventListener("loadend", () => setTimeout(done));
        readAsDataURL.call(this, blob);
      };
    });
    document.querySelector("[data-testid='place-cutout']").click();
    window.__afterframeTest.undo();
  });
  await expect(detect).toBeVisible();
  await ctx.window.evaluate(() => window.__cutOut);
  expect(await editNow()).toEqual({ sid: "s1", at: [at[0] - 1, at[1]], texts: [] });
  expect((await call("getState")).leaves).toEqual([]);
});
