// Smart collections (docs/next-features-plan.md §D): a saved filter with a
// live count — and the two layers it lives in. WHERE the user is (a status
// view, a folder, a smart collection) defines the base set; the filter bar and
// search only refine inside it, and changing place clears them. Driven through
// the real filter bar and sidebar; counts are checked against the bridge's own
// browse so the test does not hard-code what the seeded fixture contains.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, mcpCall, galleryCards } = require("./helpers/app");

let app, window, userDataDir, mcpPort;

const browseCount = (filters) => window.evaluate(
  (f) => window.mediaWorkspace.browseImages({ status: "all", filters: f, limit: 1000 }).then((rows) => rows.length),
  filters,
);
// What a smart collection holds right now, asked of the catalog through its rules.
const collectionNamed = (name) => window.evaluate((n) => window.mediaWorkspace.listCollections().then((rows) => rows.find((row) => row.name === n)), name);
const holds = async (name) => {
  const { rules } = await collectionNamed(name);
  return window.evaluate((base) => window.mediaWorkspace.browseImages({ status: "all", base, limit: 1000 }).then((rows) => rows.length), rules);
};
const cards = () => galleryCards(window);
const actions = () => window.locator("[data-filter-actions]");
const smartRow = (name) => window.locator("[data-smart-collection]").filter({ hasText: name });
const rowCount = async (name) => Number((await smartRow(name).locator("span.tabular-nums").innerText()).trim());

test.beforeAll(async () => {
  ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "smart-collections" }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
});

test("nothing to save until there is a condition", async () => {
  await window.getByRole("button", { name: "Filters" }).click();
  await expect(window.getByRole("button", { name: "Save as smart collection" })).toHaveCount(0);
  // The section is there from the start, empty, with its + for a new one.
  await expect(window.locator("[data-smart-collections]")).toContainText("No smart collections yet");
  await expect(window.locator("[data-smart-collection]")).toHaveCount(0);
});

test("Clear and the smart collection actions stay put while the facets scroll", async () => {
  // Narrow enough that the facets overflow their row.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 760));
  await window.getByTitle("Rating ≥ 3").click();
  const scroller = window.locator("[data-filter-scroll]");
  const actions = window.locator("[data-filter-actions]");
  await expect(actions.getByRole("button", { name: /^Clear/ })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Save as smart collection" })).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  // The right-edge fade says "more this way": on now, off at the end of the row.
  await expect(scroller).toHaveAttribute("data-more", "true");
  const before = await actions.boundingBox();
  await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(scroller).not.toHaveAttribute("data-more", "true");
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const after = await actions.boundingBox();
  expect(after.x).toBeCloseTo(before.x, 0);
  // Pinned at the bar's right edge, fully inside it, not under the scroller.
  const bar = await window.locator("[data-filter-bar]").boundingBox();
  const scrollBox = await scroller.boundingBox();
  expect(after.x + after.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
  expect(after.x).toBeGreaterThanOrEqual(scrollBox.x + scrollBox.width - 1);
  // Clear, Save and idle facets now share the gallery scroll edge. At this
  // width Clear can land under the pointer just after the click.
  await window.mouse.move(4, 4);
  const clear = actions.getByRole("button", { name: /^Clear/ });
  const save = actions.getByRole("button", { name: "Save as smart collection" });
  const idle = scroller.getByRole("button", { name: "Camera", exact: true });
  const transparent = "rgba(0, 0, 0, 0)";
  for (const button of [idle, clear, save]) await expect(button).toHaveCSS("background-color", transparent);
  await save.hover();
  await expect(save).not.toHaveCSS("background-color", transparent);
  await window.mouse.move(4, 4);
  if (process.env.AF_SHOT) {
    await window.evaluate(() => { document.documentElement.dataset.theme = "light"; document.querySelector("[data-testid='gallery-scroll']").scrollTop = 140; });
    await window.waitForTimeout(300);
    await window.screenshot({ path: process.env.AF_SHOT });
    await window.evaluate(() => { document.documentElement.dataset.theme = "dark"; document.querySelector("[data-testid='gallery-scroll']").scrollTop = 0; });
  }

  // At narrow widths native Tab navigation can stop midway through a label.
  // The entire control and its focus ring must sit outside the fade.
  await scroller.locator('[data-facet-chip="date"] button').focus();
  await window.keyboard.press("Tab");
  await expect(idle).toBeFocused();
  await expect(idle).toHaveCSS("outline-style", "solid");
  await expect.poll(() => idle.evaluate((button) => {
    const row = button.closest("[data-filter-scroll]");
    const bounds = row.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const fade = row.dataset.more ? 28 : 0;
    return rect.left >= bounds.left - 1 && rect.right <= bounds.right - fade + 1;
  })).toBe(true);

  await clear.click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
});

test("saving the current filter creates a sidebar entry with the matching count", async () => {
  // Make sure at least one photo qualifies, whatever the fixture ships with.
  await galleryCards(window).first().click();
  await window.keyboard.press("5");
  await window.getByTitle("Rating ≥ 5").click();
  await window.getByRole("button", { name: "Save as smart collection" }).click();
  const nameInput = window.locator("[data-smart-name-input] input");
  await nameInput.fill("Five stars");
  await nameInput.press("Enter");

  await expect(smartRow("Five stars")).toBeVisible();
  const expected = await browseCount({ rating_min: 5 });
  expect(expected).toBeGreaterThan(0);
  await expect.poll(() => rowCount("Five stars")).toBe(expected);
  // The new collection becomes the place: what was a refinement is now its
  // rules, so the filter bar is empty again and offers nothing to save.
  await expect(cards()).toHaveCount(expected);
  await expect(smartRow("Five stars")).toHaveClass(/bg-selected/);
  await expect(window.getByTestId("gallery-title")).toHaveText("Five stars");
  await expect(actions()).toHaveCount(0);
  // Clicking it right away used to empty the grid (same conditions, no reload).
  // The click's own browse, if it made one, has been answered once a browse
  // sent after it has (the sidecar answers in order), and painted a frame later.
  await smartRow("Five stars").click();
  await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));
  await window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(cards()).toHaveCount(expected);
});

