// Tags by group (docs/tags-redesign.md): the fixture catalog (schema 12)
// gets its groups on open; the Inspector shows a photo's tags by group and
// folds a concept's two spellings into one; the Tags facet lists tags by
// group with "any tag of this group" and a by-group match; Shift+T takes
// tags off a selection; the Tags page makes groups and moves, merges,
// renames and pins tags; smart collections and agents use the groups; a
// restart keeps it all. One app, tests build in order.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, mcpCall, callToolOk, galleryCards } = require("./helpers/app");

test.describe.configure({ mode: "serial" });

let ctx;
let photos; // four image asset ids, name order
const cards = () => galleryCards(ctx.window);
const card = (id) => ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
const bar = () => ctx.window.locator("[data-filter-bar]");
const option = (value) => ctx.window.locator(`[data-facet-option="${value}"]`);
const bridge = (fn, arg) => ctx.window.evaluate(fn, arg);
const allAssets = () => ctx.window.getByRole("button", { name: /^All Assets/ }).click();
const browseLength = (filters) => bridge((f) => window.mediaWorkspace.browseImages({ status: "all", filters: f, limit: 1000 }).then((rows) => rows.length), filters);
const tagsOf = async (id) => (await bridge((assetId) => window.mediaWorkspace.getAssetTags(assetId), id)).tags;
const listed = () => bridge(() => window.mediaWorkspace.listTags({}));
const tagInfo = async (tag) => {
  const all = await listed();
  for (const group of all.groups) for (const entry of group.tags) if (entry.tag === tag) return { ...entry, group_id: group.group_id };
  const loose = all.ungrouped.find((entry) => entry.tag === tag);
  return loose ? { ...loose, group_id: null } : null;
};
// Click a photo and wait for the Inspector to show it. Until the photo's
// detail arrives the Inspector still shows the one before, so a tag added
// straight after the click would go on that photo.
const show = async (id) => {
  await card(id).click();
  const rows = await bridge(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }));
  const name = rows.find((row) => row.asset_id === id).image_path.split(/[\\/]/).pop();
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText(name);
};

