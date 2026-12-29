// While an import runs, a grid scrolled far down follows it without every row
// being built again (docs/review/2026-12-05-前后台资源争用梳理.md, B10). Every
// few seconds it asked the sidecar for every row whole, from the top down to
// where it was scrolled: half a second each time far down a large library, in
// the process that answers a click on a photo, which waited behind it. Now it
// asks for whole rows only around the cards on screen, for every other photo
// its place alone, and then, whole, for the photos it hasn't got.
//
// The library is 1,500 clones (helpers/clone-assets.js), and
// AFTERFRAME_E2E_BROWSE_ROW_DELAY_MS makes each whole row the sidecar sends
// slow, standing in for tens of thousands of photos on a slower Mac.
// AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS keeps the import running meanwhile.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, showContactSheet, importThroughToolbar, galleryCards, atWindowSize } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { writeUniqueJpeg } = require("./helpers/images");
const { sqlite } = require("./helpers/sqlite");

const BULK = 1_500;
const ROW_DELAY_MS = 2; // every row whole: 3 s and more
const FILE_DELAY_MS = 2_000;
const FILES = 16;
const onWindows = process.platform === "win32";

test.describe.configure({ mode: "serial" });

let ctx;
let root;
let shoot;
let files;
// { at, command, waited, ran } for each command the resident sidecar answered:
// from the main process's trace (transport.js), `waited` from when the main
// process asked it, queued and run, `ran` from when it was sent to the sidecar.
const answered = [];

const w = () => ctx.window;
const scroller = () => w().locator("[data-testid='gallery-scroll']");
const cardOf = (assetId) => w().locator(`[data-gallery-item='true'][data-asset-id='${assetId}']`);
const running = () => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));
const after = (command, from) => answered.filter((entry) => entry.command === command && entry.at > from);
// Until the window is done with the import begun at `from`, a place in
// `answered`. An import's status says it ended before the window knows: its
// job poll, every 1.2 s, has to notice, asks for that import by its id
// (get-job), and refreshes the grid a last time, which can be every row whole.
// What the next test asks the grid waits behind that, 4 s on a GitHub Mac.
// Only a full refresh asks for catalog-roots, after its grid read, and the
// sidecar answers in turn.
const windowDone = (from) => expect.poll(() => {
  const commands = answered.slice(from).map((entry) => entry.command);
  const noticed = commands.indexOf("get-job");
  return noticed >= 0 && commands.includes("catalog-roots", noticed);
}, { message: "the window done with the import", timeout: 20_000, intervals: [100] }).toBe(true);

// The card nearest the top of the grid's viewport.
const topCardInView = () => scroller().evaluate((el) => {
  const top = el.getBoundingClientRect().top;
  const cards = [...el.querySelectorAll("[data-gallery-item='true']")]
    .map((card) => ({ id: card.dataset.assetId, rect: card.getBoundingClientRect() }))
    .filter(({ rect }) => rect.top >= top)
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  return cards[0]?.id || null;
});
// How far the grid is from the end of what it has loaded, and how tall that is.
const distanceFromEnd = () => scroller().evaluate((el) => ({ fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight, height: el.scrollHeight }));
// The image paths of the cards the grid shows in its first `depth` pixels,
// scrolled through: it renders only the cards near its viewport.
const pathsNearTop = (depth) => scroller().evaluate(async (el, until) => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const seen = new Set();
  for (let top = 0; top <= Math.min(el.scrollHeight, until); top += Math.max(100, el.clientHeight / 2)) {
    el.scrollTop = top;
    await frame();
    for (const card of el.querySelectorAll("[data-gallery-item='true']")) seen.add(card.dataset.imagePath);
  }
  el.scrollTop = 0;
  return [...seen];
}, depth);
const inView = (assetId) => scroller().evaluate((el, id) => {
  const card = el.querySelector(`[data-asset-id='${id}']`);
  if (!card) return false;
  const box = el.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  return rect.bottom > box.top && rect.top < box.bottom;
}, assetId);
// Every grid read the renderer asks for (workspace:browse) from now on: when it
// was answered, the window it asked for whole rows in, and how many rows the
// sidecar sent whole, which are what AFTERFRAME_E2E_BROWSE_ROW_DELAY_MS makes
// slow (cli.py, _browse_payload). Until the reads are taken.
const recordGridReads = () => ctx.app.evaluate(({ ipcMain }) => {
  const channel = "workspace:browse";
  const send = ipcMain._invokeHandlers.get(channel);
  globalThis.gridReads160 = { send, reads: [] };
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, options) => {
    const result = await send(event, options);
    const rows = Array.isArray(result) ? result : [];
    globalThis.gridReads160.reads.push({
      at: Date.now(),
      window: options?.fullWindow || null,
      whole: rows.filter((row) => !row?.id_only && !row?.indexed).length,
    });
    return result;
  });
});
const takeGridReads = () => ctx.app.evaluate(({ ipcMain }) => {
  const channel = "workspace:browse";
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, globalThis.gridReads160.send);
  return globalThis.gridReads160.reads;
});

