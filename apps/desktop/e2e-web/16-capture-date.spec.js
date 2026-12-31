// The day a photo was shot is the camera's own, as on the desktop: opened east or west of
// Greenwich, with the camera's zone written in it or without, the date filter finds it under
// the day the Inspector shows.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

const PHOTOS = {
  "day-before": { DateTimeOriginal: "2026:06:01 12:00:00" },
  "early-no-zone": { DateTimeOriginal: "2026:06:02 00:30:00" },
  "early-tokyo": { DateTimeOriginal: "2026:06:02 00:30:00", OffsetTimeOriginal: "+09:00" },
  "late-no-zone": { DateTimeOriginal: "2026:06:02 23:30:00" },
  "late-tokyo": { DateTimeOriginal: "2026:06:02 23:30:00", OffsetTimeOriginal: "+09:00" },
  "day-after": { DateTimeOriginal: "2026:06:03 12:00:00" },
};

for (const zone of ["Asia/Shanghai", "America/Los_Angeles"]) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone });

    test("a photo is found under the day it was shot", async ({ page }) => {
      await page.goto("/web.html?lang=en");
      const files = await Promise.all(Object.entries(PHOTOS).map(async ([name, exif]) => ({
        name: `${name}.jpg`, mimeType: "image/jpeg",
        buffer: await sharp({ create: { width: 600, height: 400, channels: 3, background: "#405568" } }).withExif({ IFD2: exif }).jpeg().toBuffer(),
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
      await expect(cards).toHaveCount(files.length, { timeout: 15_000 });

      await page.getByRole("button", { name: "Filters" }).click();
      await page.locator('[data-facet-chip="date"] button').click();
      const day = page.locator("[data-popover-panel]").getByRole("button", { name: "June 2, 2026", exact: true });
      await day.click();
      await day.click();
      await page.keyboard.press("Escape");
      const shown = () => cards.locator("img").evaluateAll((images) => [...new Set(images.map((img) => img.alt))].sort());
      await expect.poll(shown).toEqual(["early-no-zone", "early-tokyo", "late-no-zone", "late-tokyo"]);

      for (const [name, time] of [["early-tokyo", /^Jun 2, 2026, 12:30\sAM$/], ["late-no-zone", /^Jun 2, 2026, 11:30\sPM$/]]) {
        await cards.filter({ has: page.locator(`img[alt="${name}"]`) }).click();
        await expect(page.getByTestId("inspector-captured")).toHaveText(time);
      }
    });
  });
}
