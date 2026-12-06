// A click on a photo whose original is on a network share doesn't wait for
// the share (docs/review/2026-12-05-前后台资源争用梳理.md, B5). The Inspector's
// detail statted the original on every click: a round trip each, 0.5 to 0.8 s
// while the link was busy and up to 2 s. It now comes from the catalog at
// once, with what the grid last saw of the original, and the original is
// asked about after, as a card's is.
//
// The share is a disk image mounted under /Volumes (hdiutil), and
// AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS makes each stat of a file on it slow.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const STAT_DELAY_MS = 1_500;
// Longer than a check of the originals may take (source_presence's 2 s budget).
const QUIET_MS = 3_000;

test.describe("photos on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let image;
  let volume;
  let files;
  const checks = []; // { at, ran } for each check of originals the sidecar answered

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const inspectorPath = () => w().getByTestId("inspector-source-path").first();
  const menu = (top, label) => ctx.app.evaluate(({ Menu, BrowserWindow }, [topLabel, itemLabel]) => {
    const item = Menu.getApplicationMenu()?.items.find((entry) => entry.label === topLabel)
      ?.submenu?.items.find((entry) => entry.label === itemLabel);
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  }, [top, label]);
  // The sidecar answers one request at a time: once this returns, whatever
  // the grid had asked before it (its check of the cards in view) is done.
  const settle = () => w().evaluate(() => window.mediaWorkspace.getSummary());
  // The grid checks the originals of the cards it shows, on the lane the
  // Inspector is answered on (B1): a click that lands while a check of the
  // share's cards runs (1.5 s a stat here) waits for it, whatever the
  // Inspector does. That wait is the grid's, not this test's: until the
  // share's cards have been checked since `since` and nothing more has been
  // asked for a while.
  const gridChecked = (since) => expect.poll(() => {
    const ofShare = checks.filter((check) => check.at >= since && check.ran >= STAT_DELAY_MS * 0.9);
    return ofShare.length > 0 && Date.now() - checks.at(-1).at > QUIET_MS;
  }, { timeout: 30_000, intervals: [250] }).toBe(true);
  async function clickTimed(file) {
    await settle();
    const startedAt = Date.now();
    await card(file).click();
    await expect(inspectorPath()).toHaveAttribute("data-path", file, { timeout: 10_000 });
    return Date.now() - startedAt;
  }

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-share-")));
    image = path.join(root, "share.dmg");
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", `AFE2ESHR${process.pid}${Date.now().toString(36)}`, image], { stdio: "ignore" });
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    volume = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    files = [];
    for (const name of ["one", "two", "three"]) files.push(await writeUniqueJpeg(path.join(volume, `Share_${name}.jpg`)));

    ctx = await launchApp({ testName: "inspector-share", env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) } });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        const match = /\[sidecar:resident\] \S+ check-sources in \d+ms \(\w+, ran (\d+)ms/.exec(line);
        if (match) checks.push({ at: Date.now(), ran: Number(match[1]) });
      }
    });
    const launchedAt = Date.now();
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), files);
    for (const file of files) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
    await gridChecked(launchedAt);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (volume && fs.existsSync(volume)) execFileSync("hdiutil", ["detach", volume, "-force"], { stdio: "ignore" });
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("a click shows the photo at once, though each stat on the share takes 1.5 s", async () => {
    const elapsed = [];
    for (const file of files) elapsed.push(await clickTimed(file));
    expect(Math.max(...elapsed), `click to Inspector, ms: ${elapsed.join(", ")}`).toBeLessThan(STAT_DELAY_MS / 2);
    await expect(w().getByTestId("inspector-missing")).toHaveCount(0);
  });

  test("an original deleted from the share: the Inspector says so, as its card does", async () => {
    fs.rmSync(files[1]);
    // A refresh asks about the originals in view again.
    const refreshedAt = Date.now();
    expect(await menu("View", "Refresh")).toBe(true);
    await expect(card(files[1]).locator("[data-source-state]")).toHaveAttribute("data-source-state", "missing", { timeout: 15_000 });
    await gridChecked(refreshedAt);
    expect(await clickTimed(files[1])).toBeLessThan(STAT_DELAY_MS / 2);
    await expect(w().getByTestId("inspector-missing")).toHaveAttribute("data-source-state", "missing");
    // The others are there.
    await clickTimed(files[2]);
    await expect(w().getByTestId("inspector-missing")).toHaveCount(0);
  });
});
