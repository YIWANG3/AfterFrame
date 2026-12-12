// HEIC (iPhone) photos end to end. Chromium cannot decode HEIC, so the app
// renders previews through sips in the sidecar and, when the lightbox asks
// for the original, main.js renders it to a JPEG cached under userData
// behind the media:// protocol (electron/media/protocol.js) — a path no spec had exercised
// (docs/review/2026-09-17-E2E覆盖率.md, A5). The fixture is a real-camera
// JPEG re-encoded as HEIC by sips at 800px, camera EXIF intact.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, callTool: mcpTool, galleryCards, importAndWait, openEditorOn, closeEditor, lacks, onMacOS14,
} = require("./helpers/app");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");

let ctx;
let importDir;

const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);

test.beforeAll(async () => {
  importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-heic-"));
  fs.copyFileSync(HEIC_FIXTURE, path.join(importDir, "IMG_4021.HEIC"));
  // The original through the JPEG render, as where the GPU can't draw it
  // (Windows, Intel); a Mac with it draws a HEIC on the GPU (e2e/127).
  ctx = await launchApp({ testName: "heic", lightboxGpu: false });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (importDir) fs.rmSync(importDir, { recursive: true, force: true });
});

test("a HEIC imports with its camera EXIF and a sips-rendered preview", async () => {
  test.setTimeout(90_000);
  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [importDir] });
  expect(imported.status).toBe("succeeded");
  const { assets } = await callTool("search_assets", { query: "IMG_4021", limit: 5 });
  expect(assets).toHaveLength(1);
  const detail = await callTool("get_asset", { asset_id: assets[0].asset_id });
  expect(detail.image_path).toMatch(/IMG_4021\.HEIC$/);
  expect(detail.image_metadata).toMatchObject({ camera_make: "Canon", camera_model: "Canon EOS R6m2" });
  expect(fs.existsSync(detail.image_preview_path)).toBe(true);
  // The preview is a real render, not a placeholder: served as JPEG bytes.
  const response = await fetch(`http://127.0.0.1:${ctx.mcpPort}/assets/${assets[0].asset_id}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/image\/jpeg/);
});

test("the lightbox shows the original through the HEIC → JPEG transcode", async () => {
  const { assets } = await callTool("search_assets", { query: "IMG_4021", limit: 5 });
  const assetId = assets[0].asset_id;
  await callTool("show_in_app", { asset_ids: [assetId] });
  const card = ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${assetId}"]`);
  await expect(card).toBeVisible({ timeout: 5_000 });
  await card.dblclick();

  const viewport = ctx.window.locator("[data-lightbox-viewport='true']");
  const preview = viewport.locator("[data-lightbox-layer='preview']");
  await expect(preview).toBeVisible({ timeout: 5_000 });
  // A media:// URL into previews/ (on Windows its backslashes arrive as %5C).
  await expect(preview).toHaveAttribute("src", /(\/|%5C)previews(\/|%5C)/i);

  // The detail layer requests the .HEIC itself; main.js answers with the
  // transcoded JPEG, which is the only way Chromium can decode it.
  const detail = viewport.locator("[data-lightbox-layer='detail']");
  await expect(detail).toHaveAttribute("src", /IMG_4021\.HEIC/);
  await expect(detail).toHaveCSS("visibility", "visible", { timeout: 10_000 });
  await expect.poll(() => detail.evaluate((img) => img.naturalWidth), { timeout: 10_000 }).toBe(800);
  const cached = fs.readdirSync(path.join(ctx.userDataDir, "transcode-cache")).filter((name) => name.endsWith(".jpg"));
  expect(cached.length).toBeGreaterThan(0);
});

// The detection used to cut the box out of the .HEIC itself, which sharp cannot
// decode: it looks at a picture the editor draws.
test("in the Sticker tool a part of a HEIC can be selected and detected in", async () => {
  test.skip(lacks("stickerExtract"), "the sticker tool is macOS-only for now");
  test.setTimeout(180_000);
  const { window, app } = ctx;
  const { assets } = await callTool("search_assets", { query: "IMG_4021", limit: 5 });
  const item = await callTool("get_asset", { asset_id: assets[0].asset_id });
  await openEditorOn(window, item);
  await window.getByTestId("tool-sticker").click();
  await expect(window.getByText("Detects the whole image. Drag a box on the canvas to limit it.")).toBeVisible();

  const { outputRect: photo } = await window.evaluate(() => window.__afterframeTest.getState());
  const stage = await window.locator("[data-editor-viewport='true']").boundingBox();
  const at = (fx, fy) => [stage.x + photo.x + fx * photo.width, stage.y + photo.y + fy * photo.height];
  await window.mouse.move(...at(0.25, 0.2));
  await window.mouse.down();
  await window.mouse.move(...at(0.75, 0.8), { steps: 12 });
  await window.mouse.up();
  await expect(window.getByText("Only inside the selection")).toBeVisible();

  const detect = window.getByRole("button", { name: "Detect subjects", exact: true });
  if (onMacOS14()) {
    await detect.click();
    // Found or not, as Vision has it, but no error.
    const found = window.getByText(/Detected \(\d+\)/i);
    await expect(found.or(window.getByText("No subject detected"))).toBeVisible({ timeout: 120_000 });
    // Back to the button, where there is a result to look at.
    if (await found.isVisible()) {
      await window.getByTestId("tool-crop").click();
      await window.getByTestId("tool-sticker").click();
      await expect(window.getByText("Only inside the selection")).toBeVisible();
    }
  }

  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("workspace:sticker-detect");
    ipcMain.handle("workspace:sticker-detect", (_event, { pngBytes }) => {
      globalThis.__heicDetected = Buffer.from(pngBytes).toString("base64");
      return { scratchDir: null, instances: [] };
    });
  });
  await detect.click();
  await expect.poll(() => app.evaluate(() => globalThis.__heicDetected ?? null), { timeout: 20_000 }).not.toBeNull();
  const png = Buffer.from(await app.evaluate(() => globalThis.__heicDetected), "base64");
  const { width, height, format } = await sharp(png).metadata();
  const region = await window.evaluate(() => window.__afterframeTest.getStickerSelection());
  expect(format).toBe("png");
  expect(Math.abs(width - region.w * 800), `${width} wide`).toBeLessThanOrEqual(1);
  expect(Math.abs(height - region.h * 533), `${height} high`).toBeLessThanOrEqual(1);
  expect(width).toBeGreaterThan(380);
  // The photo, not a blank.
  const { channels } = await sharp(png).removeAlpha().stats();
  expect(Math.max(...channels.map((c) => c.stdev))).toBeGreaterThan(8);
  await closeEditor(window);
});
