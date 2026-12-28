// The editor's right card (docs/edit-document.md 8.1, 8.3, 8.6): the artboard's section, the
// size it is exported at, the header's size, and which panel a row of the layers panel opens.
// On a photo made here, 3000 × 2000, red on its left half and blue on its right, with a
// camera's EXIF so a template's bar has text on it: the app's own fixture is smaller than any
// export size. The layers panel is open throughout: CI collapses it, and a row that is not
// drawn cannot be clicked.
//
// The reference the rest starts from: a row clicked in Crop leaves it for that row's panel; the
// header says the photo's size in Crop. Then the artboard: the header, the card under the
// export size and the file are one size; the artboard's ratio picked the other way round; the
// size it is exported at, never past the photo's own, and Overwrite only at that size.
// Properties: its panel is the one of what is selected, none with nothing selected, the card
// one size whichever it is; a template put on in the frame's panel lands though another is
// opened meanwhile; the rail opens Crop and Done comes back from it; the scene depth, and where
// a text on the photo is in it, are in the text's own inspector. A row picked in the layers
// panel leaves Crop and any page; what else selects closes a page that is not of it. A text
// hidden is inspected and edited all the same, and stays hidden. The photo's row has a picture
// of it, made again once it is turned, none read back on the main thread, none made for words
// typed. A template put on leaves the frame's panel open, an element's panel leads back to it,
// two texts are aligned by their edges, Split opens from the rail; several layers have one
// opacity between them; from the keys, an undo or an Escape that takes a panel away leaves the
// focus where it can be used, and a field's Enter, from the mouse or the keys, gives it to the
// page, which keeps it. In Chinese the ratio's cells are one line each. A photo the editor
// could not decode whole is saved at the size of the picture it has where a long edge is held
// to that.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, pickTool, panelOf, closeEditor, expectSoundDocument, insertText, lacks } = require("./helpers/app");
const { leafOf, unplaced } = require("./helpers/document");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [3000, 2000];
const RED = { r: 255, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R5" } };

let ctx;
let tmp;
let photo;

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const rowOf = (id) => window().locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
const header = () => window().locator(".editor-header-title");
const exportCard = () => window().locator('[data-header-popover="export-menu"]');
const sizeChip = (key) => exportCard().locator(`[data-export-size="${key}"]`);
const cardPixels = () => exportCard().locator("[data-export-pixels]");
const ratioCell = (name) => window().locator("[data-frame-aspect]").getByRole("button", { name, exact: true });
const overwriteButton = () => window().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const edited = () => header().getByText("Edited", { exact: true });
const onCanvas = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
const card = () => window().locator('[data-editor-wheel-scope="panel"]');
const cardBox = () => card().boundingBox();
// What openTool gives of a panel of Properties.
const properties = (panel) => ({ mode: "properties", page: null, panel });
const focusedTestId = () => window().evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);
const tool = (key) => window().getByTestId(`tool-${key}`);
const depthSection = () => window().locator('[data-editor-panel="layer"] [data-editor-section="Scene Depth"]');
const depthPosition = () => window().getByTestId("depth-position");
const focusedRow = () => window().evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);
const onPage = () => window().evaluate(() => document.activeElement === document.body);
const wrapperOf = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`);
const boardOf = (doc) => doc.artboards[0];
const photoNode = (doc) => boardOf(doc).children.find(({ id }) => id === "photo");
const SMALLER = "This edit is saved smaller than the photo, and overwriting it would make the photo smaller. Use Save As instead.";
const SAVED_SMALLER = "The photo is too large to draw at full size with these edits.";
const toast = (text) => window().getByTestId("toast-card").filter({ hasText: text });

async function rendered() {
  await call("waitForRender");
  return state();
}

// `edit` as exactly `count` steps, once the one before it has landed.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  return rendered();
}

// The document changed by `change(board, photo)`, as one step.
async function layOut(change) {
  const doc = await call("getDocument");
  change(boardOf(doc), photoNode(doc));
  await call("loadDocument", doc);
}

// A text of the test's, its middle at x, y of what it is on: the photo, or `onBoard` the
// artboard, which without margins is as large as the photo. It is as large there: the sizes
// are against the photo's width, on the artboard against its shorter side.
const textLayer = (id, { x = 0.3, y = 0.5, onBoard = false, ...patch } = {}) => {
  const k = onBoard ? W / H : 1;
  return {
    id, type: "text", text: id, fontFamily: "Inter", fontSize: 90 * k, fontWeight: 400, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, bgMode: "none",
    strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0,
    shadow: false, shadowColor: "#000000", shadowX: 0, shadowY: 2 * k, shadowBlur: 8 * k, shadowOpacity: 60,
    ...(onBoard ? { at: [x, y] } : { anchor: { u: x, v: y } }), ...patch,
  };
};

// A depth of the test's: far on the left half, near on the right.
async function halves() {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: { create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }, left: 32, top: 0 }])
    .png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

// `says`: the size it says it was saved at, smaller than the photo, before that is dismissed
// (soft: the file's own size is checked after it all the same).
async function saveTo(name, { says = null } = {}) {
  const file = path.join(tmp, name);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 30_000 }).toBe(true);
  if (says) await expect.soft(toast(`Saved at ${says}`)).toContainText(SAVED_SMALLER);
  // It says so for 20 s, over the panel's buttons in a small window (as 133 dismisses it).
  const dismiss = window().getByTestId("toast-card").getByRole("button", { name: "Dismiss" });
  await expect.poll(async () => {
    await dismiss.first().click({ timeout: 500 }).catch(() => {});
    return dismiss.count();
  }).toBe(0);
  return file;
}

// A saved file's size, and the photo's on it: where the red and the blue are across its
// middle row and down the middle of its red half. The margins are neither.
async function readSaved(file) {
  const { data, info } = await sharp(fs.readFileSync(file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => { const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
  const red = ([r, g, b]) => r > 180 && g < 80 && b < 80;
  const blue = ([r, g, b]) => b > 180 && r < 80 && g < 80;
  const run = (count, pick, is) => {
    const hits = Array.from({ length: count }, (_, i) => i).filter((i) => is(pick(i)));
    return hits.length ? { from: hits[0], to: hits.at(-1) + 1 } : null;
  };
  const middle = Math.floor(info.height / 2);
  const across = run(info.width, (x) => at(x, middle), (px) => red(px) || blue(px));
  const left = across ? Math.floor(across.from + (across.to - across.from) / 4) : 0;
  const down = run(info.height, (y) => at(left, y), red);
  return {
    width: info.width, height: info.height,
    photo: across && down ? { w: across.to - across.from, h: down.to - down.from } : null,
    // Red on its left and blue on its right, as the photo is.
    asItIs: !!across && red(at(left, middle)) && blue(at(across.to - 1 - (left - across.from), middle)),
  };
}

// The card under the export size in the top bar. It is a layer: while it is open the editor's
// keys stand aside, so it is closed before any of them is pressed, and before what is dismissed
// elsewhere closes it (a toast).
async function openExport() {
  if (!(await exportCard().count())) await window().getByTestId("export-menu").click();
  await expect(exportCard()).toBeVisible();
}
async function closeExport() {
  if (await exportCard().count()) await window().keyboard.press("Escape");
  await expect(exportCard()).toHaveCount(0);
}
// One of its sizes chosen, and the card closed again.
async function chooseSize(key) {
  await openExport();
  await sizeChip(key).click();
  await closeExport();
}
// A long edge typed in, and entered: the card closed again.
async function typeEdge(px) {
  await openExport();
  if ((await sizeChip("custom").getAttribute("aria-pressed")) !== "true") await sizeChip("custom").click();
  const field = window().getByTestId("export-px");
  await field.fill(String(px));
  await field.press("Enter");
  await closeExport();
}

// The size the header and the card under the export size say; the artboard's row says none.
async function expectSizeSaid(size) {
  await expect(header()).toContainText(new RegExp(`· ${size}`));
  await openExport();
  await expect(cardPixels()).toHaveText(size);
  await closeExport();
  await expect(rowOf("artboard")).not.toContainText("×");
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
    .withExif(CANON).jpeg({ quality: 95 })
    .toFile(photo);
  ctx = await launchApp({ testName: "artboard-inspector", layersPanel: "open" });
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.image_metadata?.camera_model || null), photo),
    { timeout: 20_000 },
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

test("reference: the header says the photo's size in Crop, and a row clicked there leaves it for the row's panel", async () => {
  await open();
  expect(await openTool(window(), "crop")).toEqual({ mode: "crop", page: null, panel: "crop" });
  await expect(header()).toContainText(/3000 × 2000/);
  await rowOf("photo").click();
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  expect(await state()).toMatchObject({ ...properties("photo"), selectedIds: ["photo"] });
  await expect(window().locator('[data-editor-panel="photo"]')).toBeVisible();
  await expect(tool("crop")).toHaveAttribute("aria-pressed", "false");
});

test("the header and the card under the export size say the size the file is", async () => {
  test.setTimeout(120_000);
  await open();
  await openTool(window(), "artboard");
  await expectSizeSaid("3000 × 2000");
  await step(() => call("setPad", { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 }));
  await expectSizeSaid("3400 × 2400");
  const saved = await readSaved(await saveTo("margins.jpg"));
  expect([saved.width, saved.height, saved.photo]).toEqual([3400, 2400, { w: 3000, h: 2000 }]);
});

test("the artboard's ratio the other way round: the photo kept as it is, and picked back, the file as it was", async () => {
  test.setTimeout(180_000);
  await open();
  await openTool(window(), "artboard");
  // 4:5 with margins of 0.05: 3200 × 4000.
  await layOut((board) => { board.size = { ...board.size, aspect: "4:5", pad: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } }; });
  await expect(ratioCell("4:5")).toHaveAttribute("aria-pressed", "true");
  const before = await call("getDocument");
  const upright = await readSaved(await saveTo("upright.jpg"));
  expect([upright.width, upright.height, upright.photo, upright.asItIs]).toEqual([3200, 4000, { w: 3000, h: 2000 }, true]);

  await step(() => ratioCell("5:4").click());
  const lying = await call("getDocument");
  expect(boardOf(lying).size.aspect).toBe("5:4");
  expect(photoNode(lying).geometry).toEqual(photoNode(before).geometry);
  await expect(ratioCell("5:4")).toHaveAttribute("aria-pressed", "true");
  await expect(ratioCell("4:5")).toHaveAttribute("aria-pressed", "false");
  // The photo keeps its width, and the margins make the ratio: not its sides swapped.
  const across = await readSaved(await saveTo("lying.jpg"));
  expect(Math.abs(across.width - (across.height * 5) / 4)).toBeLessThanOrEqual(1);
  expect([across.photo, across.asItIs]).toEqual([upright.photo, true]);
  await expectSizeSaid(`${across.width} × ${across.height}`);

  await step(() => ratioCell("4:5").click());
  expect(boardOf(await call("getDocument")).size.aspect).toBe("4:5");
  await expect(ratioCell("4:5")).toHaveAttribute("aria-pressed", "true");
  const again = await readSaved(await saveTo("upright-again.jpg"));
  expect(again).toEqual(upright);
});

test("a ratio picked for the bare photo and the photo's own picked again: as it was opened, no longer Edited", async () => {
  await open();
  await openTool(window(), "artboard");
  await expect(edited()).toHaveCount(0);
  await expect(ratioCell("Photo")).toHaveAttribute("aria-pressed", "true");
  await step(() => ratioCell("2:3").click());
  await expect(edited()).toBeVisible();
  await expect(ratioCell("2:3")).toHaveAttribute("aria-pressed", "true");
  await expect(ratioCell("Photo")).toHaveAttribute("aria-pressed", "false");
  await expectSizeSaid("3000 × 4500");
  await step(() => ratioCell("Photo").click());
  expect(boardOf(await call("getDocument")).size.aspect ?? null).toBeNull();
  await expect(ratioCell("Photo")).toHaveAttribute("aria-pressed", "true");
  await expect(edited()).toHaveCount(0);
  await expectSizeSaid("3000 × 2000");
});

test("a template's bar with the artboard made upright: every element on it, on its new bottom edge", async () => {
  await open();
  await openTool(window(), "frame");
  await step(() => window().locator('[data-frame-template="bar-id"] > button').click());
  const inBar = (layout) => {
    const elements = Object.entries(layout.boxes).filter(([id]) => id.startsWith("frame/"));
    expect(elements.length, "the template's elements").toBeGreaterThan(0);
    const bottom = layout.photo.y + layout.photo.h;
    const eps = 1e-6;
    for (const [id, box] of elements) {
      expect(box.x, id).toBeGreaterThanOrEqual(-eps);
      expect(box.x + box.w, id).toBeLessThanOrEqual(layout.size.w + eps);
      expect(box.y, id).toBeGreaterThanOrEqual(bottom - eps);
      expect(box.y + box.h, id).toBeLessThanOrEqual(layout.size.h + eps);
    }
  };
  const wide = await call("getLayout");
  expect(wide.size.w).toBeGreaterThan(wide.size.h);
  inBar(wide);
  // The ratios are under the templates in the frame's own panel.
  await step(() => ratioCell("4:5").click());
  await rendered();
  const tall = await call("getLayout");
  expect(tall.size.h).toBeGreaterThan(tall.size.w);
  expect(tall.bands.bottom).toBeGreaterThan(0);
  expect(tall.photo.w).toBeCloseTo(wide.photo.w, 9);
  inBar(tall);
});

test("the export size: a long edge, one typed in, none past the photo's own, and the keys still the editor's once its card is closed", async () => {
  test.setTimeout(120_000);
  await open();
  await openTool(window(), "artboard");
  await openExport();
  await expect(sizeChip("native")).toHaveAttribute("aria-pressed", "true");
  await expect(sizeChip("4096")).toBeDisabled();
  await expect(sizeChip("4096")).toHaveAttribute("title", "Larger than the photo");
  await expect(sizeChip("2048")).toBeEnabled();

  // A chip pressed, and the keyboard's Undo right after it: the card's own while it is open, the
  // editor's once it is closed, and neither the chip nor the card's button kept the focus.
  const { historyIndex } = await rendered();
  await sizeChip("2048").click();
  await expect(sizeChip("2048")).toHaveAttribute("aria-pressed", "true");
  await window().keyboard.press("ControlOrMeta+z");
  await window().waitForTimeout(300);
  expect((await state()).historyIndex, "with the card open").toBe(historyIndex + 1);
  await closeExport();
  expect(await onPage(), "with the card closed").toBe(true);
  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex);
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "native" });
  await openExport();
  await expect(sizeChip("native")).toHaveAttribute("aria-pressed", "true");

  await step(() => sizeChip("2048").click());
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "long-edge", px: 2048 });
  await expect(sizeChip("2048")).toHaveAttribute("aria-pressed", "true");
  await expect(edited()).toBeVisible();
  await expectSizeSaid("2048 × 1365");
  await expect(window().getByTestId("export-menu")).toContainText("Long edge 2048");
  const long = await readSaved(await saveTo("long-edge-2048.jpg"));
  expect([long.width, long.height, long.asItIs]).toEqual([2048, 1365, true]);

  await openExport();
  await sizeChip("custom").click();
  await expect(window().getByTestId("export-px")).toBeFocused();
  await step(async () => {
    await window().getByTestId("export-px").fill("1000");
    await window().getByTestId("export-px").press("Enter");
  });
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "long-edge", px: 1000 });
  await expect(sizeChip("custom")).toHaveAttribute("aria-pressed", "true");
  await expectSizeSaid("1000 × 667");
  const typed = await readSaved(await saveTo("long-edge-1000.jpg"));
  expect([typed.width, typed.height]).toEqual([1000, 667]);
  // Not entered: a press elsewhere, which closes the card, keeps it as well; Escape does not.
  await openExport();
  await step(async () => {
    await window().getByTestId("export-px").fill("900");
    await window().locator("[data-editor-viewport]").click({ position: { x: 320, y: 12 } });
  });
  await expect(exportCard()).toHaveCount(0);
  await expectSizeSaid("900 × 600");
  await openExport();
  await window().getByTestId("export-px").fill("800");
  await closeExport();
  await expectSizeSaid("900 × 600");

  // Opened again, the photo is at its own size: a size is the edit's, not the editor's.
  await open();
  await openTool(window(), "artboard");
  await openExport();
  await expect(sizeChip("native")).toHaveAttribute("aria-pressed", "true");
  await expectSizeSaid("3000 × 2000");
});

test("Overwrite is not for an edit saved smaller than the photo: its title says so, and the Save key saves as", async () => {
  await open();
  await openTool(window(), "artboard");
  await step(() => call("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 }));
  await expect(overwriteButton()).toBeEnabled();
  await step(() => chooseSize("2048"));
  await expect(overwriteButton()).toBeDisabled();
  await expect(overwriteButton()).toHaveAttribute("title", SMALLER);

  // The system's save panel, answered with a cancel in the main process: what it was asked.
  await ctx.app.evaluate(({ dialog }) => {
    globalThis.__savePanelCalls = [];
    globalThis.__showSaveDialog ??= dialog.showSaveDialog;
    dialog.showSaveDialog = async (...args) => {
      const options = args.find((arg) => arg && typeof arg === "object" && "filters" in arg) || args.at(-1);
      globalThis.__savePanelCalls.push(options.defaultPath);
      return { canceled: true, filePath: "" };
    };
  });
  try {
    const written = fs.statSync(photo).mtimeMs;
    await window().keyboard.press("ControlOrMeta+s");
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__savePanelCalls.length)).toBe(1);
    expect(fs.statSync(photo).mtimeMs).toBe(written);
  } finally {
    await ctx.app.evaluate(({ dialog }) => { dialog.showSaveDialog = globalThis.__showSaveDialog; });
  }

  await step(() => chooseSize("native"));
  await expect(overwriteButton()).toBeEnabled();
  await expect(overwriteButton()).not.toHaveAttribute("title", SMALLER);
});

test("a long edge past the photo once it is cropped is the photo's own size: still the one chosen, and Overwrite there", async () => {
  test.setTimeout(120_000);
  await open();
  await openTool(window(), "artboard");
  await step(() => chooseSize("2048"));
  await expectSizeSaid("2048 × 1365");
  // Half its width cut away: 1500 × 2000, short of a long edge of 2048.
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } }; });
  await expectSizeSaid("1500 × 2000");
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "long-edge", px: 2048 });
  await openExport();
  await expect(sizeChip("2048")).toHaveAttribute("aria-pressed", "true");
  await expect(sizeChip("2048")).toBeEnabled();
  await expect(sizeChip("4096")).toBeDisabled();
  await closeExport();
  await expect(overwriteButton()).toBeEnabled();
  const saved = await readSaved(await saveTo("cropped-2048.jpg"));
  expect([saved.width, saved.height]).toEqual([1500, 2000]);
});

// A photo the editor could not decode whole (failNextDecode; Electron 43 decodes every size the
// app opens) is edited from a picture of it, 2200 × 1467. A long edge typed in past that, held
// to it, is that picture's size, as the header says: the file is drawn from it, that size, and
// says it is smaller than the photo. The main process cut the whole file, 3000 × 2000 here (a
// larger photo's 16000 px). A pixel short of it is that many px. Original is still the main
// process's cut of the whole file (docs/edit-document.md 4.5). (The field shows the size saved:
// from Original, the limit typed in changes nothing, so 2048 is chosen first.)
test("a photo not decoded whole: a long edge of its picture's size is saved that size, not the file's", async () => {
  test.setTimeout(120_000);
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  await call("failNextDecode");
  await open();
  await openTool(window(), "artboard");
  await expectSizeSaid("2200 × 1467");
  await step(() => chooseSize("2048"));
  // Of the picture's shape, 2200 × 1467.
  await expectSizeSaid("2048 × 1366");
  await step(() => typeEdge(3000));
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "long-edge", px: 2200 });
  await expectSizeSaid("2200 × 1467");
  const held = await readSaved(await saveTo("not-decoded-2200.jpg", { says: "2200 × 1467" }));
  expect([held.width, held.height, held.asItIs]).toEqual([2200, 1467, true]);

  await step(() => typeEdge(2199));
  await expectSizeSaid("2199 × 1466");
  const short = await readSaved(await saveTo("not-decoded-2199.jpg"));
  expect([short.width, short.height, short.asItIs]).toEqual([2199, 1466, true]);

  await step(() => chooseSize("native"));
  await expectSizeSaid("2200 × 1467");
  const own = await readSaved(await saveTo("not-decoded-original.jpg"));
  expect([own.width, own.height, own.asItIs]).toEqual([3000, 2000, true]);
});

test("Properties: no panel with nothing selected, a text's once it is clicked on the canvas, the arrows move it, and one size of card whatever it is of", async () => {
  await open();
  // A text on the photo, put in by the bar under it, and let go of.
  await step(() => insertText(window()));
  const [text] = (await rendered()).attachedLayers;
  await call("selectLayers", []);
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  expect(await state()).toMatchObject(properties(null));
  await expect(card()).toBeHidden();

  await onCanvas(text).click();
  await expect.poll(async () => (await state()).selectedIds).toEqual([text]);
  expect(await panelOf(window())).toBe("layer");
  await expect(window().locator(`[data-editor-panel="layer"] [data-layer-inspector="${text}"]`)).toBeVisible();
  const { height } = await cardBox();

  // An arrow nudges it: one step, a screen pixel.
  const at = (s) => s.displayLayers.find((layer) => layer.id === text);
  const before = await rendered();
  const after = await step(() => window().keyboard.press("ArrowRight"));
  expect(at(after).x - at(before).x).toBeCloseTo(1 / before.outputRect.width, 6);
  expect(at(after).y).toBe(at(before).y);

  // The photo's panel, the artboard's and the frame's are cards of that height too.
  for (const panel of ["photo", "artboard", "frame"]) {
    expect(await openTool(window(), panel)).toEqual(properties(panel));
    expect((await cardBox()).height, panel).toBe(height);
  }
});

test("a template put on lands though the photo's panel is opened before it does, and the thumbnails are made once", async () => {
  test.setTimeout(90_000);
  await open();
  await openTool(window(), "frame");
  // As many sets as there are once nothing more is coming: after the 200 ms they wait and
  // the profile read as the templates are first shown (as 159 counts them).
  const thumbsMade = () => call("getFrameThumbsMade");
  await expect.poll(thumbsMade, { timeout: 30_000 }).toBeGreaterThan(0);
  let made = -1;
  for (let now = await thumbsMade(); now !== made; now = await thumbsMade()) {
    made = now;
    await window().waitForTimeout(1500);
  }

  // The camera's logo held back, so that the template waits for it.
  await call("holdResource", "logos", 4000);
  try {
    const before = await rendered();
    await window().locator('[data-frame-template="bar-id"] > button').click();
    expect((await state()).historyIndex, "not on yet").toBe(before.historyIndex);
    expect(await openTool(window(), "photo")).toEqual(properties("photo"));
    expect(await openTool(window(), "frame")).toEqual(properties("frame"));
    expect((await state()).historyIndex, "still on its way").toBe(before.historyIndex);
    await window().waitForTimeout(600);
    expect(await thumbsMade(), "not made again, for another panel and back").toBe(made);
    await call("holdResource", "logos", null);
    await expect.poll(async () => (await state()).historyIndex, { timeout: 15_000 }).toBe(before.historyIndex + 1);
    await window().waitForTimeout(500);
    expect((await rendered()).historyIndex, "one step").toBe(before.historyIndex + 1);
    await expect(window().locator('[data-frame-template="bar-id"] > button')).toHaveAttribute("aria-current", "true");
    expect((await state()).panel).toBe("frame");
  } finally {
    await call("holdResource", "logos", null);
  }
});

test("the photo's panel is its look alone, and Crop is on the rail: lit while it is open, Done back to what was there; from the keys, the focus stays on its button, and Done gives it back", async () => {
  await open();
  expect(await openTool(window(), "photo")).toEqual(properties("photo"));
  const panel = window().locator('[data-editor-panel="photo"]');
  await expect(panel.getByTestId("frame-photo-radius")).toBeVisible();
  await expect(panel.locator('[data-editor-section="Scene Depth"]')).toHaveCount(0);
  // The LUTs are on the rail where this build has them, and are not there where it has not.
  await expect(tool("lut")).toHaveCount(lacks("lut") ? 0 : 1);

  await expect(tool("crop")).toHaveAttribute("aria-pressed", "false");
  await tool("crop").click();
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect(tool("crop")).toHaveAttribute("aria-pressed", "true");
  await window().getByTestId("crop-done").click();
  await expect.poll(() => panelOf(window())).toBe("photo");
  await expect(tool("crop")).toHaveAttribute("aria-pressed", "false");

  await tool("crop").focus();
  await window().keyboard.press("Enter");
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect.poll(focusedTestId, "still on the rail").toBe("tool-crop");
  await window().getByTestId("crop-done").focus();
  await window().keyboard.press("Enter");
  await expect.poll(() => panelOf(window())).toBe("photo");
  await expect.poll(focusedTestId).toBe("tool-crop");
});

// Before a depth is loaded on the photo: one stays with it while the app is open.
test("the scene depth is in the panel of a text on the photo, not in the photo's, and says how it is; with one, the text can be set in it", async () => {
  await open();
  await openTool(window(), "none");
  await step(() => call("putLayers", [textLayer("words")]));
  await rowOf("words").click();
  await expect.poll(() => panelOf(window())).toBe("layer");
  const make = depthSection().getByTestId("depth-make");
  await expect(make).toHaveText("Generate");
  // Without a depth engine it is greyed, and says what it takes.
  if (lacks("depth")) await expect(make).toHaveAttribute("aria-disabled", "true");
  else await expect(make).not.toHaveAttribute("aria-disabled", "true");
  await expect(depthPosition()).toHaveCount(0);
  await rowOf("photo").click();
  await expect.poll(async () => (await state()).selectedIds).toEqual(["photo"]);
  await expect.poll(() => panelOf(window())).toBe("photo");
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  await expect(window().locator('[data-editor-section="Scene Depth"]')).toHaveCount(0);

  await call("loadTestDepth", await halves());
  await rowOf("words").click();
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(make).toHaveText("Regenerate");
  await expect(depthSection().getByTestId("depth-clear")).toBeVisible();
  await expect(depthPosition()).toBeVisible();
});

test("a text on the photo is set in its depth in its own inspector, one step a drag; one on the artboard is not; the depth map is there with the panel that has its box, and a page closes it", async () => {
  await open();
  await call("loadTestDepth", await halves());
  await step(() => call("putLayers", [textLayer("on-photo"), textLayer("mine", { onBoard: true, y: 0.8 })]));
  expect((await state()).attachedLayers).toEqual(["on-photo"]);

  await call("selectLayers", ["on-photo"]);
  expect(await openTool(window(), "inspect")).toEqual(properties("layer"));
  // After its words, in view without scrolling: in the panel's scrolling body, which is at
  // its top.
  await expect(depthPosition()).toBeVisible();
  const body = window().locator('[data-editor-panel="layer"] .overflow-y-auto').first();
  expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
  const [inBody, slider] = [await body.boundingBox(), await depthPosition().boundingBox()];
  expect(slider.y).toBeGreaterThanOrEqual(inBody.y);
  expect(slider.y + slider.height).toBeLessThanOrEqual(inBody.y + inBody.height);

  // Let go of at 40%: one step, the text 40% of the way into the depth.
  await expect(depthPosition()).toHaveValue("100");
  await step(() => depthPosition().evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "40");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  }));
  const placed = photoNode(await call("getDocument")).children.find(({ id }) => id === "on-photo");
  expect(placed.occlusion).toEqual({ mask: "depth", invert: false, z: 0.4 });
  await expect(depthPosition()).toHaveValue("40");

  // On the artboard it goes behind nothing.
  await call("selectLayers", ["mine"]);
  await expect(window().locator('[data-layer-inspector="mine"]')).toBeVisible();
  await expect(depthSection()).toHaveCount(0);

  // The map, shown in the text's panel: not over the photo's, back with the text's.
  const map = window().locator("[data-depth-map]");
  const box = depthSection().getByLabel("Show depth map");
  await call("selectLayers", ["on-photo"]);
  await box.check();
  await expect(map).toBeVisible();
  await call("selectLayers", ["photo"]);
  await expect.poll(() => panelOf(window())).toBe("photo");
  await expect(map).toHaveCount(0);
  await call("selectLayers", ["on-photo"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await expect(map).toBeVisible();
  // A page closes it for good.
  await openTool(window(), "repaint");
  await expect(map).toHaveCount(0);
  await call("selectLayers", ["on-photo"]);
  await expect(depthPosition()).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(map).toHaveCount(0);
});

// A row clicked, or reached by the arrows in the tree, as the user picks it. The rows are
// drawn selected before the panel is looked at.
test("a row picked leaves Crop, and any page, for its own panel; what else selects closes a page too; a Delete's next row has its panel as well", async () => {
  test.setTimeout(90_000);
  await open();
  await step(() => call("putLayers", [textLayer("words")]));
  const shown = async () => {
    const { mode, page, panel } = await rendered();
    return { mode, page, panel };
  };
  const shownAfter = async (id) => {
    await rowOf(id).click();
    await expect(rowOf(id)).toHaveAttribute("aria-selected", "true");
    return shown();
  };

  await openTool(window(), "crop");
  expect(await shownAfter("words")).toEqual(properties("layer"));

  // In Properties, the panel of what is picked.
  expect(await shownAfter("photo")).toEqual(properties("photo"));
  expect(await shownAfter("artboard")).toEqual(properties("artboard"));
  expect(await shownAfter("words")).toEqual(properties("layer"));

  // A page is over what was selected as it was opened, and that row picked again leaves it: the
  // stickers', over the text; the photo's, which have it selected.
  if (!lacks("stickerExtract")) {
    expect(await openTool(window(), "stickers")).toEqual({ mode: "properties", page: "stickers", panel: "stickers" });
    expect((await state()).selectedIds).toEqual(["words"]);
    expect(await shownAfter("words")).toEqual(properties("layer"));
  }
  expect(await openTool(window(), "repaint")).toEqual({ mode: "properties", page: "repaint", panel: "repaint" });
  expect((await state()).selectedIds).toEqual(["photo"]);
  expect(await shownAfter("photo")).toEqual(properties("photo"));
  // Something else selected by other means closes one as well.
  await openTool(window(), "repaint");
  await call("selectLayers", ["words"]);
  await expect.poll(shown).toEqual(properties("layer"));

  // So the LUTs' page: from there ↑ in the tree to the artboard's row. It closes, and the keys
  // are still on the row.
  if (!lacks("lut")) {
    await openTool(window(), "lut");
    await expect(rowOf("photo")).toHaveAttribute("tabindex", "0");
    await window().getByTestId("layers-panel-collapse").focus();
    await window().keyboard.press("Tab");
    expect(await focusedRow()).toBe("photo");
    await window().keyboard.press("ArrowUp");
    await expect(rowOf("artboard")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => panelOf(window())).toBe("artboard");
    expect(await focusedRow()).toBe("artboard");
  }

  // The photo's row selected after the keys delete its only text there: its panel, and the
  // keys on the row.
  await call("selectLayers", ["words"]);
  await expect(rowOf("words")).toHaveAttribute("tabindex", "0");
  await window().getByTestId("layers-panel-collapse").focus();
  await window().keyboard.press("Tab");
  expect(await focusedRow()).toBe("words");
  const s = await step(() => window().keyboard.press("Delete"));
  expect(s.attachedLayers).toEqual([]);
  await expect(rowOf("photo")).toHaveAttribute("aria-selected", "true");
  await expect.poll(focusedRow).toBe("photo");
  await window().waitForTimeout(300);
  expect(await panelOf(window())).toBe("photo");
  expect(await focusedRow()).toBe("photo");
});

// 8.11: a hidden layer selected has its inspector, and what is changed there is a step of
// it, hidden still.
test("a text hidden and its row clicked: its inspector; a size typed is one step, not drawn or saved; shown, at that size", async () => {
  test.setTimeout(90_000);
  await open();
  await openTool(window(), "none");
  await step(() => call("putLayers", [textLayer("words")]));
  const stored = leafOf(await rendered(), "words").fontSize;
  await rowOf("words").click();
  await expect(rowOf("words")).toHaveAttribute("aria-selected", "true");
  await step(() => window().keyboard.press("ControlOrMeta+Shift+KeyH"));
  expect(photoNode(await call("getDocument")).children.find(({ id }) => id === "words").visible).toBe(false);
  await expect(wrapperOf("words")).toHaveCount(0);
  const pixels = async (name) => sharp(fs.readFileSync(await saveTo(name))).raw().toBuffer();
  const unwritten = await pixels("hidden.jpg");

  await call("selectLayers", []);
  await expect(rowOf("words")).toHaveAttribute("aria-selected", "false");
  await rowOf("words").click();
  await expect(rowOf("words")).toHaveAttribute("aria-selected", "true");
  const inspector = window().locator('[data-editor-panel] [data-layer-inspector="words"]');
  await expect(inspector).toBeVisible();
  expect((await state()).panel).toBe("layer");
  const size = inspector.locator('[data-editor-section="Font"] input[type="number"]').first();
  const shown = Number(await size.inputValue());
  const larger = Math.round(shown * 1.5);
  const { historyIndex } = await step(async () => {
    await size.fill(String(larger));
    await size.press("Enter");
  });
  await window().waitForTimeout(400);
  expect((await rendered()).historyIndex, "one step").toBe(historyIndex);
  await expect(size).toHaveValue(String(larger));
  expect(photoNode(await call("getDocument")).children.find(({ id }) => id === "words").visible).toBe(false);
  await expect(wrapperOf("words")).toHaveCount(0);
  expect((await pixels("hidden-larger.jpg")).equals(unwritten), "the hidden text not saved").toBe(true);

  // Shown by its eye: at the size typed, and in the file.
  await step(() => rowOf("words").getByTestId("layer-visibility").click());
  await expect(wrapperOf("words")).toHaveCount(1);
  await expect(size).toHaveValue(String(larger));
  expect(leafOf(await rendered(), "words").fontSize).toBeGreaterThan(stored);
  expect((await pixels("shown.jpg")).equals(unwritten), "the text shown is saved").toBe(false);
});

// 8.2: the photo's row has a picture of the photo as it is seen, made again once that
// changes and has settled, as the templates' thumbnails are (125): from a copy a worker
// read, drawn in memory, never read from the GPU on the main thread. Nothing typed makes
// one. How many is counted; the pixels are not compared (software rendering on CI).
test("the photo's row has a picture of it, made again once it is turned and not after, nothing read on the main thread; typing makes none", async () => {
  await open();
  await openTool(window(), "crop");
  const thumb = rowOf("photo").getByTestId("layer-thumb");
  await expect(thumb).toBeVisible({ timeout: 10_000 });
  const made = () => call("getLayerThumbsMade");
  // As many as there are, once a second has passed without another.
  async function settledAt() {
    let then = await made();
    await expect.poll(async () => {
      await window().waitForTimeout(1000);
      const now = await made();
      const same = now === then;
      then = now;
      return same;
    }, { timeout: 15_000, intervals: [0] }).toBe(true);
    return then;
  }
  const before = await settledAt();
  expect(before).toBeGreaterThan(0);
  // What a worker read is counted by the page: the pixel workers are kept and reused
  // (inMemoryCopy), so the reads they answered are counted, not the workers made. The row's
  // own only.
  const readsBefore = await call("getWorkerReads", "layer-thumb");

  await window().evaluate(() => {
    const log = { reads: [], copies: [] };
    window.__rowThumbLog = log;
    const canvasProto = HTMLCanvasElement.prototype;
    const contextProto = CanvasRenderingContext2D.prototype;
    const { toDataURL } = canvasProto;
    const { getImageData, drawImage } = contextProto;
    window.__rowThumbUnhook = () => {
      Object.assign(canvasProto, { toDataURL });
      Object.assign(contextProto, { getImageData, drawImage });
    };
    const inMemory = (canvas) => !!canvas.getContext("2d")?.getContextAttributes().willReadFrequently;
    const sizeOf = (c) => `${c.width}x${c.height}`;
    canvasProto.toDataURL = function (...args) {
      if (!inMemory(this)) log.reads.push(`toDataURL ${sizeOf(this)}`);
      return toDataURL.apply(this, args);
    };
    contextProto.getImageData = function (...args) {
      if (!inMemory(this.canvas)) log.reads.push(`getImageData ${sizeOf(this.canvas)}`);
      return getImageData.apply(this, args);
    };
    // A canvas on the GPU drawn onto one in memory is a read, and so is one drawn onto the
    // row's small canvas, which is not likely on the GPU itself.
    contextProto.drawImage = function (source, ...rest) {
      const onto = this.canvas;
      if (source instanceof HTMLCanvasElement && !inMemory(source)
        && (inMemory(onto) || onto.getAttribute?.("data-testid") === "layer-thumb")) {
        log.copies.push({ source: sizeOf(source), onto: sizeOf(onto) });
      }
      return drawImage.call(this, source, ...rest);
    };
  });
  try {
    await step(() => window().getByRole("button", { name: /90° L/ }).click());
    await expect.poll(made, { timeout: 15_000 }).toBeGreaterThan(before);
    const turned = await settledAt();
    const log = await window().evaluate(() => window.__rowThumbLog);
    expect(log.reads).toEqual([]);
    expect(log.copies).toEqual([]);
    expect(await call("getWorkerReads", "layer-thumb"), "copies a worker read").toBeGreaterThan(readsBefore);
    await expect(thumb).toBeVisible();

    // A text typed into: the photo as it is seen is the same. (Turned to the left, the photo
    // has at 0.3 across it and in its middle what is in the middle of the file and at 0.3 down
    // it; and it is H wide.)
    await openTool(window(), "none");
    await step(() => call("putLayers", [textLayer("words", { x: 0.5, y: 0.3, fontSize: (90 * H) / W })]));
    await call("selectLayers", ["words"]);
    const words = window().locator('[data-editor-section="Content"] textarea');
    await expect(words).toBeVisible();
    await words.click();
    await window().keyboard.type(" and some more");
    await expect(words).toHaveValue(/and some more$/);
    expect(await settledAt(), "nothing made for words typed").toBe(turned);
  } finally {
    await window().evaluate(() => {
      window.__rowThumbUnhook?.();
      delete window.__rowThumbUnhook;
      delete window.__rowThumbLog;
    });
  }
});

test("a template put on leaves the frame's panel open, an element's leads back to it, two texts are aligned, Split opens from the rail", async () => {
  await open();
  await step(() => call("putLayers", [textLayer("a", { x: 0.3, y: 0.4 }), textLayer("wider", { x: 0.6, y: 0.6 })]));
  expect(await openTool(window(), "frame")).toEqual(properties("frame"));
  await step(() => window().locator('[data-frame-template="bar-id"] > button').click());
  await window().waitForTimeout(300);
  expect((await state()).panel, "a template put on leaves it open").toBe("frame");
  await call("selectLayers", ["frame/model"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await window().getByTestId("panel-parent").click();
  await expect.poll(async () => (await state()).selectedIds).toEqual(["frame"]);
  await expect.poll(() => panelOf(window())).toBe("frame");
  await expect(window().locator('[data-editor-panel="frame"] [data-frame-template="bar-id"] > button')).toHaveAttribute("aria-current", "true");
  await call("selectLayers", ["a", "wider"]);
  await expect.poll(() => panelOf(window())).toBe("multi");
  await step(() => window().locator('[data-editor-panel="multi"]').getByTitle("Align left", { exact: true }).click());
  // One is far wider than the other: it is their left edges that are one above the other.
  const [a, b] = await Promise.all(["a", "wider"].map((id) => onCanvas(id).boundingBox()));
  expect(b.width).toBeGreaterThan(a.width * 2);
  expect(Math.abs(a.x - b.x), "their left edges").toBeLessThan(1);
  expect(await pickTool(window(), "split")).toMatchObject({ mode: "split", page: null, panel: "split" });
  await expect(tool("split")).toHaveAttribute("aria-pressed", "true");
  await expectSoundDocument(window());
});

// Two texts and a line of the template's: how opaque they are is one row.
test("several layers have one opacity between them: Mixed where it differs, one step for all of them", async () => {
  await open();
  await step(() => call("putLayers", [textLayer("a", { y: 0.3, opacity: 30 }), textLayer("b", { y: 0.6, opacity: 70 })]));
  await openTool(window(), "frame");
  await step(() => window().locator('[data-frame-template="bar-id"] > button').click());
  const field = () => window().getByTestId("selection-opacity-input");
  const range = () => window().getByTestId("selection-opacity");
  const opacityOf = async (...ids) => {
    const s = await rendered();
    return ids.map((id) => s.leaves.find((layer) => layer.id === id).opacity);
  };
  await call("selectLayers", ["a", "b", "frame/model"]);
  await expect(field()).toHaveValue("");
  await expect(field()).toHaveAttribute("placeholder", "Mixed");
  // Nothing of one of them alone is there to be changed by mistake.
  await expect(window().locator('[data-editor-section="Content"]')).toHaveCount(0);
  await step(async () => {
    await field().fill("50");
    await field().press("Enter");
  });
  expect(await opacityOf("a", "b", "frame/model")).toEqual([50, 50, 50]);
  await expect(field()).toHaveValue("50");
  await call("undo");
  expect(await opacityOf("a", "b", "frame/model"), "undone").toEqual([30, 70, 100]);
  // The slider dragged is one step too, however far.
  await call("selectLayers", ["a", "b"]);
  const box = await range().boundingBox();
  const y = box.y + box.height / 2;
  await step(async () => {
    await window().mouse.move(box.x + 4, y);
    await window().mouse.down();
    await window().mouse.move(box.x + box.width / 2, y, { steps: 8 });
    await window().mouse.up();
  });
  const [a, b] = await opacityOf("a", "b");
  expect(a).toBe(b);
  expect(Math.abs(a - 50)).toBeLessThan(10);
  expect((await call("getPlanCanvas")).failed, "the plan").toBeFalsy();
  await expectSoundDocument(window());
});

// A panel taken away by what the keys pressed in it: the focus goes on in the card where
// another takes its place, else to the page (docs/focus-design.md, rule 1); a click elsewhere
// then is not followed by it. Undo is in the top bar, and keeps the focus it was pressed with.
test("from the keys, an Escape to another panel hands the focus on in the card, one that leaves none or an undo gives it to the page, and the top bar's Undo keeps it", async () => {
  await open();
  expect(await openTool(window(), "none")).toEqual(properties(null));
  const inCard = () => window().evaluate(() => {
    const el = document.activeElement;
    return !!el && el !== document.body && !!el.closest("[data-editor-panel]");
  });
  const inLayer = window().locator('[data-editor-panel="layer"] [data-editor-section="Font"] button').first();
  const inPhoto = window().getByTestId("frame-photo-radius");
  const selectedNow = async () => (await state()).selectedIds;

  // The text taken by the undo, there is no panel.
  const before = await rendered();
  await step(() => call("putLayers", [textLayer("a", { y: 0.3 })]));
  await call("selectLayers", ["a"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await inLayer.focus();
  await window().keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex);
  await expect.poll(() => panelOf(window())).toBeNull();
  await expect.poll(onPage, "undone").toBe(true);

  // Undo in the top bar, with something left to undo.
  await step(() => call("putLayers", [textLayer("a", { y: 0.3 })]));
  await step(() => call("putLayers", [textLayer("a", { y: 0.3 }), textLayer("b", { y: 0.6 })]));
  await call("selectLayers", ["b"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await window().getByTestId("editor-undo").focus();
  await step(() => window().keyboard.press("Enter"), -1);
  await expect.poll(() => panelOf(window())).toBeNull();
  expect(await focusedTestId()).toBe("editor-undo");
  await step(() => window().getByTestId("editor-redo").click());

  // Escape from a text in a group is a level up, to the group's panel; from there, to none.
  await call("selectLayers", ["a", "b"]);
  await expect.poll(() => panelOf(window())).toBe("multi");
  await step(() => window().keyboard.press("ControlOrMeta+KeyG"));
  const [group] = await selectedNow();
  await call("selectLayers", ["a"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  await inLayer.focus();
  await window().keyboard.press("Escape");
  await expect.poll(selectedNow).toEqual([group]);
  await expect.poll(() => panelOf(window())).toBe("group");
  await expect.poll(inCard, "Escape to the group").toBe(true);
  await window().keyboard.press("Escape");
  await expect.poll(() => panelOf(window())).toBeNull();
  expect(await call("getEditorOpen")).toBe(true);
  await expect.poll(onPage, "Escape to none").toBe(true);

  // So from the photo's panel.
  expect(await openTool(window(), "photo")).toEqual(properties("photo"));
  await inPhoto.focus();
  await window().keyboard.press("Escape");
  await expect.poll(() => panelOf(window())).toBeNull();
  expect(await call("getEditorOpen")).toBe(true);
  await expect.poll(onPage, "Escape on the photo's").toBe(true);

  // Not after a click: the pointer leaves the focus where it put it (on the page, here).
  expect(await openTool(window(), "photo")).toEqual(properties("photo"));
  await inPhoto.focus();
  await window().locator('[data-editor-panel="photo"] [data-panel-header] h3').click();
  await call("selectLayers", ["artboard"]);
  await expect.poll(() => panelOf(window())).toBe("artboard");
  await window().waitForTimeout(300);
  expect(await inCard(), "after a click").toBe(false);
});

// A field's Enter gives the focus to the page (docs/focus-design.md, rule 3), and nothing in
// the card takes it back: Space is then the hand's, not a press of a template's button.
async function spaceIsTheHand() {
  const { historyIndex } = await rendered();
  await window().keyboard.down(" ");
  await window().keyboard.up(" ");
  await window().waitForTimeout(500);
  expect((await rendered()).historyIndex, "Space pressed nothing").toBe(historyIndex);
}

// The Custom size's field and a margin's cell are focused from code after a click (as the
// chip opens it, and on the cell's mouseup), so not marked as the pointer's.
test("Enter in the Custom size's field, opened by its chip, gives the focus to the page: Space then puts on no template, once the card is closed", async () => {
  await open();
  expect(await openTool(window(), "frame")).toEqual(properties("frame"));
  await openExport();
  await sizeChip("custom").click();
  const custom = window().getByTestId("export-px");
  await expect(custom).toBeFocused();
  await custom.selectText();
  await window().keyboard.type("1500");
  await step(() => window().keyboard.press("Enter"));
  expect(boardOf(await call("getDocument")).export.scale).toEqual({ mode: "long-edge", px: 1500 });
  expect(await onPage(), "after the Custom size's Enter").toBe(true);
  await closeExport();
  expect(await onPage(), "with its card closed").toBe(true);
  await spaceIsTheHand();
  expect(boardOf(await call("getDocument")).children.filter(({ type }) => type === "instance"), "no template").toEqual([]);
});

test("Enter in a margin's cell, clicked with a template on, gives the focus to the page: Space then leaves the margins", async () => {
  await open();
  expect(await openTool(window(), "frame")).toEqual(properties("frame"));
  await step(() => window().locator('[data-frame-template="bar-id"] > button').click());
  const top = window().locator('[data-editor-panel="frame"] [title="Top"] input[type="number"]');
  await top.click();
  await expect(top).toBeFocused();
  await top.selectText();
  await window().keyboard.type("9");
  await step(() => window().keyboard.press("Enter"));
  const { pad } = boardOf(await call("getDocument")).size;
  expect(pad.top).toBeCloseTo(0.09, 6);
  expect(await onPage(), "after the margin's Enter").toBe(true);
  await spaceIsTheHand();
  expect(boardOf(await call("getDocument")).size.pad, "the template not put on again").toEqual(pad);
});

// From the keys, with a size typed or nothing changed (nothing is drawn again then): a key
// that takes the field's panel away after it does not bring the focus back into the card.
test("Enter in a field from the keys gives the focus to the page: the arrows move the text, and Escape after an Enter that changed nothing leaves it there", async () => {
  await open();
  await step(() => call("putLayers", [textLayer("words")]));
  expect(await openTool(window(), "none")).toEqual(properties(null));
  await call("selectLayers", ["words"]);
  await expect.poll(() => panelOf(window())).toBe("layer");
  const size = window().locator('[data-editor-panel="layer"] [data-editor-section="Font"] input[type="number"]').first();
  await size.focus();
  await size.selectText();
  await window().keyboard.type("140");
  await step(() => window().keyboard.press("Enter"));
  expect(await onPage(), "after a size typed and Enter").toBe(true);

  // The arrows are the stage's again: the text moves a screen pixel, one step.
  const at = (s) => s.displayLayers.find((layer) => layer.id === "words");
  const before = await rendered();
  const after = await step(() => window().keyboard.press("ArrowRight"));
  expect(at(after).x - at(before).x).toBeCloseTo(1 / before.outputRect.width, 6);
  expect(await onPage(), "after the arrow").toBe(true);

  await size.focus();
  await window().keyboard.press("Enter");
  await expect.poll(onPage, "after an Enter that changed nothing").toBe(true);
  await window().keyboard.press("Escape");
  await expect.poll(() => panelOf(window())).toBeNull();
  expect(await call("getEditorOpen")).toBe(true);
  await window().waitForTimeout(300);
  expect(await onPage(), "after Escape").toBe(true);
  await spaceIsTheHand();
  expect(boardOf(await call("getDocument")).children.filter(({ type }) => type === "instance"), "no template").toEqual([]);
});

// ── Typed, and the canvas pressed ────────────────────────────────────────────

const fontSize = () => window().locator('[data-editor-panel="layer"] [data-editor-section="Font"] input[type="number"]').first();
const sizesNow = async () => Object.fromEntries((await rendered()).leaves.map((layer) => [layer.id, layer.fontSize]));
const undo = () => step(() => window().keyboard.press("ControlOrMeta+z"), -1);
// A size typed for the text "a", and not entered.
async function typeSize(size) {
  await onCanvas("a").click();
  await fontSize().click();
  await window().keyboard.type(String(size));
}

// A press on the canvas drags, so it takes the focus from nothing by itself: what is typed ends
// all the same, before the press selects anything.
test("a size or words typed for one text are that one's when another, or the photo, is pressed on the canvas, and the keys are the canvas's from then on", async () => {
  await open();
  await openTool(window(), "none");
  await step(() => call("putLayers", [textLayer("a", { y: 0.3, fontSize: 70 }), textLayer("b", { y: 0.7, fontSize: 100 })]));
  const photoBeside = () => window().locator("[data-editor-photo-pan-hotspot]").click({ position: { x: 20, y: 20 } });
  for (const [next, selectedIds] of [[() => onCanvas("b").click(), ["b"]], [photoBeside, ["photo"]]]) {
    await step(async () => {
      await typeSize(40);
      await next();
    });
    expect([(await state()).selectedIds, await onPage()]).toEqual([selectedIds, true]);
    if (selectedIds[0] === "b") await expect(fontSize(), "b's own").toHaveValue("100");
    else await expect(fontSize(), "the photo has none").toHaveCount(0);
    expect(await sizesNow()).toEqual({ a: 40, b: 100 });
    await undo();
    expect(await sizesNow()).toEqual({ a: 70, b: 100 });
  }

  await onCanvas("a").click();
  await window().locator('[data-editor-panel="layer"] textarea').first().click();
  await window().keyboard.press("End");
  await step(async () => {
    await window().keyboard.type("lpha");
    await onCanvas("b").click();
  });
  const at = async () => (await rendered()).displayLayers.find(({ id }) => id === "b").x;
  const from = await at();
  await step(() => window().keyboard.press("ArrowRight"));
  expect(await at()).toBeGreaterThan(from);
  await step(() => window().keyboard.press("Backspace"));
  expect((await state()).leaves.map(({ id, text }) => [id, text])).toEqual([["a", "alpha"]]);

  // A row the keys went through gives them up as a field does.
  await undo();
  await rowOf("a").focus();
  await window().keyboard.press("ArrowUp");
  expect(await focusedRow()).toBe("b");
  await onCanvas("a").click();
  await step(() => window().keyboard.press("ArrowLeft"));
  expect((await state()).selectedIds).toEqual(["a"]);
});

test("a size typed for a text and the text at once dragged, scaled or turned on the canvas: both, each a step, from the size typed", async () => {
  await open();
  await openTool(window(), "none");
  await step(() => call("putLayers", [textLayer("a", { x: 0.42, y: 0.42, fontSize: 70 })]));
  const a = async () => unplaced((await rendered()).leaves[0]);
  const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
  const grip = (name) => window().locator(`[data-selection-handle="${name}"]`).last();
  // From the middle of `on` to `to(it, the text's own middle)`.
  async function pull(on, to) {
    const [from, about] = [middle(await on.boundingBox()), middle(await onCanvas("a").boundingBox())];
    const end = to(from, about);
    await window().mouse.move(from.x, from.y);
    await window().mouse.down();
    await window().mouse.move(end.x, end.y, { steps: 6 });
    await window().mouse.up();
  }
  const from = await a();
  const times = (k) => ({ x, y }, about) => ({ x: about.x + k * (x - about.x), y: about.y + k * (y - about.y) });
  const GESTURES = {
    dragged: [() => onCanvas("a"), ({ x, y }) => ({ x: x + 47, y: y + 61 }), (now) => expect([now.fontSize, now.anchor.u > from.anchor.u + 0.02, now.anchor.v > from.anchor.v + 0.02]).toEqual([40, true, true])],
    scaled: [() => grip("resize"), times(2), (now) => expect(now.fontSize).toBe(80)],
    turned: [() => grip("rotate"), ({ x, y }) => ({ x: x + 60, y: y + 20 }), (now) => expect([now.fontSize, now.rotation > 20]).toEqual([40, true])],
  };
  for (const [name, [on, to, check]] of Object.entries(GESTURES)) {
    await step(async () => {
      await typeSize(40);
      await pull(on(), to);
    }, 2);
    check(await a());
    await undo();
    expect(await a(), `${name}, undone`).toEqual({ ...from, fontSize: 40 });
    await undo();
    expect(await a()).toEqual(from);
  }
  // One that is only the text's once the field is left: 8, the least, and no smaller by its handle.
  await step(async () => {
    await typeSize(5);
    await pull(grip("resize"), times(0.5));
  });
  expect((await a()).fontSize).toBe(8);
});

test("in Chinese the ratio's cells are one line each", async () => {
  await open();
  expect(await openTool(window(), "artboard")).toEqual(properties("artboard"));
  await window().evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
  try {
    await expect(window().locator("[data-frame-aspect]").getByRole("button", { name: "原图", exact: true })).toBeVisible();
    const cells = await window().locator("[data-frame-aspect] button[aria-pressed]").evaluateAll(
      (all) => all.map((el) => ({ text: el.textContent, tall: el.scrollHeight > el.clientHeight })),
    );
    expect(cells.map(({ text }) => text)).toEqual(["原图", "1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"]);
    expect(cells.filter(({ tall }) => tall), "a cell on two lines").toEqual([]);
  } finally {
    await window().evaluate(() => window.__afterframeTest.setLocale("en"));
  }
});