async function restart() {
  await collectCoverage(ctx.app);
  await ctx.app.close();
  Object.assign(ctx, await launchApp({ testName: "tag-groups", reuseUserDataDir: ctx.userDataDir, keepCatalog: true }));
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "tag-groups" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  // Four untagged photos, in name order (the fixture tags two of its own).
  photos = await bridge(async () => (await window.mediaWorkspace.browseImages({ status: "all", limit: 100, sort: "name-asc" }))
    .filter((row) => row.asset_type === "image" && !(row.tags || []).length).slice(0, 4).map((row) => row.asset_id));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("the catalog's tags got their groups when it was opened", async () => {
  const groups = await bridge(() => window.mediaWorkspace.listTagGroups());
  expect(groups.map((g) => g.group_id)).toEqual(["weather", "season", "time", "light", "subject", "place", "event", "gear", "technique", "style", "color", "mood", "workflow"]);
  expect(groups.find((g) => g.group_id === "workflow").ai_fill).toBe(0);
  // The fixture's "city" is a vocabulary word: place type. "seeded-tag" is nobody's.
  expect((await tagInfo("city")).group_id).toBe("place");
  expect((await tagInfo("city")).aliases).toEqual(["城市"]);
  expect((await tagInfo("seeded-tag")).group_id).toBeNull();
});

test("the Inspector shows tags by group; a concept's other spelling is the same tag; the picker places a new one", async () => {
  const id = photos[0];
  await show(id);
  const tags = ctx.window.getByTestId("inspector-tags");
  await expect(tags).toHaveAttribute("data-count", "0");

  await tags.getByTestId("tag-add").click();
  await tags.getByTestId("tag-add-input").fill("Sunset");
  await tags.getByTestId("tag-add-input").press("Enter");
  await expect(tags.locator("[data-tag-group='time'] [data-tag='sunset']")).toBeVisible();

  // 日落 is sunset: the photo keeps one chip.
  await tags.getByTestId("tag-add").click();
  await tags.getByTestId("tag-add-input").fill("日落");
  await tags.getByTestId("tag-add-input").press("Enter");
  await expect(tags).toHaveAttribute("data-count", "1");
  expect(await tagsOf(id)).toEqual(["sunset"]);

  // A tag the vocabulary does not know goes where the picker says.
  await tags.getByTestId("tag-add").click();
  await tags.getByTestId("tag-add-group").selectOption("mood");
  await tags.getByTestId("tag-add-input").fill("mochi");
  await tags.getByTestId("tag-add-input").press("Enter");
  await expect(tags.locator("[data-tag-group='mood'] [data-tag='mochi']")).toBeVisible();
  await expect(tags).toHaveAttribute("data-count", "2");
  expect((await tagInfo("mochi")).group_id).toBe("mood");

  // The chip's menu moves the tag for the whole library.
  await tags.locator("[data-tag='mochi']").click({ button: "right" });
  await ctx.window.locator("[data-tag-chip-move]").click();
  await ctx.window.locator("[data-tag-move-to='event']").click();
  await expect(tags.locator("[data-tag-group='event'] [data-tag='mochi']")).toBeVisible();
  expect((await tagInfo("mochi")).group_id).toBe("event");
});

test("the picker lists the library's tags by group; a click puts one on the photo and another takes it off; typing narrows it; it closes and stays closed", async () => {
  const id = photos[1];
  await show(id);
  const tags = ctx.window.getByTestId("inspector-tags");
  const add = tags.getByTestId("tag-add");
  const input = tags.getByTestId("tag-add-input");
  const picker = ctx.window.getByTestId("tag-picker");
  const suggestion = (tag) => picker.locator(`[data-tag-suggestion='${tag}']`);
  const heading = (tag) => picker.locator("section", { has: ctx.window.locator(`[data-tag-suggestion='${tag}']`) }).locator("h3");
  await expect(tags).toHaveAttribute("data-count", "0");

  // Every tag of the library, under its group's name.
  await add.click();
  await expect(input).toBeFocused();
  await expect(heading("sunset")).toHaveText("Time of day");
  await expect(heading("city")).toHaveText("Place type");
  await expect(heading("seeded-tag")).toHaveText("Ungrouped");
  await expect(suggestion("city")).toHaveAttribute("aria-pressed", "false");

  // A click is the tag on the photo; the picker stays for the next one.
  await suggestion("city").click();
  await expect(tags.locator("[data-tag-group='place'] [data-tag='city']")).toBeAttached();
  await expect(suggestion("city")).toHaveAttribute("aria-pressed", "true");
  await expect(input).toBeFocused();
  expect(await tagsOf(id)).toEqual(["city"]);
  // The second click takes it off.
  await suggestion("city").click();
  await expect(suggestion("city")).toHaveAttribute("aria-pressed", "false");
  await expect(tags).toHaveAttribute("data-count", "0");
  expect(await tagsOf(id)).toEqual([]);

  // Typing narrows the list, by the other spelling too.
  await input.fill("日落");
  await expect(suggestion("sunset")).toBeVisible();
  await expect(suggestion("city")).toHaveCount(0);
  await input.fill("no-such-tag");
  await expect(picker).toHaveText("No matching tags");

  // Its button, Escape and a press elsewhere each close it, and nothing was added.
  await ctx.window.getByRole("button", { name: "Close tag picker" }).click();
  await expect(picker).toHaveCount(0);
  await add.click();
  await expect(picker).toBeVisible();
  await ctx.window.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await add.click();
  await expect(picker).toBeVisible();
  await card(id).click();
  await expect(picker).toHaveCount(0);
  expect(await tagsOf(id)).toEqual([]);

  // Enter adds what was typed and the picker stays closed. Opened with the
  // mouse, the focus goes to the page, not back to Add (docs/focus-design.md
  // rule 5; 115-focus-layers has the keyboard's way back to Add), so the same
  // keystroke cannot press Add again.
  await add.click();
  await input.fill("city");
  await input.press("Enter");
  await expect(tags.locator("[data-tag='city']")).toBeVisible();
  await expect.poll(() => ctx.window.evaluate(() => document.activeElement === document.body)).toBe(true);
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveCount(0);

  // The photo is left as it was found.
  await add.click();
  await suggestion("city").click();
  await expect(tags).toHaveAttribute("data-count", "0");
  await ctx.window.keyboard.press("Escape");
  expect(await tagsOf(id)).toEqual([]);
});

test("a tag put on from the picker at the bottom of the Inspector keeps the picker in view", async () => {
  // A photo's first tag of a group adds a row above the input. With the
  // input on the Inspector's bottom edge that pushed it out of view, and the
  // picker above it hid while in use (it hides when the input is scrolled
  // away). A short window puts Add below the fold, then on the edge.
  const id = photos[1];
  const windowSize = (size) => ctx.app.evaluate(({ BrowserWindow }, [width, height]) => {
    const win = BrowserWindow.getAllWindows()[0];
    const before = win.getSize();
    win.setMinimumSize(800, 500);
    win.setSize(width, height);
    return before;
  }, size);
  const before = await windowSize([1024, 600]);
  try {
    await show(id);
    const tags = ctx.window.getByTestId("inspector-tags");
    const add = tags.getByTestId("tag-add");
    const input = tags.getByTestId("tag-add-input");
    const picker = ctx.window.getByTestId("tag-picker");
    const suggestion = (tag) => picker.locator(`[data-tag-suggestion='${tag}']`);
    await expect(tags).toHaveAttribute("data-count", "0");
    await expect.poll(() => add.evaluate((button) => {
      const scroller = button.closest(".overflow-y-auto");
      scroller.scrollTop += button.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      return Math.abs(scroller.getBoundingClientRect().bottom - button.getBoundingClientRect().bottom);
    })).toBeLessThan(1);

    await add.click();
    await suggestion("city").click();
    await expect(tags.locator("[data-tag-group='place'] [data-tag='city']")).toBeAttached();
    await expect(picker).toBeVisible();
    await expect(input).toBeInViewport();
    await expect(suggestion("city")).toHaveAttribute("aria-pressed", "true");
    // And the next click still reaches it: the tag comes off again.
    await suggestion("city").click();
    await expect(tags).toHaveAttribute("data-count", "0");
    await ctx.window.keyboard.press("Escape");
    expect(await tagsOf(id)).toEqual([]);
  } finally {
    await windowSize(before);
  }
});

test("the Tags facet lists tags by group, matches by group and by 'any tag of the group'", async () => {
  // A: sunny + street, B: cloudy + street, C: sunny, D: street + trip (ungrouped).
  await bridge(async (ids) => {
    const b = window.mediaWorkspace;
    await b.addAssetTags([ids[0]], ["sunny", "street"]);
    await b.addAssetTags([ids[1]], ["cloudy", "street"]);
    await b.addAssetTags([ids[2]], ["sunny"]);
    await b.addAssetTags([ids[3]], ["street", "trip"]);
  }, photos);
  // Written behind the app's back: Refresh re-asks the facet options.
  await ctx.window.getByTitle("Refresh").click();
  await ctx.window.getByRole("button", { name: "Filters" }).click();
  await expect(bar()).toHaveAttribute("data-facets-ready", "true");
  await expect.poll(async () => (await bridge(() => window.mediaWorkspace.getFacetValues({}))).tags.some((t) => t.value === "sunny")).toBe(true);
  await bar().getByRole("button", { name: "Tag", exact: true }).click();
  const popover = ctx.window.locator("[data-tag-facet]");
  await expect(popover.locator("[data-tag-facet-group='weather'] [data-facet-option='sunny']")).toBeVisible();
  await expect(popover.locator("[data-tag-facet-group='subject'] [data-facet-option='street']")).toBeVisible();
  await expect(popover.locator("[data-tag-facet-group='ungrouped'] [data-facet-option='trip']")).toBeVisible();

  // Searching matches the Chinese spelling too.
  await ctx.window.getByTestId("tag-facet-search").fill("晴");
  await expect(option("sunny")).toBeVisible();
  await expect(option("street")).toHaveCount(0);
  await ctx.window.getByTestId("tag-facet-search").fill("");

  const weather = popover.locator("[data-tag-group-option='weather']");
  const sunny = option("sunny");
  const cloudy = option("cloudy");
  const state = (row, value) => expect(row).toHaveAttribute("aria-checked", value);
  await expect(weather).toBeVisible();
  const headingStyle = await weather.evaluate((el) => [parseFloat(getComputedStyle(el).fontSize), parseInt(getComputedStyle(el).fontWeight)]);
  const itemStyle = await sunny.evaluate((el) => [parseFloat(getComputedStyle(el).fontSize), parseInt(getComputedStyle(el).fontWeight)]);
  expect(headingStyle[0]).toBeGreaterThan(itemStyle[0]);
  expect(headingStyle[1]).toBeGreaterThan(itemStyle[1]);
  expect((await sunny.boundingBox()).x).toBeGreaterThan((await weather.boundingBox()).x);
  await option("sunny").click();
  await state(weather, "mixed");
  await option("cloudy").click();
  await state(weather, "true");
  await option("street").click();
  await expect(cards()).toHaveCount(await browseLength({ tag: ["sunny", "cloudy", "street"] }));
  // (sunny OR cloudy) AND street: A and B.
  await ctx.window.locator("[data-facet-mode='by_group']").click();
  await expect(cards()).toHaveCount(2);
  expect(await browseLength({ tag: ["sunny", "cloudy", "street"], tag_match: "by_group" })).toBe(2);
  await ctx.window.locator("[data-facet-mode='any']").click();
  await expect(cards()).toHaveCount(await browseLength({ tag: ["sunny", "cloudy", "street"] }));
  await ctx.window.keyboard.press("Escape");
  await ctx.window.getByRole("button", { name: /^Clear/ }).click();

  // The group's own tick: any weather tag at all.
  await bar().getByRole("button", { name: "Tag", exact: true }).click();
  await weather.click();
  await state(weather, "true");
  await state(sunny, "true");
  await state(cloudy, "true");
  await state(option("street"), "false");
  await expect(cards()).toHaveCount(3);
  // The search result must reflect the group rule. Removing one match keeps
  // its siblings selected even though they are absent from the search.
  const tagSearch = ctx.window.getByTestId("tag-facet-search");
  await tagSearch.fill("晴");
  await expect(cloudy).toHaveCount(0);
  await state(sunny, "true");
  await sunny.click();
  await expect(cards()).toHaveCount(1);
  await expect(card(photos[1])).toBeVisible();
  await tagSearch.fill("");
  await state(weather, "mixed");
  await state(sunny, "false");
  await state(cloudy, "true");
  await weather.click();
  await state(sunny, "true");
  await state(cloudy, "true");
  await expect(cards()).toHaveCount(3);
  await weather.click();
  await state(weather, "false");
  await state(sunny, "false");
  await state(cloudy, "false");
  await weather.click();
  await option("street").click();
  await expect(cards()).toHaveCount(2);
  await sunny.click();
  await expect(cards()).toHaveCount(1);
  await expect(card(photos[1])).toBeVisible();
  await weather.click();
  await expect(cards()).toHaveCount(2);
  await popover.getByRole("button", { name: "Any Tag", exact: true }).click();
  await state(weather, "false");
  await state(option("street"), "false");
  await expect(cards()).toHaveCount(await browseLength({}));
  // Two whole groups are alternatives. Removing sunny should retain street
  // photos from the other group, even when they have no weather tag.
  await weather.click();
  await popover.locator("[data-tag-group-option='subject']").click();
  await expect(cards()).toHaveCount(await browseLength({ tag_group: ["weather", "subject"] }));
  await sunny.click();
  await expect(card(photos[3])).toBeVisible();
  await expect(card(photos[2])).toHaveCount(0);
  await state(weather, "mixed");
  await state(option("street"), "true");
  await popover.getByRole("button", { name: "Any Tag", exact: true }).click();
  await weather.click();
  await expect(cards()).toHaveCount(3);
  await ctx.window.keyboard.press("Escape");
  await expect(bar().getByRole("button", { name: "Any Weather tag" })).toBeVisible();
  await ctx.window.getByRole("button", { name: /^Clear/ }).click();

  // The search box offers the tags the text matches; one click filters by it.
  const search = ctx.window.locator("[data-toolbar-search]");
  await search.fill("sun");
  await ctx.window.locator("[data-search-tag='sunny']").click();
  await expect(search).toHaveValue("");
  await expect(cards()).toHaveCount(2);
  await expect(bar().getByRole("button", { name: "sunny", exact: true })).toBeVisible();
  await ctx.window.getByRole("button", { name: /^Clear/ }).click();
});

test("Shift+T takes tags off every selected photo", async () => {
  await show(photos[0]);
  await card(photos[1]).click({ modifiers: ["ControlOrMeta"] });
  await ctx.window.keyboard.press("Shift+T");
  const dialog = ctx.window.getByTestId("tag-batch-dialog");
  await expect(dialog).toHaveAttribute("data-mode", "remove");
  const street = dialog.locator("[data-batch-present-tag='street']");
  await expect(street).toContainText("2");
  await street.click();
  await ctx.window.getByTestId("tag-batch-apply").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => [await tagsOf(photos[0]), await tagsOf(photos[1])]).toEqual([["sunset", "mochi", "sunny"], ["cloudy"]]);
  // The dialog switches to adding too.
  await ctx.window.keyboard.press("Shift+T");
  await dialog.locator("[data-tag-batch-mode='add']").click();
  await expect(dialog).toHaveAttribute("data-mode", "add");
  await ctx.window.keyboard.press("Escape");
});

