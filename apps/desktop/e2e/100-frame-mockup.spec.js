// The camera-mockup frame: the photo played back on a camera's display
// (frame-mockups/). Picking the template gives the photo its own camera (by
// EXIF) or the generic one, black bars on the rest of the display; the camera,
// the fit, the way it is held and the reflection change in the panel; the
// export has the photo on the display. The fixture has a blue top half and an
// orange bottom half, so the photo, the bars and the camera around them can be
// told apart in the saved file.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openEditorOn, openTool, pickTool } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { mockupOf, laidOnPhoto } = require("./helpers/document");

const SRC_W = 1600, SRC_H = 1000;
const BLUE = [40, 90, 200], ORANGE = [210, 120, 30];
// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const FIX = path.join(__dirname, "fixtures", "frame-mockup-1600.jpg");
const FIX_TALL = path.join(__dirname, "fixtures", "frame-mockup-tall.jpg");
const FIX_PHONE = path.join(__dirname, "fixtures", "frame-mockup-phone.jpg");
const FIX_GR = path.join(__dirname, "fixtures", "frame-mockup-gr.jpg");
const FIX_BIG = path.join(__dirname, "fixtures", "frame-mockup-big.jpg");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-mockup-"));
const SHOTS = path.join(__dirname, "..", "test-results", "frame-mockup");

async function makeFixture(file, w, h) {
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const c = y < h / 2 ? BLUE : ORANGE;
      raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2];
    }
  }
  await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toFile(file);
}

