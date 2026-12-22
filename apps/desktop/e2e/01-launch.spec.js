// Smoke test 1 — App launches cleanly and the main window renders.
// This is the cheapest test: if it passes, we know the renderer build is
// servable and main.js doesn't throw on startup (which is enough to catch
// most refactor breakage).

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.describe("App launch", () => {
  let app, window, userDataDir;
  const errors = [];

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "launch" }));
    window.on("pageerror", (e) => errors.push(e.message));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("title is AfterFrame", async () => {
    const title = await window.title();
    expect(title.toLowerCase()).toContain("afterframe");
  });

  test("no fatal console errors during startup", async () => {
    // Startup is over once the seeded catalog is on screen: the sidecar
    // answered the first browse and the gallery painted it.
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    await expect(window.getByRole("button", { name: /^All Assets/ }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
