// Hovering a video whose clip is on a network share doesn't stop the app
// (docs/review/2026-12-05-前后台资源争用梳理.md, B12). A hover asks for the
// clip's filmstrip, and the main process looked at the clip in step: its real
// path, whether it was there, its size. On a busy share each look took
// seconds, and the main process, which carries every request of the
// renderer's, stopped meanwhile: a click on another photo waited for it
// (4.4 s in the fifth measurement round). It looks off its thread now
// (electron/media/originalFiles.js).
//
// The share is a disk image mounted under /Volumes (hdiutil), and
// AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS makes each look at a file on it slow,
// in the sidecar and in the main process alike.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { detachDiskImage } = require("./helpers/disk-image");

const STAT_DELAY_MS = 2_000;
const SAMPLE_CLIP = path.join(__dirname, "fixtures", "test-videos", "z-sample-video.mp4");

test.describe("a video on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let image;
  let volume;
  let clip;
  let photos;

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const inspectorPath = () => w().getByTestId("inspector-source-path").first();
  // Once this returns, what the grid asked before (a page, a check) is done.
  const settle = () => w().evaluate(() => window.mediaWorkspace.getSummary());

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-video-share-")));
    image = path.join(root, "share.dmg");
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", `AFE2EVID${process.pid}${Date.now().toString(36)}`, image], { stdio: "ignore" });
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    volume = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    clip = path.join(volume, "ShareClip.mp4");
    fs.copyFileSync(SAMPLE_CLIP, clip);
    const local = path.join(root, "Local");
    fs.mkdirSync(local);
    photos = [];
    for (const name of ["one", "two"]) photos.push(await writeUniqueJpeg(path.join(local, `Local_${name}.jpg`)));

    ctx = await launchApp({ testName: "video-share-hover", env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) } });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), [clip, ...photos]);
    for (const file of [clip, ...photos]) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect(card(clip)).toHaveAttribute("data-asset-type", "video");
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (image && volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("while the filmstrip of a clip on the share is asked, a click on another photo shows it at once", async () => {
    await settle();
    // What a hover over the clip's card asks: it waits on the share.
    const askedAt = Date.now();
    let answeredAt = 0;
    const filmstrip = w().evaluate((file) => window.mediaWorkspace.videoKeyframes(file, 12), clip)
      .then((frames) => { answeredAt = Date.now(); return frames; });
    await new Promise((resolve) => { setTimeout(resolve, 300); });

    // Timed from here, not in the page: a main process that is stopped holds
    // up the test's commands to the page as it holds up a user's clicks.
    const clickedAt = Date.now();
    await card(photos[0]).click();
    await expect(inspectorPath()).toHaveAttribute("data-path", photos[0], { timeout: 10_000 });
    const shownAt = Date.now();

    await filmstrip;
    console.log(`[e2e 163] filmstrip ${answeredAt - askedAt} ms; click to Inspector ${shownAt - clickedAt} ms`);
    expect(answeredAt - askedAt, "the filmstrip looked at the clip on the share").toBeGreaterThan(STAT_DELAY_MS * 0.9);
    expect(shownAt, "the Inspector showed the photo while the filmstrip was still asked").toBeLessThan(answeredAt);
    expect(shownAt - clickedAt, "click to Inspector, ms").toBeLessThan(STAT_DELAY_MS / 2);
  });

  test("hovering the clip's card, then clicking another photo: the Inspector shows it at once", async () => {
    await settle();
    // Timed from the hover: a main process that stops on the hover holds up
    // the mouse's next moves and the click, here as for a user.
    const hoveredAt = Date.now();
    await card(clip).hover();
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await card(photos[1]).click();
    await expect(inspectorPath()).toHaveAttribute("data-path", photos[1], { timeout: 10_000 });
    const elapsed = Date.now() - hoveredAt;
    console.log(`[e2e 163] hover, 300 ms, click: Inspector after ${elapsed} ms`);
    expect(elapsed, "hover to Inspector, ms").toBeLessThan(300 + STAT_DELAY_MS / 2);
  });
});
