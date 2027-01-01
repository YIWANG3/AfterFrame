// Nested folders: a folder inside a folder, any depth. The sidebar shows them
// as a tree (open / close, a subfolder made from a row's right-click menu, a
// folder dragged onto another to nest it, dragged to the top-level zone to
// bring it back out); a parent shows its subfolders' photos until the
// toolbar switch says this folder only (remembered); the right-click submenu,
// the folder page and the MCP tools reach every level; deleting a folder
// takes the folders under it, and the tree survives a restart.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const scroll = () => w().getByTestId("sidebar-folder-scroll");
const row = (name) => scroll().locator("[data-collection-id]").filter({ has: w().locator("span.truncate", { hasText: new RegExp(`^${name}$`) }) });
const rowNames = () => scroll().locator("[data-collection-id]").evaluateAll((rows) => rows.map((r) => `${r.dataset.folderDepth}:${r.querySelector("span.truncate")?.textContent}`));
const cards = () => galleryCards(w());
const folders = async () => {
  const { collections } = await callTool("manage_collections", { action: "list" });
  return Object.fromEntries(collections.filter((c) => c.kind === "manual").map((c) => [c.name, c]));
};

let assets;

async function newTopLevelFolder(name) {
  await w().getByTitle("New collection", { exact: true }).click();
  const field = scroll().locator("input");
  await field.fill(name);
  await field.press("Enter");
  await expect(row(name)).toBeVisible({ timeout: 15_000 });
}

async function newSubfolder(parentName, name) {
  await row(parentName).click({ button: "right" });
  await w().locator("[data-menu-item='new-subfolder']").click();
  const field = w().getByTestId("sidebar-new-subfolder").locator("input");
  await field.fill(name);
  await field.press("Enter");
  await expect(row(name)).toBeVisible({ timeout: 15_000 });
}

// Electron hands drags to the OS, so the DOM events are dispatched directly
// (helpers/folder-order.js does the same). `at` is the fraction of the target
// row's height: 0.5 is its middle (into), near 0 or 1 its edges (before / after).
async function dragFolderOnto(sourceName, target, { at = 0.5 } = {}) {
  const transfer = await w().evaluateHandle(() => new DataTransfer());
  await row(sourceName).dispatchEvent("dragstart", { dataTransfer: transfer });
  const box = await target.boundingBox();
  const point = { clientX: box.x + 24, clientY: box.y + box.height * at };
  await target.dispatchEvent("dragover", { dataTransfer: transfer, ...point });
  return {
    transfer,
    drop: async () => {
      await target.dispatchEvent("drop", { dataTransfer: transfer, ...point });
      await row(sourceName).dispatchEvent("dragend", { dataTransfer: transfer });
      await transfer.dispose();
    },
    cancel: async () => {
      await row(sourceName).dispatchEvent("dragend", { dataTransfer: transfer });
      await transfer.dispose();
    },
  };
}

async function dropPhotoOn(assetId, target) {
  const transfer = await w().evaluateHandle((id) => {
    const data = new DataTransfer();
    data.setData("application/x-media-workspace-asset", JSON.stringify({ assetIds: [id] }));
    return data;
  }, assetId);
  await target.dispatchEvent("dragover", { dataTransfer: transfer });
  await target.dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "nested-folders" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  ({ assets } = await callTool("search_assets", { limit: 3, sort: "captured-desc" }));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a subfolder is made from a row; the tree opens and closes", async () => {
  await newTopLevelFolder("Trips");
  await newSubfolder("Trips", "Japan");
  await newSubfolder("Japan", "Kyoto");
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Japan", "2:Kyoto"]);
  await expect(row("Trips")).toHaveAttribute("data-folder-expanded", "true");
  // Close Trips: everything under it goes; open it again.
  await row("Trips").locator("[data-folder-toggle]").click();
  await expect.poll(rowNames).toEqual(["0:Trips"]);
  await row("Trips").locator("[data-folder-toggle]").click();
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Japan", "2:Kyoto"]);
  const tree = await folders();
  expect(tree.Kyoto.path).toBe("Trips / Japan / Kyoto");
  expect(tree.Kyoto.depth).toBe(2);

  // The chevron sits after the count, at the row's right end, and only where
  // there is something to open. Nothing is left of the icon, so a top-level
  // row starts at the row's own padding, nested folders or not.
  const trips = row("Trips");
  const toggleBox = await trips.locator("[data-folder-toggle]").boundingBox();
  const countBox = await trips.locator("span.tabular-nums").boundingBox();
  expect(toggleBox.x).toBeGreaterThanOrEqual(countBox.x + countBox.width);
  await expect(row("Kyoto").locator("[data-folder-toggle]")).toHaveCount(0);
  const rowBox = await trips.boundingBox();
  const iconBox = await trips.locator("svg").first().boundingBox();
  expect(iconBox.x - rowBox.x).toBeCloseTo(10, 0);
  // A row's actions are in its right-click menu, and nowhere on the row.
  await expect(row("Kyoto").locator("button")).toHaveCount(0);
  await row("Kyoto").click({ button: "right" });
  // New Subcollection, Export CSV, Export as Folders, Copy Files To…, Move Files To…, Annotate, Rename,
  // Move to… (e2e/119), Delete, and local OCR where supported.
  const menu = w().getByTestId("sidebar-folder-menu");
  const withOcr = ["darwin", "win32"].includes(process.platform);
  await expect(menu.locator("[data-menu-item]")).toHaveCount(withOcr ? 11 : 10);
  await expect(menu.locator("[data-menu-item='unlink-raws']")).toHaveText("Unlink RAWs…");
  await expect(menu.locator("[data-menu-item='export-tree']")).toHaveText("Export Collection as Folders…");
  await expect(menu.locator("[data-menu-item='export-csv']")).toHaveText("Export Collection as CSV…");
  await expect(menu.locator("[data-menu-item='local-text']")).toHaveCount(withOcr ? 1 : 0);
  await w().keyboard.press("Escape");
  await expect(w().getByTestId("sidebar-folder-menu")).toHaveCount(0);
  expect(tree.Japan.parent_collection_id).toBe(tree.Trips.collection_id);
});

