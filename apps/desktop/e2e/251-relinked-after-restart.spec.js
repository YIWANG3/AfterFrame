// Originals that are somewhere else than where they were imported from: linked
// again in the app (Relink, Relink from Folder, Locate Folder) or by an agent
// (the same three), or taken there by Move Files To…. The app reads originals
// only from folders it was told of (electron/media/allowlist.js), and what a
// relink told it was forgotten when it quit: from the next start the lightbox
// stayed on the preview. So all are moved in one run and looked at in the next.
//
// Only fresh temp files are moved.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards, callToolOk, waitForMcp } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

let ctx;
let root;

const w = () => ctx.window;
const inApp = (method, options) => w().evaluate(([name, value]) => window.mediaWorkspace[name](value), [method, options]);
const byAgent = (action, options) => callToolOk(ctx.mcpPort, "maintain_library", { action, ...options });
const place = ({ to, name }) => path.join(to, name);

// Each one's photo is in a folder of its own, `from`, that goes to `to`.
const WAYS = {
  "Relink": (photo) => inApp("relinkAsset", { assetId: photo.id, newPath: place(photo) }),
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

async function launch(options) {
  // Without the GPU the original is an <img>, which says whether it loaded.
  ctx = await launchApp({ testName: "relinked-after-restart", lightboxGpu: false, ...options });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async () => {
  test.setTimeout(150_000); // two launches + an import, slower on CI
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-relinked-")));
  for (const [i, photo] of photos.entries()) {
    photo.from = path.join(root, "Library", `shoot-${i}`);
    photo.to = path.join(root, "Archive", `moved-${i}`);
    fs.mkdirSync(photo.from, { recursive: true });
    await writeUniqueJpeg(path.join(photo.from, photo.name));
  }
  await launch();
  await waitForMcp(ctx.mcpPort);
  await importThroughToolbar(ctx.app, w(), photos.map(({ from, name }) => path.join(from, name)));
  for (const photo of photos) {
    const card = w().locator(`[data-gallery-item='true']${byImagePath(path.join(photo.from, photo.name))}`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    photo.id = await card.getAttribute("data-asset-id");
  }
  await expect.poll(() => inApp("getImportStatus").then((status) => !!status?.running), { timeout: 30_000, intervals: [250] }).toBe(false);

  for (const photo of photos) {
    // Move Files To… moves the file itself; the others are told of one that was.
    fs.mkdirSync(photo.way === "Move Files To…" ? photo.to : path.dirname(photo.to), { recursive: true });
    if (photo.way !== "Move Files To…") fs.renameSync(photo.from, photo.to);
    photo.outcome = await WAYS[photo.way](photo);
    // Never part of the library.
    await writeUniqueJpeg(path.join(photo.to, "neighbour.jpg"));
  }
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
    expect(detailed.image_path, JSON.stringify(photo.outcome)).toBe(place(photo));
    await w().locator(`[data-gallery-item='true'][data-asset-id='${photo.id}']`).dblclick();
    const detail = w().locator("[data-lightbox-viewport='true'] [data-lightbox-layer='detail']");
    await expect(detail).toHaveAttribute("src", new RegExp(path.basename(photo.to)));
    await expect(detail).toHaveCSS("visibility", "visible", { timeout: 10_000 });
    expect(await detail.evaluate((img) => img.naturalWidth)).toBe(480);
    await w().keyboard.press("Escape");
    await expect(w().locator("[data-lightbox-viewport='true']")).toHaveCount(0);
  });
}
