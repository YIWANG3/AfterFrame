// Hiding the sidebar: the photos keep their places and grow into the room it
// leaves, the button moves beside the window's own, and the choice is kept.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const toggle = () => w().getByTestId("sidebar-toggle");
const panes = () => w().locator(".grid[data-sidebar]");
const cards = () => galleryCards(w());
// The sidebar is where it is going, and so are the photos: another layout's
// cards travel to their places too.
const atRest = async () => {
  await expect(panes()).not.toHaveAttribute("data-sliding");
  await expect.poll(() => cards().evaluateAll((all) => all.flatMap((card) => [...card.getAnimations(), ...card.parentElement.getAnimations()]).length)).toBe(0);
};
const paneWidth = () => w().getByTestId("gallery-scroll").evaluate((el) => el.clientWidth);
// The photos row by row, left to right, how many columns they stand in, and
// the width of the first one.
const places = () => cards().evaluateAll((all) => {
  const boxes = all.map((card) => ({ id: card.dataset.assetId, box: card.getBoundingClientRect() }));
  const tops = [...new Set(boxes.map(({ box }) => Math.round(box.top)))].sort((a, b) => a - b);
  const rows = tops.map((top) => boxes.filter(({ box }) => Math.round(box.top) === top)
    .sort((a, b) => a.box.left - b.box.left).map(({ id }) => id));
  return { rows, columns: new Set(boxes.map(({ box }) => Math.round(box.left))).size, width: boxes[0].box.width };
});
// Waterfall has no rows: a photo goes to the shortest column, and which that
// is may change with the width. The columns are what stays.
const arrangement = (mode, { rows, columns }) => (mode === "waterfall" ? columns : rows);

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "hide-sidebar" });
  await expect(cards()).toHaveCount(14, { timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

for (const mode of ["grid", "tiles", "justified", "waterfall"]) {
  test(`${mode}: the photos stay in their places and grow`, async () => {
    // Room for the display modes in the toolbar.
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await w().getByTestId("display-mode-trigger").click();
    await w().getByTestId(`display-mode-${mode}`).click();
    await expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await atRest();
    const before = { ...(await places()), pane: await paneWidth() };
    await toggle().click();
    await expect(toggle()).toHaveAttribute("aria-expanded", "false");
    await atRest();
    await expect.poll(paneWidth).toBeGreaterThan(before.pane + 100);
    const after = await places();
    expect(arrangement(mode, after)).toEqual(arrangement(mode, before));
    expect(after.width).toBeGreaterThan(before.width);
    await toggle().click();
    await expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await atRest();
    await expect.poll(paneWidth).toBe(before.pane);
    const back = await places();
    expect(arrangement(mode, back)).toEqual(arrangement(mode, before));
    expect(back.width).toBeCloseTo(before.width, 0);
  });
}

test("the menu hides it too, the button clears the toolbar's title, and a reload keeps it hidden", async () => {
  await ctx.app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu().items.find((item) => item.label === "View")
      .submenu.items.find((item) => item.label === "Show / Hide Sidebar").click();
  });
  const hidden = async () => {
    await expect(toggle()).toHaveAttribute("aria-label", "Show Sidebar");
    await atRest();
    await expect(w().getByTestId("library-switcher")).not.toBeInViewport();
    const button = await toggle().boundingBox();
    const title = await w().locator(".app-toolbar .truncate").first().boundingBox();
    expect(button.x).toBeGreaterThanOrEqual(0);
    expect(button.x + button.width).toBeLessThanOrEqual(title.x);
  };
  await hidden();
  await w().reload();
  await expect(cards()).toHaveCount(14, { timeout: 30_000 });
  await hidden();
  await toggle().click();
  await expect(w().getByTestId("library-switcher")).toBeInViewport({ ratio: 1 });
});
