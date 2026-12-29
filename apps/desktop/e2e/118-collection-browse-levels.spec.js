// Browsing nested collections the way a file manager browses folders: inside
// a collection, the ones under it come first above its photos (cover, name,
// count; a click opens one, photos dropped on one join it, or move into it
// with ⌘ held); the toolbar's title is the way back up (each level above is a
// link), and ⌘↑ goes up one.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, atCiWindow, atWindowSize, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
let assets;
let ids;
const w = () => ctx.window;
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const scroll = () => w().getByTestId("sidebar-folder-scroll");
const row = (name) => scroll().locator("[data-collection-id]").filter({ has: w().locator("span.truncate", { hasText: new RegExp(`^${name}$`) }) });
const cards = () => galleryCards(w());
const strip = () => w().locator("[data-subcollections]");
const sub = (name) => strip().locator("[data-subcollection-id]").filter({ has: w().locator("[data-subcollection-name]", { hasText: new RegExp(`^${name}$`) }) });
const title = () => w().getByTestId("gallery-title");
const mod = process.platform === "darwin" ? "Meta" : "Control";

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "collection-browse-levels" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  ({ assets } = await callTool("search_assets", { limit: 4, sort: "captured-desc" }));
  // Trips (0) › Japan (1) › Kyoto (2); Trips › Europe (empty); Archive › 2024 (3).
  const make = async (name, parent) => (await callTool("manage_collections", { action: "create", name, ...(parent ? { parent_id: parent } : {}) })).collection_id;
  ids = {};
  ids.trips = await make("Trips");
  ids.japan = await make("Japan", ids.trips);
  ids.kyoto = await make("Kyoto", ids.japan);
  ids.europe = await make("Europe", ids.trips);
  ids.archive = await make("Archive");
  ids.y2024 = await make("2024", ids.archive);
  const add = (id, index) => callTool("manage_collections", { action: "add_items", collection_id: id, asset_ids: [assets[index].asset_id] });
  await add(ids.trips, 0);
  await add(ids.japan, 1);
  await add(ids.kyoto, 2);
  await add(ids.y2024, 3);
  await expect(row("Trips")).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("inside a collection, the ones under it come first; a click opens one", async () => {
  await row("Trips").click();
  await expect(cards()).toHaveCount(3, { timeout: 10_000 });
  await expect(strip().locator("[data-subcollection-id]")).toHaveCount(2);
  await expect(sub("Japan")).toContainText("2 items");
  await expect(sub("Europe")).toContainText("0 items");
  await sub("Japan").click();
  await expect(title()).toHaveText("Trips / Japan");
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
  await expect(strip().locator("[data-subcollection-id]")).toHaveCount(1);
  // A collection with none under it has no strip.
  await sub("Kyoto").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  await expect(strip()).toHaveCount(0);
});

test("the title is the way back up, and ⌘↑ goes up one level", async () => {
  await expect(title()).toHaveText("Trips / Japan / Kyoto");
  await cards().first().click();
  await w().keyboard.press(`${mod}+ArrowUp`);
  await expect(title()).toHaveText("Trips / Japan", { timeout: 10_000 });
  // With a selection and subfolders, the parent link must still be clickable
  // next to the trash and fit buttons at the minimum window size.
  await atCiWindow(ctx, async () => {
    await expect(w().getByTestId("zoom-fit")).toBeVisible();
    await expect(w().getByTestId("toolbar-delete")).toBeVisible();
    await title().locator(`[data-trail-id='${ids.trips}']`).click();
  });
  await expect(title()).toHaveText("Trips", { timeout: 10_000 });
  await expect(cards()).toHaveCount(3, { timeout: 10_000 });
  // At the top, ⌘↑ has nowhere to go: still Trips.
  await cards().first().click();
  await w().keyboard.press(`${mod}+ArrowUp`);
  await expect(title()).toHaveText("Trips");
});

