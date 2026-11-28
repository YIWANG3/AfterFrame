// The user chooses which facets sit on the filter bar, and in what order.
// Out of the box it shows eight; Add filter lists every facet in five groups,
// ticking one adds it at the end of the bar, and the chips can be dragged to
// reorder. A ticked facet stays on the bar even when the view offers it
// nothing (Add filter marks it None here and its panel says why); a facet
// that is filtering shows whether ticked or not, first in the row. The
// choice and the order survive a relaunch.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, collectCoverage, galleryCards, lacks } = require("./helpers/app");

// One app across the file: each test starts from where the last one left the bar.
test.describe.configure({ mode: "serial" });

let ctx;
const bar = () => ctx.window.locator("[data-filter-bar]");
const chip = (name) => bar().getByRole("button", { name, exact: true });
const slot = (id) => ctx.window.locator(`[data-facet-slot="${id}"]`);
const openChooser = () => bar().getByRole("button", { name: "Add filter", exact: true }).click();
const chipOrder = () => bar().locator("[data-facet-chip]").evaluateAll((els) => els.map((el) => el.dataset.facetChip));
// Person or pet needs people recognition, which is macOS-only for now: on
// Windows the default is the other seven.
const withPeople = (ids) => (lacks("people") ? ids.filter((id) => id !== "person_group") : ids);
const tool = async (name, args) => JSON.parse((await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args })).content[0].text);

// Drag one chip and drop it on the left half of another (it lands before it).
async function dragChip(id, beforeId) {
  const from = await bar().locator(`[data-facet-chip="${id}"]`).boundingBox();
  const to = await bar().locator(`[data-facet-chip="${beforeId}"]`).boundingBox();
  const y = from.y + from.height / 2;
  await ctx.window.mouse.move(from.x + 6, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + 20, y, { steps: 4 });
  await ctx.window.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 12 });
  await ctx.window.mouse.up();
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "custom-filter-bar" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await ctx.window.getByRole("button", { name: "Filters" }).click();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("out of the box the bar shows eight facets, and Add filter lists all of them in five groups", async () => {
  await expect.poll(chipOrder).toEqual(withPeople(["rating", "flag", "tag", "date", "camera", "lens", "extension", "person_group"]));
  await openChooser();
  const groups = ctx.window.locator("[data-facet-group]");
  await expect(groups).toHaveCount(5);
  expect(await groups.evaluateAll((els) => els.map((el) => el.dataset.facetGroup))).toEqual(["organize", "capture", "content", "place", "library"]);
  await expect(ctx.window.locator("[data-facet-group='library'] [data-facet-slot]")).toHaveCount(4);
  await expect(ctx.window.locator("[data-facet-group='library'] [data-facet-slot='location_source']")).toBeVisible();
  await expect(slot("camera")).toHaveAttribute("aria-checked", "true");
  await expect(slot("iso")).toHaveAttribute("aria-checked", "false");
  await ctx.window.keyboard.press("Escape");
});

test("untick a facet and it leaves the bar; tick it back and it comes back at the end", async () => {
  await expect(chip("Camera")).toBeVisible();
  await expect(chip("Format")).toBeVisible();
  await openChooser();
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
  expect((await chipOrder()).at(-1)).toBe("camera");
});

test("drag a chip along the bar to reorder it; a short press still opens it", async () => {
  await dragChip("camera", "rating");
  await expect.poll(chipOrder).toEqual(withPeople(["camera", "rating", "flag", "tag", "date", "lens", "person_group"]));
  // The drop is not a click: no panel opened.
  await expect(ctx.window.locator("[data-popover-panel]")).toHaveCount(0);
  await chip("Camera").click();
  await expect(ctx.window.locator("[data-popover-panel]")).toContainText("Any Camera");
  await ctx.window.keyboard.press("Escape");
});

test("a ticked facet with nothing to offer here stays on the bar; Add filter marks it None here and its panel says why", async () => {
  // Nothing in the sample library is missing from disk, and nothing has a paired RAW.
  await openChooser();
  await expect(slot("missing")).toHaveAttribute("aria-checked", "false");
  await expect(slot("missing")).toHaveAttribute("data-unavailable", "true");
  await expect(slot("missing")).toContainText("None here");
  await expect(slot("missing")).toHaveAttribute("title", "No files are missing");
  await expect(slot("lens")).not.toHaveAttribute("data-unavailable", "true");
  await slot("missing").click();
  await slot("has_raw").click();
  await ctx.window.keyboard.press("Escape");

  await expect(chip("Missing files")).toHaveAttribute("aria-pressed", "false");
  await chip("Paired RAW").click();
  await expect(ctx.window.locator("[data-popover-panel] [data-facet-empty]")).toHaveText("No photo here has a paired RAW");
  await ctx.window.keyboard.press("Escape");

  await openChooser();
  await slot("missing").click();
  await slot("has_raw").click();
  await ctx.window.keyboard.press("Escape");
  await expect(chip("Missing files")).toHaveCount(0);
  await expect(chip("Paired RAW")).toHaveCount(0);
});

test("a facet that is filtering shows anyway, first in the row", async () => {
  await tool("manage_collections", { action: "create", name: "JPEGs", rules: { extension: "jpg" } });
  const row = ctx.window.locator("[data-smart-collection]").filter({ hasText: "JPEGs" });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  // The rule is on the bar although Format is unticked (as saved: "jpg").
  const rule = bar().getByRole("button", { name: /^jpg$/i });
  await expect(rule).toBeVisible();
  expect((await chipOrder())[0]).toBe("extension");
  await bar().getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(rule).toHaveCount(0);
  await expect(chip("Format")).toHaveCount(0);
});

test("a range rule over photos all at one value stays on the bar; without a rule ISO is None here", async () => {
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

  // In the collection, with no ISO refinement, ISO is not on the bar and says why.
  await row.click();
  await expect(galleryCards(ctx.window)).toHaveCount(1, { timeout: 15_000 });
  await expect(bar().getByRole("button", { name: /^ISO/ })).toHaveCount(0);
  await openChooser();
  await expect(slot("iso")).toHaveAttribute("data-unavailable", "true");
  await expect(slot("iso")).toHaveAttribute("title", "Photos here share one ISO, or have none recorded");
  await ctx.window.keyboard.press("Escape");
  await ctx.window.getByRole("button", { name: /^All Assets/ }).first().click();
});

test("the choice and the order survive a relaunch", async () => {
  const before = await chipOrder();
  await collectCoverage(ctx.app); // the restart path bypasses closeApp
  await ctx.app.close();
  ctx = { ...ctx, ...(await launchApp({ testName: "custom-filter-bar", reuseUserDataDir: ctx.userDataDir, keepCatalog: true })) };
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await ctx.window.getByRole("button", { name: "Filters" }).click();
  await expect.poll(chipOrder).toEqual(before);
  await expect(chip("Camera")).toBeVisible();
  await expect(chip("Format")).toHaveCount(0);
});
