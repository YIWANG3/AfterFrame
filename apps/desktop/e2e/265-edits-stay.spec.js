// The edits of the photos that are open in the editor one after another
// (docs/continuous-editing-design.md): one that is left is as it was when it is back, with
// every step to undo, and is saved as if it had never been left. What is in no file is asked
// about once as the editor goes, whichever way: closed, the window closed, the app quit by the
// user or by the system that shuts down, another library opened. (An update: 104.) An agent's
// show_in_app is the way to another photo here.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, closeEditor, openEditorOn, openTool, waitForEditor, callToolOk, importAndWait, dismissToasts, expectSoundDocument, lacks,
} = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1200, 800];
const COLUMNS = [10, 90, 170, 250]; // four flat ones, left to right
// Each photo's begin with another of them, so that each is told from the rest by its left.
const PHOTOS = ["gull.jpg", "pier.jpg", "boat.jpg", "rope.jpg"];
let ctx;
let dir;

const inDir = (name) => path.join(dir, name);
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const rendered = async () => {
  await call("waitForRender");
  return call("getState");
};
const question = () => ctx.window.locator("[data-layer='confirm']");
const answer = (id) => question().locator(`[data-choice='${id}']`).click();
const cancel = () => question().getByRole("button", { name: "Cancel", exact: true }).click();
const closeButton = () => ctx.window.getByRole("button", { name: "Close editor (Esc)" });
const editor = () => ctx.window.locator("[data-layer='editor']");
const overwriteButton = () => editor().getByRole("button", { name: "Overwrite", exact: true });
const toastWith = (hasText) => ctx.window.getByTestId("toast-card").filter({ hasText });

