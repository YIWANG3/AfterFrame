// A frame whose logo can't be had: the photo is saved without it, at once, and the save says
// so. One that is only on its way is waited for, as before.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, waitForMcp, callToolOk, galleryCards, dismissToasts } = require("./helpers/app");
const { isCameraLogo } = require("./helpers/document");
const { readRaw, difference, pixelAt } = require("./helpers/pixels");

// Windows can't write over a file libvips holds.
sharp.cache(false);

const CANON = "0Y1A6707-9"; // a sample photo, of an EOS R6m2
const SAID = "Saved, but the logo couldn’t be drawn.";
// A template that is put on, and a save, each wait 10 s for what is still loading: one that has
// failed is not to be waited for.
const WAITS_MS = 10_000;
const HELD_MS = 1_500; // longer than a save takes
// Two dark bars and as good as nothing between them.
const MINE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="180" height="100"/><rect x="220" width="180" height="100"/></svg>';

let ctx;
let dir;
let whole; // the file with its logo
let logoBox; // where that is on it, in fractions

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const rowOf = (stem) => ctx.window.evaluate((s) => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
  .then((rows) => rows.find((row) => row.stem === s)), stem);
const agent = (tool, args) => callToolOk(ctx.mcpPort, tool, args);
const saved = () => ctx.window.getByTestId("toast-card").first();
const lost = () => ctx.window.getByTestId("toast-card").filter({ hasText: "couldn’t be drawn" });

// The logos the app has, Canon's as `how` says: "whole", "gone", "broken".
async function logosAre(how) {
  await ctx.app.evaluate(({ ipcMain }, kind) => {
    globalThis.readLogos ??= ipcMain._invokeHandlers.get("app:frame-logos");
    ipcMain.removeHandler("app:frame-logos");
    ipcMain.handle("app:frame-logos", async (...args) => {
      const read = await globalThis.readLogos(...args);
      const svgs = Object.entries(read.svgs).flatMap(([file, svg]) => {
        if (kind === "whole" || !file.startsWith("canon")) return [[file, svg]];
        return kind === "gone" ? [] : [[file, '<svg viewBox="0 0 5 1"><path']];
      });
      return { ...read, svgs: Object.fromEntries(svgs) };
    });
  }, how);
  await reload();
}
// A logo of the user's for Canon's photos, there for the page to read.
async function importMine() {
  const filePath = path.join(dir, "Mine.svg");
  fs.writeFileSync(filePath, MINE);
  const { logo } = await ctx.window.evaluate((options) => window.mediaWorkspace.importPersonalLogo(options), { filePath, kind: "camera", brand: "canon" });
  await reload();
  return logo;
}
// What was read of the logos is kept for as long as the page is there.
async function reload() {
  await ctx.window.reload();
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
}

