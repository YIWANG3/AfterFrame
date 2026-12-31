// Node makes globalThis.performance on its first read, from a module that is loaded then. Read
// by a debugger's message or a test's while that module is half loaded, it was undefined until
// the app was quit, and every photo stayed blank: Node's own Response asks it for the time, and
// media:// answers with one. Seen as 207-lightbox-paging failing (CI run 52930040914).

const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.skip(Boolean(process.env.AFTERFRAME_E2E_EXECUTABLE), "a packaged app runs nothing before its own code");

test("the photos are shown, also where performance was read while Node was still loading it", async () => {
  const { app, window, userDataDir } = await launchApp({
    testName: "performance-early", mainPreload: path.join(__dirname, "helpers", "read-performance-early.cjs"),
  });
  try {
    expect(await app.evaluate(() => globalThis.performanceHalfWay), "read half way").toBe("undefined");
    expect(await app.evaluate(() => typeof globalThis.performance)).toBe("object");
    const picture = galleryCards(window).first().locator("img").first();
    await expect.poll(() => picture.evaluate((img) => img.complete && img.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});