async function row(name) {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  return rows.find(({ image_path: file }) => file === inDir(name));
}
// Another photo in the editor that is open, as an agent puts it there.
// `original`: the photo it is edited from.
const showInEditor = async (name) => callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [(await row(name)).asset_id], view: "editor" });
async function goTo(name, original = name) {
  const told = await showInEditor(name);
  await isOn(original);
  return told;
}
async function isOn(name) {
  await expect.poll(async () => (await call("getDocument")).sources.s1.path, { timeout: 15_000 }).toBe(inDir(name));
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });
  if (!PHOTOS.includes(name)) return;
  await expect.poll(async () => (await call("sampleSourcePixel", 0.02))[0], { timeout: 15_000 }).toBeCloseTo(COLUMNS[PHOTOS.indexOf(name)], -1);
}
// The edit there is, without the view and what is selected.
async function editNow() {
  const { historyIndex, historyLength } = await rendered();
  return { historyIndex, historyLength, doc: await call("getDocument") };
}
async function pickFile(name) {
  await ctx.app.evaluate(({ dialog }, filePath) => {
    globalThis.filesAsked = 0;
    dialog.showSaveDialog = async () => {
      globalThis.filesAsked += 1;
      return filePath ? { canceled: false, filePath } : { canceled: true, filePath: "" };
    };
  }, name && inDir(name));
}
const filesAsked = () => ctx.app.evaluate(() => globalThis.filesAsked);
async function saved(name) {
  await call("saveAs", inDir(name));
  await expect.poll(() => fs.existsSync(inDir(name)), { timeout: 30_000 }).toBe(true);
  return fs.readFileSync(inDir(name));
}
async function cropped() {
  await call("setAspect", "1:1");
  await expect.poll(async () => (await rendered()).photo.geometry.aspect).toBe("1:1");
}
// The greys of a file's columns, and its size: which photo it is, and how much of it.
async function look(name) {
  const { data, info } = await sharp(fs.readFileSync(inDir(name))).greyscale().raw().toBuffer({ resolveWithObject: true });
  const line = Math.floor(info.height * 0.1) * info.width;
  const at = (fx) => data[(line + Math.floor(info.width * fx)) * info.channels];
  return { width: info.width, height: info.height, left: at(0.1), right: at(0.9) };
}
const copies = () => {
  const folder = path.join(ctx.userDataDir, "edit-originals");
  return fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).length : 0;
};
// An IPC call that writes waits until it is let go, and fails then where `fails`.
async function holdWrites(channel, { fails = false } = {}) {
  await ctx.app.evaluate(({ ipcMain }, [name, isToFail]) => {
    const handler = ipcMain._invokeHandlers.get(name);
    ipcMain.removeHandler(name);
    globalThis.writesAsked = 0;
    globalThis.heldWrites = new Promise((resolve) => { globalThis.letWrite = resolve; });
    ipcMain.handle(name, async (...args) => {
      globalThis.writesAsked += 1;
      await globalThis.heldWrites;
      ipcMain.removeHandler(name);
      ipcMain.handle(name, handler);
      if (isToFail) throw new Error("disk full");
      return handler(...args);
    });
  }, [channel, fails]);
}
const writesAsked = () => ctx.app.evaluate(() => globalThis.writesAsked);
const letWrite = () => ctx.app.evaluate(() => globalThis.letWrite());
const edited = () => editor().locator(".editor-header-title").getByText("Edited", { exact: true });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-edits-stay-")));
  for (const [nth, name] of PHOTOS.entries()) {
    const pixels = Buffer.alloc(W * H);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = COLUMNS[(Math.floor((i % W) / (W / 4)) + nth) % 4];
    await sharp(pixels, { raw: { width: W, height: H, channels: 1 } }).jpeg({ quality: 95 }).toFile(inDir(name));
  }
  await writeSyntheticDng(inDir("neutral.dng"), { width: 2048, height: 1152, previewWidth: 2048, previewHeight: 1152 });
});
// Also after a test that quit the app.
test.beforeEach(async () => {
  if (ctx?.app) return;
  test.setTimeout(150_000);
  if (ctx) await closeApp(null, ctx.userDataDir);
  ctx = await launchApp({ testName: "edits-stay", catalogFixture: "empty", prepareCatalog: (folder) => fs.cpSync(folder, path.join(path.dirname(folder), "Other.afcatalog"), { recursive: true }) });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
});
test.afterEach(async () => {
  if (!ctx?.app) return;
  await expectSoundDocument(ctx.window);
  await dismissToasts(ctx.window);
  await closeEditor(ctx.window);
});
test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("an edit is as it was left, with all its steps, and is saved the same", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await call("addTextLayer", "on the pier");
  await call("applyFramePreset", "bar-id");
  await rendered();
  await call("undo");
  const left = await editNow();
  expect(left.historyLength).toBeGreaterThan(left.historyIndex + 1);
  const before = await saved("pier-1.jpg");

  // The other has none of it, and goes on by itself.
  await goTo("boat.jpg");
  expect(await rendered()).toMatchObject({ historyIndex: 0, historyLength: 1, mode: "crop", leaves: [], photo: { geometry: { aspect: "free" } } });
  await call("addTextLayer", "a boat");
  const leftBoat = await editNow();
  expect(leftBoat).toMatchObject({ historyIndex: 1, historyLength: 2 });

  expect(await goTo("pier.jpg")).toMatchObject({ opened: "editor", editing: "file" });
  expect(await editNow()).toEqual(left);
  expect(await rendered()).toMatchObject({ mode: "properties", panel: "photo" });
  expect((await saved("pier-2.jpg")).equals(before)).toBe(true);
  await call("redo");
  expect((await rendered()).frame).not.toBe(null);
  for (let n = 0; n < left.historyIndex + 1; n += 1) await call("undo");
  expect(await rendered()).toMatchObject({ historyIndex: 0, leaves: [], photo: { geometry: { aspect: "free" } } });

  await goTo("boat.jpg");
  expect(await editNow()).toEqual(leftBoat);
  expect((await rendered()).leaves.map(({ text }) => text)).toEqual(["a boat"]);
});

