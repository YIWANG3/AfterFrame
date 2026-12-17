// A card must reflect a catalog write even when the first zoom replaces a
// pending read, or loading another page follows a failed refresh. Hold only
// the reply: the sidecar stays free to answer the next request.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, showContactSheet, galleryCards, callToolOk } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

let ctx, grid, firstId, firstCard;
const mark = (id, flag) => callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [id], flag });
const release = () => ctx.app.evaluate(() => globalThis.releaseBrowse?.());

test.beforeEach(async () => {
  ctx = await launchApp({
    testName: "gallery-refresh",
    prepareCatalog(dir) {
      execFileSync(devPython(process.platform), [path.resolve("e2e/fixtures/seed-show-in-all-assets.py"), dir]);
    },
  });
  grid = ctx.window.getByTestId("gallery-scroll");
  await expect(grid).toHaveAttribute("data-count", "180");
  firstId = await galleryCards(ctx.window).first().getAttribute("data-asset-id");
  firstCard = grid.locator(`[data-asset-id="${firstId}"]`);
  await expect(firstCard).toHaveAttribute("data-flag", "none");
});

test.afterEach(async () => {
  if (ctx) {
    await release();
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

async function interruptNextRead(kind) {
  await ctx.app.evaluate(({ ipcMain }, kind) => {
    const channel = "workspace:browse";
    const send = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, options) => {
      const match = kind === "index" ? options.galleryIndex
        : !options.galleryIndex && !options.ids && !options.offset && options.limit === 180;
      if (!match) return send(event, options);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, send);
      const rows = await send(event, options);
      if (kind === "fail") throw new Error("Injected refresh failure");
      await new Promise((resume) => { globalThis.releaseBrowse = resume; });
      return rows;
    });
  }, kind);
}

for (const kind of ["page", "index", "bulk"]) {
  const when = { page: "before the first zoom", index: "during the first zoom", bulk: "without an ID list" };
  test(`the card keeps a pick received ${when[kind]}`, async () => {
    await interruptNextRead(kind);
    if (kind === "index") {
      await showContactSheet(ctx.window);
    } else if (kind === "bulk") {
      await ctx.window.evaluate((id) => window.mediaWorkspace.setAssetFlag([id], "pick"), firstId);
      await ctx.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send("workspace:catalog-changed", { scope: "assets" });
      });
    } else {
      await mark(firstId, "pick");
    }
    await expect.poll(() => ctx.app.evaluate(() => !!globalThis.releaseBrowse)).toBe(true);
    if (kind === "index") await mark(firstId, "pick");
    else await showContactSheet(ctx.window);
    await expect(grid).toHaveAttribute("data-count", "414");
    await release();
    await ctx.window.keyboard.press("Escape");
    await expect(ctx.window.getByTestId("contact-sheet")).toHaveCount(0);
    await expect(firstCard).toHaveAttribute("data-flag", "pick");
    await expect(grid).toHaveAttribute("data-count", "414");
  });
}

test("appending a page after a failed refresh keeps the first page's changes pending", async () => {
  await interruptNextRead("fail");
  await mark(firstId, "pick");
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "Browse failed" })).toBeVisible();
  await grid.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(grid).toHaveAttribute("data-count", "360");
  await expect(firstCard).toHaveCount(0);
  // A second write refreshes the visible window. The first photo is outside
  // that window and must still be requested before its old card is reused.
  const other = galleryCards(ctx.window).last();
  const otherId = await other.getAttribute("data-asset-id");
  await mark(otherId, "reject");
  await expect(grid.locator(`[data-asset-id="${otherId}"]`)).toHaveAttribute("data-flag", "reject");
  await grid.evaluate((el) => { el.scrollTop = 0; });
  await expect(firstCard).toHaveAttribute("data-flag", "pick");
});
