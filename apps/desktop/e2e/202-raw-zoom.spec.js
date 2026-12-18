// A small stand-in for a medium-format RAW with a short embedded preview.
// Go through import, on-demand HD, full decode and the lightbox's actual pixels.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait, callTool } = require("./helpers/app");
const { clickLightboxControl } = require("./helpers/lightbox");
const { writeSyntheticDng } = require("./helpers/images");

test("zooming a RAW past its embedded preview reveals full detail at the same position", async () => {
  test.setTimeout(150_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-zoom-"));
  const ctx = await launchApp({ testName: "raw-zoom", lightboxGpu: false });
  const { window, mcpPort, app, userDataDir } = ctx;
  try {
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    await writeSyntheticDng(path.join(dir, "zoom.dng"), { width: 4096, height: 2304 });
    const result = await importAndWait(mcpPort, { image_dirs: [dir] });
    expect(result.status).toBe("succeeded");
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    const { asset_id } = rows.find((row) => path.basename(row.image_path) === "zoom.dng");
    await callTool(mcpPort, "show_in_app", { asset_ids: [asset_id] });
    await window.locator(`[data-gallery-item=true][data-asset-id="${asset_id}"]`).dblclick();

    const viewport = window.locator("[data-lightbox-viewport=true]");
    const hd = viewport.locator("img[src*='previews-hd']");
    const raw = viewport.locator("[data-lightbox-layer=raw] img");
    const toggle = window.getByTestId("lightbox-raw-detail");
    const size = (el) => [el.naturalWidth, el.naturalHeight];
    const transform = (el) => el.style.transform;
    await expect(hd).toBeVisible({ timeout: 45_000 });
    expect(await hd.evaluate(size)).toEqual([2000, 1125]);
    await expect(toggle).toHaveCount(0);
    expect(fs.existsSync(path.join(userDataDir, "raw-edit-cache"))).toBe(false);

    await viewport.dblclick();
    await expect(raw).toBeVisible({ timeout: 45_000 });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(await raw.evaluate(size)).toEqual([4096, 2304]);
    expect(await raw.evaluate(transform)).toBe(await hd.evaluate(transform));
    const before = await raw.evaluate(transform);
    const box = await viewport.boundingBox();
    await window.mouse.move(box.x + 300, box.y + 250);
    await window.mouse.down();
    await window.mouse.move(box.x + 330, box.y + 265);
    await window.mouse.up();
    await expect.poll(() => raw.evaluate(transform)).not.toBe(before);
    expect(await raw.evaluate(transform)).toBe(await hd.evaluate(transform));

    await clickLightboxControl(window, toggle);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(raw).toBeHidden();
    await expect(hd).toBeVisible();
    await clickLightboxControl(window, toggle);
    await expect(raw).toBeVisible();
    await clickLightboxControl(window, window.getByTitle(/reset to fit/i));
    await expect(raw).toHaveCount(0);
    await expect(toggle).toHaveCount(0);
    await expect(hd).toBeVisible();

    // A decode started on this photo may finish after the user zooms out.
    await app.evaluate(({ ipcMain }) => {
      // A deterministic patch keeps this race independent of the test
      // machine's installed camera decoders and whether its cache is warm.
      ipcMain.removeHandler("workspace:raw-zoom-region");
      ipcMain.handle("workspace:raw-zoom-region", () =>
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==");
      const render = ipcMain._invokeHandlers.get("workspace:raw-edit-source");
      ipcMain.removeHandler("workspace:raw-edit-source");
      ipcMain.handle("workspace:raw-edit-source", async (...args) => {
        const result = await render(...args);
        await new Promise((resolve) => { globalThis.finishZoom = resolve; });
        return result;
      });
    });
    await viewport.dblclick();
    await expect(toggle).toHaveText("Developing RAW…");
    await expect.poll(() => app.evaluate(() => !!globalThis.finishZoom)).toBe(true);
    const patch = viewport.locator("[data-lightbox-layer=raw-region]");
    if (process.platform === "darwin") {
      await expect(patch).toBeVisible();
      const box = await viewport.boundingBox();
      const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await window.mouse.move(center.x, center.y);
      await window.mouse.down();
      await window.mouse.move(center.x + 250, center.y, { steps: 5 });
      await window.mouse.up();
      await expect(patch).toBeHidden();
    }
    await viewport.dblclick();
    await expect(toggle).toHaveCount(0);
    await expect(patch).toHaveCount(0);
    await app.evaluate(() => globalThis.finishZoom());

    // If a drive goes away after the HD loaded, never claim it is full detail.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("workspace:raw-edit-source");
      ipcMain.handle("workspace:raw-edit-source", () => null);
    });
    await viewport.dblclick();
    await expect(toggle).toHaveText("Preview");
    await expect(toggle).toBeDisabled();
    await expect(raw).toHaveCount(0);
    await expect(hd).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
