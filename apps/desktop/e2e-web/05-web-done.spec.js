// The crop tool's Done on the web: the photo stays whole, the Text tool shows what
// the crop leaves of it, as sharp as the photo is (in dev mode, so under
// StrictMode), and the download is that.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

// Large enough for the sharp raster over the 2200 px preview; its sides are whole
// pixels in both. A square of its middle, red and blue, green on either side.
const SIZE = { width: 3600, height: 1800 };

async function dropPhoto(page, name) {
  await page.evaluate(async ({ name, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    for (const [x, w, color] of [[0, 900, "#00a000"], [900, 900, "#c00000"], [1800, 900, "#0000c0"], [2700, 900, "#00a000"]]) {
      context.fillStyle = color;
      context.fillRect(x, 0, w, height);
    }
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], `${name}.jpg`, { type: "image/jpeg" }));
    const empty = Array.from(document.querySelectorAll("div")).find((d) => d.textContent === "No assets in this view");
    const target = empty?.parentElement || document.querySelector('img[alt="AfterFrame"]')?.closest("section");
    if (!target) throw new Error("no gallery drop target");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { name, ...SIZE });
}

test("Done shows the crop in the Text tool, sharp, and the download is the crop", async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await dropPhoto(page, "columns");
  const card = page.locator('img[alt="columns"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await page.keyboard.press("e");
  await expect(page.getByText("Crop 3600 × 1800")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  await expect(page.getByText("Crop 1800 × 1800")).toBeVisible();

  await page.getByTestId("crop-done").click();
  await expect(page.getByTitle("Add text layer", { exact: true })).toBeVisible();
  await expect(page.getByText("Edited", { exact: true })).toBeVisible();
  const content = page.locator("[data-editor-photo-pan-hotspot='true']");
  const { width, height } = await content.boundingBox();
  expect(width / height).toBeCloseTo(1, 2);
  // The sharp raster is what the stage shows (getState's planTier: the canvas it was
  // shown on goes, R4).
  await expect.poll(() => page.evaluate(() => window.__afterframeTest.getState().planTier), { timeout: 15_000 }).toBe("roi");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^columns.*\.jpg$/);
  const { data, info } = await sharp(await (await download).path()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1800, 1800]);
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [...data.subarray(i, i + 3)];
  };
  for (const [fx, r, b] of [[0.01, 192, 0], [0.45, 192, 0], [0.55, 0, 192], [0.99, 0, 192]]) {
    const pixel = at(fx, 0.5);
    expect(Math.max(Math.abs(pixel[0] - r), pixel[1], Math.abs(pixel[2] - b)), `${fx}: ${pixel}`).toBeLessThan(24);
  }
});
