const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test("browsing while a colour pass runs leaves it able to finish on its own", async () => {
  const { app, window, userDataDir } = await launchApp({ testName: "analysis-browsing" });
  try {
    const card = galleryCards(window).first();
    await expect(card).toBeVisible({ timeout: 15000 });
    const job = await window.evaluate(() => window.mediaWorkspace.startColorAnalysis({ force: true }));
    expect(job.jobId).toBeTruthy();
    await card.dblclick();
    const preview = window.locator("[data-lightbox-layer=preview]");
    await expect(preview).toBeVisible();
    const src = await preview.getAttribute("src");
    await window.keyboard.press("ArrowRight");
    await expect(preview).not.toHaveAttribute("src", src);
    await expect(preview).toBeVisible();
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getColorsStatus()), { timeout: 20000 })
      .toMatchObject({ jobId: job.jobId, status: "succeeded", running: false });
  } finally {
    await closeApp(app, userDataDir);
  }
});
