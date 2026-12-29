// Frame backgrounds made from the photo (its colours, the photo blurred), the
// canvas ratio, the photo's corners, shadow and inner border, and round corners
// on a text background — chosen in the panels, shown in the preview, and in the
// saved file. The fixture has a blue top half, an orange bottom half and a white
// square in its top-left corner, so colours and rounded corners can be read
// back from the export. Recolouring a template's text needs a camera: the
// test catalog's Canon photo.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openEditorOn, closeEditor, openTool, atCiWindow, wideStage, layersPanelAsLaunched } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { mockupOf } = require("./helpers/document");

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

// How far inside and outside a pill's arc, in screen px, its background and the photo are read
// (the background's case): clear of the arc's antialiased px.
const ARC = 3;

test.describe("Frame backgrounds made from the photo", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    await makeFixture();
    fs.mkdirSync(SHOTS, { recursive: true });
    ({ app, window, userDataDir } = await launchApp({ testName: "frame-backgrounds" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await openTool(window, "frame");
    await expect(window.locator("[data-frame-photo-bg]")).toBeVisible();
  });
  test.afterEach(() => layersPanelAsLaunched(window));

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
  // Once a frame drawn after all that was asked before it is on the screen: capturePage()
  // copies the last frame the compositor drew, and the page can be well ahead of it (see
  // 59-scroll-edge-blur). A stamp in the page's corner, off `view` (what is read next), in
  // a colour the one before had not, and captures of it until one shows it: frames only
  // move forward, so the next capture has every change made before the stamp. GitHub's
  // macOS VM (2026-12-17) failed the text background's case with the box a read with the
  // text's handles on gives: its rotate knob and corner handles taken in with what
  // differed, and that box's corner on neither (0 apart). Reproduced on a Mac with its GPU
  // slowed, the page had the text deselected, its background drawn and the layer canvas
  // settled while the capture still had the handles.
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
  const unstamp = () => window.evaluate(() => document.getElementById("frame-stamp")?.remove());

  test("photo colours: a margin appears, the top takes the photo's top colour, the bottom its bottom colour", async () => {
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("palette");
    const s = await state();
    // Picking it with no margin gives the background room, and the photo
    // soft corners and a shadow.
    expect(s.board.size.pad).toEqual({ top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 });
    expect(s.photo.style).toEqual({ radius: 15, shadow: 45 });
    await expect(window.locator('canvas[data-frame-background="palette"]')).toBeVisible();

    // 9:16 for a story: the margins widen top and bottom.
    const ratio = window.locator("[data-frame-aspect]");
    await ratio.getByRole("button", { name: "9:16" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("9:16");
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
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
    expect((await state()).board.size.aspect).toBeNull();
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

  test("the photo's panel has its corners always, its shadow with round corners or a margin, its border with a margin", async () => {
    await openTool(window, "photo");
    const before = await state();
    const rows = ["corners", "shadow", "border"];
    // Which of them are there, from the top down.
    const shown = () => window.evaluate((names) => {
      const on = ["[data-testid='frame-photo-radius']", "[data-testid='frame-photo-shadow']", "[data-frame-inner-border]"]
        .map((selector, i) => ({ name: names[i], top: document.querySelector(`[data-frame-photo-style] ${selector}`)?.getBoundingClientRect().top }));
      return on.filter(({ top }) => top !== undefined).sort((a, b) => a.top - b.top).map(({ name }) => name);
    }, rows);
    await expect.poll(shown).toEqual(rows); // round corners in a margin
    await window.evaluate(() => window.__afterframeTest.setPad({}));
    await expect.poll(shown).toEqual(["corners", "shadow"]);
    const radius = window.getByTestId("frame-photo-radius");
    await radius.fill("0");
    await radius.dispatchEvent("pointerup");
    await expect.poll(shown).toEqual(["corners"]);
    expect((await state()).historyIndex).toBe(before.historyIndex + 2);
    for (let i = 0; i < 2; i++) await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(shown).toEqual(rows);
    const { board: { size: { pad } }, photo: { style } } = await state();
    expect({ pad, style }).toEqual({ pad: before.board.size.pad, style: before.photo.style });
  });

  test("the photo's corners and shadow sliders change the state as one step each", async () => {
    await openTool(window, "photo");
    const before = (await state()).historyIndex;
    const radius = window.getByTestId("frame-photo-radius");
    await radius.fill("0");
    await radius.dispatchEvent("pointerup");
    await expect.poll(async () => (await state()).photo.style?.radius).toBe(0);
    expect((await state()).historyIndex).toBe(before + 1);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).photo.style?.radius).toBe(15);
  });

  test("a text layer's background gets round corners, in the preview and in the saved file", async () => {
    await openTool(window, "none");
    const id = (await window.evaluate(() => window.__afterframeTest.addTextLayer("ROUND"))).id;
    await clearToasts();
    // The stage as the layer canvas draws it (R5's C4), the text not selected nor hovered:
    // its pixels, and its px per css px. Read once the screen shows it: the selection's
    // handles gone from the page first (waitForRender waits on the edit, and the selection
    // is not of it), then a frame drawn after that (stamped).
    const stage = async () => {
      await window.evaluate(() => window.__afterframeTest.selectLayers([]));
      await window.mouse.move(2, 2);
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled)) ?? true).toBe(true);
      await expect(window.locator("[data-selection-handle]"), "the text's handles gone").toHaveCount(0);
      const view = window.locator("[data-editor-viewport='true']");
      await stamped(view);
      const at = await view.boundingBox();
      const { data, info } = await sharp(await captureElement(app, window, view)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      await unstamp();
      return { data, info, at, k: info.width / at.width, pixel: (x, y) => [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]) };
    };
    const select = () => window.evaluate((given) => window.__afterframeTest.selectLayers([given]), id);
    const plain = await stage();
    await select();
    const section = window.locator('[data-editor-section="Background"]');
    await section.getByRole("switch").click();
    await expect.poll(async () => (await state()).leaves.find((l) => l.text === "ROUND")?.bgMode).toBe("solid");
    const squared = await stage();
    // The background on the stage: where the stage is other than without it, about the
    // text's hit box; its corners a screen px in.
    const hit = await window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
    const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let y = Math.max(0, Math.floor((hit.y - 80 - plain.at.y) * plain.k)); y < Math.min(plain.info.height, Math.ceil((hit.y + hit.height + 80 - plain.at.y) * plain.k)); y++) {
      for (let x = Math.max(0, Math.floor((hit.x - 120 - plain.at.x) * plain.k)); x < Math.min(plain.info.width, Math.ceil((hit.x + hit.width + 120 - plain.at.x) * plain.k)); x++) {
        if (apart(plain.pixel(x, y), squared.pixel(x, y)) <= 30) continue;
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    expect(right - left, "a background on the stage").toBeGreaterThan(20);
    const corners = [[left + 1, top + 1], [right - 1, top + 1], [left + 1, bottom - 1], [right - 1, bottom - 1]];
    const edges = [[Math.round((left + right) / 2), top + 1], [Math.round((left + right) / 2), bottom - 1]];
    // Square by default: its corners are the background's.
    for (const [x, y] of corners) expect(apart(plain.pixel(x, y), squared.pixel(x, y)), `the square's corner at ${x},${y}`).toBeGreaterThan(30);
    const square = await saveTo("text-square.jpg");

    await select();
    await section.getByTestId("text-bg-radius").fill("100");
    await expect.poll(async () => (await state()).leaves.find((l) => l.text === "ROUND")?.bgRadius).toBe(100);
    // 100 is a pill: its corners are the photo's, the middles of its top and bottom edges
    // still the background's.
    const pill = await stage();
    for (const [x, y] of corners) expect(apart(plain.pixel(x, y), pill.pixel(x, y)), `the pill's corner at ${x},${y}`).toBeLessThanOrEqual(8);
    for (const [x, y] of edges) expect(apart(plain.pixel(x, y), pill.pixel(x, y)), `the pill's edge at ${x},${y}`).toBeGreaterThan(30);
    // And round by half its height (R5's C4b, audit R5H-13): at 45° from each corner's centre,
    // ARC px inside its arc the background's, ARC px outside the photo's. A smaller radius
    // puts the background on the outside one too; the corners 1 px in tell only square
    // from round.
    const r = (bottom - top + 1) / 2;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const [cx, cy] = [sx < 0 ? left + r : right + 1 - r, sy < 0 ? top + r : bottom + 1 - r];
      const at = (d) => [Math.floor(cx + (sx * d) / Math.SQRT2), Math.floor(cy + (sy * d) / Math.SQRT2)];
      const [inside, outside] = [at(r - ARC), at(r + ARC)];
      expect(apart(plain.pixel(...inside), pill.pixel(...inside)), `inside the pill's arc at ${inside}`).toBeGreaterThan(30);
      expect(apart(plain.pixel(...outside), pill.pixel(...outside)), `outside the pill's arc at ${outside}`).toBeLessThanOrEqual(8);
    }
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
    await openTool(window, "frame");
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("palette");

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
    await openTool(window, "frame");
    await window.locator('[data-bg-mode="palette"]').click();
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("palette");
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
    await openTool(window, "artboard");
    const before = await state();
    expect(before.board.size.aspect ?? null).toBeNull();
    expect(before.board.fill).toBeNull();
    const ratio = window.locator("[data-frame-aspect]");
    await ratio.getByRole("button", { name: "4:5" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("4:5");
    await window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
    const s = await state();
    expect(s.board.size.pad).toEqual({ top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 });
    expect(s.photo.style).toEqual({ radius: 15, shadow: 45 });
    expect(s.board.size.aspect).toBe("4:5");

    // The same file as picking the blur first: 8% of the short edge either
    // side, the ratio's extra above and below.
    const out = await saveTo("ratio-then-blur.jpg");
    const { info } = await readPixels(out);
    expect(info.width).toBe(SRC_W + 2 * 0.08 * SRC_H);
    expect(info.width / info.height).toBeCloseTo(4 / 5, 2);
  });

  // A photo with a camera, in a white bar with dark text on it.
  const modelText = async () => (await state()).leaves.find((l) => l.kind !== "attached" && l.text === "Canon EOS R6 Mark II");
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
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
    await expect.poll(model).toBe("#f4f4f4");
    await window.screenshot({ path: path.join(SHOTS, "bar-on-blur.png") });

    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).board.fill?.mode ?? null).not.toBe("blur");
    expect(await model()).toBe("#1a1a1a");
  });

  test("a frame text typed just before the frame is gone back to and another background picked is a step of its own", async () => {
    await openInBar();
    const { id, text } = await modelText();
    const now = async () => {
      await window.evaluate(() => window.__afterframeTest.waitForRender()); // the layers are the rendered ones
      const { board: { fill: canvasBg }, leaves: layers, historyIndex } = await state();
      const layer = layers.find((l) => l.id === id);
      return { bg: canvasBg.color, text: layer.text, color: layer.fillColor, historyIndex };
    };
    const before = await now();
    expect(before).toMatchObject({ bg: "#ffffff", text, color: "#1a1a1a" });
    await window.evaluate((layerId) => window.__afterframeTest.selectLayers([layerId]), id);
    const area = window.locator('[data-editor-section="Content"] textarea');
    await expect(area).toHaveValue(text);

    // As fast as the panels follow: after a moment of rest the typing is a step anyway.
    await area.evaluate(async (el) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "Mine");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('[data-testid="panel-parent"]').click(); // Back to Frame
      const black = () => document.querySelector('[data-bg-color="#000000"]');
      while (!black()) await new Promise(requestAnimationFrame);
      black().click();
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
    await openTool(window, "frame");
    // Their thumbnails render (the blurred photo needs the photo itself).
    await expect(window.locator('[data-frame-template="blur-story"] img')).toBeVisible();
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-story"));
    await expect.poll(async () => (await state()).board.size.aspect).toBe("9:16");
    let s = await state();
    expect(s.board.fill).toMatchObject({ mode: "blur", blur: 70 });
    expect(s.photo.style).toEqual({ radius: 12, shadow: 50 });
    expect(s.leaves.some((l) => l.kind !== "attached")).toBe(true);
    // One undo takes the whole preset back.
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state()).board.size.aspect).toBeNull();
    expect((await state()).board.fill?.mode ?? null).not.toBe("blur");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-story"));
    await expect.poll(async () => (await state()).board.size.aspect).toBe("9:16");
    await window.screenshot({ path: path.join(SHOTS, "preset-blur-story.png") });
    const { info } = await readPixels(await saveTo("blur-story.jpg"));
    expect(info.width / info.height).toBeCloseTo(9 / 16, 2);
    await clearToasts();

    // An info bar says nothing about the ratio or the photo's corners: the
    // story's go with it.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).board.size.aspect).toBeNull();
    s = await state();
    expect(s.photo.style).toBeNull();
    expect(s.board.fill?.mode ?? null).not.toBe("blur");

    // A ratio the user picked stays; the card's own untouched corners go.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("palette-card"));
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("palette");
    expect((await state()).photo.style).toEqual({ radius: 10, shadow: 35 });
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).board.fill?.mode ?? null).not.toBe("palette");
    s = await state();
    expect(s.board.size.aspect).toBe("1:1");
    expect(s.photo.style).toBeNull();
  });

  // ── The inner border ───────────────────────────────────────────────────────

  const backdoor = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  const BLACK = [0, 0, 0], WHITE = [255, 255, 255], RED = [245, 91, 91], GOLD = [245, 212, 91];
  const SIDES = ["Top", "Right", "Bottom", "Left"];
  const LINKED = "Edges linked — drag any to move all";
  // The border's part of the photo's panel, there with a margin: a width for each side.
  const border = () => window.locator("[data-frame-inner-border]");
  const borderWidth = (side) => border().getByTitle(side, { exact: true }).getByRole("spinbutton");
  const borderWidths = async () => ((await border().count())
    ? Promise.all(SIDES.map(async (side) => Number(await borderWidth(side).inputValue())))
    : null);
  const unlinkBorder = () => border().getByTitle(LINKED, { exact: true }).click();
  // The stage's pixel at (x, y) of the photo, 0..1 across it and past either end in the
  // margins.
  const onStage = async (x, y) => (await backdoor("sampleVisiblePixel", x, y))?.slice(0, 3);
  const steps = async () => (await state()).historyLength;
  // The margins and the background are in the artboard's panel, and in the frame's under its
  // templates; the photo's corners, shadow and inner border in the photo's: a test goes from
  // one to the other.
  const toArtboard = () => openTool(window, "artboard");
  const toFrame = () => openTool(window, "frame");
  const toPhoto = () => openTool(window, "photo");
  // FIX as it opens, in the artboard's panel.
  async function openPlain() {
    await clearToasts();
    // Wait for unmount before opening the same file again. Otherwise React
    // can batch the two updates and keep the previous test's border.
    await closeEditor(window);
    await openEditorOn(window, FIX, "photo");
    await expect(window.getByTestId("frame-photo-radius")).toHaveValue("0");
    await expect(border()).toHaveCount(0);
    await toArtboard();
  }
  async function slide(slider, value) {
    await slider.fill(String(value));
    await slider.dispatchEvent("pointerup");
    await expect(slider).toHaveValue(String(value));
  }
  async function typed(input, value) {
    await input.fill(String(value));
    await input.press("Enter");
  }
  const setMargin = (edge, value) => typed(window.getByTitle(edge, { exact: true }).getByRole("spinbutton"), value);
  const unlinkMargins = () => window.getByTitle(LINKED, { exact: true }).click();
  const setBorder = (side, value) => typed(borderWidth(side), value);
  const isNear = (a, b, by = 8) => a.every((v, c) => Math.abs(v - b[c]) <= by);

  test("the inner border is a line in the margins, no wider than one, on the stage and in the file", async () => {
    await openPlain();
    await toPhoto();
    // Without a margin there is nowhere for it: one the document has all the same leaves the
    // photo as it was, and the output its size.
    await restyled({ innerBorderWidth: 100 });
    await expect(border()).toHaveCount(0);
    expect(await onStage(0.5, 0.004)).toEqual(await onStage(0.5, 0.03));
    // A line of 5% of the short edge, 50 px of 1000, in margins of 100; 20 on the right.
    await toArtboard();
    await setMargin("Top", 10);
    await unlinkMargins();
    await setMargin("Right", 2);
    await toPhoto();
    await expect.poll(borderWidths).toEqual([100, 100, 100, 100]);
    await expect.poll(() => onStage(0.5, -0.025)).toEqual(BLACK);
    expect(await onStage(0.5, -0.06)).toEqual(WHITE);
    expect(await onStage(0.5, 1.025)).toEqual(BLACK);
    expect(await onStage(-0.025 * (SRC_H / SRC_W), 0.5)).toEqual(BLACK);
    expect(await onStage(1 + 0.01 * (SRC_H / SRC_W), 0.5)).toEqual(BLACK);
    await window.screenshot({ path: path.join(SHOTS, "inner-border.png") });

    const { info, at } = await readPixels(await saveTo("inner-border.png"));
    expect(info).toMatchObject({ width: SRC_W + 120, height: SRC_H + 200 }); // the line takes no room
    for (const [x, y] of [[900, 51], [900, 98], [51, 600], [98, 600], [900, 1101], [900, 1148], [1701, 600], [1719, 600]]) {
      expect(at(x, y), `the line at ${x}, ${y}`).toEqual(BLACK);
    }
    for (const [x, y] of [[900, 48], [48, 600], [900, 1151]]) expect(at(x, y), `the margin at ${x}, ${y}`).toEqual(WHITE);
    // Square corners, and the photo to its edge.
    expect([at(51, 51), at(48, 48), at(51, 1148), at(48, 1151)]).toEqual([BLACK, WHITE, BLACK, WHITE]);
    expect(isNear(at(900, 101), BLUE)).toBe(true);
    expect(isNear(at(900, 1098), ORANGE)).toBe(true);
  });

  test("the inner border's sides are one width while they are linked, and one of their own each after, an undo step each", async () => {
    await openPlain();
    await setMargin("Top", 10);
    await toPhoto();
    await expect.poll(borderWidths).toEqual([0, 0, 0, 0]);
    const colour = window.getByTitle("Border color", { exact: true });
    await expect(colour).toHaveCount(0); // of nothing yet
    const before = await steps();
    await setBorder("Top", 60);
    expect(await borderWidths()).toEqual([60, 60, 60, 60]);
    expect([(await state()).photo.style, await steps()]).toEqual([{ innerBorderWidth: 60 }, before + 1]);
    await expect(colour).toBeVisible();
    await unlinkBorder();
    for (const side of ["Top", "Left", "Right"]) await setBorder(side, 0);
    expect(await steps()).toBe(before + 4);
    expect((await state()).photo.style).toEqual({ innerBorderWidths: { top: 0, right: 0, bottom: 60, left: 0 } });
    expect(await borderWidths()).toEqual([0, 0, 60, 0]);
    await expect(colour).toBeVisible();
    await expect.poll(() => onStage(0.5, -0.015)).toEqual(WHITE);
    expect(await onStage(0.5, 1.015)).toEqual(BLACK);
    await window.screenshot({ path: path.join(SHOTS, "inner-border-bottom.png") });

    // 30 px under the photo, as long as the photo is wide.
    const { at } = await readPixels(await saveTo("inner-border-bottom.png"));
    expect([at(101, 1101), at(1698, 1128), at(900, 1132)]).toEqual([BLACK, BLACK, WHITE]);
    expect([at(98, 1115), at(1701, 1115), at(900, 98), at(98, 600), at(1701, 600)]).toEqual(Array(5).fill(WHITE));
    await clearToasts();

    await backdoor("undo");
    await expect.poll(borderWidths).toEqual([0, 60, 60, 0]);
    await expect.poll(() => onStage(1 + 0.015 * (SRC_H / SRC_W), 0.5)).toEqual(BLACK);
  });

  test("around round corners the inner border is round, and a bottom one alone runs out up them", async () => {
    await openPlain();
    await setMargin("Top", 10);
    await toPhoto();
    await slide(window.getByTestId("frame-photo-radius"), 100); // 100 px
    await setBorder("Top", 100); // 50 px, on every side
    // The bottom right corner's arcs are about (1600, 1000): the photo's of 100, the line's of 150.
    const from = (r, deg) => [1600 + r * Math.cos((deg * Math.PI) / 180), 1000 + r * Math.sin((deg * Math.PI) / 180)];
    const all = await readPixels(await saveTo("inner-border-round.png"));
    for (const deg of [5, 25, 45, 65, 85]) {
      expect(isNear(all.at(...from(96, deg)), ORANGE), `the photo at ${deg}°`).toBe(true);
      for (const r of [104, 125, 146]) expect(all.at(...from(r, deg)), `the line at ${deg}°, ${r}`).toEqual(BLACK);
      expect(all.at(...from(154, deg)), `the margin at ${deg}°`).toEqual(WHITE);
    }
    await unlinkBorder();
    for (const side of ["Top", "Left", "Right"]) await setBorder(side, 0);
    await window.screenshot({ path: path.join(SHOTS, "inner-border-round-bottom.png") });
    const one = await readPixels(await saveTo("inner-border-round-bottom.png"));
    // Between the photo's arc and an ellipse 100 across and 150 down: nothing at the side,
    // its whole width underneath.
    const thick = (deg) => {
      const [c, n] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      return 1 / Math.hypot(c / 100, n / 150) - 100;
    };
    for (const deg of [1, 30, 45, 60, 89]) {
      if (thick(deg) > 6) expect(one.at(...from(100 + thick(deg) / 2, deg)), `the line at ${deg}°`).toEqual(BLACK);
      expect(one.at(...from(100 + thick(deg) + 4, deg)), `the margin at ${deg}°`).toEqual(WHITE);
    }
    expect([one.at(1703, 600), one.at(900, 97), one.at(900, 1147)]).toEqual([WHITE, WHITE, BLACK]);
    await clearToasts();
  });

  test("a drag of the inner border is one step, and one out and back none", async () => {
    await openPlain();
    await setMargin("Top", 10);
    await toPhoto();
    const before = await steps();
    // A px of the pointer across the number is 1 of it.
    const box = await borderWidth("Top").boundingBox();
    const to = (dx) => window.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2);
    await to(0);
    await window.mouse.down();
    for (const dx of [20, 50, 80]) await to(dx);
    await expect.poll(borderWidths).toEqual([80, 80, 80, 80]);
    await expect.poll(() => onStage(0.5, -0.02)).toEqual(BLACK);
    expect(await steps()).toBe(before);
    for (const dx of [40, 10, -10]) await to(dx);
    await window.mouse.up();
    await expect.poll(borderWidths).toEqual([0, 0, 0, 0]);
    // The style is the one it was, none: the margins alone are the edit.
    expect([(await state()).photo.style, await steps()]).toEqual([null, before]);

    await to(0);
    await window.mouse.down();
    for (const dx of [30, 60, 110]) await to(dx);
    await window.mouse.up();
    expect([(await state()).photo.style, await steps()]).toEqual([{ innerBorderWidth: 100 }, before + 1]);
    await backdoor("undo");
    await expect.poll(borderWidths).toEqual([0, 0, 0, 0]);
    await expect.poll(() => onStage(0.5, -0.02)).toEqual(WHITE);
  });

  test("the inner border's colour: a drag in the picker is one step, and a swatch another", () => atCiWindow({ app, window }, async () => {
    await openPlain();
    await setMargin("Top", 10);
    await toPhoto();
    await setBorder("Top", 100);
    const swatch = window.getByTitle("Border color", { exact: true });
    const picker = window.getByTestId("color-picker-popover");
    const colour = async () => (await state()).photo.style?.innerBorderColor ?? null;
    await swatch.click();
    await expect(picker).toBeVisible();
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(window.getByTestId("color-picker-opacity-slider")).toHaveCount(0); // it is drawn opaque
    const before = await steps();
    // Over the square above the hue strip, to its bright saturated corner.
    const hue = await window.getByTestId("color-picker-hue-slider").boundingBox();
    const [left, bottom] = [hue.x, hue.y - 14];
    await window.mouse.move(left + 40, bottom - 40);
    await window.mouse.down();
    const seen = new Set();
    for (const t of [0.3, 0.5, 0.7, 0.9]) {
      await window.mouse.move(left + 206 * t, bottom - 180 * t);
      seen.add(await colour());
    }
    expect(seen.size).toBe(4); // live
    expect(await steps()).toBe(before);
    await window.mouse.up();
    expect(await steps()).toBe(before + 1);
    await picker.getByTitle("#f55b5b", { exact: true }).click();
    expect([await colour(), await steps()]).toEqual(["#f55b5b", before + 2]);
    await swatch.click();
    await expect(picker).toHaveCount(0);
    expect(await steps()).toBe(before + 2);
    await expect.poll(() => onStage(0.5, -0.025)).toEqual(RED);
    const { at } = await readPixels(await saveTo("inner-border-colour.png"));
    expect([at(900, 75), at(900, 40)]).toEqual([RED, WHITE]);
    await clearToasts();

    // Back over the drag as one, to black.
    await backdoor("undo");
    await backdoor("undo");
    await expect.poll(colour).toBeNull();
    await expect.poll(() => onStage(0.5, -0.025)).toEqual(BLACK);
  }));

  // The frame's panel is longer than a short window, its background's swatch the lowest in it.
  // The colour square fit here on Windows, but the row of presets fell below the window.
  test("a colour picker opened from a swatch low in its panel is in the window whole", () => atCiWindow({ app, window }, async () => {
    await openPlain();
    await toFrame();
    const swatch = window.locator("[data-frame-canvas]").getByTitle("Edit color", { exact: true });
    await swatch.evaluate((button) => {
      const panel = button.closest(".overflow-y-auto");
      panel.scrollBy({ top: button.getBoundingClientRect().top - (innerHeight - 176), behavior: "instant" });
    });
    await swatch.click();
    const picker = window.getByTestId("color-picker-popover");
    await expect(picker).toBeVisible();
    await expect(picker).toBeInViewport({ ratio: 1 });
    await window.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
  }));

  test("the inner border presets: a black line around a white border's photo, a gold one over a black bar", async () => {
    await openPlain();
    await toFrame();
    const presets = window.locator("[data-frame-templates]");
    const white = presets.getByTitle("White Margin · Black Inner Border", { exact: true });
    await expect(white.locator("img")).toBeVisible();
    await white.click();
    await toPhoto();
    await expect.poll(borderWidths).toEqual([22, 22, 22, 22]);
    await expect.poll(() => onStage(0.5, -0.005)).toEqual(BLACK);
    expect(await onStage(0.5, -0.03)).toEqual(WHITE);
    const framed = await readPixels(await saveTo("inner-border-white.png"));
    expect(framed.info).toMatchObject({ width: SRC_W + 225, height: SRC_H + 113 + 270 }); // 0.075 and 0.18 of 1.5
    for (const [x, y] of [[900, 107], [107, 600], [900, 1119], [1719, 600]]) expect(framed.at(x, y), `the line at ${x}, ${y}`).toEqual(BLACK);
    expect([framed.at(900, 98), framed.at(98, 600)]).toEqual([WHITE, WHITE]);
    await clearToasts();

    await toFrame();
    const gold = presets.getByTitle("Bar · Gold Inner Border", { exact: true });
    await expect(gold.locator("img")).toBeVisible();
    await gold.click();
    await toPhoto();
    await expect.poll(borderWidths).toEqual([0, 0, 18, 0]);
    await expect.poll(() => onStage(0.5, 1.0045)).toEqual(GOLD);
    expect(await onStage(0.5, 1.03)).toEqual([12, 12, 12]);
    const bar = await readPixels(await saveTo("inner-border-gold.png"));
    expect(bar.info).toMatchObject({ width: SRC_W, height: SRC_H + 183 });
    expect([bar.at(3, SRC_H + 2), bar.at(SRC_W - 4, SRC_H + 7), bar.at(800, SRC_H + 12)]).toEqual([GOLD, GOLD, [12, 12, 12]]);
    await clearToasts();

    // One that says nothing of it takes it away.
    await backdoor("applyFramePreset", "bar-id");
    await toPhoto();
    await expect.poll(borderWidths).toEqual([0, 0, 0, 0]);
    expect((await state()).photo.style).toBeNull();
  });

  // The document with the photo's style, and what `change` makes of the rest of it.
  const LINE = { radius: 60, shadow: 40, innerBorderWidth: 100, innerBorderColor: "#f5d45b" };
  async function restyled(style, change = () => {}) {
    const doc = await backdoor("getDocument");
    const board = doc.artboards[0];
    const photo = board.children.find(({ id }) => id === board.driver);
    photo.style = style;
    change({ board, photo });
    await backdoor("loadDocument", doc);
    await backdoor("waitForRender");
  }
  // The stage and the file at each side (off its middle, where the photo's two halves meet) and
  // across two corners: in the photo, on the line, past it. In px of a short edge of 1000.
  async function comparePlaces(name, { short = SRC_H } = {}) {
    await expect.poll(async () => (await backdoor("getArtboard"))?.settled ?? false).toBe(true);
    const { size, photo } = await backdoor("getLayout"); // in R
    const { info, at } = await readPixels(await saveTo(`${name}.png`));
    const k = info.width / size.w, px = short / 1000;
    const box = { x: photo.x * k, y: photo.y * k, w: photo.w * k, h: photo.h * k };
    expect(info.height / info.width).toBeCloseTo(size.h / size.w, 2);
    const places = [];
    for (const d of [-20, 12, 25, 38, 62]) {
      const [cx, cy, o] = [box.w * 0.6, box.h * 0.6, d * px];
      places.push([`top ${d}`, cx, -o], [`right ${d}`, box.w + o, cy], [`bottom ${d}`, cx, box.h + o], [`left ${d}`, -o, cy]);
      const r = (60 * px), e = (r + o) / Math.SQRT2;
      places.push([`top left ${d}`, r - e, r - e], [`bottom right ${d}`, box.w - r + e, box.h - r + e]);
    }
    let lined = 0;
    const apart = [];
    for (const [where, x, y] of places) {
      const [fx, fy] = [box.x + x, box.y + y];
      if (fx < 2 || fy < 2 || fx > info.width - 3 || fy > info.height - 3) continue;
      const [shown, saved] = [await onStage(x / box.w, y / box.h), at(fx, fy)];
      if (isNear(saved, GOLD)) lined++;
      if (!isNear(shown, saved, 14)) apart.push(`${where}: ${shown} on the stage, ${saved} in the file`);
    }
    expect(apart, name).toEqual([]);
    await clearToasts();
    return lined;
  }

  test("the file has the inner border the stage has: with a ratio, a turned photo, a hidden template, a camera", async () => {
    await wideStage(window); // the line is read by its px
    await openPlain();
    const pad = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
    await restyled(LINE, ({ board }) => { board.size = { ...board.size, pad, aspect: "4:5" }; });
    expect(await comparePlaces("inner-border-ratio")).toBe(18); // the line at three depths, in six places
    // The sides are the artboard's, as the margins are: they don't turn with the photo.
    await restyled({ ...LINE, innerBorderSides: ["top", "left"] }, ({ board, photo }) => {
      board.size = { ...board.size, aspect: null };
      photo.geometry = { ...photo.geometry, orient: { q: 1, flop: false } };
    });
    expect((await state()).photo.style.innerBorderSides).toEqual(["top", "left"]);
    expect(await comparePlaces("inner-border-turned")).toBe(9); // the top, the left, their corner

    await openPlain();
    await backdoor("applyFramePreset", "bar-inner-gold");
    await toPhoto();
    await expect.poll(borderWidths).toEqual([0, 0, 18, 0]);
    await restyled({ ...LINE, innerBorderSides: ["bottom"] }, ({ board }) => { board.children.find(({ type }) => type === "instance").visible = false; });
    expect(await comparePlaces("inner-border-hidden")).toBeGreaterThanOrEqual(3);

    await openPlain();
    await backdoor("applyFramePreset", "camera-screen-stack");
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("stack");
    await restyled(LINE);
    expect(await comparePlaces("inner-border-camera")).toBe(18);
    // On the camera's screen the photo has none, and no panel: there are no controls for it.
    await backdoor("applyFramePreset", "camera-screen");
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("screen");
    await backdoor("selectLayers", ["photo"]);
    await expect.poll(async () => (await state()).selectedIds).toEqual(["photo"]);
    expect((await state()).panel).toBeNull();
    await expect(window.locator("[data-frame-photo-style]")).toHaveCount(0);
  });

  test("Split cuts the inner border with the artboard", async () => {
    await openPlain();
    await restyled(LINE, ({ board }) => { board.size = { ...board.size, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } }; });
    const whole = await readPixels(await saveTo("inner-border-whole.png"));
    await openTool(window, "split");
    await expect.poll(async () => (await backdoor("getSplitState")).windows, { timeout: 10_000 }).toBeTruthy();
    const { windows } = await backdoor("getSplitState");
    expect(windows.length).toBeGreaterThan(1);
    const dir = fs.mkdtempSync(path.join(tmp, "split-"));
    const files = await backdoor("exportSplit", dir, false);
    expect(files).toHaveLength(windows.length);
    let lined = 0;
    for (const [i, { left, top, width, height }] of windows.entries()) {
      const panel = await readPixels(files[i].path);
      expect(panel.info).toMatchObject({ width, height });
      for (const x of [3, Math.round(width / 2), width - 4]) {
        // Down the middle of the line over the photo, where this panel has it.
        const y = 75 - top;
        if (y < 0 || y >= height) continue;
        expect(isNear(panel.at(x, y), whole.at(left + x, 75), 14), `panel ${i + 1} at ${x}`).toBe(true);
        if (isNear(panel.at(x, y), GOLD, 14)) lined++;
      }
    }
    expect(lined).toBeGreaterThan(0);
  });

  // ── The background's colour picker ─────────────────────────────────────────

  const bgSwatch = () => window.locator("[data-frame-canvas]").getByTitle("Edit color", { exact: true });
  const bgPicker = () => window.getByTestId("color-picker-popover");
  const bgNow = async () => (await state()).board.fill;
  // The mouse pressed on an element and taken through `points`, [x, y] of its box each, the
  // background read at each; it is still down.
  async function dragOver(target, points) {
    const box = await target.boundingBox();
    const seen = [];
    for (const [i, [x, y]] of points.entries()) {
      await window.mouse.move(box.x + box.width * x, box.y + box.height * y);
      if (i === 0) await window.mouse.down();
      seen.push(JSON.stringify(await bgNow()));
    }
    return seen;
  }
  // The square of the picker, over its hue strip: 208 × 200, 12 px above it.
  const square = () => bgPicker().locator(".cursor-crosshair");
  // The swatch's own colour, at its middle, and its ring's, at its four sides.
  async function swatchPixels() {
    const { info, at } = await readPixels(await captureElement(app, window, bgSwatch()));
    const mid = info.width / 2;
    return { middle: at(mid, mid), ring: [at(mid, 0), at(info.width - 1, mid), at(mid, info.height - 1), at(0, mid)] };
  }

  test("a colour dragged for in the background's picker is one step, and undo gives back the blur there was", async () => {
    await openPlain();
    await window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await bgNow())?.mode).toBe("blur");
    const [before, blurred] = [await steps(), await state()];
    await bgSwatch().click();
    await expect(bgPicker()).toBeVisible();
    await expect(window.getByTestId("color-picker-opacity-slider")).toHaveCount(0); // a colour is opaque

    const seen = await dragOver(square(), [[0.2, 0.8], [0.4, 0.6], [0.7, 0.3], [0.9, 0.05], [1.2, -0.2]]);
    expect(new Set(seen).size, "each move shows").toBe(5);
    const { kind, color } = await bgNow();
    expect([kind, color]).toEqual(["solid", "#ff0000"]);
    await expect.poll(async () => isNear(await onStage(0.5, -0.06), [255, 0, 0])).toBe(true); // the photo's shadow reaches here
    expect(await steps(), "none of them a step").toBe(before);
    await window.mouse.up();
    await expect.poll(steps).toBe(before + 1);

    // A swatch, a hex and closing the picker: a step, a step and none.
    await bgPicker().getByTitle("#f55b5b", { exact: true }).click();
    await expect.poll(steps).toBe(before + 2);
    const hex = bgPicker().locator("input[maxlength='6']");
    await hex.fill("2458c8");
    await hex.press("Enter");
    await expect.poll(steps).toBe(before + 3);
    await window.keyboard.press("Escape");
    await expect(bgPicker()).toHaveCount(0);
    expect([(await bgNow()).color, await steps()]).toEqual(["#2458c8", before + 3]);

    // The swatch shows it, with a ring of many colours around it.
    await expect.poll(async () => isNear((await swatchPixels()).middle, [36, 88, 200])).toBe(true);
    const { ring } = await swatchPixels();
    for (const px of ring) expect(isNear(px, [36, 88, 200], 40), `the ring at ${px}`).toBe(false);
    expect(new Set(ring.map(String)).size).toBe(4);

    for (let i = 0; i < 3; i++) await backdoor("undo");
    await expect.poll(async () => (await bgNow())?.mode).toBe("blur");
    const { board: { fill: canvasBg, size: { pad: canvasPad } }, photo: { style: canvasPhoto } } = await state();
    expect({ canvasBg, canvasPad, canvasPhoto }).toEqual({ canvasBg: blurred.board.fill, canvasPad: blurred.board.size.pad, canvasPhoto: blurred.photo.style });
  });

  test("a colour still dragged for is a step when the picker is closed, or before an undo", async () => {
    await openPlain();
    await setMargin("Top", 10);
    const [before, plain] = [await steps(), await bgNow()];
    await bgSwatch().click();
    await dragOver(square(), [[0.5, 0.5], [0.95, 0.1]]);
    await window.keyboard.press("Escape");
    await expect(bgPicker()).toHaveCount(0);
    await expect.poll(steps).toBe(before + 1);
    await window.mouse.up();
    const closed = await bgNow();
    expect(closed).not.toEqual(plain);

    await bgSwatch().click();
    await dragOver(square(), [[0.3, 0.3], [0.5, 0.2]]);
    expect(await bgNow()).not.toEqual(closed);
    await backdoor("undo"); // of the drag so far, and not of the step before it
    expect(await bgNow()).toEqual(closed);
    await window.mouse.up();
    await window.keyboard.press("Escape");
    await backdoor("undo");
    expect(await bgNow()).toEqual(plain);
  });

  test("a gradient background: each drag of a stop, its colour, its opacity or the angle is one step", async () => {
    await openPlain();
    await setMargin("Top", 10);
    await bgSwatch().click();
    const first = await steps();
    await bgPicker().getByRole("button", { name: "Linear", exact: true }).click();
    await expect.poll(steps).toBe(first + 1);
    const stop = (n) => bgPicker().getByLabel(`Gradient stop ${n}`, { exact: true });
    const history = [JSON.stringify(await bgNow())];
    // One thing done with the picker: live at each move, one step once let go of.
    async function one(what, act) {
      const before = await steps();
      const seen = await act();
      if (seen) {
        expect(new Set(seen).size, `${what}: live`).toBeGreaterThan(2);
        expect(await steps(), `${what}: no step on its way`).toBe(before);
        await window.mouse.up();
      }
      await expect.poll(steps, { message: what }).toBe(before + 1);
      history.push(JSON.stringify(await bgNow()));
      expect(history.at(-1), what).not.toBe(history.at(-2));
    }
    const across = (y, ...xs) => xs.map((x) => [x, y]);
    await one("the angle", () => dragOver(bgPicker().locator("input[type='range']"), across(0.5, 0.5, 0.4, 0.3, 0.2)));
    await one("a stop's colour", () => dragOver(square(), [[0.3, 0.3], [0.5, 0.2], [0.8, 0.1]]));
    await one("its hue", () => dragOver(window.getByTestId("color-picker-hue-slider"), across(0.5, 0.2, 0.4, 0.6)));
    await one("its opacity", () => dragOver(window.getByTestId("color-picker-opacity-slider"), across(0.5, 0.9, 0.7, 0.5)));
    await one("a stop added", async () => {
      const bar = await stop(1).locator("..").boundingBox();
      await window.mouse.click(bar.x + bar.width * 0.5, bar.y + bar.height / 2);
    });
    expect((await bgNow()).gradient.stops).toHaveLength(3);
    await one("the stop moved", () => dragOver(stop(2), across(0.5, 0.5, 2, 3.5, 4.5)));
    await one("the stop's place typed in", async () => {
      const place = bgPicker().getByRole("spinbutton").first();
      await place.fill("40");
      await place.press("Enter");
    });
    expect((await bgNow()).gradient.stops[1].pos).toBeCloseTo(0.4, 5);
    await one("the stops the other way round", () => bgPicker().getByTitle("Reverse stops", { exact: true }).click());
    await one("a stop taken away", () => bgPicker().getByTitle("Remove stop (Delete)", { exact: true }).click());

    // A press on a stop only chooses it.
    const last = await steps();
    await stop(1).click();
    await bgSwatch().click();
    await expect(bgPicker()).toHaveCount(0);
    expect(await steps()).toBe(last);

    // Undo goes back over them one by one.
    for (const was of history.slice(0, -1).reverse()) {
      await backdoor("undo");
      expect(JSON.stringify(await bgNow())).toBe(was);
    }
  });
});