// What is done to the blank edit there is until then would go with it.
test("nothing is changed of it until it is back", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  const left = await editNow();
  const collapsed = editor().getByTestId("layers-panel-open"); // as in a small window
  if (await collapsed.count()) await collapsed.click();
  await goTo("boat.jpg");
  await ctx.window.evaluate(() => {
    const { decode } = HTMLImageElement.prototype;
    const held = new Promise((resolve) => { window.__showPictures = resolve; });
    HTMLImageElement.prototype.decode = async function late() {
      await held;
      return decode.call(this);
    };
    void held.then(() => { HTMLImageElement.prototype.decode = decode; });
  });
  const parts = [editor().locator("[data-editor-panel='photo']"), editor().getByRole("tree", { includeHidden: true })];
  try {
    await showInEditor("pier.jpg");
    await expect(editor().locator(".editor-header-title")).toContainText("pier.jpg");
    for (const part of parts) await expect(part).toHaveAttribute("inert");
    await call("addTextLayer", "too early"); // as a key or an agent would, past the panels
    expect(await call("getDocument")).not.toEqual(left.doc);
  } finally {
    await ctx.window.evaluate(() => window.__showPictures());
  }
  await isOn("pier.jpg");
  await expect(editor().locator("[inert]")).toHaveCount(0);
  expect(await editNow()).toEqual(left);
});

test("one that was written over goes on from the photo as it was", async () => {
  const { asset_id: id } = await row("gull.jpg");
  await openEditorOn(ctx.window, await row("gull.jpg"), "crop");
  await cropped();
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite", exact: true }).click();
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
  const once = await look("gull.jpg");
  expect([once.width, once.height]).toEqual([H, H]);
  const left = await editNow();

  await goTo("boat.jpg");
  expect(copies()).toBe(1);
  await goTo("gull.jpg");
  expect((await row("gull.jpg")).asset_id).toBe(id);
  // In the file, so nothing new; and on the whole photo, not on the square in the file.
  await expect(overwriteButton()).toBeDisabled();
  expect(await editNow()).toEqual(left);
  const [first, last] = await Promise.all([0.02, 0.98].map((fx) => call("sampleSourcePixel", fx)));
  expect([first[0], last[0]]).toEqual([expect.closeTo(COLUMNS[0], -1), expect.closeTo(COLUMNS[3], -1)]);

  await call("addTextLayer", "once");
  await rendered();
  await overwriteButton().click();
  await expect(question()).toHaveCount(0); // asked the first time
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
  expect(await look("gull.jpg")).toMatchObject({ width: H, height: H, left: expect.closeTo(once.left, -1), right: expect.closeTo(once.right, -1) });
  await call("undo");
  await call("undo");
  await rendered();
  await overwriteButton().click();
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
  expect(await look("gull.jpg")).toMatchObject({ width: W, height: H });
  await closeEditor(ctx.window);
  await expect.poll(copies).toBe(0);
});

test("one that was saved before goes on on its original, and nothing else writes over that", async () => {
  await openEditorOn(ctx.window, await row("rope.jpg"), "crop");
  await cropped();
  await saved("rope-post.jpg");
  await closeEditor(ctx.window);

  expect(await call("openEditor", await row("rope-post.jpg"), {})).toMatchObject({ opened: true, editing: "original" });
  await waitForEditor(ctx.window, { preview: true });
  await call("addTextLayer", "later");
  await rendered();
  // Written over: the library has the later edit by now, the steps are of the first.
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite", exact: true }).click();
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
  const left = await editNow();
  const before = fs.readFileSync(inDir("rope-post.jpg"));

  await goTo("rope.jpg");
  await call("addTextLayer", "on the original");
  await rendered();
  await expect(overwriteButton()).toBeDisabled();
  await pickFile("rope.jpg");
  await editor().getByRole("button", { name: /^Save As…$/ }).click();
  await expect(toastWith("Another photo’s edit here uses this file. Use Save As.")).toHaveCount(1);
  await dismissToasts(ctx.window);

  expect(await goTo("rope-post.jpg", "rope.jpg")).toMatchObject({ opened: "editor", editing: "original" });
  expect(await editNow()).toEqual(left);
  await expect(overwriteButton()).toBeDisabled();
  await call("undo");
  await rendered();
  await expect(overwriteButton()).toBeEnabled();
  await call("redo");
  expect((await saved("rope-post-2.jpg")).equals(before)).toBe(true);
});

