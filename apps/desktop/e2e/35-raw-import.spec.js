// RAW import and pairing, end to end. The catalog's headline feature (RAW ↔
// JPEG reverse lookup) had zero e2e coverage: scanner.py, the whole
// reverse_lookup scorer, file_types RAW detection and the enrichment runner
// never ran under Playwright (docs/review/2026-09-17-E2E覆盖率.md, A1/A2).
//
// Fixtures: two real Insta360 DNGs shrunk to ~200 KB by Adobe DNG Converter
// (fixtures/raw/make-raw-fixtures.py) — real camera EXIF, decodable by Image
// I/O, so sips previews and native dimensions work like on a user's library.
// The JPEGs are derived here at setup so their names/EXIF pick the pairing
// outcome deterministically (scorer weights in reverse_lookup.score_candidate):
//   luna-morning.jpg     sips export of luna-morning.dng: same stem, same EXIF
//                        → 0.99, auto_bound
//   luna-evening-2.jpg   pixels of luna-evening.dng re-encoded WITHOUT EXIF and
//                        cropped square: stem_key strips the "-2" (exact stem
//                        0.62 + alnum 0.14 + similarity 0.12), no time, no
//                        camera, aspect mismatch → 0.88, pending_confirmation
//   sunset-edit.jpg      unrelated name, no EXIF → filename-family veto, unmatched
// One app launch; the tests build on each other in order.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, waitForEditor, galleryCards, showFacet } = require("./helpers/app");
const { writeSyntheticDng, writeUnknownCameraArw } = require("./helpers/images");

// libvips keeps the files it read open, a JPEG mapped; Windows can't rewrite a held file
// (the case that rewrites the app's render of a RAW).
sharp.cache(false);

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");
// A media:// URL into the catalog's previews / previews-hd folder; on Windows
// the separators arrive encoded as %5C.
const PREVIEW_SRC = /(\/|%5C)previews(\/|%5C)/i;
const PREVIEW_HD_SRC = /(\/|%5C)previews-hd(\/|%5C)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ctx;
let work; // { root, rawDir, jpgDir, browseDir }

async function tool(name, args) {
  const response = await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args });
  expect(response.isError, `${name}: ${JSON.stringify(response.content)}`).toBeFalsy();
  return JSON.parse(response.content[0].text);
}

// import_directory waits up to ~25s itself; keep polling get_job_status after.
async function importAndWait(args) {
  let status = await tool("import_directory", args);
  const deadline = Date.now() + 90_000;
  while (!status.done && Date.now() < deadline) {
    await sleep(1500);
    const job = await tool("get_job_status", { job_id: status.job_id });
    status = { ...status, done: !job.running, status: job.status, error: job.error, result: job.result };
  }
  expect(status.status, JSON.stringify(status)).toBe("succeeded");
  // { key, label, result } per phase, keyed for the assertions.
  status.phases = Object.fromEntries((status.result?.phase_results || []).map((p) => [p.key, p.result]));
  return status;
}

async function browseByName() {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  return new Map(rows.map((row) => [path.basename(row.image_path), row]));
}

test.beforeAll(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-raw-"));
  const rawDir = path.join(root, "raw");
  const jpgDir = path.join(root, "exports");
  const browseDir = path.join(root, "raw-as-photos");
  for (const dir of [rawDir, jpgDir, browseDir]) fs.mkdirSync(dir);
  for (const name of ["luna-morning.dng", "luna-evening.dng"]) {
    fs.copyFileSync(path.join(RAW_FIXTURES, name), path.join(rawDir, name));
  }
  // The exports a real RAW converter would produce: the DNGs as JPEGs that
  // keep the camera EXIF (make/model/capture time). Made once on macOS with
  // `sips -s format jpeg -Z 1024 --out luna-<name>.jpg luna-<name>.dng`, so
  // platforms without sips get the same files.
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.jpg"), path.join(jpgDir, "luna-morning.jpg"));
  // sharp drops EXIF unless asked to keep it; the square crop breaks the aspect feature.
  await sharp(path.join(RAW_FIXTURES, "luna-evening.jpg")).extract({ left: 224, top: 0, width: 576, height: 576 }).jpeg().toFile(path.join(jpgDir, "luna-evening-2.jpg"));
  await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 230, g: 120, b: 40 } } }).jpeg().toFile(path.join(jpgDir, "sunset-edit.jpg"));
  // A RAW imported as a PHOTO (image_dirs) must not share bytes with a RAW
  // registered as a SOURCE (raw_dirs): asset ids are content fingerprints and
  // the photo path deliberately evicts its id from the candidate pool. A few
  // trailing bytes change the fingerprint; TIFF readers ignore them.
  fs.writeFileSync(path.join(browseDir, "luna-browse.dng"), Buffer.concat([fs.readFileSync(path.join(RAW_FIXTURES, "luna-evening.dng")), Buffer.alloc(64)]));
  work = { root, rawDir, jpgDir, browseDir };

  ctx = await launchApp({ testName: "raw-import" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (work) fs.rmSync(work.root, { recursive: true, force: true });
});

