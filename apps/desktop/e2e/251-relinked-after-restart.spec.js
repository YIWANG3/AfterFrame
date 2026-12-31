// Originals that are somewhere else than where they were imported from: linked
// again in the app (Relink, Relink from Folder, Locate Folder) or by an agent
// (the same three), or taken there by Move Files To…. The app reads originals
// only from folders it was told of (electron/media/allowlist.js), and what a
// relink told it was forgotten when it quit: from the next start the lightbox
// stayed on the preview. So all are moved in one run and looked at in the next.
// Each is allowed alone then: not the file next to it, nor one that has left the
// library since.
//
// Only fresh temp files are moved.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards, callToolOk, waitForMcp } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");

let ctx;
let root;

const w = () => ctx.window;
const inApp = (method, options) => w().evaluate(([name, value]) => window.mediaWorkspace[name](value), [method, options]);
const byAgent = (action, options) => callToolOk(ctx.mcpPort, "maintain_library", { action, ...options });
const place = ({ to, name }) => path.join(to, name);
// What the window gets for a file: 200, or 403 where the app may not read it.
const statusOf = (file) => w().evaluate(async (at) => {
  const url = `media://${at.split(/[\\/]/).map(encodeURIComponent).join("/")}`;
  return (await fetch(url)).status;
}, file);

// Each one's photo is in a folder of its own, `from`, that goes to `to`.
const WAYS = {
  "Relink": (photo) => inApp("relinkAsset", { assetId: photo.id, newPath: place(photo) }),
  // The same file on a Mac and on Windows; a Mac's library keeps this spelling.
  "Relink to a path in another case": ({ id, to, name }) => inApp("relinkAsset", {
    assetId: id, newPath: path.join(path.dirname(to), path.basename(to).toUpperCase(), name),
  }),
  "Relink from Folder": (photo) => inApp("relinkFromFolder", { assetIds: [photo.id], folder: photo.to }),
  "Locate Folder": (photo) => inApp("locateFolder", { old: photo.from, folder: photo.to }),
  "an agent's relink": (photo) => byAgent("relink", { asset_id: photo.id, new_path: place(photo) }),
  "an agent's relink_from_folder": async (photo) => {
    await byAgent("verify_assets"); // it looks for the photos known to be missing
    return byAgent("relink_from_folder", { dir: photo.to });
  },
  "an agent's locate_folder": (photo) => byAgent("locate_folder", { old_dir: photo.from, dir: photo.to }),
  "Move Files To…": (photo) => inApp("transferFiles", { mode: "move", assetIds: [photo.id], folder: photo.to }),
};
const photos = Object.keys(WAYS).map((way, i) => ({ way, name: `Moved_${i}.jpg` }));
// A shot's JPG and RAW are one photo, and go together.
const pairs = ["Locate Folder", "Move Files To…"].map((way, i) => ({ way, name: `Pair_${i}.JPG`, raw: `Pair_${i}.DNG` }));
const removed = { way: "Relink", name: "Removed.jpg" };
const all = [...photos, ...pairs, removed];

async function launch(options) {
  // Without the GPU the original is an <img>, which says whether it loaded.
  ctx = await launchApp({ testName: "relinked-after-restart", lightboxGpu: false, ...options });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async () => {
  test.setTimeout(150_000); // two launches + an import, slower on CI
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-relinked-")));
  for (const [i, photo] of all.entries()) {
    photo.from = path.join(root, "Library", `shoot-${i}`);
    photo.to = path.join(root, "Archive", `moved-${i}`);
    fs.mkdirSync(photo.from, { recursive: true });
    if (!photo.raw) await writeUniqueJpeg(path.join(photo.from, photo.name));
  }
  for (const [i, shot] of ["luna-morning", "luna-evening"].entries()) {
    fs.copyFileSync(path.join(RAW_FIXTURES, `${shot}.jpg`), path.join(pairs[i].from, pairs[i].name));
    fs.copyFileSync(path.join(RAW_FIXTURES, `${shot}.dng`), path.join(pairs[i].from, pairs[i].raw));
  }
  await launch();
  await waitForMcp(ctx.mcpPort);
  await importThroughToolbar(ctx.app, w(), all.flatMap(({ from, name, raw }) => [name, raw].filter(Boolean).map((file) => path.join(from, file))));
  for (const photo of all) {
    const card = w().locator(`[data-gallery-item='true']${byImagePath(path.join(photo.from, photo.name))}`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    photo.id = await card.getAttribute("data-asset-id");
  }
  await expect.poll(() => inApp("getImportStatus").then((status) => !!status?.running), { timeout: 30_000, intervals: [250] }).toBe(false);

  for (const photo of all) {
    // Move Files To… moves the file itself; the others are told of one that was.
    fs.mkdirSync(photo.way === "Move Files To…" ? photo.to : path.dirname(photo.to), { recursive: true });
    if (photo.way !== "Move Files To…") fs.renameSync(photo.from, photo.to);
    photo.outcome = await WAYS[photo.way](photo);
    // Never part of the library.
    await writeUniqueJpeg(path.join(photo.to, "neighbour.jpg"));
  }
  expect(await statusOf(place(removed))).toBe(200);
  const answer = await inApp("deleteImageAssets", { assetIds: [removed.id], catalogPath: ctx.catalogDir });
  expect([answer.removed.length, answer.kept.length], JSON.stringify(answer)).toEqual([1, 0]);
  await closeApp(ctx.app); // leaves the user data
  await launch({ reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

for (const photo of photos) {
  test(`after ${photo.way} and a restart the lightbox shows the original`, async () => {
    const detailed = await w().evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), photo.id);
    expect(detailed.image_path.toLowerCase(), JSON.stringify(photo.outcome)).toBe(place(photo).toLowerCase());
    const card = w().locator(`[data-gallery-item='true'][data-asset-id='${photo.id}']`);
    await card.click();
    await expect(card).toHaveAttribute("data-selected", "true");
    await w().keyboard.press("Space");
    const detail = w().locator("[data-lightbox-viewport='true'] [data-lightbox-layer='detail']");
    await expect(detail).toHaveAttribute("src", new RegExp(path.basename(photo.to), "i"));
    await expect(detail).toHaveCSS("visibility", "visible", { timeout: 10_000 });
    expect(await detail.evaluate((img) => img.naturalWidth)).toBe(480);
    await w().keyboard.press("Escape");
    await expect(w().locator("[data-lightbox-viewport='true']")).toHaveCount(0);
  });
}

for (const pair of pairs) {
  test(`after ${pair.way} and a restart the RAW of a RAW+JPG shot can be read too`, async () => {
    const detailed = await w().evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), pair.id);
    expect([detailed.image_path, detailed.pair_raw_path]).toEqual([place(pair), path.join(pair.to, pair.raw)]);
    expect(await statusOf(detailed.image_path)).toBe(200);
    expect(await statusOf(detailed.pair_raw_path)).toBe(200);
  });
}

test("after the restart the files next to them can't be read, nor one whose photo has left the library", async () => {
  for (const photo of all) expect(await statusOf(path.join(photo.to, "neighbour.jpg")), photo.way).toBe(403);
  expect(fs.existsSync(place(removed))).toBe(true);
  expect(await statusOf(place(removed))).toBe(403);
});