test("one on a new version of the photo is on that", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await ctx.window.getByTestId("versions-menu").click();
  await ctx.window.getByTestId("image-new-version").click();
  await expect.poll(async () => Object.keys((await call("getDocument")).sources), { timeout: 30_000 }).toEqual(["s1", "s2"]);
  await ctx.window.keyboard.press("Escape");
  await call("addTextLayer", "on the version");
  const left = await editNow();
  const before = await saved("pier-on-version.jpg");

  await goTo("boat.jpg");
  await showInEditor("pier.jpg");
  await expect.poll(async () => (await editNow()).doc, { timeout: 15_000 }).toEqual(left.doc);
  await waitForEditor(ctx.window, { preview: true });
  expect(await editNow()).toEqual(left);
  expect((await saved("pier-on-version-2.jpg")).equals(before)).toBe(true);
  await call("undo");
  await call("undo");
  await isOn("pier.jpg");
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");
});

test("one whose photo is another file by now does not go on, and is kept; the way to the others is past it", async () => {
  const file = inDir("rope.jpg");
  const was = fs.readFileSync(file);
  const { mtimeMs } = fs.statSync(file);
  await openEditorOn(ctx.window, await row("rope.jpg"), "crop");
  await cropped();
  const left = await editNow();
  await goTo("boat.jpg");
  await call("addTextLayer", "a boat");
  await rendered();
  await goTo("pier.jpg");

  fs.writeFileSync(file, fs.readFileSync(inDir("gull.jpg")));
  expect(await showInEditor("rope.jpg")).toMatchObject({ opened: null, reason: expect.stringContaining("its file changed since") });
  await expect(toastWith("rope.jpg changed since you edited it here.")).toHaveCount(1);
  await isOn("pier.jpg");
  await dismissToasts(ctx.window);
  await closeButton().click();
  await expect(question()).toContainText("2 photos aren’t saved");
  await answer("show");
  await isOn("boat.jpg");
  expect((await rendered()).leaves.map(({ text }) => text)).toEqual(["a boat"]);
  await expect(toastWith("rope.jpg changed since you edited it here.")).toHaveCount(0);
  await saved("boat-with-text.jpg");
  await closeButton().click();
  await expect(question()).toContainText("“rope.jpg” isn’t saved");
  await cancel();

  fs.writeFileSync(file, was);
  const at = (Math.floor(mtimeMs) + 0.5) / 1000; // the app goes by the millisecond
  fs.utimesSync(file, at, at);
  await goTo("rope.jpg");
  expect(await editNow()).toEqual(left);
});

test("one is not saved any more once another is saved over its file, nor is its photo written over", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await saved("same-name.jpg");
  const first = await look("same-name.jpg");
  await goTo("rope.jpg");
  await call("addTextLayer", "over it");
  await rendered();
  await pickFile("pier.jpg");
  await editor().getByRole("button", { name: /^Save As…$/ }).click();
  await expect(toastWith("Another photo’s edit here uses that file. Choose another name.")).toHaveCount(1);
  await dismissToasts(ctx.window);
  await call("saveAs", inDir("same-name.jpg"));
  expect(first.width).toBe(H);
  expect(await look("same-name.jpg")).toMatchObject({ width: W });
  await closeButton().click();
  await expect(question()).toContainText("“pier.jpg” isn’t saved");
  await answer("discard");
  await expect(editor()).toHaveCount(0);
});

