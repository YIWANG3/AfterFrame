// Golden / characterization tests — text layer operations. Part of the
// EditorOverlay refactor safety net (Phase 0). Pins add / reorder / delete +
// selection via getState(), so the text-tool extraction can't change it.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");
const { captureElement, captureComposed, sampleComposedPixel } = require("./helpers/screenshot");
const { ensureFixture } = require("./fixtures/make-fixture");

const state = (window) => window.evaluate(() => window.__afterframeTest.getState());
const layerCount = (window) => window.evaluate(() => window.__afterframeTest.getLayerCount());
const firstId = (window) => window.evaluate(() => window.__afterframeTest.getState().layers[0]?.id);
// Whether the stage hides a layer behind the subject (R5's C4: the layer canvas, read
// through getLayerMask; before it the wrapper's CSS mask).
const masked = (window, id) => window.evaluate((given) => window.__afterframeTest.getLayerMask(given).then((mask) => !!mask), id);
// The washes the stage's layer canvas drew last (R5's C4): its nodes of the overlay layers,
// { id, box, drawn }, the box what each covers in css px of the page.
const washes = (window) => window.evaluate(() => {
  const t = window.__afterframeTest;
  const ids = new Set(t.getState().layers.filter((layer) => layer.type === "overlay").map((layer) => layer.id));
  return (t.getLayerCanvas()?.nodes ?? []).filter((node) => ids.has(node.id) && node.drawn);
});

test.describe("Depth-mask layer stacking", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const sharp = require("sharp");
  let app, window, userDataDir, temp, textLayer;
  const overlay = { id: "stack-overlay", type: "overlay", mode: "solid", color: "#000000", opacity: 100, coverage: 1 };

  test.beforeAll(async () => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-stack-"));
    // Deterministic depth: left is far, right is near. No ML/model dependency.
    const depthPath = path.join(temp, "depth.png");
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
      .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
      .png().toFile(depthPath);
    ({ app, window, userDataDir } = await launchApp({ testName: "depth-stack" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), await ensureFixture());
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible();
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
    textLayer = await window.evaluate(() => window.__afterframeTest.addTextLayer("MMMM"));
    await window.evaluate((p) => window.__afterframeTest.loadTestDepth(p), "data:image/png;base64," + fs.readFileSync(depthPath).toString("base64"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  });

  async function redPixels(buffer) {
    const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const count = { left: 0, right: 0 };
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * info.channels;
        // Ignore a small band at the feathered depth boundary.
        if (data[i] > 180 && data[i + 1] < 40 && data[i + 2] < 40) {
          if (x < info.width * 0.47) count.left++;
          if (x > info.width * 0.53) count.right++;
        }
      }
    }
    return count;
  }

  for (const kind of ["text", "sticker"]) {
    test(`${kind}: preview and export obey stack order with depth on/off and selection`, async () => {
      const stickerPath = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer()).toString("base64");
      const layer = kind === "text"
        ? { ...textLayer, id: "stack-text", type: "text", text: "MMMM", x: 0.5, y: 0.5,
            fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100, opacity: 100,
            fontSize: 300, fontFamily: "Plus Jakarta Sans", fontWeight: 400, align: "center", rotation: 0 }
        : { id: "stack-sticker", type: "sticker", stickerPath, naturalWidth: 64, naturalHeight: 64, scale: 0.3, x: 0.5, y: 0.5, rotation: 0, opacity: 100 };
      for (const zPosition of [0.5, 1]) {
        await window.evaluate(({ overlay, layer, zPosition }) => {
          window.__afterframeTest.setTestLayers([overlay, { ...layer, zPosition }]);
          window.__afterframeTest.selectLayers([]);
        }, { overlay, layer, zPosition });
        const wrapper = window.locator(`[data-editor-layer-wrapper='${layer.id}']`);
        await expect(wrapper).toBeVisible();
        await expect.poll(() => masked(window, layer.id)).toBe(zPosition < 1);
        await expect.poll(async () => (await redPixels(await captureElement(app, window, wrapper))).left).toBeGreaterThan(100);
        const shown = await redPixels(await captureElement(app, window, wrapper));
        if (zPosition < 1) expect(shown.right).toBe(0);
        else expect(shown.right).toBeGreaterThan(100);

        // Selecting must not lift a LOWER layer above the black overlay.
        await window.evaluate((id) => {
          window.__afterframeTest.moveLayer(id, -1);
          window.__afterframeTest.selectLayers([id]);
        }, layer.id);
        await expect.poll(async () => (await redPixels(await captureElement(app, window, wrapper))).left).toBe(0);
        await window.evaluate((id) => window.__afterframeTest.moveLayer(id, 1), layer.id);
        await expect.poll(async () => (await redPixels(await captureElement(app, window, wrapper))).left).toBeGreaterThan(100);
      }
      // Compare to the real export pipeline, with the depth mask active.
      await window.evaluate(({ overlay, layer }) => window.__afterframeTest.setTestLayers([overlay, { ...layer, zPosition: 0.5 }]), { overlay, layer });
      await expect.poll(() => masked(window, layer.id)).toBe(true);
      const exportPath = path.join(temp, `${kind}.png`);
      await window.evaluate((p) => window.__afterframeTest.saveAs(p), exportPath);
      await expect.poll(() => fs.existsSync(exportPath)).toBe(true);
      const exported = await redPixels(fs.readFileSync(exportPath));
      expect(exported.left).toBeGreaterThan(100);
      expect(exported.right).toBe(0);
    });
  }
});

