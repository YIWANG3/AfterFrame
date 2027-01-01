// A file the editor or an agent saves has its recipe in the library: the document it was
// made of, for it to be edited again from its original. Here what the app leaves in the
// catalog and in edit-assets by each way of saving, and what is said where it leaves none.
// Then the way back: such a file is opened on its original with that edit on it, as E, the
// lightbox's pencil and the menu do by themselves, and is written over or saved beside.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, openEditorOn, openTool, insertText, waitForEditor, closeEditor, dismissToasts, callToolOk, importAndWait, expectSoundDocument, lacks,
} = require("./helpers/app");
const { putLayers } = require("./helpers/document");
const { clickLightboxControl } = require("./helpers/lightbox");
const { sqlite } = require("./helpers/sqlite");
const { writeGradient } = require("./helpers/parity");
const { writeExif, readExif } = require("./helpers/images");
const { fingerprintOf } = require("../electron/editRecipes");

const [WIDTH, HEIGHT] = [1200, 800];
const CUT = { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
// What is in pier.jpg's EXIF and none of what the library reads for itself.
const SIGNED = { "IFD0:Artist": "林晓", "IFD0:Copyright": "© 2026 林晓", "ExifIFD:SerialNumber": "SN0123" };
let ctx;
let dir;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const inDir = (name) => path.join(dir, name);

// What the library lists of it.
async function libraryRow(name) {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  return rows.find(({ image_path: file }) => file === inDir(name));
}

// The photo and the recipe an output has in the catalog, null for one with none.
async function rowOf(file) {
  const id = await assetOf(file);
  expect(id, `${file} is in the library`).toBeTruthy();
  const row = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
    `SELECT child_asset_id, recipe_json FROM asset_links WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`, { separator: "\t" });
  const at = row.indexOf("\t");
  return at < 0 ? null : { id, source: row.slice(0, at), recipe: JSON.parse(row.slice(at + 1)) };
}

// What of every recipe holds: it is of the photo as it is on the disk and of the file as it
// was written, its pictures are in the library under their hashes, and it can be opened.
async function expectSound(row, file, photo) {
  const { recipe } = row;
  const { width, height } = await sharp(file).metadata();
  expect(recipe.file).toMatchObject({ width, height, fingerprint: await fingerprintOf(file) });
  const photoId = await assetOf(photo);
  expect(row.source).toBe(photoId);
  expect(recipe.doc.sources.s1).toMatchObject({ assetId: photoId, rendition: "original", orientation: 1, fingerprint: await fingerprintOf(photo) });
  for (const name of recipe.assets) {
    const bytes = fs.readFileSync(path.join(ctx.catalogDir, "edit-assets", name.slice(0, 2), name));
    expect(crypto.createHash("sha1").update(bytes).digest("hex")).toBe(path.parse(name).name);
  }
  expect(JSON.stringify(recipe)).not.toContain("data:");
  const read = await ctx.window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), row.id);
  expect(read).toMatchObject({ readOnly: null });
}

// Save As pressed, and `name` beside the photo picked.
async function pickSaveAs(name) {
  await dismissToasts(ctx.window);
  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, inDir(name));
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
}

// The open edit saved as `name` beside the photo: the toast that says so.
async function saveAs(name) {
  await pickSaveAs(name);
  const toast = ctx.window.getByTestId("toast-card").filter({ hasText: /^Saved/ });
  await expect(toast).toHaveCount(1, { timeout: 30_000 });
  return toast;
}

const editorButton = (name) => ctx.window.locator("[data-layer='editor']").getByRole("button", { name, exact: true });
const overwriteButton = () => editorButton("Overwrite");
const question = () => ctx.window.locator("[data-layer='confirm']");
const toastWith = (hasText) => ctx.window.getByTestId("toast-card").filter({ hasText });
// A backslash in a CSS string starts an escape: a name in a folder has one on Windows.
const cardOf = (name) => ctx.window.locator(`[data-gallery-item='true'][data-image-path$='${name.replace(/[\\']/g, "\\$&")}']`);
const rendered = async () => {
  await call("waitForRender");
  return call("getState");
};
// The artboard without what another opening of it may have otherwise: which file a picture is
// (its own on this computer, or the library's of it), and the panels' ratio, which is the last
// one picked where it has none.
const PICTURES = ["blob", "file", "library", "asset"];
const contentsOf = ({ artboards: [board] }) => JSON.parse(JSON.stringify({ ...board, slices: null },
  (key, value) => (PICTURES.includes(value?.kind) ? "a picture" : key === "rawPath" ? undefined : value)));

// Until an edit that was opened is there, and it is known whether there is anything new in it.
async function opened() {
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  return rendered();
}

// The app's own ways in, of a photo in the grid: each opens what is the default for it.
const PRESS = {
  async E(name) {
    await cardOf(name).click();
    await ctx.window.keyboard.press("e");
  },
  async menu(name) {
    await cardOf(name).click({ button: "right" });
    await ctx.window.getByText("Edit…", { exact: true }).click();
  },
  async pencil(name) {
    await cardOf(name).dblclick();
    await clickLightboxControl(ctx.window, ctx.window.locator("[data-layer='lightbox']").getByRole("button", { name: /^Edit/, includeHidden: true }));
  },
};
async function press(name, way = "E") {
  await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [await assetOf(inDir(name))] });
  await expect(cardOf(name)).toBeVisible({ timeout: 10_000 });
  await dismissToasts(ctx.window); // the app says that an agent showed it
  await PRESS[way](name);
  return opened();
}

// The Inspector's two buttons, by what they call.
async function openFrom(name, from) {
  await dismissToasts(ctx.window);
  const did = await call("openEditor", await libraryRow(name), { from });
  await opened();
  return did;
}

async function overwrite() {
  await dismissToasts(ctx.window);
  await overwriteButton().click();
  // Asked once while the photo is open.
  await expect.poll(async () => (await question().count()) || (await toastWith(/^Saved/).count())).toBeGreaterThan(0);
  const asked = await question().count();
  const words = asked ? await question().innerText() : null;
  if (asked) await question().getByRole("button", { name: "Overwrite" }).click();
  await expect(toastWith(/^Saved/)).toHaveCount(1, { timeout: 30_000 });
  await expect(overwriteButton()).toBeDisabled();
  return words;
}

