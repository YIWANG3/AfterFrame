// A layer's glow and shadow in the saved file are the ones the editor shows:
// as wide, stacked in the same order, turned with a turned layer, under the
// layer's opacity. Each of the six layers is compared on screen and in the
// file, over its own part of the photo.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");

const W = 1600, H = 1000;
// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const FIX = path.join(__dirname, "fixtures", "layer-glow-1600.jpg");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-layer-glow-"));
const SHOTS = path.join(__dirname, "..", "test-results", "layer-glow");

// Greys throughout: a saturated colour that is partly see-through is blended in
// the display's own colour space on screen, so on a wide-gamut display it comes
// out a little off the file's sRGB.
const glow = (blur, passes) => ({ glow: true, glowColor: "#ffffff", glowOpacity: 80, glowBlur: blur, glowIntensity: passes });
const shadow = (x, y, blur) => ({ shadow: true, shadowColor: "#000000", shadowOpacity: 90, shadowX: x, shadowY: y, shadowBlur: blur });
const plain = { opacity: 100, rotation: 0, zPosition: 1, glow: false, shadow: false };
const sticker = (id, x, rest) => ({ ...plain, id, type: "sticker", naturalWidth: 64, naturalHeight: 64, scale: 0.08, outlineWidth: 0, x, y: 0.27, ...rest });
const text = (id, x, rest) => ({
  ...plain, id, type: "text", text: "Hm", fontFamily: "Inter", fontSize: 120, fontWeight: 800, align: "center",
  fillMode: "solid", fillColor: "#303030", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, x, y: 0.73, ...rest,
});
const LAYERS = [
  sticker("sticker-glow", 1 / 6, glow(30, 2)),
  sticker("sticker-turned-shadow-half-opaque", 3 / 6, { ...shadow(0, 60, 16), rotation: 45, opacity: 50 }),
  sticker("sticker-glow-and-shadow", 5 / 6, { ...glow(16, 3), ...shadow(30, 30, 10) }),
  text("text-turned-shadow", 1 / 6, { ...shadow(0, 40, 12), rotation: -90 }),
  text("text-gradient-glow-and-shadow", 3 / 6, { ...glow(16, 2), ...shadow(20, 24, 10), fillMode: "gradient", gradientFrom: "#202020", gradientTo: "#d0d0d0", gradientFromOpacity: 100, gradientToOpacity: 100, gradientAngle: 90 }),
  text("text-glow-and-shadow", 5 / 6, { ...glow(24, 2), ...shadow(0, 30, 8) }),
];

test.describe("Glow and shadow, on screen and in the file", () => {
  let app, window, userDataDir, screen, file;

  // Both pictures as raw pixels of one size, the screen's.
  test.beforeAll(async () => {
    await sharp({ create: { width: W, height: H, channels: 3, background: "#808080" } }).jpeg({ quality: 95 }).toFile(FIX);
    fs.mkdirSync(SHOTS, { recursive: true });
    ({ app, window, userDataDir } = await launchApp({ testName: "layer-glow-parity" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
    const square = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64");
    await window.evaluate(({ layers, square }) => {
      window.__afterframeTest.setTestLayers(layers.map((l) => (l.type === "sticker" ? { ...l, stickerPath: square } : l)));
      window.__afterframeTest.selectLayers([]);
    }, { layers: LAYERS, square });
    for (const l of LAYERS) await expect(window.locator(`[data-editor-layer-wrapper="${l.id}"]`)).toBeAttached();
    await window.evaluate(() => document.fonts.load('800 40px "Inter"', "Hm"));

    const out = path.join(tmp, "saved.png");
    await window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    const toasts = window.getByTestId("toast-card");
    for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
      await toasts.first().getByRole("button", { name: "Dismiss" }).click();
    }
    const view = window.locator("[data-editor-viewport]");
    const rect = await window.evaluate(() => window.__afterframeTest.getState().outputRect);
    const box = await view.boundingBox();
    const shot = sharp(await captureElement(app, window, view)).removeAlpha();
    const k = (await shot.metadata()).width / box.width;
    const at = { left: Math.round(rect.x * k), top: Math.round(rect.y * k), width: Math.round(rect.width * k), height: Math.round(rect.height * k) };
    const raw = (img) => img.raw().toBuffer({ resolveWithObject: true });
    screen = await raw(shot.clone().extract(at));
    file = await raw(sharp(out).removeAlpha().resize(at.width, at.height, { fit: "fill" }));
    const png = (p) => sharp(p.data, { raw: { width: p.info.width, height: p.info.height, channels: 3 } }).png();
    await png(screen).toFile(path.join(SHOTS, "screen.png"));
    await png(file).toFile(path.join(SHOTS, "file.png"));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(FIX, { force: true });
  });

  // How far the two pictures are apart over a layer's part of the photo: the
  // mean difference per pixel either of them draws on, the file's moved by
  // (dx, dy).
  const apart = (layer, dx, dy) => {
    const { width, height } = screen.info;
    const x0 = Math.round((layer.x - 1 / 6) * width) + REACH, x1 = Math.round((layer.x + 1 / 6) * width) - REACH;
    const y0 = (layer.y < 0.5 ? 0 : Math.round(height / 2)) + REACH, y1 = (layer.y < 0.5 ? Math.round(height / 2) : height) - REACH;
    let sum = 0, drawn = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 3, j = ((y + dy) * width + x + dx) * 3;
        let diff = 0, ink = 0;
        for (let c = 0; c < 3; c++) {
          diff = Math.max(diff, Math.abs(screen.data[i + c] - file.data[j + c]));
          ink = Math.max(ink, Math.abs(screen.data[i + c] - 128), Math.abs(file.data[j + c] - 128));
        }
        if (ink <= 4) continue; // the bare photo in both
        drawn++;
        sum += diff;
      }
    }
    return sum / drawn;
  };
  // Letters sit a few px higher in the file than on screen (a canvas's middle
  // baseline is not the middle of a CSS line box), their glow and shadow with
  // them: a text is compared where the two lie best on each other.
  const REACH = 16;

  for (const layer of LAYERS) {
    test(layer.id, async () => {
      let best = apart(layer, 0, 0), at = [0, 0];
      if (layer.type === "text") {
        for (let dy = -REACH; dy <= REACH; dy++) {
          for (let dx = -REACH; dx <= REACH; dx++) {
            const d = apart(layer, dx, dy);
            if (d < best) { best = d; at = [dx, dy]; }
          }
        }
      }
      // 0.5 to 5; before the file was drawn as the screen, 13 to 33 (2026-12-02).
      expect(best, `file moved by ${at}`).toBeLessThan(layer.type === "text" ? 9 : 6);
    });
  }
});