test("the Tags page makes a group and moves, merges, renames and pins tags", async () => {
  // The Tags page has no photo to select: the Inspector pane is left out.
  const panes = ctx.window.locator(".grid > aside");
  await expect(panes).toHaveCount(2);
  await ctx.window.getByTestId("sidebar-tags").click();
  const page = ctx.window.getByTestId("tags-view");
  await expect(page).toBeVisible();
  await expect(panes).toHaveCount(1);
  await expect(page.locator("[data-tags-group='weather'] [data-tag-row='sunny']")).toBeVisible();

  // The toolbar shows the New Group label whole, clear of the sort dropdown
  // (a bare button in the toolbar is styled as a round icon button and clips it).
  const newGroup = ctx.window.getByTestId("tags-new-group");
  expect(await newGroup.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const newGroupBox = await newGroup.boundingBox();
  const sortBox = await ctx.window.getByTestId("tags-sort").boundingBox();
  expect(newGroupBox.x + newGroupBox.width).toBeLessThanOrEqual(sortBox.x);

  // A new group, and trip moved into it from the row's menu.
  await newGroup.click();
  const nameBox = ctx.window.getByTestId("tags-new-group-input").locator("input");
  await nameBox.fill("Pets");
  await nameBox.press("Enter");
  const pets = await bridge(() => window.mediaWorkspace.listTagGroups().then((rows) => rows.find((g) => g.name === "Pets")));
  expect(pets.kind).toBe("custom");
  await expect(page.locator(`[data-tags-group='${pets.group_id}']`)).toContainText("Pets");
  await page.locator("[data-tag-row='trip']").hover();
  await page.locator("[data-tag-menu='trip']").click();
  await ctx.window.locator("[data-tag-menu-move]").click();
  await ctx.window.locator(`[data-tags-move-to='${pets.group_id}']`).click();
  await expect(page.locator(`[data-tags-group='${pets.group_id}'] [data-tag-row='trip']`)).toBeVisible();

  // cloudy merged into sunny: B carries sunny now, cloudy is an alias.
  await page.locator("[data-tag-select='sunny']").click();
  await page.locator("[data-tag-select='cloudy']").click();
  await ctx.window.getByTestId("tags-bulk-merge").click();
  const mergeBox = ctx.window.getByTestId("tags-merge-input");
  // A name typed for tags that are no longer picked is not there for the next ones.
  await mergeBox.fill("left over");
  await page.locator("[data-tag-select='sunny']").click();
  await page.locator("[data-tag-select='cloudy']").click();
  await expect(mergeBox).toHaveCount(0);
  await page.locator("[data-tag-select='sunny']").click();
  await page.locator("[data-tag-select='cloudy']").click();
  await expect(mergeBox).toHaveValue(/^(sunny|cloudy)$/);
  await mergeBox.fill("sunny");
  await mergeBox.press("Enter");
  await expect(page.locator("[data-tag-row='cloudy']")).toHaveCount(0);
  await expect.poll(() => tagsOf(photos[1])).toEqual(["sunny"]);
  // The merged tag's own alias (多云) follows it.
  expect((await tagInfo("sunny")).aliases.sort()).toEqual(["cloudy", "多云", "晴天"]);

  // Pinned, and renamed from the row's menu: the old name still resolves.
  await page.locator("[data-tag-row='street']").hover();
  await page.locator("[data-tag-pin='street']").click();
  await expect(page.locator("[data-tag-pin='street']")).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-tag-menu='street']").click();
  await ctx.window.locator("[data-tag-menu-rename]").click();
  const renameBox = page.locator("[data-tag-row='street'] input");
  await renameBox.fill("streets");
  await renameBox.press("Enter");
  await expect(page.locator("[data-tags-group='subject'] [data-tag-row='streets']")).toBeVisible();
  expect(await tagsOf(photos[3])).toEqual(["streets", "trip"]);
  expect((await tagInfo("streets")).pinned).toBe(true);

  // A tag's name opens the gallery filtered by it.
  await page.locator("[data-tag-open='sunny']").click();
  await expect(cards()).toHaveCount(3);
  await expect(bar().getByRole("button", { name: "sunny", exact: true })).toBeVisible();
});