test("changing place clears the refinement, and the count follows the library", async () => {
  const before = await rowCount("Five stars");
  // Refine inside the collection, then leave: the refinement stays behind.
  await window.getByTitle("Rating ≥ 5").click();
  await expect(actions().getByRole("button", { name: /^Clear/ })).toBeVisible();
  await window.getByRole("button", { name: "All Assets" }).click();
  await expect(actions()).toHaveCount(0);
  await expect(cards()).toHaveCount(await browseCount({}));
  // A photo that is not five stars yet.
  const target = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
    .then((rows) => rows.find((row) => (row.app_rating || 0) < 5)?.asset_id));
  await window.locator(`[data-asset-id='${target}']`).click();
  await window.keyboard.press("5");
  await expect.poll(() => rowCount("Five stars")).toBe(before + 1);
});

test("the search is a condition too: the Filters button counts it, and Clear empties the search box with the filters", async () => {
  const search = window.getByPlaceholder("Search", { exact: true });
  const badge = window.locator("[data-filter-count]");
  // One photo's file name narrows the grid without emptying it.
  const term = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 })
    .then((rows) => rows[0].image_path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "")));
  const found = await window.evaluate((q) => window.mediaWorkspace.browseImages({ status: "all", search: q, limit: 1000 }).then((rows) => rows.length), term);
  const all = await browseCount({});
  expect(found).toBeGreaterThan(0);
  expect(found).toBeLessThan(all);
  await search.fill(term);
  await expect(cards()).toHaveCount(found);
  await expect(badge).toHaveText("1");
  await expect(actions().getByRole("button", { name: "Clear 1", exact: true })).toBeVisible();
  // A condition on top: two.
  await window.getByTitle("Rating ≥ 5").click();
  await expect(badge).toHaveText("2");
  await actions().getByRole("button", { name: "Clear 2", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(badge).toHaveCount(0);
  await expect(actions()).toHaveCount(0);
  await expect(cards()).toHaveCount(all);
});

