// How the editor is laid out: the strip of the photo's tools at the right edge (the rail), the
// panel beside it, the bar at the bottom that puts something on the photo, and the top bar. What
// is open is lit there and closed there, and with nothing selected no panel is.
//
// What someone who opens a photo, crops it, presses Done and saves it does not wait or pay
// for: the logos, the templates and their thumbnails, the photo's colours, the LUTs, the
// stickers and the AI repaint's providers are read by what shows them, and no sooner.
//
// And what is in the user's hand as a panel gives way to another: a slider held, Escape held,
// the keys' focus, a picture chosen that comes late, a prompt half written.
//
// Then the way from one to another: by the mouse, by the keys and by Escape, with something
// that waits to be a step, with a photo that is not there yet, and what each of them has kept
// when it is come back to, up to an edit opened again after a restart.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, collectCoverage, openEditorOn, openTool, waitForEditor, insert, closeEditor, galleryCards, sizeWindow, atWindowSize,
  importAndWait, waitForMcp, lacks, panelOf,
} = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");
const { markCentroid, pixelAt, readRaw } = require("./helpers/pixels");
const { registerPhoto } = require("./helpers/slices");
const { stageBox } = require("./helpers/stage");
const { addSwapLut } = require("./helpers/swapLut");
const { isCameraLogo, isPersonalLogo, mockupOf } = require("./helpers/document");
const { IPC_METHODS } = require("../shared/ipcChannels.mjs");

// The gallery's own under the editor, which reads again what a save changed, and the timers';
// what its card says of the photo that is selected, which can still be on its way; and the
// passes over a library that has just been opened (App.jsx, useCatalogCatchUp), which on a slow
// machine come after its first photos are there to be clicked.
const LIBRARY = [
  "browseImages", "getInfo", "getSummary", "getCatalogRoots", "listCollections", "getFacetValues", "listFolders",
  "getWatchedDirs", "checkSources", "discoverCollections", "getActiveJobs", "getDevStaleness",
  "findSimilar", "getAnnotationSettings", "listTags", "tagShortcuts",
  "startColorAnalysis", "startVisualAnalysis", "startOrientationScan",
];

// What the app asks once of a library it has opened (App.jsx).
const ONCE_PER_LIBRARY = ["rawPairsStatus", "semanticStatus"];

let ctx;
let out;
// The parts of the app that were loaded.
const scripts = [];
const noteScript = (request) => { if (/\.js$/.test(new URL(request.url()).pathname)) scripts.push(path.basename(request.url())); };
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

test.beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-editor-layout-"));
  // Open, the layers panel makes a picture of the photo for its row.
  ctx = await launchApp({ testName: "editor-layout", layersPanel: "collapsed" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  // Each method of the bridge the page calls, by its name. The computer's fonts are one of ours.
  await ctx.app.evaluate(({ ipcMain }, methods) => {
    globalThis.asked = [];
    for (const [method, channel] of methods) {
      const answer = method === "listSystemFonts" ? () => ["Remembered Sans"] : ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (...args) => { globalThis.asked.push(method); return answer(...args); });
    }
  }, IPC_METHODS);
  // Opened again, with every ask on record, and none of the page before. What is asked once per
  // library comes after its name is drawn, on a slow machine well after: not the editor's
  // either, and over before it opens.
  await ctx.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.once("did-navigate", () => { globalThis.asked = []; });
  });
  await ctx.window.reload();
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await asked()).filter((method) => ONCE_PER_LIBRARY.includes(method)), { timeout: 15_000 }).toEqual(ONCE_PER_LIBRARY);
  await forgetAsked();
  ctx.window.on("request", noteScript);
});
test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (out) fs.rmSync(out, { recursive: true, force: true });
});

// What the editor has asked for since the last expectAsked, the library's left out.
const asked = async () => (await ctx.app.evaluate(() => globalThis.asked)).filter((method) => !LIBRARY.includes(method)).sort();
// Just `methods`, each as often as it is listed; one that comes later is counted in the next.
async function expectAsked(what, methods) {
  await expect.poll(asked, { message: what, timeout: 15_000 }).toEqual([...methods].sort());
  await ctx.app.evaluate(() => { globalThis.asked = []; });
}

test("a photo opened, cropped, done and saved asks for nothing but itself, and once for the fonts where the remembered one is not the app's", async () => {
  // A font of the computer's, from the last text styled: whether it is still there is asked
  // once the crop is done. By the main process: the page's own way to ask is not the bridge's.
  await ctx.window.evaluate(() => {
    window.queryLocalFonts = undefined;
    localStorage.setItem("afterframe.pref.text.style", JSON.stringify({ fontFamily: "Remembered Sans" }));
  });
  const [photo] = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));

  // The photo's EXIF, its file, and whether its depth was worked out before, for which the
  // file is described: a build without scene depth asks for neither. And the window is to ask
  // before it closes, for as long as the editor is open.
  await openEditorOn(ctx.window, photo);
  await expectAsked("opened", ["getAssetDetailById", "fileVersion", "holdClosing", ...(lacks("depth") ? [] : ["renditionInfo", "computeDepth"])]);

  const panel = ctx.window.locator('[data-editor-panel="crop"]');
  await panel.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(async () => { const { width, height } = (await call("getState")).outputRect; return width / height; }).toBeCloseTo(1, 2);
  await expectAsked("cropped", ["holdClosing"]); // that there is something to lose now

  await panel.getByTestId("crop-done").click();
  await expect(panel).toHaveCount(0);
  expect(await panelOf(ctx.window)).toBe(null);
  await expectAsked("done", ["listSystemFonts"]);

  const file = path.join(out, "cropped.jpg");
  await call("saveAs", file);
  expect(fs.existsSync(file)).toBe(true);
  // Nothing late either: a second in which nothing is done.
  await ctx.window.waitForTimeout(1000);
  await expectAsked("saved", ["prepareEditRecipe", "fileVersion", "processAndSave", "quickRegister", "holdClosing"]);
  const made = async () => ({ thumbnails: await call("getFrameThumbsMade"), colours: await call("getWorkerReads", "palette") });
  expect(await made()).toEqual({ thumbnails: 0, colours: 0 });
  expect(scripts, "no other part of the app was loaded").toEqual([]);

  // Each of these is seen where there is one: the frame's panel has the templates and the
  // logos, and the LUTs are a part of their own.
  await openTool(ctx.window, "frame");
  await expect.poll(async () => Object.values(await made()).every((n) => n > 0), { timeout: 30_000 }).toBe(true);
  expect(await asked()).toEqual(expect.arrayContaining(["listFrameTemplates", "getFrameLogos", "getWatermarkProfile"]));
  // The logos of the user's are read once for all who show or draw them, and looked at again
  // the panel asks for nothing.
  expect((await asked()).filter((method) => method === "listPersonalLogos")).toHaveLength(1);
  await forgetAsked();
  await openTool(ctx.window, "photo");
  await openTool(ctx.window, "frame");
  await ctx.window.locator("[data-frame-my-logos='true']").click();
  await expect(ctx.window.locator("[data-my-logos='true']")).toBeVisible();
  await expectAsked("the frame's panel again", []);
  if (!lacks("lut")) {
    await openTool(ctx.window, "lut");
    await expect.poll(() => scripts.some((name) => name.startsWith("LutPanel"))).toBe(true);
  }
  // The rest with the layers panel as the run has it (helpers/app.js).
  await call("setLayersPanel", process.env.AFTERFRAME_E2E_LAYERS_PANEL === "open");
  await closeEditor(ctx.window);
});

const state = async () => {
  await call("waitForRender");
  return call("getState");
};
const button = (testId) => ctx.window.getByTestId(testId);
const focusedOn = () => ctx.window.evaluate(() => document.activeElement?.dataset?.testid ?? document.activeElement?.tagName);
const editorIsOpen = () => call("getEditorOpen");

// A photo whose edit has a template and a text of the user's, which is the last step.
async function openWithText(key) {
  if (await editorIsOpen()) await closeEditor(ctx.window);
  const [photo] = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));
  await openEditorOn(ctx.window, photo);
  await call("applyFramePreset", "camera-screen");
  await call("addTextLayer", "kept");
  await expect.poll(async () => (await state()).leaves.some(({ text }) => text === "kept")).toBe(true);
  if (key) await openTool(ctx.window, key);
}
// A key as the system sends it held down: one press and its repeats.
async function hold(key) {
  for (let i = 0; i < 5; i += 1) {
    await ctx.window.keyboard.down(key);
    await ctx.window.waitForTimeout(40);
  }
  await ctx.window.keyboard.up(key);
}
// The pointer pressed on a slider's thumb and moved to `to` (0 to 1) of its track, held there.
async function holdSlider(slider, to) {
  await slider.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await slider.boundingBox();
  const at = (share) => [x + 7 + (width - 14) * share, y + height / 2];
  const { mouse } = ctx.window;
  await mouse.move(...at(await slider.evaluate((el) => (el.value - el.min) / (el.max - el.min))));
  await mouse.down();
  await mouse.move(...at(to), { steps: 4 });
}