// A glow is as big against the photo as the text and stickers it is around,
// whatever the output is: the whole photo, a crop not applied yet, or the
// photo with margins.
test.describe("Glow sizes", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const sharp = require("sharp");
  // Must live in e2e/fixtures/: the app's media:// allowlist covers it.
  const FIX = path.join(__dirname, "fixtures", "glow-1600.jpg");
  const W = 1600, H = 1000;
  // Both layers' rows on the photo; they sit on its middle, so inside a
  // centred crop.
  const TEXT_Y = 0.35, STICKER_Y = 0.7;
  let app, window, userDataDir, temp;

  test.beforeAll(async () => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-glow-"));
    await sharp({ create: { width: W, height: H, channels: 3, background: "#000000" } }).jpeg({ quality: 95 }).toFile(FIX);
    ({ app, window, userDataDir } = await launchApp({ testName: "glow-sizes" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(temp, { recursive: true, force: true });
    fs.rmSync(FIX, { force: true });
  });

  // How far the glow reaches, in photo px: going right from the layer's
  // middle, where its red ends, and where the blue after it has faded below
  // 40. `at` takes a point on the photo.
  const glowReach = (at, y) => {
    let x = W / 2;
    const until = (done) => {
      while (!done(at(x / W, y))) {
        if (x >= W / 2 + 480) throw new Error("the layer or its glow has no end");
        x += 1;
      }
      return x;
    };
    const edge = until(([r]) => r < 100);
    return { edge: edge - W / 2, reach: until(([r, , b]) => r < 60 && b < 40) - edge };
  };
  const onPhoto = (sample, photo) => (fx, fy) => sample(photo.x + fx * photo.width, photo.y + fy * photo.height);
  const measure = async (name, photo) => {
    const file = path.join(temp, `${name}.png`);
    await window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const saved = onPhoto((fx, fy) => {
      const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    }, photo);
    const shown = onPhoto(await captureComposed(app, window), photo);
    const glows = (at) => ({ text: glowReach(at, TEXT_Y), sticker: glowReach(at, STICKER_Y) });
    return { info, saved, shown, inFile: glows(saved), onScreen: glows(shown) };
  };

  test("the glow of text and of a sticker keeps its size: no margins, a crop not applied, margins", async () => {
    const base = await window.evaluate(() => window.__afterframeTest.addTextLayer("I"));
    const square = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer()).toString("base64");
    await window.evaluate(({ id, square, TEXT_Y, STICKER_Y }) => {
      const glow = { glow: true, glowColor: "#0000ff", glowOpacity: 100, glowBlur: 72, glowIntensity: 1, shadow: false, rotation: 0, opacity: 100, zPosition: 1, x: 0.5 };
      window.__afterframeTest.setTestLayers([
        { ...glow, id, type: "text", text: "I", fontFamily: "Inter", fontSize: 420, fontWeight: 800, align: "center", fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadowX: 0, shadowY: 0, shadowBlur: 0, y: TEXT_Y },
        { ...glow, id: "glow-sticker", type: "sticker", stickerPath: square, naturalWidth: 64, naturalHeight: 64, scale: 0.15, shadowX: 0, shadowY: 0, shadowBlur: 0, y: STICKER_Y },
      ]);
      window.__afterframeTest.selectLayers([]);
    }, { id: base.id, square, TEXT_Y, STICKER_Y });
    await expect.poll(() => layerCount(window)).toBe(2);
    await expect.poll(async () => (await sampleComposedPixel(app, window, 0.5, STICKER_Y))[0]).toBeGreaterThan(200);
    await expect.poll(async () => (await sampleComposedPixel(app, window, 0.5, TEXT_Y))[0]).toBeGreaterThan(200);

    const whole = await measure("whole", { x: 0, y: 0, width: 1, height: 1 });
    expect([whole.info.width, whole.info.height]).toEqual([W, H]);

    // 1:1, centred: 1000 of the photo's 1600 px across. Left as a crop.
    await window.evaluate(() => window.__afterframeTest.setTool("crop"));
    await window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    await expect.poll(async () => !!(await state(window)).cropRectRendered).toBe(true);
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
    await expect.poll(async () => (await sampleComposedPixel(app, window, 0.5, STICKER_Y))[0]).toBeGreaterThan(200);
    const inCrop = { x: -0.3, y: 0, width: 1.6, height: 1 };
    const cropped = await measure("cropped", inCrop);
    expect([cropped.info.width, cropped.info.height]).toEqual([H, H]);

    // Margins all round the crop: an output 1200 px wide.
    await window.evaluate(() => window.__afterframeTest.setPad({ top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 }));
    await expect.poll(async () => {
      const s = await state(window);
      return s.outputRect.width / s.outputContentRect.width;
    }).toBeCloseTo(1.2, 2);
    await expect.poll(async () => (await sampleComposedPixel(app, window, 0.5, (STICKER_Y + 0.1) / 1.2))[0]).toBeGreaterThan(200);
    const framed = await measure("framed", { x: -0.2 / 1.2, y: 0.1 / 1.2, width: 1.6 / 1.2, height: 1 / 1.2 });
    expect([framed.info.width, framed.info.height]).toEqual([1.2 * H, 1.2 * H]);

    for (const kind of ["text", "sticker"]) {
      expect(whole.inFile[kind].reach).toBeGreaterThan(20);
      for (const other of [cropped, framed]) {
        expect(Math.abs(other.inFile[kind].reach - whole.inFile[kind].reach)).toBeLessThanOrEqual(2);
        expect(Math.abs(other.onScreen[kind].reach - whole.onScreen[kind].reach)).toBeLessThanOrEqual(10);
      }
    }
    // The screen and the file agree on the edge of the sticker, where its glow
    // starts at half strength. (How far it goes on from there depends on how
    // each reads a blur radius, which is not what is measured here.)
    for (const m of [whole, cropped, framed]) {
      const x = 0.5 + (m.inFile.sticker.edge + 3) / W;
      expect(Math.abs(m.saved(x, STICKER_Y)[2] - m.shown(x, STICKER_Y)[2])).toBeLessThanOrEqual(24);
    }
  });
});