test("a RAW under a LUT is on the same render of it", async () => {
  test.skip(lacks("lutRaw"), "a RAW takes no LUT here, which is what its neutral render is for");
  test.setTimeout(180_000);
  const pack = path.join(ctx.userDataDir, "Raw pack");
  fs.mkdirSync(pack);
  // Red and blue change places.
  fs.writeFileSync(path.join(pack, "Swap.cube"), ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((red) => `${b} ${g} ${red}`)))].join("\n"));
  await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  const graded = () => expect.poll(async () => (await call("getLutState")).gradedReady, { timeout: 30_000 }).toBe(true);
  await openEditorOn(ctx.window, await row("neutral.dng"), "crop");
  await cropped();
  await openTool(ctx.window, "lut");
  await expect.poll(async () => (await call("getLutState")).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });
  await call("refreshLuts");
  await ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap']").click();
  await graded();
  const left = await editNow();
  const before = await saved("neutral-1.jpg");

  await goTo("boat.jpg");
  await goTo("neutral.dng");
  expect((await call("getLutState")).sourcePath).toMatch(/raw-edit-cache/);
  await graded();
  expect(await editNow()).toEqual(left);
  expect((await saved("neutral-2.jpg")).equals(before)).toBe(true);
});

test("closing asks about what is in no file, and about nothing else", async () => {
  // Looked at only.
  await openEditorOn(ctx.window, await row("pier.jpg"));
  await closeButton().click();
  await expect(editor()).toHaveCount(0);

  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await closeButton().click();
  await expect(question()).toContainText("“pier.jpg” isn’t saved");
  await cancel();
  await expect(question()).toHaveCount(0);
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");
  await expect(edited()).toHaveCount(1); // the header's word for the same

  // Saved from there: cancelled in the system's panel, it stays; then it closes.
  await pickFile(null);
  await closeButton().click();
  await answer("save");
  await expect.poll(filesAsked).toBe(1);
  await expect(question()).toHaveCount(0);
  await expect(editor()).toHaveCount(1);
  await pickFile("pier-square.jpg");
  await expect(async () => { // pressed before the first is over it is a part of that
    await closeButton().click();
    await expect(question()).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  await answer("save");
  await expect(editor()).toHaveCount(0, { timeout: 30_000 });
  expect(await look("pier-square.jpg")).toMatchObject({ width: H, height: H });

  // A file has it, this one or another: no question. Nor about an edit that was undone.
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await saved("pier-square-2.jpg");
  await expect(edited()).toHaveCount(0);
  await closeButton().click();
  await expect(editor()).toHaveCount(0);
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await call("undo");
  await rendered();
  await closeButton().click();
  await expect(editor()).toHaveCount(0);

  // Escape is the same way out, and one more only puts the question away.
  await openEditorOn(ctx.window, await row("pier.jpg"), "photo");
  await call("addTextLayer", "lost");
  await rendered();
  await expect(async () => {
    await ctx.window.keyboard.press("Escape");
    await expect(question()).toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await ctx.window.keyboard.press("Escape");
  await expect(question()).toHaveCount(0);
  await expect(editor()).toHaveCount(1);
  await closeButton().click();
  await answer("discard");
  await expect(editor()).toHaveCount(0);
});

test("closing leads to the other photos that are not saved", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await goTo("boat.jpg");
  await call("addTextLayer", "a boat");
  await rendered();
  await closeButton().click();
  await expect(question()).toContainText("2 photos aren’t saved");
  await answer("show");
  await isOn("pier.jpg");
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");
  await saved("pier-square-3.jpg");
  await closeButton().click();
  await expect(question()).toContainText("“boat.jpg” isn’t saved");
  await answer("discard");
  await expect(editor()).toHaveCount(0);
  // Closed, they are over: another time they open as they are.
  await openEditorOn(ctx.window, await row("boat.jpg"));
  expect(await rendered()).toMatchObject({ historyLength: 1, leaves: [] });
});

test("closing waits for what is being written, and stays where that fails", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await holdWrites("workspace:process-and-save");
  const saving = call("saveAs", inDir("pier-held.jpg"));
  await expect.poll(writesAsked).toBe(1);
  await closeButton().click();
  await expect(question()).toContainText("Saving 1 photo…");
  await cancel();
  await expect(editor()).toHaveCount(1);
  await closeButton().click();
  await expect(question()).toContainText("Saving 1 photo…");
  await letWrite();
  await saving;
  await expect(editor()).toHaveCount(0, { timeout: 30_000 });
  expect(await look("pier-held.jpg")).toMatchObject({ width: H });

  // The same for the photo itself, which fails here, and then does not.
  await openEditorOn(ctx.window, await row("boat.jpg"), "crop");
  await cropped();
  for (const fails of [true, false]) {
    await holdWrites("workspace:overwrite-original", { fails });
    await overwriteButton().click();
    await question().getByRole("button", { name: "Overwrite", exact: true }).click(); // nothing was replaced yet
    await expect.poll(writesAsked).toBe(1);
    await closeButton().click();
    await expect(question()).toContainText("Saving 1 photo…");
    await letWrite();
    await expect(question()).toHaveCount(0, { timeout: 30_000 });
    if (fails) {
      await expect(toastWith("disk full")).toHaveCount(1);
      await expect(editor()).toHaveCount(1);
      expect(await look("boat.jpg")).toMatchObject({ width: W });
      await dismissToasts(ctx.window);
    }
  }
  await expect(editor()).toHaveCount(0);
  expect(await look("boat.jpg")).toMatchObject({ width: H });

  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await pickFile(path.join("boat.jpg", "pier.jpg")); // in a photo, which is no folder
  await closeButton().click();
  await answer("save");
  await expect(toastWith("Save failed")).toHaveCount(1, { timeout: 30_000 });
  await expect(editor()).toHaveCount(1);
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");
});

const menu = (action) => ctx.app.evaluate(({ BrowserWindow }, name) => {
  BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", name);
}, action);

// What was edited there would be gone with the library.
test("no photo opens while another library is on its way", async () => {
  const { asset_id: pier } = await row("pier.jpg");
  await holdWrites("workspace:switch-catalog", { fails: true });
  await menu("catalog:scratch");
  await expect.poll(writesAsked).toBe(1);
  expect(await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [pier], view: "editor" })).toMatchObject({ opened: null });
  await expect(editor()).toHaveCount(0);
  await letWrite();
  await expect.poll(async () => (await showInEditor("pier.jpg")).opened, { timeout: 15_000 }).toBe("editor");
  await isOn("pier.jpg");
});