test("a parent shows its subfolders' photos until the switch says this folder only", async () => {
  await dropPhotoOn(assets[0].asset_id, row("Kyoto"));
  await expect(row("Kyoto").locator("span.tabular-nums")).toHaveText("1", { timeout: 10_000 });
  const tree = await folders();
  expect(tree.Trips.item_count).toBe(0);
  expect(tree.Trips.subtree_count).toBe(1);
  // A closed folder counts everything under it.
  await row("Trips").locator("[data-folder-toggle]").click();
  await expect(row("Trips").locator("span.tabular-nums")).toHaveText("1");
  await row("Trips").locator("[data-folder-toggle]").click();
  await expect(row("Trips").locator("span.tabular-nums")).toHaveText("0");

  await row("Trips").click();
  await expect(w().getByTestId("gallery-title")).toHaveText("Trips");
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  const toggle = w().getByTestId("toolbar-subfolders");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(cards()).toHaveCount(0, { timeout: 10_000 });
  // The choice follows into the next folder; the title says where it is.
  await row("Japan").click();
  await expect(w().getByTestId("gallery-title")).toHaveText("Trips / Japan");
  await expect(w().getByTestId("toolbar-subfolders")).toHaveAttribute("aria-pressed", "false");
  await expect(cards()).toHaveCount(0);
  await w().getByTestId("toolbar-subfolders").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  // A leaf has nothing to switch.
  await row("Kyoto").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  await expect(w().getByTestId("toolbar-subfolders")).toHaveCount(0);
});

test("dragging a folder into another nests it; the top-level zone brings it back; a cycle is refused", async () => {
  await newTopLevelFolder("Europe");
  await expect.poll(rowNames).toEqual(["0:Europe", "0:Trips", "1:Japan", "2:Kyoto"]);
  const into = await dragFolderOnto("Europe", row("Trips"));
  await expect(row("Trips")).toHaveAttribute("data-folder-insertion", "into");
  await into.drop();
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Europe", "1:Japan", "2:Kyoto"]);
  let tree = await folders();
  expect(tree.Europe.parent_collection_id).toBe(tree.Trips.collection_id);

  // Into itself or one of its own folders: no marker, nothing moves.
  const refused = await dragFolderOnto("Trips", row("Kyoto"));
  await expect(row("Kyoto")).not.toHaveAttribute("data-folder-insertion", /.*/);
  await refused.drop();
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Europe", "1:Japan", "2:Kyoto"]);

  // Back out: the zone under the rows shows while a folder drags.
  const transfer = await w().evaluateHandle(() => new DataTransfer());
  await row("Europe").dispatchEvent("dragstart", { dataTransfer: transfer });
  const zone = w().locator("[data-folder-root-zone]");
  await expect(zone).toBeVisible();
  await zone.dispatchEvent("dragover", { dataTransfer: transfer });
  await expect(zone).toHaveAttribute("data-active", "true");
  await zone.dispatchEvent("drop", { dataTransfer: transfer });
  await row("Europe").dispatchEvent("dragend", { dataTransfer: transfer });
  await transfer.dispose();
  await expect.poll(rowNames).toEqual(["0:Europe", "0:Trips", "1:Japan", "2:Kyoto"]);
  tree = await folders();
  expect(tree.Europe.parent_collection_id).toBeNull();
  // A same-level drop at the edge of a row still reorders (custom order).
  const after = await dragFolderOnto("Europe", row("Trips"), { at: 0.95 });
  await expect(row("Trips")).toHaveAttribute("data-folder-insertion", "after");
  await after.drop();
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Japan", "2:Kyoto", "0:Europe"]);
});

