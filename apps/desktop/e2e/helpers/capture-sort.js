// The same four photos on both bridges: the desktop fixture's Rated view
// and a browser import. The two gradients have no date. They move together
// when the order changes, keeping their name order in either direction.
const { expect } = require("@playwright/test");

async function exerciseCaptureSort(page) {
  const photos = page.locator('[data-gallery-item="true"] img');
  await expect(photos).toHaveCount(4, { timeout: 15_000 });
  const toolbar = page.locator(".app-toolbar");
  for (const [label, expected] of [
    ["Captured ↑", ["001-red", "002-orange", "B0016108", "0Y1A6707-9"]],
    ["Captured ↓", ["0Y1A6707-9", "B0016108", "001-red", "002-orange"]],
  ]) {
    await toolbar.getByRole("button", { name: /^(Imported|Captured|Name|Rating)/ }).click();
    await toolbar.getByRole("button", { name: label, exact: true }).click();
    await expect.poll(() => photos.evaluateAll((images) => images.map((img) => img.alt))).toEqual(expected);
  }
}

module.exports = { exerciseCaptureSort };
