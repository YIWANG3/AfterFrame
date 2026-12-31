// "The last 7 days" start at the day it is here, not at the one it is in UTC. The app runs in a
// zone that is on another day than UTC at the hour this runs, whatever that is: the filter bar,
// a smart collection saved from it and an agent's search all find a photo shot seven days ago
// by that zone's calendar, and not the one of the day before.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, callToolOk, importAndWait, galleryCards } = require("./helpers/app");
const { tagPhotos, writeUniqueJpeg } = require("./helpers/images");

// The sidecar's clock reads the zone's name from TZ on a Mac or Linux only.
test.skip(process.platform === "win32", "the C library on Windows knows no zone by its name");

// Twelve hours behind UTC (its afternoon and evening), or fourteen ahead (its morning).
const behind = new Date().getUTCHours() < 11;
const ZONE = behind ? "Etc/GMT+12" : "Etc/GMT-14";
const there = new Date(Date.now() + (behind ? -12 : 14) * 3_600_000);
const daysAgo = (days) => new Date(Date.UTC(there.getUTCFullYear(), there.getUTCMonth(), there.getUTCDate() - days)).toISOString().slice(0, 10);

let ctx, dir;
const names = () => galleryCards(ctx.window).evaluateAll((cards) => cards.map((card) => decodeURIComponent(card.dataset.imagePath).split("/").pop()).sort());

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-last-days-")));
  const photos = [];
  for (const days of [7, 8]) {
    const file = await writeUniqueJpeg(path.join(dir, `${days}-days-ago.jpg`), { width: 320, height: 240 });
    photos.push({ file, taken: `${daysAgo(days).replaceAll("-", ":")} 12:00:00` });
  }
  tagPhotos(photos);
  ctx = await launchApp({ testName: "last-days", env: { TZ: ZONE } });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await expect.poll(names, { timeout: 15_000 }).toEqual(expect.arrayContaining(["7-days-ago.jpg", "8-days-ago.jpg"]));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("the filter bar, a smart collection and an agent count the last days from the day it is here", async () => {
  const w = ctx.window;
  expect(await w.evaluate(() => new Date().toLocaleDateString("sv"))).toBe(daysAgo(0));
  await w.getByRole("button", { name: "Filters" }).click();
  await w.getByRole("button", { name: "Date", exact: true }).click();
  await w.locator("[data-filter-within-days] button").filter({ hasText: /^7d$/ }).click();
  await w.keyboard.press("Escape");
  await expect.poll(names).toEqual(["7-days-ago.jpg"]);

  await w.getByRole("button", { name: "Save as smart collection" }).click();
  const name = w.locator("[data-smart-name-input] input");
  await name.fill("This week");
  await name.press("Enter");
  await expect.poll(() => w.evaluate(() => window.mediaWorkspace.listCollections()
    .then((rows) => rows.find((row) => row.name === "This week")?.item_count))).toBe(1);

  const found = await callToolOk(ctx.mcpPort, "search_assets", { date_within_days: 7, limit: 100 });
  expect(found.count).toBe(1);
  expect((await callToolOk(ctx.mcpPort, "search_assets", { date_within_days: 8, limit: 100 })).count).toBe(2);
});