test("combined import: RAW sources are scanned and each JPEG lands on the right pairing outcome", async () => {
  test.setTimeout(150_000);
  const status = await importAndWait({ raw_dirs: [work.rawDir], image_dirs: [work.jpgDir] });
  expect(status.phases.scan_sources, JSON.stringify(status.result)).toMatchObject({ indexed: 2, discovered: 2 });
  expect(status.phases.match_processed_media).toMatchObject({
    processed: 3,
    status_counts: { auto_bound: 1, pending_confirmation: 1, unmatched: 1 },
  });
  expect(status.phases.generate_previews).toMatchObject({ generated: 3, failed: 0 });

  const rows = await browseByName();
  expect([...rows.keys()].sort()).toEqual(["luna-evening-2.jpg", "luna-morning.jpg", "sunset-edit.jpg"].concat(
    // the seeded catalog's own 10 images are still there
    [...rows.keys()].filter((n) => !n.startsWith("luna") && !n.startsWith("sunset")),
  ).sort());

  const morning = rows.get("luna-morning.jpg");
  expect(morning.match_status).toBe("auto_bound");
  expect(morning.raw_path).toMatch(/luna-morning\.dng$/);
  expect(Number(morning.score)).toBeGreaterThanOrEqual(0.9);

  const evening = rows.get("luna-evening-2.jpg");
  expect(evening.match_status).toBe("pending_confirmation");
  expect(Number(evening.score)).toBeGreaterThanOrEqual(0.7);
  expect(Number(evening.score)).toBeLessThan(0.9);

  const sunset = rows.get("sunset-edit.jpg");
  expect(sunset.match_status).toBe("unmatched");
  expect(sunset.raw_path).toBeNull();

  // get_asset exposes the scorer's reasoning: the winning candidate and features.
  const detail = await tool("get_asset", { asset_id: morning.asset_id });
  expect(detail.candidates[0].path).toMatch(/luna-morning\.dng$/);
  expect(detail.feature_vector).toMatchObject({ exact_stem_key: 1, capture_time: 1, camera_model: 1 });
  expect(detail.raw_metadata).toMatchObject({ camera_model: "Luna Ultra" });
});

test("status scopes split paired from unpaired", async () => {
  const matched = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "matched", limit: 200 }));
  expect(matched.map((r) => path.basename(r.image_path))).toEqual(["luna-morning.jpg"]);
  const unmatched = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "unmatched", limit: 200 }));
  expect(unmatched.map((r) => path.basename(r.image_path)).filter((n) => n.startsWith("luna") || n.startsWith("sunset")).sort())
    .toEqual(["luna-evening-2.jpg", "sunset-edit.jpg"]);
  const viaMcp = await tool("search_assets", { status: "matched", limit: 50 });
  expect(viaMcp.assets.map((a) => a.asset_id)).toEqual(matched.map((r) => r.asset_id));
  // "Has Paired RAW" (once "With Raw") left the sidebar for the filter bar: the has_raw condition is the same set.
  const withRaw = await tool("search_assets", { has_raw: true, limit: 50 });
  expect(withRaw.assets.map((a) => a.asset_id)).toEqual(matched.map((r) => r.asset_id));
  const withoutRaw = await tool("search_assets", { has_raw: false, limit: 50 });
  expect(withoutRaw.assets.map((a) => a.asset_id)).not.toContain(matched[0].asset_id);
  expect(withoutRaw.assets.map((a) => a.asset_id)).toEqual(expect.arrayContaining(unmatched.map((r) => r.asset_id)));
  const options = await ctx.window.evaluate(() => window.mediaWorkspace.getFacetValues({ status: "all" }));
  expect(options.has_raw).toEqual([{ value: "true", count: 1 }, { value: "false", count: expect.any(Number) }]);
  // On the bar: a yes / no dropdown, its first row "Any", not "Any Paired RAW".
  const bar = ctx.window.locator("[data-filter-bar]");
  await showFacet(ctx.window, "has_raw");
  await bar.getByRole("button", { name: "Paired RAW", exact: true }).click();
  const panel = ctx.window.locator("[data-popover-panel]");
  await expect(panel.getByRole("button", { name: "Any", exact: true })).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: /^Has paired RAW/ })).toBeVisible();
  await ctx.window.keyboard.press("Escape");
});

