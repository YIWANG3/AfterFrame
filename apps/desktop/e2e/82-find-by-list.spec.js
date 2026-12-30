// A client answers the JPEGs they were sent with a list of numbers, in
// whatever shape a chat message takes. In the search box it is taken for what
// it is: each number is looked up by file name in the place on screen, the
// grid shows what they found, a line above it says which found nothing, and
// the photos go into a collection.
//
// The fixture's names: 001-red … 010-black, 0Y1A6707-9, B0016108,
// IMG_0695-Enhanced-NR-3 and a video.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const cards = () => galleryCards(w());
const cardStems = () => cards().evaluateAll((els) => els.map((el) => el.dataset.imagePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, "")).sort());
const box = () => w().locator("[data-toolbar-search]");
const strip = () => w().getByTestId("pick-list");
const summary = () => w().getByTestId("pick-list-summary");
const chip = (keyword) => strip().locator(`[data-find-keyword='${keyword}']`);
const sidebar = (name) => w().getByRole("button", { name: new RegExp(`^${name}`) }).first();
const collections = () => w().evaluate(() => window.mediaWorkspace.listCollections());
const stemsIn = (name, includeDescendants = false) => w().evaluate(async ({ folder, deep }) => {
  const bridge = window.mediaWorkspace;
  const row = (await bridge.listCollections()).find((c) => c.name === folder);
  const rows = await bridge.browseCollection(row.collection_id, { limit: 100, includeDescendants: deep });
  return rows.map((r) => r.stem).sort();
}, { folder: name, deep: includeDescendants });

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "find-by-list" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a pasted list shows its photos, says what each other number found, and goes into a new collection", async () => {
  await expect(cards()).toHaveCount(14);
  // A file name with its extension, a bar, a full-width comma, a sentence, a
  // number that is not there, a count and a word. Pasted as a column: a
  // one-line box would run the numbers together.
  await box().click();
  await box().evaluate((input, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, "这几张：B0016108.JPG\n6707 | 0695，还有9999\r\n和 001\n共12张 谢谢\n");
  await expect(box()).toHaveValue("这几张：B0016108.JPG, 6707 | 0695，还有9999, 和 001, 共12张 谢谢");

  await expect(cards()).toHaveCount(4);
  expect(await cardStems()).toEqual(["001-red", "0Y1A6707-9", "B0016108", "IMG_0695-Enhanced-NR-3"]);
  // B0016108 is named twice and counted once.
  await expect(summary()).toContainText("4 photos found");
  await expect(summary()).toContainText("1 not found");
  // Only the numbers worth a look: the ones that found their photo are in the
  // box and in the grid already.
  await expect(strip().locator("[data-find-keyword]")).toHaveCount(2);
  await expect(chip("9999")).toHaveAttribute("data-status", "none");
  // 001-red, and B0016108 holds the same digits: both, and the chip says two.
  await expect(chip("001")).toHaveAttribute("data-status", "many");
  await expect(chip("001")).toContainText("2");
  await expect(chip("001")).toHaveAttribute("title", /001-red\.jpg/);
  // It is the search, not one more condition in the filter bar.
  await expect(w().getByTestId("name-filter-chip")).toHaveCount(0);

  // The client did not mean 001: off the list with a click, and the message
  // stays as it was sent.
  await chip("001").click();
  await expect(cards()).toHaveCount(3);
  await expect(chip("001")).toHaveCount(0);
  await expect(box()).toHaveValue("这几张：B0016108.JPG, 6707 | 0695，还有9999, 和 001, 共12张 谢谢");

  await w().getByTestId("find-list-add").click();
  await expect(w().getByTestId("find-list-apply")).toHaveText("Add 3 Photos");
  await w().getByTestId("find-list-folder-name").fill("Picks");
  await w().getByTestId("find-list-apply").click();

  // The collection opens with the three photos, and the box is free again.
  await expect(sidebar("Picks")).toHaveClass(/bg-selected/, { timeout: 15_000 });
  await expect(cards()).toHaveCount(3);
  await expect(strip()).toHaveCount(0);
  await expect(box()).toHaveValue("");
  expect(await cardStems()).toEqual(["0Y1A6707-9", "B0016108", "IMG_0695-Enhanced-NR-3"]);
});

