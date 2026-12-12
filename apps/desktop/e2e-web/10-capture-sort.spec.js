// A browser import sorted by capture time follows the desktop gallery's
// order, including where photos without EXIF go (#524 F3).
const path = require("node:path");
const { test } = require("@playwright/test");
const { exerciseCaptureSort } = require("../e2e/helpers/capture-sort");

test("Captured orders dated and undated photos as on desktop", async ({ page }) => {
  await page.goto("/web.html?lang=en");
  // Drop local files even on the built page, where Vite doesn't serve fixtures.
  const input = await page.evaluateHandle(() => Object.assign(document.createElement("input"), { type: "file", multiple: true }));
  await input.setInputFiles([
    "test-images/002-orange.jpg", "real-images/0Y1A6707-9.jpg",
    "test-images/001-red.jpg", "real-images/B0016108.jpg",
  ].map((file) => path.join(__dirname, "../e2e/fixtures", file)));
  const dataTransfer = await input.evaluateHandle((element) => {
    const transfer = new DataTransfer();
    for (const file of element.files) transfer.items.add(file);
    return transfer;
  });
  const welcome = page.getByRole("button", { name: "Browse Sample Library" });
  for (const type of ["dragenter", "dragover", "drop"]) await welcome.dispatchEvent(type, { dataTransfer });
  await exerciseCaptureSort(page);
});
