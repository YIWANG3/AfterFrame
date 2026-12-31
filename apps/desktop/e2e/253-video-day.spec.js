// A video's file has the moment it was shot, in UTC; a photo has the time its camera showed. A
// video shot at half past eleven at night in California is of that evening, as the Inspector
// and the gallery's order have it: the date filter, an agent's search and the statistics find it
// under that day too, not under the next one, which it was in UTC.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, callToolOk, importAndWait, galleryCards } = require("./helpers/app");
const { tagPhotos, writeExif, writeUniqueJpeg } = require("./helpers/images");

// The sidecar's clock reads the zone's name from TZ on a Mac or Linux only.
test.skip(process.platform === "win32", "the C library on Windows knows no zone by its name");

const CLIP = path.join(__dirname, "fixtures", "test-videos", "z-sample-video.mp4");

let ctx, dir;
const names = () => galleryCards(ctx.window).evaluateAll((cards) => cards.map((card) => decodeURIComponent(card.dataset.imagePath).split("/").pop()).sort());

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-video-day-")));
  tagPhotos([
    { file: await writeUniqueJpeg(path.join(dir, "first.jpg")), taken: "2026:06:01 12:00:00" },
    { file: await writeUniqueJpeg(path.join(dir, "second.jpg")), taken: "2026:06:02 12:00:00" },
  ]);
  fs.copyFileSync(CLIP, path.join(dir, "evening.mp4"));
  writeExif(path.join(dir, "evening.mp4"), { "QuickTime:CreateDate": "2026:06:02 06:30:00" });
  ctx = await launchApp({ testName: "video-day", env: { TZ: "America/Los_Angeles" } });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await expect.poll(names, { timeout: 15_000 }).toEqual(expect.arrayContaining(["evening.mp4", "first.jpg", "second.jpg"]));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("a video shot late in the evening is found under that day, not the next", async () => {
  const w = ctx.window;
  await w.locator('[data-gallery-item="true"][data-image-path$="evening.mp4"]').click();
  await expect(w.getByTestId("inspector-captured")).toHaveText(/^Jun 1, 2026, 11:30\sPM$/);

  await w.getByRole("button", { name: "Filters" }).click();
  await w.getByRole("button", { name: "Date", exact: true }).click();
  const calendar = w.locator("[data-popover-panel]");
  for (const [day, found] of [["June 2, 2026", ["second.jpg"]], ["June 1, 2026", ["evening.mp4", "first.jpg"]]]) {
    const button = calendar.getByRole("button", { name: day, exact: true });
    await button.click();
    await button.click();
    await expect.poll(names).toEqual(found);
  }
  await w.keyboard.press("Escape");

  const found = await callToolOk(ctx.mcpPort, "search_assets", { date_from: "2026-06-01", date_to: "2026-06-01", limit: 100 });
  expect(found.count).toBe(2);

  await w.getByTestId("sidebar-stats").click();
  await w.locator('[data-stats-year="2026"]').click();
  const day = (date) => w.getByTestId("stats-calendar").locator(`rect[data-day="${date}"]`);
  await day("2026-06-01").click();
  await expect.poll(names).toEqual(["evening.mp4", "first.jpg"]);
});
