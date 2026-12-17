const { test, expect } = require("@playwright/test");
// Popovers expand from the trigger even when flipped, unless the user reduces motion.
const { launchApp, closeApp, galleryCards, atWindowSize } = require("./helpers/app");

test("toolbar and filter popovers share an entrance anchored on the trigger and respect reduced motion", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "surface-motion" });
  try {
    await w.emulateMedia({ reducedMotion: "no-preference" });
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15000 });
    // The Layout button is deliberately hidden when the toolbar is 640px or
    // narrower. Give it room, then check filters at the original window size.
    const duration = await atWindowSize({ app, window: w }, [1440, 900], async () => {
      await w.getByTestId("display-mode-trigger").click();
      const modes = w.getByTestId("display-mode-waterfall").locator("..");
      await expect(modes).toHaveCSS("animation-name", "popover-in");
      const timing = await modes.evaluate((el) => getComputedStyle(el).animationDuration);
      expect(parseFloat(timing)).toBeGreaterThan(0);
      await w.keyboard.press("Escape");
      await expect(modes).toHaveCount(0);
      return timing;
    });

    await w.getByRole("button", { name: "Filters" }).click();
    const trigger = w.locator("[data-filter-bar]").getByRole("button", { name: "Camera", exact: true });
    const panel = w.locator("[data-popover-panel]");
    await trigger.click();
    await expect(panel).toHaveCSS("animation-name", "popover-in");
    await expect(panel).toHaveCSS("animation-duration", duration);
    const origin = () => panel.evaluate((el) => getComputedStyle(el).transformOrigin.split(" ").map(parseFloat));
    const rect = await trigger.boundingBox();
    const [x, y] = await origin();
    expect(Math.abs(x - rect.width / 2)).toBeLessThan(1);
    expect(y).toBe(0);
    await w.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);

    // A chip low in the window opens its list above the trigger.
    await trigger.evaluate((el) => Object.assign(el.style, { position: "fixed", bottom: "12px", left: "40%" }));
    await trigger.evaluate((el) => el.click());
    await expect(panel).toBeVisible();
    const height = await panel.evaluate((el) => el.offsetHeight);
    expect(Math.abs((await origin())[1] - height)).toBeLessThan(1);
    await w.keyboard.press("Escape");
    await trigger.evaluate((el) => el.removeAttribute("style"));
    await w.emulateMedia({ reducedMotion: "reduce" });
    await trigger.click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("animation-name", "none");
    await expect(panel).toHaveCSS("scale", "none");
    await w.keyboard.press("Escape");
    await galleryCards(w).first().click({ button: "right" });
    await expect(w.getByTestId("gallery-context-menu")).toHaveCSS("animation-name", "none");
  } finally {
    await closeApp(app, userDataDir);
  }
});
