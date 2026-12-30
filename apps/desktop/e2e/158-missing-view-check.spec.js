// A view of missing originals checks the disk without holding up the rest
// of the app (docs/review/2026-12-05-前后台资源争用梳理.md, B8). Opening or
// refreshing it statted the whole library inside its first page, in the
// process that answers the grid and the Inspector: tens of seconds on a
// network share, every click waiting. The page now comes from what the
// catalog last knew at once; the check runs in the background, its bar says
// so meanwhile, and the view follows when it is over. The bar's actions wait
// for it: until then a file put back is still shown, and Remove All would
// have removed it (173). An agent's search for missing originals still
// checks first.
//
// The share is a disk image mounted under /Volumes (hdiutil), and
// AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS makes each stat of a file on it slow.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards, callToolOk, waitForMcp, showFacet } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { detachDiskImage } = require("./helpers/disk-image");

// Within source_presence's 2 s budget: the share answers, slowly.
const STAT_DELAY_MS = 1_500;

test.describe("the Missing view on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let image;
  let volume;
  let files;
  const ids = [];
  const sweeps = []; // { at, lane } for each check of the library the sidecar answered

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const bar = () => w().getByTestId("missing-files-bar");
  const checking = () => w().getByTestId("missing-files-checking");
  const missingChip = () => w().locator("[data-filter-bar]").getByRole("button", { name: "Missing files", exact: true });

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-missing-share-")));
    image = path.join(root, "share.dmg");
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", `AFE2EMIS${process.pid}${Date.now().toString(36)}`, image], { stdio: "ignore" });
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    volume = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    files = [];
    for (const name of ["one", "two", "three"]) files.push(await writeUniqueJpeg(path.join(volume, `Missing_${name}.jpg`)));

    ctx = await launchApp({ testName: "missing-view-check", env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) } });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        const match = /\[sidecar:resident\] \S+ verify-assets in \d+ms \((\w+),/.exec(line);
        if (match) sweeps.push({ at: Date.now(), lane: match[1] });
      }
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await waitForMcp(ctx.mcpPort);
    await importThroughToolbar(ctx.app, w(), files);
    for (const file of files) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
    for (const file of files) ids.push(await card(file).getAttribute("data-asset-id"));

    // An earlier check found the third one gone.
    fs.rmSync(files[2]);
    await w().evaluate(() => window.mediaWorkspace.verifyAssets({}));
    await showFacet(w(), "missing");
    await missingChip().click();
    await expect(missingChip()).toHaveAttribute("aria-pressed", "true");
    await expect(card(files[2])).toBeVisible({ timeout: 15_000 });
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (image && volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("Refresh shows the view at once and checks the disk in the background; a click meanwhile doesn't wait for it", async () => {
    fs.rmSync(files[1]);
    const refreshedAt = Date.now();
    await w().locator(".app-toolbar button[title='Refresh']").click();
    await expect(checking()).toBeVisible({ timeout: 5_000 });
    await expect(checking()).toHaveText("Checking files on disk…");
    await expect(bar().getByRole("button", { name: "Remove All from Library…" })).toBeDisabled();
    await expect(bar().getByRole("button", { name: "Relink All from Folder…" })).toBeDisabled();
    // What the catalog last knew, while the check runs.
    await expect(card(files[2])).toBeVisible();

    // A photo's detail and a grid page, as a click and a scroll ask them.
    const timings = await w().evaluate(async (assetId) => {
      const timed = async (call) => {
        const started = performance.now();
        await call();
        return Math.round(performance.now() - started);
      };
      return [
        await timed(() => window.mediaWorkspace.getAssetDetailById(assetId)),
        await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 60 })),
      ];
    }, ids[0]);
    const askedAt = Date.now();
    expect(Math.max(...timings), `detail and grid page, ms: ${timings.join(", ")}`).toBeLessThan(STAT_DELAY_MS / 2);

    // Then the view follows: the one deleted since comes in.
    await expect(card(files[1])).toBeVisible({ timeout: 15_000 });
    await expect(card(files[2])).toBeVisible();
    await expect(checking()).toHaveCount(0);
    await expect(bar().getByRole("button", { name: "Relink All from Folder…" })).toBeEnabled();
    await expect(bar().getByRole("button", { name: "Remove All from Library…" })).toBeEnabled();
    const sweep = sweeps.find((entry) => entry.at > refreshedAt);
    expect(sweep, "the check of the library").toBeTruthy();
    expect(sweep.lane).toBe("background");
    expect(sweep.at, "the detail and the page were answered while the check still ran").toBeGreaterThan(askedAt);
  });

  test("an agent's search for missing originals checks the disk first", async () => {
    // Put back where it was: the catalog still says missing.
    await writeUniqueJpeg(files[2]);
    const found = await callToolOk(ctx.mcpPort, "search_assets", { missing: true });
    expect(found.assets.map((asset) => asset.asset_id)).toEqual([ids[1]]);
  });

  // The one that is gone was missing at the last check. With the share taken
  // out there is no telling any more, and nothing is removed for what was.
  test("Remove leaves a photo alone whose drive isn't connected", async () => {
    await w().locator(".app-toolbar button[title='Refresh']").click();
    await expect(card(files[2])).toHaveCount(0);
    await expect(card(files[1])).toBeVisible();
    await detachDiskImage(image, volume);
    volume = null;
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
    await bar().getByRole("button", { name: "Remove All from Library…" }).click();
    await expect(w().getByText(/left alone: (its|their) drive isn’t connected, or (its|their) folder can’t be read/)).toBeVisible({ timeout: 15_000 });
    await expect(w().getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
    const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 60 }));
    expect(rows.map((row) => row.asset_id)).toEqual(expect.arrayContaining(ids));
  });
});