test.describe("Golden: text layers", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "golden-layers" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window);
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  test("add two text layers → count + order", async () => {
    // addTextLayer reads the `layers` closure; wait for the commit to re-render
    // between adds so the second doesn't clobber the first (stale-closure race).
    const a = await window.evaluate(() => window.__afterframeTest.addTextLayer("Alpha"));
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(1);
    const b = await window.evaluate(() => window.__afterframeTest.addTextLayer("Bravo"));
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(2);

    const s = await state(window);
    expect(s.layers.length).toBe(2);
    expect(s.layers.map((l) => l.id)).toEqual([a.id, b.id]); // insertion order
    expect(s.layers.every((l) => l.type === "text")).toBe(true);
  });

  test("reorder: move first layer up one → order swaps", async () => {
    const before = (await state(window)).layers.map((l) => l.id);
    await window.evaluate((id) => window.__afterframeTest.moveLayer(id, +1), before[0]);
    await expect.poll(() => firstId(window), { timeout: 5000 }).toBe(before[1]);
    const after = (await state(window)).layers.map((l) => l.id);
    expect(after).toEqual([before[1], before[0]]);
  });

  test("delete a layer → count drops, survivor intact", async () => {
    const ids = (await state(window)).layers.map((l) => l.id);
    await window.evaluate((id) => window.__afterframeTest.deleteLayer(id), ids[0]);
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(1);
    expect(await firstId(window)).toBe(ids[1]);
  });

  test("select a layer → getState reflects selection", async () => {
    const id = (await state(window)).layers[0].id;
    await window.evaluate((x) => window.__afterframeTest.selectLayers([x]), id);
    await expect.poll(async () => (await state(window)).selectedIds).toContain(id);
  });
});