test("raw_pairing lists the ambiguous match; confirm_match settles it and links the assets", async () => {
  const pending = await tool("raw_pairing", { action: "list_pending" });
  expect(pending.count).toBe(1);
  const [entry] = pending.pending;
  expect(entry.image_path).toMatch(/luna-evening-2\.jpg$/);
  expect(entry.candidates.length).toBeGreaterThanOrEqual(1);
  expect(entry.candidates[0].path).toMatch(/luna-evening\.dng$/);

  const confirmed = await tool("raw_pairing", { action: "confirm_match", image_path: entry.image_path, raw_asset_id: entry.candidates[0].raw_asset_id });
  expect(confirmed).toBeTruthy();

  const detail = await tool("get_asset", { asset_id: entry.image_asset_id });
  expect(detail.match_status).toBe("manual_confirmed");
  expect(detail.raw_path).toMatch(/luna-evening\.dng$/);
  expect((await tool("raw_pairing", { action: "list_pending" })).count).toBe(0);
  const matched = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "matched", limit: 200 }));
  expect(matched.map((r) => path.basename(r.image_path)).sort()).toEqual(["luna-evening-2.jpg", "luna-morning.jpg"]);
});

test("the Inspector shows the paired RAW as the source", async () => {
  const rows = await browseByName();
  const morning = rows.get("luna-morning.jpg");
  await tool("show_in_app", { asset_ids: [morning.asset_id] });
  await expect(ctx.window.locator(`[data-asset-id="${morning.asset_id}"][data-selected='true']`)).toBeVisible({ timeout: 5_000 });
  await expect(ctx.window.getByText("RAW Source")).toBeVisible({ timeout: 5_000 });
  await expect(ctx.window.getByRole("button", { name: /luna-morning\.dng/ })).toBeVisible();

  const sunset = rows.get("sunset-edit.jpg");
  await tool("show_in_app", { asset_ids: [sunset.asset_id] });
  await expect(ctx.window.locator(`[data-asset-id="${sunset.asset_id}"][data-selected='true']`)).toBeVisible({ timeout: 5_000 });
  await expect(ctx.window.getByText("Not linked")).toBeVisible({ timeout: 5_000 });
});

test("enrichment upgrades the matcher-profile RAW scan to full metadata", async () => {
  test.setTimeout(90_000);
  // The import scans RAW with the cheap "matcher" profile; enrichment is the
  // second pass that reads the full EXIF set. Never started by any other spec.
  const started = await ctx.window.evaluate(() => window.mediaWorkspace.startEnrichment());
  expect(started.jobId).toBeTruthy();
  await expect.poll(async () => (await ctx.window.evaluate(() => window.mediaWorkspace.getEnrichmentStatus())).status, { timeout: 60_000 })
    .toBe("succeeded");
  const rows = await browseByName();
  const detail = await tool("get_asset", { asset_id: rows.get("luna-morning.jpg").asset_id });
  expect(detail.raw_metadata).toMatchObject({ camera_make: "Insta360", camera_model: "Luna Ultra", iso: 275 });
});

