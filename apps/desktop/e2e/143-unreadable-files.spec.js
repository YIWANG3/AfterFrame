// A file the folder lists but the import can't open is left out and named,
// and the rest of the folder imports. Here it has no read permission; on a
// network drive it can be a name the drive lists and won't open (a
// decomposed "ã" over SMB). That one file used to end the whole import with
// "No such file or directory", after it had walked every folder.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

const IMAGES = path.resolve(__dirname, "fixtures", "test-images");

let ctx;
const dirs = [];

function newDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-unreadable-")));
  dirs.push(dir);
  return dir;
}

const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function importFolder(dir, timeout) {
  let status = await callTool("import_directory", { image_dirs: [dir] });
  const deadline = Date.now() + timeout;
  while (!status.done && Date.now() < deadline) {
    await sleep(1500);
    const job = await callTool("get_job_status", { job_id: status.job_id });
    status = { ...status, done: !job.running, status: job.status, error: job.error, result: job.result };
  }
  return status;
}

test.skip(process.platform === "win32", "chmod doesn't make a file unreadable on Windows");

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "unreadable-files" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("an unreadable file is named and the rest of the folder imports", async () => {
  test.setTimeout(90_000);
  const dir = newDir();
  const files = { "locked-a.jpg": "001-red.jpg", "locked-b.jpg": "002-orange.jpg", "locked-c.jpg": "003-yellow.jpg" };
  for (const [name, source] of Object.entries(files)) fs.copyFileSync(path.join(IMAGES, source), path.join(dir, name));
  // The one in the middle: the files after it must still come in.
  fs.chmodSync(path.join(dir, "locked-b.jpg"), 0o000);

  const status = await importFolder(dir, 60_000);
  expect(status.status, JSON.stringify(status)).toBe("succeeded");
  const resolve = (status.result?.phase_results || []).find((p) => p?.result && typeof p.result.already_in_catalog === "number").result;
  expect(resolve.unreadable).toEqual({ count: 1, paths: [path.join(dir, "locked-b.jpg")] });
  expect(resolve.newly_added).toBe(2);

  const { assets } = await callTool("search_assets", { query: "locked", limit: 10 });
  expect(assets.map((asset) => path.basename(asset.image_path)).sort()).toEqual(["locked-a.jpg", "locked-c.jpg"]);

  // The summary names it and says the rest came in.
  const toast = ctx.window.getByTestId("toast-card").filter({ hasText: "Couldn't read 1 file" });
  await expect(toast).toBeVisible({ timeout: 10_000 });
  await expect(toast).toContainText("locked-b.jpg");
  await expect(toast).toContainText("The rest were imported");
});

// Quick Look, asked for the thumbnail when the video helper has none, never
// returns on a video macOS can't read (a damaged file, any MKV or WebM): the
// import then stood still for its 90 s timeout.
test("a video macOS can't read doesn't hold the import up", async () => {
  test.setTimeout(90_000);
  const dir = newDir();
  fs.writeFileSync(path.join(dir, "damaged-clip.mkv"), Buffer.alloc(64 * 1024, "not a video "));
  fs.copyFileSync(path.join(IMAGES, "004-green.jpg"), path.join(dir, "damaged-neighbour.jpg"));

  const status = await importFolder(dir, 45_000);
  expect(status.status, JSON.stringify(status)).toBe("succeeded");

  // Both are in the library, the video without a thumbnail.
  const { assets } = await callTool("search_assets", { query: "damaged", limit: 10 });
  expect(assets.map((asset) => path.basename(asset.image_path)).sort()).toEqual(["damaged-clip.mkv", "damaged-neighbour.jpg"]);
});