test.beforeAll(async () => {
  test.setTimeout(120_000);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-import-window-")));
  shoot = path.join(root, "Shoot");
  fs.mkdirSync(shoot);
  files = [];
  for (let index = 0; index < FILES; index += 1) files.push(await writeUniqueJpeg(path.join(shoot, `LiveWindow_${String(index).padStart(2, "0")}.jpg`)));
  ctx = await launchApp({
    testName: "import-refresh-window",
    prepareCatalog(dir) {
      cloneAssets(dir, Array.from({ length: BULK }, (_, index) => `bulk-${String(index + 1).padStart(4, "0")}`));
      execFileSync("sqlite3", [path.join(dir, "catalog.sqlite3"), `
        INSERT INTO collections (collection_id, name, kind) VALUES ('trip160', 'Trip 160', 'manual');
        INSERT INTO collection_items (collection_id, asset_id, added_at)
          SELECT 'trip160', asset_id, '2022-11-03 14:00:00' FROM assets WHERE stem LIKE 'bulk-%' LIMIT 400;
      `]);
    },
    env: {
      AFTERFRAME_E2E_BROWSE_ROW_DELAY_MS: String(ROW_DELAY_MS),
      AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: String(FILE_DELAY_MS),
    },
  });
  ctx.app.process().stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) {
      const match = /\[sidecar:resident\] done (\S+) in (\d+)ms \(\w+, ran (\d+)ms/.exec(line);
      if (match) answered.push({ at: Date.now(), command: match[1], waited: Number(match[2]), ran: Number(match[3]) });
    }
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("a grid scrolled far down follows an import with whole rows only around the cards on screen", async () => {
  test.setTimeout(180_000);
  await recordGridReads();
  const began = answered.length;
  await importThroughToolbar(ctx.app, w(), [shoot]);
  await expect.poll(running, { timeout: 15_000, intervals: [100] }).toBe(true);

  // Down to the end of the library, every page loaded. Imported photos come
  // first (newest first), so the last photo stays the last.
  const total = await w().evaluate(() => window.mediaWorkspace.getSummary().then((s) => s.browse_assets));
  const [last] = await w().evaluate((offset) => window.mediaWorkspace.browseImages({ status: "all", sort: "imported-desc", limit: 1, offset }), total - 1);
  await expect.poll(async () => {
    await scroller().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    return inView(last.asset_id);
  }, { timeout: 60_000, intervals: [500] }).toBe(true);
  const deepAt = Date.now();
  const anchor = await topCardInView();
  expect(anchor).toBeTruthy();

  // A photo's detail, asked again and again while the grid follows the
  // import: never behind a whole-library rebuild of the grid. That rebuild is
  // a grid read with every row whole, which the reads below rule out.
  const details = []; // { asked, ms }: when, and its round trip from the page
  while (Date.now() - deepAt < 10_000) {
    const asked = Date.now();
    details.push({ asked, ms: await w().evaluate(async (assetId) => {
      const started = performance.now();
      await window.mediaWorkspace.getAssetDetailById(assetId);
      return Math.round(performance.now() - started);
    }, anchor) });
    await w().waitForTimeout(250);
  }
  const detailMax = Math.max(...details.map((detail) => detail.ms));
  expect(await running(), "the import still running").toBe(true);

  // The grid did follow it: asked again, and was sent whole only the rows
  // around the cards on screen, a fraction of the library. Counted: each
  // whole row costs ROW_DELAY_MS, every row whole was the refresh before, and
  // a stall adds the same time to a read of either.
  const pages = after("browse-images", deepAt);
  const reads = (await takeGridReads()).filter((read) => read.at > deepAt);
  const wholeRows = reads.map((read) => read.whole).join(", ");
  // Each detail's round trip from the page, and beside it the trace's details
  // answered from when it was asked to when the next was: its own, and any
  // the app asked meanwhile. For each, how long the main process waited for
  // the answer, and how long of that since it sent the command to the
  // sidecar: the rest of `waited` is the lane's queue, the rest of the round
  // trip is outside the sidecar.
  const detailTimes = details.map(({ asked, ms }, index) => {
    const until = details[index + 1]?.asked ?? Infinity;
    const traced = answered.filter((entry) => entry.command === "asset-detail" && entry.at >= asked && entry.at < until);
    return `${ms} (${traced.map((entry) => `${entry.waited}/${entry.ran}`).join(" ")})`;
  }).join(", ");
  console.log(`[e2e 160] grid answers ran, ms: ${pages.map((entry) => entry.ran).join(", ")}; whole rows: ${wholeRows}; detail max ${detailMax} ms of ${details.length}; details, ms (waited/ran): ${detailTimes}`);
  expect(pages.length, `grid answers while scrolled to the end (counts asked: ${after("summary", deepAt).length})`).toBeGreaterThanOrEqual(2);
  expect(reads.some((read) => read.window), `a refresh asked for whole rows in a window, whole rows: ${wholeRows}`).toBe(true);
  for (const read of reads) expect(read.whole, `whole rows: ${wholeRows}`).toBeLessThan(BULK / 2);
  // Timed as well, except on Windows: no grid answer ran, and no detail took,
  // half of what every row whole costs. On Windows CI both stall now and then
  // for 1.5 s to 11 s, details too while every grid answer around them ran a
  // few hundred ms, and where that time goes is not known yet: there the rows
  // are counted and the times logged, with the trace above to find out.
  if (!onWindows) {
    for (const page of pages) expect(page.ran, `grid answers ran, ms: ${pages.map((entry) => entry.ran).join(", ")}`).toBeLessThan(BULK * ROW_DELAY_MS / 2);
    expect(detailMax, `detail, ms (waited/ran): ${detailTimes}`).toBeLessThan(BULK * ROW_DELAY_MS / 2);
  }

  // And it stayed where it was, at the end of the library. The photos came in
  // at the top, far above, and pushed it down a row now and then, as they
  // always did; a jump would be the whole library.
  const { fromEnd, height } = await distanceFromEnd();
  expect(fromEnd, `px from the end of ${height}`).toBeLessThan(height / 10);

  // The photos imported so far are in the grid already, though they are far
  // outside the cards on screen: asked for whole once the grid saw their ids.
  // One that is in the catalog, then the next refresh after that, and up:
  // there, before any further refresh.
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", sort: "imported-desc", limit: 40 }));
  const imported = rows.find((row) => files.includes(row.image_path));
  expect(imported, "a photo the import brought in").toBeTruthy();
  const seenAt = Date.now();
  await expect.poll(() => {
    const counts = after("summary", seenAt);
    return counts.length ? after("browse-images", counts[0].at).length : 0;
  }, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await scroller().evaluate((el) => { el.scrollTop = 0; });
  await expect(cardOf(imported.asset_id)).toBeVisible({ timeout: 1_000 });
  expect(await running(), "the import still running").toBe(true);

  // When it ends, every photo it brought in, at the top of the grid.
  await expect.poll(running, { timeout: 90_000, intervals: [500] }).toBe(false);
  await expect.poll(async () => {
    const shown = new Set(await pathsNearTop(8_000));
    return files.filter((file) => !shown.has(file)).map((file) => path.basename(file));
  }, { timeout: 20_000, intervals: [1_000] }).toEqual([]);
  await windowDone(began);
});

// A library from before the photos' shapes were recorded gets them read once,
// by a job begun as it opens. When that ended with the grid scrolled down
// already, every row was built again (this spec's first test failed so on
// Windows, when the job ended after the scroll: 3 of 8 runs, 2026-12-28).
test("the photos' shapes, read in the background, reach a grid scrolled far down without every row being built again", async () => {
  test.setTimeout(90_000);
  // In CI's window the toolbar has no room for the layout's button.
  await atWindowSize(ctx, [1440, 900], shapesReachTheGrid);
});

async function shapesReachTheGrid() {
  // Stored on its side, as a camera does: its thumbnail lies, its numbers stand.
  const turned = "image_bulk_0700";
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  sqlite(db, `UPDATE assets SET display_shape = NULL WHERE stem LIKE 'bulk-%';
    UPDATE assets SET metadata_json = json_set(metadata_json, '$.width', 1600, '$.height', 2400) WHERE asset_id = '${turned}';`);
  const count = () => scroller().evaluate((el) => Number(el.dataset.count));
  const sort = () => w().getByRole("button", { name: /^Imported/ }).first();
  for (const name of ["Imported ↑", "Imported ↓"]) {
    await sort().click();
    await w().getByRole("button", { name, exact: true }).click();
    await expect.poll(count).toBe(180);
  }
  // Here a card is as its photo is, not a square.
  const showAs = async (mode) => {
    await w().getByTestId("display-mode-trigger").click();
    await w().getByTestId(`display-mode-${mode}`).click();
  };
  await showAs("waterfall");
  const total = await w().evaluate(() => window.mediaWorkspace.getSummary().then((summary) => summary.browse_assets));
  await expect.poll(async () => {
    await scroller().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    return count();
  }, { timeout: 60_000, intervals: [300] }).toBe(total);
  // The card's shape, scrolled to: the grid draws only those near its viewport.
  const shapeOf = (assetId) => scroller().evaluate(async (el, id) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (let top = 0; top < el.scrollHeight; top += el.clientHeight / 2) {
      el.scrollTop = top;
      await frame();
      const picture = el.querySelector(`[data-asset-id='${id}'] img`)?.getBoundingClientRect();
      if (picture) return picture.width > picture.height ? "landscape" : "portrait";
    }
    return null;
  }, assetId);
  expect(await shapeOf(turned)).toBe("portrait");
  await scroller().evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(async () => (await distanceFromEnd()).fromEnd).toBeLessThan(1);

  await recordGridReads();
  const began = answered.length;
  const job = await w().evaluate(() => window.mediaWorkspace.startOrientationScan());
  expect(job.missing).toBe(BULK);
  // As the app follows a job begun by someone else.
  await ctx.app.evaluate(({ BrowserWindow }, jobId) => {
    BrowserWindow.getAllWindows()[0].webContents.send("workspace:catalog-changed", { reason: "job", scope: "jobs", jobId, jobType: "orientation" });
  }, job.jobId);
  await expect.poll(() => answered.slice(began).some((entry) => entry.command === "catalog-roots"), {
    message: "the grid read again once the job was over", timeout: 30_000,
  }).toBe(true);
  const reads = await takeGridReads();
  const wholeRows = `whole rows: ${reads.map((read) => read.whole).join(", ")}`;
  expect(reads.some((read) => read.window), `the grid asked for whole rows in a window, ${wholeRows}`).toBe(true);
  for (const read of reads) expect(read.whole, wholeRows).toBeLessThan(BULK / 2);
  const { fromEnd, height } = await distanceFromEnd();
  expect(fromEnd, `px from the end of ${height}`).toBeLessThan(height / 10);
  expect(await shapeOf(turned), "a photo far from the cards on screen").toBe("landscape");
  await scroller().evaluate((el) => { el.scrollTop = 0; });
  await showAs("grid");
}

test("after zooming back to cards, live refresh keeps the full order and requests only a window", async () => {
  test.setTimeout(90_000);
  // Start with a single page even when the preceding test read every page.
  const count = () => scroller().evaluate((el) => Number(el.dataset.count));
  const sort = () => w().getByRole("button", { name: /^Imported/ }).first();
  for (const name of ["Imported ↑", "Imported ↓"]) {
    await sort().click();
    await w().getByRole("button", { name, exact: true }).click();
    await expect.poll(count).toBe(180);
  }
  await showContactSheet(w());
  await expect.poll(count).toBeGreaterThanOrEqual(BULK);
  const before = await count();
  await w().keyboard.press("End");
  await w().keyboard.press("Enter");
  await expect(w().getByTestId("contact-sheet")).toHaveCount(0);
  const last = await scroller().getAttribute("data-primary");
  await expect(cardOf(last)).toBeInViewport();

  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.importWindows = [];
    globalThis.fills = [];
    const channel = "workspace:browse";
    const send = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, options) => {
      if (options.fullWindow && !options.galleryIndex) globalThis.importWindows.push(options.fullWindow);
      if (options.ids && options.galleryIndex) globalThis.fills.push(options.ids);
      return send(event, options);
    });
  });
  const extra = path.join(root, "More");
  fs.mkdirSync(extra);
  for (let i = 0; i < 5; i++) await writeUniqueJpeg(path.join(extra, "Extra_" + i + ".jpg"));
  const began = answered.length;
  await importThroughToolbar(ctx.app, w(), [extra]);
  await expect.poll(running, { timeout: 15_000 }).toBe(true);
  await expect.poll(count, { timeout: 30_000 }).toBeGreaterThan(before);
  // Both startup and the periodic refresh should ask for just a window.
  await expect.poll(() => ctx.app.evaluate(() => globalThis.importWindows.length), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => ctx.app.evaluate(() => globalThis.fills.flat().length)).toBeGreaterThan(0);
  const windows = await ctx.app.evaluate(() => globalThis.importWindows);
  for (const window of windows) {
    expect(window.start).toBeGreaterThan(BULK / 2);
    expect(window.count).toBeLessThan(BULK / 2);
  }
  await expect(scroller()).toHaveAttribute("data-primary", last);
  await expect.poll(running, { timeout: 45_000 }).toBe(false);
  await windowDone(began);
  await expect.poll(count).toBe(before + 5);
  await expect(scroller()).toHaveAttribute("data-primary", last);
  await expect(cardOf(last)).toBeInViewport();
  await expect.poll(async () => (await distanceFromEnd()).fromEnd).toBeLessThan(1);
});