// Of a text put on the photo, whose place it takes. By the modal's own provider for tests, which
// writes the words on this computer.
async function addHandwriting(words) {
  const { leaves: before } = await rendered();
  await insertText(ctx.window, words);
  await ctx.window.getByTestId("text-handwriting").click();
  await expect(ctx.window.getByTestId("handwriting-text-input")).toHaveValue(words);
  await ctx.window.getByTestId("handwriting-generate").click();
  await expect(ctx.window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
  await ctx.window.getByTestId("handwriting-add").click();
  await expect.poll(async () => (await rendered()).leaves.map(({ type }) => type)).toEqual([...before.map(({ type }) => type), "image"]);
}

const bytesOf = (name) => fs.readFileSync(inDir(name));
const textsOf = ({ leaves: layers }) => layers.map(({ text }) => text);
const says = (words) => expect(toastWith(words)).toHaveCount(1);
const saysNothing = () => expect(ctx.window.getByTestId("toast-card")).toHaveCount(0);
// Greyed for good, whatever is edited, and why.
async function expectNoOverwrite(why) {
  await call("addTextLayer", "another");
  expect(textsOf(await rendered())).toContain("another");
  await expect(overwriteButton()).toBeDisabled();
  await expect(overwriteButton()).toHaveAttribute("title", why);
  await call("undo");
}

// `name` beside the photo it is made of, with `edit` on that (loadRecipe's), and closed.
async function saveEditOf(photo, name, edit) {
  await openPhoto(photo);
  await waitForEditor(ctx.window, { preview: true });
  await call("loadRecipe", edit);
  await saveAs(name);
  await closeEditor(ctx.window);
  return rowOf(inDir(name));
}
async function turnRight() {
  const { photo: { geometry: { orient: { q: quarterTurns } } } } = await rendered();
  await openTool(ctx.window, "crop");
  await ctx.window.getByRole("button", { name: "90° R" }).click();
  await expect.poll(async () => (await rendered()).photo.geometry.orient.q).toBe((quarterTurns + 1) % 4);
}
const TEXT = (text) => ({ geometry: CUT, layers: [{ type: "text", text, x: 0.5, y: 0.5 }] });

async function openPhoto(name) {
  await dismissToasts(ctx.window);
  await openEditorOn(ctx.window, await libraryRow(name));
  await waitForEditor(ctx.window);
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "edit-recipe", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  for (const [name, background] of [["harbour.jpg", "#286eaa"], ["removed.jpg", "#aa6e28"]]) {
    await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background } }).jpeg().toFile(inDir(name));
  }
  // No part of these is another part. One each, for what is done to a photo in a test.
  await writeGradient(inDir("gradient.png"), { width: WIDTH, height: HEIGHT });
  for (const name of ["pier", "quay", "cliff", "marsh", "dunes", "inlet", "cove", "bay", "reef"]) {
    await sharp(inDir("gradient.png")).withMetadata().jpeg({ quality: 95 }).toFile(inDir(`${name}.jpg`));
  }
  fs.rmSync(inDir("gradient.png"));
  writeExif(inDir("pier.jpg"), SIGNED);
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await ctx.window.evaluate(() => window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" } }));
  // Beside the photos, and no photo of the library.
  await sharp({ create: { width: 64, height: 48, channels: 4, background: "#ffcc00" } }).png().toFile(inDir("star.png"));
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("what the editor saves has its recipe: drawn, cut from the file, and each slice its own", async () => {
  test.setTimeout(120_000);
  const photo = inDir("harbour.jpg");
  await openPhoto("harbour.jpg");
  await call("loadRecipe", { geometry: CUT, layers: [{ type: "text", text: "kept", x: 0.5, y: 0.5 }, { type: "sticker", path: inDir("star.png"), x: 0.2, y: 0.2, scale: 0.1 }] });
  await expect(await saveAs("drawn.jpg")).toContainText("drawn.jpg");
  const drawn = await rowOf(inDir("drawn.jpg"));
  await expectSound(drawn, inDir("drawn.jpg"), photo);
  expect(drawn.recipe.render).toMatchObject({ route: "canvas", app: require("../package.json").version });
  expect(drawn.recipe.provenance).toMatchObject({ via: "editor" });
  const [{ children }] = drawn.recipe.doc.artboards[0].children;
  expect(children.map(({ type, text }) => [type, text])).toEqual([["text", "kept"], ["image", undefined]]);
  const star = crypto.createHash("sha1").update(fs.readFileSync(inDir("star.png"))).digest("hex");
  expect(drawn.recipe.assets).toEqual([`${star}.png`]);

  await call("loadRecipe", { geometry: CUT });
  await saveAs("cut.jpg");
  const cut = await rowOf(inDir("cut.jpg"));
  await expectSound(cut, inDir("cut.jpg"), photo);
  expect(cut.recipe.render.route).toBe("sharp");
  expect(cut.recipe.file).toMatchObject({ width: WIDTH / 2, height: HEIGHT / 2, slice: null });

  const panels = await call("exportSplit", dir, false);
  expect(panels.length).toBeGreaterThan(1);
  for (const { path: file, index } of panels) {
    const row = await rowOf(file);
    await expectSound(row, file, photo);
    expect(row.recipe.file.slice).toEqual({ index, count: panels.length });
  }
  await closeEditor(ctx.window);
});

test("what an agent saves has its recipe, from every tool that makes a version of a photo", async () => {
  test.setTimeout(120_000);
  const photo = inDir("harbour.jpg");
  const id = await assetOf(photo);
  const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
  const { results: [cut] } = await tool("crop_assets", { asset_ids: [id], ratio: "1:1" });
  const { results: [framed] } = await tool("apply_frame", { asset_ids: [id], template: "bar-id" });
  const edited = await tool("edit_asset", { asset_id: id, layers: [{ type: "text", text: "agent" }] });
  const texted = await tool("add_text", { asset_id: id, text: "agent" });
  for (const [made, via] of [[cut, "crop"], [framed, "agent"], [edited, "agent"], [texted, "agent"]]) {
    expect(made.error).toBeUndefined();
    expect(made.recipe_error).toBeUndefined();
    const row = await rowOf(made.path);
    await expectSound(row, made.path, photo);
    expect(row.recipe.provenance.via).toBe(via);
  }
});

// Chromium answers a picture it has shown from its memory, whatever is in the file by now.
test("an agent's edit of a photo written over since, with a sticker that was too, is of the files as they are", async () => {
  test.setTimeout(120_000);
  const folder = path.join(ctx.userDataDir, "written-over");
  fs.mkdirSync(folder);
  const [photo, mark] = ["photo.jpg", "mark.png"].map((name) => path.join(folder, name));
  const write = async (ground, sign) => {
    await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: ground } }).jpeg().toFile(photo);
    await sharp({ create: { width: 60, height: 60, channels: 3, background: sign } }).png().toFile(mark);
  };
  const middle = async (file) => {
    const { width, height } = await sharp(file).metadata();
    const at = { left: Math.floor(width / 2), top: Math.floor(height / 2), width: 1, height: 1 };
    return [...await sharp(file).extract(at).removeAlpha().raw().toBuffer()];
  };
  const isNear = (colour, wanted) => wanted.every((value, i) => Math.abs(value - colour[i]) < 12);

  const [before, now] = [[{ r: 40, g: 110, b: 170 }, { r: 250, g: 200, b: 10 }], [{ r: 170, g: 40, b: 40 }, { r: 10, g: 200, b: 250 }]];
  await write(...before);
  await importAndWait(ctx.mcpPort, { image_dirs: [folder] });
  const id = await assetOf(photo);
  for (const [ground, sign] of [before, now]) {
    await write(ground, sign);
    const plain = await callToolOk(ctx.mcpPort, "add_text", { asset_id: id, text: "corner", x: 0.1, y: 0.05 });
    const marked = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: id, layers: [{ type: "sticker", path: mark, x: 0.5, y: 0.5, scale: 0.2 }] });
    const { results: [framed] } = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [id], template: "bar-id" });
    for (const [made, wanted] of [[plain, ground], [marked, sign], [framed, ground]]) {
      const colour = await middle(made.path);
      expect(isNear(colour, Object.values(wanted)), `${path.basename(made.path)} is ${colour}`).toBe(true);
      await expectSound(await rowOf(made.path), made.path, photo);
    }
    // The picture that was kept is the one that was drawn.
    const { recipe: { assets: [kept] } } = await rowOf(marked.path);
    expect(await middle(path.join(ctx.catalogDir, "edit-assets", kept.slice(0, 2), kept))).toEqual(Object.values(sign));
  }
});

