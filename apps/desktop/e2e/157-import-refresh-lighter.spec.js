// A single import exercises all three refresh policies (B4 and B6 in
// docs/review/2026-12-05-前后台资源争用梳理.md). The grid follows new photos
// every 4 s, the folder tree at most every 30 s, the filter options at the end.
// Reading the tree on every tick used to stat every folder on a busy share.
//
// AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS keeps an import running long enough to
// count what is asked meanwhile, from the sidecar's trace.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { traceImport, requestsDuringImport } = require("./helpers/importTrace");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { revealDiskFolder } = require("./helpers/disk-folder");
const { writeUniqueJpeg } = require("./helpers/images");

const FILE_DELAY_MS = 2_000;
const FILES = 12;
const LIVE_REFRESH_MS = 4_000; // useImportPipeline.js
const FOLDERS_REFRESH_MS = 30_000; // BUSY_REFRESH_INTERVAL_MS, useDiskFolders.js

test.describe.configure({ mode: "serial" });

let ctx;
let root;
let shoot;
let files;
let asked;

const w = () => ctx.window;
const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
const running = () => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));
const between = (command, from, to) => asked.filter((entry) => entry.command === command && entry.at >= from && entry.at <= to).length;

// An import of `shoot`, from the moment it is seen running to the moment it is seen over.
async function importTimed(minFraction) {
  await importThroughToolbar(ctx.app, w(), [shoot]);
  await expect.poll(running, { timeout: 15_000, intervals: [100] }).toBe(true);
  const startedAt = Date.now();
  const traceStart = asked.length;
  await expect.poll(running, { timeout: 90_000, intervals: [250] }).toBe(false);
  const endedAt = Date.now();
  expect(endedAt - startedAt).toBeGreaterThan(FILES * FILE_DELAY_MS * minFraction);
  return { startedAt, endedAt, traceStart };
}

test.beforeAll(async () => {
  test.setTimeout(60_000);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-import-refresh-")));
  shoot = path.join(root, "Shoot");
  files = [];
  for (let index = 0; index < FILES; index += 1) {
    const day = path.join(shoot, "Day " + (1 + (index % 2)));
    fs.mkdirSync(day, { recursive: true });
    files.push(await writeUniqueJpeg(path.join(day, "ImportRefresh_" + index + ".jpg")));
  }
  ctx = await launchApp({ testName: "import-refresh-lighter", env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: String(FILE_DELAY_MS) } });
  asked = traceImport(ctx.app);
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  // The launch asks for the folders too: as the window opens, which takes the sidecar seconds on
  // a slow machine, and again once the library's counts are in, held back until the first is
  // answered (refreshGate.js). Answered during an import, they counted as the import's. The
  // sidecar answers in turn: after these two, both have been.
  await expect(w().getByTestId("library-switcher")).toContainText("14 assets", { timeout: 15_000 });
  for (let i = 0; i < 2; i += 1) await w().evaluate(() => window.mediaWorkspace.listFolders());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("the grid follows an import while the folder tree and filters limit refreshes", async () => {
  test.setTimeout(150_000);
  const { startedAt, endedAt, traceStart } = await importTimed(0.8);
  const seconds = Math.round((endedAt - startedAt) / 1000);
  expect(between("browse-images", startedAt, endedAt), `grid pages during a ${seconds} s import`).toBeGreaterThanOrEqual(3);

  // Both checks split the same trace at get-job and require a successful
  // refresh of their own after it, even if both refreshes came in one poll.
  const [folders, facets] = await Promise.all([
    requestsDuringImport(asked, traceStart, "list-folders"),
    requestsDuringImport(asked, traceStart, "facet-values"),
  ]);
  // One as it starts, one as it ends, and another every 30 s: none for the 12 files, unless the
  // machine takes that long. It ends as the window asks for its result (get-job, useJobs.js);
  // what was asked for until then is the import's, also where it was answered after.
  expect(folders.length, `folder lists during a ${seconds} s import`).toBeLessThanOrEqual(2 + Math.floor((endedAt - startedAt) / FOLDERS_REFRESH_MS));
  const end = asked.find((ask, i) => i >= traceStart && ask.command === "get-job" && ask.done).since - 100;
  const during = asked.slice(traceStart).filter(({ command, since }) => command === "list-folders" && since < end);
  for (const [i, { since }] of during.slice(1).entries()) {
    expect(since - during[i].since, `between two of the folder lists of a ${seconds} s import`).toBeGreaterThan(FOLDERS_REFRESH_MS - 500);
  }
  expect(facets.length, "filter options during import").toBeLessThanOrEqual(1);

  const row = await revealDiskFolder(w(), shoot, 5_000);
  await expect(row.locator("span.tabular-nums")).toHaveText(String(FILES));
  for (const file of files) await expect(card(file)).toBeVisible({ timeout: 10_000 });
});

test("an import that brings nothing new in leaves the grid alone", async () => {
  test.setTimeout(150_000);
  // The same folder again: every file is in the library already.
  const before = await w().evaluate(() => window.mediaWorkspace.getSummary().then((s) => s.browse_assets));
  const { startedAt, endedAt } = await importTimed(0.7);
  const seconds = Math.round((endedAt - startedAt) / 1000);

  // Starting it, and its first refresh 4 s in, ask for the grid as they
  // always did. After that its counts were asked every 4 s, and as they
  // didn't change, the grid wasn't.
  const settled = startedAt + LIVE_REFRESH_MS + 1_000;
  expect(between("summary", settled, endedAt), `counts during a ${seconds} s import`).toBeGreaterThanOrEqual(3);
  expect(between("browse-images", settled, endedAt), `grid pages during a ${seconds} s import`).toBeLessThanOrEqual(1);
  expect(await w().evaluate(() => window.mediaWorkspace.getSummary().then((s) => s.browse_assets))).toBe(before);
});
