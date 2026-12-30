// The sidebar is the user's to arrange (docs/collections-and-folders-design.md):
// any entry but All Assets hides from its right-click menu, a section from
// its "⋯" too, and Settings › General › Sidebar shows them again. Each of the
// three sections has a search and a ⋯ beside its heading, collections and
// folders a + as well (a smart collection is saved from the filter bar), and
// "Open in Manager" lands on that section's tab of the manager page, where
// Smart Collections, Collections and Folders are three tabs.
// One app launch, on the seeded catalog; the tests build on each other.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.describe("customizing the sidebar", () => {
  test.describe.configure({ mode: "serial" });
  let ctx;
  const w = () => ctx.window;
  const nav = () => w().locator("aside nav").first();
  const entryMenu = () => w().getByTestId("sidebar-entry-menu");
  const moreMenu = () => w().locator("[data-section-more-menu]");

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "sidebar-customize" });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await expect(w().locator("[data-disk-folders] [data-disk-folder]").first()).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("an entry hides from its right-click menu, a section from its ⋯, and both stay hidden", async () => {
    await nav().getByRole("button", { name: "Discover", exact: true }).click({ button: "right" });
    await entryMenu().locator("[data-menu-item='hide']").click();
    await expect(nav().getByRole("button", { name: "Discover", exact: true })).toHaveCount(0);

    await w().getByTestId("sidebar-more-folders").click();
    await moreMenu().locator("[data-menu-item='hide']").click();
    await expect(w().locator("[data-disk-folders]")).toHaveCount(0);

    // All Assets has no menu: it can't be hidden.
    await nav().getByRole("button", { name: /^All Assets/ }).click({ button: "right" });
    await expect(entryMenu()).toHaveCount(0);

    await w().reload();
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await expect(nav().getByRole("button", { name: "Discover", exact: true })).toHaveCount(0);
    await expect(w().locator("[data-disk-folders]")).toHaveCount(0);
  });

  test("Customize Sidebar… opens Settings, where the switches show them again", async () => {
    await nav().getByRole("button", { name: "Tags", exact: true }).click({ button: "right" });
    await entryMenu().locator("[data-menu-item='customize']").click();
    const settings = w().getByTestId("sidebar-settings");
    await expect(settings).toBeVisible({ timeout: 10_000 });
    await expect(settings.locator("[data-sidebar-entry='all']")).toHaveCount(0);
    await expect(settings.locator("[data-sidebar-entry='discover'] [role='switch']")).toHaveAttribute("aria-checked", "false");
    await settings.locator("[data-sidebar-entry='discover'] [role='switch']").click();
    await settings.locator("[data-sidebar-entry='diskFolders'] [role='switch']").click();
    await expect(settings.locator("[data-sidebar-entry='diskFolders'] [role='switch']")).toHaveAttribute("aria-checked", "true");
    await w().keyboard.press("Escape");
    await expect(nav().getByRole("button", { name: "Discover", exact: true })).toBeVisible();
    await expect(w().locator("[data-disk-folders]")).toBeVisible();
  });

  test("the Folders section searches its tree", async () => {
    await w().locator("[data-sidebar-section-toggle='diskFolders']").locator("..").getByRole("button", { name: "Search folders" }).click();
    await w().getByTestId("disk-folder-search").fill("real");
    await expect(w().locator("[data-disk-folder]").filter({ hasText: "real-images" })).toBeVisible();
    await expect(w().locator("[data-disk-folder]").filter({ hasText: "test-images" })).toHaveCount(0);
    await w().getByTestId("disk-folder-search").press("Escape");
    await expect(w().getByTestId("disk-folder-search")).toHaveCount(0);
  });

  test("the three sections open the same search field", async () => {
    const fields = [["smart", "smart-collection-search"], ["folders", "collection-search"], ["diskFolders", "disk-folder-search"]];
    const looks = [];
    for (const [section, testId] of fields) {
      await w().locator(`[data-sidebar-section-toggle='${section}']`).locator("..").getByRole("button", { name: /^Search / }).click();
      const field = w().getByTestId(testId);
      await expect(field).toBeFocused();
      looks.push(await field.evaluate((input) => {
        const box = input.parentElement;
        const { backgroundColor, borderTopWidth, borderRadius, boxShadow } = getComputedStyle(box);
        const { width, height } = box.getBoundingClientRect();
        return { backgroundColor, borderTopWidth, borderRadius, boxShadow, width, height, placeholder: getComputedStyle(input, "::placeholder").color };
      }));
      await field.press("Escape");
      await expect(field).toHaveCount(0);
    }
    expect(looks[0].backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(looks[1]).toEqual(looks[0]);
    expect(looks[2]).toEqual(looks[0]);
  });

  test("a section's magnifier is lit only while its field is on screen: folding ends the search", async () => {
    const fields = [["smart", "smart-collection-search"], ["folders", "collection-search"], ["diskFolders", "disk-folder-search"]];
    for (const [section, testId] of fields) {
      const heading = w().locator(`[data-sidebar-section-toggle='${section}']`);
      const button = heading.locator("..").getByRole("button", { name: /^Search / });
      const field = w().getByTestId(testId);
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await field.fill("zzz");

      await heading.click();
      await expect(heading).toHaveAttribute("aria-expanded", "false");
      await expect(field).toHaveCount(0);
      await expect(button).toHaveAttribute("aria-pressed", "false");

      // One click searches again, from the start, and unfolds the section.
      await button.click();
      await expect(heading).toHaveAttribute("aria-expanded", "true");
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("");
      await button.click();
      await expect(field).toHaveCount(0);
      await expect(button).toHaveAttribute("aria-pressed", "false");
    }
  });

  test("the smart section has no +; the manager's button starts one in the filter bar", async () => {
    await expect(w().locator("[data-smart-collections]").getByRole("button", { name: "New smart collection" })).toHaveCount(0);
    await w().getByTestId("sidebar-more-smart").click();
    await moreMenu().locator("[data-menu-item='manage']").click();
    await w().getByTestId("manager-empty").getByRole("button", { name: "New smart collection" }).click();
    await expect(w().locator("[data-filter-bar]")).toBeVisible();
    await expect(w().getByText("Set the conditions in the filter bar, then choose Save as smart collection.")).toBeVisible();
  });

  test("Open in Manager lands on that section's tab; the tabs switch between the three", async () => {
    await w().getByTestId("sidebar-more-folders").click();
    await moreMenu().locator("[data-menu-item='manage']").click();
    await expect(w().getByTestId("manager-tab-folders")).toHaveAttribute("aria-selected", "true");
    const realImages = w().locator("[data-manager-folder]").filter({ hasText: "real-images" });
    await expect(realImages).toBeVisible({ timeout: 10_000 });
    // Where it sits in the tree, not its whole path.
    await expect(realImages.locator("[data-folder-location]")).toHaveText("fixtures");

    await w().getByTestId("manager-tab-smart").click();
    await expect(w().locator("[data-manager-page='smart']")).toBeVisible();
    await expect(w().getByTestId("manager-empty")).toContainText("No smart collections yet");
    await expect(w().getByTestId("manager-empty").getByRole("button", { name: "New smart collection" })).toBeVisible();

    await w().getByTestId("manager-tab-collections").click();
    await expect(w().getByTestId("folders-new")).toBeVisible();

    // A double click opens a folder card's folder in the gallery (a click
    // selects it, as on the collections tab: e2e/116-folders-manager).
    await w().getByTestId("manager-tab-folders").click();
    await realImages.dblclick();
    await expect(w().locator(".app-toolbar")).toContainText("real-images");
    await expect(galleryCards(w())).toHaveCount(3, { timeout: 15_000 });
  });
});