test("a photo that has left the library is saved without one, and the app says so", async () => {
  await openPhoto("removed.jpg");
  await call("loadRecipe", { geometry: CUT });
  const toast = await saveAs("of-removed.jpg");
  await expect(toast).toContainText("of-removed.jpg");
  expect(await rowOf(inDir("of-removed.jpg"))).not.toBeNull();
  await callToolOk(ctx.mcpPort, "delete_assets", { asset_ids: [await assetOf(inDir("removed.jpg"))] });
  // Over the first: the recipe that was of that one goes with it.
  await call("loadRecipe", { geometry: { quarter_turns: 1 } });
  await expect(await saveAs("of-removed.jpg")).toContainText("it can’t be edited from the original later.");
  expect(await rowOf(inDir("of-removed.jpg"))).toBeNull();
});

// ── Opened again ─────────────────────────────────────────────────────────────

test("a saved file is opened with its edit on its original, and written over as Save As writes it", async () => {
  test.setTimeout(180_000);
  await openPhoto("pier.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await call("loadRecipe", { geometry: CUT, layers: [{ type: "text", text: "first", x: 0.5, y: 0.5 }] });
  await addHandwriting("ink");
  await openTool(ctx.window, "frame");
  await call("applyFramePreset", "bar-id");
  await expect.poll(async () => (await rendered()).board.size.pad.bottom ?? 0).toBeGreaterThan(0);
  const was = await call("getDocument");
  await saveAs("pier-post.jpg");
  await closeEditor(ctx.window);
  const saved = await rowOf(inDir("pier-post.jpg"));
  const sourceBytes = bytesOf("pier.jpg");

  // As it was saved: the finished picture, nothing edited and nothing to overwrite with.
  const first = await press("pier-post.jpg");
  expect(first).toMatchObject({ mode: "properties", page: null, panel: "photo" });
  await expect(ctx.window.locator(".editor-header-title")).toContainText("pier-post.jpg");
  await expect(ctx.window.locator(".editor-header-title")).not.toContainText("Edited");
  const now = await call("getDocument");
  expect(contentsOf(now)).toEqual(contentsOf(was));
  expect(now.sources.s1).toMatchObject({ assetId: saved.source, path: inDir("pier.jpg") });
  await call("saveAs", inDir("pier-again.jpg")); // waits until all it is drawn with has come
  await expect(overwriteButton()).toBeDisabled();
  await expect(ctx.window.getByTestId("toast-card").filter({ hasNotText: /^Saved/ })).toHaveCount(0);

  // A text added is another than the one there.
  await call("addTextLayer", "second");
  expect((await rendered()).leaves.map(({ text }) => text)).toEqual(expect.arrayContaining(["first", "second"]));
  expect(new Set((await rendered()).leaves.map(({ id }) => id)).size).toBe((await rendered()).leaves.length);
  await call("undo");
  await expect(overwriteButton()).toBeDisabled();

  // Another crop, over the file: what a new file has of it.
  await call("setAspect", "1:1");
  await expect(overwriteButton()).toBeEnabled();
  await saveAs("pier-square.jpg");
  expect(await overwrite()).toContain("This version is replaced. The original stays as it is.");
  expect(bytesOf("pier-post.jpg").equals(bytesOf("pier-square.jpg"))).toBe(true);
  expect(readExif(inDir("pier-post.jpg"))).toMatchObject(SIGNED);
  expect(bytesOf("pier.jpg").equals(sourceBytes)).toBe(true);
  const over = await rowOf(inDir("pier-post.jpg"));
  expect(over.id).toBe(saved.id);
  await expectSound(over, inDir("pier-post.jpg"), inDir("pier.jpg"));
  expect(over.recipe.doc).not.toEqual(saved.recipe.doc);

  // Asked once. Back to what it was saved with, it is an edit like another, never the file put back.
  await call("undo");
  expect(await overwrite()).toBeNull();
  expect(contentsOf((await rowOf(inDir("pier-post.jpg"))).recipe.doc)).toEqual(contentsOf(saved.recipe.doc));
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);
});

