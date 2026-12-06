// Frame backgrounds made from the photo (its colours, the photo blurred), the
// canvas ratio, the photo's corners, shadow and inner border, and round corners on a text
// background — chosen in the panels, shown in the preview, and in the saved
// file. The fixture has a blue top half, an orange bottom half and a white
// square in its top-left corner, so colours and rounded corners can be read
// back from the export. Recolouring a template's text needs a camera: the
// test catalog's Canon photo.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openEditorOn } = require("./helpers/app");

const SRC_W = 1600, SRC_H = 1000;
const BLUE = [40, 90, 200], ORANGE = [210, 120, 30];
// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const FIX = path.join(__dirname, "fixtures", "frame-backgrounds-1600.jpg");
// One blue all over: photo colours must still make a gradient of it.
const FIX_FLAT = path.join(__dirname, "fixtures", "frame-backgrounds-flat.jpg");
// A big grey photo, a little blue at the top and a little brown below, under
// heavy noise: its colours must not depend on the size they are read at.
const FIX_NOISY = path.join(__dirname, "fixtures", "frame-backgrounds-noisy.jpg");
const NOISY_W = 4400, NOISY_H = 2800; // the preview is 2200 wide
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-bg-"));
const SHOTS = path.join(__dirname, "..", "test-results", "frame-backgrounds");

async function makeFixture() {
  const raw = Buffer.alloc(SRC_W * SRC_H * 3);
  for (let y = 0; y < SRC_H; y++) {
    for (let x = 0; x < SRC_W; x++) {
      const i = (y * SRC_W + x) * 3;
      const c = x < 200 && y < 200 ? [255, 255, 255] : y < SRC_H / 2 ? BLUE : ORANGE;
      raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2];
    }
  }
  await sharp(raw, { raw: { width: SRC_W, height: SRC_H, channels: 3 } }).jpeg({ quality: 95 }).toFile(FIX);
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: BLUE[0], g: BLUE[1], b: BLUE[2] } } })
    .jpeg({ quality: 95 }).toFile(FIX_FLAT);
  const noisy = Buffer.alloc(NOISY_W * NOISY_H * 3);
  let seed = 7; // the same noise every run
  for (let i = 0; i < noisy.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const c = i < noisy.length / 2 ? [110, 120, 150] : [150, 125, 105];
    noisy[i] = c[i % 3] + (seed / 2 ** 32 - 0.5) * 160;
  }
  await sharp(noisy, { raw: { width: NOISY_W, height: NOISY_H, channels: 3 } })
    .jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toFile(FIX_NOISY);
}

