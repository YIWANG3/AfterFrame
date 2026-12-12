// While an import runs, the app asks the sidecar less
// (docs/review/2026-12-05-前后台资源争用梳理.md, B6). Every 4 s it asked for the
// counts, the grid again and, as the counts had changed, the filter bar's
// options: on a large library those took a third of a second each time, and
// the grid's answer grows with how far it is scrolled. Now the filter bar's
// options are asked when the import ends (and whenever the view changes),
// and the grid only when the counts say something came in.
//
// AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS keeps an import running long enough to
// count what is asked meanwhile, from the sidecar's trace.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const FILE_DELAY_MS = 2_000;
const FILES = 10;
const LIVE_REFRESH_MS = 4_000; // useImportPipeline.js

test.describe.configure({ mode: "serial" });

let ctx;
let root;
let shoot;
let files;
const asked = []; // { at, command, done } for each command the resident sidecar answered

const w = () => ctx.window;
const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
const running = () => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));
const between = (command, from, to) => asked.filter((entry) => entry.command === command && entry.at >= from && entry.at <= to).length;

// An import of `shoot`, from the moment it is seen running to the moment it is seen over.
async function importTimed() {
  await importThroughToolbar(ctx.app, w(), [shoot]);
  await expect.poll(running, { timeout: 15_000, intervals: [100] }).toBe(true);
  const startedAt = Date.now();
  const traceStart = asked.length;
  await expect.poll(running, { timeout: 90_000, intervals: [250] }).toBe(false);
  const endedAt = Date.now();
  expect(endedAt - startedAt).toBeGreaterThan(FILES * FILE_DELAY_MS * 0.7);
  return { startedAt, endedAt, traceStart };
}

test.beforeAll(async () => {
  test.setTimeout(60_000);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-import-refresh-")));
  shoot = path.join(root, "Shoot");
  fs.mkdirSync(shoot);
  files = [];
  for (let index = 0; index < FILES; index += 1) files.push(await writeUniqueJpeg(path.join(shoot, `ImportRefresh_${index}.jpg`)));
  ctx = await launchApp({ testName: "import-refresh-lighter", env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: String(FILE_DELAY_MS) } });
  const trace = readline.createInterface({ input: ctx.app.process().stdout, crlfDelay: Infinity });
  trace.on("line", (line) => {
    const match = /\[sidecar:resident\] (\S+) (\S+) in \d+ms/.exec(line);
    if (match) asked.push({ at: Date.now(), command: match[2], done: match[1] === "done" });
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("the grid follows an import as it runs; the filter bar's options are asked when it ends", async () => {
  test.setTimeout(150_000);
  const { startedAt, endedAt, traceStart } = await importTimed();
  const seconds = Math.round((endedAt - startedAt) / 1000);

  // Photos came in all along: the grid was asked again, every few seconds.
  expect(between("browse-images", startedAt, endedAt), `grid pages during a ${seconds} s import`).toBeGreaterThanOrEqual(3);

  // The window can refresh before our next latest-job poll sees the end.
  // With one import and no queue, only useJobs asks for its result by ID
  // (get-job). Split the trace there, even if both lines arrived together.
  let finish;
  await expect.poll(() => {
    finish = asked.findIndex((entry, i) => i >= traceStart && entry.command === "get-job" && entry.done);
    if (finish < 0) return 0;
    return asked.slice(finish + 1).filter((entry) => entry.command === "facet-values" && entry.done).length;
  }, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  const during = asked.slice(traceStart, finish).filter((entry) => entry.command === "facet-values");
  expect(during.length, `filter options during a ${seconds} s import`).toBeLessThanOrEqual(1);
  for (const file of files) await expect(card(file)).toBeVisible({ timeout: 10_000 });
});

test("an import that brings nothing new in leaves the grid alone", async () => {
  test.setTimeout(150_000);
  // The same folder again: every file is in the library already.
  const before = await w().evaluate(() => window.mediaWorkspace.getSummary().then((s) => s.browse_assets));
  const { startedAt, endedAt } = await importTimed();
  const seconds = Math.round((endedAt - startedAt) / 1000);

  // Starting it, and its first refresh 4 s in, ask for the grid as they
  // always did. After that its counts were asked every 4 s, and as they
  // didn't change, the grid wasn't.
  const settled = startedAt + LIVE_REFRESH_MS + 1_000;
  expect(between("summary", settled, endedAt), `counts during a ${seconds} s import`).toBeGreaterThanOrEqual(3);
  expect(between("browse-images", settled, endedAt), `grid pages during a ${seconds} s import`).toBeLessThanOrEqual(1);
  expect(await w().evaluate(() => window.mediaWorkspace.getSummary().then((s) => s.browse_assets))).toBe(before);
});