test("E, the pencil and the menu open it on its original, and a file changed by itself as it is", async () => {
  test.setTimeout(180_000);
  const saved = await saveEditOf("quay.jpg", "quay-post.jpg", TEXT("again"));
  for (const way of Object.keys(PRESS)) {
    expect(textsOf(await press("quay-post.jpg", way)), way).toEqual(["again"]);
    await expect(overwriteButton()).toBeDisabled();
    await saysNothing();
    await closeEditor(ctx.window);
    if (way === "pencil") await ctx.window.keyboard.press("Escape");
  }
  // The original is a photo like any other, and so is the file where that is asked for.
  expect(textsOf(await press("quay.jpg"))).toEqual([]);
  await closeEditor(ctx.window);
  expect(await openFrom("quay-post.jpg", "file")).toEqual({ opened: true, editing: "file", reason: null, via: null });
  expect(textsOf(await rendered())).toEqual([]);

  // Written over as it is, it keeps what it was made of and is that no more.
  await turnRight();
  expect(await overwrite()).not.toContain("The original stays as it is.");
  await closeEditor(ctx.window);
  expect(await rowOf(inDir("quay-post.jpg"))).toEqual(saved);
  expect(textsOf(await press("quay-post.jpg"))).toEqual([]);
  await saysNothing();
  await closeEditor(ctx.window);

  expect(await openFrom("quay-post.jpg", "original")).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await says("Later changes to this file aren’t in this edit. You can only use Save As.");
  expect(textsOf(await rendered())).toEqual(["again"]);
  await expectNoOverwrite("This file was changed later. Use Save As.");
  await saveAs("quay-other.jpg");
  await expectSound(await rowOf(inDir("quay-other.jpg")), inDir("quay-other.jpg"), inDir("quay.jpg"));
  await closeEditor(ctx.window);
});

test("the original written over since: the file opens as it is, and from it only a new file is saved", async () => {
  test.setTimeout(120_000);
  await saveEditOf("cliff.jpg", "cliff-post.jpg", TEXT("before"));
  await press("cliff.jpg");
  await turnRight();
  await overwrite();
  await closeEditor(ctx.window);

  expect(textsOf(await press("cliff-post.jpg"))).toEqual([]);
  await says("Opened this file: the original changed since.");
  // Of that opening only: gone with it, one card however often it is opened, and not over
  // another photo that is opened over it.
  await closeEditor(ctx.window);
  await saysNothing();
  for (let time = 0; time < 2; time += 1) await call("openEditor", await libraryRow("cliff-post.jpg"), { from: "original" });
  await opened();
  await says("The original changed since.");
  await call("openEditor", await libraryRow("cliff.jpg"), { from: "file" });
  await saysNothing();
  await closeEditor(ctx.window);

  expect(await openFrom("cliff-post.jpg", "original")).toEqual({ opened: true, editing: "original", reason: null, via: null });
  const toast = toastWith("The original changed since. This edit is on the current one; you can only use Save As.");
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText("The original has another shape. The crop was reset.");
  const now = await rendered();
  expect(textsOf(now)).toEqual(["before"]);
  expect(now.photo.geometry.crop).toMatchObject({ w: 1, h: 1 });
  await expectNoOverwrite("The picture this edit is on changed since. Use Save As.");
  await saveAs("cliff-new.jpg");
  expect(await sharp(inDir("cliff-new.jpg")).metadata()).toMatchObject({ width: HEIGHT, height: WIDTH });
  await expectSound(await rowOf(inDir("cliff-new.jpg")), inDir("cliff-new.jpg"), inDir("cliff.jpg"));
  await closeEditor(ctx.window);
});

test("a recipe of a newer version opens only the file, and stays when that is written over", async () => {
  test.setTimeout(120_000);
  const { id } = await saveEditOf("dunes.jpg", "dunes-post.jpg", TEXT("newer"));
  const catalog = path.join(ctx.catalogDir, "catalog.sqlite3");
  sqlite(catalog, `UPDATE asset_links SET recipe_json = json_set(recipe_json, '$.v', 99) WHERE parent_asset_id = '${id}';`);
  const newer = await rowOf(inDir("dunes-post.jpg"));
  expect(newer.recipe.v).toBe(99);

  expect(textsOf(await press("dunes-post.jpg"))).toEqual([]);
  await says("Opened this file: it was saved by a newer AfterFrame.");
  await call("addTextLayer", "on the file");
  await overwrite();
  await closeEditor(ctx.window);
  expect(await openFrom("dunes-post.jpg", "original")).toEqual({ opened: true, editing: "file", reason: "newer", via: null });
  await closeEditor(ctx.window);
  expect(await rowOf(inDir("dunes-post.jpg"))).toEqual(newer);
});