// The panel that is open, or the one called so; and the card it is in.
const card = (panel) => ctx.window.locator(panel ? `[data-editor-panel="${panel}"]` : "[data-editor-panel]");
const chrome = () => ctx.window.locator("[data-editor-wheel-scope='panel']");
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const words = () => ctx.window.locator("[data-text-editor]");
const templateCell = (id) => card("frame").locator(`[data-frame-template="${id}"] > button`);
// The rail's buttons that open something in this build, top to bottom, the photo's pages among
// them, and which of all of its buttons are lit. The button in a panel that closes it.
const NEEDS = { lut: "lut", cutout: "stickerExtract", repaint: "aiRepaint" };
const PHOTO_PAGES = Object.keys(NEEDS).filter((key) => !lacks(NEEDS[key]));
const RAIL = ["crop", "frame", ...PHOTO_PAGES, "split"];
const rail = () => ctx.window.locator("[data-photo-rail='true']");
const lit = () => rail().locator("[aria-pressed='true']").evaluateAll((all) => all.map((el) => el.dataset.testid));
const doneOf = (key) => ({ crop: "crop-done", split: "split-done" }[key] ?? "panel-done");
// Nothing selected, and no panel; the photo, and its own.
const NOTHING = { mode: "properties", page: null, panel: null, selectedIds: [] };
const PHOTO = { mode: "properties", page: null, panel: "photo", selectedIds: ["photo"] };
const forgetAsked = () => ctx.app.evaluate(() => { globalThis.asked = []; });
// Less what the frame's panel reads for its templates, as it is shown.
const TEMPLATES = ["getFrameLogos", "getWatermarkProfile", "listFrameTemplates", "listPersonalLogos"];
const askedForMore = async () => (await asked()).filter((method) => !TEMPLATES.includes(method));

async function open(photo, key) {
  if (await editorIsOpen()) await closeEditor(ctx.window);
  await openEditorOn(ctx.window, photo, key);
}
// The seeded photo of a camera whose logo the app has, 2400 × 1600.
async function openCanon(key) {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  await open(rows.find(({ stem }) => stem === "0Y1A6707-9"), key);
}
// One of a single colour, made for a test.
const GREY = { r: 70, g: 90, b: 110 };
async function openPlain(key) {
  const file = path.join(out, "plain.png");
  if (!fs.existsSync(file)) {
    await sharp({ create: { width: 1200, height: 900, channels: 3, background: GREY } }).png().toFile(file);
    await registerPhoto(ctx.window, file);
  }
  await open(file, key);
}
// Where on the page a point of the photo is, `fx` and `fy` of what the crop keeps of it.
async function onPhoto(fx = 0.5, fy = 0.5) {
  const at = await viewport().boundingBox();
  const { outputContentRect: photo } = await state();
  return [at.x + photo.x + photo.width * fx, at.y + photo.y + photo.height * fy];
}
// Beside it, while the view is fitted.
async function besideIt() {
  const { clear } = await stageBox(ctx.window);
  return [clear.x + 8, clear.y + clear.height / 2];
}
const click = async (at) => ctx.window.mouse.click(...await at);
async function drag([x, y], [dx, dy]) {
  const { mouse } = ctx.window;
  await mouse.move(x, y);
  await mouse.down();
  await mouse.move(x + dx, y + dy, { steps: 4 });
  await mouse.up();
}
// `act`, and how many steps of the edit that was, once no more are on their way. → the state
async function steps(count, what, act) {
  const { historyIndex } = await state();
  await act();
  await expect.poll(async () => (await state()).historyIndex - historyIndex, { message: what, timeout: 15_000 }).toBe(count);
  return state();
}
// Back to where the edit was, by undo.
async function backTo(historyIndex) {
  while ((await state()).historyIndex > historyIndex) await call("undo");
}
// A sticker in the library, and its cell on the stickers page.
const saveMoon = () => ctx.window.evaluate(async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
  canvas.getContext("2d").fillRect(0, 0, 60, 40);
  const bytes = new Uint8Array(await (await new Promise((resolve) => { canvas.toBlob(resolve); })).arrayBuffer());
  await window.mediaWorkspace.stickerSave({ bytes, name: "Moon" });
});
const moonCell = () => card("stickers").getByRole("button", { name: "Moon", exact: true }).first();
// The bar's Sticker opens the library where the build has the stickers: on Windows the button is
// greyed. A picture is put on the photo from a file then, which every build has.
const HAS_LIBRARY = !lacks("stickerExtract");
async function chooseMoonFile() {
  const file = path.join(out, "Moon.png");
  await sharp({ create: { width: 60, height: 40, channels: 3, background: "#000000" } }).png().toFile(file);
  await answerDialog(file);
}
// What is drawn that is a picture of the user's: not the template's, no logo.
const picturesIn = ({ leaves }) => leaves.filter((leaf) => leaf.type === "image" && !leaf.template && !isCameraLogo(leaf) && !isPersonalLogo(leaf));
// The LUT "Swap", there from the first test that needs it; and more of them than their list
// shows at once, each of which changes next to nothing. An open editor reads them once.
const readLutsAgain = async () => { if (await editorIsOpen()) await call("refreshLuts"); };
async function addSwap() {
  if (fs.existsSync(path.join(out, "Swap pack"))) return;
  await addSwapLut(ctx.window, out);
  await readLutsAgain();
}
async function addLooks() {
  const pack = path.join(out, "Many looks");
  if (fs.existsSync(pack)) return;
  fs.mkdirSync(pack);
  for (let i = 10; i < 50; i += 1) {
    fs.writeFileSync(path.join(pack, `Look ${i}.cube`), `LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 0.999${i}\n`);
  }
  await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  await readLutsAgain();
}
const press = (keys) => ctx.window.keyboard.press(keys);
// What the system's dialog answers from now on: this file, or null for Cancel.
const answerDialog = (file) => ctx.app.evaluate(({ dialog }, chosen) => {
  dialog.showOpenDialog = async () => ({ canceled: !chosen, filePaths: chosen ? [chosen] : [] });
}, file);

// ── What is where ────────────────────────────────────────────────────────────

test("the rail and its panel are at the right, the bar under the middle of the stage, and the photo is clear of them and stays where it is as a panel comes and goes", async () => {
  await openCanon("none");
  for (const [key, cap] of Object.entries(NEEDS)) {
    if (!lacks(cap)) await expect(button(`tool-${key}`)).not.toHaveAttribute("aria-disabled", "true");
    else if (key === "lut") await expect(button("tool-lut")).toHaveCount(0);
    else await expect(button(`tool-${key}`)).toHaveAttribute("aria-disabled", "true");
  }
  await expect(chrome()).toBeHidden();
  const [view, strip, bar] = await Promise.all([viewport(), rail(), ctx.window.locator("[data-insert-bar='true']")].map((it) => it.boundingBox()));
  const { outputContentRect: photo, placement } = await state();
  const [right, bottom] = [(box) => box.x + box.width, (box) => box.y + box.height];
  expect(right(view) - right(strip)).toBeCloseTo(8, 0);
  expect(strip.y - view.y).toBeCloseTo(8, 0);
  expect(strip.width).toBeCloseTo(46, 0);
  expect(bar.x + bar.width / 2).toBeCloseTo(view.x + placement.centerX, 0);
  expect(bottom(view) - bottom(bar)).toBeCloseTo(12, 0);
  expect(view.y + bottom(photo), "the photo ends over the bar").toBeLessThan(bar.y);

  for (const key of ["photo", "artboard", "frame"]) {
    await openTool(ctx.window, key);
    const panel = await chrome().boundingBox();
    expect(panel.width, key).toBeCloseTo(300, 0);
    expect(strip.x - right(panel), key).toBeCloseTo(8, 0);
    expect(panel.y - strip.y, key).toBeCloseTo(0, 0);
    expect(bottom(view) - bottom(panel), key).toBeCloseTo(8, 0);
    expect(view.x + right(photo), `${key}: the photo ends before it`).toBeLessThan(panel.x);
    expect(await rail().boundingBox(), key).toEqual(strip);
    expect((await state()).outputContentRect, key).toEqual(photo);
  }
});

