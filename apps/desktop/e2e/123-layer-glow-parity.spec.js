// A layer's glow and shadow in the saved file are the ones the editor shows:
// as wide, stacked in the same order, turned with a turned layer, under the
// layer's opacity. Each of the six layers is compared on screen and in the
// file, over its own part of the photo.
// Beside no layers panel: open, it leaves the stage 404 css px of CI's window, on which, at a
// density of 1, the edges are so much of what is drawn that they alone can be past the bounds,
// by where they fall on the px: over windows 1024 to 1080 px wide outline-40-natural-off reads
// 1.5 to 8.5 with the tool rail there was and 3.8 to 9.2 without it (2026-12-24, #755).

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openTool } = require("./helpers/app");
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
const plain = { opacity: 100, rotation: 0, glow: false, shadow: false };
const sticker = (id, x, rest) => ({ ...plain, id, type: "image", natural: { w: 64, h: 64 }, scale: 0.08, outlineWidth: 0, anchor: { u: x, v: 0.27 }, ...rest });
const text = (id, x, rest) => ({
  ...plain, id, type: "text", text: "Hm", fontFamily: "Inter", fontSize: 120, fontWeight: 800, align: "center",
  fillMode: "solid", fillColor: "#303030", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, anchor: { u: x, v: 0.73 }, ...rest,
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
    ({ app, window, userDataDir } = await launchApp({ testName: "layer-glow-parity", layersPanel: "collapsed" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await waitForEditor(window, { preview: true });
    await openTool(window, "inspect");
    const square = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64");
    await window.evaluate(({ layers, square }) => {
      window.__afterframeTest.putLayers(layers.map((l) => (l.type === "image" ? { ...l, src: square } : l)));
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
    const x0 = Math.round((layer.anchor.u - 1 / 6) * width) + REACH, x1 = Math.round((layer.anchor.u + 1 / 6) * width) - REACH;
    const y0 = (layer.anchor.v < 0.5 ? 0 : Math.round(height / 2)) + REACH, y1 = (layer.anchor.v < 0.5 ? Math.round(height / 2) : height) - REACH;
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
      if (layer.type === "text") {
        // Recorded for R5, not held to anything: where the text lies best, and how high its
        // ink is on screen and in the file.
        const { annotations } = test.info();
        annotations.push({ type: "best offset of the file", description: JSON.stringify(at) });
        annotations.push({ type: "ink box height, screen and file (px)", description: JSON.stringify({ screen: inkHeight(screen, layer), file: inkHeight(file, layer) }) });
      }
      // 0.5 to 5; before the file was drawn as the screen, 13 to 33 (2026-12-02).
      expect(best, `file moved by ${at}`).toBeLessThan(layer.type === "text" ? 9 : 6);
    });
  }

  // How many rows of a layer's part of a picture have ink on them, the first to the last.
  const inkHeight = (img, layer) => {
    const { width, height } = img.info;
    const x0 = Math.round((layer.anchor.u - 1 / 6) * width) + REACH, x1 = Math.round((layer.anchor.u + 1 / 6) * width) - REACH;
    const y0 = (layer.anchor.v < 0.5 ? 0 : Math.round(height / 2)) + REACH, y1 = (layer.anchor.v < 0.5 ? Math.round(height / 2) : height) - REACH;
    let top = null, bottom = null;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 3;
        if ([0, 1, 2].some((c) => Math.abs(img.data[i + c] - 128) > 4)) {
          top ??= y;
          bottom = y;
          break;
        }
      }
    }
    return top === null ? 0 : bottom - top + 1;
  };
});

// A sticker's outline in the saved file is the one the editor shows: as wide, and of the
// sticker's own picture, whatever size its layer says the picture is (F19). Both draw it
// one way (render/stickerOutline: the picture stamped round a circle, sized by the
// picture as it is decoded), the editor on a canvas under the sticker's <img>.
const OUTLINE_FIX = path.join(__dirname, "fixtures", "layer-outline-1600.jpg");
const OUTLINED = [
  // A 64 × 64 picture with an outline of 24: wider than the editor's filter reaches.
  { id: "outline-24", picture: [64, 64], natural: [64, 64], x: 1 / 6, outlineWidth: 24 },
  // A 256 × 64 picture its layer says is 232 × 40, with an outline of 40.
  { id: "outline-40-natural-off", picture: [256, 64], natural: [232, 40], x: 3 / 6, outlineWidth: 40 },
];

