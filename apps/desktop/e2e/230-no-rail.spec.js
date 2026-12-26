// The editor's right card, with no tools beside it to choose from.
//
// What someone who opens a photo, crops it, presses Done and saves it does not wait or pay
// for: the logos, the templates and their thumbnails, the photo's colours, the LUTs, the
// stickers and the AI repaint's providers are read by what shows them, and no sooner.
//
// And what is in the user's hand as a panel gives way to another: a slider held, Escape held,
// the keys' focus, a picture chosen that comes late, a prompt half written.
//
// Then the way from panel to panel: by the mouse, by the keys and by Escape, with something
// that waits to be a step, with a photo that is not there yet, and what each of them has kept
// when it is come back to, up to an edit opened again after a restart.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, collectCoverage, openEditorOn, openTool, waitForEditor, insert, closeEditor, galleryCards, sizeWindow, atWindowSize,
  importAndWait, waitForMcp, lacks,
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

let ctx;
let out;
// The parts of the app that were loaded.
const scripts = [];
const noteScript = (request) => { if (/\.js$/.test(new URL(request.url()).pathname)) scripts.push(path.basename(request.url())); };
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

test.beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-no-rail-"));
  // Open, the layers panel makes a picture of the photo for its row.
  ctx = await launchApp({ testName: "no-rail", layersPanel: "collapsed" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  ctx.window.on("request", noteScript);
  // Each method of the bridge the page calls, by its name. The computer's fonts are one of ours.
  await ctx.app.evaluate(({ ipcMain }, methods) => {
    globalThis.asked = [];
    for (const [method, channel] of methods) {
      const answer = method === "listSystemFonts" ? () => ["Remembered Sans"] : ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (...args) => { globalThis.asked.push(method); return answer(...args); });
    }
  }, IPC_METHODS);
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
  // file is described: a build without scene depth asks for neither.
  await openEditorOn(ctx.window, photo);
  await expectAsked("opened", ["getAssetDetailById", "fileVersion", ...(lacks("depth") ? [] : ["renditionInfo", "computeDepth"])]);

  const panel = ctx.window.locator('[data-editor-panel="crop"]');
  await panel.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(async () => { const { width, height } = (await call("getState")).outputRect; return width / height; }).toBeCloseTo(1, 2);
  await expectAsked("cropped", []);

  await panel.getByTestId("crop-done").click();
  await expect(panel).toHaveCount(0);
  await expectAsked("done", ["listSystemFonts"]);

  const file = path.join(out, "cropped.jpg");
  await call("saveAs", file);
  expect(fs.existsSync(file)).toBe(true);
  // Nothing late either: a second in which nothing is done.
  await ctx.window.waitForTimeout(1000);
  await expectAsked("saved", ["prepareEditRecipe", "fileVersion", "processAndSave", "quickRegister"]);
  const made = async () => ({ thumbnails: await call("getFrameThumbsMade"), colours: await call("getWorkerReads", "palette") });
  expect(await made()).toEqual({ thumbnails: 0, colours: 0 });
  expect(scripts, "no other part of the app was loaded").toEqual([]);

  // Each of these is seen where there is one: the artboard's panel has the templates and the
  // logos, and the LUTs are a part of their own.
  await openTool(ctx.window, "artboard");
  await expect.poll(async () => Object.values(await made()).every((n) => n > 0), { timeout: 30_000 }).toBe(true);
  expect(await asked()).toEqual(expect.arrayContaining(["listFrameTemplates", "getFrameLogos", "getWatermarkProfile"]));
  // The logos of the user's are read once for all who show or draw them, and looked at again
  // the panel asks for nothing.
  expect((await asked()).filter((method) => method === "listPersonalLogos")).toHaveLength(1);
  await forgetAsked();
  await openTool(ctx.window, "image");
  await openTool(ctx.window, "artboard");
  await expect(ctx.window.locator("[data-my-logos='true']")).toBeVisible();
  await expectAsked("the artboard again", []);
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

// The panel the card shows, or the one called so.
const card = (panel) => ctx.window.locator(panel ? `[data-editor-panel="${panel}"]` : "[data-editor-panel]");
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const words = () => ctx.window.locator("[data-text-editor]");
const templateCell = (panel, id) => card(panel).locator(`[data-frame-template="${id}"] > button`);
const PHOTO_ROWS = ["lut", "cutout", "repaint"].filter((key) => !lacks({ lut: "lut", cutout: "stickerExtract", repaint: "aiRepaint" }[key]));
const forgetAsked = () => ctx.app.evaluate(() => { globalThis.asked = []; });
// Less what the artboard's panel reads for its templates, as it is shown.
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
// The page has the library, and its search, where the build has the stickers: on Windows its
// row is greyed there. A picture is put on the photo from a file then, which every build has.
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

test.describe("Escape with a slider held", () => {
  const SLIDERS = {
    "the photo's corners": {
      testId: "frame-photo-radius",
      // A frame of no camera: on one's display the photo has the display's corners.
      open: async () => {
        await call("applyFramePreset", "bar-id");
        await expect.poll(async () => mockupOf(await state())).toBe(null);
        await openTool(ctx.window, "image");
      },
      value: async () => (await state()).photo.style?.radius ?? 0,
    },
    "the camera's exposure": {
      testId: "frame-mockup-exposure",
      // The templates above the camera take the photo's shape as their pictures come, which
      // moves the sliders below them: held only after that, or the press is beside it.
      open: async () => {
        const made = await call("getFrameThumbsMade");
        await call("selectLayers", ["frame"]);
        await openTool(ctx.window, "inspect");
        await expect.poll(() => call("getFrameThumbsMade"), { message: "the templates' pictures", timeout: 30_000 }).toBeGreaterThan(made);
      },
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
        const held = await value();
        expect(held).not.toBe(was);
        expect((await state()).historyIndex, "live, and no step yet").toBe(historyIndex);

        await ctx.window.keyboard.press("Escape");
        await expect(button("panel-back")).toHaveCount(0);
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

test("Escape held down is one press: it closes the page, not the editor with the edit that is not saved", async () => {
  await openWithText();
  const [kept] = (await state()).selectedIds;
  for (const page of ["stickers", "frames"]) {
    await openTool(ctx.window, page);
    await hold("Escape");
    expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds: [kept] });
  }
  // From the page's search too, which has Escape for itself.
  if (HAS_LIBRARY) {
    await openTool(ctx.window, "stickers");
    await ctx.window.locator('[data-editor-panel="stickers"] input').click();
    await hold("Escape");
    expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds: [kept] });
  }
  // Pressed again it is the next one: what is selected is let go of.
  await ctx.window.keyboard.press("Escape");
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  expect(await editorIsOpen()).toBe(true);
});

test("Escape with the handwriting's dialog open closes that, also from the search behind it; its own focus goes back to where it was opened", async () => {
  await openWithText("stickers");
  const dialog = button("handwriting-text-input");
  const search = ctx.window.locator('[data-editor-panel="stickers"] input');
  const openIt = async () => {
    await button("sticker-handwriting").focus();
    await ctx.window.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
  };
  const isClosed = async () => {
    await expect(dialog).toHaveCount(0);
    expect((await state()).page).toBe("stickers");
  };
  if (HAS_LIBRARY) {
    await openIt();
    await search.focus();
    await ctx.window.keyboard.press("Escape");
    await isClosed();
    await expect(search).toBeFocused();
  }

  await openIt();
  await dialog.focus();
  await ctx.window.keyboard.press("Escape");
  await isClosed();
  expect(await focusedOn()).toBe("sticker-handwriting");
  // Its close button is the control before the words.
  await openIt();
  await dialog.focus();
  await ctx.window.keyboard.press("Shift+Tab");
  await ctx.window.keyboard.press("Enter");
  await isClosed();
  expect(await focusedOn()).toBe("sticker-handwriting");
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
    await openTool(ctx.window, "image");
    let choose = await ask();
    const before = await state();
    await holdSlider(button("frame-photo-radius"), 0.5);
    await choose();
    await ctx.window.waitForTimeout(800);
    expect(await state()).toMatchObject({ historyIndex: before.historyIndex, panel: "image" });
    expect(await inserted()).toHaveLength(0);
    await ctx.window.mouse.up();
    await expect.poll(async () => (await inserted()).length).toBe(1);
    // The slider's step, and the picture's after it.
    const after = await state();
    expect([after.historyIndex, after.panel, after.photo.style.radius > 0]).toEqual([before.historyIndex + 2, "layer", true]);
    await call("undo");
    expect(await inserted()).toHaveLength(0);
    expect((await state()).photo.style.radius).toBe(after.photo.style.radius);

    await openTool(ctx.window, "image");
    choose = await ask();
    const corners = ctx.window.locator('[data-editor-panel="image"] input[type="number"]').first();
    await corners.focus();
    await ctx.window.keyboard.type("12");
    await choose();
    await ctx.window.waitForTimeout(800);
    expect([await inserted(), (await state()).panel]).toEqual([[], "image"]);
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
  await openTool(ctx.window, lacks("lut") ? "frames" : "lut");
  await expect(prompt).toBeHidden();
  await openTool(ctx.window, "repaint");
  await expect(prompt).toBeVisible();
  await expect(prompt).toHaveValue("make it dusk");
});

test.describe("each panel", () => {
  const PANELS = ["crop", "image", "artboard", "frames", "stickers", ...["lut", "cutout"].filter((key) => !lacks(key === "lut" ? "lut" : "stickerExtract")), "repaint", "split"];
  // The panel of a selection, by what is selected.
  const SELECTED = {
    instance: () => ["frame"],
    layer: ({ leaves: layers }) => [layers.find(({ text }) => text === "kept").id],
    wash: ({ leaves: layers }) => [layers.find(({ type }) => type === "shape").id],
    picture: ({ leaves: layers }) => [layers.find(({ type, template }) => type === "image" && !template).id],
    multi: ({ leaves: layers }) => layers.filter(({ text, type }) => text === "kept" || type === "shape").map(({ id }) => id),
  };

  async function openAll() {
    await openWithText();
    await insert(ctx.window, "shape");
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
      await openTool(ctx.window, "artboard");
      await call("selectLayers", ids(await state()));
      await call("waitForRender");
      await check(key);
    }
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
      await button("insert-shape").focus();
      for (let i = 0; i < 90; i += 1) {
        await ctx.window.keyboard.press("Tab");
        const at = await ctx.window.evaluate(() => {
          const panel = document.querySelector("[data-editor-panel]");
          const control = document.activeElement;
          if (!panel.contains(control)) return null;
          const list = control.closest(".overflow-y-auto");
          // At its left end: a strip of cells may show the one at its right in part.
          const { left, bottom } = control.getBoundingClientRect();
          const over = document.elementFromPoint(left + 4, bottom - 1);
          return { name: control.getAttribute("aria-label") ?? control.title ?? control.textContent, isCovered: !!list && !!over && !list.contains(over) };
        });
        if (!at) break;
        if (at.isCovered) (covered[key] ??= []).push(at.name);
      }
    });
    expect(covered).toEqual({});
  });
});