test("a tool's button opens its panel and is the one that is lit; pressed again, or by Done, that is closed; a photo opens in Crop, which Escape closes", async () => {
  await openCanon();
  expect([await state(), await lit()]).toMatchObject([{ mode: "crop", page: null, panel: "crop", selectedIds: [], historyIndex: 0 }, ["tool-crop"]]);
  const isClosed = async (by) => {
    expect(await state(), by).toMatchObject({ ...NOTHING, historyIndex: 0 });
    expect(await lit(), by).toEqual([]);
    await expect(card(), by).toHaveCount(0);
    await expect(chrome(), by).toBeHidden();
  };
  await press("Escape");
  await isClosed("Escape in Crop");
  for (const key of RAIL) {
    for (const closes of [`tool-${key}`, doneOf(key)]) {
      await button(`tool-${key}`).click();
      await expect(card(key)).toBeVisible();
      expect([await panelOf(ctx.window), await lit()]).toEqual([key, [`tool-${key}`]]);
      await button(closes).click();
      await isClosed(`${key}, by ${closes}`);
    }
  }
  // The bar's one page is none of the rail's.
  if (HAS_LIBRARY) {
    for (const closes of ["insert-sticker", "panel-done"]) {
      await button("insert-sticker").click();
      await expect(card("stickers")).toBeVisible();
      await expect(button("insert-sticker")).toHaveAttribute("aria-pressed", "true");
      expect(await lit()).toEqual([]);
      await button(closes).click();
      await isClosed(`the stickers, by ${closes}`);
      await expect(button("insert-sticker")).toHaveAttribute("aria-pressed", "false");
    }
  }
  // From one straight to the next.
  for (const key of RAIL) {
    await button(`tool-${key}`).click();
    await expect(card(key)).toBeVisible();
    expect([await panelOf(ctx.window), await lit()]).toEqual([key, [`tool-${key}`]]);
  }
  expect((await state()).historyIndex).toBe(0);
});

const topCard = (testId) => ctx.window.locator(`[data-header-popover="${testId}"]`);

test("the top bar: undo and redo, the size the edit is saved at and the photo's versions, each in a card that Escape and a press elsewhere close alone", async () => {
  await openCanon();
  const title = ctx.window.locator(".editor-header-title");
  const [undo, redo] = [button("editor-undo"), button("editor-redo")];
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await expect(title).toContainText("· 2400 × 1600 · Crop 2400 × 1600");
  await steps(1, "cropped", () => card("crop").getByRole("button", { name: "1:1", exact: true }).click());
  await expect(title).toContainText("· 2400 × 1600 · Crop 1600 × 1600");
  await expect(redo).toBeDisabled();
  expect(await steps(-1, "undone", () => undo.click())).toMatchObject({ mode: "crop", historyIndex: 0 });
  await expect(undo).toBeDisabled();
  await expect(title).toContainText("· Crop 2400 × 1600");
  await steps(1, "redone", () => redo.click());
  await expect(redo).toBeDisabled();
  await button("crop-done").click();
  await expect(title).toContainText("· 1600 × 1600");
  await expect(title).not.toContainText("Crop");
  await steps(-1, "undone with no panel open", () => undo.click());
  await expect(title).toContainText("· 2400 × 1600");

  // The size: a step of the edit, and the file's.
  const size = topCard("export-menu");
  await expect(button("export-menu")).toHaveText("Original");
  await button("export-menu").click();
  await expect(size.locator('[data-export-size="native"]')).toHaveAttribute("aria-pressed", "true");
  await expect(size.locator('[data-export-size="4096"]'), "past the photo's own size").toBeDisabled();
  await steps(1, "2048 px", () => size.locator('[data-export-size="2048"]').click());
  await expect(button("export-menu")).toHaveText("Long edge 2048");
  await press("Escape");
  await expect(size).toHaveCount(0);
  expect(await state()).toMatchObject(NOTHING);
  const file = path.join(out, "long-edge.jpg");
  await call("saveAs", file);
  const saved = await readRaw(file);
  expect(saved.width).toBe(2048);
  await expect(title).toContainText(`· ${saved.width} × ${saved.height}`);

  // The versions, under the photo's name: of this one there is the original.
  const versions = topCard("versions-menu");
  await button("versions-menu").click();
  await expect(versions.locator("[data-version]")).toHaveCount(1);
  await expect(versions.getByTestId("version-use")).toHaveAttribute("aria-pressed", "true");
  await expect(versions.getByTestId("version-use")).toContainText("Original");
  await expect(versions.getByTestId("image-new-version")).toBeVisible();
  await click(besideIt());
  await expect(versions).toHaveCount(0);

  // Escape is the card's while there is one, not Crop's nor Split's.
  for (const [key, opens] of [["crop", "versions-menu"], ["split", "export-menu"]]) {
    await button(`tool-${key}`).click();
    await expect(card(key)).toBeVisible();
    await button(opens).click();
    await expect(topCard(opens)).toBeVisible();
    // The panels of a split have sizes of their own: it is for the preset only.
    if (key === "split") {
      await expect(size.getByRole("combobox", { name: "Export preset" })).toBeVisible();
      await expect(size.locator("[data-export]")).toHaveCount(0);
    }
    await press("Escape");
    await expect(topCard(opens)).toHaveCount(0);
    expect(await panelOf(ctx.window), key).toBe(key);
  }
  await press("Escape");
  expect(await state()).toMatchObject(NOTHING);
});

test("by the keys a card of the top bar has the focus on its first control, and gives it back to its button; Undo keeps it while there is more to undo", async () => {
  await openCanon("none");
  const size = topCard("export-menu");
  await pressOn("export-menu");
  await isFocusIn('[data-export-size="native"]');
  await steps(1, "2048 px", async () => {
    await size.locator('[data-export-size="2048"]').focus();
    await press("Enter");
  });
  await expect(size, "it stays open").toBeVisible();
  await press("Escape");
  await expect(size).toHaveCount(0);
  await isFocusOn("export-menu");
  await pressOn("export-menu");
  await isFocusIn('[data-export-size="native"]');
  await steps(1, "its own size again", () => press("Enter"));
  await press("Escape");
  await isFocusOn("export-menu");

  await steps(-1, "undone", () => pressOn("editor-undo"));
  await isFocusOn("editor-undo");
  await expect(button("export-menu")).toHaveText("Long edge 2048");

  // Tab past either end of a card goes on from its button.
  await pressOn("versions-menu");
  await isFocusOn("image-new-version");
  await press("Shift+Tab");
  await expect(topCard("versions-menu")).toHaveCount(0);
  await isFocusOn("versions-menu");
  await press("Enter");
  await isFocusOn("image-new-version");
  await press("Tab");
  await isFocusOn("version-use");
  await press("Tab");
  await expect(topCard("versions-menu")).toHaveCount(0);
  await isFocusOn("versions-menu");
});

// ── What is in hand ──────────────────────────────────────────────────────────

test.describe("Escape with a slider held", () => {
  const SLIDERS = {
    "the photo's corners": {
      testId: "frame-photo-radius",
      // A frame of no camera: on one's display the photo has the display's corners.
      open: async () => {
        await call("applyFramePreset", "bar-id");
        await expect.poll(async () => mockupOf(await state())).toBe(null);
        await openTool(ctx.window, "photo");
      },
      value: async () => (await state()).photo.style?.radius ?? 0,
    },
    "the camera's exposure": {
      testId: "frame-mockup-exposure",
      open: () => openTool(ctx.window, "frame"),
      value: async () => mockupOf(await state()).exposure,
    },
    "a LUT's strength": {
      testId: "lut-strength",
      open: async () => {
        await openTool(ctx.window, "lut");
        await ctx.window.locator("[data-lut-cell][data-lut-name='Swap']").last().click();
        await expect.poll(async () => (await call("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);
      },
      value: async () => { await call("waitForRender"); return (await call("getLutState")).lut.strength; },
    },
  };
  const HOLDS = {
    pointer: async (slider) => {
      await holdSlider(slider, 0.75);
      return () => ctx.window.mouse.up();
    },
    "arrow key": async (slider) => {
      await slider.focus();
      // One of them moves it, wherever it stands.
      for (let i = 0; i < 6; i += 1) await ctx.window.keyboard.down("ArrowRight");
      for (let i = 0; i < 3; i += 1) await ctx.window.keyboard.down("ArrowLeft");
      return async () => { for (const key of ["ArrowLeft", "ArrowRight"]) await ctx.window.keyboard.up(key); };
    },
  };

  test.beforeAll(async () => {
    if (!lacks("lut")) await addSwap();
  });

  for (const [what, { testId, open, value }] of Object.entries(SLIDERS)) {
    for (const [by, hold] of Object.entries(HOLDS)) {
      test(`${what}, by the ${by}: the value is a step, and one undo takes back that alone`, async () => {
        test.skip(testId === "lut-strength" && lacks("lut"), "no LUTs in this build");
        await openWithText();
        await open();
        await expect(button(testId)).toBeEnabled();
        const [was, { historyIndex }] = [await value(), await state()];

        const letGo = await hold(button(testId));
        await expect.poll(value).not.toBe(was);
        const held = await value();
        expect((await state()).historyIndex, "live, and no step yet").toBe(historyIndex);

        await ctx.window.keyboard.press("Escape");
        await expect(button(testId)).toHaveCount(0);
        expect([await value(), (await state()).historyIndex]).toEqual([held, historyIndex + 1]);
        await ctx.window.mouse.move(700, 500);
        await letGo();
        expect([await value(), (await state()).historyIndex], "the release adds nothing").toEqual([held, historyIndex + 1]);

        await call("undo");
        const undone = await state();
        expect([await value(), undone.historyIndex]).toEqual([was, historyIndex]);
        expect(undone.leaves.some(({ text }) => text === "kept")).toBe(true);
        await call("redo");
        expect(await value()).toBe(held);
      });
    }
  }
});

test("Escape held down is one press: it closes the page or the mode, not the editor with the edit that is not saved", async () => {
  await openWithText();
  const [kept] = (await state()).selectedIds;
  for (const key of [...(HAS_LIBRARY ? ["stickers"] : []), ...PHOTO_PAGES, "crop", "split"]) {
    await openTool(ctx.window, key);
    await hold("Escape");
    expect(await state(), key).toMatchObject({ mode: "properties", page: null, panel: "layer", selectedIds: [kept] });
  }
  // From the page's search too, which has Escape for itself.
  if (HAS_LIBRARY) {
    await openTool(ctx.window, "stickers");
    await ctx.window.locator('[data-editor-panel="stickers"] input').click();
    await hold("Escape");
    expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds: [kept] });
  }
  // Pressed again it is the next one: what is selected is let go of, and with it its panel.
  for (const key of ["inspect", "frame"]) {
    await openTool(ctx.window, key);
    await hold("Escape");
    await expect.poll(state, key).toMatchObject(NOTHING);
    expect(await editorIsOpen()).toBe(true);
  }
});

test("Escape with the handwriting's dialog open closes that, also from the field behind it; its own focus goes back to where it was opened", async () => {
  await openWithText("inspect");
  const { selectedIds } = await state();
  const dialog = button("handwriting-text-input");
  const field = card("layer").locator("textarea");
  const openIt = async () => {
    await button("text-handwriting").focus();
    await ctx.window.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
  };
  const isClosed = async () => {
    await expect(dialog).toHaveCount(0);
    expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds });
  };
  await openIt();
  await field.focus();
  await ctx.window.keyboard.press("Escape");
  await isClosed();
  await expect(field).toBeFocused();

  await openIt();
  await dialog.focus();
  await ctx.window.keyboard.press("Escape");
  await isClosed();
  expect(await focusedOn()).toBe("text-handwriting");
  // Its close button is the control before the words.
  await openIt();
  await dialog.focus();
  await ctx.window.keyboard.press("Shift+Tab");
  await ctx.window.keyboard.press("Enter");
  await isClosed();
  expect(await focusedOn()).toBe("text-handwriting");
});