test("a RAW imported as a photo is browseable with a rendered preview and native dimensions", async () => {
  test.setTimeout(150_000);
  await importAndWait({ image_dirs: [work.browseDir] });
  const rows = await browseByName();
  const raw = rows.get("luna-browse.dng");
  expect(raw, [...rows.keys()].join(",")).toBeTruthy();
  expect(raw.asset_type).toBe("raw");
  expect(raw.match_status).toBe("unmatched");

  const detail = await tool("get_asset", { asset_id: raw.asset_id });
  expect(detail.image_metadata).toMatchObject({ width: 1024, height: 576, camera_model: "Luna Ultra" });
  expect(detail.image_preview_path).toBeTruthy();

  // The preview is what the gallery and MCP clients see — served like any photo.
  const response = await fetch(`http://127.0.0.1:${ctx.mcpPort}/assets/${raw.asset_id}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/image\/jpeg/);
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(2000);

  await tool("show_in_app", { asset_ids: [raw.asset_id] });
  await expect(ctx.window.locator(`[data-asset-id="${raw.asset_id}"]`)).toBeVisible({ timeout: 5_000 });
});

test("a RAW's HD preview is made when the lightbox opens it, not at import", async () => {
  test.setTimeout(90_000);
  const raw = (await browseByName()).get("luna-browse.dng");
  expect((await tool("get_asset", { asset_id: raw.asset_id })).image_preview_hd_path).toBeFalsy();

  await tool("show_in_app", { asset_ids: [raw.asset_id] });
  await ctx.window.locator(`[data-asset-id="${raw.asset_id}"]`).dblclick();
  const viewport = ctx.window.locator("[data-lightbox-viewport='true']");
  await expect(viewport.locator("[data-lightbox-layer='preview']")).toHaveAttribute("src", PREVIEW_SRC, { timeout: 10_000 });
  // It arrives after the thumbnail, as the detail layer an image's original would be.
  await expect(viewport.locator("[data-lightbox-layer='detail']")).toHaveAttribute("src", PREVIEW_HD_SRC, { timeout: 60_000 });
  expect((await tool("get_asset", { asset_id: raw.asset_id })).image_preview_hd_path).toMatch(/previews-hd/);
  await ctx.window.keyboard.press("Escape");
});

test("byte-identical RAW copies are two photos, and their cards hold still", async () => {
  test.setTimeout(150_000);
  // A re-downloaded "B0000333 (1).3FR": the same bytes, its own mtime. Keyed
  // by content, both were one asset whose mtime matched only one file; the
  // other card read as changed on disk, and the gallery repaired and
  // re-rendered both every couple of seconds.
  const dupDir = path.join(work.root, "copies");
  fs.mkdirSync(dupDir);
  // Trailing bytes keep them apart from the RAW sources' fingerprints.
  const bytes = Buffer.concat([fs.readFileSync(path.join(RAW_FIXTURES, "luna-morning.dng")), Buffer.alloc(128)]);
  const names = ["B0000333.dng", "B0000333 (1).dng"];
  names.forEach((name, n) => {
    const file = path.join(dupDir, name);
    fs.writeFileSync(file, bytes);
    const mtime = new Date(1_700_000_000_000 + n * 4000);
    fs.utimesSync(file, mtime, mtime);
  });
  await importAndWait({ image_dirs: [dupDir] });

  const all = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  const cards = names.map((name) => all.filter((row) => path.basename(row.image_path) === name));
  expect(cards.map((rows) => rows.length)).toEqual([1, 1]);
  const [original, copy] = cards.map(([row]) => row);
  expect(original.asset_id).not.toBe(copy.asset_id);
  // Neither reads as changed on disk, as the grid asks for the cards in view
  // (browse answers from the catalog alone).
  const live = await ctx.window.evaluate((ids) => window.mediaWorkspace.checkSources({ assetIds: ids }), [original.asset_id, copy.asset_id]);
  expect([live[original.asset_id]?.source_changed, live[copy.asset_id]?.source_changed]).toEqual([false, false]);

  // Their previews load once and stay put: no repair re-renders them. Cards
  // are found by file, since a shared asset id is the bug.
  await tool("show_in_app", { asset_ids: [original.asset_id] });
  const paths = [original.image_path, copy.image_path];
  const loadedSources = () => ctx.window.evaluate((wanted) => wanted.map((imagePath) => {
    const card = [...document.querySelectorAll("[data-image-path]")].find((el) => el.dataset.imagePath === imagePath);
    const img = card?.querySelector("img");
    return img?.classList.contains("opacity-100") ? img.getAttribute("src") : null;
  }), paths);
  await expect.poll(async () => (await loadedSources()).every(Boolean), { timeout: 15_000 }).toBe(true);
  const seen = paths.map(() => new Set());
  for (let tick = 0; tick < 40; tick += 1) {
    (await loadedSources()).forEach((src, n) => seen[n].add(src ?? "(blank)"));
    await sleep(100);
  }
  expect(seen.map((set) => set.size), JSON.stringify(seen.map((set) => [...set]))).toEqual([1, 1]);
});

// Out of the editor by the keys: a photo opens in Crop, so one Escape is out of that and the
// next out of the editor.
async function escapeEditor() {
  await ctx.window.keyboard.press("Escape");
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getState().mode)).toBe("properties");
  await ctx.window.keyboard.press("Escape");
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
}

// The 0.5.8 report: two ARWs compared from the context menu showed two broken
// images. Compare handed the RAW file itself to an <img>.
test("Compare shows RAWs decoded — two RAWs, and a RAW beside a JPEG — and zooms both sides together", async () => {
  test.setTimeout(120_000);
  const rows = await browseByName();
  const card = (row) => ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${row.asset_id}"]`);
  const images = () => ctx.window.getByTestId("compare-image");
  const decoded = () => images().evaluateAll((els) => els.map((img) => ({
    src: decodeURIComponent(img.getAttribute("src") || ""), ok: img.complete && img.naturalWidth > 0,
  })));
  async function compare(a, b) {
    await tool("show_in_app", { asset_ids: [a.asset_id] });
    await card(a).click();
    await card(b).click({ modifiers: ["Meta"] });
    await expect(ctx.window.locator("[data-gallery-item='true'][data-selected='true']")).toHaveCount(2);
    await card(b).click({ button: "right" });
    await ctx.window.getByText("Compare", { exact: true }).click();
    await expect(ctx.window.getByTestId("compare-header")).toBeVisible();
    await expect(images()).toHaveCount(2);
  }

  const [rawA, rawB] = ["B0000333.dng", "B0000333 (1).dng"].map((name) => rows.get(name));
  await compare(rawA, rawB);
  // Both sides decode, and neither is the RAW file.
  await expect.poll(async () => (await decoded()).every((side) => side.ok && !/\.dng$/i.test(side.src)), { timeout: 15_000 }).toBe(true);
  // The HD previews are made on demand and take over, as in the lightbox.
  await expect.poll(async () => (await decoded()).every((side) => side.ok && /[\\/]previews-hd[\\/]/.test(side.src)), { timeout: 60_000 }).toBe(true);
  // Each side is named by its file, not "Before" / "After".
  await expect(images().nth(0)).toHaveAttribute("alt", "B0000333.dng");
  await expect(images().nth(1)).toHaveAttribute("alt", "B0000333 (1).dng");

  // One wheel notch zooms both one step (utils/wheelZoom.js), around the same
  // point; switching layout keeps them decoded.
  await images().first().hover();
  await ctx.window.mouse.wheel(0, -120);
  const transforms = () => images().evaluateAll((els) => els.map((img) => img.style.transform));
  await expect.poll(async () => Number(/scale\(([^)]+)\)/.exec((await transforms())[0])?.[1])).toBeCloseTo(1.35, 3);
  const [first, second] = await transforms();
  expect(second).toBe(first);
  await ctx.window.getByTestId("compare-layout-controls").getByRole("button").nth(1).click();
  await expect.poll(async () => (await decoded()).every((side) => side.ok)).toBe(true);
  await ctx.window.getByTestId("compare-close").click();
  await expect(ctx.window.getByTestId("compare-header")).toHaveCount(0);

  // A RAW beside a JPEG: the JPEG side is its original, the RAW side a preview.
  const raw = rows.get("luna-browse.dng");
  const jpeg = rows.get("luna-morning.jpg");
  await compare(raw, jpeg);
  await expect.poll(async () => {
    const sides = await decoded();
    return sides.every((side) => side.ok)
      && sides.some((side) => /[\\/]luna-morning\.jpg$/.test(side.src))
      && !sides.some((side) => /\.dng$/i.test(side.src));
  }, { timeout: 30_000 }).toBe(true);
  await ctx.window.getByTestId("compare-close").click();
});