// ── The way from panel to panel ──────────────────────────────────────────────

test("with the mouse: the photo's panel and the bar lead to all there is, each way leads back, and each thing done is a step", async () => {
  await saveMoon();
  await openCanon();
  const opened = await call("getDocument");
  const PHOTO = { mode: "properties", page: null, panel: "image", selectedIds: ["photo"] };
  const BOARD = { mode: "properties", page: null, panel: "artboard", selectedIds: [] };
  expect(await state()).toMatchObject({ mode: "crop", isEntered: false, selectedIds: [], historyIndex: 0 });
  await steps(1, "cropped", () => card("crop").getByRole("button", { name: "1:1", exact: true }).click());
  await button("crop-done").click();
  expect(await state()).toMatchObject(PHOTO);

  // Beside the photo is the artboard. A click on the photo selects it; a drag moves the view
  // and nothing else; a double click fits the view again.
  const { viewTransform: fitted } = await state();
  for (const [selects, shown] of [[besideIt, BOARD], [onPhoto, PHOTO]]) {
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
  for (const key of PHOTO_ROWS) {
    await button(`image-${key}`).click();
    expect(await state()).toMatchObject({ mode: "properties", page: key, panel: key, selectedIds: ["photo"] });
    await button("panel-back").click();
    expect(await state()).toMatchObject(PHOTO);
  }
  expect((await state()).historyIndex).toBe(1);

  if (!lacks("lut")) {
    await addSwap();
    await button("image-lut").click();
    await steps(1, "a LUT picked", () => card("lut").locator("[data-lut-cell][data-lut-name='Swap']").last().click());
    await button("panel-back").click();
    await expect(button("image-lut")).toContainText("Swap");
  }

  // Split takes nothing in and, left by its way back, has written no panels.
  await click(besideIt());
  await button("artboard-split").click();
  expect(await state()).toMatchObject({ mode: "split", isEntered: true, panel: "split", layersLocked: true });
  await answerDialog(null);
  await forgetAsked();
  const { historyIndex: inSplit } = await state();
  for (const key of ["text", "frame", "sticker", "image", "shape"]) {
    await expect(button(`insert-${key}`)).toHaveAttribute("aria-disabled", "true");
    await expect(button(`insert-${key}`)).toHaveAttribute("tabindex", "-1");
    const { x, y, width, height } = await button(`insert-${key}`).boundingBox();
    await ctx.window.mouse.click(x + width / 2, y + height / 2);
  }
  expect(await state()).toMatchObject({ mode: "split", panel: "split", leaves: [], historyIndex: inSplit });
  await button("panel-back").click();
  expect(await state()).toMatchObject({ ...BOARD, historyIndex: inSplit });
  expect(await askedForMore()).toEqual([]);

  const written = await steps(2, "a text, and its words", async () => {
    await insert(ctx.window, "text");
    await expect(words()).toBeFocused();
    await ctx.window.keyboard.type("typed");
    await click(besideIt());
    await expect(words()).toHaveCount(0);
  });
  expect(written.leaves.map(({ text }) => text)).toEqual(["typed"]);

  await insert(ctx.window, "frame");
  expect(await steps(1, "a frame", () => templateCell("frames", "bar-id").click())).toMatchObject(BOARD);
  // In the strip of the panel it closes to, it is the one that is on, and in sight.
  await expect(templateCell("artboard", "bar-id")).toHaveAttribute("aria-current", "true");
  await expect(templateCell("artboard", "bar-id")).toBeInViewport();

  await insert(ctx.window, "sticker");
  if (!HAS_LIBRARY) await chooseMoonFile();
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
  const inOneTurn = (first, then) => ctx.window.evaluate(([before, after]) => {
    const press = (key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: key.length === 1, bubbles: true, cancelable: true }));
    if (before === "wheel") {
      document.querySelector("[data-editor-viewport='true']").dispatchEvent(new WheelEvent("wheel", { deltaX: 40, bubbles: true, cancelable: true }));
    } else {
      press(before);
    }
    if (after.press) document.querySelector(`[data-testid="${after.press}"]`).click();
    else press(after.key);
  }, [first, then]);
  const PUT = {
    text: { press: "insert-text", adds: 1 },
    shape: { press: "insert-shape", adds: 1 },
    image: { press: "insert-image", adds: 1 },
    paste: { key: "v", adds: 1 },
    frames: { press: "insert-frame", adds: 0, page: "frames" },
    stickers: { press: "insert-sticker", adds: 0, page: "stickers" },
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
      await openTool(ctx.window, "inspect");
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

test("a drag of the crop goes on whatever is pressed meanwhile, on a bar that looks as it did", async () => {
  await openCanon("image");
  await button("image-crop").click();
  const bar = ctx.window.locator("[data-insert-bar='true']");
  const looks = () => bar.getByRole("button").evaluateAll((all) => all.map((el) => [el.className, el.getAttribute("aria-disabled")]));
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
    for (const el of document.querySelectorAll("[data-insert-bar='true'] button, [data-testid='crop-done']")) el.click();
  });
  await ctx.window.keyboard.press("Escape");
  expect(await state()).toMatchObject({ mode: "crop", page: null, leaves: [], photo: { geometry: { crop: held.photo.geometry.crop } }, historyIndex: before.historyIndex });
  await mouse.up();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  expect((await state()).photo.geometry.crop).toEqual(held.photo.geometry.crop);
  expect(await asked()).toEqual([]);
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
      await ctx.window.evaluate(() => window.dispatchEvent(new CustomEvent("colors:started", { detail: { jobId: "e2e" } })));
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
      expect((await state()).panel).toBe("image");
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

test("by the keys the focus goes on to the way back of what opens, and from there to where that was opened", async () => {
  await openCanon();
  for (const [panel, rows] of [["artboard", ["artboard-split", "insert-frame", "insert-sticker"]], ["image", PHOTO_ROWS.map((key) => `image-${key}`)]]) {
    for (const row of rows) {
      for (const back of ["Enter", "Escape"]) {
        await openTool(ctx.window, panel);
        await pressOn(row);
        await isFocusOn("panel-back");
        expect((await state()).panel).not.toBe(panel);
        await press(back);
        await isFocusOn(row);
        expect((await state()).panel).toBe(panel);
      }
    }
  }
  await pressOn("image-crop");
  await isFocusIn('[data-editor-panel="crop"]');
  await press("Escape");
  await isFocusOn("image-crop");

  // Return held down is one press, whatever it hands the focus to.
  const HELD = [
    ...(lacks("lut") ? [] : [["image-lut", { page: "lut" }, "panel-back"], ["panel-back", { page: null }, "image-lut"]]),
    ["image-crop", { mode: "crop" }, null],
    ["crop-done", { mode: "properties", panel: "image" }, "image-crop"],
  ];
  const { historyIndex } = await state();
  for (const [on, there, focus] of HELD) {
    await button(on).focus();
    await hold("Enter");
    expect(await state(), `Return held on ${on}`).toMatchObject({ ...there, historyIndex });
    if (focus) await isFocusOn(focus);
  }

  // The layers, then the bar, then the panel under it.
  await button("insert-text").focus();
  await press("Shift+Tab");
  await isFocusIn("[data-testid='layers-panel'], [data-testid='layers-panel-open']");
  await button("insert-shape").focus();
  await press("Tab");
  await isFocusIn('[data-editor-panel="image"]');
});

test("by the keys the focus stays on what is still there, and goes on into the panel there is now where its own has gone", async () => {
  await saveMoon();
  await openCanon("artboard");
  await answerDialog(path.join(out, "put-in-by-key.png"));
  await sharp({ create: { width: 60, height: 40, channels: 3, background: GREY } }).png().toFile(path.join(out, "put-in-by-key.png"));
  for (const key of ["shape", "image"]) {
    await steps(1, key, () => pressOn(`insert-${key}`));
    await isFocusOn(`insert-${key}`);
  }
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
  await pressOn("insert-sticker");
  await isFocusOn("panel-back");
  await press("ControlOrMeta+z");
  await isFocusIn('[data-editor-panel="artboard"]');
  expect(await state()).toMatchObject({ page: null, selectedIds: [] });

  await steps(1, "a template", async () => {
    await pressOn("insert-frame");
    await templateCell("frames", "bar-id").focus();
    await press("Enter");
  });
  await expect(templateCell("artboard", "bar-id")).toBeFocused();
  // Repaint is kept, hidden, with what it had the focus on.
  if (!lacks("aiRepaint")) {
    await openTool(ctx.window, "image");
    await pressOn("image-repaint");
    await isFocusOn("panel-back");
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

test("Escape goes out of one thing at a time: a mode gone into, a page from its search, words that stay, what is selected, the editor", async () => {
  await openCanon("image");
  const { historyIndex } = await state();
  await button("image-crop").click();
  await press("Escape");
  expect(await state()).toMatchObject({ mode: "properties", panel: "image", selectedIds: ["photo"], historyIndex });
  if (!lacks("lut")) {
    await addSwap();
    await button("image-lut").click();
    await button("lut-search").fill("Swap");
    await press("Escape");
    expect(await state()).toMatchObject({ page: null, panel: "image", selectedIds: ["photo"] });
  }
  await openTool(ctx.window, "artboard");
  await button("artboard-split").click();
  await press("Escape");
  expect(await state()).toMatchObject({ mode: "properties", panel: "artboard", selectedIds: [], historyIndex });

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
  expect(await state()).toMatchObject({ mode: "properties", panel: "artboard", selectedIds: [] });
  await press("Escape");
  await expect.poll(editorIsOpen).toBe(false);
});

// ── What the panels say ──────────────────────────────────────────────────────

test("a template that comes late closes the page it was picked on, and leaves what was picked meanwhile", async () => {
  const LATE = {
    "the page still open": { meanwhile: () => {}, then: () => ({ panel: "artboard", selectedIds: [] }) },
    "a layer picked": { meanwhile: (text) => call("selectLayers", [text]), then: (text) => ({ panel: "layer", selectedIds: [text] }) },
  };
  for (const [what, { meanwhile, then }] of Object.entries(LATE)) {
    // Opened for each: a logo that is there is not waited for again.
    await openCanon("inspect");
    await call("addTextLayer", "kept");
    const { leaves: [{ id: text }], historyIndex } = await state();
    await call("selectLayers", []);
    await openTool(ctx.window, "frames");
    await expect(templateCell("frames", "bar-id")).toBeVisible({ timeout: 15_000 });
    await call("holdResource", "logos", 3000);
    try {
      await templateCell("frames", "bar-id").click();
      await meanwhile(text);
      // As it is: state() waits for the logos.
      expect((await call("getState")).historyIndex, `${what}: not on yet`).toBe(historyIndex);
      await expect.poll(async () => (await state()).historyIndex, { message: what, timeout: 15_000 }).toBe(historyIndex + 1);
    } finally {
      await call("holdResource", "logos", null);
    }
    expect(await state(), what).toMatchObject({ page: null, ...then(text) });
  }
});

test("the photo's corners, shadow and border are live where the file shows them, and say what they need where it does not", async () => {
  await openPlain("image");
  const ROWS = ["frame-photo-radius", "frame-photo-shadow", "frame-photo-inner-border"];
  const needs = () => Promise.all(ROWS.map((row) => button(row).evaluate((el) => (el.disabled || el.matches(":disabled") ? el.closest("fieldset").title : null))));
  const FRAME = "Needs a margin, a ratio or a camera around the photo";
  const MARGIN = "Needs a margin around the photo";
  expect(await needs()).toEqual([FRAME, FRAME, FRAME]);
  // The artboard of the photo's own ratio is no larger than it.
  await call("setAspect", "1:1");
  await openTool(ctx.window, "artboard");
  await steps(1, "a ratio", () => card("artboard").locator("[data-frame-aspect]").getByRole("button", { name: "1:1", exact: true }).click());
  await openTool(ctx.window, "image");
  expect(await needs()).toEqual([null, MARGIN, MARGIN]);
  await steps(1, "round corners", async () => {
    await holdSlider(button(ROWS[0]), 0.5);
    await ctx.window.mouse.up();
  });
  // A shadow shows behind those.
  expect(await needs()).toEqual([null, null, MARGIN]);
  const file = path.join(out, "round.png");
  await call("saveAs", file);
  const saved = await readRaw(file);
  expect([saved.width, saved.height]).toEqual([900, 900]);
  expect(pixelAt(saved, 3, 3).slice(0, 3)).toEqual([255, 255, 255]);
  expect(pixelAt(saved, 450, 3).slice(0, 3)).toEqual([GREY.r, GREY.g, GREY.b]);
  await call("setPad", { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
  await call("waitForRender");
  expect(await needs()).toEqual([null, null, null]);
});

test("the LUT page has no line round the photo it is judged by, and closed by a press beside it, it comes back as it was", async () => {
  test.skip(lacks("lut"), "no LUTs in this build");
  await addSwap();
  await addLooks();
  await openCanon("image");
  const outline = ctx.window.locator('[data-stage-outline="photo"]');
  await expect(outline).toHaveCount(1);
  await button("image-lut").click();
  await expect(outline).toHaveCount(0);

  const list = button("lut-list");
  const group = (name) => list.locator(`[data-lut-group="${name}"]`);
  const looks = group("Many looks").locator("[data-lut-cell]"); // one used lately is in a group of those too
  await expect(looks).toHaveCount(40);
  await group("Swap pack").getByRole("button").first().click();
  await expect(group("Swap pack").locator("[data-lut-cell]")).toHaveCount(0);
  const again = async () => {
    await click(besideIt());
    expect(await state()).toMatchObject({ page: null, panel: "artboard", selectedIds: [] });
    await click(onPhoto());
    await button("image-lut").click();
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
  await button("panel-back").click();
  await expect(outline).toHaveCount(1);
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
    await expect(button("image-crop")).toBeVisible({ timeout: 15_000 });
  };
  const pressAll = (testIds) => ctx.window.evaluate((ids) => {
    for (const id of ids) document.querySelector(`[data-testid="${id}"]`).click();
  }, testIds);
  const BAR = ["insert-text", "insert-frame", "insert-sticker", "insert-image", "insert-shape"];
  await answerDialog(null);
  await openHeld();
  await ctx.window.waitForTimeout(500);
  await forgetAsked();
  await pressAll([...PHOTO_ROWS.map((key) => `image-${key}`), "image-crop", ...BAR]);
  expect(await call("getState")).toMatchObject({ mode: "properties", page: null, panel: "image", selectedIds: ["photo"], leaves: [] });
  await press("Escape");
  await expect(button("artboard-split")).toBeVisible();
  await pressAll(["artboard-split"]);
  expect(await call("getState")).toMatchObject({ mode: "properties", page: null, panel: "artboard" });
  expect(await askedForMore()).toEqual([]);
  await press("Escape");
  await expect.poll(editorIsOpen).toBe(false);

  await openHeld();
  await ctx.app.evaluate(() => globalThis.readOn());
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 30_000 });
  expect(await state()).toMatchObject({ mode: "properties", page: null, panel: "image", board: { size: { pad: { top: 0.1 } } } });
  await button("image-crop").click();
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

  await openTool(ctx.window, "artboard");
  await card("artboard").locator("[data-save-frame-template]").click();
  await card("artboard").locator("[data-frame-template-name] input").fill("Margins");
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
  ctx = await launchApp({ testName: "no-rail", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  scripts.length = 0;
  ctx.window.on("request", noteScript);
  await openEdited(file);
  await isAsSaved("after-a-restart.png");

  // The LUT it was saved with is held in the photo's own panel, without the list of them.
  expect((await state()).panel).toBe("image");
  if (lacks("lut")) return;
  await expect(button("image-lut")).toContainText("Swap");
  await steps(1, "its strength", async () => {
    await holdSlider(button("lut-strength"), 0.3);
    await ctx.window.mouse.up();
  });
  await steps(1, "taken off", () => button("lut-clear").click());
  await expect(button("lut-strength")).toHaveCount(0);
  expect(scripts.filter((name) => name.startsWith("LutPanel"))).toEqual([]);
});