test("the insert bar's Text has the keys' focus back from a text they asked for, not from one the mouse did on the same button", async () => {
  await openWithText();
  const words = ctx.window.locator("[data-text-editor]");
  await button("insert-text").focus();
  await ctx.window.keyboard.press("Enter");
  await expect(words).toBeFocused();
  await ctx.window.keyboard.press("Escape");
  await expect(words).toHaveCount(0);
  expect(await focusedOn()).toBe("insert-text");

  await insert(ctx.window, "text");
  await expect(words).toBeFocused();
  await ctx.window.keyboard.press("Escape");
  await expect(words).toHaveCount(0);
  expect(await focusedOn()).toBe("BODY");
});

test.describe("a picture from a file", () => {
  const RED = { r: 220, g: 20, b: 20 };
  const BLUE = { r: 20, g: 20, b: 220 };
  let file;
  const write = (background) => sharp({ create: { width: 600, height: 400, channels: 3, background } }).png().toFile(file);
  const inserted = async () => picturesIn(await state());
  // Pressed for; → what chooses the file in the system's dialog.
  async function ask() {
    await ctx.app.evaluate(({ dialog }) => {
      globalThis.choose = null;
      dialog.showOpenDialog = () => new Promise((resolve) => { globalThis.choose = (chosen) => resolve({ canceled: false, filePaths: [chosen] }); });
    });
    await insert(ctx.window, "image");
    await expect.poll(() => ctx.app.evaluate(() => !!globalThis.choose)).toBe(true);
    return () => ctx.app.evaluate((_electron, chosen) => globalThis.choose(chosen), file);
  }
  async function saved(name) {
    const to = path.join(out, name);
    await call("saveAs", to);
    const raw = await readRaw(to);
    return pixelAt(raw, Math.round(raw.width / 2), Math.round(raw.height / 2));
  }
  const isOf = ([r, , b], { r: red, b: blue }) => Math.abs(r - red) < 12 && Math.abs(b - blue) < 12;

  test.beforeAll(() => { file = path.join(out, "Paris.png"); });

  test("that comes with a slider held, or a number typed, waits for the hand to let go", async () => {
    await write(RED);
    await openWithText();
    await call("applyFramePreset", "bar-id");
    await expect.poll(async () => mockupOf(await state())).toBe(null);
    await openTool(ctx.window, "photo");
    let choose = await ask();
    const before = await state();
    await holdSlider(button("frame-photo-radius"), 0.5);
    await choose();
    await ctx.window.waitForTimeout(800);
    expect(await state()).toMatchObject({ historyIndex: before.historyIndex, panel: "photo" });
    expect(await inserted()).toHaveLength(0);
    await ctx.window.mouse.up();
    await expect.poll(async () => (await inserted()).length).toBe(1);
    // The slider's step, and the picture's after it.
    const after = await state();
    expect([after.historyIndex, after.panel, after.photo.style.radius > 0]).toEqual([before.historyIndex + 2, "layer", true]);
    await call("undo");
    expect(await inserted()).toHaveLength(0);
    expect((await state()).photo.style.radius).toBe(after.photo.style.radius);

    await openTool(ctx.window, "photo");
    choose = await ask();
    const corners = card("photo").locator('input[type="number"]').first();
    await corners.focus();
    await ctx.window.keyboard.type("12");
    await choose();
    await ctx.window.waitForTimeout(800);
    expect([await inserted(), (await state()).panel]).toEqual([[], "photo"]);
    await ctx.window.keyboard.press("Enter");
    await expect.poll(async () => (await inserted()).length).toBe(1);
    expect((await state()).photo.style.radius).toBe(12);
  });

  test("is as it was chosen, whatever becomes of its file, and as it is now where it is chosen again", async () => {
    await write(RED);
    if (await editorIsOpen()) await closeEditor(ctx.window);
    const [photo] = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));
    await openEditorOn(ctx.window, photo);
    await (await ask())();
    await expect.poll(async () => (await inserted()).length).toBe(1);
    await write(BLUE);
    expect(isOf(await saved("red.png"), RED)).toBe(true);
    // The layer it was chosen for is there still.
    await (await ask())();
    await expect.poll(async () => (await inserted()).length).toBe(2);
    fs.rmSync(file);
    expect(isOf(await saved("blue.png"), BLUE)).toBe(true);
  });
});

test("AI Repaint keeps its prompt while another page of the photo is open", async () => {
  test.skip(lacks("aiRepaint"), "no AI repaint in this build");
  await openWithText("repaint");
  const prompt = ctx.window.getByPlaceholder("Enter a one-time prompt...");
  await prompt.fill("make it dusk");
  await openTool(ctx.window, lacks("lut") ? "frame" : "lut");
  await expect(prompt).toBeHidden();
  await openTool(ctx.window, "repaint");
  await expect(prompt).toBeVisible();
  await expect(prompt).toHaveValue("make it dusk");
});

