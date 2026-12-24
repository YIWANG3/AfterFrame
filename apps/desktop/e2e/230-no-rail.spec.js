// What someone who opens a photo, crops it, presses Done and saves it does not wait or pay
// for: the logos, the templates and their thumbnails, the photo's colours, the LUTs, the
// stickers and the AI repaint's providers are read by what shows them, and no sooner.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, galleryCards, lacks } = require("./helpers/app");
const { IPC_METHODS } = require("../shared/ipcChannels.mjs");

// The gallery's own under the editor, which reads again what a save changed, and the timers'.
const LIBRARY = [
  "browseImages", "getInfo", "getSummary", "getCatalogRoots", "listCollections", "getFacetValues", "listFolders",
  "getWatchedDirs", "checkSources", "discoverCollections", "getActiveJobs", "getDevStaleness",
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
