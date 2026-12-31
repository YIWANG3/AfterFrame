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

// One button and one list (ToolbarDropdown.jsx) for the order of every page.
test("the order of the gallery, the Tags page and the manager is picked from the same list", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "order-lists" });
  try {
    await w.emulateMedia({ reducedMotion: "no-preference" });
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15000 });

    // The list opens from its button with the check left of the order in
    // force, and Escape closes it.
    async function check(button, chosen, other) {
      const list = button.locator("xpath=following-sibling::div");
      await button.click();
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(list).toHaveCSS("animation-name", "popover-in");
      const row = list.getByRole("button", { name: chosen, exact: true });
      await expect(list.locator("svg")).toHaveCount(1);
      const mark = await row.locator("svg").boundingBox();
      const words = await row.getByText(chosen, { exact: true }).boundingBox();
      expect(mark.x + mark.width).toBeLessThanOrEqual(words.x);
      await w.keyboard.press("Escape");
      await expect(list).toHaveCount(0);
      await expect(button).toHaveAttribute("aria-expanded", "false");
      if (!other) return;
      await button.click();
      await list.getByRole("button", { name: other, exact: true }).click();
      await expect(list).toHaveCount(0);
      await expect(button).toHaveText(other);
    }

    await atWindowSize({ app, window: w }, [1440, 900], async () => {
      const gallery = w.locator(".toolbar-sort");
      await check(gallery, "Imported ↓", "Rating");
      // A chevron only where the words give no direction.
      await expect(gallery.locator("span svg")).toHaveCount(1);
      await gallery.click();
      await w.getByRole("button", { name: "Imported ↓", exact: true }).click();
      await expect(gallery.locator("span svg")).toHaveCount(0);

      await w.getByTestId("sidebar-tags").click();
      const tags = w.getByTestId("tags-sort");
      await check(tags, "Most used", "Name");
      await expect(tags.locator("svg")).toHaveCount(1);
      const width = (await tags.boundingBox()).width;

      await w.getByTestId("sidebar-more-collections").click();
      await w.getByTestId("sidebar-manage-folders").click();
      const collections = w.getByTestId("folders-sort");
      await check(collections, "Last added to", "Name");
      await expect(collections.locator("svg")).toHaveCount(1);
      expect((await collections.boundingBox()).width).toBe(width);
      await w.getByTestId("manager-tab-folders").click();
      await check(w.getByTestId("manager-sort"), "Name", "Path");
    });
  } finally {
    await closeApp(app, userDataDir);
  }
});