test("a panel of a split opens in Split, and its set is exported beside the one there is", async () => {
  test.setTimeout(120_000);
  await openPhoto("marsh.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await call("addTextLayer", "across");
  await rendered();
  const panels = (await call("exportSplit", null, true)).map((panel) => panel.path);
  await closeEditor(ctx.window);
  const folder = path.join(dir, "marsh_split");
  expect(panels.map((file) => path.dirname(file))).toEqual(panels.map(() => folder));
  const before = panels.map((file) => fs.readFileSync(file));

  const first = await press(path.join("marsh_split", path.basename(panels[0])));
  expect(first.panel).toBe("split");
  expect(textsOf(first)).toEqual(["across"]);
  await expect.poll(async () => (await call("getSplitState")).windows?.length).toBe(panels.length);
  await expectNoOverwrite("This is one panel of a split. Export the panels again, or use Save As.");
  await call("addTextLayer", "and more");
  await rendered();
  await ctx.window.getByTestId("split-export").click();
  await expect.poll(async () => (await call("lastSplitExport"))?.paths?.length ?? 0, { timeout: 30_000 }).toBe(panels.length);
  await expect(question()).toHaveCount(0);
  const { paths } = await call("lastSplitExport");
  expect(paths).toEqual(panels.map((file) => path.join(dir, "marsh_split 2", path.basename(file))));
  expect(panels.every((file, i) => fs.readFileSync(file).equals(before[i]))).toBe(true);
  for (const [index, file] of paths.entries()) {
    const row = await rowOf(file);
    await expectSound(row, file, inDir("marsh.jpg"));
    expect(row.recipe.file.slice).toEqual({ index, count: paths.length });
  }
  await closeEditor(ctx.window);
});

test("Save As offers a name of its own, and never writes over the original", async () => {
  test.setTimeout(120_000);
  await saveEditOf("inlet.jpg", "inlet_edited.jpg", TEXT("once"));
  await press("inlet_edited.jpg");
  const offered = async (filePath) => {
    await dismissToasts(ctx.window);
    await ctx.app.evaluate(({ dialog }, answer) => {
      dialog.showSaveDialog = async (...args) => {
        globalThis.offeredPath = args.at(-1).defaultPath;
        return { canceled: !answer, filePath: answer ?? "" };
      };
    }, filePath);
    await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
    await expect.poll(() => ctx.app.evaluate(() => globalThis.offeredPath)).toBeTruthy();
    return ctx.app.evaluate(() => {
      const was = globalThis.offeredPath;
      globalThis.offeredPath = null;
      return was;
    });
  };
  expect(await offered(null)).toBe(inDir("inlet_edited 2.jpg"));
  const original = bytesOf("inlet.jpg");
  await offered(inDir("inlet.jpg"));
  await says("That’s the original. Choose another name.");
  expect(bytesOf("inlet.jpg").equals(original)).toBe(true);
  await saveAs("inlet_edited 2.jpg");
  expect(await offered(null)).toBe(inDir("inlet_edited 3.jpg"));
  await closeEditor(ctx.window);
});

test("the author's name in its frame, changed in the profile since, is something to write over it with", async () => {
  test.setTimeout(120_000);
  const setAuthor = (author) => ctx.window.evaluate((name) => window.mediaWorkspace.saveWatermarkProfile({ author: name }), author);
  const nameIn = async () => {
    const { artboardLayers, leaves: layers } = await rendered();
    return layers.find(({ id }) => id === artboardLayers.find(({ kind }) => kind === "own")?.id)?.text;
  };
  await setAuthor("Ada Lovelace");
  try {
    await openPhoto("cove.jpg");
    await waitForEditor(ctx.window, { preview: true });
    await openTool(ctx.window, "frame");
    await call("applyFramePreset", "bar-id");
    await ctx.window.locator('[data-token="author"]').click();
    await expect.poll(nameIn).toBe("Ada Lovelace");
    await saveAs("cove-post.jpg");
    await closeEditor(ctx.window);

    await press("cove-post.jpg");
    await openTool(ctx.window, "frame");
    await expect.poll(nameIn).toBe("Ada Lovelace");
    await expect(overwriteButton()).toBeDisabled();
    // The profile is read again as the frame's panel is come back to from Crop.
    await setAuthor("Grace Hopper");
    await openTool(ctx.window, "crop");
    await openTool(ctx.window, "frame");
    await expect.poll(nameIn).toBe("Grace Hopper");
    const before = bytesOf("cove-post.jpg");
    await expect(overwriteButton()).toBeEnabled();
    await overwrite();
    expect(bytesOf("cove-post.jpg").equals(before)).toBe(false);
    await closeEditor(ctx.window);

    // Changed while it was closed: as soon as it is open.
    await setAuthor("Ada Lovelace");
    await press("cove-post.jpg");
    await expect.poll(nameIn).toBe("Ada Lovelace");
    await closeEditor(ctx.window);
  } finally {
    await setAuthor("");
  }
});

// A frame makes the pictures it has the time for: until its own is made, a layer is drawn from
// the one its id had, which two documents can share.
test("an edit opened after another, or over it, shows nothing of that one's", async () => {
  test.setTimeout(120_000);
  // `turn`: each id at another place than in the other's, so that its picture is made at
  // another time (those nearest the middle first).
  const put = async (name, word, fillColor, turn) => {
    await openPhoto("quay.jpg");
    await putLayers(ctx.window, Array.from({ length: 12 }, (_, i) => {
      const at = (i + turn) % 12;
      return {
        id: `same-${i}`, type: "text", text: `${word} ${i}`, fontFamily: "Inter", fontWeight: 800, fontSize: 150, fillColor,
        anchor: { u: 0.2 + 0.3 * (at % 3), v: 0.15 + 0.23 * Math.floor(at / 3) }, rotation: 0, opacity: 100,
      };
    }));
    await expect(await saveAs(name)).toContainText(name);
    await closeEditor(ctx.window);
  };
  await put("same-red.jpg", "red", "#ff0000", 0);
  await put("same-blue.jpg", "blue", "#0000ff", 1);

  // The colours on the layer canvas and the layers drawn, each time they are looked at, from
  // the document of `word` being there until all of it is drawn.
  const looksOf = async (name, word) => ctx.window.evaluate(async ({ row, first }) => {
    const t = window.__afterframeTest;
    const small = Object.assign(document.createElement("canvas"), { width: 96, height: 64 }).getContext("2d", { willReadFrequently: true });
    const look = () => {
      const now = { red: false, blue: false, drawn: t.getLayerCanvas()?.nodes.filter((node) => node.drawn).length ?? 0 };
      const canvas = document.querySelector("canvas[data-layer-canvas]");
      if (!canvas?.width) return now;
      small.clearRect(0, 0, 96, 64);
      small.drawImage(canvas, 0, 0, 96, 64);
      const { data } = small.getImageData(0, 0, 96, 64);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 100) continue;
        now.red ||= data[i] > 200;
        now.blue ||= data[i + 2] > 200;
      }
      return now;
    };
    // No time: a frame makes one, on any machine.
    const clock = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => clock() + (ahead += 10);
    const looks = [];
    try {
      void t.openEditor(row, { from: "original" });
      for (const start = Date.now(); Date.now() - start < 15_000;) {
        await new Promise((resolve) => { setTimeout(resolve); });
        if (!t.getState?.()?.leaves.some((layer) => layer.text === first)) continue;
        looks.push(look());
        if (t.getLayerCanvas()?.settled) break;
      }
    } finally {
      delete performance.now;
    }
    return looks;
  }, { row: await libraryRow(name), first: `${word} 0` });

  const afterClosing = await looksOf("same-red.jpg", "red");
  const overIt = await looksOf("same-blue.jpg", "blue");
  for (const [looks, own, other] of [[afterClosing, "red", "blue"], [overIt, "blue", "red"]]) {
    expect(looks.at(-1)).toEqual({ [own]: true, [other]: false, drawn: 12 });
    expect(looks.filter((look) => look[other]), JSON.stringify(looks)).toEqual([]);
  }
  await closeEditor(ctx.window);
});