test("inside a smart collection the filter bar starts empty and only narrows the view", async () => {
  await smartRow("Five stars").click();
  const all = await holds("Five stars");
  await expect(cards()).toHaveCount(all);
  await expect(smartRow("Five stars")).toHaveClass(/bg-selected/);
  await expect(window.getByRole("button", { name: "All Assets" })).not.toHaveClass(/bg-selected/);
  // Its own condition (five stars) is NOT shown as a filter: no Clear, nothing to save.
  await expect(actions()).toHaveCount(0);

  // Narrow to one camera: the grid shrinks, the collection itself does not change.
  const camera = "Canon EOS R6m2";
  await window.locator("[data-filter-bar]").getByRole("button", { name: "Camera", exact: true }).click();
  // Counted INSIDE the collection: only cameras with five-star photos are offered.
  const offered = await window.locator("[data-facet-option]").evaluateAll((els) => els.map((el) => el.dataset.facetOption));
  expect(offered).not.toContain("Canon EOS 6D"); // that photo is unrated
  await window.locator(`[data-facet-option="${camera}"]`).click();
  await window.keyboard.press("Escape");
  await expect(cards()).toHaveCount(1);
  expect(await rowCount("Five stars")).toBe(all);
  expect((await collectionNamed("Five stars")).rules.filters).toEqual({ rating_min: 5 });

  // Clear goes back to the whole collection, not to the whole library.
  await actions().getByRole("button", { name: /^Clear/ }).click();
  await expect(cards()).toHaveCount(all);
  await expect(window.getByTestId("gallery-title")).toHaveText("Five stars");
});

test("a refinement can be saved as a new collection nested on this one, or narrow this one", async () => {
  const camera = "Canon EOS R6m2";
  await window.locator("[data-filter-bar]").getByRole("button", { name: "Camera", exact: true }).click();
  await window.locator(`[data-facet-option="${camera}"]`).click();
  await window.keyboard.press("Escape");
  await expect(actions().getByRole("button", { name: /Narrow “Five stars” to this/ })).toBeVisible();

  await actions().getByRole("button", { name: "Save as new" }).click();
  const nameInput = window.locator("[data-smart-name-input] input");
  await nameInput.fill("Five star Canon");
  await nameInput.press("Enter");
  await expect(smartRow("Five star Canon")).toHaveClass(/bg-selected/);
  // Nested, not merged: the original rules ride along untouched.
  const nested = (await collectionNamed("Five star Canon")).rules;
  expect(nested.filters).toEqual({ camera });
  expect(nested.base.filters).toEqual({ rating_min: 5 });
  await expect.poll(() => rowCount("Five star Canon")).toBe(1);
  await expect(cards()).toHaveCount(1);
  // The original is unchanged.
  expect((await collectionNamed("Five stars")).rules.filters).toEqual({ rating_min: 5 });
});

test("editing conditions is its own mode: the bar shows the rules, Save rewrites them, Cancel does not", async () => {
  await smartRow("Five stars").click({ button: "right" });
  await window.locator("[data-menu-item='edit-rules']").click();
  await expect(window.locator("[data-smart-editing]")).toContainText("Five stars");
  const save = actions().getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled(); // nothing changed yet

  await window.getByTitle("Rating ≥ 4").click();
  await expect(save).toBeEnabled();
  await actions().getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await collectionNamed("Five stars")).rules.filters).toEqual({ rating_min: 5 });
  await expect(window.locator("[data-smart-editing]")).toHaveCount(0);

  await smartRow("Five stars").click({ button: "right" });
  await window.locator("[data-menu-item='edit-rules']").click();
  await window.getByTitle("Rating ≥ 4").click();
  await save.click();
  await expect(window.locator("[data-smart-editing]")).toHaveCount(0);
  expect((await collectionNamed("Five stars")).rules).toMatchObject({ version: 1, status: "all", filters: { rating_min: 4 } });
  await expect.poll(() => rowCount("Five stars")).toBe(await browseCount({ rating_min: 4 }));
  // Back to viewing it: all of it, with an empty bar.
  await expect(cards()).toHaveCount(await browseCount({ rating_min: 4 }));
  await expect(actions()).toHaveCount(0);
  // The nested collection follows its base: it is still "Canon among Five stars".
  expect(await holds("Five star Canon")).toBe(await browseCount({ rating_min: 4, camera: "Canon EOS R6m2" }));
});

test("last N days is saved as a relative condition", async () => {
  await window.getByRole("button", { name: "All Assets" }).click();
  await window.getByRole("button", { name: "Date", exact: true }).click();
  await window.locator("[data-filter-within-days] button").filter({ hasText: "30d" }).click();
  await window.keyboard.press("Escape");
  await window.getByRole("button", { name: "Save as smart collection" }).click();
  const nameInput = window.locator("[data-smart-name-input] input");
  await nameInput.fill("This month");
  await nameInput.press("Enter");
  await expect(smartRow("This month")).toBeVisible();
  const stored = await window.evaluate(() => window.mediaWorkspace.listCollections()
    .then((rows) => rows.find((row) => row.name === "This month").rules));
  expect(stored.filters).toEqual({ date_within_days: 30 });
  await expect.poll(() => rowCount("This month")).toBe(await browseCount({ date_within_days: 30 }));
});