async function readPixels(file) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => {
    const i = (Math.round(y) * info.width + Math.round(x)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { info, at };
}
const near = (c, ref, tol = 40) => c.every((v, i) => Math.abs(v - ref[i]) <= tol);
const dark = (c) => Math.max(...c) < 40;

test.describe("Camera mockup frame", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    await makeFixture(FIX, SRC_W, SRC_H);
    await makeFixture(FIX_TALL, SRC_H, SRC_W);
    fs.mkdirSync(SHOTS, { recursive: true });
    ({ app, window, userDataDir } = await launchApp({ testName: "frame-mockup" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await openTool(window, "frame");
    await expect(window.locator("[data-frame-templates]")).toBeVisible();
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const f of [FIX, FIX_TALL, FIX_PHONE, FIX_GR, FIX_BIG]) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
  });

  const state = () => window.evaluate(() => window.__afterframeTest.getState());
  // The canvas fields are the state as set; the rectangles are the view as last
  // drawn, at times a render behind them: the state once the view shows `check` of
  // the output and the photo in it, both where they are drawn.
  const viewWhere = async (check) => {
    await expect.poll(async () => {
      const s = await state();
      return !!(s.stageRect && s.outputContentRect && check(s.stageRect, s.outputContentRect));
    }).toBe(true);
    return state();
  };
  const saveTo = async (name) => {
    const p = path.join(tmp, name);
    await window.evaluate(async (x) => { await window.__afterframeTest.saveAs(x); }, p);
    expect(fs.existsSync(p)).toBe(true);
    return p;
  };
  const clearToasts = async () => {
    const toasts = window.getByTestId("toast-card");
    for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
      await toasts.first().getByRole("button", { name: "Dismiss" }).click();
    }
  };
  // Where the photo is in the saved file, from where the preview has it.
  const photoInExport = (s, info) => {
    const o = s.outputRect, c = s.outputContentRect;
    const fx = (x) => ((x - o.x) / o.width) * info.width;
    const fy = (y) => ((y - o.y) / o.height) * info.height;
    return { x0: fx(c.x), y0: fy(c.y), x1: fx(c.x + c.width), y1: fy(c.y + c.height) };
  };
  const mockupCanvas = (id) => window.locator(`[data-frame-mockup="${id}"][data-mockup-ready="true"]`);

  test("the template plays the photo back on the generic camera, filling its display, in the preview and the export", async () => {
    // Its thumbnail renders, camera included.
    await expect(window.locator('[data-frame-template="camera-screen"] img')).toBeVisible({ timeout: 15_000 });
    await window.locator('[data-frame-template="camera-screen"] button').first().click();
    // No camera in the photo's EXIF: the generic landscape one.
    await expect.poll(async () => mockupOf(await state())).toEqual({
      id: "hasselblad-907x", fit: "fill", rotation: "auto", layout: "screen", reflection: false, exposure: 0, radius: 0,
    });
    // No camera in the photo's EXIF: the panel says so.
    await expect(window.locator("[data-frame-mockup-missing]")).toHaveText("Camera not recognised");
    await expect(mockupCanvas("hasselblad-907x")).toBeVisible();
    await expect(window.locator("[data-frame-mockup-controls]")).toBeVisible();
    // The display has its own corners: the photo has no panel.
    await window.evaluate(() => window.__afterframeTest.selectLayers(["photo"]));
    await expect.poll(async () => { const { selectedIds, panel } = await state(); return [selectedIds, panel]; }).toEqual([["photo"], null]);
    await expect(window.locator("[data-frame-photo-style]")).toHaveCount(0);
    await openTool(window, "frame");
    await window.screenshot({ path: path.join(SHOTS, "generic.png") });

    const s = await state();
    // The camera is margin around the photo, on every side.
    const o = s.outputRect, c = s.outputContentRect;
    expect(c.x).toBeGreaterThan(o.x);
    expect(c.y).toBeGreaterThan(o.y);
    expect(c.x + c.width).toBeLessThan(o.x + o.width);
    expect(c.y + c.height).toBeLessThan(o.y + o.height);
    const out = await saveTo("generic.jpg");
    const { info, at } = await readPixels(out);
    const p = photoInExport(s, info);
    const cx = (p.x0 + p.x1) / 2, w = p.x1 - p.x0, h = p.y1 - p.y0;
    // A 16:10 photo filling a 4:3 display: photo to its top and bottom…
    expect(near(at(cx, p.y0 + h * 0.03), BLUE)).toBe(true);
    expect(near(at(cx, p.y1 - h * 0.03), ORANGE)).toBe(true);
    // …and its sides under the camera.
    expect(near(at(p.x0 + w * 0.02, p.y0 + h * 0.25), BLUE)).toBe(false);
    // Far out from the photo: the frame's light background.
    expect(Math.min(...at(4, 4))).toBeGreaterThan(220);
  });

  test("another camera, held upright, with a reflection", async () => {
    await clearToasts();
    await window.locator("[data-frame-mockup-camera]").selectOption("sony-a7-iv");
    await expect.poll(async () => mockupOf(await state())?.id).toBe("sony-a7-iv");
    await expect(mockupCanvas("sony-a7-iv")).toBeVisible();
    const level = (await state()).outputRect;
    expect(level.width).toBeGreaterThan(level.height);

    await window.locator("[data-frame-mockup-controls] button", { hasText: "Upright" }).click();
    await expect.poll(async () => mockupOf(await state())?.rotation).toBe(-90);
    const upright = (await state()).outputRect;
    expect(upright.height).toBeGreaterThan(upright.width);

    await window.locator("[data-frame-mockup-reflection] [role=switch]").click();
    await expect.poll(async () => mockupOf(await state())?.reflection).toBe(true);
    await window.screenshot({ path: path.join(SHOTS, "upright-reflection.png") });
  });

  test("the camera's exposure lightens the camera alone, in one undo step", async () => {
    await clearToasts();
    const mean = async (file) => {
      const { channels } = await sharp(file).stats();
      return (channels[0].mean + channels[1].mean + channels[2].mean) / 3;
    };
    const before = await state();
    const plain = await mean(await saveTo("exposure-0.jpg"));
    // A drag to +60, released.
    await window.getByTestId("frame-mockup-exposure").evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "60");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect.poll(async () => mockupOf(await state())?.exposure).toBe(60);
    const after = await state();
    // Nothing moves: the same canvas, the same layers.
    expect(after.outputRect).toEqual(before.outputRect);
    expect(after.leaves.map((l) => l.id)).toEqual(before.leaves.map((l) => l.id));
    expect(await mean(await saveTo("exposure-60.jpg"))).toBeGreaterThan(plain + 2);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => mockupOf(await state())?.exposure).toBe(0);
  });

  test("the display's corners round the photo on it, in one undo step, moving nothing", async () => {
    await clearToasts();
    const before = await state();
    await window.getByTestId("frame-mockup-radius").evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "60");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect.poll(async () => mockupOf(await state())?.radius).toBe(60);
    expect((await state()).outputRect).toEqual(before.outputRect);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => mockupOf(await state())?.radius).toBe(0);
  });

  test("a canvas ratio widens the margins around the camera", async () => {
    await clearToasts();
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "3:4" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("3:4");
    const out = await saveTo("ratio.jpg");
    const { info } = await readPixels(out);
    expect(info.width / info.height).toBeCloseTo(3 / 4, 2);
    // A big photo is drawn at the camera picture's resolution, not blown up around it.
    expect(Math.max(info.width, info.height)).toBeLessThan(4000);
  });

  test("the stack puts the camera above the photo, the photo on its display too", async () => {
    await clearToasts();
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen-stack"));
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("stack");
    await expect(mockupCanvas("hasselblad-907x")).toBeVisible();
    // The photo is drawn as usual, with its corner and shadow sliders.
    await expect(window.locator("[data-frame-photo]")).toBeVisible();
    await openTool(window, "photo");
    await expect(window.locator("[data-frame-photo-style]")).toHaveCount(1);
    await openTool(window, "frame");
    // The camera takes the upper part.
    const s = await viewWhere((o, c) => c.y - o.y > o.height * 0.3);
    const out = await saveTo("stack.jpg");
    const { info, at } = await readPixels(out);
    const p = photoInExport(s, info);
    const cx = (p.x0 + p.x1) / 2, h = p.y1 - p.y0;
    expect(near(at(cx, p.y0 + h * 0.25), BLUE)).toBe(true);
    expect(near(at(cx, p.y1 - h * 0.25), ORANGE)).toBe(true);
    await window.screenshot({ path: path.join(SHOTS, "stack.png") });
  });

  test("the templates without text: the camera alone, even margins", async () => {
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen-plain"));
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("screen");
    let s = await state();
    expect(s.leaves.filter((l) => l.kind !== "attached")).toEqual([]);
    expect(s.board.size.pad.top).toBeCloseTo(s.board.size.pad.bottom);
    expect(s.board.size.pad.left).toBeCloseTo(s.board.size.pad.bottom);
    // The photo's own shape (an earlier test set 3:4, which a template keeps).
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "Photo" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe(null);
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen-stack-plain"));
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("stack");
    // No border: the photo meets the canvas's sides and bottom, square-cornered.
    const meets = (a, b) => Math.abs(a - b) < 0.5;
    s = await viewWhere((o, c) => meets(c.x, o.x) && meets(c.x + c.width, o.x + o.width)
      && meets(c.y + c.height, o.y + o.height));
    expect(s.leaves.filter((l) => l.kind !== "attached")).toEqual([]);
    expect(s.photo.style).toBe(null);
  });

  test("another template takes the camera away", async () => {
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => mockupOf(await state())).toBe(null);
    await expect(window.locator("[data-frame-mockup]")).toHaveCount(0);
    await expect(window.locator("[data-frame-mockup-controls]")).toHaveCount(0);
  });

  test("a portrait photo gets the camera held upright", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX_TALL);
    await waitForEditor(window, { preview: true });
    await openTool(window, "frame");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
    await expect.poll(async () => mockupOf(await state())?.id).toBe("leica-m11-p");
    await expect(mockupCanvas("leica-m11-p")).toBeVisible();
    const s = await state();
    expect(mockupOf(s).rotation).toBe("auto");
    expect(s.outputRect.height).toBeGreaterThan(s.outputRect.width);
    await expect(window.locator("[data-frame-mockup-controls] button", { hasText: "Upright" })).toHaveAttribute("aria-pressed", "true");
    await window.screenshot({ path: path.join(SHOTS, "portrait.png") });
  });

  test("a photo gets its own camera by EXIF, the signature under it", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon R6 Mark II, 2400×1600
    await openEditorOn(window, row, "frame");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r6-ii");
    await expect(mockupCanvas("canon-eos-r6-ii")).toBeVisible();
    const s = await state();
    const signatureIn = ({ leaves }) => leaves.find((l) => l.kind !== "attached" && l.text === "Canon EOS R6 Mark II");
    expect(signatureIn(s)).toBeTruthy();
    // In fractions of the photo: the signature is below the photo, under the camera's body.
    const sig = await laidOnPhoto(window, signatureIn(s).id);
    expect(sig.y).toBeGreaterThan(1.05);
    await window.screenshot({ path: path.join(SHOTS, "canon.png") });

    // Its own camera: no note in the panel.
    await expect(window.locator("[data-frame-mockup-missing]")).toHaveCount(0);

    // A camera chosen by hand lays the frame out again around it.
    await window.locator("[data-frame-mockup-camera]").selectOption("canon-eos-r1");
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r1");
    const after = await laidOnPhoto(window, signatureIn(await state()).id);
    expect(after.y).not.toBeCloseTo(sig.y, 3);
    // Another maker's camera: the signature leaves the device's name out.
    await window.locator("[data-frame-mockup-camera]").selectOption("fujifilm-x100vi");
    await expect.poll(async () => mockupOf(await state())?.id).toBe("fujifilm-x100vi");
    const texts = (await state()).leaves.filter((l) => l.kind !== "attached").map((l) => l.text);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.some((t) => /Canon/.test(t))).toBe(false);
  });

  // A frame is laid out around the photo as it is cropped: a camera's frame, then a
  // narrow strip of the photo on its display, then another camera, leave the signature
  // under the camera. Its margins are in the camera's units: a photo wider than the
  // camera's display fills it by its height, so on this crop the camera, and they, are
  // as they were.
  test("a camera's frame, the photo then cropped to 3:1, and then another camera keep the signature off the photo and on the artboard", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon R6 Mark II, 2400×1600
    await openEditorOn(window, row, "frame");

    // Each element in fractions of the artboard: on it, and clear of the photo.
    const expectClear = async (label) => {
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      const s = await state();
      const o = s.outputRect, c = s.outputContentRect;
      const photo = { x: (c.x - o.x) / o.width, y: (c.y - o.y) / o.height, w: c.width / o.width, h: c.height / o.height };
      const elements = s.artboardLayers.filter(({ kind }) => kind === "element");
      expect(elements.length, label).toBeGreaterThan(0);
      const EPS = 0.002;
      for (const { id, box: b } of elements) {
        const said = `${label}: ${id} at ${JSON.stringify(b)}, the photo at ${JSON.stringify(photo)}`;
        expect(b.x >= -EPS && b.y >= -EPS && b.x + b.w <= 1 + EPS && b.y + b.h <= 1 + EPS, said).toBe(true);
        const apart = b.x + b.w <= photo.x + EPS || b.x >= photo.x + photo.w - EPS || b.y + b.h <= photo.y + EPS || b.y >= photo.y + photo.h - EPS;
        expect(apart, said).toBe(true);
      }
    };
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r6-ii");
    await expect(mockupCanvas("canon-eos-r6-ii")).toBeVisible();
    await expectClear("its own camera");
    const { board: { size: { pad: uncropped } } } = await state();

    await pickTool(window, "crop");
    await window.evaluate(() => window.__afterframeTest.setAspect("free"));
    await window.evaluate(() => window.__afterframeTest.waitForRender());
    // Half the height off the top: 3:2 to 3:1. The box keeps its middle on the stage and
    // its edge goes to where the pointer is, not by as much as it moved: the handle's
    // middle is 12 px inside the edge, which on a small window was 3.45:1. A quarter of
    // the box above its middle leaves half of it, in any window.
    const handle = window.locator('[data-crop-handle="n"]');
    const at = await handle.boundingBox();
    const box = await handle.locator("..").boundingBox();
    const from = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    await window.mouse.move(from.x, from.y);
    await window.mouse.down();
    await window.mouse.move(from.x, box.y + box.height / 4, { steps: 12 });
    await window.mouse.up();
    // About 3:1, as far as a pointer on the handle goes.
    await expect.poll(async () => {
      const { photo: { geometry: { crop } } } = await state();
      return Math.abs(Math.log((crop.w * 2400) / (crop.h * 1600) / 3));
    }).toBeLessThan(0.12);
    await window.getByTestId("crop-done").click();
    // Crop from the frame's panel lets go of the frame, and Done leaves nothing selected.
    await expect.poll(async () => (await state()).panel).toBeNull();
    await openTool(window, "frame");
    await expect(mockupCanvas("canon-eos-r6-ii")).toBeVisible();
    await expectClear("cropped to 3:1");
    // Its short side is what the camera goes by, as before the crop: the margins in R too.
    expect((await state()).board.size.pad).toEqual(uncropped);

    await window.locator("[data-frame-mockup-camera]").selectOption("canon-eos-r1");
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r1");
    await expect(mockupCanvas("canon-eos-r1")).toBeVisible();
    await expectClear("another camera");
  });
  // The Canon photo again. The signature is dark ink on the template's
  // off-white; on a black background it turns light, and stays light when
  // another camera, the way it is held or a ratio lays the frame out again
  // (which builds the template's layers anew, in its own dark ink).
  test("on a black background the signature turns light, and stays light when the frame is laid out again", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
      .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon R6 Mark II
    await openEditorOn(window, row, "frame");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r6-ii");
    const model = async () => (await state()).leaves.find((l) => l.kind !== "attached" && l.text === "Canon EOS R6 Mark II")?.fillColor;
    await expect.poll(model).toBe("#1a1a1a");

    await window.locator('[data-bg-color="#000000"]').click();
    await expect.poll(async () => (await state()).board.fill?.color).toBe("#000000");
    await expect.poll(model).toBe("#f4f4f4");

    await window.locator("[data-frame-mockup-camera]").selectOption("canon-eos-r1");
    await expect.poll(async () => mockupOf(await state())?.id).toBe("canon-eos-r1");
    await expect.poll(model).toBe("#f4f4f4");
    await window.screenshot({ path: path.join(SHOTS, "black-other-camera.png") });

    await window.locator("[data-frame-mockup-controls]").getByRole("button", { name: "Upright" }).click();
    await expect.poll(async () => mockupOf(await state())?.rotation).toBe(-90);
    await expect.poll(model).toBe("#f4f4f4");

    await window.locator("[data-frame-aspect]").getByRole("button", { name: "4:5" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("4:5");
    await expect.poll(model).toBe("#f4f4f4");
    // The background stays the user's black throughout.
    expect((await state()).board.fill?.color).toBe("#000000");

    // The same for a template without a camera.
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(model).toBe("#1a1a1a");
    await window.locator('[data-bg-color="#000000"]').click();
    await expect.poll(model).toBe("#f4f4f4");
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
    await expect.poll(model).toBe("#f4f4f4");
  });
  // Still on the Canon photo: its EXIF gives the template text.
  test("a ratio laid over a template keeps its text on the canvas", async () => {
    await clearToasts();
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-story"));
    await expect.poll(async () => (await state()).board.size.aspect).toBe("9:16");
    const presetIds = async () => (await state()).leaves.filter((l) => l.kind !== "attached").map((l) => l.id);
    const placesOf = async () => {
      const ids = new Set(await presetIds());
      return (await state()).displayLayers.filter((d) => ids.has(d.id)).map((d) => `${d.id} ${d.x} ${d.y}`).join();
    };
    const before = await presetIds();
    expect(before.length).toBeGreaterThan(0);
    const placedBefore = await placesOf();
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
    // Laid out again on the square canvas, the same elements of the template: every
    // one of them on it.
    await expect.poll(placesOf).not.toBe(placedBefore);
    await window.evaluate(() => window.__afterframeTest.waitForRender());
    expect(await presetIds()).toEqual(before);
    const s = await state();
    const ids = new Set(await presetIds());
    for (const l of s.displayLayers.filter((d) => ids.has(d.id))) {
      expect(l.y).toBeGreaterThan(0);
      expect(l.y).toBeLessThan(1);
    }
    await window.screenshot({ path: path.join(SHOTS, "ratio-relayout.png") });
  });

  // A phone's photo: no camera of its own here, so the generic one, a note
  // in the panel, and no "iPhone" under a Leica.
  test("a phone's photo gets the generic camera, a note, and no device name", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await sharp({ create: { width: 1000, height: 1500, channels: 3, background: { r: BLUE[0], g: BLUE[1], b: BLUE[2] } } })
      .withExif({ IFD0: { Make: "Apple", Model: "iPhone XS Max" } }).jpeg({ quality: 92 }).toFile(FIX_PHONE);
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), FIX_PHONE);
    await expect.poll(
      () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), FIX_PHONE),
      { timeout: 20_000 },
    ).toBeTruthy();
    const detail = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), FIX_PHONE);
    await openEditorOn(window, detail, "frame");
    await expect.poll(async () => {
      await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
      return mockupOf(await state())?.id;
    }, { timeout: 30_000 }).toBe("leica-m11-p");
    await expect(window.locator("[data-frame-mockup-missing]")).toHaveText("No camera picture for iPhone XS Max");
    expect((await state()).leaves.some((l) => /iPhone/.test(l.text || ""))).toBe(false);
  });

  // The first GR (2013) has PENTAX in its Make, the company's name then: it is
  // still a Ricoh, so it gets a GR, its name under it, not a Pentax SLR.
  test("a first GR, Pentax in its Make, gets a Ricoh GR", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await sharp({ create: { width: 1500, height: 1000, channels: 3, background: { r: BLUE[0], g: BLUE[1], b: BLUE[2] } } })
      .withExif({ IFD0: { Make: "PENTAX RICOH IMAGING", Model: "GR" } }).jpeg({ quality: 92 }).toFile(FIX_GR);
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), FIX_GR);
    await expect.poll(
      () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), FIX_GR),
      { timeout: 20_000 },
    ).toBeTruthy();
    const detail = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), FIX_GR);
    await openEditorOn(window, detail, "frame");
    await expect.poll(async () => {
      await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
      return mockupOf(await state())?.id;
    }, { timeout: 30_000 }).toMatch(/^ricoh-gr-/);
    const texts = (await state()).leaves.filter((l) => l.kind !== "attached").map((l) => l.text || "");
    expect(texts.some((t) => /\bGR\b/.test(t))).toBe(true);
    await window.screenshot({ path: path.join(SHOTS, "ricoh-gr.png") });
  });

  // A big photo's export is drawn smaller, at the camera picture's resolution:
  // the photo's corners and shadow get smaller with it, so they keep the size
  // the preview shows relative to the photo.
  test("in a stack a big photo's corners and shadow are exported at the size the preview shows", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    const BIG_W = 6000, BIG_H = 4000;
    await sharp({ create: { width: BIG_W, height: BIG_H, channels: 3, background: { r: BLUE[0], g: BLUE[1], b: BLUE[2] } } })
      .jpeg({ quality: 92 }).toFile(FIX_BIG);
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX_BIG);
    await waitForEditor(window, { preview: true });
    await openTool(window, "none");
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen-stack"));
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("stack");
    await expect(mockupCanvas("hasselblad-907x")).toBeVisible();
    // In the photo's panel, and out of it: the picture is taken with nothing selected.
    const slide = async (name, value) => {
      await openTool(window, "photo");
      await clearToasts(); // over the panel's lower controls
      const input = window.getByTestId(`frame-photo-${name}`);
      await input.fill(String(value));
      await input.dispatchEvent("pointerup");
      await expect.poll(async () => (await state()).photo.style?.[name]).toBe(value);
      await openTool(window, "none");
    };
    // Both pictures of the composition, the photo's rectangle in each and its
    // short side: what the corners and the shadow are fractions of.
    const s0 = await viewWhere((o, c) => c.y - o.y > o.height * 0.3);
    const measured = (px) => {
      const p = photoInExport(s0, px.info);
      return { ...px, ...p, short: Math.min(p.x1 - p.x0, p.y1 - p.y0) };
    };
    const preview = async () => {
      await clearToasts();
      return measured(await readPixels(await captureElement(app, window, mockupCanvas("hasselblad-907x"))));
    };
    const exported = async (name) => measured(await readPixels(await saveTo(name)));
    const BG = [0xf4, 0xf3, 0xef]; // the template's background

    // 100: a radius of 10% of the short side, so on the diagonal the corner is
    // cut 2.9% of it in from the photo's edges.
    await slide("radius", 100);
    const onDiagonal = (m, t) => m.at(m.x0 + t * m.short, m.y0 + t * m.short);
    await expect.poll(async () => near(onDiagonal(await preview(), 0.018), BG, 6)).toBe(true);
    const shown = await preview();
    const round = await exported("stack-big-round.png");
    // Drawn smaller than the photo, or this would prove nothing.
    expect((round.x1 - round.x0) / BIG_W).toBeLessThan(0.5);
    for (const m of [shown, round]) {
      expect(near(m.at(m.x0 + 2, m.y0 + 2), BG, 6)).toBe(true);
      expect(near(onDiagonal(m, 0.018), BG, 6)).toBe(true);
      expect(near(onDiagonal(m, 0.05), BLUE)).toBe(true);
    }

    // The shadow below the photo: how far out it is down to half of what it is
    // at the photo's edge, in short sides.
    await slide("shadow", 100);
    const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
    const dark = (m, t) => lum(m.at(4, m.info.height - 5)) - lum(m.at(m.x0 + (m.x1 - m.x0) * 0.2, m.y1 + t * m.short));
    const shadowWidth = (m) => {
      const edge = dark(m, 0.008);
      expect(edge).toBeGreaterThan(40);
      let t = 0.008;
      while (dark(m, t) > edge / 2) t += 0.0005;
      return t;
    };
    await expect.poll(async () => dark(await preview(), 0.008)).toBeGreaterThan(40);
    const want = shadowWidth(await preview());
    const got = shadowWidth(await exported("stack-big-shadow.png"));
    expect(Math.abs(got / want - 1)).toBeLessThan(0.25);
    await window.screenshot({ path: path.join(SHOTS, "stack-big.png") });
  });
});
