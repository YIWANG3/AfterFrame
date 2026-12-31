// Photos whose files were moved on disk, linked again by an agent
// (maintain_library relink, relink_from_folder, locate_folder): the lightbox
// shows the originals from their new places at once, as after a relink made in
// the app. The app reads originals only from folders it was told of
// (electron/media/allowlist.js), and a new place is one of them only when the
// relink says so.
//
// Only fresh temp files are moved.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards, callToolOk, waitForMcp } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

// How the agent is told where the file `name`, once in `from`, is now.
const WAYS = {
  relink: ({ id, to, name }) => ({ asset_id: id, new_path: path.join(to, name) }),
  relink_from_folder: ({ to }) => ({ dir: to }),
  locate_folder: ({ from, to }) => ({ old_dir: from, dir: to }),
};

let ctx;
let root;
const photos = {}; // by the action it is linked again with: { id, name, from }

const w = () => ctx.window;
const cardById = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);

// The photo opened in the lightbox shows its original, `file`, over the preview.
async function expectOriginalShown(id, file) {
  await cardById(id).dblclick();
  const detail = w().locator("[data-lightbox-viewport='true'] [data-lightbox-layer='detail']");
  await expect(detail).toHaveAttribute("src", new RegExp(path.basename(path.dirname(file))));
  await expect(detail).toHaveCSS("visibility", "visible", { timeout: 10_000 });
  expect(await detail.evaluate((img) => img.naturalWidth)).toBe(480);
  await w().keyboard.press("Escape");
  await expect(w().locator("[data-lightbox-viewport='true']")).toHaveCount(0);
}

test.beforeAll(async () => {
  test.setTimeout(120_000); // launch + an import, slower on CI
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-agent-moved-")));
  for (const action of Object.keys(WAYS)) {
    const from = path.join(root, "Library", action);
    fs.mkdirSync(from, { recursive: true });
    photos[action] = { from, name: `Moved_${action}.jpg` };
    await writeUniqueJpeg(path.join(from, photos[action].name));
  }
  // Without the GPU the original is an <img>, which says whether it loaded.
  ctx = await launchApp({ testName: "agent-moved", lightboxGpu: false });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await waitForMcp(ctx.mcpPort);
  const files = Object.values(photos).map(({ from, name }) => path.join(from, name));
  await importThroughToolbar(ctx.app, w(), files);
  for (const photo of Object.values(photos)) {
    const card = w().locator(`[data-gallery-item='true']${byImagePath(path.join(photo.from, photo.name))}`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    photo.id = await card.getAttribute("data-asset-id");
  }
  await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), {
    timeout: 30_000, intervals: [250],
  }).toBe(false);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

for (const [action, told] of Object.entries(WAYS)) {
  test(`${action} by an agent: the lightbox shows the original from where it is now`, async () => {
    const { id, name, from } = photos[action];
    await expectOriginalShown(id, path.join(from, name));

    const to = path.join(root, "Archive", `moved-${action}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    // relink_from_folder looks for the photos known to be missing.
    if (action === "relink_from_folder") await callToolOk(ctx.mcpPort, "maintain_library", { action: "verify_assets" });
    const result = await callToolOk(ctx.mcpPort, "maintain_library", { action, ...told({ id, name, from, to }) });
    expect(action === "relink" ? result.status : result.relinked, JSON.stringify(result)).toBe(action === "relink" ? "relinked" : 1);

    await expectOriginalShown(id, path.join(to, name));
  });
}
