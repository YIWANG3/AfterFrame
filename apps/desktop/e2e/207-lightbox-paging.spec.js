const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { cloneAssets } = require("./helpers/clone-assets");
const { writeSyntheticDng } = require("./helpers/images");

const preview = "[data-lightbox-layer=preview]";
const detail = "[data-lightbox-layer=detail]";

// Sample at the DOM commit of each step. Polling between keydowns from
// Playwright can take longer than the gap between two deliberate single steps.
async function hold(window, count, release, key = "ArrowRight") {
  return window.evaluate(async ({ count, release, key, preview, detail }) => {
    const samples = [];
    const send = (type) => window.dispatchEvent(new KeyboardEvent(type, {
      key, code: key, repeat: type === "keydown", bubbles: true, cancelable: true,
    }));
    for (let i = 0; i < count; i++) {
      const before = document.querySelector(preview);
      await new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const image = document.querySelector(preview);
          if (image === before) return;
          observer.disconnect();
          samples.push({ name: image?.alt, src: image?.src, detail: !!document.querySelector(detail) });
          resolve();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        send("keydown");
      });
    }
    if (release) send("keyup");
    return samples;
  }, { count, release, key, preview, detail });
}

test("held arrows advance every preview and only mount detail for the landing photo", async () => {
  const stems = Array.from({ length: 9 }, (_, i) => "page-" + i);
  const { app, window, userDataDir } = await launchApp({
    testName: "lightbox-paging", lightboxGpu: false,
    prepareCatalog: (dir) => { cloneAssets(dir, stems); },
  });
  try {
    await window.getByPlaceholder("Search", { exact: true }).fill("page-");
    await expect(galleryCards(window).first()).toHaveAttribute("data-asset-id", /^image_page_/);
    await galleryCards(window).first().dblclick();
    await expect(window.locator(detail)).toBeVisible();
    const original = await window.locator(detail).getAttribute("src");
    await window.keyboard.press("ArrowRight");
    await expect(window.locator(detail)).not.toHaveAttribute("src", original);
    await expect(window.locator(detail)).toBeVisible();
    for (const release of [true, false]) {
      // A lost keyup must not leave the lightbox on the thumbnail.
      const steps = await hold(window, 3, release);
      expect(new Set(steps.map((step) => step.name)).size).toBe(3);
      for (const step of steps) {
        expect(step.src).toMatch(/(\/|%5C)previews(\/|%5C)/i);
        expect(step.detail).toBe(false);
      }
      await expect(window.locator(detail)).toBeVisible();
      expect(decodeURIComponent(await window.locator(detail).getAttribute("src"))).toContain(steps.at(-1).name);
    }
    await window.keyboard.press("Escape");
    await expect(window.locator(preview)).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("skipped RAWs do not queue HD work and the current RAW still gets sharp", async () => {
  test.setTimeout(90_000);
  const { app, window, userDataDir, mcpPort, catalogDir } = await launchApp({
    testName: "lightbox-paging-raw", catalogFixture: "empty", lightboxGpu: false,
  });
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    for (let i = 0; i < 7; i++) {
      await writeSyntheticDng(path.join(dir, "frame-" + i + ".dng"), { width: 2048 + 16 * i });
    }
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await app.evaluate(({ ipcMain }) => {
      const channel = "workspace:ensure-hd-previews";
      const ensure = ipcMain._invokeHandlers.get(channel);
      globalThis.rawRequests = [];
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (event, paths) => {
        globalThis.rawRequests.push(...paths);
        return ensure(event, paths);
      });
    });
    await expect(galleryCards(window)).toHaveCount(7);
    await galleryCards(window).first().dblclick();
    const hd = window.locator("[data-lightbox-viewport] img[src*='previews-hd']");
    await expect(hd).toBeVisible({ timeout: 15_000 });
    const first = await window.locator(preview).getAttribute("alt");
    const steps = await hold(window, 5, true);
    await expect(hd).toBeVisible({ timeout: 15_000 });
    const requested = await app.evaluate(() => globalThis.rawRequests);
    const names = requested.map((file) => path.parse(file).name);
    expect(names).toContain(steps.at(-1).name);
    // The immediate neighbours of either endpoint may be prefetched.
    for (const step of steps.slice(1, -2)) expect(names).not.toContain(step.name);

    // Reopen with HD paths already in the catalog. Even a cached HD must
    // not replace the small preview mid-burst. Check the reverse direction.
    await window.keyboard.press("Escape");
    // One intermediate RAW has no thumbnail. Its HD should still wait
    // until we actually stop there, even though no preview can be shown.
    const missing = steps[2].name;
    expect(missing).toMatch(/^frame-\d$/);
    const db = path.join(catalogDir, "catalog.sqlite3");
    const row = `asset_id IN (SELECT asset_id FROM assets WHERE stem='${missing}')`;
    sqlite(db, `DELETE FROM preview_entries WHERE ${row}`);
    await window.reload();
    await expect(galleryCards(window)).toHaveCount(7);
    await galleryCards(window).nth(5).dblclick();
    await expect(hd).toBeVisible({ timeout: 15_000 });
    const back = await hold(window, 5, true, "ArrowLeft");
    expect(back.map((step) => step.name)).toEqual([steps[3].name, undefined, steps[1].name, steps[0].name, first]);
    for (const step of back.filter((_, i) => i !== 1)) expect(step.src).toMatch(/(\/|%5C)previews(\/|%5C)/i);
    await expect(window.locator(preview)).toHaveAttribute("alt", first);
    await expect(window.locator(detail)).toHaveAttribute("src", /previews-hd/, { timeout: 15_000 });
    await expect(hd).toBeVisible({ timeout: 15_000 });
    await expect(window.locator(preview)).toHaveAttribute("src", back.at(-1).src);
    const since = await app.evaluate(() => globalThis.rawRequests);
    expect(since.map((file) => path.parse(file).name)).not.toContain(missing);
    await hold(window, 3, true);
    await expect(window.locator(preview)).toHaveAttribute("alt", missing, { timeout: 15_000 });
    await expect(hd).toBeVisible({ timeout: 15_000 });
  } finally {
    await closeApp(app, userDataDir);
  }
});