// The 0.5.8 report: JPEGs exported from a CR2 and a RAF in the editor showed
// "RAW source: not linked" — registered against the preview they were drawn
// from, not the RAW.
test("an export saved from the editor on a RAW names that RAW as its source and leads back to it", async () => {
  test.setTimeout(120_000);
  const raw = (await browseByName()).get("luna-browse.dng");
  const out = path.join(fs.realpathSync(work.root), "luna-browse_edited.jpg");
  await tool("show_in_app", { asset_ids: [raw.asset_id] });
  await ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"]`).click();
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("luna-browse.dng");
  await ctx.window.keyboard.press("e");
  // This DNG's image data is JPEG XL, which LibRaw on Windows can't decode
  // (Image I/O does on the Mac): there the editor edits the 256×144 preview
  // the DNG embeds, and says so.
  const previewOnly = process.platform === "win32";
  if (previewOnly) {
    await expect(ctx.window.getByText("Editing the RAW's preview", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(ctx.window.getByText(
      "This RAW can't be decoded at full size here, so edits and saves use its 256×144 preview instead of 1024×576.",
    )).toBeVisible();
  }
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 30_000 });
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });

  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, out);
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
  await expect(ctx.window.getByText("Saved", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  expect(fs.existsSync(out)).toBe(true);
  // Untouched, so the RAW's own size: this RAW's HD preview is a full-size
  // render. Or, where it can't be decoded, the preview's.
  expect(await sharp(out).metadata()).toMatchObject(previewOnly ? { width: 256, height: 144 } : { width: 1024, height: 576 });

  const detail = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), out);
  expect(detail.raw_path).toBe(raw.image_path);
  expect(detail.raw_asset_id).toBe(raw.asset_id);
  expect(detail.match_status).toBe("manual_confirmed");
  expect(detail.raw_in_library).toBe(true);
  await escapeEditor();

  // The export's Inspector names the RAW, and one click opens it in the gallery.
  await tool("show_in_app", { asset_ids: [detail.asset_id] });
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("luna-browse_edited.jpg", { timeout: 10_000 });
  await expect(ctx.window.getByTestId("inspector-raw-source")).toContainText("luna-browse.dng");
  await ctx.window.getByTestId("inspector-show-raw").click();
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("luna-browse.dng", { timeout: 10_000 });
  await expect(ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"][data-selected='true']`)).toBeVisible();
});

