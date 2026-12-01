// Moving photos between collections: right-click › Move to Collection, or a
// photo dragged onto another collection in the sidebar with ⌘ held (Shift on
// Windows) — a plain drag still adds. The photos leave the collection on
// screen (and the ones under it, while it shows their photos) and join the
// other; the toast's Undo puts every membership back.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
let assets;
let ids;
const w = () => ctx.window;
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const scroll = () => w().getByTestId("sidebar-folder-scroll");
const row = (name) => scroll().locator("[data-collection-id]").filter({ has: w().locator("span.truncate", { hasText: new RegExp(`^${name}$`) }) });
const cards = () => galleryCards(w());
const photo = (asset) => w().locator(`[data-asset-id="${asset.asset_id}"]`);
const members = async (id) => (await callTool("manage_collections", { action: "browse", collection_id: id, limit: 100 })).assets.map((a) => a.asset_id).sort();
// The Undo on the toast that says this (several toasts can be up at once).
const undoFor = (text) => w().locator("div")
  .filter({ has: w().getByText(text, { exact: true }) })
  .filter({ has: w().getByRole("button", { name: "Undo", exact: true }) })
  .last()
  .getByRole("button", { name: "Undo", exact: true });
const moveKey = process.platform === "darwin" ? { metaKey: true } : { shiftKey: true };

async function dropPhotoOn(asset, target, modifiers = {}) {
  const transfer = await w().evaluateHandle((id) => {
    const data = new DataTransfer();
    data.setData("application/x-media-workspace-asset", JSON.stringify({ assetIds: [id] }));
    return data;
  }, asset.asset_id);
  await target.dispatchEvent("dragover", { dataTransfer: transfer, ...modifiers });
  await target.dispatchEvent("drop", { dataTransfer: transfer, ...modifiers });
  await transfer.dispose();
}

async function open(name, count) {
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row(name).click();
  await expect(cards()).toHaveCount(count, { timeout: 10_000 });
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "move-photos" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  ({ assets } = await callTool("search_assets", { limit: 4, sort: "captured-desc" }));
  // Trips (Japan inside), and Other. Trips holds 0 and 1, Japan 2, Other 3.
  const trips = await callTool("manage_collections", { action: "create", name: "Trips" });
  const japan = await callTool("manage_collections", { action: "create", name: "Japan", parent_id: trips.collection_id });
  const other = await callTool("manage_collections", { action: "create", name: "Other" });
  ids = { trips: trips.collection_id, japan: japan.collection_id, other: other.collection_id };
  await callTool("manage_collections", { action: "add_items", collection_id: ids.trips, asset_ids: [assets[0].asset_id, assets[1].asset_id] });
  await callTool("manage_collections", { action: "add_items", collection_id: ids.japan, asset_ids: [assets[2].asset_id] });
  await callTool("manage_collections", { action: "add_items", collection_id: ids.other, asset_ids: [assets[3].asset_id] });
  await expect(row("Other")).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("Move to Collection takes the photo out of this one and into the other; Undo puts it back", async () => {
  await open("Other", 1);
  await photo(assets[3]).click();
  await photo(assets[3]).click({ button: "right" });
  await w().getByText("Move to Collection", { exact: true }).hover();
  // Not into the collection it is in.
  await expect(w().locator(`[data-menu-folder='${ids.other}']`)).toHaveCount(0);
  await w().locator(`[data-menu-folder='${ids.japan}']`).click();
  await expect(w().getByText("Moved 1 photo to “Japan”")).toBeVisible({ timeout: 10_000 });
  await expect(cards()).toHaveCount(0, { timeout: 10_000 });
  expect(await members(ids.other)).toEqual([]);
  expect(await members(ids.japan)).toEqual([assets[2].asset_id, assets[3].asset_id].sort());

  await undoFor("Moved 1 photo to “Japan”").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  expect(await members(ids.other)).toEqual([assets[3].asset_id]);
  expect(await members(ids.japan)).toEqual([assets[2].asset_id]);
});

test("dragged with the move key onto another collection, a photo moves; a plain drag adds", async () => {
  await open("Other", 1);
  await dropPhotoOn(assets[3], row("Trips"));
  await expect.poll(() => members(ids.trips), { timeout: 10_000 }).toContain(assets[3].asset_id);
  expect(await members(ids.other)).toEqual([assets[3].asset_id]);
  await expect(cards()).toHaveCount(1);

  await dropPhotoOn(assets[3], row("Trips"), moveKey);
  await expect(w().getByText("Moved 1 photo to “Trips”")).toBeVisible({ timeout: 10_000 });
  await expect(cards()).toHaveCount(0, { timeout: 10_000 });
  expect(await members(ids.other)).toEqual([]);
  // Back for the test below.
  await callTool("manage_collections", { action: "move_items", collection_id: ids.trips, target_id: ids.other, asset_ids: [assets[3].asset_id] });
  expect(await members(ids.other)).toEqual([assets[3].asset_id]);
  expect(await members(ids.trips)).toEqual([assets[0].asset_id, assets[1].asset_id].sort());
});

test("from a parent showing its subfolders' photos, a photo leaves the subfolder too", async () => {
  // Trips shows Japan's photo 2 as well.
  await open("Trips", 3);
  await expect(w().getByTestId("toolbar-subfolders")).toHaveAttribute("aria-pressed", "true");
  await photo(assets[2]).click();
  await photo(assets[2]).click({ button: "right" });
  await w().getByText("Move to Collection", { exact: true }).hover();
  await w().locator(`[data-menu-folder='${ids.other}']`).click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
  expect(await members(ids.japan)).toEqual([]);
  expect(await members(ids.other)).toEqual([assets[2].asset_id, assets[3].asset_id].sort());
  // Shown again, it stays gone.
  await open("Trips", 2);
  await undoFor("Moved 1 photo to “Other”").click();
  await expect(cards()).toHaveCount(3, { timeout: 10_000 });
  expect(await members(ids.japan)).toEqual([assets[2].asset_id]);
});

test("into a collection under the one on screen, the photo stays in view", async () => {
  await open("Trips", 3);
  await photo(assets[0]).click();
  await photo(assets[0]).click({ button: "right" });
  await w().getByText("Move to Collection", { exact: true }).hover();
  await w().locator(`[data-menu-folder='${ids.japan}']`).click();
  await expect(w().getByText("Moved 1 photo to “Japan”")).toBeVisible({ timeout: 10_000 });
  // Out of Trips itself, into Japan: Trips (with Japan's photos) still shows it.
  await expect(cards()).toHaveCount(3);
  await expect(photo(assets[0])).toBeVisible();
  expect(await members(ids.japan)).toEqual([assets[0].asset_id, assets[2].asset_id].sort());
});