test("narrowing rewrites the open collection to what is showing, on top of its old rules", async () => {
  // A status view is a condition by itself: "Rated", saved.
  await window.getByRole("button", { name: /^Rated\b/ }).first().click();
  await actions().getByRole("button", { name: "Save as smart collection" }).click();
  const nameInput = window.locator("[data-smart-name-input] input");
  await nameInput.fill("Rated ones");
  await nameInput.press("Enter");
  await expect(smartRow("Rated ones")).toHaveClass(/bg-selected/);
  expect((await collectionNamed("Rated ones")).rules).toMatchObject({ status: "rated", filters: {} });
  const before = await rowCount("Rated ones");
  await window.getByTitle("Rating ≥ 5").click();
  await actions().getByRole("button", { name: /Narrow “Rated ones” to this/ }).click();
  await expect(actions()).toHaveCount(0); // it is the collection's rules now, not a refinement
  const rules = (await collectionNamed("Rated ones")).rules;
  expect(rules.filters).toEqual({ rating_min: 5 });
  expect(rules.base).toMatchObject({ status: "rated" });
  const after = await browseCount({ rating_min: 5 });
  expect(after).toBeLessThan(before);
  await expect.poll(() => rowCount("Rated ones")).toBe(after);
  await expect(cards()).toHaveCount(after);
});

