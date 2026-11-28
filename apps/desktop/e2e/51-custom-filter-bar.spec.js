// The user chooses which facets sit on the filter bar. A hidden facet that
// is filtering still shows; one with nothing to offer in the view is off the
// bar however it is ticked, and Add filter says so; the choice survives a
// relaunch.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, collectCoverage, galleryCards } = require("./helpers/app");

let ctx;
const bar = () => ctx.window.locator("[data-filter-bar]");
const chip = (name) => bar().getByRole("button", { name, exact: true });
const slot = (id) => ctx.window.locator(`[data-facet-slot="${id}"]`);
const openChooser = () => bar().getByRole("button", { name: "Add filter", exact: true }).click();

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "custom-filter-bar" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await ctx.window.getByRole("button", { name: "Filters" }).click();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("untick a facet and it leaves the bar; tick it back", async () => {
  await expect(chip("Camera")).toBeVisible();
  await expect(chip("Format")).toBeVisible();
  await openChooser();
  await expect(slot("camera")).toHaveAttribute("aria-checked", "true");
  await slot("camera").click();
  await slot("extension").click();
  await ctx.window.keyboard.press("Escape");
  await expect(chip("Camera")).toHaveCount(0);
  await expect(chip("Format")).toHaveCount(0);
  await expect(chip("Lens")).toBeVisible();

  await openChooser();
  await slot("camera").click();
  await ctx.window.keyboard.press("Escape");
  await expect(chip("Camera")).toBeVisible();
  await expect(chip("Format")).toHaveCount(0);
});

test("a ticked facet with nothing to offer here is marked None here under Add filter", async () => {
  // Nothing in the sample library is missing from disk: Missing files is
  // ticked but not on the bar, and its row says why.
  await expect(chip("Missing files")).toHaveCount(0);
  await openChooser();
  await expect(slot("missing")).toHaveAttribute("aria-checked", "true");
  await expect(slot("missing")).toHaveAttribute("data-unavailable", "true");
  await expect(slot("missing")).toContainText("None here");
  await expect(slot("missing")).toHaveAttribute("title", "No files are missing");
  // A facet that is on the bar is not marked.
  await expect(slot("lens")).not.toHaveAttribute("data-unavailable", "true");
  await expect(slot("lens")).not.toContainText("None here");
  await ctx.window.keyboard.press("Escape");
});

test("a hidden facet that is filtering shows anyway", async () => {
  const tool = async (name, args) => JSON.parse((await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  await tool("manage_collections", { action: "create", name: "JPEGs", rules: { extension: "jpg" } });
  const row = ctx.window.locator("[data-smart-collection]").filter({ hasText: "JPEGs" });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  // The rule is on the bar although Format is unticked (as saved: "jpg").
  const rule = bar().getByRole("button", { name: /^jpg$/i });
  await expect(rule).toBeVisible();
  await bar().getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(rule).toHaveCount(0);
  await expect(chip("Format")).toHaveCount(0);
});

test("a range rule over photos all at one value stays on the bar; without a rule ISO is None here", async () => {
  const tool = async (name, args) => JSON.parse((await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  // The sample library has one photo from the 6D, at ISO 3200.
  await tool("manage_collections", { action: "create", name: "6D high ISO", rules: { camera: "Canon EOS 6D", iso_min: 1600 } });
  const row = ctx.window.locator("[data-smart-collection]").filter({ hasText: "6D high ISO" });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  // ISO has no range to slide over here, but the rule narrows the grid: it stays.
  const isoRule = bar().getByRole("button", { name: /^ISO 1600/ });
  await expect(isoRule).toBeVisible();
  await isoRule.click();
  // One photo, one ISO: nothing to slide, only Reset.
  const panel = ctx.window.locator("[data-popover-panel]");
  await expect(panel.getByRole("button", { name: "Reset", exact: true })).toBeVisible();
  await expect(panel.getByRole("slider")).toHaveCount(0);
  await ctx.window.keyboard.press("Escape");
  await bar().getByRole("button", { name: "Cancel", exact: true }).click();

  // In the collection, with no ISO refinement, ISO is off the bar and says why.
  await row.click();
  await expect(galleryCards(ctx.window)).toHaveCount(1, { timeout: 15_000 });
  await expect(bar().getByRole("button", { name: /^ISO/ })).toHaveCount(0);
  await openChooser();
  await expect(slot("iso")).toHaveAttribute("data-unavailable", "true");
  await expect(slot("iso")).toHaveAttribute("title", "Nothing to pick from the photos here");
  await ctx.window.keyboard.press("Escape");
  await ctx.window.getByRole("button", { name: /^All Assets/ }).first().click();
});

test("the choice survives a relaunch", async () => {
  await collectCoverage(ctx.app); // the restart path bypasses closeApp
  await ctx.app.close();
  ctx = { ...ctx, ...(await launchApp({ testName: "custom-filter-bar", reuseUserDataDir: ctx.userDataDir, keepCatalog: true })) };
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await ctx.window.getByRole("button", { name: "Filters" }).click();
  await expect(chip("Camera")).toBeVisible();
  await expect(chip("Format")).toHaveCount(0);
});