test.describe("each panel", () => {
  const PANELS = [...RAIL, "artboard", ...(HAS_LIBRARY ? ["stickers"] : [])];
  const isWash = ({ type, shape }) => type === "shape" && shape !== "star";
  // The panel of a selection, by what is selected.
  const SELECTED = {
    layer: ({ leaves: layers }) => [layers.find(({ text }) => text === "kept").id],
    shape: ({ leaves: layers }) => [layers.find(({ shape }) => shape === "star").id],
    wash: ({ leaves: layers }) => [layers.find(isWash).id],
    picture: ({ leaves: layers }) => [layers.find(({ type, template }) => type === "image" && !template).id],
    multi: ({ leaves: layers }) => layers.filter((leaf) => leaf.text === "kept" || isWash(leaf)).map(({ id }) => id),
  };

  async function openAll() {
    await openWithText();
    await insert(ctx.window, "shape");
    await insert(ctx.window, "shape", "star");
    if (HAS_LIBRARY) {
      await saveMoon();
      await openTool(ctx.window, "stickers");
      await moonCell().click();
    } else {
      await chooseMoonFile();
      await insert(ctx.window, "image");
    }
    await expect.poll(async () => (await state()).panel).toBe("layer");
    // A text with all there is of a look: each part has its own rows.
    await call("selectLayers", SELECTED.layer(await state()));
    for (const name of ["Stroke", "Background", "Shadow", "Glow"]) {
      const part = card().getByRole("switch", { name, exact: true });
      if ((await part.getAttribute("aria-checked")) === "false") await part.click();
      await expect(part).toBeChecked();
    }
  }
  async function eachPanel(check) {
    for (const key of PANELS) {
      await openTool(ctx.window, key);
      await call("waitForRender");
      await check(key);
    }
    for (const [key, ids] of Object.entries(SELECTED)) {
      await openTool(ctx.window, "none");
      await call("selectLayers", ids(await state()));
      await call("waitForRender");
      await check(key);
    }
    // On a camera's display the photo has the display's corners, and its panel no rows.
    await call("applyFramePreset", "bar-id");
    await expect.poll(async () => mockupOf(await state())).toBe(null);
    await openTool(ctx.window, "photo");
    await call("waitForRender");
    await check("photo");
  }

  test("has a name for every control", async () => {
    await openAll();
    const nameless = {};
    await eachPanel(async (key) => {
      let lines = [];
      // The cut-out's is empty until its picture is there.
      await expect.poll(async () => { lines = (await card().ariaSnapshot()).split("\n"); return lines.length; }, { message: key }).toBeGreaterThan(2);
      const found = lines.filter((line) => /^\s*- '?(button|spinbutton|slider|combobox|switch|checkbox|textbox|radio)\b(?! ")/.test(line));
      if (found.length) nameless[key] = found.map((line) => line.trim());
    });
    expect(nameless).toEqual({});
  });

  test("shows the control the keys come to, over what stands at its foot", async () => {
    await openAll();
    await sizeWindow(ctx.app, ctx.window, [1080, 720]);
    const covered = {};
    await eachPanel(async (key) => {
      await button("tool-split").focus(); // the rail's last, right before the panel
      let isOver = false;
      for (let i = 0; i < 200 && !isOver; i += 1) {
        await ctx.window.keyboard.press("Tab");
        const at = await ctx.window.evaluate(() => {
          const panel = document.querySelector("[data-editor-panel]");
          const control = document.activeElement;
          if (!panel.contains(control)) return null;
          const list = control.closest(".overflow-y-auto");
          // At its left end: a strip of cells may show the one at its right in part.
          const { left, bottom } = control.getBoundingClientRect();
          const over = document.elementFromPoint(left + 4, bottom - 1);
          return { name: control.getAttribute("aria-label") || control.title || control.textContent || control.outerHTML.slice(0, 160), isCovered: !!list && !!over && !list.contains(over) };
        });
        expect(at || i, `${key}: the panel is next for the keys`).toBeTruthy();
        isOver = !at;
        if (at?.isCovered) (covered[key] ??= []).push(at.name);
      }
      expect(isOver, `${key}: the keys came to its end`).toBe(true);
    });
    expect(covered).toEqual({});
  });
});

// ── The way from panel to panel ──────────────────────────────────────────────

test("with the mouse: the rail, the photo and the bar lead to all there is, each way leads back, and each thing done is a step", async () => {
  await saveMoon();
  await openCanon();
  const opened = await call("getDocument");
  await steps(1, "cropped", () => card("crop").getByRole("button", { name: "1:1", exact: true }).click());
  await button("crop-done").click();
  expect(await state()).toMatchObject(NOTHING);

  // A click on the photo selects it, one beside it lets go of it; a drag moves the view and
  // nothing else; a double click fits the view again.
  const { viewTransform: fitted } = await state();
  for (const [selects, shown] of [[onPhoto, PHOTO], [besideIt, NOTHING]]) {
    await click(selects());
    expect(await state()).toMatchObject(shown);
    await drag(await onPhoto(), [90, 40]);
    const moved = await state();
    expect(moved).toMatchObject(shown);
    expect(moved.viewTransform).not.toEqual(fitted);
    await ctx.window.mouse.dblclick(...await onPhoto());
    await expect.poll(async () => (await state()).viewTransform).toEqual(fitted);
    expect(await state()).toMatchObject(PHOTO);
  }
  // What was selected before a page of the photo is again once it is closed.
  for (const key of PHOTO_PAGES) {
    await button(`tool-${key}`).click();
    expect(await state()).toMatchObject({ mode: "properties", page: key, panel: key, selectedIds: ["photo"] });
    await button(`tool-${key}`).click();
    expect(await state()).toMatchObject(PHOTO);
  }
  expect((await state()).historyIndex).toBe(1);

  if (!lacks("lut")) {
    await addSwap();
    await button("tool-lut").click();
    await steps(1, "a LUT picked", () => card("lut").locator("[data-lut-cell][data-lut-name='Swap']").last().click());
    await expect(button("lut-selected-name")).toHaveText("Swap");
    await button("panel-done").click();
    expect(await state()).toMatchObject(PHOTO);
  }

  // Split, left by Done, has written no panels; nor is it left for a picture that is not chosen.
  await click(besideIt());
  await button("tool-split").click();
  expect(await state()).toMatchObject({ mode: "split", panel: "split", layersLocked: true, selectedIds: [] });
  // Its picture is under the LUT, whose file may be read again for that: few are kept, and
  // the list has read others since.
  await expect.poll(async () => (await call("getSplitState")).picture?.status, { timeout: 15_000 }).toBe("ready");
  await answerDialog(null);
  await forgetAsked();
  const { historyIndex: inSplit } = await state();
  await button("split-done").click();
  expect(await state()).toMatchObject({ ...NOTHING, layersLocked: false, historyIndex: inSplit });
  expect(await askedForMore()).toEqual([]);
  await button("tool-split").click();
  await insert(ctx.window, "image");
  await expect.poll(asked).toContain("pickLayerImage");
  expect(await state()).toMatchObject({ mode: "split", panel: "split", leaves: [], historyIndex: inSplit });

  // From Split too a text is put in, in Properties.
  const written = await steps(2, "a text, and its words", async () => {
    await insert(ctx.window, "text");
    await expect(words()).toBeFocused();
    await ctx.window.keyboard.type("typed");
    await click(besideIt());
    await expect(words()).toHaveCount(0);
  });
  expect(written.leaves.map(({ text }) => text)).toEqual(["typed"]);
  expect(written).toMatchObject(NOTHING);

  await button("tool-frame").click();
  const FRAME = { mode: "properties", page: null, panel: "frame", selectedIds: ["frame"] };
  expect(await steps(1, "a frame", () => templateCell("bar-id").click())).toMatchObject(FRAME);
  await expect(templateCell("bar-id")).toHaveAttribute("aria-current", "true");
  // Opened again, the strip has the one that is on in sight.
  await button("panel-done").click();
  expect(await state()).toMatchObject(NOTHING);
  await button("tool-frame").click();
  await expect(templateCell("bar-id")).toHaveAttribute("aria-current", "true");
  await expect(templateCell("bar-id")).toBeInViewport();

  if (HAS_LIBRARY) await insert(ctx.window, "sticker");
  else await chooseMoonFile();
  const stuck = await steps(1, "a sticker", () => (HAS_LIBRARY ? moonCell().click() : insert(ctx.window, "image")));
  expect(stuck).toMatchObject({ page: null, panel: "layer", selectedIds: picturesIn(stuck).map(({ id }) => id) });
  const washed = await steps(1, "a wash", () => insert(ctx.window, "shape"));
  expect(washed).toMatchObject({ page: null, panel: "layer", selectedIds: [washed.leaves.find(({ type }) => type === "shape").id] });

  // Nothing else was a step, and all of them are taken back.
  expect(washed.historyIndex).toBe(lacks("lut") ? 6 : 7);
  await backTo(0);
  expect(await call("getDocument")).toEqual(opened);
});

test.describe("what is put in with something waiting", () => {
  // Both in one turn of the page: a pan by the wheel is a step 160 ms after its last move, a
  // LUT gone to by an arrow after 700.
  const inOneTurn = (first, then) => ctx.window.evaluate(async ([before, after]) => {
    const press = (key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: key.length === 1, bubbles: true, cancelable: true }));
    if (before === "wheel") {
      document.querySelector("[data-editor-viewport='true']").dispatchEvent(new WheelEvent("wheel", { deltaX: 40, bubbles: true, cancelable: true }));
    } else {
      press(before);
    }
    if (after.key) press(after.key);
    for (const id of after.press ?? []) {
      document.querySelector(`[data-testid="${id}"]`).click();
      await null; // a menu it opens is there, still in this turn
    }
  }, [first, then]);
  const PUT = {
    text: { press: ["insert-text"], adds: 1 },
    shape: { press: ["insert-shape", "shape-wash"], adds: 1 },
    image: { press: ["insert-image"], adds: 1 },
    paste: { key: "v", adds: 1 },
    frame: { press: ["tool-frame"], adds: 0 },
    ...(HAS_LIBRARY && { stickers: { press: ["insert-sticker"], adds: 0, page: "stickers" } }),
  };
  const FROM = {
    "a pan of the crop by the wheel": {
      first: "wheel", panel: "crop",
      waiting: async () => (await state()).photo.geometry.crop.cx,
    },
    "a LUT gone to by an arrow": {
      first: "ArrowRight", panel: "lut",
      waiting: async () => (await call("getLutState")).lut?.name ?? null,
    },
  };
  for (const [what, { first, panel, waiting }] of Object.entries(FROM)) {
    test(`${what}: it is a step of its own, before what is put in and before an undo`, async () => {
      test.skip(panel === "lut" && lacks("lut"), "no LUTs in this build");
      const file = path.join(out, "put-in.png");
      await sharp({ create: { width: 60, height: 40, channels: 3, background: GREY } }).png().toFile(file);
      if (panel === "lut") await addLooks();
      await openCanon();
      await call("setAspect", "1:1");
      await openTool(ctx.window, "none");
      const { id: copied } = await call("addTextLayer", "copied");
      await call("waitForRender"); // the keys go by what is on screen
      expect((await state()).selectedIds).toEqual([copied]);
      await ctx.window.keyboard.press("ControlOrMeta+c");
      const toPanel = async () => {
        await openTool(ctx.window, panel);
        if (panel === "lut") await expect(card("lut").locator("[data-lut-cell]").first()).toBeVisible();
      };
      await toPanel();
      const { historyIndex: base, leaves: { length: had } } = await state();
      const was = await waiting();

      // Cancel in the dialog leaves all as it is, the mode too.
      await answerDialog(null);
      await steps(1, "Cancel", () => inOneTurn(first, PUT.image));
      expect([(await state()).panel, (await state()).leaves.length]).toEqual([panel, had]);
      await backTo(base);
      await answerDialog(file);

      for (const [name, { adds, page = null, ...put }] of Object.entries(PUT)) {
        await toPanel();
        const now = await steps(1 + adds, name, () => inOneTurn(first, put));
        expect([name, now.leaves.length, now.page]).toEqual([name, had + adds, page]);
        if (name === "text") await ctx.window.keyboard.press("Escape");
        const then = await waiting();
        expect(then, name).not.toEqual(was);
        // Undone, what was put in is gone, and what waited is there.
        if (adds) {
          await call("undo");
          expect([name, (await state()).leaves.length, await waiting()]).toEqual([name, had, then]);
        }
        await call("undo");
        expect([name, (await state()).historyIndex, await waiting()]).toEqual([name, base, was]);
      }

      await toPanel();
      await inOneTurn(first, { key: "z" });
      await expect.poll(waiting, "undo takes it back").toEqual(was);
      expect((await state()).historyIndex).toBe(base);
      await call("redo");
      expect(await waiting(), "and it was a step").not.toEqual(was);
    });
  }
});