async function readPixels(file) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => {
    const i = (Math.round(y) * info.width + Math.round(x)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { info, at };
}
const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;

test.describe("Frame backgrounds made from the photo", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    await makeFixture();
    fs.mkdirSync(SHOTS, { recursive: true });
    ({ app, window, userDataDir } = await launchApp({ testName: "frame-backgrounds" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    await expect(window.locator("[data-frame-photo-bg]")).toBeVisible();
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
    try { for (const f of [FIX, FIX_FLAT, FIX_NOISY]) fs.rmSync(f, { force: true }); } catch { /* ignore */ }
  });

  const state = () => window.evaluate(() => window.__afterframeTest.getState());
  const saveTo = async (name) => {
    const p = path.join(tmp, name);
    await window.evaluate(async (x) => { await window.__afterframeTest.saveAs(x); }, p);
    expect(fs.existsSync(p)).toBe(true);
    return p;
  };
  // Each save leaves a toast in the bottom-right corner, over the panel's
  // lower controls (a click there waits ~20 s for them to time out): clear
  // them before reaching for one.
  const clearToasts = async () => {
    const toasts = window.getByTestId("toast-card");
    for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
      await toasts.first().getByRole("button", { name: "Dismiss" }).click();
    }
  };

  test("photo colours: a margin appears, the top takes the photo's top colour, the bottom its bottom colour", async () => {
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("palette");
    const s = await state();
    // Picking it with no margin gives the background room, and the photo
    // soft corners and a shadow.
    expect(s.canvasPad).toEqual({ top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 });
    expect(s.canvasPhoto).toEqual({ radius: 15, shadow: 45 });
    await expect(window.locator('canvas[data-frame-background="palette"]')).toBeVisible();

    // 9:16 for a story: the margins widen top and bottom.
    const ratio = window.locator("[data-frame-aspect]");
    await ratio.getByRole("button", { name: "9:16" }).click();
    await expect.poll(async () => (await state()).canvasAspect).toBe("9:16");
    await expect(ratio.getByRole("button", { name: "9:16" })).toHaveAttribute("aria-pressed", "true");
    await expect(ratio.getByRole("button", { name: "Photo" })).toHaveAttribute("aria-pressed", "false");
    await window.screenshot({ path: path.join(SHOTS, "palette-9x16.png") });

    const out = await saveTo("palette.jpg");
    const { info, at } = await readPixels(out);
    expect(info.width).toBe(SRC_W + 2 * 0.08 * SRC_H);
    expect(info.width / info.height).toBeCloseTo(9 / 16, 2);
    const top = at(info.width / 2, 4), bottom = at(info.width / 2, info.height - 5);
    expect(top[2]).toBeGreaterThan(top[0] + 40); // blue
    expect(bottom[0]).toBeGreaterThan(bottom[2] + 60); // orange

    // The photo's corner is rounded off: just inside the content rect's
    // corner is background, a little further in is the white square.
    const x0 = (info.width - SRC_W) / 2, y0 = (info.height - SRC_H) / 2;
    expect(lum(at(x0 + 1, y0 + 1))).toBeLessThan(200);
    expect(lum(at(x0 + 40, y0 + 40))).toBeGreaterThan(235);
  });

  test("blur: the margin is the photo itself, blurred, at the photo's own ratio", async () => {
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "Photo" }).click();
    await window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("blur");
    expect((await state()).canvasAspect).toBeNull();
    await expect(window.getByTestId("frame-bg-blur")).toBeVisible();
    await expect(window.locator('canvas[data-frame-background="blur"]')).toBeVisible();
    await window.screenshot({ path: path.join(SHOTS, "blur.png") });

    const out = await saveTo("blur.jpg");
    const { info, at } = await readPixels(out);
    expect(info.width).toBe(SRC_W + 160);
    expect(info.height).toBe(SRC_H + 160);
    // Bottom-right margin: the photo's orange, softened — not a flat colour
    // from the old background swatches.
    const corner = at(info.width - 6, info.height - 6);
    expect(corner[0]).toBeGreaterThan(corner[2] + 40);
    // Middle of the left margin, in the blue half: blue.
    const left = at(10, 80 + SRC_H * 0.3);
    expect(left[2]).toBeGreaterThan(left[0]);
  });

  test("the backgrounds made from the photo are its colours and blur", async () => {
    await expect(window.locator("[data-frame-photo-bg] [data-bg-mode]")).toHaveCount(2);
  });

  test("the sliders are spaced evenly, with the inner border before corners and shadow", async () => {
    const gaps = await window.evaluate(() => {
      const rows = ["frame-bg-blur", "frame-photo-inner-border", "frame-photo-radius", "frame-photo-shadow"].map((id) => {
        let el = document.querySelector(`[data-testid="${id}"]`);
        while (el.parentElement && !el.parentElement.matches("[data-frame-sliders], [data-frame-photo-style]")) el = el.parentElement;
        return el.getBoundingClientRect();
      });
      return rows.slice(1).map((row, i) => row.top - rows[i].bottom);
    });
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(0);
      expect(Math.abs(gap - gaps[0])).toBeLessThan(1);
    }
  });

  test("the photo's corners and shadow sliders change the state as one step each", async () => {
    const before = (await state()).historyLength;
    const radius = window.getByTestId("frame-photo-radius");
    await radius.fill("0");
    await radius.dispatchEvent("pointerup");
    await expect.poll(async () => (await state()).canvasPhoto?.radius).toBe(0);
    expect((await state()).historyLength).toBe(before + 1);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).canvasPhoto?.radius).toBe(15);
  });

  test("a text layer's background gets round corners, in the preview and in the saved file", async () => {
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
    await window.evaluate(() => window.__afterframeTest.addTextLayer("ROUND"));
    await clearToasts();
    const section = window.locator('[data-editor-section="Background"]');
    await section.getByRole("switch").click();
    await expect.poll(async () => (await state()).layers.find((l) => l.text === "ROUND")?.bgMode).toBe("solid");
    const box = window.locator('[data-text-bg="solid"]');
    await expect(box).toBeVisible();
    const radius = () => box.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
    expect(await radius()).toBe(0); // square by default
    const square = await saveTo("text-square.jpg");

    await section.getByTestId("text-bg-radius").fill("100");
    await expect.poll(async () => (await state()).layers.find((l) => l.text === "ROUND")?.bgRadius).toBe(100);
    // 100 is a pill: the radius is half the box's height.
    const rect = await box.boundingBox();
    await expect.poll(radius).toBeCloseTo(rect.height / 2, 0);
    await window.screenshot({ path: path.join(SHOTS, "text-round.png") });
    const round = await saveTo("text-round.jpg");

    // Rounding takes the box's corners off and nothing else: where the two
    // saves differ, the square one has the dark box and the round one the
    // photo showing through.
    const a = await readPixels(square), b = await readPixels(round);
    expect(b.info.width).toBe(a.info.width);
    let uncovered = 0, other = 0;
    for (let y = 0; y < a.info.height; y += 2) {
      for (let x = 0; x < a.info.width; x += 2) {
        const la = lum(a.at(x, y)), lb = lum(b.at(x, y));
        if (Math.abs(la - lb) <= 20) continue;
        if (lb > la) uncovered++;
        else other++;
      }
    }
    expect(uncovered).toBeGreaterThan(200);
    expect(other).toBeLessThan(uncovered / 20);
  });

  test("photo colours on a photo of one colour: still a gradient, lighter at the top", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX_FLAT);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("palette");

    const out = await saveTo("flat-palette.jpg");
    const { info, at } = await readPixels(out);
    const top = at(info.width / 2, 4), bottom = at(info.width / 2, info.height - 5);
    // Both ends blue, the top clearly lighter.
    expect(top[2]).toBeGreaterThan(top[0] + 40);
    expect(bottom[2]).toBeGreaterThan(bottom[0] + 40);
    expect(lum(top) - lum(bottom)).toBeGreaterThan(25);
  });

  test("photo colours on a big noisy photo: the preview shows the colours the file gets", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX_NOISY);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("palette");
    const preview = window.locator('canvas[data-frame-background="palette"]');
    await expect(preview).toBeVisible();
    // The middle of a row, 1% in from the top and from the bottom.
    const shown = await preview.evaluate((canvas) => {
      const c = document.createElement("canvas");
      c.width = canvas.width;
      c.height = canvas.height;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(canvas, 0, 0);
      return [0.01, 0.99].map((t) => [...x.getImageData(Math.round(c.width / 2), Math.round(c.height * t), 1, 1).data].slice(0, 3));
    });

    const { info, at } = await readPixels(await saveTo("noisy-palette.jpg"));
    expect(info.width).toBe(NOISY_W + Math.round(2 * 0.08 * NOISY_H));
    [0.01, 0.99].forEach((t, i) => {
      const saved = at(info.width / 2, info.height * t);
      saved.forEach((v, c) => expect(Math.abs(v - shown[i][c]), `${shown[i]} in the preview, ${saved} in the file`).toBeLessThan(8));
    });
    await clearToasts(); // one more save than before: not over the next test's controls
  });

  test("a ratio picked before the blur still gets the blur its margin", async () => {
    // A ratio only widens one axis: picked first, it used to keep the 8%
    // margin away, leaving the photo flush against the sides.
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    const before = await state();
    expect(before.canvasAspect ?? null).toBeNull();
    expect(before.canvasBg?.mode ?? null).toBeNull();
    const ratio = window.locator("[data-frame-aspect]");
    await ratio.getByRole("button", { name: "4:5" }).click();
    await expect.poll(async () => (await state()).canvasAspect).toBe("4:5");
    await window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("blur");
    const s = await state();
    expect(s.canvasPad).toEqual({ top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 });
    expect(s.canvasPhoto).toEqual({ radius: 15, shadow: 45 });
    expect(s.canvasAspect).toBe("4:5");

    // The same file as picking the blur first: 8% of the short edge either
    // side, the ratio's extra above and below.
    const out = await saveTo("ratio-then-blur.jpg");
    const { info } = await readPixels(out);
    expect(info.width).toBe(SRC_W + 2 * 0.08 * SRC_H);
    expect(info.width / info.height).toBeCloseTo(4 / 5, 2);
  });

  // A photo with a camera, in a white bar with dark text on it.
  const modelText = async () => (await state()).layers.find((l) => l.fromPreset && l.text === "Canon EOS R6 Mark II");
  const model = async () => (await modelText())?.fillColor;
  async function openInBar() {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon R6 Mark II, 2400×1600
    await openEditorOn(window, row, "frame");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-full"));
    await expect.poll(model).toBe("#1a1a1a");
  }

  test("a template's dark text turns light on a blurred photo, in the same undo step", async () => {
    await openInBar();
    await window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("blur");
    await expect.poll(model).toBe("#f4f4f4");
    await window.screenshot({ path: path.join(SHOTS, "bar-on-blur.png") });

    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).canvasBg?.mode ?? null).not.toBe("blur");
    expect(await model()).toBe("#1a1a1a");
  });

  test("a frame text typed just before another background is picked is a step of its own", async () => {
    await openInBar();
    const { id, text } = await modelText();
    const now = async () => {
      await window.evaluate(() => window.__afterframeTest.waitForRender()); // the layers are the rendered ones
      const { canvasBg, layers, historyIndex } = await state();
      const layer = layers.find((l) => l.id === id);
      return { bg: canvasBg.color, text: layer.text, color: layer.fillColor, historyIndex };
    };
    const before = await now();
    expect(before).toMatchObject({ bg: "#ffffff", text, color: "#1a1a1a" });
    await window.evaluate((layerId) => window.__afterframeTest.selectLayers([layerId]), id);
    const area = window.locator('[data-editor-section="Content"] textarea');
    await expect(area).toHaveValue(text);

    // Both in one go: after a moment of rest the typing is a step anyway.
    await area.evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "Mine");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('[data-bg-color="#000000"]').click();
    });
    await expect.poll(async () => (await now()).bg).toBe("#000000");
    expect(await now()).toEqual({ bg: "#000000", text: "Mine", color: "#f4f4f4", historyIndex: before.historyIndex + 2 });

    const undo = () => window.evaluate(() => window.__afterframeTest.undo());
    await undo();
    await expect.poll(async () => (await now()).bg).toBe("#ffffff");
    expect(await now()).toEqual({ bg: "#ffffff", text: "Mine", color: "#1a1a1a", historyIndex: before.historyIndex + 1 });
    await undo();
    await expect.poll(now).toEqual(before);
  });

  test("photo-background presets: blur, ratio, corners and shadow in one step; a template without them drops them", async () => {
    // Their thumbnails render (the blurred photo needs the photo itself).
    await expect(window.locator('[data-frame-template="blur-story"] img')).toBeVisible();
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-story"));
    await expect.poll(async () => (await state()).canvasAspect).toBe("9:16");
    let s = await state();
    expect(s.canvasBg).toMatchObject({ mode: "blur", blur: 70 });
    expect(s.canvasPhoto).toEqual({ radius: 12, shadow: 50 });
    expect(s.layers.some((l) => l.fromPreset)).toBe(true);
    // One undo takes the whole preset back.
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).canvasAspect).toBeNull();
    expect((await state()).canvasBg?.mode ?? null).not.toBe("blur");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-story"));
    await expect.poll(async () => (await state()).canvasAspect).toBe("9:16");
    await window.screenshot({ path: path.join(SHOTS, "preset-blur-story.png") });
    const { info } = await readPixels(await saveTo("blur-story.jpg"));
    expect(info.width / info.height).toBeCloseTo(9 / 16, 2);
    await clearToasts();

    // An info bar says nothing about the ratio or the photo's corners: the
    // story's go with it.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).canvasAspect).toBeNull();
    s = await state();
    expect(s.canvasPhoto).toBeNull();
    expect(s.canvasBg?.mode ?? null).not.toBe("blur");

    // A ratio the user picked stays; the card's own untouched corners go.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("palette-card"));
    await expect.poll(async () => (await state()).canvasBg?.mode).toBe("palette");
    expect((await state()).canvasPhoto).toEqual({ radius: 10, shadow: 35 });
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).canvasAspect).toBe("1:1");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).canvasBg?.mode ?? null).not.toBe("palette");
    s = await state();
    expect(s.canvasAspect).toBe("1:1");
    expect(s.canvasPhoto).toBeNull();
  });

  test("the inner border fits half the narrowest positive margin without resizing the output", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    const border = window.getByRole("slider", { name: "Inner border" });
    await expect(border).toBeEnabled();
    await border.fill("50");
    await border.dispatchEvent("pointerup");
    await expect(border).toHaveValue("50");

    const setMargin = async (edge, value) => {
      const input = window.getByTitle(edge, { exact: true }).getByRole("spinbutton");
      await input.fill(value);
      await input.press("Enter");
    };
    await setMargin("Top", "10");
    await window.getByTitle("Edges linked — drag any to move all", { exact: true }).click();
    await setMargin("Right", "4");
    await expect(border).toHaveValue("50");

    const atTop = () => window.evaluate(() => window.__afterframeTest.sampleVisiblePixel(0.5, -0.015));
    await expect.poll(atTop).toEqual([255, 255, 255, 255]);
    await border.fill("100");
    await border.dispatchEvent("pointerup");
    await expect.poll(atTop).toEqual([0, 0, 0, 255]);
    await window.screenshot({ path: path.join(SHOTS, "inner-border.png") });

    const { info, at } = await readPixels(await saveTo("inner-border.png"));
    expect(info).toMatchObject({ width: SRC_W + 140, height: SRC_H + 200 });
    for (const [x, y] of [[900, 85], [900, 1115], [85, 600], [1715, 600]]) {
      expect(lum(at(x, y))).toBeLessThan(16);
    }
    // The 5 px cuts expose white three pixels inward from each outer corner.
    for (const [x, y] of [[83, 80], [1716, 80], [1716, 1119], [83, 1119]]) {
      expect(at(x, y)).toEqual([255, 255, 255]);
    }
    expect(at(84, 84)).toEqual([0, 0, 0]);
    expect(lum(at(900, 74))).toBeGreaterThan(235);
    expect(at(900, 110)[2]).toBeGreaterThan(150);

    await window.evaluate(() => window.__afterframeTest.undo());
    await expect(border).toHaveValue("50");
    await expect.poll(atTop).toEqual([255, 255, 255, 255]);
    await clearToasts();
    await setMargin("Right", "1");
    await expect(border).toHaveValue("50");
    await expect.poll(atTop).toEqual([255, 255, 255, 255]);
    await setMargin("Right", "0");
    await expect(border).toBeEnabled();
    await expect(border).toHaveValue("50");
    await expect.poll(atTop).toEqual([0, 0, 0, 255]);
    // A 0.4 px margin at export size still sets the limit before rounding.
    await setMargin("Right", "0.04");
    await expect.poll(atTop).toEqual([255, 255, 255, 255]);
    const { at: narrow } = await readPixels(await saveTo("inner-border-narrow.png"));
    expect(narrow(900, 85)).toEqual([255, 255, 255]);
    await clearToasts();
    await border.fill("75");
    await border.dispatchEvent("pointerup");
    await setMargin("Right", "10");
    await expect(border).toHaveValue("75");
    await expect.poll(atTop).toEqual([0, 0, 0, 255]);

    const swatch = window.getByRole("button", { name: "Inner border color" });
    await swatch.click();
    await window.getByTestId("color-picker-popover").getByTitle("#f55b5b", { exact: true }).click();
    await expect.poll(atTop).toEqual([245, 91, 91, 255]);
    await swatch.click();
    const { at: colored } = await readPixels(await saveTo("inner-border-color.png"));
    expect(colored(900, 85)).toEqual([245, 91, 91]);
    expect(colored(900, 40)).toEqual([255, 255, 255]);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(atTop).toEqual([0, 0, 0, 255]);
  });

  test("the built-in inner-border presets apply their saved colors and margins", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await waitForEditor(window, { preview: true });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    const presets = window.locator("[data-frame-templates]");
    const border = window.getByRole("slider", { name: "Inner border" });
    const pixel = (y) => window.evaluate((fy) => window.__afterframeTest.sampleVisiblePixel(0.5, fy), y);

    const white = presets.getByTitle("White margin · Black inner border", { exact: true });
    await expect(white.locator("img")).toBeVisible();
    await white.click();
    await expect(border).toHaveValue("20");
    await expect.poll(() => pixel(-0.003)).toEqual([0, 0, 0, 255]);
    await expect.poll(() => pixel(-0.03)).toEqual([255, 255, 255, 255]);

    const gold = presets.getByTitle("Bar · Gold inner border", { exact: true });
    await expect(gold.locator("img")).toBeVisible();
    await gold.click();
    await expect(window.getByTitle("Bottom", { exact: true }).getByRole("spinbutton")).toHaveValue("18");
    await expect(border).toHaveValue("10");
    await expect.poll(() => pixel(1.004)).toEqual([245, 212, 91, 255]);
    await expect.poll(() => pixel(1.04)).toEqual([12, 12, 12, 255]);
    const exported = await readPixels(await saveTo("gold-inner-border.png"));
    expect(exported.info.height).toBe(SRC_H + 183);
  });
});