test("inside a collection the list is looked up there, and can be looked up everywhere", async () => {
  await expect(sidebar("Picks")).toHaveClass(/bg-selected/);
  // 002-orange is in the library, not in this collection.
  await box().fill("002 6707");
  await expect(cards()).toHaveCount(1);
  await expect(chip("002")).toHaveAttribute("data-status", "none");
  await w().getByTestId("find-list-add").click();
  await w().getByTestId("find-list-folder-name").fill("Final");
  await w().getByTestId("find-list-folder-name").press("Enter");

  // A new collection is made inside the one it was found in.
  await expect(sidebar("Final")).toHaveClass(/bg-selected/, { timeout: 15_000 });
  await expect.poll(cardStems).toEqual(["0Y1A6707-9"]);
  const all = await collections();
  expect(all.find((c) => c.name === "Final").parent_collection_id).toBe(all.find((c) => c.name === "Picks").collection_id);

  await sidebar("Picks").click();
  await box().fill("002 6707");
  await expect(chip("002")).toHaveAttribute("data-status", "none");
  await strip().getByRole("button", { name: "Search All Assets" }).click();
  await expect(w().getByTestId("gallery-title")).toHaveText("All Assets");
  await expect(box()).toHaveValue("002 6707");
  await expect(cards()).toHaveCount(2);
  await expect(chip("002")).toHaveCount(0);
  await expect(strip().getByRole("button", { name: "Search All Assets" })).toHaveCount(0);
  await w().getByRole("button", { name: "Back to previous search" }).click();
  await expect(w().getByTestId("gallery-title")).toHaveText("Picks");
  await expect(chip("002")).toHaveAttribute("data-status", "none");
  await expect(cards()).toHaveCount(1);
});

test("the photos can go into a collection that already exists", async () => {
  await sidebar("All Assets").click();
  await box().fill("002-orange.jpg、010");
  await expect(cards()).toHaveCount(2);
  const picks = (await collections()).find((c) => c.name === "Picks");
  await w().getByTestId("find-list-add").click();
  await w().getByTestId("find-list-folder").selectOption(picks.collection_id);
  // An existing one has its name already.
  await expect(w().getByTestId("find-list-folder-name")).toHaveCount(0);
  await w().getByTestId("find-list-apply").click();
  await expect(sidebar("Picks")).toHaveClass(/bg-selected/, { timeout: 15_000 });
  expect(await stemsIn("Picks")).toEqual(["002-orange", "010-black", "0Y1A6707-9", "B0016108", "IMG_0695-Enhanced-NR-3"]);
  expect(await stemsIn("Final")).toEqual(["0Y1A6707-9"]);
});

test("a list and the filter bar narrow together, and leaving either leaves the other alone", async () => {
  await sidebar("All Assets").click();
  await expect(cards()).toHaveCount(14);
  // Words are still words: two of them, no list.
  await box().fill("001 red");
  await expect(cards()).toHaveCount(1);
  await expect(strip()).toHaveCount(0);

  await box().fill("003 6707 9999");
  await expect(cards()).toHaveCount(2);
  // Another condition: each number is looked up again inside it.
  await w().getByTitle("Rating ≥ 4").click();
  await expect(chip("003")).toHaveAttribute("data-status", "none");
  await expect(cards()).toHaveCount(1);
  expect(await cardStems()).toEqual(["0Y1A6707-9"]);
  await box().fill("");
  await expect(strip()).toHaveCount(0);
  await expect(cards()).toHaveCount(4);

  // Nothing found is nothing shown, not everything.
  await w().getByRole("button", { name: /^Clear/ }).click();
  await expect(cards()).toHaveCount(14);
  await box().fill("99991 99992");
  await expect(summary()).toContainText("2 not found");
  await expect(cards()).toHaveCount(0);
  await expect(w().getByTestId("find-list-add")).toBeDisabled();
  // The bar's Clear takes the list off with everything else.
  await w().getByRole("button", { name: /^Clear/ }).last().click();
  await expect(cards()).toHaveCount(14);
  await expect(box()).toHaveValue("");
});

