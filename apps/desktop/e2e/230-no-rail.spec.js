// The editor's right card, with no tools beside it to choose from.
//
// What someone who opens a photo, crops it, presses Done and saves it does not wait or pay
// for: the logos, the templates and their thumbnails, the photo's colours, the LUTs, the
// stickers and the AI repaint's providers are read by what shows them, and no sooner.
//
// And what is in the user's hand as a panel gives way to another: a slider held, Escape held,
// the keys' focus, a picture chosen that comes late, a prompt half written.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, insert, closeEditor, galleryCards, sizeWindow, lacks } = require("./helpers/app");
const { pixelAt, readRaw } = require("./helpers/pixels");
const { addSwapLut } = require("./helpers/swapLut");
const { IPC_METHODS } = require("../shared/ipcChannels.mjs");

// The gallery's own under the editor, which reads again what a save changed, and the timers';
// what its card says of the photo that is selected, which can still be on its way.
const LIBRARY = [
  "browseImages", "getInfo", "getSummary", "getCatalogRoots", "listCollections", "getFacetValues", "listFolders",
  "getWatchedDirs", "checkSources", "discoverCollections", "getActiveJobs", "getDevStaleness",
  "findSimilar", "getAnnotationSettings", "listTags", "tagShortcuts",
];

let ctx;
let out;
const scripts = [];
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

test.beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-no-rail-"));
  // Open, the layers panel makes a picture of the photo for its row.
  ctx = await launchApp({ testName: "no-rail", layersPanel: "collapsed" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  ctx.window.on("request", (request) => { if (/\.js$/.test(new URL(request.url()).pathname)) scripts.push(path.basename(request.url())); });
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

  // The photo's EXIF, its file, and whether its depth was worked out before.
  await openEditorOn(ctx.window, photo);
  await expectAsked("opened", ["getAssetDetailById", "fileVersion", "renditionInfo", ...(lacks("depth") ? [] : ["computeDepth"])]);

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
  if (!lacks("lut")) {
    await openTool(ctx.window, "lut");
    await expect.poll(() => scripts.some((name) => name.startsWith("LutPanel"))).toBe(true);
  }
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
  await expect.poll(async () => (await state()).layers.some(({ text }) => text === "kept")).toBe(true);
  if (key) await openTool(ctx.window, key);
}
// Escape as the system sends it held down: one press and its repeats.
async function holdEscape() {
  for (let i = 0; i < 5; i += 1) {
    await ctx.window.keyboard.down("Escape");
    await ctx.window.waitForTimeout(40);
  }
  await ctx.window.keyboard.up("Escape");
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

test.describe("Escape with a slider held", () => {
  const SLIDERS = {
    "the photo's corners": {
      testId: "frame-photo-radius",
      // A frame of no camera: on one's display the photo has the display's corners.
      open: async () => {
        await call("applyFramePreset", "bar-id");
        await expect.poll(async () => (await state()).canvasMockup).toBe(null);
        await openTool(ctx.window, "image");
      },
      value: async () => (await state()).canvasPhoto?.radius ?? 0,
    },
    "the camera's exposure": {
      testId: "frame-mockup-exposure",
      open: async () => {
        await call("selectLayers", ["frame"]);
        await openTool(ctx.window, "inspect");
      },
      value: async () => (await state()).canvasMockup.exposure,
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
    if (!lacks("lut")) await addSwapLut(ctx.window, out);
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
        expect(undone.layers.some(({ text }) => text === "kept")).toBe(true);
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
    await holdEscape();
    expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds: [kept] });
  }
  // From the page's search too, which has Escape for itself.
  await openTool(ctx.window, "stickers");
  await ctx.window.locator('[data-editor-panel="stickers"] input').click();
  await holdEscape();
  expect(await state()).toMatchObject({ page: null, panel: "layer", selectedIds: [kept] });
  // Pressed again it is the next one: what is selected is let go of.
  await ctx.window.keyboard.press("Escape");
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  expect(await editorIsOpen()).toBe(true);
});

test("Escape with the handwriting's dialog open closes that, also from the search behind it", async () => {
  await openWithText("stickers");
  await button("sticker-handwriting").focus();
  await ctx.window.keyboard.press("Enter");
  const dialog = button("handwriting-text-input");
  await expect(dialog).toBeVisible();
  await ctx.window.locator('[data-editor-panel="stickers"] input').focus();
  await ctx.window.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect((await state()).page).toBe("stickers");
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
  const inserted = async () => (await state()).layers.filter(({ type, logoRef, presetId }) => type === "sticker" && !logoRef && !presetId);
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
    await expect.poll(async () => (await state()).canvasMockup).toBe(null);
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
    expect([after.historyIndex, after.panel, after.canvasPhoto.radius > 0]).toEqual([before.historyIndex + 2, "layer", true]);
    await call("undo");
    expect(await inserted()).toHaveLength(0);
    expect((await state()).canvasPhoto.radius).toBe(after.canvasPhoto.radius);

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
    expect((await state()).canvasPhoto.radius).toBe(12);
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
    layer: ({ layers }) => [layers.find(({ text }) => text === "kept").id],
    wash: ({ layers }) => [layers.find(({ type }) => type === "overlay").id],
    picture: ({ layers }) => [layers.find(({ type, presetId }) => type === "sticker" && !presetId).id],
    multi: ({ layers }) => layers.filter(({ text, type }) => text === "kept" || type === "overlay").map(({ id }) => id),
  };
  const card = () => ctx.window.locator("[data-editor-panel]");

  async function openAll() {
    await openWithText();
    await insert(ctx.window, "shape");
    await ctx.window.evaluate(async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
      canvas.getContext("2d").fillRect(0, 0, 60, 40);
      const bytes = new Uint8Array(await (await new Promise((resolve) => { canvas.toBlob(resolve); })).arrayBuffer());
      await window.mediaWorkspace.stickerSave({ bytes, name: "Moon" });
    });
    await openTool(ctx.window, "stickers");
    await card().getByRole("button", { name: "Moon", exact: true }).first().click();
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