test("a drag of the crop goes on whatever is pressed meanwhile, on a bar and a rail that look as they did", async () => {
  await openCanon("photo");
  await button("tool-crop").click();
  const all = ctx.window.locator(":is([data-insert-bar='true'], [data-photo-rail='true']) button");
  const looks = () => all.evaluateAll((buttons) => buttons.map((el) => [el.className, el.getAttribute("aria-disabled"), el.getAttribute("aria-pressed")]));
  const [was, before] = [await looks(), await state()];
  await answerDialog(null);
  await forgetAsked();
  const { x, y, width, height } = await ctx.window.locator('[data-crop-handle="se"]').boundingBox();
  const { mouse } = ctx.window;
  await mouse.move(x + width / 2, y + height / 2);
  await mouse.down();
  await mouse.move(x + width / 2 - 80, y + height / 2 - 50, { steps: 4 });
  const held = await state();
  expect(held.photo.geometry.crop.w).toBeLessThan(before.photo.geometry.crop.w);
  expect(await looks()).toEqual(was);
  await ctx.window.evaluate(() => {
    for (const el of document.querySelectorAll("[data-insert-bar='true'] button, [data-photo-rail='true'] button, [data-testid='crop-done']")) el.click();
  });
  await ctx.window.keyboard.press("Escape");
  expect(await state()).toMatchObject({ mode: "crop", page: null, leaves: [], photo: { geometry: { crop: held.photo.geometry.crop } }, historyIndex: before.historyIndex });
  await mouse.up();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  expect((await state()).photo.geometry.crop).toEqual(held.photo.geometry.crop);
  await expectAsked("none of what was pressed, only that there is something to lose now", ["holdClosing"]);
});

test("in a small window with the layers panel open, a job's card and the Saved one leave the ruler, the crop's corner and the end of the panel's list to the hand", async () => {
  const jobs = IPC_METHODS.find(([method]) => method === "getActiveJobs")[1];
  // One that runs for as long as the test does.
  const running = (rows) => ctx.app.evaluate(({ ipcMain }, [channel, list]) => {
    globalThis.jobsAnswer ??= ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, list ? () => list : globalThis.jobsAnswer);
  }, [jobs, rows]);
  await openCanon();
  const { layersPanel } = await state();
  try {
    await atWindowSize(ctx, [1280, 720], async () => {
      await call("setLayersPanel", true);
      await running([{ jobId: "e2e", jobType: "import", status: "running", progress: 0.4 }]);
      // Named: the jobs asked for before, whose answer is still to come, do not leave it out.
      await ctx.window.evaluate(() => window.dispatchEvent(new CustomEvent("analysis:started", { detail: { jobId: "e2e", jobType: "import" } })));
      await call("saveAs", path.join(out, "with-a-card.jpg"));
      const cards = [button("job-dock-card"), button("toast-card").filter({ hasText: "Saved" })];
      for (const it of cards) await expect(it).toBeVisible({ timeout: 15_000 });

      const ruler = await button("angle-ruler").boundingBox();
      const { historyIndex, photo: { geometry: { crop } } } = await state();
      await ctx.window.mouse.click(ruler.x + ruler.width / 2 + (10 * ruler.width) / 90, ruler.y + 8);
      expect(await state()).toMatchObject({ photo: { geometry: { angle: 10 } }, historyIndex: historyIndex + 1 });
      const corner = await ctx.window.locator('[data-crop-handle="se"]').boundingBox();
      await drag([corner.x + corner.width / 2, corner.y + corner.height / 2], [-60, -40]);
      expect((await state()).photo.geometry.crop.w).toBeLessThan(crop.w);
      const scale = card("crop").getByRole("slider", { name: "Image scale" });
      await scale.scrollIntoViewIfNeeded();
      expect(await scale.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === el;
      }), "the last of the list, over the cards").toBe(true);
      for (const it of cards) await expect(it).toBeVisible();
      const [edge, ...from] = await Promise.all([card("crop"), ...cards].map(async (it) => (await it.boundingBox()).x));
      await button("crop-done").click({ timeout: 5000 });
      expect(await state()).toMatchObject(NOTHING);
      expect(Math.min(...from), "on the right card, not over the stage").toBeGreaterThanOrEqual(edge);
    });
  } finally {
    await running(null);
    await call("setLayersPanel", layersPanel.open);
  }
  await expect(button("job-dock-card")).toHaveCount(0, { timeout: 15_000 });
});

// ── By the keys ──────────────────────────────────────────────────────────────

async function pressOn(testId, key = "Enter") {
  await button(testId).focus();
  await press(key);
}
const isFocusIn = (selector) => expect.poll(() => ctx.window.evaluate((sel) => !!document.activeElement?.closest(sel), selector), { message: `the focus in ${selector}` }).toBe(true);
const isFocusOn = (testId) => expect.poll(focusedOn).toBe(testId);

test("by the keys the focus stays on the button that opens, which closes too, and comes back to it from inside: by Done, and by Escape", async () => {
  await openCanon("none");
  const opens = [...RAIL.map((key) => [key, `tool-${key}`]), ...(HAS_LIBRARY ? [["stickers", "insert-sticker"]] : [])];
  for (const [key, by] of opens) {
    const goIn = async () => {
      await pressOn(by);
      expect((await state()).panel).toBe(key);
      await isFocusOn(by);
    };
    const isBack = async (how, focus = by) => {
      expect(await state(), `${key}, ${how}`).toMatchObject(NOTHING);
      await isFocusOn(focus);
    };
    for (const again of ["Enter", "Escape"]) {
      await goIn();
      await press(again);
      await isBack(`${again} on its button`);
    }
    await goIn();
    await pressOn(doneOf(key));
    await isBack("Done");
    // Escape in the frame's panel lets go of what is selected, the frame: nothing has the focus.
    await goIn();
    await pressOn(doneOf(key), "Escape");
    await isBack("Escape in it", key === "frame" ? "BODY" : by);
  }
  // The Crop a photo opens in was opened by none, and Done leads to its button all the same.
  await openCanon();
  await pressOn("crop-done");
  await isFocusOn("tool-crop");

  // Return held down is one press, whatever it hands the focus to.
  const HELD = [
    ...(lacks("lut") ? [] : [["tool-lut", { page: "lut" }], ["tool-lut", NOTHING]]),
    ["tool-frame", { panel: "frame" }], ["tool-frame", NOTHING],
    ["tool-crop", { mode: "crop" }], ["crop-done", NOTHING, "tool-crop"],
    ["tool-crop", { mode: "crop" }], ["tool-crop", NOTHING],
  ];
  const { historyIndex } = await state();
  for (const [on, there, focus = on] of HELD) {
    await button(on).focus();
    await hold("Enter");
    expect(await state(), `Return held on ${on}`).toMatchObject({ ...there, historyIndex });
    await isFocusOn(focus);
  }

  // The layers, then the bar, then the rail, then its panel.
  await openTool(ctx.window, "photo");
  await button("insert-text").focus();
  await press("Shift+Tab");
  await isFocusIn("[data-testid='layers-panel'], [data-testid='layers-panel-open']");
  await button("insert-shape").focus();
  await press("Tab");
  await isFocusOn("tool-crop");
  await button("tool-split").focus();
  await press("Tab");
  await isFocusIn('[data-editor-panel="photo"]');
});