test.describe("Sticker outlines, on screen and in the file", () => {
  let app, window, userDataDir, screen, file, dir;
  const shots = path.join(SHOTS, "outline");

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-layer-outline-"));
    await sharp({ create: { width: W, height: H, channels: 3, background: "#808080" } }).jpeg({ quality: 95 }).toFile(OUTLINE_FIX);
    fs.mkdirSync(shots, { recursive: true });
    ({ app, window, userDataDir } = await launchApp({ testName: "layer-outline-parity", layersPanel: "collapsed" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), OUTLINE_FIX);
    await waitForEditor(window, { preview: true });
    await openTool(window, "inspect");
    const layers = [];
    for (const l of OUTLINED) {
      const [w, h] = l.picture;
      const picture = "data:image/png;base64," + (await sharp({ create: { width: w, height: h, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64");
      layers.push({
        ...plain, id: l.id, type: "image", src: picture, natural: { w: l.natural[0], h: l.natural[1] },
        scale: 0.08, anchor: { u: l.x, v: 0.27 }, outlineWidth: l.outlineWidth, outlineColor: "#ffffff", outlineOpacity: 100,
      });
    }
    await window.evaluate((given) => {
      window.__afterframeTest.putLayers(given);
      window.__afterframeTest.selectLayers([]);
    }, layers);
    for (const l of OUTLINED) await expect(window.locator(`[data-editor-layer-wrapper="${l.id}"]`)).toBeAttached();
    await window.evaluate(() => window.__afterframeTest.waitForRender());

    const out = path.join(dir, "outlined.png");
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
    file = await inScreenPixels(out, rect, at, k);
    const png = (p) => sharp(p.data, { raw: { width: p.info.width, height: p.info.height, channels: 3 } }).png();
    await png(screen).toFile(path.join(shots, "screen.png"));
    await png(file).toFile(path.join(shots, "file.png"));
    // Each is drawn, on screen and in the file: what the tests below fail on is how.
    for (const l of OUTLINED) expect(apart(l).drawn, l.id).toBeGreaterThan(400);
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(OUTLINE_FIX, { force: true });
  });

  // The saved file in the screen's own pixels: each pixel of the screen's crop takes
  // the file's colour where that pixel's centre falls on it (bilinear). Not sharp's
  // resize, as the glow's: enlarging moves the picture half a pixel right and down,
  // and the photo's edge can lie on half a device pixel (top 99.25 at a scale of 2),
  // which the crop rounds. A pixel off on every edge is more than a thin sticker's
  // whole difference: 7.2 against 2.9 for outline-40-natural-off (2026-12-11).
  // Where the screen has fewer pixels than the file (a density of 1, CI's), one sample
  // a pixel skips most of the file and its outline's edges alias (7.67 at 1024 × 684):
  // each pixel there is the mean of the file over all of it covers (3.66).
  const inScreenPixels = async (out, rect, at, k) => {
    const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [w, h] = [info.width, info.height];
    const sx = (rect.width * k) / w, sy = (rect.height * k) / h;
    const clamp = (v, most) => Math.max(0, Math.min(most, v));
    const pixels = Buffer.alloc(at.width * at.height * 3);
    if (sx < 1 || sy < 1) {
      // The file's pixels a screen pixel from `a` to a + 1 covers, and what share of it each.
      const span = (a, origin, s, n) => {
        const u0 = (a - origin) / s, u1 = (a + 1 - origin) / s;
        const out = [];
        for (let u = Math.floor(u0); u < Math.ceil(u1); u++) {
          const c = Math.min(u + 1, u1) - Math.max(u, u0);
          if (c > 0) out.push([clamp(u, n - 1), c / (u1 - u0)]);
        }
        return out;
      };
      const cols = Array.from({ length: at.width }, (_, i) => span(at.left + i, rect.x * k, sx, w));
      for (let j = 0; j < at.height; j++) {
        const rows = span(at.top + j, rect.y * k, sy, h);
        for (let i = 0; i < at.width; i++) {
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (const [y, wy] of rows) for (const [x, wx] of cols[i]) sum += data[(y * w + x) * 3 + c] * wy * wx;
            pixels[(j * at.width + i) * 3 + c] = Math.round(sum);
          }
        }
      }
      return { data: pixels, info: { width: at.width, height: at.height, channels: 3 } };
    }
    for (let j = 0; j < at.height; j++) {
      const v = clamp((at.top + j + 0.5 - rect.y * k) / sy - 0.5, h - 1);
      const y0 = Math.floor(v), y1 = Math.min(h - 1, y0 + 1), ay = v - y0;
      for (let i = 0; i < at.width; i++) {
        const u = clamp((at.left + i + 0.5 - rect.x * k) / sx - 0.5, w - 1);
        const x0 = Math.floor(u), x1 = Math.min(w - 1, x0 + 1), ax = u - x0;
        for (let c = 0; c < 3; c++) {
          const of = (x, y) => data[(y * w + x) * 3 + c];
          const top = of(x0, y0) * (1 - ax) + of(x1, y0) * ax, bottom = of(x0, y1) * (1 - ax) + of(x1, y1) * ax;
          pixels[(j * at.width + i) * 3 + c] = Math.round(top * (1 - ay) + bottom * ay);
        }
      }
    }
    return { data: pixels, info: { width: at.width, height: at.height, channels: 3 } };
  };

  // As the glow's: the mean difference per pixel either of them draws on, over the
  // sticker's part of the photo: { mean, drawn }.
  const MARGIN = 16;
  const apart = (layer) => {
    const { width, height } = screen.info;
    const x0 = Math.round((layer.x - 1 / 6) * width) + MARGIN, x1 = Math.round((layer.x + 1 / 6) * width) - MARGIN;
    const y0 = MARGIN, y1 = Math.round(height / 2) - MARGIN;
    let sum = 0, drawn = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 3;
        let diff = 0, ink = 0;
        for (let c = 0; c < 3; c++) {
          diff = Math.max(diff, Math.abs(screen.data[i + c] - file.data[i + c]));
          ink = Math.max(ink, Math.abs(screen.data[i + c] - 128), Math.abs(file.data[i + c] - 128));
        }
        if (ink <= 4) continue;
        drawn++;
        sum += diff;
      }
    }
    return { mean: sum / drawn, drawn };
  };

  // Until R5's C4, at 1024 × 684 with the layers panel open, outline-40-natural-off read
  // 10.4 to 10.6 (R4's C1 to C4, at a density of 2) and was expected to fail there: Chromium
  // put the sticker's <img> and the outline's canvas under it on device pixels each on its
  // own, and on that stage they landed a pixel apart. From C4 the layer canvas draws both
  // from the plan, as the file does.
  for (const layer of OUTLINED) {
    test(layer.id, async () => {
      const { mean } = apart(layer);
      test.info().annotations.push({ type: "mean difference", description: String(mean) });
      expect(mean).toBeLessThan(6);
    });
  }
});
