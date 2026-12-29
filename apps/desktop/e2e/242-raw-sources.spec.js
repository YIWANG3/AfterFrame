// The way back from Add RAW Sources (#790, docs/raw-source-management.md): a
// folder added by mistake left its RAWs on the photos, with nothing to take
// them off. Unlink one photo, several or a collection's, each with an undo;
// match again; and remove a source in Settings.
//
// Two photos exported from two RAWs (fixtures/raw), and one with no RAW. The
// "wrong" source holds the RAWs under the same names with other bytes, the
// "right" one the RAWs themselves.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callToolOk, importAndWait, dismissToasts } = require("./helpers/app");

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");
const NAMES = ["luna-morning", "luna-evening"];
const mod = process.platform === "darwin" ? "Meta" : "Control";

let ctx;
let work; // { root, photos, wrong, right }
let ids; // file name -> asset id
const w = () => ctx.window;
const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
const card = (name) => w().locator(`[data-gallery-item='true'][data-asset-id="${ids[name]}"]`);
const menu = () => w().getByTestId("gallery-context-menu");
const item = (action) => menu().locator(`[data-gallery-action='${action}']`);
// The App's own confirmation, over Settings too.
const dialog = () => w().locator("[data-top-layer='true']").last();
const rawSource = () => w().getByTestId("inspector-raw-source");

// The RAW each photo is linked to, by its path below the work folder.
async function linked() {
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  return Object.fromEntries(rows.filter((row) => Object.values(ids).includes(row.asset_id)).map((row) => [
    path.basename(row.image_path),
    row.raw_path ? path.relative(work.root, row.raw_path).split(path.sep).join("/") : null,
  ]));
}
const WRONG = { "luna-morning.jpg": "wrong/luna-morning.dng", "luna-evening.jpg": "wrong/luna-evening.dng", "sunset.jpg": null };
const NONE = { "luna-morning.jpg": null, "luna-evening.jpg": null, "sunset.jpg": null };

async function select(name) {
  await tool("show_in_app", { asset_ids: [ids[name]] });
  await expect(w().getByTestId("inspector-asset-title")).toHaveText(name, { timeout: 10_000 });
}

test.beforeAll(async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-raw-sources-")));
  work = { root, photos: path.join(root, "photos"), wrong: path.join(root, "wrong"), right: path.join(root, "right") };
  for (const dir of [work.photos, work.wrong, work.right]) fs.mkdirSync(dir);
  for (const name of NAMES) {
    const raw = fs.readFileSync(path.join(RAW_FIXTURES, `${name}.dng`));
    fs.writeFileSync(path.join(work.right, `${name}.dng`), raw);
    // TIFF readers ignore what follows the image.
    fs.writeFileSync(path.join(work.wrong, `${name}.dng`), Buffer.concat([raw, Buffer.alloc(64)]));
    fs.copyFileSync(path.join(RAW_FIXTURES, `${name}.jpg`), path.join(work.photos, `${name}.jpg`));
  }
  await sharp({ create: { width: 640, height: 480, channels: 3, background: "#e67828" } }).jpeg().toFile(path.join(work.photos, "sunset.jpg"));

  ctx = await launchApp({ testName: "raw-sources" });
  const status = await importAndWait(ctx.mcpPort, { raw_dirs: [work.wrong], image_dirs: [work.photos] });
  expect(status.status, JSON.stringify(status)).toBe("succeeded");
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  ids = Object.fromEntries(rows.filter((row) => path.dirname(row.image_path) === work.photos).map((row) => [path.basename(row.image_path), row.asset_id]));
  expect(await linked()).toEqual(WRONG);
  await expect(card("luna-morning.jpg")).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (work) fs.rmSync(work.root, { recursive: true, force: true });
});

test("one photo: unlinked from its menu, undone, unlinked in the Inspector, matched again", async () => {
  await select("luna-morning.jpg");
  await expect(rawSource()).toContainText("luna-morning.dng");
  await card("luna-morning.jpg").click({ button: "right" });
  await expect(item("rematch-raw")).toHaveCount(0);
  await expect(item("unlink-raw")).toHaveText("Unlink RAW");
  await item("unlink-raw").click();
  await expect(w().getByText("Unlinked 1 photo from its RAW")).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText("Not linked", { exact: true })).toBeVisible({ timeout: 10_000 });
  expect(await linked()).toEqual({ ...WRONG, "luna-morning.jpg": null });
  // The file is where it was.
  expect(fs.existsSync(path.join(work.wrong, "luna-morning.dng"))).toBe(true);

  await w().getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rawSource()).toContainText("luna-morning.dng", { timeout: 10_000 });
  expect(await linked()).toEqual(WRONG);

  await w().getByTestId("inspector-unlink-raw").click();
  await expect(w().getByText("Not linked", { exact: true })).toBeVisible({ timeout: 10_000 });
  // Importing the folder again doesn't bring it back.
  await importAndWait(ctx.mcpPort, { image_dirs: [work.photos] });
  expect(await linked()).toEqual({ ...WRONG, "luna-morning.jpg": null });

  await select("luna-morning.jpg");
  await w().getByTestId("inspector-rematch-raw").click();
  await expect(rawSource()).toContainText("luna-morning.dng", { timeout: 10_000 });
  await expect(w().getByText("Found the RAW of 1 photo")).toBeVisible();
  expect(await linked()).toEqual(WRONG);
  await dismissToasts(w());
});

