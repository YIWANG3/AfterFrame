// Every icon has one look, wherever it is: 16 or 12 px square, a 1px line at that size, and a
// wash of its own colour in the shapes that are closed (index.css; icons.test.jsx reads the
// sources). Here it is what the window really draws: a button too narrow for its icon used to
// squeeze it (the toolbar's Map was 12 wide and 14 high).
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, openEditorOn, insertText, closeEditor } = require("./helpers/app");

let ctx, window;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "icons" });
  ({ window } = ctx);
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});
test.afterAll(async () => { await closeApp(ctx.app, ctx.userDataDir); });

// The icons on screen that don't have the look. A few are smaller on purpose: a check mark in
// its box, the marks at the end of a layer's row, the plus of the add bar, a key's sign. The
// design panel's button is the developer's.
const odd = () => window.evaluate(() => {
  const small = '[role="checkbox"], [data-layer-row], [data-testid^="insert-"], [data-key-cap]';
  const icons = [...document.querySelectorAll("svg.lucide:not(.lucide-palette)")].filter((icon) => icon.checkVisibility());
  const wrong = icons.flatMap((icon) => {
    const { strokeWidth } = getComputedStyle(icon);
    const [w, h] = [icon.clientWidth, icon.clientHeight];
    const line = w >= 20 || icon.classList.contains("stroke-[1.5]") ? "1.5px" : "1px";
    const sized = w === 16 || w === 12 || w >= 20 || icon.closest(small);
    const scaling = [...icon.children].some((shape) => getComputedStyle(shape).vectorEffect !== "non-scaling-stroke");
    return w === h && sized && strokeWidth === line && !scaling ? [] : [`${icon.getAttribute("class")} ${w}x${h} ${strokeWidth}`];
  });
  return { seen: icons.length > 3, wrong };
});
const alike = async (where) => expect.poll(odd, where).toEqual({ seen: true, wrong: [] });

// How much of its colour each shape of an icon holds: 0 for a line.
const fills = (icon) => icon.evaluate((svg) => [...svg.children].map((shape) => {
  const { fill, fillOpacity } = getComputedStyle(shape);
  return fill === "none" ? 0 : Number(fillOpacity);
}));

test("one size and one line in the library, Settings, the lightbox and the editor", async () => {
  await galleryCards(window).first().click();
  await alike("library");
  await expect(window.getByTestId("map-toggle").locator("svg")).toHaveCSS("width", "16px");

  await window.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(window.locator("[data-filter-bar]")).toBeVisible();
  await alike("filter bar");

  await galleryCards(window).first().click({ button: "right" });
  await expect(window.getByText("Edit…", { exact: true })).toBeVisible();
  await alike("photo's menu");
  await window.keyboard.press("Escape");

  await window.keyboard.press("ControlOrMeta+,");
  const tabs = window.locator("[data-settings-overlay] nav button");
  await expect(tabs.first()).toBeVisible();
  for (let i = 0; i < await tabs.count(); i++) {
    await tabs.nth(i).click();
    await alike(`Settings, ${await tabs.nth(i).textContent()}`);
  }
  await window.keyboard.press("Escape");
  await expect(window.locator("[data-settings-overlay]")).toHaveCount(0);

  await galleryCards(window).first().dblclick();
  await expect(window.locator("[data-lightbox-control]").first()).toBeAttached();
  await alike("lightbox");
  await window.keyboard.press("Escape");
  await expect(window.locator("[data-lightbox-control]")).toHaveCount(0);

  const [item] = await window.evaluate(async () => {
    const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 1 });
    return Array.isArray(rows) ? rows : rows.items;
  });
  await openEditorOn(window, item);
  await alike("editor, Crop");
  await insertText(window);
  await alike("editor, a text");
  await closeEditor(window);
});

test("closed shapes hold a wash, lines stay lines, and a chosen star is full", async () => {
  // All closed; closed but for the pole; pieced together (its first shape is only the wash).
  expect(await fills(window.locator("aside .lucide-folder, aside .lucide-star").first())).toEqual([0.2]);
  expect(await fills(window.locator(".lucide-flag").first())).toEqual([0.2]);
  expect(await fills(window.locator(".lucide-flag-off").first())).toEqual([0.2, 0, 0, 0, 0]);
  expect(await fills(window.locator(".lucide-chevron-down").first())).toEqual([0]);
  expect((await fills(window.locator(".lucide-refresh-cw, .lucide-rotate-cw").first())).every((fill) => fill === 0)).toBe(true);

  const stars = window.getByTestId("inspector-rating").locator("svg");
  await galleryCards(window).first().click();
  await window.keyboard.press("0");
  await expect.poll(() => fills(stars.first())).toEqual([0.2]);
  await window.keyboard.press("3");
  for (const [i, fill] of [1, 1, 1, 0.2, 0.2].entries()) await expect.poll(() => fills(stars.nth(i))).toEqual([fill]);
});
