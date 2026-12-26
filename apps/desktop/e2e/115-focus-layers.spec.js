// Who a key belongs to while something is open over the app
// (docs/focus-design.md 7.5 A, ui/layers.js). Escape closes the top layer
// and nothing under it; the views below a layer leave its keys alone; Space
// on a button the keyboard focused presses that button instead of running a
// shortcut.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, galleryCards } = require("./helpers/app");

let app, window, userDataDir;
const cards = () => galleryCards(window);
const lightbox = () => window.locator("[data-layer='lightbox']");
const confirmDialog = () => window.locator("[data-layer='confirm']");
const selectedIndex = () => window.evaluate(() => [...document.querySelectorAll("[data-gallery-item='true']")]
  .findIndex((card) => card.getAttribute("data-selected") === "true"));
// What has the focus, named so a failure says: BODY, or the element.
const focused = () => window.evaluate(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return "BODY";
  return `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}"${el.hasAttribute("data-pointer-focus") ? " (pointer)" : ""}`;
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  ({ app, window, userDataDir } = await launchApp({ testName: "focus-layers" }));
  await expect(cards().nth(3)).toBeVisible({ timeout: 15_000 });
});
test.afterAll(async () => { await closeApp(app, userDataDir); });

test("Escape closes a dialog opened in Settings, and Settings only with the next one", async () => {
  await window.keyboard.press("ControlOrMeta+,");
  await expect(window.getByText("Appearance")).toBeVisible({ timeout: 5_000 });
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  await window.getByRole("button", { name: "Add new provider" }).click();
  const provider = window.getByText("New Provider", { exact: true });
  await expect(provider).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(provider).toHaveCount(0);
  await expect(window.getByText("Auto-annotation providers")).toBeVisible();
  // Opened with the mouse, the dialog left no focus on a button behind it.
  expect(await focused()).toBe("BODY");

  // Keys pressed in Settings reach no view below it, and press nothing in it.
  const before = await selectedIndex();
  await window.keyboard.press("ArrowRight");
  await window.keyboard.press("Space");
  expect(await selectedIndex()).toBe(before);
  await expect(lightbox()).toHaveCount(0);
  await expect(provider).toHaveCount(0);
  expect(await focused()).toBe("BODY");

  await window.keyboard.press("Escape");
  await expect(window.getByText("Auto-annotation providers")).toHaveCount(0);
});

test("a context menu keeps the arrows from the grid under it; Escape closes the menu alone", async () => {
  await cards().first().click();
  await expect(cards().first()).toHaveAttribute("data-selected", "true");
  await cards().first().click({ button: "right" });
  await window.getByRole("button", { name: "File Actions", exact: true }).hover();
  const menuItem = window.getByText("Copy File Path", { exact: true });
  await expect(menuItem).toBeVisible();

  await window.keyboard.press("ArrowRight");
  await window.keyboard.press("ArrowDown");
  expect(await selectedIndex()).toBe(0);
  await expect(menuItem).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(menuItem).toHaveCount(0);
  expect(await selectedIndex()).toBe(0);
  // The grid has its keys back.
  await window.keyboard.press("ArrowRight");
  expect(await selectedIndex()).toBe(1);
});

test("a popover in the lightbox's details pane: Escape closes it, not the lightbox", async () => {
  await cards().first().dblclick();
  await expect(lightbox()).toBeVisible();
  const pane = window.getByTestId("lightbox-info");
  // I brings the details out (the floating controls hide until the pointer moves).
  if (!(await pane.isVisible())) await window.keyboard.press("i");
  await expect(pane).toBeVisible();
  const tags = pane.getByTestId("inspector-tags");
  await tags.getByTestId("tag-add").click();
  const input = tags.getByTestId("tag-add-input");
  await expect(input).toBeVisible();
  // Focus off the field: the Escape is the popover's, not the field's.
  await input.evaluate((el) => el.blur());

  await window.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(lightbox()).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(lightbox()).toHaveCount(0);
});

test("a confirm over the lightbox: Escape cancels it and the lightbox stays", async () => {
  const count = await cards().count();
  await cards().nth(1).dblclick();
  await expect(lightbox()).toBeVisible();
  await window.keyboard.press("Backspace");
  await expect(confirmDialog()).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(confirmDialog()).toHaveCount(0);
  await expect(lightbox()).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(lightbox()).toHaveCount(0);
  await expect(cards()).toHaveCount(count);
});

test("Settings opened over a confirm paints under it, and Escape takes the confirm first", async () => {
  await cards().nth(1).click();
  await window.keyboard.press("Backspace");
  await expect(confirmDialog()).toBeVisible();
  await window.keyboard.press("ControlOrMeta+,");
  const settings = window.locator("[data-settings-overlay]");
  await expect(settings).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(confirmDialog()).toHaveCount(0);
  await expect(settings).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
});

test("the condition-groups dialog opened from Add filter: Escape closes the menu over it first", async () => {
  const bar = window.locator("[data-filter-bar]");
  if (!(await bar.isVisible())) await window.getByRole("button", { name: "Filters" }).click();
  await bar.getByRole("button", { name: "Add filter", exact: true }).click();
  await window.locator("[data-filter-groups-entry]").click();
  const dialog = window.locator("[data-filter-groups-dialog]");
  await expect(dialog).toBeVisible();
  const menu = window.locator("[data-popover-panel]");
  await expect(menu).toHaveCount(1);

  await window.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a confirm with the keyboard on Cancel: Space presses Cancel and opens nothing behind it", async () => {
  const count = await cards().count();
  await cards().nth(2).click();
  await window.keyboard.press("Backspace");
  await expect(confirmDialog()).toBeVisible();
  await confirmDialog().getByRole("button", { name: "Cancel" }).focus();

  await window.keyboard.press("Space");
  await expect(confirmDialog()).toHaveCount(0);
  await expect(lightbox()).toHaveCount(0);
  await expect(cards()).toHaveCount(count);
});

