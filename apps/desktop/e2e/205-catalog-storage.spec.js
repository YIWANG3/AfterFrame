const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test("Library calculates storage on demand, separates shared files and refreshes after a change", async () => {
  const { app, window: w, userDataDir, catalogDir } = await launchApp({ testName: "catalog-storage" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15000 });
    const add = (file, mb) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.alloc(mb * 1024 ** 2));
    };
    const extra = path.join(catalogDir, "derived", "storage-test");
    add(extra, 2);
    add(path.join(userDataDir, "raw-edit-cache", "storage-test"), 3);
    add(path.join(userDataDir, "models", "storage-test"), 8);
    await w.keyboard.press("ControlOrMeta+,");
    await w.getByRole("button", { name: "Library", exact: true }).click();
    const section = w.getByTestId("catalog-storage");
    const part = (key) => section.locator(`[data-storage-part="${key}"] dd`);
    await expect(section.getByTestId("catalog-size")).toHaveCount(0);
    await section.getByRole("button", { name: "Calculate size" }).click();
    await expect(part("cache")).toHaveText("3.0 MB");
    await expect(part("models")).toHaveText("8.0 MB");
    // The fixture may also contain a schema migration backup. Account for
    // its bytes and settings instead of assuming this category was empty.
    const initial = await w.evaluate(() => window.mediaWorkspace.catalogStorage());
    expect(initial.catalog.other).toBeGreaterThanOrEqual(2 * 1024 ** 2);
    const mb = (bytes) => (bytes / 1024 ** 2).toFixed(1) + " MB";
    await expect(part("other")).toHaveText(mb(initial.catalog.other));
    await expect(part("database")).not.toHaveText("0 B");
    await expect(part("thumbnails")).not.toHaveText("0 B");
    const total = section.getByTestId("catalog-size");
    const first = await total.textContent();
    const sizes = await section.locator("[data-storage-part] dd").allTextContents();
    const inMB = (label) => parseFloat(label) * ({ B: 1 / 1024 ** 2, KB: 1 / 1024, MB: 1 }[label.split(" ")[1]]);
    const listed = sizes.slice(0, 4).reduce((sum, label) => sum + inMB(label), 0);
    // The four file categories round individually. Shared caches and models
    // must not inflate the displayed catalog total.
    expect(Math.abs(inMB(first) - listed)).toBeLessThan(0.26);
    add(extra, 6);
    await section.getByRole("button", { name: "Refresh" }).click();
    await expect(part("other")).toHaveText(mb(initial.catalog.other + 4 * 1024 ** 2));
    await expect(total).not.toHaveText(first);
    await expect(part("models")).toHaveText("8.0 MB");
  } finally {
    await closeApp(app, userDataDir);
  }
});
