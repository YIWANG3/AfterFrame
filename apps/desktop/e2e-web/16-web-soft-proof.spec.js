// The lightbox's soft proof where there is no sidecar to read a printer's
// profile with: the preset papers, and nothing of profiles.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

async function pixels(page) {
  const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => [...data.subarray((Math.floor(info.height * y) * info.width + Math.floor(info.width * x)) * 3).subarray(0, 3)];
  return { photo: at(0.5, 0.45), paper: at(0.01, 0.45) };
}

test("the preset papers are there, and no profiles", async ({ page }) => {
  await page.goto("/web.html?lang=en");
  await page.getByRole("button", { name: "Browse Sample Library" }).click({ timeout: 30_000 });
  await page.locator('[data-gallery-item="true"][data-asset-type="image"]').first().dblclick({ timeout: 30_000 });
  await expect(page.locator("[data-lightbox-layer='preview']")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+p");
  await expect(page.locator("[data-proof-paper]")).toHaveText("Glossy");
  await expect.poll(async () => (({ paper }) => paper[2] > paper[0] && paper[0] > 230 && paper[0] < 250)(await pixels(page))).toBe(true);
  const glossy = await pixels(page);

  await page.locator("[data-proof-paper]").click();
  await expect(page.locator("[data-proof-item]")).toHaveText(["No Simulation", "Glossy", "Matte", "Fine Art"]);
  await page.locator("[data-proof-item='fineArt']").click();
  await expect.poll(async () => (({ paper }) => paper[0] > paper[2])(await pixels(page))).toBe(true);
  await expect.poll(async () => (await pixels(page)).photo).not.toEqual(glossy.photo);
  await expect(page.locator("[data-proof-warning]")).toHaveAttribute("aria-disabled", "true");
});
