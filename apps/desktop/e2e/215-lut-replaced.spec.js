// A LUT's file replaced while the editor is open (#615): the same path, so the same id, with
// another table in it. Everything that shows the photo under the LUT shows it by the new one
// once the window is back in front: the preview, the sharp raster over it, the LUT's
// thumbnail, Split's picture; and what is saved is of one table from its first row to its
// last (its bands are graded by a worker each, which used to keep the first table it read).
//
// A photo of one red, and tables that make a plain colour of it each, so a row tells which
// one it was graded by. macOS only, as the LUT tool is.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument } = require("./helpers/app");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { registerPhoto } = require("./helpers/slices");

// A LUT of n³ points: what `f` makes of each (r, g, b in 0..1). As many bytes for any `f`.
function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  }
  return `LUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

const RED = { r: 0xde, g: 0x20, b: 0x0d };
const BLUE = (r, g, b) => [b, g, r];
const GREEN = (r, g, b) => [g, r, b];
const MAGENTA = (r, g, b) => [r, b, r];
const YELLOW = (r, g, b) => [r, r, b];
const COLOURS = { red: [0xde, 0x20, 0x0d], blue: [0x0d, 0x20, 0xde], green: [0x20, 0xde, 0x0d], magenta: [0xde, 0x0d, 0xde], yellow: [0xde, 0xde, 0x0d] };
const nameOf = (rgb) => Object.keys(COLOURS).find((name) => COLOURS[name].every((v, i) => Math.abs(v - rgb[i]) <= 6)) ?? `[${[...rgb].slice(0, 3)}]`;
// The rows of a picture as runs: "blue×125 green×375".
const runsOf = (names) => names.reduce((out, name) => {
  if (out.at(-1)?.[0] === name) out.at(-1)[1] += 1;
  else out.push([name, 1]);
  return out;
}, []).map(([name, n]) => `${name}×${n}`).join(" ");

let ctx;
let tmp;
let photo;
const toasts = () => ctx.window.getByTestId("toast-card");
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const split = () => backdoor("getSplitState");
const lutState = () => backdoor("getLutState");
// Its cell in its own pack: one chosen is in Recently used too.
const cell = (name) => ctx.window.locator(`[data-lut-cell][data-lut-group-key*='|'][data-lut-name='${name}']`);
const entryOf = async (name) => (await ctx.window.evaluate(() => window.mediaWorkspace.listLuts())).luts.find((lut) => lut.name === name);
// The user comes back from Finder.
const comeBack = () => ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));

// A LUT imported from a pack of its own, `text` in it: its entry in the library.
async function importLut(name, text, folder = `${name} pack`) {
  const pack = path.join(tmp, folder);
  fs.rmSync(pack, { recursive: true, force: true });
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, `${name}.cube`), text);
  const { imported } = await ctx.window.evaluate((dir) => window.mediaWorkspace.importLuts([dir]), pack);
  expect(imported).toHaveLength(1);
  return entryOf(name);
}

async function chooseLut(name) {
  await openTool(ctx.window, "lut");
  await comeBack();
  await expect(cell(name)).toHaveCount(1, { timeout: 10_000 });
  await cell(name).click();
  await expect.poll(async () => (await lutState()).lut?.name).toBe(name);
  await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
}

// The photo in the LUT tool, down its middle: one name a sample.
async function stageRows() {
  const seen = [];
  for (const y of [0.05, 0.2, 0.4, 0.6, 0.8, 0.95]) seen.push(nameOf((await backdoor("sampleDisplayPixel", 0.5, y)) ?? []));
  return runsOf(seen);
}
const thumbColour = (name) => cell(name).evaluate(async (el) => {
  const img = el.querySelector("img");
  if (!img?.naturalWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const g = canvas.getContext("2d");
  g.drawImage(img, 0, 0);
  return [...g.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data];
}).then((rgb) => (rgb ? nameOf(rgb) : "none"));
// Split's picture down the middle of the first panel, once it is drawn.
async function splitRows() {
  if ((await split()).picture?.status !== "ready") return "not ready";
  const { windows: [w], board } = await split();
  const rows = await ctx.window.locator("[data-split-picture]").evaluate((canvas, [win, b]) => {
    const [sx, sy] = [canvas.width / b.w, canvas.height / b.h];
    const [y0, y1] = [Math.ceil(win.top * sy), Math.floor((win.top + win.height) * sy)];
    const { data } = canvas.getContext("2d").getImageData(Math.floor((win.left + win.width / 2) * sx), y0, 1, y1 - y0);
    return Array.from({ length: y1 - y0 }, (_, i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  }, [w, board]);
  return new Set(rows.map(nameOf)).size === 1 ? nameOf(rows[0]) : runsOf(rows.map(nameOf));
}
async function intoSplit() {
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
}
async function fileRows(file) {
  const raw = await readRaw(file);
  return runsOf(Array.from({ length: raw.height }, (_, y) => nameOf(pixelAt(raw, raw.width >> 1, y))));
}
// The hash the last file saved has in its recipe, of the LUT it was graded by.
const savedHash = () => ctx.window.evaluate(async (file) => {
  const { asset_id: id } = await window.mediaWorkspace.getAssetDetail(file);
  const { recipe } = await window.mediaWorkspace.getEditRecipe(id);
  return recipe.doc.artboards[0].children.find((node) => node.id === "photo").adjustments[0].lut.hash;
}, path.join(tmp, `saved-${written}.png`));
const hashOf = (text) => crypto.createHash("sha1").update(text).digest("hex");
let written = 0;
async function savedRows() {
  const file = path.join(tmp, `saved-${++written}.png`);
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  return fileRows(file);
}
async function panelRows() {
  const dir = path.join(tmp, `panels-${++written}`);
  fs.mkdirSync(dir);
  expect(await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir)).toBeTruthy();
  const { paths } = await backdoor("lastSplitExport");
  return Promise.all(paths.map(fileRows));
}
// The notes of what was saved, which stand over the panel's cells.
async function clearToasts() {
  for (let n = await toasts().count(); n > 0; n = await toasts().count()) {
    await toasts().first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}
// All there is of the photo under the LUT is of one colour, `name`: what is on the stage and
// in the panel, a save, Split's picture and its panels.
async function expectEverywhere(lut, name) {
  await openTool(ctx.window, "lut");
  await expect.poll(stageRows, { message: "the preview", timeout: 15_000 }).toBe(`${name}×6`);
  await expect.poll(() => thumbColour(lut), { message: "the thumbnail", timeout: 15_000 }).toBe(name);
  expect(await savedRows(), "the saved file").toBe(`${name}×500`);
  await intoSplit();
  await expect.poll(splitRows, { message: "Split's picture", timeout: 15_000 }).toBe(name);
  for (const [i, rows] of (await panelRows()).entries()) expect(rows, `panel ${i + 1}`).toBe(`${name}×500`);
}

test.describe("a LUT's file replaced in place (macOS)", () => {
  test.skip(process.platform !== "darwin", "the LUT tool is macOS-only for now");

  test.beforeAll(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-lut-replaced-")));
    ctx = await launchApp({ testName: "lut-replaced" });
    photo = path.join(tmp, "red.png");
    await sharp({ create: { width: 1200, height: 500, channels: 3, background: RED } }).png().toFile(photo);
    await registerPhoto(ctx.window, photo);
  });
  test.afterAll(async () => {
    await closeApp(ctx?.app, ctx?.userDataDir);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });
  test.beforeEach(async () => {
    await openEditorOn(ctx.window, photo);
  });
  test.afterEach(async () => {
    await clearToasts();
    if (!(await backdoor("getEditorOpen"))) return;
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  });

  test("the preview, the thumbnail, Split and what is saved are of the new file, of another size or the same, and no picture is of two", async () => {
    test.setTimeout(120_000);
    const { path: file, id } = await importLut("Look", cubeText(3, BLUE));
    await chooseLut("Look");
    await expect.poll(stageRows, { timeout: 15_000 }).toBe("blue×6");
    await expect.poll(() => thumbColour("Look"), { timeout: 15_000 }).toBe("blue");

    // One of another size: the workers that graded the preview and the thumbnail have the old
    // table, the others none.
    fs.writeFileSync(file, cubeText(5, GREEN));
    await comeBack();
    await expectEverywhere("Look", "green");

    // One of the same size, as every worker has graded a save by the last one; and of the
    // same modification time, as a copy that keeps the original's (Finder's) can be.
    const was = fs.statSync(file);
    fs.writeFileSync(file, cubeText(5, MAGENTA));
    fs.utimesSync(file, was.atime, was.mtime);
    expect([fs.statSync(file).size, Math.round(fs.statSync(file).mtimeMs)]).toEqual([was.size, Math.round(was.mtimeMs)]);
    await comeBack();
    await expectEverywhere("Look", "magenta");

    // Still the same LUT to the document, at the strength it had.
    expect((await lutState()).lut).toMatchObject({ id, name: "Look", strength: 1 });
  });

  test("in Split, its picture follows the file without a step into the LUT tool", async () => {
    const { path: file } = await importLut("In Split", cubeText(4, BLUE));
    await chooseLut("In Split");
    await intoSplit();
    await expect.poll(splitRows, { timeout: 15_000 }).toBe("blue");
    fs.writeFileSync(file, cubeText(4, YELLOW));
    await comeBack();
    await expect.poll(splitRows, { timeout: 15_000 }).toBe("yellow");
    for (const rows of await panelRows()) expect(rows).toBe("yellow×500");
  });

  test("a save is of one file though the library was not read again, and the stage follows it", async () => {
    const { path: file } = await importLut("Unseen", cubeText(6, BLUE));
    await chooseLut("Unseen");
    await expect.poll(stageRows, { timeout: 15_000 }).toBe("blue×6");
    // Its text let go of: more LUTs seen since than the pool keeps the text of.
    for (let i = 0; i < 8; i++) await importLut(`Passer-by ${i}`, cubeText(2, (r, g, b) => [r, g, b * (1 - i / 10)]));
    await comeBack();
    for (let i = 0; i < 8; i++) {
      await cell(`Passer-by ${i}`).scrollIntoViewIfNeeded();
      await expect.poll(() => cell(`Passer-by ${i}`).locator("img").count(), { timeout: 15_000 }).toBe(1);
    }
    fs.writeFileSync(file, cubeText(6, GREEN));
    expect(await savedRows()).toBe("green×500");
    expect(await savedHash()).toBe(hashOf(cubeText(6, GREEN)));
    await expect.poll(stageRows, { timeout: 15_000 }).toBe("green×6");
  });

  test("a save by the one before, whose text is still here, has that one's hash in its recipe", async () => {
    const { path: file } = await importLut("Kept", cubeText(4, BLUE));
    await chooseLut("Kept");
    fs.writeFileSync(file, cubeText(4, GREEN));
    expect(await savedRows()).toBe("blue×500");
    expect(await savedHash()).toBe(hashOf(cubeText(4, BLUE)));
  });

  test("Overwrite has something to write again once the file is replaced, and writes the photo by the new one", async () => {
    const own = path.join(tmp, "overwritten.png");
    fs.copyFileSync(photo, own);
    await registerPhoto(ctx.window, own);
    await closeEditor(ctx.window);
    await openEditorOn(ctx.window, own);
    const { path: file } = await importLut("Written", cubeText(4, BLUE));
    await chooseLut("Written");
    const button = ctx.window.locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
    const written = async () => {
      await expect(toasts().first()).toBeVisible({ timeout: 20_000 });
      await clearToasts();
      await expect(button).toBeDisabled();
      return fileRows(own);
    };
    await button.click();
    await ctx.window.locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite" }).click();
    expect(await written()).toBe("blue×500");
    fs.writeFileSync(file, cubeText(4, GREEN));
    await comeBack();
    await expect(button).toBeEnabled();
    await button.click(); // it asks once
    expect(await written()).toBe("green×500");
  });

  test("the sharp raster over the preview is of the new file too", async () => {
    const large = path.join(tmp, "large-red.png");
    await sharp({ create: { width: 6000, height: 4000, channels: 3, background: RED } }).png().toFile(large);
    await registerPhoto(ctx.window, large);
    await closeEditor(ctx.window);
    await openEditorOn(ctx.window, large);
    const { path: file, id } = await importLut("Sharp", cubeText(7, BLUE));
    await chooseLut("Sharp");
    const doc = await backdoor("getDocument");
    Object.assign(doc.artboards[0].children.find((node) => node.id === "photo").geometry, { crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } });
    await backdoor("loadDocument", doc);
    // Named by the tier it is drawn from, and what it is of.
    const onStage = async () => {
      const { shown, gradedId } = await backdoor("getRoi");
      return `${shown && gradedId === id ? "raster" : "preview"} ${nameOf((await backdoor("sampleDisplayPixel", 0.5, 0.5)) ?? [])}`;
    };
    await expect.poll(onStage, { timeout: 20_000 }).toBe("raster blue");
    fs.writeFileSync(file, cubeText(7, GREEN));
    await comeBack();
    await expect.poll(onStage, { timeout: 20_000 }).toBe("raster green");
  });

  test("a LUT in the place of one moved to the Trash, by the same name, is itself", async () => {
    // Out of the library, not into this Mac's Trash.
    await ctx.app.evaluate(({ shell }, dir) => {
      const { renameSync } = process.getBuiltinModule("node:fs");
      shell.trashItem = async (file) => renameSync(file, `${dir}/trashed.cube`);
    }, tmp);
    const first = await importLut("Again", cubeText(5, (r, g, b) => [b, g, r * 0.999]), "Again");
    await chooseLut("Again");
    await expect.poll(stageRows, { timeout: 15_000 }).toBe("blue×6");
    expect(await savedRows()).toBe("blue×500"); // every worker has its table

    await cell("Again").click({ button: "right" });
    await ctx.window.locator("button", { hasText: "Move to Trash" }).click();
    await ctx.window.getByRole("button", { name: "Move to Trash", exact: true }).last().click();
    await expect(cell("Again")).toHaveCount(0, { timeout: 10_000 });
    expect((await lutState()).lut).toBe(null);

    const second = await importLut("Again", cubeText(5, (r, g, b) => [g, r * 0.999, b]), "Again");
    expect(second.id).toBe(first.id);
    await chooseLut("Again");
    await expectEverywhere("Again", "green");
  });
});
