// "The last 7 days" start at the visitor's own day, not at the one it is in UTC: in the evening
// west of Greenwich, and early in the morning east of it, the two are a day apart.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

// At that moment it is June 9, 8 pm, in California, and June 10, 1 am, in Shanghai.
const CASES = [
  { zone: "America/Los_Angeles", now: "2026-06-10T03:00:00Z", first: "2026-06-02", before: "2026-06-01" },
  { zone: "Asia/Shanghai", now: "2026-06-09T17:00:00Z", first: "2026-06-03", before: "2026-06-02" },
];

for (const { zone, now, first, before } of CASES) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone });

    test("the last days are counted back from the day it is here", async ({ page }) => {
      await page.clock.setFixedTime(new Date(now));
      await page.goto("/web.html?lang=en");
      const files = await Promise.all([first, before].map(async (day) => ({
        name: `${day}.jpg`, mimeType: "image/jpeg",
        buffer: await sharp({ create: { width: 600, height: 400, channels: 3, background: "#405568" } })
          .withExif({ IFD2: { DateTimeOriginal: `${day.replaceAll("-", ":")} 12:00:00` } }).jpeg().toBuffer(),
      })));
      const input = await page.evaluateHandle(() => Object.assign(document.createElement("input"), { type: "file", multiple: true }));
      await input.setInputFiles(files);
      const dataTransfer = await input.evaluateHandle((element) => {
        const transfer = new DataTransfer();
        for (const file of element.files) transfer.items.add(file);
        return transfer;
      });
      const welcome = page.getByRole("button", { name: "Browse Sample Library" });
      for (const event of ["dragenter", "dragover", "drop"]) await welcome.dispatchEvent(event, { dataTransfer });
      const cards = page.locator('[data-gallery-item="true"]');
      await expect(cards).toHaveCount(2, { timeout: 15_000 });

      await page.getByRole("button", { name: "Filters" }).click();
      await page.locator('[data-facet-chip="date"] button').click();
      await page.locator("[data-filter-within-days] button").filter({ hasText: /^7d$/ }).click();
      await expect(cards).toHaveCount(1);
      await expect(cards.locator(`img[alt="${first}"]`).first()).toBeVisible();
    });
  });
}