test("a smart collection saves a group condition; an agent reads and edits the groups", async () => {
  await bar().getByRole("button", { name: "sunny", exact: true }).click();
  // sunny AND any time-of-day tag: only A (sunset).
  await ctx.window.locator("[data-tag-group-option='time']").click();
  await ctx.window.keyboard.press("Escape");
  await expect(cards()).toHaveCount(1);
  await ctx.window.getByRole("button", { name: "Save as smart collection" }).click();
  const nameInput = ctx.window.locator("[data-smart-name-input] input");
  await nameInput.fill("Sunny evenings");
  await nameInput.press("Enter");
  const saved = await bridge(() => window.mediaWorkspace.listCollections().then((rows) => rows.find((r) => r.name === "Sunny evenings")));
  expect(saved.rules.filters).toEqual({ tag: "sunny", tag_group: "time" });
  expect(saved.item_count).toBe(1);
  // Saving opens the collection; back to the whole library.
  await allAssets();

  const tags = await callToolOk(ctx.mcpPort, "list_tags", {});
  const subject = tags.groups.find((g) => g.group_id === "subject");
  expect(subject.tags.map((t) => t.tag)).toContain("streets");
  expect(tags.tags.find((t) => t.tag === "sunny").aliases).toContain("cloudy");
  const moved = await callToolOk(ctx.mcpPort, "manage_tags", { action: "move", tags: ["mochi"], group_id: "mood" });
  expect(moved).toEqual({ tags: ["mochi"], group_id: "mood" });
  await expect.poll(async () => (await tagInfo("mochi")).group_id).toBe("mood");
  const byGroup = await callToolOk(ctx.mcpPort, "search_assets", { tag_group: "weather", limit: 100 });
  expect(byGroup.count).toBe(3);
  // sunny (weather) AND sunset (time): A; any of them: A, B, C.
  const stacked = await callToolOk(ctx.mcpPort, "search_assets", { tag: ["sunny", "sunset"], tag_match: "by_group", limit: 100 });
  expect(stacked.count).toBe(1);
  const any = await callToolOk(ctx.mcpPort, "search_assets", { tag: ["sunny", "sunset"], limit: 100 });
  expect(any.count).toBe(3);
  const response = await mcpCall(ctx.mcpPort, "tools/call", { name: "manage_tags", arguments: { action: "delete", tag: "seeded-tag" } });
  expect(response.isError).toBeFalsy();
  expect(await tagInfo("seeded-tag")).toBeNull();
});