// The 0.5.8 report: an untouched save of an 11648×8735 RAF came out at
// 4000×3000, the size of the JPEG the camera embedded, which is what the HD
// preview is when it is 2000 px or more. A synthetic DNG has the same shape at
// a test's size: 2048×1152 of raw data, a 2000×1125 preview inside.
test("editing a RAW whose embedded preview is smaller than the RAW saves the RAW's full size", async () => {
  test.setTimeout(150_000);
  const dir = path.join(work.root, "embedded-smaller");
  fs.mkdirSync(dir);
  await writeSyntheticDng(path.join(dir, "gfx-like.dng"));
  await importAndWait({ image_dirs: [dir] });
  const raw = (await browseByName()).get("gfx-like.dng");
  expect(raw.image_metadata).toMatchObject({ width: 2048, height: 1152 });

  await tool("show_in_app", { asset_ids: [raw.asset_id] });
  await ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"]`).click();
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("gfx-like.dng");
  await ctx.window.keyboard.press("e");
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 30_000 });
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
  // The HD preview is the embedded 2000 px JPEG; the editor did not stop there.
  const hd = (await tool("get_asset", { asset_id: raw.asset_id })).image_preview_hd_path;
  expect(await sharp(hd).metadata()).toMatchObject({ width: 2000, height: 1125 });
  // The render the editor edits is the app's own, and an agent's batch may prune it
  // before the save: the saved file's EXIF is the RAW's, not the render's. Its EXIF made
  // another camera's (the sidecar's render keeps the RAW's), as e2e 28 does for agents.
  const cache = path.join(ctx.userDataDir, "raw-edit-cache");
  const [render] = fs.readdirSync(cache).filter((name) => name.endsWith(".jpg")).map((name) => path.join(cache, name));
  const renamed = await sharp(render).withExif({ IFD0: { Make: "Rendition", Model: "Not the RAW" } }).jpeg({ quality: 95 }).toBuffer();
  fs.writeFileSync(render, renamed);

  const out = path.join(fs.realpathSync(work.root), "gfx-like_edited.jpg");
  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, out);
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
  await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), out))?.raw_path, { timeout: 15_000 })
    .toBe(raw.image_path);
  const saved = await sharp(out).metadata();
  expect(saved).toMatchObject({ width: 2048, height: 1152 });
  const exif = saved.exif?.toString("latin1") ?? "";
  expect(exif, "the RAW's camera").toContain("Synthetic DNG");
  expect(exif).not.toContain("Not the RAW");
  // Rendered once into the userData cache, not into the catalog.
  expect(fs.readdirSync(cache).filter((name) => name.endsWith(".jpg"))).toHaveLength(1);
  await escapeEditor();
});