test("what else a list asks for holds for its photos, and what is the message's own is named", async () => {
  await box().fill("5 stars 003 6707 9999");
  await expect(cards()).toHaveCount(1); // 003 has no star
  await expect(chip("003")).toHaveAttribute("data-status", "none");
  const star = strip().locator("[data-search-condition='rating']");
  await expect(star).toHaveText("5★");
  // One name off the list takes nothing else with it.
  await chip("9999").click();
  await expect(chip("9999")).toHaveCount(0);
  await expect(chip("003")).toHaveAttribute("data-status", "none");
  await expect(star).toHaveText("5★");
  await expect(cards()).toHaveCount(1);
  await star.click();
  await expect(cards()).toHaveCount(2);
  await expect(star).toHaveCount(0);
  await expect(chip("003")).toHaveCount(0);

  await box().fill("Hi Ann, I looked at them yesterday: 003 and 6707 please");
  await expect(cards()).toHaveCount(2);
  await expect(w().getByTestId("pick-list-aside")).toHaveText("Not used: yesterday");

  // One file among words is no list, whatever numbers are in it.
  await box().fill("002-orange.jpg 5 stars");
  await expect(strip()).toHaveCount(0);
  await expect(cards()).toHaveCount(0);
  await box().fill("");
  await expect(cards()).toHaveCount(14);
});

test("a photo that is rated out of a list is not added with it", async () => {
  const rate = (stem, stars) => w().evaluate(async ({ name, rating }) => {
    const row = (await window.mediaWorkspace.browseImages({ status: "all", limit: 100, offset: 0 })).find((each) => each.stem === name);
    await window.mediaWorkspace.setAssetRating([row.asset_id], rating);
  }, { name: stem, rating: stars });
  await rate("003-yellow", 5);
  await box().fill("5 stars 003-yellow.jpg 0Y1A6707-9.jpg");
  await expect(cards()).toHaveCount(2);
  await expect(summary()).toContainText("2 photos found");
  // With the key, as anyone would.
  await w().locator("[data-image-path*='003-yellow']").first().click();
  await w().keyboard.press("3");
  await expect(cards()).toHaveCount(1);
  await expect(summary()).toContainText("1 photo found");
  await expect(chip("003-yellow.jpg")).toHaveAttribute("data-status", "none");
  await w().getByTestId("find-list-add").click();
  await expect(w().getByTestId("find-list-apply")).toHaveText("Add 1 Photo");
  await w().getByTestId("find-list-folder-name").fill("Five stars");
  await w().getByTestId("find-list-apply").click();
  await expect(sidebar("Five stars")).toHaveClass(/bg-selected/, { timeout: 15_000 });
  expect(await stemsIn("Five stars")).toEqual(["0Y1A6707-9"]);
  await rate("003-yellow", 0);
  await sidebar("All Assets").click();
  await expect(cards()).toHaveCount(14);
});