// The two distinct pitches below require the full slider.
test("zooming below subcollections counts the strip height only once", () => atWindowSize(ctx, [1440, 900], async () => {
  await row("Trips").click();
  await expect(cards()).toHaveCount(3);
  const slider = w().getByLabel("Thumbnail size");
  await expect(strip()).toBeVisible();
  await w().emulateMedia({ reducedMotion: "no-preference" });
  try {
    await slider.fill("96");
    await slider.blur();
    await w().keyboard.press("Home");
    const sheet = w().getByTestId("contact-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("..").locator("canvas[aria-hidden]")).toHaveCount(0);
    // Observe the selection ring in the transient layer. The first tile
    // stays in row one through the entire zoom, below the same header.
    await w().evaluate(() => {
      const proto = CanvasRenderingContext2D.prototype;
      window.ringOffsets = [];
      window.originalStroke = proto.strokeRect;
      proto.strokeRect = function (x, y, width, height) {
        if (this.canvas.matches("canvas[aria-hidden]") && this.canvas.parentElement?.querySelector("[data-testid=contact-sheet]")) {
          window.ringOffsets.push(y - this.lineWidth / 2);
        }
        return window.originalStroke.call(this, x, y, width, height);
      };
    });
    await slider.fill("88");
    await slider.blur();
    await expect.poll(() => w().evaluate(() => window.ringOffsets.length)).toBeGreaterThan(0);
    const offsets = await w().evaluate(() => window.ringOffsets);
    expect(Math.abs(offsets[0])).toBeLessThan(1);
  } finally {
    await w().evaluate(() => {
      if (window.originalStroke) CanvasRenderingContext2D.prototype.strokeRect = window.originalStroke;
      delete window.originalStroke;
      delete window.ringOffsets;
    });
    await w().emulateMedia({ reducedMotion: null });
    await w().keyboard.press("Escape");
  }
  await expect(cards()).toHaveCount(3);
}));

test("a photo dropped on a collection in the strip joins it", async () => {
  const transfer = await w().evaluateHandle((id) => {
    const data = new DataTransfer();
    data.setData("application/x-media-workspace-asset", JSON.stringify({ assetIds: [id] }));
    return data;
  }, assets[0].asset_id);
  await sub("Europe").dispatchEvent("dragover", { dataTransfer: transfer });
  await sub("Europe").dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  await expect(sub("Europe")).toContainText("1 item", { timeout: 10_000 });
  const europe = await callTool("manage_collections", { action: "browse", collection_id: ids.europe });
  expect(europe.assets.map((a) => a.asset_id)).toEqual([assets[0].asset_id]);
});

test("with the move key held, a photo dropped on one moves into it, and Undo puts it back", async () => {
  // Trips shows the photos of the collections under it, so the move takes the
  // photo out of Europe (where the test above put it) as well as Trips.
  const moveKey = process.platform === "darwin" ? { metaKey: true } : { shiftKey: true };
  const transfer = await w().evaluateHandle((id) => {
    const data = new DataTransfer();
    data.setData("application/x-media-workspace-asset", JSON.stringify({ assetIds: [id] }));
    return data;
  }, assets[0].asset_id);
  await sub("Japan").dispatchEvent("dragover", { dataTransfer: transfer, ...moveKey });
  await sub("Japan").dispatchEvent("drop", { dataTransfer: transfer, ...moveKey });
  await transfer.dispose();
  await expect(w().getByText("Moved 1 photo to “Japan”")).toBeVisible({ timeout: 10_000 });
  await expect(sub("Japan")).toContainText("3 items", { timeout: 10_000 });
  await expect(sub("Europe")).toContainText("0 items");
  // Still here by way of Japan.
  await expect(cards()).toHaveCount(3);
  const europe = await callTool("manage_collections", { action: "browse", collection_id: ids.europe });
  expect(europe.assets).toEqual([]);

  await w().getByRole("button", { name: "Undo", exact: true }).click();
  await expect(sub("Europe")).toContainText("1 item", { timeout: 10_000 });
  await expect(sub("Japan")).toContainText("2 items");
});

test("a collection holding only collections still shows them, this level only too", async () => {
  await row("Archive").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  await w().getByTestId("toolbar-subfolders").click();
  await expect(w().getByTestId("gallery-empty-here")).toBeVisible({ timeout: 10_000 });
  await expect(sub("2024")).toBeVisible();
  await sub("2024").click();
  await expect(title()).toHaveText("Archive / 2024");
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Archive").click();
  await w().getByTestId("toolbar-subfolders").click();
});

test("on the manager page, level by level: double click goes inside, the trail and ⌘↑ come back, + makes one here", async () => {
  const card = (name) => w().locator("[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: new RegExp(`^${name}$`) }) });
  await w().getByTestId("sidebar-more-collections").click();
  await w().getByTestId("sidebar-manage-folders").click();
  await expect(w().getByTestId("manager-tab-collections")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
  await w().getByTestId("folders-by-level").click();
  // The top: Trips and Archive, not what is inside them.
  await expect(card("Trips")).toBeVisible();
  await expect(card("Archive")).toBeVisible();
  await expect(card("Japan")).toHaveCount(0);
  await expect(card("Trips").locator("[data-has-collections]")).toHaveCount(1);
  await card("Trips").dblclick();
  await expect(w().getByTestId("folders-trail")).toContainText("Trips");
  await expect(card("Japan")).toBeVisible();
  await expect(card("Europe")).toBeVisible();
  await expect(card("Kyoto")).toHaveCount(0);
  // ⌘↓ into the selected one, ⌘↑ back.
  await card("Japan").click();
  await w().keyboard.press(`${mod}+ArrowDown`);
  await expect(card("Kyoto")).toBeVisible();
  await w().keyboard.press(`${mod}+ArrowUp`);
  await expect(card("Japan")).toBeVisible();
  // + makes the new one at this level.
  await w().getByTestId("folders-new").click();
  const field = w().getByTestId("folders-create").locator("input");
  await field.fill("Asia");
  await field.press("Enter");
  await expect(card("Asia")).toBeVisible({ timeout: 10_000 });
  const { collections } = await callTool("manage_collections", { action: "list" });
  expect(collections.find((c) => c.name === "Asia").parent_collection_id).toBe(ids.trips);
  // A search looks everywhere.
  await w().getByPlaceholder("Search collections").fill("kyo");
  await expect(card("Kyoto")).toBeVisible();
  await w().getByPlaceholder("Search collections").fill("");
  // Open: the level on screen, in the gallery.
  await w().getByTestId("folders-open-level").click();
  await expect(title()).toHaveText("Trips", { timeout: 10_000 });
});

test("the ones inside fill the row at any width, and one with no photos of its own says so", async () => {
  const shoots = (await callTool("manage_collections", { action: "create", name: "Shoots" })).collection_id;
  for (let n = 1; n <= 7; n += 1) await callTool("manage_collections", { action: "create", name: `Day ${n}`, parent_id: shoots });
  await row("Shoots").click();
  await expect(strip().locator("[data-subcollection-id]")).toHaveCount(7, { timeout: 10_000 });
  await expect(w().getByTestId("gallery-empty-here")).toHaveText("No photos here");
  // What is left beside the first row's last card, and the narrowest card.
  const row1 = () => strip().evaluate((element) => {
    const boxes = [...element.children].map((child) => child.getBoundingClientRect());
    const first = boxes.filter(({ top }) => Math.abs(top - boxes[0].top) < 1);
    const edge = element.getBoundingClientRect().right - parseFloat(getComputedStyle(element).paddingRight);
    return { left: Math.round(edge - first.at(-1).right), narrowest: Math.round(Math.min(...boxes.map(({ width }) => width))), wraps: first.length < boxes.length };
  });
  for (const size of [[1440, 900], [1330, 900], [1180, 760]]) {
    await atWindowSize(ctx, size, async () => {
      await expect.poll(row1, { message: size.join(" by ") }).toMatchObject({ left: 0, wraps: true });
      expect((await row1()).narrowest).toBeGreaterThanOrEqual(200);
    });
  }
});