const quits = () => ctx.app.evaluate(({ app }) => { app.quit(); });
// `leave` ends the app.
async function gone(leave) {
  const closed = ctx.app.waitForEvent("close");
  await leave();
  await closed;
  ctx.app = null;
}

test("an agent that shows other photos leaves the edit that is open as it is", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  const left = await editNow();
  const ids = await Promise.all(["boat.jpg", "gull.jpg"].map(async (name) => (await row(name)).asset_id));
  await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: ids });
  await expect(question()).toHaveCount(0);
  await isOn("pier.jpg");
  expect(await editNow()).toEqual(left);
});

test("another library, the window and the app all ask first", async () => {
  const library = () => ctx.window.evaluate(() => window.mediaWorkspace.getInfo().then((info) => info.catalogPath ?? info.catalog_path));
  const at = await library();
  const other = path.join(path.dirname(at), "Other.afcatalog");
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  for (const leave of [
    () => menu("catalog:scratch"),
    () => menu(`catalog:recent:${other}`), // which has the list of them open over the editor
    () => ctx.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); }),
    () => ctx.app.evaluate(({ app }) => { app.quit(); }),
  ]) {
    await leave();
    await expect(question()).toContainText("“pier.jpg” isn’t saved");
    await cancel();
    await expect(question()).toHaveCount(0);
  }
  expect(await library()).toBe(at);
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");

  // The library goes on a yes, and the editor with it.
  await ctx.app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, other);
  await menu("catalog:open");
  await answer("discard");
  await expect.poll(library, { timeout: 15_000 }).toBe(other);
  await expect(editor()).toHaveCount(0);

  // A photo that is opened as soon as its library shows it stays open, whatever of that is still
  // to come.
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await holdWrites("workspace:summary");
  await ctx.app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, at);
  await menu("catalog:open");
  await expect.poll(writesAsked, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await showInEditor("pier.jpg")).opened, { timeout: 15_000 }).toBe("editor");
  await isOn("pier.jpg");
  await cropped();
  await letWrite();
  await ctx.window.waitForTimeout(1000); // nothing is to be seen of it behind the editor
  await expect(editor()).toHaveCount(1);
  expect((await rendered()).photo.geometry.aspect).toBe("1:1");
  await quits(); // the list of them is still open, over what the other tests press
  await gone(() => answer("discard"));
});

