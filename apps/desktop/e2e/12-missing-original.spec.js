// Missing-original handling (block A): detection, gallery badge, inspector
// banner + relink, and the editor block when an original has moved/deleted.
//
// Safety: the seeded catalog points at the committed real-image fixtures, which
// we must NOT delete. So we relink one asset to a private tmp COPY, delete the
// copy to simulate a moved/deleted original, then relink back — the committed
// fixture is never touched.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.describe("Missing original handling", () => {
  let app, window, userDataDir;
  let assetId, committedPath, tmpCopy;

  const cardById = () =>
    window.locator(`[data-gallery-item='true'][data-asset-id='${assetId}']`);

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "missing" }));
    await galleryCards(window).first().waitFor({ timeout: 15_000 });

    // Find the framed-portrait asset (B0016108) and its on-disk original.
    const info = await window.evaluate(async () => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
      const r = rows.find((x) => x.stem === "B0016108");
      return r ? { assetId: r.asset_id, imagePath: r.image_path } : null;
    });
    expect(info, "B0016108 should be in the seeded catalog").toBeTruthy();
    assetId = info.assetId;
    committedPath = info.imagePath;

    // The seeded row for this asset has no image metadata, so the gallery's
    // startup self-heal queues a refresh-assets for its ORIGINAL path. On a
    // slow runner that refresh lands after the relink below, finds the file
    // no longer owned by any asset, and registers it as a new one — which the
    // relink back would then collide with. Let the repair finish first.
    await expect.poll(async () => window.evaluate(async (id) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
      const r = rows.find((x) => x.asset_id === id);
      return Number(r?.image_metadata?.width || 0) > 0 && !r?.source_changed;
    }, assetId), { timeout: 20_000 }).toBe(true);

    // Relink to a tmp copy (same bytes → fingerprint matches, no force needed).
    tmpCopy = path.join(os.tmpdir(), `af-missing-${Date.now()}-B0016108.jpg`);
    fs.copyFileSync(committedPath, tmpCopy);
    const relinked = await window.evaluate(
      ({ id, newPath }) => window.mediaWorkspace.relinkAsset({ assetId: id, newPath }),
      { id: assetId, newPath: tmpCopy },
    );
    expect(relinked.status).toBe("relinked");

    // Now delete the copy → the original is "missing", and run the explicit
    // verify sweep (File ▸ Verify Files), then refresh the gallery.
    fs.rmSync(tmpCopy, { force: true });
    const sweep = await window.evaluate(() => window.mediaWorkspace.verifyAssets());
    expect(sweep.missing).toBeGreaterThanOrEqual(1);
    await window.evaluate(() => window.__afterframeTest.refresh());
  });

  test.afterAll(async () => {
    fs.rmSync(tmpCopy, { force: true });
    await closeApp(app, userDataDir);
  });

  test("gallery card shows the Missing badge", async () => {
    await expect(
      cardById().locator('[title="Original file moved or deleted"]'),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("inspector shows the missing banner with a Relink button", async () => {
    await cardById().click();
    await expect(window.getByText(/Original file moved or deleted/i)).toBeVisible({ timeout: 5_000 });
    await expect(window.getByRole("button", { name: /^Relink$/i })).toBeVisible();
    // The Source row carries a "Missing" tag next to the struck-through path.
    await expect(window.getByText(/^Missing$/).first()).toBeVisible();
  });

  test("opening the editor is blocked with a toast", async () => {
    await cardById().click();
    await window.keyboard.press("e");
    await expect(window.getByText(/Original file missing/i)).toBeVisible({ timeout: 5_000 });
    expect(await window.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(false);
  });

  test("relinking restores the asset and preserves its rating", async () => {
    const restored = await window.evaluate(
      ({ id, newPath }) => window.mediaWorkspace.relinkAsset({ assetId: id, newPath }),
      { id: assetId, newPath: committedPath },
    );
    expect(restored.status).toBe("relinked");
    await window.evaluate(() => window.__afterframeTest.refresh());

    await expect(cardById().getByText(/Missing/i)).toHaveCount(0, { timeout: 10_000 });
    // B0016108 carries a 5-star XMP rating; relink must not have disturbed it.
    const rating = await window.evaluate(async (id) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
      return rows.find((r) => r.asset_id === id)?.app_rating;
    }, assetId);
    expect(rating).toBe(5);
  });

  // A file picked for it that is another photo's is asked about, in the app's own dialog:
  // Escape is a no to the question alone, whatever it is open over.
  test("relinking to another photo's file asks first, over the lightbox too", async () => {
    const other = path.join(os.tmpdir(), `af-missing-${Date.now()}-other.jpg`);
    const sharp = require("sharp");
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3a7" } }).jpeg().toFile(other);
    try {
      fs.copyFileSync(committedPath, tmpCopy);
      await window.evaluate(({ id, newPath }) => window.mediaWorkspace.relinkAsset({ assetId: id, newPath }), { id: assetId, newPath: tmpCopy });
      fs.rmSync(tmpCopy, { force: true });
      await window.evaluate(async () => { await window.mediaWorkspace.verifyAssets(); await window.__afterframeTest.refresh(); });
      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
      }, other);

      const banner = window.getByText(/Original file moved or deleted/i);
      const relink = window.getByRole("button", { name: "Relink", exact: true });
      const question = window.locator("[data-layer='confirm']");
      await cardById().click();
      await relink.click();
      await expect(question).toContainText("The selected file doesn't match the original photo");
      await window.keyboard.press("Escape");
      await expect(question).toHaveCount(0);
      await expect(banner).toBeVisible();
      await expect(relink).toBeEnabled();

      // Another library is opened, from the menu or by the keys in the list of all of them,
      // which is under the question: that goes before main switches, or a yes to it would be
      // about the photo of that id in the other one.
      const recents = window.getByRole("dialog", { name: "All Catalogs" });
      const choose = (action) => app.evaluate(({ BrowserWindow }, name) => {
        BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", name);
      }, action);
      await app.evaluate(({ ipcMain }) => {
        const channel = "workspace:catalog-history";
        const own = ipcMain._invokeHandlers.get(channel);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (event, options) => {
          if (options.action === "open") return new Promise((resolve) => { globalThis.finishOpen = () => resolve({ missing: true }); });
          const answer = await own(event, options);
          return options.action === "list" ? [...answer, { path: "/Other.afcatalog" }] : answer;
        });
      });
      for (const open of [
        () => choose("catalog:recent:/Other.afcatalog"),
        async () => {
          await choose("catalog:history");
          await expect(question).toBeVisible();
          await recents.getByTitle("/Other.afcatalog").press("Enter");
        },
      ]) {
        await relink.click();
        await expect(question).toBeVisible();
        await open();
        await expect.poll(() => app.evaluate(() => typeof globalThis.finishOpen)).toBe("function");
        await expect(question).toHaveCount(0);
        await app.evaluate(() => { globalThis.finishOpen(); delete globalThis.finishOpen; });
        await expect(recents.getByRole("alert")).toContainText("Cannot open");
        await window.keyboard.press("Escape");
        await expect(recents).toHaveCount(0);
      }

      // Nor is a question asked while main is at it: the check of the file was still on its
      // way when the other library was opened.
      await app.evaluate(({ ipcMain }) => {
        const channel = "workspace:relink-asset";
        const own = ipcMain._invokeHandlers.get(channel);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (event, options) => {
          const answer = await own(event, options);
          ipcMain.removeHandler(channel);
          ipcMain._invokeHandlers.set(channel, own);
          await new Promise((resolve) => { globalThis.finishCheck = resolve; });
          return answer;
        });
      });
      await relink.click();
      await expect.poll(() => app.evaluate(() => typeof globalThis.finishCheck)).toBe("function");
      await choose("catalog:recent:/Other.afcatalog");
      await expect.poll(() => app.evaluate(() => typeof globalThis.finishOpen)).toBe("function");
      await app.evaluate(() => globalThis.finishCheck());
      await expect(relink).toBeEnabled();
      await expect(question).toHaveCount(0);
      await app.evaluate(() => globalThis.finishOpen());
      await expect(recents.getByRole("alert")).toContainText("Cannot open");
      await window.keyboard.press("Escape");
      await expect(recents).toHaveCount(0);

      await window.keyboard.press("Space");
      const lightbox = window.locator("[data-layer='lightbox']");
      await expect(lightbox).toBeVisible();
      await window.keyboard.press("i");
      const relinkInLightbox = lightbox.getByRole("button", { name: "Relink", exact: true });
      await relinkInLightbox.click();
      await expect(question).toBeVisible();
      await window.keyboard.press("Escape");
      await expect(question).toHaveCount(0);
      await expect(lightbox).toBeVisible();

      await relinkInLightbox.click();
      await question.getByRole("button", { name: "Relink", exact: true }).click();
      await expect(lightbox.getByRole("button", { name: "Relink", exact: true })).toHaveCount(0, { timeout: 10_000 });
      const linked = await window.evaluate(async (id) => {
        const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
        return rows.find((row) => row.asset_id === id)?.image_path;
      }, assetId);
      expect(path.basename(linked)).toBe(path.basename(other));
    } finally {
      fs.rmSync(other, { force: true });
    }
  });
});