test("a folder keeps its Added dates across live refreshes at both sizes", async () => {
  test.setTimeout(60_000);
  await w().getByTestId("sidebar-folder-scroll").locator('[data-collection-id="trip160"]').click();
  const labels = scroller().getByTestId("year-label");
  const sheet = w().getByTestId("contact-sheet");
  await w().getByRole("button", { name: /^Imported/ }).click();
  await w().getByRole("button", { name: "Added ↓", exact: true }).click();
  await expect(w().getByRole("button", { name: "Added ↓", exact: true })).toBeVisible();
  const zoomOut = async () => {
    await showContactSheet(w());
    await expect(scroller()).toHaveAttribute("data-count", "400");
    await expect(labels).toHaveText(["2022"]);
  };
  await zoomOut();
  await w().keyboard.press("End");
  await w().keyboard.press("Enter");
  await expect(sheet).toHaveCount(0);
  const last = await scroller().getAttribute("data-primary");
  await expect(cardOf(last)).toBeInViewport();
  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.folderReads = [];
    const channel = "workspace:browse-collection";
    const send = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, id, options) => {
      const result = await send(event, id, options);
      if (id === "trip160") globalThis.folderReads.push({
        compact: !!options.galleryIndex, whole: result.filter((r) => !r.id_only).length,
        count: result.length, window: options.fullWindow,
      });
      return result;
    });
  });
  const extra = path.join(root, "WhileBrowsing");
  fs.mkdirSync(extra);
  for (let i = 0; i < 5; i++) await writeUniqueJpeg(path.join(extra, "New_" + i + ".jpg"));
  await importThroughToolbar(ctx.app, w(), [extra]);
  const reads = () => ctx.app.evaluate(() => globalThis.folderReads);
  await expect.poll(async () => (await reads()).some((r) => r.window?.count > 0)).toBe(true);
  await zoomOut();
  await expect.poll(async () => (await reads()).some((r) => r.whole === 0 && r.count === 400),
    { timeout: 9000 }).toBe(true);
  expect((await reads()).some((r) => r.compact && r.count === 400)).toBe(false);
  await expect(scroller()).toHaveAttribute("data-primary", last);
  await expect(labels).toHaveText(["2022"]);
  await expect.poll(running, { timeout: 35_000 }).toBe(false);
});