// As at the end of a session: a Mac tells each app to quit, Windows asks each window whether it
// may be ended, and has the answer here (null on a Mac).
async function systemEnds() {
  if (process.platform === "darwin") {
    const script = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${ctx.app.process().pid}).terminate`;
    execFileSync("osascript", ["-l", "JavaScript", "-e", script], { timeout: 30_000 });
    return null;
  }
  const handle = await ctx.app.evaluate(({ BrowserWindow }) => String(BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readBigUInt64LE()));
  const script = [
    `$from = '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);'`,
    "Add-Type -MemberDefinition $from -Name Ask -Namespace User32",
    "$may = [IntPtr]::Zero",
    // WM_QUERYENDSESSION, for a log-off
    `[void][User32.Ask]::SendMessageTimeout([IntPtr]${handle}, 0x11, [IntPtr]::Zero, [IntPtr]2147483648, 0, 20000, [ref]$may)`,
    "$may.ToInt64()",
  ].join("\n");
  return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 60_000 }).trim() === "1";
}

test("the system that shuts down asks too, and is not held where there is nothing to lose", async () => {
  test.skip(process.platform === "linux", "nothing tells of it there");
  const isWindows = process.platform === "win32";
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  // Main is told within a moment. Held for nothing, the app would quit by itself.
  const mayEnd = async () => {
    if (!isWindows) return;
    await ctx.window.waitForTimeout(700);
    expect(await systemEnds()).toBe(true);
  };
  await mayEnd();
  await cropped();
  const { id } = await call("addTextLayer", "a pier");
  await saved("pier-before-the-end.jpg");
  await mayEnd();
  // Words that are being typed are no step yet.
  await call("openTool", "inspect"); // on the stage nothing of a layer can be pressed in Crop
  await ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().dblclick();
  await expect(ctx.window.locator("[data-text-editor]")).toBeFocused();
  const { historyIndex } = await rendered();
  await ctx.window.keyboard.type("more");
  expect((await rendered()).historyIndex).toBe(historyIndex);
  if (isWindows) await ctx.window.waitForTimeout(700);
  for (const choice of [null, "discard"]) {
    expect(await systemEnds()).toBe(isWindows ? false : null);
    await expect(question()).toContainText("“pier.jpg” isn’t saved");
    if (choice) await gone(() => answer(choice));
    else await cancel();
  }
});

test("with the editor open and nothing to lose in it the app quits unasked", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await saved("pier-before-quit.jpg");
  await gone(process.platform === "darwin" ? systemEnds : quits);
});

test("a file that is written once another library is open is not put in that one", async () => {
  const library = () => ctx.window.evaluate(() => window.mediaWorkspace.getInfo().then((info) => info.catalogPath ?? info.catalog_path));
  const other = path.join(path.dirname(await library()), "Other.afcatalog");
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await holdWrites("workspace:process-and-save");
  void call("saveAs", inDir("pier-late.jpg")).catch(() => {});
  await expect.poll(writesAsked).toBe(1);
  await ctx.app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, other);
  await menu("catalog:open");
  await question().getByRole("button", { name: "Don’t Wait" }).click();
  await answer("discard");
  await expect.poll(library, { timeout: 15_000 }).toBe(other);
  await expect(editor()).toHaveCount(0);
  await letWrite();
  await expect.poll(() => fs.existsSync(inDir("pier-late.jpg")), { timeout: 30_000 }).toBe(true);
  await expect(toastWith("pier-late.jpg")).toHaveCount(1, { timeout: 15_000 });
  expect(await row("pier-late.jpg")).toBe(undefined);
  await gone(quits); // the other tests are of the first one
});

test("an edit that was undone while the photo is written over is asked about where that is not waited for", async () => {
  await openEditorOn(ctx.window, await row("gull.jpg"), "crop");
  await cropped();
  await holdWrites("workspace:overwrite-original");
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite", exact: true }).click();
  await expect.poll(writesAsked).toBe(1);
  await call("undo");
  await rendered();
  await expect(edited()).toHaveCount(0); // as the photo is, so far
  await closeButton().click();
  await expect(question()).toContainText("Saving 1 photo…");
  await question().getByRole("button", { name: "Don’t Wait" }).click();
  await expect(question()).toContainText("“gull.jpg” isn’t saved");
  await cancel();
  await letWrite();
  await expect.poll(async () => (await look("gull.jpg")).width, { timeout: 30_000 }).toBe(H);
  await expect(edited()).toHaveCount(1);
  await call("redo");
  await rendered();
  await expect(edited()).toHaveCount(0); // that is what was written
  await closeButton().click();
  await expect(editor()).toHaveCount(0);
});

test("so is one whose slices are written over", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "split");
  await call("addTextLayer", "first");
  await rendered();
  const to = inDir("slices");
  fs.mkdirSync(to);
  const exported = () => call("exportSplit", to, false);
  const count = (await exported()).length;
  await expect(edited()).toHaveCount(0);
  await call("addTextLayer", "second");
  await rendered();
  await holdWrites("workspace:is-same-file");
  const again = exported();
  await question().getByRole("button", { name: "Replace", exact: true }).click();
  await expect.poll(writesAsked).toBeGreaterThan(0);
  await call("undo");
  await rendered();
  await expect(edited()).toHaveCount(0);
  await closeButton().click();
  await expect(question()).toContainText("Saving 1 photo…");
  await question().getByRole("button", { name: "Don’t Wait" }).click();
  await expect(question()).toContainText("“pier.jpg” isn’t saved");
  await cancel();
  await letWrite();
  expect((await again).length).toBe(count);
  await expect(edited()).toHaveCount(1);
  await closeButton().click();
  await answer("discard");
  await expect(editor()).toHaveCount(0);
});

// A drive that is gone: the write is never over.
test("the app can be quit while a save does not end", async () => {
  await openEditorOn(ctx.window, await row("pier.jpg"), "crop");
  await cropped();
  await holdWrites("workspace:process-and-save");
  await pickFile("never.jpg");
  await quits();
  await answer("save");
  await expect.poll(writesAsked).toBe(1);
  await expect(question()).toContainText("Saving 1 photo…");
  await question().getByRole("button", { name: "Don’t Wait" }).click();
  await expect(question()).toContainText("“pier.jpg” isn’t saved");
  await expect(question().getByRole("button", { name: "Save As…" })).toHaveCount(0); // it would wait too
  await cancel();
  await expect(editor()).toHaveCount(1);
  // And another time.
  await quits();
  await question().getByRole("button", { name: "Don’t Wait" }).click();
  await gone(() => answer("discard"));
});
