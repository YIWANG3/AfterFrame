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
  const question = () => window.locator("[data-layer='confirm']");
  const recents = () => window.getByRole("dialog", { name: "All Catalogs" });
  const choose = (action) => app.evaluate(({ BrowserWindow }, name) => {
    BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", name);
  }, action);
  // Another library, which main says it can't find once finishOpen() is called.
  const opening = () => expect.poll(() => app.evaluate(() => typeof globalThis.finishOpen)).toBe("function");
  const finishOpen = async () => {
    await app.evaluate(() => { globalThis.finishOpen(); delete globalThis.finishOpen; });
    await expect(recents().getByRole("alert")).toContainText("Cannot open");
    await window.keyboard.press("Escape");
    await expect(recents()).toHaveCount(0);
  };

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
      await cardById().click();
      await relink.click();
      await expect(question()).toContainText("The selected file doesn't match the original photo");
      await window.keyboard.press("Escape");
      await expect(question()).toHaveCount(0);
      await expect(banner).toBeVisible();
      await expect(relink).toBeEnabled();

      // Another library is opened, from the menu or by the keys in the list of all of them,
      // which is under the question: that goes before main switches, or a yes to it would be
      // about the photo of that id in the other one.
      for (const open of [
        () => choose("catalog:recent:/Other.afcatalog"),
        async () => {
          await choose("catalog:history");
          await expect(question()).toBeVisible();
          await recents().getByTitle("/Other.afcatalog").press("Enter");
        },
      ]) {
        await relink.click();
        await expect(question()).toBeVisible();
        await open();
        await opening();
        await expect(question()).toHaveCount(0);
        await finishOpen();
      }

      await window.keyboard.press("Space");
      const lightbox = window.locator("[data-layer='lightbox']");
      await expect(lightbox).toBeVisible();
      await window.keyboard.press("i");
      const relinkInLightbox = lightbox.getByRole("button", { name: "Relink", exact: true });
      await relinkInLightbox.click();
      await expect(question()).toBeVisible();
      await window.keyboard.press("Escape");
      await expect(question()).toHaveCount(0);
      await expect(lightbox).toBeVisible();

      await relinkInLightbox.click();
      await question().getByRole("button", { name: "Relink", exact: true }).click();
      // The button says "Relinking…" until it is done, so its going away says nothing yet.
      const linked = () => window.evaluate(async (id) => {
        const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
        return rows.find((row) => row.asset_id === id)?.image_path;
      }, assetId);
      await expect.poll(async () => path.basename(await linked()), { timeout: 10_000 }).toBe(path.basename(other));
      await expect(lightbox.getByTestId("inspector-missing")).toHaveCount(0, { timeout: 10_000 });
      await window.keyboard.press("Escape");
      await expect(lightbox).toHaveCount(0);
    } finally {
      fs.rmSync(other, { force: true });
    }
  });

  // The sidebar and the lightbox each have a Relink, so two can be on their way at once.
  test.describe("two at once", () => {
    let dir, ids, picked, round = 0;
    const inspector = (variant) => window.locator(`[data-inspector-variant='${variant}'] [data-testid='inspector-missing'] button`);
    const pathOf = (id) => window.evaluate(async (one) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
      return rows.find((row) => row.asset_id === one)?.image_path;
    }, id);
    const checked = async (id) => {
      await expect.poll(() => app.evaluate((_electron, one) => typeof globalThis.checks[one], id)).toBe("function");
      await app.evaluate((_electron, one) => globalThis.checks[one](), id);
      // Main's next answer is behind that one.
      await window.evaluate(() => window.mediaWorkspace.catalogHistory({ action: "list" }));
    };
    // Relink is pressed for the first in the sidebar, for the second in the lightbox.
    const pressBoth = async () => {
      await window.locator(`[data-gallery-item='true'][data-asset-id='${ids[0]}']`).click();
      await inspector("panel").click();
      await expect(inspector("panel")).toBeDisabled();
      await window.locator(`[data-gallery-item='true'][data-asset-id='${ids[1]}']`).click();
      await window.keyboard.press("Space");
      await expect(window.locator("[data-layer='lightbox']")).toBeVisible();
      if (!(await window.locator("[data-inspector-variant='lightbox']").count())) await window.keyboard.press("i");
      await inspector("lightbox").click();
      await expect(inspector("lightbox")).toBeDisabled();
    };

    // Both photos' originals are gone, and the file picked for each is another photo's: main
    // holds what the check says of it until checked(). The files are other ones in each test:
    // a photo linked to a file keeps its fingerprint, once the app has read it again, and the
    // same picture made anew would be taken for it without a question.
    test.beforeEach(async () => {
      round += 1;
      const sharp = require("sharp");
      dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-relink-two-")));
      const second = await window.evaluate(async (first) => {
        const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
        return rows.find((row) => row.asset_id !== first && /\.jpg$/i.test(row.image_path)).asset_id;
      }, assetId);
      ids = [assetId, second];
      picked = {};
      for (const [at, id] of ids.entries()) {
        const gone = path.join(dir, `gone-${at}.jpg`);
        await sharp({ create: { width: 60, height: 40 + at, channels: 3, background: "#a63" } }).jpeg().toFile(gone);
        const linked = await window.evaluate((options) => window.mediaWorkspace.relinkAsset(options), { assetId: id, newPath: gone, force: true });
        expect(linked.status).toBe("relinked");
        fs.rmSync(gone);
        picked[id] = path.join(dir, `picked-${at}.jpg`);
        await sharp({ create: { width: 64 + round, height: 48 + at, channels: 3, background: "#36a" } }).jpeg().toFile(picked[id]);
      }
      await window.evaluate(async () => { await window.mediaWorkspace.verifyAssets(); await window.__afterframeTest.refresh(); });
      await app.evaluate(({ ipcMain }, files) => {
        const channel = "workspace:relink-asset";
        globalThis.ownRelink ??= ipcMain._invokeHandlers.get(channel);
        globalThis.checks = {};
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (event, options) => {
          if (options.newPath) return globalThis.ownRelink(event, options);
          const answer = await globalThis.ownRelink(event, { ...options, newPath: files[options.assetId] });
          await new Promise((resolve) => { globalThis.checks[options.assetId] = resolve; });
          return answer;
        });
      }, picked);
    });

    test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test("the second is asked about once the first is answered, and each gets the file picked for it", async () => {
      const before = await pathOf(ids[1]);
      await pressBoth();
      await checked(ids[0]);
      await expect(question()).toBeVisible();
      await checked(ids[1]);
      await question().getByRole("button", { name: "Relink", exact: true }).click();
      await expect.poll(() => pathOf(ids[0])).toBe(picked[ids[0]]);
      expect(await pathOf(ids[1])).toBe(before);
      await expect(question()).toBeVisible();
      await question().getByRole("button", { name: "Relink", exact: true }).click();
      await expect.poll(() => pathOf(ids[1])).toBe(picked[ids[1]]);
      await expect(question()).toHaveCount(0);
      await window.keyboard.press("Escape");
      await expect(window.locator("[data-layer='lightbox']")).toHaveCount(0);
    });

    test("neither is asked about any more once another library is opened", async () => {
      const before = [await pathOf(ids[0]), await pathOf(ids[1])];
      const bothAgain = async () => {
        await expect(question()).toHaveCount(0);
        await expect(inspector("panel")).toBeEnabled();
        await expect(inspector("lightbox")).toBeEnabled();
      };
      // One is open, one waits.
      await pressBoth();
      await checked(ids[0]);
      await checked(ids[1]);
      await expect(question()).toBeVisible();
      await choose("catalog:recent:/Other.afcatalog");
      await opening();
      await bothAgain();
      await finishOpen();
      await bothAgain();
      await window.keyboard.press("Escape");
      await expect(window.locator("[data-layer='lightbox']")).toHaveCount(0);

      // Both checks are still on their way.
      await pressBoth();
      await choose("catalog:recent:/Other.afcatalog");
      await opening();
      await checked(ids[0]);
      await checked(ids[1]);
      await bothAgain();
      await finishOpen();
      await bothAgain();
      expect([await pathOf(ids[0]), await pathOf(ids[1])]).toEqual(before);
    });
  });
});