test("Space on a button the keyboard focused presses it; on a gallery card it opens the lightbox", async () => {
  await cards().first().click();
  const filters = window.getByRole("button", { name: "Filters" });
  await filters.evaluate((el) => {
    window.__filterClicks = 0;
    el.addEventListener("click", () => { window.__filterClicks += 1; });
  });
  await filters.focus();
  await window.keyboard.press("Space");
  expect(await window.evaluate(() => window.__filterClicks)).toBe(1);
  await expect(lightbox()).toHaveCount(0);
  await window.keyboard.press("Space"); // and back
  expect(await window.evaluate(() => window.__filterClicks)).toBe(2);
  await filters.evaluate((el) => el.blur());

  await cards().nth(1).focus();
  await window.keyboard.press("Space");
  await expect(lightbox()).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(lightbox()).toHaveCount(0);
});

test("Add tag opened with the mouse leaves no focus on Add; opened from the keyboard it returns there", async () => {
  await cards().nth(3).click();
  const tags = window.getByTestId("inspector-tags").first();
  const add = tags.getByTestId("tag-add");
  const input = tags.getByTestId("tag-add-input");

  await add.click();
  await input.fill("focus-mouse");
  await input.press("Enter");
  await expect(tags.locator("[data-tag='focus-mouse']")).toBeVisible();
  await expect.poll(() => window.evaluate(() => document.activeElement === document.body)).toBe(true);
  // So Space is the gallery's again: it opens the lightbox, not the picker.
  await window.keyboard.press("Space");
  await expect(lightbox()).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(lightbox()).toHaveCount(0);

  await add.focus();
  await window.keyboard.press("Enter");
  await expect(input).toBeVisible();
  await input.fill("focus-keys");
  await input.press("Enter");
  await expect(tags.locator("[data-tag='focus-keys']")).toBeVisible();
  await expect(add).toBeFocused();
  // The Return that added the tag did not press Add again (#281).
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await expect(input).toHaveCount(0);
  await add.evaluate((el) => el.blur());
});

test("in the editor, Escape closes the color picker and not the editor", async () => {
  const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }).then((rows) => rows[0]));
  await openEditorOn(window, row, "inspect");
  const layer = await window.evaluate(() => window.__afterframeTest.addTextLayer("Focus"));
  await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), layer.id);
  await window.getByTitle("Edit color").first().click();
  const picker = window.getByTestId("color-picker-popover");
  await expect(picker).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible();

  // A press on a canvas layer closes it too (the layer stops the press from
  // bubbling), so the editor has its keys back.
  await window.getByTitle("Edit color").first().click();
  await expect(picker).toBeVisible();
  await window.locator(`[data-editor-layer-wrapper="${layer.id}"]`).click();
  await expect(picker).toHaveCount(0);
  await closeEditor(window);
});

test("in the editor, a layer row's menu keeps the arrows and Delete from the layers, Escape closes it alone; in a row's name Escape ends the name alone", async () => {
  const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }).then((rows) => rows[0]));
  await openEditorOn(window, row, "inspect");
  const editor = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  await editor("setLayersPanel", true);
  try {
    const layer = await editor("addTextLayer", "Menu");
    const panelRow = window.getByTestId("layers-panel").locator(`[data-layer-row="${layer.id}"]`);
    await expect(panelRow).toBeVisible();
    await editor("waitForRender");
    const before = await editor("getState");
    const held = ({ leaves, historyIndex, selectedIds }) => ({ leaves: leaves.map(({ id, anchor }) => [id, anchor]), historyIndex, selectedIds });

    await panelRow.click({ button: "right" });
    const menu = window.getByTestId("layer-menu");
    await expect(menu).toBeVisible();
    await window.keyboard.press("ArrowRight");
    await window.keyboard.press("Delete");
    await window.waitForTimeout(400);
    expect(held(await editor("getState")), "the layer as it was").toEqual(held(before));
    await window.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    expect(await editor("getEditorOpen")).toBe(true);
    expect((await editor("getState")).selectedIds).toEqual([layer.id]);

    await panelRow.dblclick();
    const field = panelRow.locator("input");
    await expect(field).toBeFocused();
    await window.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    expect(await editor("getEditorOpen")).toBe(true);
    expect((await editor("getState")).selectedIds).toEqual([layer.id]);
  } finally {
    await editor("setLayersPanel", false);
  }
  await closeEditor(window);
});

test("in the collage, Escape closes the cell menu and not the collage", async () => {
  await cards().nth(0).click();
  await cards().nth(1).click({ modifiers: ["Shift"] });
  await cards().nth(0).click({ button: "right" });
  await window.getByText(/^Collage$/).click();
  const canvas = window.getByTestId("collage-canvas");
  await expect(canvas).toBeVisible({ timeout: 10_000 });
  const box = await canvas.boundingBox();
  await canvas.click({ button: "right", position: { x: box.width * 0.25, y: box.height * 0.5 } });
  const menu = window.getByTestId("collage-cell-menu");
  await expect(menu).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(canvas).toBeVisible();

  // Then one step at a time (45-collage-single has the steps): a selected
  // cell, and only then the collage.
  for (let i = 0; i < 3 && (await canvas.count()); i++) await window.keyboard.press("Escape");
  await expect(canvas).toHaveCount(0);
});
