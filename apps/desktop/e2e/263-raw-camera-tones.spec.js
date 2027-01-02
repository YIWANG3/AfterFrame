// A RAW whose embedded JPEG is too small to show large (DJI, Hasselblad, older
// Sony) is decoded by LibRaw on Windows, and was dark and grey there. It is now
// about as bright as that JPEG (raw_tone.py): in the lightbox, and in the editor.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait, callTool, waitForEditor } = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");

test.skip(process.platform !== "win32", "macOS renders RAWs itself");

// One of 16 × 9 places is black in the RAW and not in the JPEG inside, which
// tells a decode from that JPEG made larger.
const BLACK = { x: 1024, y: 512, width: 128, height: 128 };
const BLACK_AT = 4 * 16 + 8;
async function places(file) {
  const data = await sharp(file).resize(16, 9, { fit: "fill", kernel: "nearest" }).removeAlpha().raw().toBuffer();
  return Array.from({ length: 16 * 9 }, (_, i) => [...data.subarray(i * 3, i * 3 + 3)]);
}
// The mean difference everywhere else, in levels of 255.
function off(a, b) {
  const apart = a.flatMap((colour, i) => (i === BLACK_AT ? [] : colour.map((value, c) => Math.abs(value - b[i][c]))));
  return apart.reduce((sum, value) => sum + value, 0) / apart.length;
}
function expectTones(shown, wanted) {
  expect(off(shown, wanted)).toBeLessThan(10);
  expect(Math.max(...shown[BLACK_AT]), "decoded from the RAW").toBeLessThan(40);
  expect(Math.max(...wanted[BLACK_AT])).toBeGreaterThan(90);
}
// A scene as a camera might show it: with the middle tones brighter, or darker,
// than cameras have them on average.
const CAMERAS = { brighter: [1, 2], darker: [1.8, 1] };

test("a RAW decoded on Windows is as bright as the JPEG its camera embedded", async () => {
  test.setTimeout(150_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-raw-tones-"));
  const shown = (camera) => `${dir}-${camera}.png`;
  const ctx = await launchApp({ testName: "raw-tones" });
  const { window, mcpPort, app, userDataDir } = ctx;
  const small = { previewWidth: 960, previewHeight: 540 };
  try {
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    const importAll = async () => expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    // Opens it in the lightbox; returns the HD preview that is shown there.
    const openLarge = async (name) => {
      const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
      const { asset_id } = rows.find((row) => path.basename(row.image_path) === name);
      await callTool(mcpPort, "show_in_app", { asset_ids: [asset_id] });
      await window.locator(`[data-gallery-item=true][data-asset-id="${asset_id}"]`).dblclick();
      await expect(window.locator("[data-lightbox-viewport=true] img[src*='previews-hd']")).toBeVisible({ timeout: 60_000 });
      return (await callTool(mcpPort, "get_asset", { asset_id })).image_preview_hd_path;
    };

    // One scene. First with a picture of one colour embedded, which says nothing
    // about it; then with the scene itself, as two cameras show it.
    await writeSyntheticDng(path.join(dir, "plain.dng"), small);
    await importAll();
    const plain = await openLarge("plain.dng");
    await window.keyboard.press("Escape");
    const wanted = {};
    for (const [camera, gamma] of Object.entries(CAMERAS)) {
      await sharp(plain).resize(2000, 1125, { fit: "fill" }).gamma(...gamma).png().toFile(shown(camera));
      wanted[camera] = await places(shown(camera));
      expect(off(await places(plain), wanted[camera])).toBeGreaterThan(12);
      await writeSyntheticDng(path.join(dir, `${camera}.dng`), { ...small, previewOf: shown(camera), black: BLACK });
    }
    await writeSyntheticDng(path.join(dir, "large-preview.dng"), { previewOf: shown("brighter"), black: BLACK });
    await importAll();

    // Too small to show large: the HD preview is a decode of the RAW.
    for (const camera of Object.keys(CAMERAS)) {
      const decoded = await openLarge(`${camera}.dng`);
      expect(await sharp(decoded).metadata()).toMatchObject({ width: 2048, height: 1152 });
      expectTones(await places(decoded), wanted[camera]);
      await window.keyboard.press("Escape");
    }

    // Large enough to show, but not as large as the RAW: what the editor edits
    // is a decode, and looks like the preview it was opened from.
    await openLarge("large-preview.dng");
    await window.keyboard.press("e");
    await waitForEditor(window, { preview: true, previewTimeout: 90_000 });
    const cache = path.join(userDataDir, "raw-edit-cache");
    const renders = fs.readdirSync(cache).filter((name) => name.endsWith(".jpg")).map((name) => path.join(cache, name));
    expect(renders).toHaveLength(1);
    expect(await sharp(renders[0]).metadata()).toMatchObject({ width: 2048, height: 1152 });
    expectTones(await places(renders[0]), wanted.brighter);
    // And that is the picture in the editor: black where only the RAW is.
    const shownAt = (x, y) => window.evaluate(([fx, fy]) => window.__afterframeTest.sampleSourcePixel(fx, fy), [x / 2048, y / 1152]);
    expect(Math.max(...(await shownAt(BLACK.x + 64, BLACK.y + 64)).slice(0, 3))).toBeLessThan(40);
    expect(Math.max(...(await shownAt(BLACK.x + 64, BLACK.y + 256)).slice(0, 3))).toBeGreaterThan(90);
  } finally {
    await closeApp(app, userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
    for (const camera of Object.keys(CAMERAS)) fs.rmSync(shown(camera), { force: true });
  }
});
