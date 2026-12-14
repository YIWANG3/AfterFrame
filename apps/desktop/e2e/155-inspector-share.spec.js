// A click on a photo whose original is on a network share doesn't wait for
// the share (docs/review/2026-12-05-前后台资源争用梳理.md, B5). The Inspector's
// detail statted the original on every click: a round trip each, 0.5 to 0.8 s
// while the link was busy and up to 2 s. It now comes from the catalog at
// once, with what the grid last saw of the original, and the original is
// asked about after, as a card's is.
//
// Nor does it wait for the grid's check of the cards in view (B9): that check
// takes up to 2 s on a busy share, and it ran in the process that answers the
// Inspector. It has a process of its own now (electron/sidecar/lanes.js).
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
const { detachDiskImage } = require("./helpers/disk-image");

const STAT_DELAY_MS = 1_500;

test.describe("photos on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let image;
  let volume;
  let files;
  const lanes = []; // { command, lane } for each check of originals and each detail the sidecar answered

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
  // The process that answers the Inspector answers one request at a time:
  // once this returns, what the grid asked of it before (a page) is done.
  const settle = () => w().evaluate(() => window.mediaWorkspace.getSummary());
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
        const match = /\[sidecar:resident\] \S+ (check-sources|asset-detail) in \d+ms \((\w+),/.exec(line);
        if (match) lanes.push({ command: match[1], lane: match[2] });
      }
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), files);
    for (const file of files) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (image && volume) await detachDiskImage(image, volume);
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
    expect(await menu("View", "Refresh")).toBe(true);
    await expect(card(files[1]).locator("[data-source-state]")).toHaveAttribute("data-source-state", "missing", { timeout: 15_000 });
    expect(await clickTimed(files[1])).toBeLessThan(STAT_DELAY_MS / 2);
    await expect(w().getByTestId("inspector-missing")).toHaveAttribute("data-source-state", "missing");
    // The others are there.
    await clickTimed(files[2]);
    await expect(w().getByTestId("inspector-missing")).toHaveCount(0);
  });

  test("a click while the grid checks the share's cards doesn't wait for the check", async () => {
    const ids = await w().evaluate(async (prefix) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 50 });
      return rows.filter((row) => String(row.image_path).startsWith(prefix)).map((row) => row.asset_id);
    }, `${volume}/`);
    expect(ids).toHaveLength(files.length);
    await settle();

    // What the grid asks whenever the cards on screen change, asked here so
    // that it is surely running when the click lands: 1.5 s on this share.
    const checkStartedAt = Date.now();
    let checkEndedAt = 0;
    const checking = w().evaluate((assetIds) => window.mediaWorkspace.checkSources({ assetIds }), ids)
      .then((states) => { checkEndedAt = Date.now(); return states; });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const clickedAt = Date.now();
    await card(files[0]).click();
    await expect(inspectorPath()).toHaveAttribute("data-path", files[0], { timeout: 10_000 });
    const shownAt = Date.now();

    const states = await checking;
    expect(checkEndedAt - checkStartedAt, "the check waited on the share").toBeGreaterThan(STAT_DELAY_MS * 0.9);
    expect(shownAt, "the Inspector showed the photo while the check still ran").toBeLessThan(checkEndedAt);
    expect(shownAt - clickedAt, "click to Inspector, ms").toBeLessThan(STAT_DELAY_MS / 2);
    // The one deleted above is missing, the others there.
    expect(Object.values(states).map((state) => state.state).sort()).toEqual(["missing", "present", "present"]);
    // The checks ran in a process of their own, the details in the Inspector's.
    expect([...new Set(lanes.filter((entry) => entry.command === "check-sources").map((entry) => entry.lane))]).toEqual(["sources"]);
    expect([...new Set(lanes.filter((entry) => entry.command === "asset-detail").map((entry) => entry.lane))]).toEqual(["interactive"]);
  });
});