test("by the keys the focus stays on what is still there, and goes on into the panel there is now where its own has gone", async () => {
  await saveMoon();
  await openCanon("none");
  await answerDialog(path.join(out, "put-in-by-key.png"));
  await sharp({ create: { width: 60, height: 40, channels: 3, background: GREY } }).png().toFile(path.join(out, "put-in-by-key.png"));
  await steps(1, "a wash, the last in Shape's menu", async () => {
    await pressOn("insert-shape");
    await isFocusOn("shape-rect");
    await press("End");
    await press("Enter");
  });
  await isFocusOn("insert-shape");
  await steps(1, "a picture", () => pressOn("insert-image"));
  await isFocusOn("insert-image");
  await steps(2, "a text and its words", async () => {
    await pressOn("insert-text");
    await expect(words()).toBeFocused();
    await ctx.window.keyboard.type("by key");
    await press("ControlOrMeta+Enter");
    await expect(words()).toHaveCount(0);
  });
  await isFocusOn("insert-text");

  if (HAS_LIBRARY) {
    await steps(1, "a sticker", async () => {
      await pressOn("insert-sticker");
      await moonCell().focus();
      await press("Enter");
    });
    await isFocusIn('[data-editor-panel="layer"]');
  } else {
    await steps(1, "a picture", () => pressOn("insert-image"));
  }
  // An undo that takes what a page was opened over closes it.
  if (HAS_LIBRARY) {
    await pressOn("insert-sticker");
    await isFocusOn("insert-sticker");
    expect((await state()).page).toBe("stickers");
  }
  await steps(-1, "the last one undone", () => press("ControlOrMeta+z"));
  await isFocusOn(HAS_LIBRARY ? "insert-sticker" : "insert-image");
  expect(await state()).toMatchObject(NOTHING);

  await steps(1, "a template", async () => {
    await pressOn("tool-frame");
    await templateCell("bar-id").focus();
    await press("Enter");
  });
  await expect(templateCell("bar-id")).toHaveAttribute("aria-current", "true");
  await expect(templateCell("bar-id")).toBeFocused();
  // Repaint is kept, hidden, with what it had the focus on.
  if (!lacks("aiRepaint")) {
    await pressOn("tool-repaint");
    await ctx.window.getByPlaceholder("Enter a one-time prompt...").focus();
    await isFocusIn('[data-editor-panel="repaint"]');
    await call("selectLayers", ["frame/model"]);
    await isFocusIn('[data-editor-panel="layer"]');
  }

  // The dot beside a control of the template's that was changed: on to the next control.
  await call("selectLayers", ["frame/model"]);
  await steps(1, "changed", () => card("layer").getByRole("button", { name: "I", exact: true }).click());
  const dot = card("layer").locator('[data-testid^="restore-"]');
  await expect(dot).toHaveCount(1);
  const next = await dot.evaluateHandle((el) => {
    const controls = [...el.closest("[data-editor-panel]").querySelectorAll(":is(textarea, input, select, button):not(:disabled)")];
    return controls[controls.indexOf(el) + 1];
  });
  await steps(1, "restored", async () => {
    await dot.focus();
    await press("Enter");
  });
  await expect(dot).toHaveCount(0);
  expect(await next.evaluate((el) => el === document.activeElement)).toBe(true);
});

test("Escape goes out of one thing at a time: a mode, a page from its search, words that stay, what is selected, the editor", async () => {
  await openCanon("photo");
  const { historyIndex } = await state();
  await button("tool-crop").click();
  expect((await state()).mode).toBe("crop");
  await press("Escape");
  expect(await state()).toMatchObject({ ...PHOTO, historyIndex });
  if (!lacks("lut")) {
    await addSwap();
    await button("tool-lut").click();
    await button("lut-search").fill("Swap");
    await press("Escape");
    expect(await state()).toMatchObject(PHOTO);
  }
  await press("Escape");
  expect(await state()).toMatchObject(NOTHING);
  await button("tool-split").click();
  expect((await state()).mode).toBe("split");
  await press("Escape");
  expect(await state()).toMatchObject({ ...NOTHING, historyIndex });

  await steps(2, "a text and its words", async () => {
    await insert(ctx.window, "text");
    await expect(words()).toBeFocused();
    await ctx.window.keyboard.type("they stay");
    await press("Escape");
    await expect(words()).toHaveCount(0);
  });
  const { leaves: [text], selectedIds } = await state();
  expect([text.text, selectedIds]).toEqual(["they stay", [text.id]]);

  await press("Escape");
  expect(await state()).toMatchObject(NOTHING);
  expect(await editorIsOpen()).toBe(true);
  // The text is in no file: that is asked about, a thing of its own to Escape.
  const question = ctx.window.locator("[data-layer='confirm']");
  await press("Escape");
  await expect(question).toBeVisible();
  await press("Escape");
  await expect(question).toHaveCount(0);
  expect(await editorIsOpen()).toBe(true);
  await press("Escape");
  await question.getByRole("button", { name: "Don’t Save" }).click();
  await expect.poll(editorIsOpen).toBe(false);
});

// ── What the panels say ──────────────────────────────────────────────────────

test("a template that comes late leaves what is open then as it is: the panel it was picked in, or a layer's", async () => {
  const LATE = {
    "the frame's panel still open": { meanwhile: () => {}, then: () => ({ panel: "frame", selectedIds: ["frame"] }) },
    "a layer picked": { meanwhile: (text) => call("selectLayers", [text]), then: (text) => ({ panel: "layer", selectedIds: [text] }) },
  };
  for (const [what, { meanwhile, then }] of Object.entries(LATE)) {
    // Opened for each: a logo that is there is not waited for again.
    await openCanon("none");
    await call("addTextLayer", "kept");
    const { leaves: [{ id: text }], historyIndex } = await state();
    await call("selectLayers", []);
    await openTool(ctx.window, "frame");
    await expect(templateCell("bar-id")).toBeVisible({ timeout: 15_000 });
    await call("holdResource", "logos", 3000);
    try {
      await templateCell("bar-id").click();
      await meanwhile(text);
      // As it is: state() waits for the logos.
      expect((await call("getState")).historyIndex, `${what}: not on yet`).toBe(historyIndex);
      await expect.poll(async () => (await state()).historyIndex, { message: what, timeout: 15_000 }).toBe(historyIndex + 1);
    } finally {
      await call("holdResource", "logos", null);
    }
    expect(await state(), what).toMatchObject({ mode: "properties", page: null, ...then(text) });
  }
});

