// Real browser decode should apply the EXIF turn once. Drop two JPEGs
// with identical stored pixels and opposite displayed orientations.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

test("size filters use displayed pixel dimensions in the browser", async ({ page }) => {
  await page.goto("/web.html?lang=en");
  const input = await page.evaluateHandle(() => Object.assign(document.createElement("input"), { type: "file", multiple: true }));
  const source = sharp({ create: { width: 600, height: 400, channels: 3, background: "#405568" } });
  const turned = await source.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await input.setInputFiles([
    { name: "turned.jpg", mimeType: "image/jpeg", buffer: turned },
    { name: "wide.jpg", mimeType: "image/jpeg", buffer: await source.jpeg().toBuffer() },
  ]);
  const dataTransfer = await input.evaluateHandle((element) => {
    const items = new DataTransfer();
    for (const file of element.files) items.items.add(file);
    return items;
  });
  const welcome = page.getByRole("button", { name: "Browse Sample Library" });
  for (const event of ["dragenter", "dragover", "drop"]) await welcome.dispatchEvent(event, { dataTransfer });
  const cards = page.locator('[data-gallery-item="true"]');
  await expect(cards).toHaveCount(2, { timeout: 15_000 });
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  for (const key of ["dimensions", "aspect_ratio", "file_size"]) await page.locator(`[data-facet-slot="${key}"]`).click();
  await page.keyboard.press("Escape");
  const open = (key) => page.locator(`[data-facet-chip="${key}"] button`).click();
  const panel = page.locator("[data-popover-panel]");
  const apply = () => panel.getByRole("button", { name: "Apply" }).click();
  await open("dimensions");
  await panel.getByLabel("Width Max").fill("400");
  await apply();
  await expect(cards).toHaveCount(1);
  await expect(cards.locator('img[alt="turned"]').first()).toBeVisible();
  await open("aspect_ratio");
  await panel.getByRole("button", { name: "2:3", exact: true }).click();
  await apply();
  await expect(cards).toHaveCount(1);
  await open("file_size");
  await panel.getByLabel("Unit").selectOption("B");
  await panel.getByLabel("File size Max").fill(String(turned.length - 1));
  await apply();
  await expect(cards).toHaveCount(0);
  await open("file_size");
  await panel.getByRole("button", { name: "Reset" }).click();
  await expect(cards).toHaveCount(1);
});