test("the sidebar's covers switch gives smart collections a cover too", async () => {
  await window.getByTestId("sidebar-more-collections").click();
  await window.locator("[data-section-more-menu] [data-menu-item='view']").click();
  const row = smartRow("Five stars");
  const cover = row.locator("[data-smart-cover]");
  await expect(cover).toBeVisible();
  await expect.poll(() => cover.evaluate((el) => el.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0);
  // The cover is the first photo the collection currently shows.
  const first = await window.evaluate((base) => window.mediaWorkspace.browseImages({ status: "all", base, limit: 1 })
    .then((rows) => rows[0].preview_path || rows[0].image_path), (await collectionNamed("Five stars")).rules);
  expect(decodeURIComponent(await cover.getAttribute("src"))).toContain(first.split(/[\\/]/).pop());
  // Covers mode shows the count as "N items" under the name, like a folder.
  await expect(row).toContainText(`${await holds("Five stars")} items`);
  // A collection with nothing in it keeps the placeholder tile.
  if ((await browseCount({ date_within_days: 30 })) === 0) {
    await expect(smartRow("This month").locator("[data-smart-cover]")).toHaveCount(0);
  }
  await window.getByTestId("sidebar-more-collections").click();
  await window.locator("[data-section-more-menu] [data-menu-item='view']").click();
  await expect(cover).toHaveCount(0);
});

test("a snapshot freezes the current photos into an ordinary folder", async () => {
  const expected = await holds("Five stars");
  await smartRow("Five stars").click({ button: "right" });
  await window.locator("[data-menu-item='snapshot']").click();
  await expect.poll(() => window.evaluate(() => window.mediaWorkspace.listCollections()
    .then((rows) => rows.find((row) => row.name === "Five stars (snapshot)")?.item_count ?? null))).toBe(expected);
});

// The section's heading has a search, like the collections and the folders:
// it keeps the rows whose name holds what is typed, in any case.
test("the heading's search narrows the smart collections by name, and Escape closes it", async () => {
  const section = window.locator("[data-smart-collections]");
  const searchButton = section.getByRole("button", { name: "Search smart collections" });
  const search = window.getByTestId("smart-collection-search");
  const names = () => window.locator("[data-smart-collection]").allInnerTexts()
    .then((texts) => texts.map((text) => text.replace(/\s*\d+$/, "").trim()).sort());
  const everything = await names();
  expect(everything).toEqual(expect.arrayContaining(["Five star Canon", "Five stars", "Rated ones", "This month"]));

  // Folded, the search unfolds the section to show its field.
  await window.locator("[data-sidebar-section-toggle='smart']").click();
  await expect(section).toHaveAttribute("data-open", "false");
  await searchButton.click();
  await expect(section).toHaveAttribute("data-open", "true");
  await expect(searchButton).toHaveAttribute("aria-pressed", "true");
  await expect(search).toBeFocused();

  await search.fill("FIVE");
  await expect.poll(names).toEqual(["Five star Canon", "Five stars"]);
  await search.fill("  canon ");
  await expect.poll(names).toEqual(["Five star Canon"]);
  await search.fill("zzz");
  await expect(window.locator("[data-smart-collection]")).toHaveCount(0);
  await expect(section.getByText("No smart collections match “zzz”")).toBeVisible();
  // The X clears it and keeps the field open.
  await section.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect.poll(names).toEqual(everything);

  // Escape closes the field and brings every row back.
  await search.fill("month");
  await expect.poll(names).toEqual(["This month"]);
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(searchButton).toHaveAttribute("aria-pressed", "false");
  await expect.poll(names).toEqual(everything);
  // It opens empty the next time; the button closes it too.
  await searchButton.click();
  await expect(search).toHaveValue("");
  await search.fill("rated");
  await expect.poll(names).toEqual(["Rated ones"]);
  await searchButton.click();
  await expect(search).toHaveCount(0);
  await expect.poll(names).toEqual(everything);
});

test("an agent can create, browse and re-condition a smart collection over MCP", async () => {
  const tool = async (name, args) => {
    const result = await mcpCall(mcpPort, "tools/call", { name, arguments: args });
    const text = result.content[0].text;
    return result.isError ? { error: text } : JSON.parse(text);
  };
  const created = await tool("manage_collections", { action: "create", name: "Agent picks", rules: { rating_min: 5 } });
  expect(created.kind).toBe("smart");
  // The app's sidebar hears about it without a reload.
  await expect(smartRow("Agent picks")).toBeVisible();

  const browsed = await tool("manage_collections", { action: "browse", collection_id: created.collection_id, limit: 100 });
  const searched = await tool("search_assets", { rating_min: 5, limit: 100 });
  expect(browsed.count).toBeGreaterThan(0);
  expect(browsed.assets.map((a) => a.asset_id).sort()).toEqual(searched.assets.map((a) => a.asset_id).sort());

  await tool("manage_collections", { action: "update_rules", collection_id: created.collection_id, rules: { date_within_days: 30 } });
  const listed = (await tool("manage_collections", { action: "list" })).collections.find((c) => c.collection_id === created.collection_id);
  expect(listed.rules.filters).toEqual({ date_within_days: 30 });
  expect(listed.item_count).toBe((await tool("search_assets", { date_within_days: 30, limit: 100 })).count);

  // Misuse is answered plainly, not silently accepted.
  const noConditions = await tool("manage_collections", { action: "create", name: "Empty", rules: {} });
  expect(noConditions.error).toMatch(/at least one condition/);
  const added = await tool("manage_collections", { action: "add_items", collection_id: created.collection_id, asset_ids: [searched.assets[0].asset_id] });
  expect(added.error).toMatch(/fills itself/);
  await tool("manage_collections", { action: "delete", collection_id: created.collection_id });
  await expect(smartRow("Agent picks")).toHaveCount(0);
});

// A rating change inside a view that selects by rating has to move the photo
// out of the grid right away — the sidebar count did, the grid kept it until
// the view was left and opened again.
test("demoting a photo below a view's rating condition takes it out of the grid at once", async () => {
  const inspectorTitle = () => window.getByTestId("inspector-asset-title");
  const titleOf = (id) => window.evaluate((assetId) => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
    .then((rows) => rows.find((row) => row.asset_id === assetId)?.image_path.split(/[\\/]/).pop()), id);
  // Select a photo the way a user does, and rate it from the keyboard.
  const rate = async (id, key) => {
    await window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`).click();
    await expect(inspectorTitle()).toHaveText(await titleOf(id));
    await window.keyboard.press(key);
  };
  const expectGone = async (id, count) => {
    await expect(cards()).toHaveCount(count);
    await expect(window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`)).toHaveCount(0);
    // Nothing still shows it as selected: neither a card nor the Inspector.
    await expect(window.locator("[data-gallery-item='true'][data-selected='true']")).toHaveCount(0);
    await expect(inspectorTitle()).toHaveCount(0);
  };

  // 1. Inside the smart collection (rating ≥ 4 since it was edited above).
  await smartRow("Five stars").click();
  const inCollection = await holds("Five stars");
  expect(inCollection).toBeGreaterThan(1);
  await expect(cards()).toHaveCount(inCollection);
  const demoted = await cards().first().getAttribute("data-asset-id");
  await rate(demoted, "2");
  await expect.poll(() => rowCount("Five stars")).toBe(inCollection - 1);
  await expectGone(demoted, inCollection - 1);
  // Leaving and coming back shows the same thing.
  await window.getByRole("button", { name: "All Assets" }).click();
  await smartRow("Five stars").click();
  await expect(cards()).toHaveCount(inCollection - 1);
  await expect(window.locator(`[data-asset-id='${demoted}']`)).toHaveCount(0);

  // 2. A rating filter on the library is the same kind of condition.
  await window.getByRole("button", { name: "All Assets" }).click();
  await window.getByTitle("Rating ≥ 4").click();
  const filtered = await browseCount({ rating_min: 4 });
  await expect(cards()).toHaveCount(filtered);
  const second = await cards().first().getAttribute("data-asset-id");
  await rate(second, "1");
  await expectGone(second, filtered - 1);
  await actions().getByRole("button", { name: /^Clear/ }).click();

  // 3. So is the Rated view: clearing a rating leaves it.
  await window.getByRole("button", { name: /^Rated\b/ }).first().click();
  const rated = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "rated", limit: 1000 }).then((rows) => rows.length));
  await expect(cards()).toHaveCount(rated);
  const third = await cards().first().getAttribute("data-asset-id");
  await rate(third, "0");
  await expectGone(third, rated - 1);

  // A view that does not select by rating keeps the photo where it is.
  await window.getByRole("button", { name: "All Assets" }).click();
  const all = await browseCount({});
  await rate(third, "3");
  await expect(cards()).toHaveCount(all);
  await expect(window.locator(`[data-gallery-item='true'][data-asset-id='${third}']`)).toHaveAttribute("data-selected", "true");
  // Put the ratings back for the tests after this one.
  await rate(demoted, "5");
  await rate(second, "5");
});