test("a RAW from a camera too new for any decoder shows the JPEG the camera embedded", async () => {
  test.setTimeout(150_000);
  // An A7 V ARW under LibRaw 0.22: LibRaw rejects the file and Image I/O can't
  // render it, so the gallery waited on a preview that never came.
  const dir = path.join(work.root, "unknown-camera");
  fs.mkdirSync(dir);
  const colour = { r: 40, g: 90, b: 210 };
  await writeUnknownCameraArw(path.join(dir, "DSC00001.ARW"), { width: 2400, height: 1600, orientation: 6, colour });
  await importAndWait({ image_dirs: [dir] });
  const raw = (await browseByName()).get("DSC00001.ARW");
  expect(raw, "imported").toBeTruthy();
  expect(raw.asset_type).toBe("raw");

  const detail = await tool("get_asset", { asset_id: raw.asset_id });
  expect(detail.image_preview_path).toBeTruthy();
  // The embedded preview, unrotated and tagged with the RAW's orientation.
  expect(await sharp(detail.image_preview_path).metadata()).toMatchObject({ width: 512, height: 341, orientation: 6 });
  const { channels } = await sharp(detail.image_preview_path).stats();
  const drift = channels.slice(0, 3).map((c, i) => Math.abs(c.mean - [colour.r, colour.g, colour.b][i]));
  expect(Math.max(...drift), `means ${channels.map((c) => Math.round(c.mean))}`).toBeLessThan(12);

  await tool("show_in_app", { asset_ids: [raw.asset_id] });
  const card = ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"]`);
  await expect(card.locator("img").first()).toHaveAttribute("src", PREVIEW_SRC, { timeout: 15_000 });
  await expect(card.locator("[data-preview-pending]")).toHaveCount(0);

  // The lightbox's detail layer is the embedded JPEG at its full size.
  await card.dblclick();
  // Upright (orientation 6) over a 7040 × 4688 sensor: the header gives the size as
  // the photo shows, like the grid card, not the stored landscape matrix.
  await expect(card).toContainText("4688 × 7040");
  await expect(ctx.window.locator("[data-layer='lightbox']")).toContainText("4688 × 7040");
  const viewport = ctx.window.locator("[data-lightbox-viewport='true']");
  await expect(viewport.locator("[data-lightbox-layer='detail']")).toHaveAttribute("src", PREVIEW_HD_SRC, { timeout: 60_000 });
  const hd = (await tool("get_asset", { asset_id: raw.asset_id })).image_preview_hd_path;
  expect(await sharp(hd).metadata()).toMatchObject({ width: 2400, height: 1600, orientation: 6 });
  await ctx.window.keyboard.press("Escape");
});

test("Add RAW Sources finds a camera JPEG's RAW renamed and kept in another folder, by body and shot", async () => {
  test.setTimeout(150_000);
  // #416: RAWs renamed by a rule on a NAS, the camera's JPEGs elsewhere under
  // the camera's names, so no name is shared. fixtures/raw/renamed holds
  // copies of luna-morning.dng/.jpg (all taken in the same second) with the
  // body serial, ImageUniqueID and sub-seconds a camera writes, put in with
  //   exiftool -o <out> -ExifIFD:SerialNumber=<s> -ExifIFD:ImageUniqueID=<id> -ExifIFD:SubSecTimeOriginal=<ss> <src>
  //   Luna morning 001.dng  LU0001234, …4ed1, 25  the JPEG's own shot
  //   Luna morning 002.dng  LU0001234, …4ee2, 58  the next frame of a burst
  //   Second body 001.dng   LU0005678, …09a1, 25  another body, same instant
  //   DSC_1261.jpg          LU0001234, …4ed1, 25
  const renamed = path.join(RAW_FIXTURES, "renamed");
  const nas = path.join(work.root, "nas", "2026", "08-18 Morning");
  const pictures = path.join(work.root, "camera-jpegs");
  fs.mkdirSync(nas, { recursive: true });
  fs.mkdirSync(pictures);
  for (const name of fs.readdirSync(renamed).filter((n) => n.endsWith(".dng"))) {
    fs.copyFileSync(path.join(renamed, name), path.join(nas, name));
  }
  fs.copyFileSync(path.join(renamed, "DSC_1261.jpg"), path.join(pictures, "DSC_1261.jpg"));

  const status = await importAndWait({ raw_dirs: [nas], image_dirs: [pictures] });
  expect(status.phases.scan_sources, JSON.stringify(status.result)).toMatchObject({ indexed: 3, discovered: 3 });
  expect(status.phases.match_processed_media).toMatchObject({ processed: 1, status_counts: { auto_bound: 1 } });

  const photo = (await browseByName()).get("DSC_1261.jpg");
  expect(photo.match_status).toBe("auto_bound");
  expect(photo.raw_path).toMatch(/2026-08-18 Luna morning 001\.dng$/);
  const detail = await tool("get_asset", { asset_id: photo.asset_id });
  expect(detail.feature_vector).toMatchObject({ same_body: 1, same_shot: 1, exact_stem_key: 0 });
  const candidates = detail.candidates.map((c) => path.basename(c.path));
  expect(candidates[0]).toBe("2026-08-18 Luna morning 001.dng");
  // Neither the other body nor the burst's next frame is offered.
  expect(candidates).not.toContain("2026-08-18 Luna morning 002.dng");
  expect(candidates).not.toContain("2026-08-18 Second body 001.dng");

  await tool("show_in_app", { asset_ids: [photo.asset_id] });
  await expect(ctx.window.locator(`[data-asset-id="${photo.asset_id}"][data-selected='true']`)).toBeVisible({ timeout: 5_000 });
  await expect(ctx.window.getByTestId("inspector-raw-source")).toContainText("2026-08-18 Luna morning 001.dng", { timeout: 5_000 });
});

