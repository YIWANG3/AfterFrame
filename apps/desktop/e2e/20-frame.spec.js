// Frame presets through the UNIFIED canvas path — a preset becomes canvas
// margins + editable layers, and the normal save pipeline renders them. Guards
// the two things most likely to regress: (1) the save runs at ORIGINAL
// resolution (not the 2200px preview cap), (2) the preset margin expands the
// canvas and is filled with the template background. Uses a >2200px fixture so
// the full-res vs preview distinction is observable. And that each layer says
// which element of its template it is, and that a logo on the photo has its
// soft shadow.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openEditorOn, closeEditor } = require("./helpers/app");

const SRC_W = 3000, SRC_H = 2000; // deliberately > PREVIEW_MAX_EDGE (2200)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-unified-frame-"));
// Must live in e2e/fixtures/ — that dir is on the app's media:// allowlist, so
// the editor can load it (an arbitrary tmp path is blocked).
const BIG_FIXTURE = path.join(__dirname, "fixtures", "big-frame-3000.jpg");

async function makeBigFixture() {
  const p = BIG_FIXTURE;
  // simple horizontal gradient so it decodes as a normal photo
  const raw = Buffer.alloc(SRC_W * SRC_H * 3);
  for (let y = 0; y < SRC_H; y++) {
    for (let x = 0; x < SRC_W; x++) {
      const i = (y * SRC_W + x) * 3;
      raw[i] = (x / SRC_W) * 255; raw[i + 1] = (y / SRC_H) * 255; raw[i + 2] = 140;
    }
  }
  await sharp(raw, { raw: { width: SRC_W, height: SRC_H, channels: 3 } }).jpeg().toFile(p);
  return p;
}

test.describe("Frame preset save (unified canvas)", () => {
  let app, window, userDataDir, fixturePath;

  test.beforeAll(async () => {
    fixturePath = await makeBigFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "unified-frame" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
    try { fs.rmSync(BIG_FIXTURE, { force: true }); } catch { /* ignore */ }
  });

  test("applying a preset + saving keeps ORIGINAL resolution and adds the margin band", async () => {
    // bar-id: bottom-only margin, white background.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect
      .poll(() => window.evaluate(() => window.__afterframeTest.getState().canvasPad?.bottom), { timeout: 5_000 })
      .toBeGreaterThan(0.05);

    const outPath = path.join(tmp, "framed.jpg");
    await window.evaluate(async (p) => { await window.__afterframeTest.saveAs(p); }, outPath);

    expect(fs.existsSync(outPath)).toBe(true);
    const m = await sharp(outPath).metadata();
    expect(m.format).toBe("jpeg");
    // width == source width (bar preset adds no horizontal padding) → proves
    // the save ran on the full-res source, not the 2200px preview.
    expect(m.width).toBe(SRC_W);
    expect(m.width).toBeGreaterThan(2200);
    // the preset adds a bottom band → taller than the source.
    expect(m.height).toBeGreaterThan(SRC_H);

    // The band is filled with the template's white background.
    const { data, info } = await sharp(outPath).raw().toBuffer({ resolveWithObject: true });
    const midX = Math.floor(info.width / 2);
    const rowY = info.height - 10; // well inside the bottom band
    const idx = (rowY * info.width + midX) * info.channels;
    expect(data[idx]).toBeGreaterThan(230);
    expect(data[idx + 1]).toBeGreaterThan(230);
    expect(data[idx + 2]).toBeGreaterThan(230);
  });

  // A photo with EXIF: the template's text and logo need a camera and a lens.
  test("a preset's layers, its scrim too, carry the element of the template they are", async () => {
    await closeEditor(window);
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon EOS R6 Mark II
    await openEditorOn(window, row, "frame");
    const elements = () => window.evaluate(() => window.__afterframeTest.getState().layers
      .filter((l) => l.fromPreset).map((l) => [l.type, l.presetId, l.presetKey]));
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(elements).toEqual([
      ["text", "bar-id", "model"], ["text", "bar-id", "lens"], ["sticker", "bar-id", "logo"],
    ]);
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("overlay-exif"));
    await expect.poll(elements).toEqual([
      ["overlay", "overlay-exif", "scrim"], ["sticker", "overlay-exif", "logo"], ["text", "overlay-exif", "exif"],
    ]);
  });

  // R2's question 1: a logo on the photo has a soft shadow, as apply_frame always drew it
  // (black, 45 %: e2e 158 has it in the file); one in a margin has none.
  test("a template's logo has a soft shadow on the photo, and none in a margin", async () => {
    await closeEditor(window);
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon EOS R6 Mark II
    await openEditorOn(window, row, "frame");
    const logo = () => window.evaluate(() => window.__afterframeTest.getState().layers.find((l) => l.presetKey === "logo") ?? null);
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await logo())?.presetId).toBe("bar-id");
    expect((await logo()).shadow).toBeFalsy();
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("overlay-exif"));
    await expect.poll(async () => (await logo())?.presetId).toBe("overlay-exif");
    const onPhoto = await logo();
    expect(onPhoto).toMatchObject({ shadow: true, shadowX: 0, shadowY: 0 });
    expect(onPhoto.shadowBlur).toBeGreaterThan(0);
  });
});