// An agent's version of a photo with `text` on it, and a photo or a version shown in the
// editor by its show_in_app, over whatever is open there.
const agentVersion = (id, text) => callToolOk(ctx.mcpPort, "edit_asset", { asset_id: id, layers: [{ type: "text", text, x: 0.5, y: 0.5 }] });
async function show(file, texts) {
  expect(await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [await assetOf(file)], view: "editor" }))
    .toMatchObject({ opened: "editor", editing: texts.length ? "original" : "file" });
  await waitForEditor(ctx.window);
  await expect.poll(async () => textsOf(await rendered())).toEqual(texts);
}

test("a version of a photo opened over another of it is on the photo as its file is by now", async () => {
  test.setTimeout(120_000);
  const folder = path.join(ctx.userDataDir, "same-photo");
  fs.mkdirSync(folder);
  const [byAnother, inEditor] = ["another.jpg", "editor.jpg"].map((name) => path.join(folder, name));
  const paint = (file, left, right = left) => sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: left } })
    .composite([{ input: { create: { width: WIDTH / 2, height: HEIGHT, channels: 3, background: right } }, left: WIDTH / 2, top: 0 }]).jpeg().toFile(file);
  // What the texts, in the middle, leave of the photo.
  const colourOf = async (file) => {
    const pixel = [...await sharp(file).extract({ left: 8, top: 8, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
    return ["red", "lime", "blue"][pixel.indexOf(Math.max(...pixel))];
  };
  const addAndOverwrite = async () => {
    await call("addTextLayer", "more");
    await overwrite();
  };
  await paint(byAnother, "red");
  await paint(inEditor, "red", "blue");
  await importAndWait(ctx.mcpPort, { image_dirs: [folder] });

  // Written over by another program while a version of it is open.
  const id = await assetOf(byAnother);
  await show((await agentVersion(id, "first")).path, ["first"]);
  await paint(byAnother, "lime");
  const second = (await agentVersion(id, "second")).path;
  await show(second, ["second"]);
  await addAndOverwrite();
  expect(await colourOf(second)).toBe("lime");
  await expectSound(await rowOf(second), second, byAnother);
  // The photo itself, over a version of it.
  await paint(byAnother, "blue");
  await show(byAnother, []);
  await call("addTextLayer", "on the photo");
  await saveAs("of-another.jpg");
  expect(await colourOf(inDir("of-another.jpg"))).toBe("blue");

  // Written over in the editor, which goes on with the picture it had: its right half.
  await show(inEditor, []);
  await call("loadRecipe", { geometry: { crop: { x: 0.5, y: 0, w: 0.5, h: 1 } } });
  await overwrite();
  const half = { width: WIDTH / 2, height: HEIGHT };
  expect(await sharp(inEditor).metadata()).toMatchObject(half);
  const third = (await agentVersion(await assetOf(inEditor), "third")).path;
  await show(third, ["third"]);
  await expect(ctx.window.locator(".editor-header-title")).toContainText(`${half.width} × ${half.height}`);
  await addAndOverwrite();
  expect(await sharp(third).metadata()).toMatchObject(half);
  expect(await colourOf(third)).toBe("blue");
  await closeEditor(ctx.window);
});

test("a version that is open as the file goes on as that, unsaved, when an agent shows it", async () => {
  test.setTimeout(120_000);
  const { path: file } = await agentVersion(await assetOf(inDir("quay.jpg")), "kept");
  expect(await call("openEditor", await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file), { from: "file" }))
    .toEqual({ opened: true, editing: "file", reason: null, via: null });
  await opened();
  await call("addTextLayer", "not saved");
  expect(textsOf(await rendered())).toEqual(["not saved"]);
  expect(await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [await assetOf(file)], view: "editor" }))
    .toMatchObject({ opened: "editor", editing: "file", reason: null });
  expect(textsOf(await rendered())).toEqual(["not saved"]);
  await expect(overwriteButton()).toBeEnabled();
  await closeEditor(ctx.window);
});

test("what is typed in one version of a photo does not go on in another opened over it", async () => {
  test.setTimeout(120_000);
  const id = await assetOf(inDir("quay.jpg"));
  const [first, second] = [(await agentVersion(id, "first")).path, (await agentVersion(id, "second")).path];
  await show(first, ["first"]);
  const { leaves: [{ id: layer }] } = await rendered();
  const typing = ctx.window.locator("[data-text-editor]");
  await ctx.window.locator(`[data-editor-layer-wrapper="${layer}"] > div`).first().dblclick();
  await expect(typing).toBeFocused();
  await ctx.window.keyboard.type("typed");
  await show(second, ["second"]);
  expect((await rendered()).leaves.map((shown) => shown.id)).toEqual([layer]); // of the same id
  await expect(typing).toHaveCount(0);
  await ctx.window.keyboard.type("12");
  expect(textsOf(await rendered())).toEqual(["second"]);
  await expect(overwriteButton()).toBeDisabled();

  // Nor is its name, in the layers panel.
  const wasOpen = (await rendered()).layersPanel.shown;
  if (!wasOpen) await ctx.window.getByTestId("layers-panel-open").click();
  const panel = ctx.window.getByTestId("layers-panel");
  await panel.locator(`[data-layer-row="${layer}"]`).dblclick();
  await expect(panel.locator("input")).toBeFocused();
  await show(first, ["typed"]); // which is as it was left
  await expect(panel.locator("input")).toHaveCount(0);
  if (!wasOpen) await panel.getByTestId("layers-panel-collapse").click();
  await closeEditor(ctx.window);
});