test("the photo's panel has its corners always, its shadow and border once the file shows them", async () => {
  await openPlain("photo");
  const ROWS = {
    corners: '[data-testid="frame-photo-radius"]', shadow: '[data-testid="frame-photo-shadow"]', border: '[data-frame-inner-border="true"]',
  };
  const rows = () => card("photo").evaluate((panel, all) => Object.keys(all).filter((name) => panel.querySelector(all[name])), ROWS);
  expect(await rows()).toEqual(["corners"]);
  // The artboard of the photo's own ratio is no larger than it.
  await call("setAspect", "1:1");
  await openTool(ctx.window, "artboard");
  await steps(1, "a ratio", () => card("artboard").locator("[data-frame-aspect]").getByRole("button", { name: "1:1", exact: true }).click());
  await openTool(ctx.window, "photo");
  expect(await rows()).toEqual(["corners"]);
  await expect(button("frame-photo-radius")).toBeEnabled();
  await steps(1, "round corners", async () => {
    await holdSlider(button("frame-photo-radius"), 0.5);
    await ctx.window.mouse.up();
  });
  // A shadow shows behind those.
  expect(await rows()).toEqual(["corners", "shadow"]);
  const file = path.join(out, "round.png");
  await call("saveAs", file);
  const saved = await readRaw(file);
  expect([saved.width, saved.height]).toEqual([900, 900]);
  expect(pixelAt(saved, 3, 3).slice(0, 3)).toEqual([255, 255, 255]);
  expect(pixelAt(saved, 450, 3).slice(0, 3)).toEqual([GREY.r, GREY.g, GREY.b]);
  await call("setPad", { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
  await call("waitForRender");
  expect(await rows()).toEqual(["corners", "shadow", "border"]);
  for (const name of Object.keys(ROWS)) await expect(card("photo").locator(ROWS[name]), name).toBeVisible();
});

test("nothing is drawn round the photo a LUT is judged by, and the LUTs' page, closed by a press beside it, comes back as it was", async () => {
  test.skip(lacks("lut"), "no LUTs in this build");
  await addSwap();
  await addLooks();
  await openCanon("photo");
  const outline = ctx.window.locator("[data-stage-outline]");
  await expect(outline).toHaveCount(0);
  await button("tool-lut").click();
  await expect(card("lut")).toBeVisible();
  await expect(outline).toHaveCount(0);

  const list = button("lut-list");
  const group = (name) => list.locator(`[data-lut-group="${name}"]`);
  const looks = group("Many looks").locator("[data-lut-cell]"); // one used lately is in a group of those too
  await expect(looks).toHaveCount(40);
  await group("Swap pack").getByRole("button").first().click();
  await expect(group("Swap pack").locator("[data-lut-cell]")).toHaveCount(0);
  const again = async () => {
    await click(besideIt());
    expect(await state()).toMatchObject(NOTHING);
    await button("tool-lut").click();
    await expect(list).toBeVisible();
  };
  await list.evaluate((el) => new Promise((scrolled) => {
    el.addEventListener("scroll", scrolled, { once: true });
    el.scrollTop = 400;
  }));
  await again();
  expect(await list.evaluate((el) => Math.round(el.scrollTop))).toBe(400);
  await expect(group("Swap pack").locator("[data-lut-cell]")).toHaveCount(0);
  await button("lut-search").fill("Look 1");
  await expect(looks).toHaveCount(10);
  await again();
  await expect(button("lut-search")).toHaveValue("Look 1");
  await expect(looks).toHaveCount(10);
  await button("panel-done").click();
  expect(await state()).toMatchObject(NOTHING);
  await expect(outline).toHaveCount(0);
});

// ── Opened again ─────────────────────────────────────────────────────────────

const detailOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
// A saved file, with its edit on the photo it was made of.
async function openEdited(file) {
  if (await editorIsOpen()) await closeEditor(ctx.window);
  expect(await call("openEditor", await detailOf(file), { from: "original" })).toMatchObject({ editing: "original" });
  await waitForEditor(ctx.window, { preview: true });
}

test("an edit of a RAW opened again: until its picture is there nothing opens and nothing is asked for, but Escape goes", async () => {
  test.setTimeout(120_000);
  const dir = path.join(out, "raw");
  fs.mkdirSync(dir);
  await writeSyntheticDng(path.join(dir, "held.dng"));
  await waitForMcp(ctx.mcpPort);
  expect(await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).toMatchObject({ status: "succeeded" });
  await open(await detailOf(path.join(dir, "held.dng")), "artboard");
  await call("setPad", { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
  const file = path.join(out, "held.jpg");
  await call("saveAs", file);
  await closeEditor(ctx.window);

  // The picture a RAW is edited on is held back.
  const channel = IPC_METHODS.find(([method]) => method === "rawEditSource")[1];
  await ctx.app.evaluate(({ ipcMain }, held) => {
    const answer = ipcMain._invokeHandlers.get(held);
    const gate = Promise.withResolvers();
    globalThis.readOn = gate.resolve;
    ipcMain.removeHandler(held);
    ipcMain.handle(held, async (...args) => {
      globalThis.asked.push("a picture of the RAW");
      await gate.promise;
      return answer(...args);
    });
  }, channel);
  const edited = await detailOf(file);
  const openHeld = async () => {
    await ctx.window.evaluate((item) => { void window.__afterframeTest.openEditor(item, { from: "original" }); }, edited);
    await expect(button("tool-crop")).toBeVisible({ timeout: 15_000 });
  };
  const opensNothing = async () => {
    for (const key of RAIL) await expect(button(`tool-${key}`)).toHaveAttribute("aria-disabled", "true");
  };
  const pressAll = (testIds) => ctx.window.evaluate((ids) => {
    for (const id of ids) document.querySelector(`[data-testid="${id}"]`).click();
  }, testIds);
  const ALL = [...RAIL.map((key) => `tool-${key}`), "insert-text", "insert-sticker", "insert-image", "insert-shape"];
  await answerDialog(null);
  await openHeld();
  await ctx.window.waitForTimeout(500);
  await forgetAsked();
  await opensNothing();
  await pressAll(ALL);
  expect(await call("getState")).toMatchObject({ ...PHOTO, leaves: [] });
  await press("Escape");
  await expect(card()).toHaveCount(0);
  await opensNothing();
  await pressAll(ALL);
  expect(await call("getState")).toMatchObject({ ...NOTHING, leaves: [] });
  expect(await askedForMore()).toEqual([]);
  await press("Escape");
  await expect.poll(editorIsOpen).toBe(false);

  await openHeld();
  await ctx.app.evaluate(() => globalThis.readOn());
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 30_000 });
  expect(await state()).toMatchObject({ ...PHOTO, board: { size: { pad: { top: 0.1 } } } });
  await expect(button("tool-crop")).not.toHaveAttribute("aria-disabled", "true");
  await button("tool-crop").click();
  expect((await state()).mode).toBe("crop");
});

// The last one: the app is started again in it.
test("a picture from outside the library: a file that is none says so, a template leaves it out, and it is in the edit opened again, upright, its own file gone", async () => {
  test.setTimeout(120_000);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-elsewhere-"));
  const [RED, BLUE] = [{ r: 220, g: 20, b: 20 }, { r: 20, g: 20, b: 220 }];
  // 600 × 400 in its file, red on the left: 400 × 600 as it is shown, red above.
  const picture = path.join(folder, "Turned.jpg");
  await sharp({ create: { width: 600, height: 400, channels: 3, background: RED } })
    .composite([{ input: { create: { width: 300, height: 400, channels: 3, background: BLUE } }, left: 300, top: 0 }])
    .withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toFile(picture);
  fs.writeFileSync(path.join(folder, "Broken.jpg"), "this is no picture");
  // Where its two halves are in a saved file.
  const halves = async (file) => {
    const saved = await readRaw(file);
    return [RED, BLUE].map(({ r, g, b }) => markCentroid(saved, [r, g, b], 24));
  };

  await openPlain("artboard");
  await call("applyFramePreset", "margin-tb");
  await expect.poll(async () => (await state()).historyIndex).toBeGreaterThan(0);
  await answerDialog(path.join(folder, "Broken.jpg"));
  const { historyIndex } = await state();
  await insert(ctx.window, "image");
  await expect(button("toast-card").filter({ hasText: "That picture could not be read" })).toContainText("Broken.jpg");
  expect(await state()).toMatchObject({ historyIndex, panel: "artboard" });

  await answerDialog(picture);
  const [layer] = picturesIn(await steps(1, "the picture", () => insert(ctx.window, "image")));
  expect(layer.natural).toEqual({ w: 400, h: 600 });

  await openTool(ctx.window, "frame");
  await button("frame-more").click();
  await ctx.window.locator("[data-save-frame-template]").click();
  await card("frame").locator("[data-frame-template-name] input").fill("Margins");
  await press("Enter");
  await expect(button("toast-card").filter({ hasText: "Saved as template" }))
    .toContainText("1 layer(s) exist only as pixels or as a file of yours and were left out");
  expect(JSON.stringify(await ctx.window.evaluate(() => window.mediaWorkspace.listFrameTemplates()))).not.toContain("edit-assets");

  if (!lacks("lut")) {
    await addSwap();
    await openTool(ctx.window, "lut");
    await steps(1, "a LUT", () => card("lut").locator("[data-lut-cell][data-lut-name='Swap']").last().click());
  }
  const file = path.join(out, "with-a-picture.png");
  await call("saveAs", file);
  const [red, blue] = await halves(file);
  expect(red.count).toBeGreaterThan(1000);
  expect([Math.abs(red.x - blue.x) < 1, red.y < blue.y - 10], "upright: the red half over the blue one").toEqual([true, true]);
  const isAsSaved = async (name) => {
    expect(picturesIn(await state())).toHaveLength(1);
    const again = path.join(out, name);
    await call("saveAs", again);
    expect(await halves(again), name).toEqual([red, blue]);
  };

  fs.rmSync(folder, { recursive: true });
  await openEdited(file);
  await isAsSaved("in-the-same-run.png");

  await collectCoverage(ctx.app); // the restart goes past closeApp
  await ctx.app.close();
  ctx = await launchApp({ testName: "editor-layout", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  scripts.length = 0;
  ctx.window.on("request", noteScript);
  await openEdited(file);
  await isAsSaved("after-a-restart.png");

  // The LUT it was saved with is on, and the list of them is not loaded for that: it is once its
  // page is opened, where that one is held.
  expect(await state()).toMatchObject(PHOTO);
  if (lacks("lut")) return;
  const lists = () => scripts.filter((name) => name.startsWith("LutPanel")).length;
  expect(lists()).toBe(0);
  await button("tool-lut").click();
  await expect(button("lut-selected-name")).toHaveText("Swap");
  expect(lists()).toBeGreaterThan(0);
  await steps(1, "its strength", async () => {
    await holdSlider(button("lut-strength"), 0.3);
    await ctx.window.mouse.up();
  });
  await steps(1, "taken off", () => button("lut-clear").click());
  await expect(button("lut-strength")).toHaveCount(0);
});