test("a restart keeps the groups, aliases, pins and the merge", async () => {
  await restart();
  const pets = await bridge(() => window.mediaWorkspace.listTagGroups().then((rows) => rows.find((g) => g.name === "Pets")));
  expect(pets).toBeTruthy();
  expect((await tagInfo("trip")).group_id).toBe(pets.group_id);
  // The merged tag's own alias (多云) follows it.
  expect((await tagInfo("sunny")).aliases.sort()).toEqual(["cloudy", "多云", "晴天"]);
  expect((await tagInfo("streets")).pinned).toBe(true);
  expect(await tagInfo("cloudy")).toBeNull();
  expect(await tagsOf(photos[1])).toEqual(["sunny"]);
  await allAssets();
  await show(photos[1]);
  await expect(ctx.window.getByTestId("inspector-tags").locator("[data-tag-group='weather'] [data-tag='sunny']")).toBeVisible();
});

test("unchecking a child of a collapsed group keeps tags beyond the first search page", async () => {
  await bridge(async (ids) => {
    const b = window.mediaWorkspace;
    const names = Array.from({ length: 65 }, (_, i) => "lens-" + String(i).padStart(3, "0"));
    await b.addAssetTags([ids[0]], names.slice(0, 1), "gear");
    await b.addAssetTags([ids[1]], names.slice(1, 64), "gear");
    await b.addAssetTags([ids[2]], names.slice(64), "gear");
  }, photos);
  await ctx.window.getByTitle("Refresh").click();
  if (!await bar().isVisible()) await ctx.window.getByRole("button", { name: "Filters" }).click();
  await bar().getByRole("button", { name: "Tag", exact: true }).click();
  const group = ctx.window.locator("[data-tag-group-option='gear']");
  await group.click();
  await expect(cards()).toHaveCount(3);
  await expect(option("lens-064")).toHaveCount(0);
  await option("lens-000").click();
  await expect(group).toHaveAttribute("aria-checked", "mixed");
  await expect(cards()).toHaveCount(2);
  await expect(card(photos[2])).toBeVisible();
  await ctx.window.locator("[data-tag-facet-more='gear']").click();
  await expect(option("lens-064")).toHaveAttribute("aria-checked", "true");
  await ctx.window.getByTestId("tag-facet-search").fill("lens-064");
  await expect(option("lens-000")).toHaveCount(0);
  await expect(option("lens-064")).toHaveAttribute("aria-checked", "true");
});