test("a photo that is still being looked up does not open once the user has gone elsewhere", async () => {
  test.setTimeout(120_000);
  await saveEditOf("quay.jpg", "quay-late.jpg", TEXT("late"));
  // Both in the grid, which has only the cards that are on screen.
  await ctx.window.locator("[data-toolbar-search]").fill("quay");
  await expect(cardOf("reef.jpg")).toHaveCount(0);
  await cardOf("quay.jpg").click();
  await dismissToasts(ctx.window);
  // The library does not say what a photo was saved with until it is told to.
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:get-edit-recipe";
    const read = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    globalThis.asked = [];
    ipcMain.handle(channel, (...args) => new Promise((resolve) => { globalThis.asked.push(() => resolve(read(...args))); }));
    globalThis.askAsBefore = () => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, read);
    };
  });
  const asked = () => ctx.app.evaluate(() => globalThis.asked.length);
  const answer = () => ctx.app.evaluate(() => { for (const go of globalThis.asked.splice(0)) go(); });
  const lightbox = ctx.window.locator("[data-layer='lightbox']");
  const settings = ctx.window.getByRole("navigation", { name: "Settings" });
  const pressE = async (from) => {
    await cardOf("quay-late.jpg")[from === lightbox ? "dblclick" : "click"]();
    await expect(lightbox).toHaveCount(from === lightbox ? 1 : 0);
    // The details ask too: that is over before.
    await expect.poll(asked).toBeGreaterThan(0);
    const before = await asked();
    await ctx.window.keyboard.press("e");
    await expect.poll(asked).toBeGreaterThan(before);
  };
  try {
    const ways = {
      "another photo picked in the grid": [null, () => cardOf("quay.jpg").click()],
      "Settings opened": [null, () => ctx.window.keyboard.press("ControlOrMeta+,"), async () => {
        await expect(settings).toBeVisible();
        await ctx.window.keyboard.press("Escape");
        await expect(settings).toHaveCount(0);
      }],
      "the lightbox on to the next photo": [lightbox, () => ctx.window.keyboard.press("ArrowRight"), () => ctx.window.keyboard.press("Escape")],
      "the lightbox closed": [lightbox, () => ctx.window.keyboard.press("Escape")],
    };
    for (const [name, [from, leave, comeBack]] of Object.entries(ways)) {
      await pressE(from);
      await leave();
      await answer();
      await ctx.window.waitForTimeout(700); // it would be open by now
      expect(await call("getEditorOpen"), name).toBe(false);
      await comeBack?.();
      await expect(lightbox).toHaveCount(0);
      await cardOf("quay.jpg").click();
      await answer();
    }
    // Where the user stays it opens.
    await pressE(null);
    await answer();
    expect(textsOf(await opened())).toEqual(["late"]);
    await answer();
  } finally {
    await ctx.app.evaluate(() => {
      globalThis.askAsBefore();
      for (const go of globalThis.asked.splice(0)) go();
    });
  }
  await closeEditor(ctx.window);
  await ctx.window.locator("[data-toolbar-search]").fill("");
});

// The editor's Close waits for a save that is under way (265-edits-stay). Gone without it, as
// where another library is opened under it, the save still comes to its end.
test("a file closed while it is still written over opens again with the edit it has then", async () => {
  test.setTimeout(120_000);
  const saved = await saveEditOf("quay.jpg", "quay-slow.jpg", TEXT("before"));
  await press("quay-slow.jpg");
  await call("addTextLayer", "after");
  await rendered();
  // It is not written until it is told to be.
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:overwrite-original";
    const write = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...args) => new Promise((resolve) => {
      globalThis.writeNow = () => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, write);
        resolve(write(...args));
      };
    }));
  });
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expect.poll(() => ctx.app.evaluate(() => typeof globalThis.writeNow)).toBe("function");
  await closeEditor(ctx.window);
  await PRESS.E("quay-slow.jpg");
  await ctx.window.waitForTimeout(700); // it would be open by now, with the edit before
  expect(await call("getEditorOpen")).toBe(false);
  await ctx.app.evaluate(() => globalThis.writeNow());

  expect(textsOf(await opened())).toEqual(["before", "after"]);
  await expect(overwriteButton()).toBeDisabled();
  expect((await rowOf(inDir("quay-slow.jpg"))).recipe.doc).not.toEqual(saved.recipe.doc);
  // Of the file as it is, so it can be written over again.
  await call("addTextLayer", "more");
  await rendered();
  await overwrite();
  await expectSound(await rowOf(inDir("quay-slow.jpg")), inDir("quay-slow.jpg"), inDir("quay.jpg"));
  await closeEditor(ctx.window);
});

// ── With a depth, and with a LUT ─────────────────────────────────────────────

// In the panel of the sticker that putHalfWay puts there: what makes the photo's depth, which
// says whether there is one, and what clears it.
const depthMake = () => ctx.window.getByTestId("depth-make");
const depthClear = () => ctx.window.getByTestId("depth-clear");
async function openDepth() {
  await openTool(ctx.window, "none");
  await call("selectLayers", ["behind"]);
  await expect(depthMake()).toBeVisible();
}
const sticker = async (color) => `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: color } }).png().toBuffer()).toString("base64")}`;
// A sticker over most of the photo, half way into its depth.
async function putHalfWay() {
  await putLayers(ctx.window, [{
    id: "behind", type: "image", src: await sticker("#ff0000"), natural: { w: 64, h: 64 },
    scale: 0.6, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
  }]);
  expect((await rendered()).leaves).toHaveLength(1);
}