test.describe("Overlay layers", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const sharp = require("sharp");
  let app, window, userDataDir;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "overlay-layers" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  test("adds multiple overlays, reorders them; Done keeps them as layers over the untouched photo, saved and undone as such", async () => {
    const addOverlay = window.getByTitle("Add overlay layer");
    await expect(addOverlay).toBeVisible();
    await addOverlay.click();
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(1);
    const first = await firstId(window);
    await addOverlay.click();
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(2);
    await expect.poll(async () => (await washes(window)).length).toBe(2);

    const beforeOrder = (await state(window)).layers.map((layer) => layer.id);
    expect((await state(window)).layers.every((layer) => layer.type === "overlay")).toBe(true);
    await window.evaluate((id) => window.__afterframeTest.moveLayer(id, 1), beforeOrder[0]);
    await expect.poll(async () => (await state(window)).layers[0]?.id, { timeout: 5000 }).toBe(beforeOrder[1]);

    const sourcePixel = () => window.evaluate(() => window.__afterframeTest.sampleSourcePixel(0.5, 0.9));
    const beforePixel = await sourcePixel();
    await window.getByTestId("tool-crop").click();
    await window.getByTestId("crop-done").click();
    await expect.poll(async () => (await state(window)).tool).toBe("text");
    const kept = await state(window);
    expect(kept.layers.map((layer) => layer.id)).toEqual([beforeOrder[1], beforeOrder[0]]);
    await expect.poll(async () => (await washes(window)).length).toBe(2);
    expect(await sourcePixel()).toEqual(beforePixel);

    // The file has them.
    const out = path.join(os.tmpdir(), `af-overlays-${Date.now()}.png`);
    try {
      await window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
      const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const at = (Math.floor(info.height * 0.9) * info.width + Math.floor(info.width / 2)) * info.channels;
      const sum = (pixel) => pixel.slice(0, 3).reduce((total, value) => total + value, 0);
      expect(sum([...data.subarray(at, at + 3)])).toBeLessThan(sum(beforePixel) - 20);
    } finally {
      fs.rmSync(out, { force: true });
    }

    // The steps from before Done are still there: the order, then the second one.
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state(window)).layers.map((layer) => layer.id)).toEqual(beforeOrder);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state(window)).layers.map((layer) => layer.id)).toEqual([first]);
    expect(await sourcePixel()).toEqual(beforePixel);
  });
});