// The sidebar's sections share its height dynamically (sidebarSectionFloors.js).
// With many smart collections and short sections below, smart collections expand
// into what the others leave and scroll inside while keeping every section in view.
test("with many smart collections their section keeps to its share and the collections follow right under it", async () => {
  const tool = (name, args) => mcpCall(mcpPort, "tools/call", { name, arguments: args })
    .then((result) => JSON.parse(result.content[0].text));
  const made = [];
  for (let i = 0; i < 24; i += 1) {
    made.push((await tool("manage_collections", { action: "create", name: `Bulk ${String(i).padStart(2, "0")}`, rules: { rating_min: 1 } })).collection_id);
  }
  await expect(smartRow("Bulk 23")).toBeAttached();
  const section = window.locator("[data-smart-collections]");
  const nav = window.locator("aside nav");
  const diskFolders = window.locator("[data-disk-folders]");
  const sectionBox = await section.boundingBox();
  // The rows overflow the section and scroll inside it.
  const list = section.locator("[data-smart-collections-list]");
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // The collections below still show their rows, right under it, and the
  // sections fill down to the foot of the sidebar without overflowing it.
  const snapshot = window.locator("[data-collection-id]").filter({ hasText: "Five stars (snapshot)" });
  await expect(snapshot).toBeVisible();
  const collections = window.locator("[data-sidebar-folders]");
  expect((await collections.boundingBox()).y - (sectionBox.y + sectionBox.height)).toBeLessThanOrEqual(24);
  const fitsNav = async () => {
    const [navBox, lastBox] = await Promise.all([nav.boundingBox(), diskFolders.boundingBox()]);
    return Math.abs((navBox.y + navBox.height) - (lastBox.y + lastBox.height));
  };
  await expect.poll(fitsNav).toBeLessThanOrEqual(2);
  // A short window (the CI runner's screen): the smart collections shrink to
  // fit the shorter sidebar, scroll inside, and keep the collections in view.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 560));
  const shortWinHeight = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize()[1]);
  await expect.poll(async () => (await nav.boundingBox()).height).toBeLessThan(shortWinHeight);
  await expect.poll(fitsNav).toBeLessThanOrEqual(2);
  expect(await list.evaluate((el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(snapshot).toBeInViewport();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 760));
  await expect.poll(fitsNav).toBeLessThanOrEqual(2);
  for (const id of made) await tool("manage_collections", { action: "delete", collection_id: id });
  await expect(smartRow("Bulk 00")).toHaveCount(0);
});