test("several: the menu counts only the photos with a RAW, and offers to match them again", async () => {
  await card("luna-morning.jpg").click();
  await card("luna-evening.jpg").click({ modifiers: [mod] });
  await card("sunset.jpg").click({ modifiers: [mod] });
  await card("sunset.jpg").click({ button: "right" });
  await expect(item("unlink-raw")).toHaveText("Unlink 2 Photos from Their RAWs");
  await item("unlink-raw").click();
  await expect(w().getByText("Unlinked 2 photos from their RAWs")).toBeVisible({ timeout: 10_000 });
  await expect.poll(linked).toEqual(NONE);
  await dismissToasts(w());

  // Still chosen, and drawn again without their RAWs.
  await expect.poll(async () => {
    await card("sunset.jpg").click({ button: "right" });
    const label = await item("rematch-raw").textContent({ timeout: 1_000 }).catch(() => null);
    if (!label) await w().keyboard.press("Escape");
    return label;
  }, { timeout: 15_000 }).toBe("Match RAWs Again for 2 Photos");
  await expect(item("unlink-raw")).toHaveCount(0);
  await item("rematch-raw").click();
  await expect(w().getByText("Found the RAWs of 2 photos")).toBeVisible({ timeout: 10_000 });
  await expect.poll(linked).toEqual(WRONG);

  // A photo that never had one has neither.
  await card("sunset.jpg").click();
  await card("sunset.jpg").click({ button: "right" });
  await expect(menu()).toBeVisible();
  await expect(item("unlink-raw")).toHaveCount(0);
  await expect(item("rematch-raw")).toHaveCount(0);
  await w().keyboard.press("Escape");
  await dismissToasts(w());
});

test("a collection: asks with the count, takes the ones inside along, and undoes", async () => {
  const make = async (name, parent) => (await tool("manage_collections", {
    action: "create", name, ...(parent ? { parent_id: parent } : {}),
  })).collection_id;
  const trip = await make("Trip");
  const day = await make("Day 1", trip);
  await tool("manage_collections", { action: "add_items", collection_id: trip, asset_ids: [ids["luna-morning.jpg"], ids["sunset.jpg"]] });
  await tool("manage_collections", { action: "add_items", collection_id: day, asset_ids: [ids["luna-evening.jpg"]] });
  const row = w().locator(`[data-collection-id='${trip}']`).first();
  const unlinkTrip = async () => {
    await row.click({ button: "right" });
    await w().locator("[data-menu-item='unlink-raws']").click();
  };
  await expect(row).toBeVisible({ timeout: 15_000 });

  await unlinkTrip();
  await expect(dialog()).toContainText("Unlink the RAWs in “Trip”?");
  await expect(dialog()).toContainText("2 photos will no longer be linked to their RAWs");
  await dialog().getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await linked()).toEqual(WRONG);

  await unlinkTrip();
  await dialog().getByRole("button", { name: "Unlink", exact: true }).click();
  await expect(w().getByText("Unlinked 2 photos from their RAWs")).toBeVisible({ timeout: 10_000 });
  expect(await linked()).toEqual(NONE);
  await w().getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(linked).toEqual(WRONG);
  await dismissToasts(w());
});

test("Settings lists the sources; removing the wrong one and adding the right one links the right RAWs", async () => {
  test.setTimeout(150_000);
  const openLibrarySettings = async () => {
    await w().keyboard.press("ControlOrMeta+,");
    await w().getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Library", exact: true }).click();
  };
  const source = (dir) => w().locator(`[data-raw-source$="${path.basename(dir)}"]`);
  await openLibrarySettings();
  await expect(source(work.wrong)).toContainText("2 RAWs · 2 photos linked");
  await expect(source(work.wrong)).toHaveAttribute("data-state", "present");

  await source(work.wrong).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(dialog()).toContainText("Remove the RAW source “wrong”?");
  await expect(dialog()).toContainText("2 photos will be unlinked from their RAWs here. Files on disk aren't touched.");
  await dialog().getByRole("button", { name: "Remove", exact: true }).click();
  await expect(w().getByText("Removed the RAW source “wrong”")).toBeVisible({ timeout: 20_000 });
  await expect(w().getByText("No RAW sources in this catalog yet.")).toBeVisible({ timeout: 10_000 });
  expect(await linked()).toEqual(NONE);
  expect(fs.readdirSync(work.wrong).sort()).toEqual(["luna-evening.dng", "luna-morning.dng"]);

  // The right folder, from the same place.
  await ctx.app.evaluate(({ dialog: native }, picked) => {
    native.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, work.right);
  await w().getByRole("button", { name: "Add RAW Source…" }).click();
  await expect(source(work.right)).toContainText("2 RAWs · 2 photos linked", { timeout: 60_000 });
  expect(await linked()).toEqual({ ...WRONG, "luna-morning.jpg": "right/luna-morning.dng", "luna-evening.jpg": "right/luna-evening.dng" });
});

test("an agent can do the same", async () => {
  const one = [ids["luna-morning.jpg"]];
  expect(await tool("raw_pairing", { action: "unlink", asset_ids: one, dry_run: true })).toMatchObject({ linked: 1, unlinked: 0 });
  const { batch } = await tool("raw_pairing", { action: "unlink", asset_ids: one });
  expect((await linked())["luna-morning.jpg"]).toBeNull();
  expect(await tool("raw_pairing", { action: "undo_unlink", batch })).toEqual({ restored: 1 });
  await tool("raw_pairing", { action: "unlink", asset_ids: one });
  expect(await tool("raw_pairing", { action: "rematch", asset_ids: one })).toMatchObject({ linked: 1 });
  const { sources } = await tool("raw_pairing", { action: "list_sources" });
  expect(sources).toMatchObject([{ path: work.right, raws: 2, photos: 2, unlinks: 2 }]);
  expect(await tool("raw_pairing", { action: "remove_source", path: work.right })).toMatchObject({ raws: 2, unlinked: 2 });
  expect(await linked()).toEqual(NONE);
});