test("the right-click submenu and the folder page reach nested folders", async () => {
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await expect(cards().nth(1)).toBeVisible({ timeout: 10_000 });
  const second = w().locator(`[data-asset-id="${assets[1].asset_id}"]`);
  await second.click();
  await second.click({ button: "right" });
  await w().getByText("Add to Collection", { exact: true }).hover();
  const kyoto = w().getByRole("button", { name: "Kyoto", exact: true });
  await expect(kyoto).toHaveAttribute("data-folder-depth", "2");
  await kyoto.click();
  await expect(row("Kyoto").locator("span.tabular-nums")).toHaveText("2", { timeout: 10_000 });

  await w().getByTestId("sidebar-more-collections").click();

  await w().getByTestId("sidebar-manage-folders").click();
  await expect(w().getByTestId("manager-tab-collections")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
  const card = (name) => w().locator("[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: new RegExp(`^${name}$`) }) });
  await expect(card("Kyoto").locator("[data-folder-location]")).toHaveText("Trips / Japan");
  await expect(card("Trips").locator("[data-folder-location]")).toHaveCount(0);
  // Move to… the top level, then back under Japan.
  await card("Kyoto").click({ button: "right" });
  await w().locator("[data-menu-item='move']").click();
  await w().locator("[data-testid='folders-move-menu'] [data-move-target='root']").click();
  await expect(card("Kyoto").locator("[data-folder-location]")).toHaveCount(0, { timeout: 10_000 });
  const tree = await folders();
  expect(tree.Kyoto.parent_collection_id).toBeNull();
  await card("Kyoto").click({ button: "right" });
  await w().locator("[data-menu-item='move']").click();
  await w().locator(`[data-testid='folders-move-menu'] [data-move-target='${tree.Japan.collection_id}']`).click();
  await expect(card("Kyoto").locator("[data-folder-location]")).toHaveText("Trips / Japan", { timeout: 10_000 });
  // The list view says where each folder sits.
  await w().getByTestId("folders-view-list").click();
  const japanRow = w().getByTestId("folders-list").locator("tr[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: /^Japan$/ }) });
  await expect(japanRow.locator("td").nth(3)).toHaveText("Trips");
  // A folder holding only subfolders counts theirs, as the closed sidebar
  // row does: Trips has no photo of its own.
  const tripsRow = w().getByTestId("folders-list").locator("tr[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: /^Trips$/ }) });
  await expect(tripsRow.locator("td").nth(4)).toHaveText("2");
  await w().getByTestId("folders-view-grid").click();
  // …and its card shows their photos and count, not "Empty".
  await expect(card("Trips").locator("[data-folder-meta]")).toHaveText(/^2 items/);
  await expect(card("Trips").locator("[data-cover-count]")).toHaveAttribute("data-cover-count", "2");
  await expect(card("Japan").locator("[data-folder-meta]")).toHaveText(/^2 items/);
});

test("moving a folder together with one under it keeps the one under it in place", async () => {
  // Still on the folder page from the test above. Japan and Kyoto (inside
  // Japan) chosen together and moved: Japan goes, Kyoto goes along inside it,
  // as in Finder, rather than being pulled out next to it.
  const card = (name) => w().locator("[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: new RegExp(`^${name}$`) }) });
  const tree = await folders();
  await card("Japan").click();
  await card("Kyoto").click({ modifiers: ["ControlOrMeta"] });
  await expect(w().getByTestId("folders-selection-bar")).toContainText("2");
  await card("Japan").click({ button: "right" });
  await w().locator("[data-menu-item='move']").click();
  await w().locator(`[data-testid='folders-move-menu'] [data-move-target='${tree.Europe.collection_id}']`).click();
  await expect(card("Japan").locator("[data-folder-location]")).toHaveText("Europe", { timeout: 10_000 });
  await expect(card("Kyoto").locator("[data-folder-location]")).toHaveText("Europe / Japan");
  const after = await folders();
  expect(after.Japan.parent_collection_id).toBe(tree.Europe.collection_id);
  expect(after.Kyoto.parent_collection_id).toBe(tree.Japan.collection_id);
  // Back where the tests below expect it.
  await w().keyboard.press("Escape");
  await expect(w().getByTestId("folders-selection-bar")).toHaveCount(0);
  await card("Japan").click({ button: "right" });
  await w().locator("[data-menu-item='move']").click();
  await w().locator(`[data-testid='folders-move-menu'] [data-move-target='${tree.Trips.collection_id}']`).click();
  await expect(card("Japan").locator("[data-folder-location]")).toHaveText("Trips", { timeout: 10_000 });
  await w().keyboard.press("Escape");
});

test("the MCP tools make, move and browse nested folders", async () => {
  const tree = await folders();
  const asia = await callTool("manage_collections", { action: "create", name: "Asia", parent_id: tree.Trips.collection_id });
  expect(asia.parent_collection_id).toBe(tree.Trips.collection_id);
  expect((await folders()).Asia.path).toBe("Trips / Asia");
  const moved = await callTool("manage_collections", { action: "move", collection_id: asia.collection_id, parent_id: tree.Japan.collection_id });
  expect(moved.moved).toBe(true);
  expect((await folders()).Asia.path).toBe("Trips / Japan / Asia");
  await expect(callTool("manage_collections", { action: "move", collection_id: tree.Trips.collection_id, parent_id: tree.Kyoto.collection_id })).rejects.toThrow(/into itself/);
  await callTool("manage_collections", { action: "move", collection_id: asia.collection_id });
  expect((await folders()).Asia.parent_collection_id).toBeNull();
  await callTool("manage_collections", { action: "delete", collection_id: asia.collection_id });

  const direct = await callTool("manage_collections", { action: "browse", collection_id: tree.Trips.collection_id });
  expect(direct.count).toBe(0);
  const whole = await callTool("manage_collections", { action: "browse", collection_id: tree.Trips.collection_id, include_descendants: true });
  expect(whole.assets.map((a) => a.asset_id).sort()).toEqual([assets[0].asset_id, assets[1].asset_id].sort());
  const found = await callTool("search_assets", { collection_id: tree.Trips.collection_id, include_descendants: true });
  expect(found.count).toBe(2);
  expect((await callTool("search_assets", { collection_id: tree.Trips.collection_id })).count).toBe(0);
  const list = (await callTool("manage_collections", { action: "list" })).collections.find((c) => c.name === "Trips");
  expect(list).toMatchObject({ item_count: 0, subtree_count: 2, depth: 0, path: "Trips" });
});

test("the tree, what is open and the switch survive a restart", async () => {
  // Switch Trips to this folder only, so the remembered choice can be seen.
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Trips").click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
  await w().getByTestId("toolbar-subfolders").click();
  await expect(cards()).toHaveCount(0, { timeout: 10_000 });
  await row("Japan").locator("[data-folder-toggle]").click();
  await expect.poll(rowNames).toEqual(["0:Trips", "1:Japan", "0:Europe"]);

  await collectCoverage(ctx.app);
  await ctx.app.close();
  ctx = await launchApp({ testName: "nested-folders", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
  // On Trips, where it was left.
  await expect(w().getByTestId("gallery-title")).toHaveText("Trips", { timeout: 15_000 });
  await expect.poll(rowNames, { timeout: 20_000 }).toEqual(["0:Trips", "1:Japan", "0:Europe"]);
  const tree = await folders();
  expect(tree.Kyoto.path).toBe("Trips / Japan / Kyoto");
  await row("Trips").click();
  await expect(w().getByTestId("toolbar-subfolders")).toHaveAttribute("aria-pressed", "false");
  await expect(cards()).toHaveCount(0);
  await w().getByTestId("toolbar-subfolders").click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
});

test("removing a photo from a parent showing its subfolders' photos takes it out of them too", async () => {
  // A photo that only Kyoto holds, seen from Trips (subfolders showing).
  const tree = await folders();
  await callTool("manage_collections", { action: "add_items", collection_id: tree.Kyoto.collection_id, asset_ids: [assets[2].asset_id] });
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Trips").click();
  await expect(w().getByTestId("toolbar-subfolders")).toHaveAttribute("aria-pressed", "true");
  await expect(cards()).toHaveCount(3, { timeout: 10_000 });
  const photo = w().locator(`[data-asset-id="${assets[2].asset_id}"]`);
  await photo.click();
  await photo.click({ button: "right" });
  // The menu says where it goes from; before, it said "Remove from Collection",
  // took nothing out (Trips itself never held it), and the photo came back.
  await w().getByRole("button", { name: "Remove from Collection and Those Inside", exact: true }).click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
  const kyoto = await callTool("manage_collections", { action: "browse", collection_id: tree.Kyoto.collection_id });
  expect(kyoto.assets.map((a) => a.asset_id)).not.toContain(assets[2].asset_id);
  // Still gone when the folder is shown again.
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Trips").click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
  await expect(photo).toHaveCount(0);

  // This folder only: the plain label, and only Trips' own photos go.
  await w().getByTestId("toolbar-subfolders").click();
  await callTool("manage_collections", { action: "add_items", collection_id: tree.Trips.collection_id, asset_ids: [assets[2].asset_id] });
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Trips").click();
  await expect(cards()).toHaveCount(1, { timeout: 10_000 });
  await photo.click();
  await photo.click({ button: "right" });
  await expect(w().getByRole("button", { name: "Remove from Collection and Those Inside", exact: true })).toHaveCount(0);
  await w().getByRole("button", { name: "Remove from Collection", exact: true }).click();
  await expect(cards()).toHaveCount(0, { timeout: 10_000 });
  await w().getByTestId("toolbar-subfolders").click();
  await expect(cards()).toHaveCount(2, { timeout: 10_000 });
});

test("deleting a folder takes the folders under it; the photos stay", async () => {
  const before = (await callTool("get_catalog_info", {})).asset_count ?? null;
  // The sidebar asks first when there are folders inside, and, as these hold
  // photos no other folder does, what becomes of them (e2e/83 takes the other answers).
  await row("Japan").click({ button: "right" });
  await w().locator("[data-menu-item='delete']").click();
  await expect(w().getByText("Delete “Japan”?")).toBeVisible();
  await expect(w().getByText(/The 1 collection inside it goes too/)).toBeVisible();
  await w().getByRole("button", { name: "Delete Collection Only", exact: true }).click();
  await expect.poll(rowNames, { timeout: 10_000 }).toEqual(["0:Trips", "0:Europe"]);
  const tree = await folders();
  expect(Object.keys(tree).sort()).toEqual(["Europe", "Trips"]);
  // Both photos are still in the library.
  const all = await callTool("search_assets", { limit: 1000 });
  expect(all.assets.map((a) => a.asset_id)).toEqual(expect.arrayContaining([assets[0].asset_id, assets[1].asset_id]));
  if (before != null) expect((await callTool("get_catalog_info", {})).asset_count).toBe(before);

  // The folder page's confirm says so too when the selection holds a parent.
  await newSubfolder("Trips", "Japan");
  await w().getByTestId("sidebar-more-collections").click();
  await w().getByTestId("sidebar-manage-folders").click();
  const card = (name) => w().locator("[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: new RegExp(`^${name}$`) }) });
  await card("Trips").click();
  await w().getByTestId("folders-delete-selected").click();
  await expect(w().getByText("The collections inside them go too. The photos stay in the library.")).toBeVisible();
  await w().getByRole("button", { name: "Delete collection", exact: true }).click();
  await expect.poll(async () => Object.keys(await folders()).sort(), { timeout: 10_000 }).toEqual(["Europe"]);
});

// A level indents 14px while the tree is shallow; ten levels at that step
// would push the names out of the sidebar. The step shrinks so the deepest
// row on screen indents no more than a share of the list's width.
test("a deep tree keeps its names on screen: the indent step shrinks to fit", async () => {
  let parent = null;
  for (let i = 0; i < 10; i += 1) {
    const made = await callTool("manage_collections", { action: "create", name: `Deep level ${i}`, ...(parent ? { parent_id: parent } : {}) });
    parent = made.collection_id;
  }
  await expect(row("Deep level 0")).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 9; i += 1) {
    await row(`Deep level ${i}`).locator("[data-folder-toggle='closed']").click();
    await expect(row(`Deep level ${i + 1}`)).toBeVisible();
  }
  const deepest = row("Deep level 9");
  await expect(deepest).toHaveAttribute("data-folder-depth", "9");
  const indentOf = (name) => row(name).evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  const listWidth = (await scroll().boundingBox()).width;
  const indent = await indentOf("Deep level 9");
  expect(indent).toBeLessThanOrEqual(10 + listWidth * 0.28 + 1);
  // Every level still steps in from the one above it.
  expect(indent).toBeGreaterThan(await indentOf("Deep level 8"));
  expect(await indentOf("Deep level 1")).toBeGreaterThan(await indentOf("Deep level 0"));
  // And the deepest name has room to be read.
  expect((await deepest.locator("span.truncate").first().boundingBox()).width).toBeGreaterThan(40);
});