test("each section folds to its heading, and a folded section marks what is showing", async () => {
  const smart = window.locator("[data-smart-collections]");
  const folders = window.locator("[data-sidebar-folders]");
  const smartToggle = window.locator("[data-sidebar-section-toggle='smart']");
  const foldersToggle = window.locator("[data-sidebar-section-toggle='folders']");

  // Inside a smart collection, folding its section leaves a dot by the heading.
  await smartRow("Five stars").click();
  await smartToggle.click();
  await expect(smart).toHaveAttribute("data-open", "false");
  await expect(window.locator("[data-smart-collection]")).toHaveCount(0);
  await expect(smartToggle.locator("[data-section-active]")).toBeVisible();
  // Leaving it takes the dot away; the section stays folded.
  await window.getByRole("button", { name: "All Assets" }).click();
  await expect(smartToggle.locator("[data-section-active]")).toHaveCount(0);
  await expect(smart).toHaveAttribute("data-open", "false");
  // Folded, the folders give the smart collections the whole height.
  await smartToggle.click();
  await expect(smart).toHaveAttribute("data-open", "true");
  await expect(smartRow("Five stars")).toBeVisible();

  const snapshot = window.locator("[data-collection-id]").filter({ hasText: "Five stars (snapshot)" });
  await snapshot.click();
  await expect(snapshot).toHaveClass(/bg-selected/);
  await foldersToggle.click();
  await expect(folders).toHaveAttribute("data-open", "false");
  await expect(window.locator("[data-collection-id]")).toHaveCount(0);
  await expect(window.getByTestId("sidebar-folder-scroll")).toHaveCount(0);
  await expect(foldersToggle.locator("[data-section-active]")).toBeVisible();
  // The folded folders sit right under the last smart collection, not at the
  // foot of the sidebar: the open section is as tall as its rows, no taller.
  const smartBox = await smart.boundingBox();
  const foldersBox = await folders.boundingBox();
  // (28px apart: the section's own bottom margin plus the sidebar's gap.)
  expect(foldersBox.y - (smartBox.y + smartBox.height)).toBeLessThanOrEqual(32);
  // The folder tools stay on the folded heading; "new folder" unfolds it to show the field.
  await window.getByTitle("New collection").click();
  await expect(folders).toHaveAttribute("data-open", "true");
  await expect(window.getByTestId("sidebar-folder-scroll").locator("input")).toBeVisible();
  await window.keyboard.press("Escape");

  // Leave both folded: the restart below must find them so.
  await foldersToggle.click();
  await smartToggle.click();
  await expect(folders).toHaveAttribute("data-open", "false");
  await expect(smart).toHaveAttribute("data-open", "false");
});

test("smart collections survive a restart, and photos cannot be added to one by hand", async () => {
  await collectCoverage(app); // the restart path bypasses closeApp
  await app.close();
  ({ app, window } = await launchApp({ testName: "smart-collections", reuseUserDataDir: userDataDir, keepCatalog: true }));
  // The folds are remembered.
  await expect(window.locator("[data-smart-collections]")).toHaveAttribute("data-open", "false", { timeout: 15_000 });
  await expect(window.locator("[data-sidebar-folders]")).toHaveAttribute("data-open", "false");
  await window.locator("[data-sidebar-section-toggle='smart']").click();
  await window.locator("[data-sidebar-section-toggle='folders']").click();
  await expect(smartRow("Five stars")).toBeVisible();
  await expect(smartRow("This month")).toBeVisible();

  const error = await window.evaluate(async () => {
    const rows = await window.mediaWorkspace.listCollections();
    const smart = rows.find((row) => row.name === "Five stars");
    const asset = (await window.mediaWorkspace.browseImages({ status: "all", limit: 1 }))[0];
    try { await window.mediaWorkspace.collectionAddItems(smart.collection_id, [asset.asset_id]); return null; }
    catch (e) { return String(e?.message || e); }
  });
  expect(error).toMatch(/fills itself/);
});