test("a list that cannot be looked up says so and is saved as nothing, and one still looked up is saved as it was at the click", async () => {
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:find";
    const find = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    globalThis.lists = { fail: true, held: null };
    ipcMain.handle(channel, async (...given) => {
      if (globalThis.lists.fail) throw new Error("Injected lookup failure");
      await globalThis.lists.held;
      return find(...given);
    });
    globalThis.mendLists = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, find); };
  });
  const saveButton = w().getByRole("button", { name: "Save as smart collection" });
  const saveAs = async (name) => {
    await saveButton.click();
    await w().locator("[data-smart-name-input] input").fill(name);
    await w().keyboard.press("Enter");
  };
  const rulesOf = async (name) => (await collections()).find((c) => c.name === name)?.rules;
  const refused = w().getByTestId("toast-card").filter({ hasText: "could not be read" });
  const failed = w().getByTestId("search-failed");
  const setLists = (patch) => ctx.app.evaluate((_electron, next) => Object.assign(globalThis.lists, next), patch);

  // Its words are looked up, and no photo has both.
  await box().fill("003 6707");
  await expect(failed).toBeVisible();
  await expect(cards()).toHaveCount(0);
  await expect(box()).toHaveValue("003 6707");
  await saveAs("Refused");
  await expect(refused).toHaveCount(1);
  expect(await rulesOf("Refused")).toBeUndefined();
  await w().keyboard.press("Escape");

  // The button beside it asks again, as Enter does.
  await setLists({ fail: false });
  await failed.getByRole("button", { name: "Try Again" }).click();
  await expect(failed).toHaveCount(0);
  await expect(cards()).toHaveCount(2);
  await expect(strip()).toBeVisible();

  // One condition more, and the photos inside it cannot be asked for: the list
  // that was there is not taken for the answer.
  await setLists({ fail: true });
  // Asked again and not answered: it is there still, says that it may be of
  // before, and nothing is added or saved.
  const stale = w().getByTestId("search-stale");
  await box().press("Enter");
  await expect(stale).toBeVisible();
  await expect(cards()).toHaveCount(2);
  await expect(w().getByTestId("find-list-add")).toBeDisabled();
  await saveAs("Of before");
  await expect(refused.last()).toBeVisible();
  await expect(saveButton).toBeEnabled();
  expect(await rulesOf("Of before")).toBeUndefined();
  await w().keyboard.press("Escape");
  await setLists({ fail: false });
  await stale.getByRole("button", { name: "Try Again" }).click();
  await expect(stale).toHaveCount(0);
  await expect(w().getByTestId("find-list-add")).toBeEnabled();
  await setLists({ fail: true });

  await w().getByTitle("Rating ≥ 4").click();
  await expect(failed).toBeVisible();
  await expect(strip()).toHaveCount(0);
  await expect(cards()).toHaveCount(0);
  await setLists({ fail: false });
  await box().press("Enter");
  await expect(failed).toHaveCount(0);
  await expect(cards()).toHaveCount(1);
  expect(await cardStems()).toEqual(["0Y1A6707-9"]);
  await w().getByRole("button", { name: /^Clear/ }).last().click();
  await expect(cards()).toHaveCount(14);

  // It takes its time, and the user goes on typing.
  await ctx.app.evaluate(() => { globalThis.lists.held = new Promise((resolve) => { globalThis.lists.release = resolve; }); });
  await box().fill("003 6707");
  await saveAs("Two of them");
  await expect(saveButton).toBeDisabled();
  await box().fill("003 6707 010");
  await ctx.app.evaluate(() => globalThis.lists.release());
  await expect(w().locator("[data-smart-collection]").filter({ hasText: "Two of them" })).toHaveClass(/bg-selected/);
  expect((await rulesOf("Two of them")).filters).toEqual({ name_contains: ["003", "6707"] });
  await expect(cards()).toHaveCount(2);
  await ctx.app.evaluate(() => globalThis.mendLists());
  await sidebar("All Assets").click();
  await expect(cards()).toHaveCount(14);
});

test("a list saved in a smart collection is a chip among its conditions, and opens in the box again", async () => {
  await box().fill("B0016108 6707");
  await expect(cards()).toHaveCount(2);
  await w().getByRole("button", { name: "Save as smart collection" }).click();
  await w().locator("[data-smart-name-input] input").fill("Client list");
  await w().keyboard.press("Enter");
  const smart = w().locator("[data-smart-collection]").filter({ hasText: "Client list" });
  await expect(smart).toBeVisible();
  await smart.click();
  await expect(cards()).toHaveCount(2);
  await expect(box()).toHaveValue("");
  await smart.click({ button: "right" });
  await w().locator("[data-menu-item='edit-rules']").click();
  const names = w().getByTestId("name-filter-chip");
  // First on the bar: a long row of facets must not scroll it out of sight.
  await expect(names).toBeInViewport();
  await expect(names).toContainText("B0016108 +1");
  await names.getByRole("button").first().click();
  await expect(box()).toHaveValue("B0016108, 6707");
  await expect(box()).toBeFocused();
  await expect(names).toHaveCount(0);
  await box().fill("B0016108, 6707, 0695");
  await expect(cards()).toHaveCount(3);
  await w().locator("[data-filter-actions]").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(cards()).toHaveCount(2);
});