test("the Inspector marks a RAW source left to confirm, and confirms it or rules it out", async () => {
  test.setTimeout(150_000);
  // Two exports matched only by name (no EXIF, square crops: 0.88, below
  // auto-bind), each to confirm against its DNG among the RAW sources.
  const dir = path.join(work.root, "to-confirm");
  fs.mkdirSync(dir);
  for (const name of ["luna-morning", "luna-evening"]) {
    await sharp(path.join(RAW_FIXTURES, `${name}.jpg`)).extract({ left: 224, top: 0, width: 576, height: 576 }).jpeg()
      .toFile(path.join(dir, `${name}-3.jpg`));
  }
  // The RAW sources again (unchanged, so not read): the test stands on its
  // own when an earlier one failed and the file restarted without its state.
  const status = await importAndWait({ raw_dirs: [work.rawDir], image_dirs: [dir] });
  expect(status.phases.match_processed_media).toMatchObject({ status_counts: { pending_confirmation: 2 } });
  const rows = await browseByName();
  const morning = rows.get("luna-morning-3.jpg");
  const evening = rows.get("luna-evening-3.jpg");
  const pending = ctx.window.getByTestId("inspector-raw-source-pending");

  async function select(row) {
    await tool("show_in_app", { asset_ids: [row.asset_id] });
    await expect(ctx.window.locator(`[data-asset-id="${row.asset_id}"][data-selected='true']`)).toBeVisible({ timeout: 5_000 });
    await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText(path.basename(row.image_path));
  }

  // Shown as the source, but marked: until now it looked bound.
  await select(morning);
  await expect(ctx.window.getByTestId("inspector-raw-source")).toContainText("luna-morning.dng");
  await expect(pending).toContainText("To confirm");
  await ctx.window.getByTestId("inspector-raw-source-confirm").click();
  await expect(pending).toHaveCount(0);
  await expect(ctx.window.getByTestId("inspector-raw-source")).toContainText("luna-morning.dng");
  expect((await tool("get_asset", { asset_id: morning.asset_id })).match_status).toBe("manual_confirmed");
  const withRaw = await tool("search_assets", { has_raw: true, limit: 50 });
  expect(withRaw.assets.map((a) => a.asset_id)).toContain(morning.asset_id);

  // Not this one: nothing else was worth confirming, so it is unlinked.
  await select(evening);
  await expect(ctx.window.getByTestId("inspector-raw-source")).toContainText("luna-evening.dng");
  await ctx.window.getByTestId("inspector-raw-source-reject").click();
  await expect(ctx.window.getByText("Not linked")).toBeVisible({ timeout: 5_000 });
  await expect(pending).toHaveCount(0);
  const rejected = await tool("get_asset", { asset_id: evening.asset_id });
  expect(rejected.match_status).toBe("unmatched");
  expect(rejected.raw_path).toBeNull();

  // Importing the folder again matches it again, but never offers that RAW.
  await importAndWait({ raw_dirs: [work.rawDir], image_dirs: [dir] });
  const again = await tool("get_asset", { asset_id: evening.asset_id });
  expect(again.match_status).toBe("unmatched");
  expect(again.candidates.map((c) => path.basename(c.path))).not.toContain("luna-evening.dng");
  const stillPending = await tool("raw_pairing", { action: "list_pending" });
  expect(stillPending.pending.map((p) => path.basename(p.image_path))).not.toContain("luna-evening-3.jpg");
});