// One overlay model: the wash a frame preset ships with IS an overlay layer,
// with the same paint controls (solid / multi-stop gradient) plus a coverage
// (edge + how far the wash reaches). Guards that the preset's scrim arrives
// as an editable overlay with its edge/coverage, that editing coverage/edge
// moves what the stage draws of it the way the export math does (R5's C4: the layer
// canvas's wash, and its pixels), and that the picker
// can add a third gradient stop.
test.describe("Overlay coverage + multi-stop gradient", () => {
  const sharp = require("sharp");
  let app, window, userDataDir;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "overlay-coverage" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  // What the wash covers on the stage (the layer canvas's node), once it is drawn.
  const box = async () => {
    await window.evaluate(() => window.__afterframeTest.waitForRender());
    await expect.poll(async () => (await washes(window)).length).toBe(1);
    return (await washes(window))[0].box;
  };
  // Once a frame drawn after all that was asked before it is on the screen: capturePage()
  // copies the last frame the compositor drew, and the page can be ahead of it (80's
  // stamped, 59's captureAfterStamp). A stamp in the page's corner, off `view` (what is read
  // next), in a colour the one before had not, and captures of it until one shows it: frames
  // only move forward, so the next capture has every change made before the stamp. GitHub's
  // macOS VM (run 50358443968, 16beb98b) read "past what it covers" 103,79,66 against
  // 128,98,82 while the layer canvas had drawn the wash at 60% and said so: the photo under
  // the 100% wash's black at 0.19 there (0.5 x 38.5% of the way down), the frame before.
  let stamps = 0;
  const STAMPS = [[255, 0, 0], [0, 0, 255]];
  const stamped = async (view) => {
    const colour = STAMPS[stamps++ % STAMPS.length];
    await window.evaluate((rgb) => {
      let stamp = document.getElementById("frame-stamp");
      if (!stamp) {
        stamp = document.createElement("div");
        stamp.id = "frame-stamp";
        stamp.style.cssText = "position:fixed;left:0;top:0;width:8px;height:8px;z-index:2147483647;pointer-events:none";
        document.body.append(stamp);
      }
      stamp.style.background = `rgb(${rgb.join(",")})`;
    }, colour);
    const stamp = window.locator("#frame-stamp");
    const [s, v] = [await stamp.boundingBox(), await view.boundingBox()];
    expect(s.x >= v.x + v.width || s.x + s.width <= v.x || s.y >= v.y + v.height || s.y + s.height <= v.y, "the stamp off what is read").toBe(true);
    await expect.poll(async () => {
      const { channels } = await sharp(await captureElement(app, window, stamp)).stats();
      return channels.slice(0, 3).every(({ mean }, c) => Math.abs(mean - colour[c]) < 60);
    }, { message: "a frame with the stamp on the screen", timeout: 10_000 }).toBe(true);
  };
  // The stage's pixel at a point of the page (css px), as the screen shows it once it has
  // every change asked for before (stamped).
  const pixelAt = async (points) => {
    const view = window.locator("[data-editor-viewport]");
    await stamped(view);
    const at = await view.boundingBox();
    const { data, info } = await sharp(await captureElement(app, window, view)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    await window.evaluate(() => document.getElementById("frame-stamp")?.remove());
    const k = info.width / at.width;
    return points.map(({ x, y }) => {
      const i = (Math.round((y - at.y) * k) * info.width + Math.round((x - at.x) * k)) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    });
  };
  const sum = (pixel) => pixel.reduce((total, value) => total + value, 0);

  test("a frame preset's scrim is a normal overlay layer with edge + coverage", async () => {
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("overlay-exif"));
    await expect.poll(async () => (await state(window)).layers.filter((l) => l.type === "overlay").length, { timeout: 5000 }).toBe(1);
    const scrim = (await state(window)).layers.find((l) => l.type === "overlay");
    expect(scrim.fromPreset).toBe(true);
    expect(scrim.edge).toBe("bottom");
    expect(scrim.coverage).toBeCloseTo(0.32, 5);
    expect(scrim.mode).toBe("gradient");
    expect(scrim.gradientStops).toHaveLength(2);
    // Template stops run inner (transparent) → edge (dark).
    expect(scrim.gradientStops[0].opacity).toBe(0);
    expect(scrim.gradientStops[1].opacity).toBeCloseTo(0.5, 5);
    // The stage's wash only covers 32% of the photo's height.
    const content = (await state(window)).outputContentRect;
    const b = await box();
    expect(b.height / content.height).toBeCloseTo(0.32, 1);
    expect(b.width / content.width).toBeCloseTo(1, 1);
  });

  test("coverage + edge edits move the overlay the stage draws", async () => {
    const scrimId = (await state(window)).layers.find((l) => l.type === "overlay").id;
    await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), scrimId);
    const coverage = async () => (await state(window)).layers.find((l) => l.id === scrimId).coverage;
    const edge = async () => (await state(window)).layers.find((l) => l.id === scrimId).edge;

    // 100% = the whole photo; use that as the reference frame for the edges.
    const slider = window.locator('input[type="range"][min="5"][max="100"]').first();
    await expect(slider).toBeVisible();
    await slider.fill("100");
    await expect.poll(coverage, { timeout: 5000 }).toBe(1);
    const full = await box();

    // 60% from the bottom: bottom edges line up, height shrinks.
    await slider.fill("60");
    await expect.poll(coverage, { timeout: 5000 }).toBeCloseTo(0.6, 5);
    let b = await box();
    expect(b.height / full.height).toBeCloseTo(0.6, 1);
    expect(b.y + b.height).toBeCloseTo(full.y + full.height, 0);
    // Drawn: by its edge the photo darker than with the wash hidden, past what it covers
    // the photo as it was.
    const points = [{ x: b.x + b.width / 2, y: b.y + b.height - 4 }, { x: b.x + b.width / 2, y: b.y - 6 }];
    const shown = await pixelAt(points);
    await window.evaluate((id) => window.__afterframeTest.setLayerFields([id], { visible: false }), scrimId);
    await expect.poll(async () => (await washes(window)).length).toBe(0);
    const hidden = await pixelAt(points);
    await window.evaluate((id) => window.__afterframeTest.setLayerFields([id], { visible: true }), scrimId);
    await box();
    expect(sum(shown[0]), `by its edge ${shown[0]} against ${hidden[0]} with it hidden`).toBeLessThan(sum(hidden[0]) - 60);
    for (let c = 0; c < 3; c++) expect(Math.abs(shown[1][c] - hidden[1][c]), `past what it covers ${shown[1]} against ${hidden[1]}`).toBeLessThanOrEqual(3);

    // Switch the edge to "top": the same 60% now hangs from the top.
    await window.getByTitle("From top").click();
    await expect.poll(edge, { timeout: 5000 }).toBe("top");
    b = await box();
    expect(b.y).toBeCloseTo(full.y, 0);
    expect(b.height / full.height).toBeCloseTo(0.6, 1);

    // "left": coverage becomes a width fraction.
    await window.getByTitle("From left").click();
    await expect.poll(edge, { timeout: 5000 }).toBe("left");
    b = await box();
    expect(b.x).toBeCloseTo(full.x, 0);
    expect(b.width / full.width).toBeCloseTo(0.6, 1);
    expect(b.height / full.height).toBeCloseTo(1, 1);
  });

  test("the picker adds a third gradient stop where the bar is clicked", async () => {
    const scrimId = (await state(window)).layers.find((l) => l.type === "overlay").id;
    await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), scrimId);
    await window.getByTitle("Edit gradient").first().click();
    const bar = window.locator('[aria-label^="Gradient stop"]').first().locator("..").locator("div").first();
    await expect(bar).toBeVisible();
    await expect(window.locator('[aria-label^="Gradient stop"]')).toHaveCount(2);
    const bb = await bar.boundingBox();
    await window.mouse.click(bb.x + bb.width * 0.5, bb.y + bb.height / 2);
    await expect(window.locator('[aria-label^="Gradient stop"]')).toHaveCount(3);
    const stops = (await state(window)).layers.find((l) => l.id === scrimId).gradientStops;
    expect(stops).toHaveLength(3);
    expect(stops[1].pos).toBeGreaterThan(0.35);
    expect(stops[1].pos).toBeLessThan(0.65);
    // Inserted stop starts invisible: interpolated between its neighbours.
    expect(stops[1].opacity).toBeGreaterThan(0);
    expect(stops[1].opacity).toBeLessThan(0.5);
    await window.keyboard.press("Escape");
  });

  // A ratio lays a template out again on the new canvas; with only its scrim
  // left there is nothing to lay out. The photo has a camera, so the template
  // has a logo and a line of text to bring back if it were.
  test("a preset cut down to its scrim: a ratio leaves the scrim alone and brings nothing back", async () => {
    await expectSoundDocument(window);
    await closeEditor(window);
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon EOS R6 Mark II
    await openEditorOn(window, row, "frame");
    const frame = async () => (await state(window)).layers.filter((l) => l.fromPreset);
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("overlay-exif"));
    await expect.poll(async () => (await frame()).map((l) => l.type)).toEqual(["overlay", "sticker", "text"]);
    const [scrim, ...rest] = await frame();
    for (const { id } of rest) {
      await window.evaluate((i) => window.__afterframeTest.deleteLayer(i), id);
      await expect.poll(async () => (await frame()).some((l) => l.id === id)).toBe(false);
    }
    await window.evaluate((id) => window.__afterframeTest.selectLayers([id]), scrim.id);
    await window.locator('input[type="range"][min="5"][max="100"]').first().fill("60");
    await expect.poll(async () => (await frame())[0]?.coverage).toBeCloseTo(0.6, 5);
    const [edited] = await frame();
    expect(edited.id).toBe(scrim.id);

    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state(window)).canvasAspect).toBe("1:1");
    expect(await frame()).toEqual([edited]);
  });
});