async function openInFrame() {
  await openEditorOn(ctx.window, await rowOf(CANON), "frame");
  await call("applyFramePreset", "bar-id");
}
// The logo the camera has in a frame, chosen in the panel.
async function chooseLogo(id) {
  const logos = ctx.window.locator("[data-camera-logos]");
  await logos.locator("[data-change-camera-logo]").click();
  await logos.locator("[data-logo-picker]").locator(`[data-pick-logo="${id}"]`).click();
  await expect(logos).toHaveAttribute("data-brand-choice", id);
}
// Save As… pressed; the file it goes to.
async function press(name) {
  const file = path.join(dir, `${name}.png`);
  await ctx.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, file);
  await dismissToasts(ctx.window);
  await ctx.window.getByRole("button", { name: "Save As…", exact: true }).click();
  return file;
}
// Where the camera's logo is on the stage.
const cameraLogoBox = async () => (await call("getState")).leaves.find(isCameraLogo).box;
// How dark the darkest of a file is within a box in fractions of it: 255 on the bar's white.
function darkestIn(picture, { x, y, w, h }) {
  let darkest = 255;
  for (let py = Math.round(y * picture.height); py < (y + h) * picture.height; py++) {
    for (let px = Math.round(x * picture.width); px < (x + w) * picture.width; px++) {
      darkest = Math.min(darkest, ...pixelAt(picture, px, py).slice(0, 3));
    }
  }
  return darkest;
}
// The file is the frame, its texts and all but Canon's logo.
async function expectNotCanons(file) {
  const [there, without] = [await readRaw(whole), await readRaw(file)];
  expect([without.width, without.height]).toEqual([there.width, there.height]);
  expect(darkestIn(there, logoBox)).toBeLessThan(150);
  expect(darkestIn(without, logoBox)).toBeGreaterThan(240);
  const { within } = difference(there, without);
  expect(within[1]).toBeGreaterThan(((there.width * 2) / 3) * 0.9); // the photo is as it was
}
async function savesWithout(name) {
  await openEditorOn(ctx.window, await rowOf(CANON), "frame");
  const started = Date.now();
  await call("applyFramePreset", "bar-id");
  const file = await press(name);
  await expect(saved()).toContainText(SAID, { timeout: 25_000 });
  expect(Date.now() - started, "nothing is waited for").toBeLessThan(WAITS_MS);
  await expectNotCanons(file);
  await closeEditor(ctx.window);
}
async function agentSavesWithout() {
  const { asset_id: id } = await rowOf(CANON);
  const { results: [framed] } = await agent("apply_frame", { asset_ids: [id], template: "bar-id" });
  expect(framed.error).toBeUndefined();
  expect(framed.note).toBe("The logo could not be drawn.");
  expect(fs.existsSync(framed.path)).toBe(true);
  return framed;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-lost-logo-")));
  ctx = await launchApp({ testName: "save-without-a-logo" });
  await waitForMcp(ctx.mcpPort);
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await openInFrame();
  logoBox = await cameraLogoBox();
  whole = await press("whole");
  await expect(saved()).toBeVisible({ timeout: 25_000 });
  await expect(lost()).toHaveCount(0);
  await closeEditor(ctx.window);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const how of ["gone", "broken"]) {
  test(`a brand's logo whose picture is ${how}: saved without it, and said, for an agent too`, async () => {
    await logosAre(how);
    await savesWithout(how);
    const framed = await agentSavesWithout();
    // The file read back and saved again, as edit_asset does: the same.
    const { recipe } = await agent("get_edit_recipe", { asset_id: framed.new_asset_id });
    const again = await agent("edit_asset", { asset_id: framed.new_asset_id, recipe });
    expect(again.note).toContain("The logo could not be drawn.");
  });
}

test("one whose pixels can't be made is not waited for", async () => {
  await logosAre("whole");
  await ctx.window.evaluate(() => { HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,AAAA"; });
  await savesWithout("undrawn");
  await agentSavesWithout();
});

test("a logo that is still loading is waited for, and is on the file", async () => {
  await logosAre("whole");
  const { id } = await importMine();
  await openInFrame();
  await call("holdResource", "logos", "wait");
  let file;
  try {
    await chooseLogo(id);
    file = await press("held");
    await expect(ctx.window.locator("[data-saving-spinner]")).toBeVisible();
    await ctx.window.waitForTimeout(HELD_MS);
    expect(fs.existsSync(file)).toBe(false);
    await expect(saved()).toHaveCount(0);
  } finally {
    await call("holdResource", "logos", null);
  }
  await expect(saved()).toBeVisible({ timeout: 25_000 });
  await expect(lost()).toHaveCount(0);
  // Its two bars, where it is on the stage by now.
  const { x, y, w, h } = await cameraLogoBox();
  const picture = await readRaw(file);
  const partOf = (part) => darkestIn(picture, { x: x + (part - 0.02) * w, y: y + 0.4 * h, w: 0.04 * w, h: 0.2 * h });
  expect(partOf(0.2)).toBeLessThan(60);
  expect(partOf(0.8)).toBeLessThan(60);
  expect(partOf(0.5)).toBeGreaterThan(200);
  await closeEditor(ctx.window);
});

test("a logo of the user's whose file is gone: saved without it, and said, for an agent too", async () => {
  await logosAre("whole");
  const logo = await importMine();
  await ctx.window.evaluate((id) => window.mediaWorkspace.setBrandLogo("canon", id), logo.id);
  fs.rmSync(logo.path);
  await reload();
  await savesWithout("mine");
  await agentSavesWithout();
});
