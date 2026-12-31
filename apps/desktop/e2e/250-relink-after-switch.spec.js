// Relink on a missing photo asks for its file. Another library can be opened
// while the file is being picked (from the menu, or by its icon in Finder), and
// it may well know the same photo: a photo's id is made of its path and its
// content, so a copy of a library, or a second one of the same folder, has the
// same ids. The file picked was for the first library's photo; the second
// library's stays where it is.
//
// The committed fixture is never touched: the first library's photo is linked to
// a copy of it, which is then deleted.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
let dir;
let other; // a second library with the same photos

const w = () => ctx.window;
const cardById = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
const pathOf = (id) => w().evaluate((asset) => window.mediaWorkspace.getAssetDetailById(asset).then((detail) => detail.image_path), id);

// File › Open Catalog…, the picker answering with `target`; the window follows.
async function openLibrary(target) {
  await ctx.app.evaluate(({ dialog, Menu }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    const file = Menu.getApplicationMenu().items.find((item) => item.label === "File");
    file.submenu.items.find((item) => item.label === "Open Catalog…").click();
  }, target);
  await expect(w().getByTestId("library-switcher")).toHaveAttribute("title", target, { timeout: 15_000 });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-relink-switch-")));
  ctx = await launchApp({
    testName: "relink-switch",
    prepareCatalog: (catalog) => {
      other = path.join(path.dirname(catalog), "other.afcatalog");
      fs.cpSync(catalog, other, { recursive: true });
    },
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("a file picked for one library's photo is not given to the same photo of another", async () => {
  const { id, original } = await w().evaluate(async () => {
    const row = (await window.mediaWorkspace.browseImages({ status: "all", limit: 50 })).find((one) => one.stem === "B0016108");
    return { id: row.asset_id, original: row.image_path };
  });
  const gone = path.join(dir, "gone.jpg");
  const picked = path.join(dir, "picked.jpg");
  for (const copy of [gone, picked]) fs.copyFileSync(original, copy);
  expect((await w().evaluate((options) => window.mediaWorkspace.relinkAsset(options), { assetId: id, newPath: gone })).status).toBe("relinked");
  fs.rmSync(gone);
  await w().evaluate(async () => { await window.mediaWorkspace.verifyAssets(); await window.__afterframeTest.refresh(); });

  // The file picker stays open until answerPicker(), and what main made of the answer is kept.
  await ctx.app.evaluate(({ dialog, ipcMain }) => {
    const channel = "workspace:relink-asset";
    const own = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...args) => {
      globalThis.relinkAnswer = Promise.resolve(own(...args)).then((answer) => answer?.status, String);
      return globalThis.relinkAnswer.then((status) => ({ status }));
    });
    dialog.showOpenDialog = () => new Promise((resolve) => {
      globalThis.answerPicker = (file) => resolve({ canceled: false, filePaths: [file] });
    });
  });
  await cardById(id).click();
  await w().getByRole("button", { name: "Relink", exact: true }).click();
  await expect.poll(() => ctx.app.evaluate(() => typeof globalThis.answerPicker)).toBe("function");

  await openLibrary(other);
  expect(await pathOf(id)).toBe(original);
  const status = await ctx.app.evaluate(async (_electron, file) => { globalThis.answerPicker(file); return globalThis.relinkAnswer; }, picked);
  expect(await pathOf(id)).toBe(original);
  expect(status).toBe("cancelled");

  // Back in the first one the photo is as it was, still to be linked.
  await openLibrary(ctx.catalogDir);
  expect(await pathOf(id)).toBe(gone);
});
