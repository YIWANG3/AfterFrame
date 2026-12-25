// Zooming out to the contact sheet shows the whole library, also when an
// import ends at that very moment. The window asks how the import went, then
// reads the grid again. That last read went by the view as it was before the
// question: a zoom out while the answer was on its way was followed by one
// page of cards, and the sheet stayed at its first 180 photos for good.
//
// The answer is held here for as long as it takes to zoom out. The library is
// 414 photos, more than two pages of 180.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, showContactSheet, importThroughToolbar } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { devPython } = require("../electron/sidecar/transport");

let ctx, dir;
const grid = () => ctx.window.getByTestId("gallery-scroll");

test.beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-sheet-import-ends-")));
  ctx = await launchApp({
    testName: "sheet-import-ends",
    prepareCatalog(catalog) {
      execFileSync(devPython(process.platform), [path.resolve("e2e/fixtures/seed-show-in-all-assets.py"), catalog]);
    },
  });
  await expect(grid()).toHaveAttribute("data-count", "180");
});

test.afterEach(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(dir, { recursive: true, force: true });
});

// The window asks for one import by its id only once that import has ended.
const holdImportResult = () => ctx.app.evaluate(({ ipcMain }) => {
  const channel = "workspace:import-status";
  const send = ipcMain._invokeHandlers.get(channel);
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, jobId) => {
    const result = await send(event, jobId);
    if (jobId) await new Promise((resume) => { globalThis.releaseImportResult = resume; });
    return result;
  });
});

test("the sheet has every photo when the zoom out comes as an import ends", async () => {
  const added = await writeUniqueJpeg(path.join(dir, "JustIn.jpg"));
  // One the library has already: the toast that says so comes when the window
  // is done with the import, its last read of the grid included.
  const [known] = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", search: "002", limit: 1 }));
  await holdImportResult();
  await importThroughToolbar(ctx.app, ctx.window, [added, known.image_path]);
  await expect.poll(() => ctx.app.evaluate(() => Boolean(globalThis.releaseImportResult)), { timeout: 30_000 }).toBe(true);

  await showContactSheet(ctx.window);
  await expect(grid()).toHaveAttribute("data-count", "415");
  await ctx.app.evaluate(() => globalThis.releaseImportResult());
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "Imported 1 new · 1 already in catalog" })).toBeVisible({ timeout: 20_000 });
  await expect(grid()).toHaveAttribute("data-count", "415");
});