// Unified history: transform edits AND layer edits share ONE undo/redo timeline,
// so the global undo (Cmd+Z / backdoor.undo) reverses whichever was last — not a
// separate layer-only stack. Also guards that a frame preset is a single atomic
// undo step (canvas margins + its layers committed together).
const historyLen = (window) => window.evaluate(() => window.__afterframeTest.getState().historyLength);
const padBottom = (window) => window.evaluate(() => window.__afterframeTest.getState().canvasPad?.bottom || 0);

test.describe("Unified undo/redo (transform + layers, one timeline)", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "unified-undo" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
  });
  test.afterEach(() => expectSoundDocument(window));
  test.afterAll(async () => { await closeApp(app, userDataDir); });

  test("global undo reverses a text-layer add; redo re-applies (same stack)", async () => {
    const len0 = await historyLen(window);
    // The base snapshot must already be in history, otherwise the undo below
    // lands on index 0 and no-ops — waitForEditor({ preview: true }) waits for
    // it; this assertion makes a regression readable instead of mysterious.
    expect(len0).toBeGreaterThan(0);
    await window.evaluate(() => window.__afterframeTest.addTextLayer("Undo me"));
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(1);
    await expect.poll(() => historyLen(window), { timeout: 5000 }).toBe(len0 + 1);

    // The GLOBAL undo (what Cmd+Z drives) must remove the layer — proving layers
    // ride the same timeline as transform edits, not a separate stack.
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(0);
    // The add had selected the new layer; undoing the add must not leave the
    // selection pointing at an id that no longer exists.
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().selectedIds), { timeout: 5000 }).toEqual([]);

    await window.evaluate(() => window.__afterframeTest.redo());
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBe(1);
  });

  test("applying a frame preset is a single atomic undo (margins + layers)", async () => {
    await window.evaluate(() => window.__afterframeTest.setPad({})); // ensure no border
    const len0 = await historyLen(window);
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(() => padBottom(window), { timeout: 5000 }).toBeGreaterThan(0.05);
    // ONE entry, not two — pad + layers committed together.
    await expect.poll(() => historyLen(window), { timeout: 5000 }).toBe(len0 + 1);

    // A single undo reverses the whole preset (margin gone).
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(() => padBottom(window), { timeout: 5000 }).toBe(0);
  });

  test("rapid panel edits collapse into a single undo step (coalesced)", async () => {
    await window.evaluate(() => window.__afterframeTest.setPad({}));
    // Ensure a text layer exists + is the inspector target (fontSize field).
    await window.evaluate(() => window.__afterframeTest.addTextLayer("scrub"));
    await expect.poll(() => layerCount(window), { timeout: 5000 }).toBeGreaterThan(0);

    // The fontSize field is the only number input with max=2000.
    const input = window.locator('input[type="number"][max="2000"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    const len0 = await historyLen(window);

    // A size the layer doesn't have: a new layer is 120, and typing 120 over
    // it leaves nothing to record (what the Windows runner did until
    // 2026-10-16, where this typed "120" after a Control+a that selects all;
    // on macOS Control+a only moves the caret, and "120" in front of 120 made
    // 1120). Each digit of 96 and 84 is in range (min 8), so every keystroke
    // applies live: several onChange ticks within the debounce window = one
    // gesture.
    const target = (await input.inputValue()) === "96" ? "84" : "96";
    await input.focus();
    await input.selectText();
    await input.pressSequentially(target, { delay: 60 });

    // After the debounce settles, the whole run is exactly ONE history entry.
    await expect.poll(() => historyLen(window), { timeout: 5000 }).toBe(len0 + 1);
    await expect(input).toHaveValue(target);
  });
});