test("what was saved with the depth cleared is in front of the photo when it is opened again", async () => {
  // Without a depth engine there is no slider to put a layer behind the subject, and an edit
  // that has one is not drawn (executors/index.js) but opens as its file (editRecipe.mjs).
  test.skip(lacks("depth"), "this build has no scene depth");
  test.setTimeout(120_000);
  await openPhoto("bay.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await putHalfWay();
  // Near on the right: half of the sticker is behind it.
  const ramp = Buffer.from(Array.from({ length: 64 * 64 }, (_, i) => (i % 64) * 4));
  await call("loadTestDepth", `data:image/png;base64,${(await sharp(ramp, { raw: { width: 64, height: 64, channels: 1 } }).png().toBuffer()).toString("base64")}`);
  await openDepth();
  await expect(depthMake()).toHaveText("Regenerate");
  await depthClear().click();
  await expect(depthMake()).toHaveText("Generate");
  await expect(depthClear()).toHaveCount(0);
  await saveAs("bay-post.jpg");
  expect((await rowOf(inDir("bay-post.jpg"))).recipe.render.maskKeys).toBeNull();
  await closeEditor(ctx.window);

  await press("bay-post.jpg");
  await expect(overwriteButton()).toBeDisabled();
  await openDepth();
  await expect(depthMake()).toHaveText("Generate");
  await expect(depthClear()).toHaveCount(0);
  await saveAs("bay-again.jpg");
  expect(bytesOf("bay-again.jpg").equals(bytesOf("bay-post.jpg"))).toBe(true);
  await closeEditor(ctx.window);
});

test("what was saved behind the subject has the depth made for it as it is opened again", async () => {
  test.skip(lacks("depth"), "this build has no scene depth");
  test.setTimeout(240_000);
  await openPhoto("reef.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await putHalfWay();
  await openDepth();
  await expect(depthMake()).toHaveText("Generate");
  await depthMake().click();
  await expect(depthMake()).toHaveText("Regenerate", { timeout: 90_000 });
  await saveAs("reef-post.jpg");
  expect((await rowOf(inDir("reef-post.jpg"))).recipe.render.maskKeys).not.toBeNull();
  await closeEditor(ctx.window);
  // Nothing of it is kept on this computer.
  fs.rmSync(path.join(ctx.userDataDir, "depth-cache"), { recursive: true, force: true });

  await press("reef-post.jpg");
  await saveAs("reef-again.jpg"); // waits for it
  await openDepth();
  await expect(depthMake()).toHaveText("Regenerate");
  expect(bytesOf("reef-again.jpg").equals(bytesOf("reef-post.jpg"))).toBe(true);
  await expect(overwriteButton()).toBeDisabled();
  // Another picture without it.
  await depthClear().click();
  await expect(overwriteButton()).toBeEnabled();
  await overwrite();
  expect(bytesOf("reef-post.jpg").equals(bytesOf("reef-again.jpg"))).toBe(false);
  await closeEditor(ctx.window);

  // It can't be made: a save that was waiting for it says so, and nothing says it again.
  fs.rmSync(path.join(ctx.userDataDir, "depth-cache"), { recursive: true, force: true });
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:compute-depth";
    const compute = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, options) => (options.checkOnly ? compute(event, options) : new Promise((_, reject) => {
      globalThis.failDepth = () => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, compute);
        reject(new Error("no depth"));
      };
    })));
  });
  await press("reef-again.jpg");
  await expect.poll(() => ctx.app.evaluate(() => typeof globalThis.failDepth)).toBe("function");
  await pickSaveAs("reef-never.jpg");
  await expect(ctx.window.locator("[data-saving-spinner]")).toBeVisible();
  await ctx.app.evaluate(() => globalThis.failDepth());
  const why = toastWith("This edit’s depth can’t be computed. Clear it to save.");
  await expect(why).toContainText("Save failed");
  await expect(why).toHaveCount(1);
  await closeEditor(ctx.window);
});

// A Mac's model and Windows's are two files of one model, and each computer has a file of its
// own times: neither of the keys a depth is kept under there is one it has here.
test("an edit with depth from another kind of computer is opened, changed and saved again", async () => {
  test.skip(lacks("depth"), "this build has no scene depth");
  test.setTimeout(240_000);
  await openPhoto("reef.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await putHalfWay();
  await openDepth();
  await depthMake().click();
  await expect(depthMake()).toHaveText("Regenerate", { timeout: 90_000 });
  await saveAs("reef-elsewhere.jpg");
  const { id, recipe } = await rowOf(inDir("reef-elsewhere.jpg"));
  const { maskKeys } = recipe.render;
  const [[source, here]] = Object.entries(maskKeys);
  expect(here.modelKey).toMatch(process.platform === "darwin" ? /mlpackage/ : /onnx/);
  await closeEditor(ctx.window);
  const there = {
    renditionKey: crypto.createHash("sha1").update("another computer").digest("hex"),
    modelKey: here.modelKey.replace(/mlpackage|onnx/, (kind) => (kind === "onnx" ? "mlpackage" : "onnx")),
  };
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `UPDATE asset_links SET recipe_json = json_set(recipe_json, '$.render.maskKeys', json('${JSON.stringify({ [source]: there })}')) WHERE parent_asset_id = '${id}';`);
  expect((await rowOf(inDir("reef-elsewhere.jpg"))).recipe.render.maskKeys).toEqual({ [source]: there });
  fs.rmSync(path.join(ctx.userDataDir, "depth-cache"), { recursive: true, force: true });

  await press("reef-elsewhere.jpg");
  await saveAs("reef-here.jpg"); // waits for its depth
  expect(bytesOf("reef-here.jpg").equals(bytesOf("reef-elsewhere.jpg"))).toBe(true);
  expect((await rowOf(inDir("reef-here.jpg"))).recipe.render.maskKeys).toEqual(maskKeys);
  await insertText(ctx.window, "AND HERE");
  await overwrite();
  const changed = await rowOf(inDir("reef-elsewhere.jpg"));
  expect(changed.recipe.render.maskKeys).toEqual(maskKeys);
  expect(JSON.stringify(changed.recipe.doc)).toContain("AND HERE");
  expect(bytesOf("reef-elsewhere.jpg").equals(bytesOf("reef-here.jpg"))).toBe(false);
  await closeEditor(ctx.window);
});

test("a LUT is on the photo again, and while it is missing nothing is saved with it", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(120_000);
  const pack = path.join(ctx.userDataDir, "Recipe pack");
  fs.mkdirSync(pack);
  // Red and blue change places.
  fs.writeFileSync(path.join(pack, "Swap.cube"), ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((red) => `${b} ${g} ${red}`)))].join("\n"));
  const { imported } = await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  expect(imported).toHaveLength(1);
  const graded = () => expect.poll(async () => (await call("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);

  await openPhoto("harbour.jpg");
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "lut");
  await call("refreshLuts");
  const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap']");
  await cell.click();
  await graded();
  await saveAs("harbour-lut.jpg");
  const { lut } = await call("getLutState");
  await closeEditor(ctx.window);

  await press("harbour-lut.jpg");
  expect((await call("getLutState")).lut).toMatchObject({ id: lut.id, strength: lut.strength });
  await graded();
  await expect(overwriteButton()).toBeDisabled();
  await saveAs("harbour-lut-again.jpg");
  expect(bytesOf("harbour-lut-again.jpg").equals(bytesOf("harbour-lut.jpg"))).toBe(true);
  await closeEditor(ctx.window);

  fs.rmSync(path.join(ctx.userDataDir, "afterframe", "luts"), { recursive: true, force: true });
  await press("harbour-lut.jpg");
  await says("This LUT is missing.");
  await dismissToasts(ctx.window);
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
  await says("This LUT is missing.");
  await openTool(ctx.window, "lut");
  await ctx.window.getByRole("button", { name: "Remove the LUT" }).click();
  await saveAs("harbour-plain.jpg");
  expect((await rowOf(inDir("harbour-plain.jpg"))).recipe.doc.artboards[0].children[0].adjustments).toEqual([]);
  await closeEditor(ctx.window);
});
