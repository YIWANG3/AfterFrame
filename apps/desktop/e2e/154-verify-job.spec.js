// File ▸ Verify Files runs as a job (docs/review/2026-12-05-前后台资源争用梳理.md,
// B3). It was one sidecar request: on a network share a large library took
// half a minute and more, and every grid page and every click in the
// Inspector waited behind it, with nothing on screen to say why. Now it
// shows with the other jobs, says how far it is, can be cancelled (which
// changes nothing), and browsing goes on while it runs.
//
// A large library on a slow share is stood in for by
// AFTERFRAME_E2E_VERIFY_CHUNK_DELAY_MS, how long Verify takes over each
// chunk of files.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe.configure({ mode: "serial" });

let ctx;
let root;
let kept;
let gone;
let goneBytes;
// The files' modification time, to the second: a file put back is put back
// as it was. One put back changed (another time) is a changed original, and
// the grid reads it again by itself when it checks its card (galleryRepair.js),
// which marks it there whatever Verify does.
const stamp = new Date(Math.floor(Date.now() / 1000 - 3600) * 1000);

const w = () => ctx.window;
const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
const verifyCard = () => w().getByTestId("job-dock-card").filter({ hasText: "Verify Files" });
// What the catalog holds of a photo's original: stored, not checked again
// (the Missing view checks the library afresh on its first page).
const stored = (file) => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }))
  .then((rows) => rows.find((row) => row.image_path === file)?.exists_on_disk);
const menu = (top, label) => ctx.app.evaluate(({ Menu, BrowserWindow }, [topLabel, itemLabel]) => {
  const item = Menu.getApplicationMenu()?.items.find((entry) => entry.label === topLabel)
    ?.submenu?.items.find((entry) => entry.label === itemLabel);
  if (!item) return false;
  const win = BrowserWindow.getAllWindows()[0];
  item.click(undefined, win, win?.webContents);
  return true;
}, [top, label]);
const verifyFiles = () => menu("File", "Verify Files");

test.beforeAll(async () => {
  test.setTimeout(120_000);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-verify-")));
  kept = path.join(root, "Verify_kept.jpg");
  gone = path.join(root, "Verify_gone.jpg");
  for (const file of [kept, gone]) {
    await writeUniqueJpeg(file);
    fs.utimesSync(file, stamp, stamp);
  }
  ctx = await launchApp({ testName: "verify-job", env: { AFTERFRAME_E2E_VERIFY_CHUNK_DELAY_MS: "4000" } });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await importThroughToolbar(ctx.app, w(), [kept, gone]);
  for (const file of [kept, gone]) await expect(card(file)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
    .toBe(false);
  // Deleted outside the app.
  goneBytes = fs.readFileSync(gone);
  fs.rmSync(gone);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("Verify Files shows how far it is, leaves browsing alone, then says what is missing", async () => {
  expect(await verifyFiles()).toBe(true);
  await expect(verifyCard()).toBeVisible({ timeout: 5_000 });

  // While it runs, the grid and the Inspector answer as they do when nothing runs.
  const timings = await w().evaluate(async () => {
    const out = [];
    const timed = async (call) => {
      const t = performance.now();
      const result = await call();
      out.push(Math.round(performance.now() - t));
      return result;
    };
    const rows = await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 5 }));
    for (const row of rows) {
      await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 60 }));
      await timed(() => window.mediaWorkspace.getAssetDetailById(row.asset_id));
    }
    return out;
  });
  expect(Math.max(...timings), `grid pages and details, ms: ${timings.join(", ")}`).toBeLessThan(1_500);
  await card(kept).click();
  await expect(w().getByTestId("inspector-source-path").first()).toHaveAttribute("data-path", kept, { timeout: 3_000 });
  await expect(verifyCard()).toBeVisible();

  await expect(w().getByText("1 file missing", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(verifyCard()).toHaveCount(0);
  expect([await stored(gone), await stored(kept)]).toEqual([false, true]);
});

test("cancelled, it changes nothing; run to the end, it finds the file back", async () => {
  // Put back as it was, as a restore from a backup does.
  fs.writeFileSync(gone, goneBytes);
  fs.utimesSync(gone, stamp, stamp);
  // The grid sees it back (a refresh asks about the cards in view again)
  // without writing anything: only Verify does.
  await expect(card(gone).locator("[data-source-state='missing']")).toHaveCount(1);
  expect(await menu("View", "Refresh")).toBe(true);
  await expect(card(gone).locator("[data-source-state='missing']")).toHaveCount(0, { timeout: 15_000 });
  expect(await stored(gone)).toBe(false);
  expect(await verifyFiles()).toBe(true);
  await expect(verifyCard()).toBeVisible({ timeout: 5_000 });
  await verifyCard().getByRole("button", { name: "Cancel" }).click();
  await expect(verifyCard()).toHaveCount(0, { timeout: 15_000 });
  const cancelled = await w().evaluate(() => window.mediaWorkspace.getVerifyStatus());
  expect(cancelled.status).toBe("cancelled");
  expect(await stored(gone)).toBe(false);

  expect(await verifyFiles()).toBe(true);
  await expect(w().getByText("All files present", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(w().getByText("Checked", { exact: false }).filter({ hasText: "recovered 1" })).toBeVisible();
  expect(await stored(gone)).toBe(true);
});
