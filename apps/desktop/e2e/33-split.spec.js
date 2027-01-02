// Seamless split (docs/split-carousel-plan.md): defaults, what undo and
// "Edited" make of the default region, count/aspect commits, the UI export
// into the <stem>_split subfolder, pixel-exact
// seamlessness against the source, and registration into the version stack.
// Drives the real buttons of the panels; reads state through the
// __afterframeTest backdoor; asserts on the files with sharp.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, dismissToasts, pickTool } = require("./helpers/app");
const { putLayers } = require("./helpers/document");
const { stitch, meanDiff, windowOf, spanOf, writeStriped, registerPhoto } = require("./helpers/slices");

const W = 2400;
const H = 800;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-split-"));
const fixturePath = path.join(tmp, "pano-fixture.jpg");
const outDir = path.join(tmp, "pano-fixture_split");
const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const splitState = (window) => window.evaluate(() => window.__afterframeTest.getSplitState());

async function writeFixture() {
  // Smooth gradient plus a fine texture so a misplaced seam would show up in
  // the pixel comparison rather than hide inside a flat colour.
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = Math.floor((x / W) * 255);
      buf[i + 1] = Math.floor((y / H) * 255);
      buf[i + 2] = (x * 7 + y * 3) % 256;
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(fixturePath);
}

async function meanAbsDiff(a, b) {
  expect(a.length).toBe(b.length);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

test.describe("Seamless split", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    await writeFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "split" }));
    // Register the fixture as a catalog asset so the panels can join its
    // version stack (the editor itself opens by path).
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
    await expect.poll(
      () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
      { timeout: 10_000 },
    ).toBeTruthy();
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
    await pickTool(window, "split");
    await expect.poll(async () => (await splitState(window)).rect, { timeout: 10_000 }).toBeTruthy();
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test("defaults: 3:4 panels, automatic count, full-height region", async () => {
    const s = await splitState(window);
    expect(s.aspectKey).toBe("3:4");
    expect(s.isAutoCount).toBe(true);
    // floor(2400 / (800 × 0.75)) = 4 panels, which exactly covers the photo.
    expect(s.count).toBe(4);
    expect(s.rect.x).toBeCloseTo(0, 2);
    expect(s.rect.y).toBeCloseTo(0, 2);
    expect(s.rect.width).toBeCloseTo(1, 2);
    expect(s.rect.height).toBeCloseTo(1, 2);
    await expect(window.getByTestId("split-count")).toHaveText("4");
    await expect(window.getByTestId("split-panel-size")).toHaveText("600 × 800");
    await expect(window.getByTestId("split-overlay")).toBeVisible();
    await expect(window.getByTestId("split-output-dir")).toHaveAttribute("data-path", outDir);
    await expect(window.getByTestId("split-subfolder")).toBeChecked();
  });

  // The tool makes the default region itself, when it is first opened: it has
  // to be there again after an undo, and is not an edit of the photo.
  test.describe("the default region", () => {
    const state = () => window.evaluate(() => window.__afterframeTest.getState());
    const edited = () => window.getByText("Edited", { exact: true });
    const regionMade = () => expect.poll(async () => (await splitState(window)).rect, { timeout: 10_000 }).toBeTruthy();

    // The photo as it was opened, in Crop, with nothing to undo.
    const reopen = async () => {
      await window.evaluate(() => window.__afterframeTest.closeEditor());
      await expect.poll(() => window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
      await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
      await waitForEditor(window, { preview: true });
      expect((await state()).historyLength).toBe(1);
    };
    test.beforeEach(reopen);
    test.afterAll(async () => {
      await reopen();
      await pickTool(window, "split");
      await regionMade();
    });

    test("undoing a crop from Split keeps a region, and the crop can be redone", async () => {
      // The crop box starts as the whole photo and stays centred; its right
      // edge goes where the pointer is, so this leaves the photo's left half.
      const box = await window.locator("[data-editor-viewport='true']").boundingBox();
      const full = (await state()).cropRectRendered;
      const y = box.y + full.y + full.height / 2;
      await window.mouse.move(box.x + full.x + full.width - 12, y);
      await window.mouse.down();
      await window.mouse.move(box.x + full.x + full.width * 0.75, y, { steps: 12 });
      await window.mouse.up();
      await expect.poll(async () => (await state()).historyLength, { timeout: 5_000 }).toBe(2);
      const cropped = (await state()).cropRect;
      expect(Math.abs(cropped.width / full.width - 0.5)).toBeLessThan(0.02);
      await expect(edited()).toHaveCount(1);

      await pickTool(window, "split");
      await regionMade();
      await window.keyboard.press("ControlOrMeta+z");
      // "Edited" goes with the render that undoes the crop. The step it goes
      // back to is from before the region was made.
      await expect(edited()).toHaveCount(0);
      await regionMade();
      await expect(window.getByTestId("split-overlay")).toBeVisible();
      await expect(window.getByTestId("split-export")).toBeEnabled();
      let s = await state();
      expect(s.cropRect).toEqual(full);
      expect([s.historyIndex, s.historyLength]).toEqual([0, 2]);

      await window.keyboard.press("ControlOrMeta+Shift+z");
      await expect(edited()).toHaveCount(1);
      await regionMade();
      await expect(window.getByTestId("split-overlay")).toBeVisible();
      await expect(window.getByTestId("split-export")).toBeEnabled();
      s = await state();
      expect(s.cropRect).toEqual(cropped);
      expect([s.historyIndex, s.historyLength]).toEqual([1, 2]);
    });

    test("neither looking at a split nor how it is cut marks the photo Edited", async () => {
      await pickTool(window, "split");
      await regionMade();
      await expect(window.getByTestId("split-overlay")).toBeVisible();
      await expect(edited()).toHaveCount(0);
      await pickTool(window, "crop");
      await expect(window.getByTestId("split-overlay")).toHaveCount(0);
      await expect(edited()).toHaveCount(0);
      // Its settings are a step, but nothing of the picture, which is what Edited is about.
      await pickTool(window, "split");
      const { historyIndex } = await state();
      await window.getByRole("button", { name: "Fewer panels" }).click();
      await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
      await expect(edited()).toHaveCount(0);
    });

    // A click on a layer commits what there is to commit. That was the region
    // Split had just made: one more undo step, and no redo left.
    test("after a look at the split, clicking a text layer adds no undo step", async () => {
      const { id } = await window.evaluate(() => window.__afterframeTest.addTextLayer("Still here"));
      await expect.poll(async () => (await state()).historyLength).toBe(2);
      await window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
      await expect.poll(async () => (await state()).historyLength).toBe(3);
      await window.evaluate(() => window.__afterframeTest.undo());
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      expect((await state()).historyIndex).toBe(1);

      await pickTool(window, "split");
      await regionMade();
      await pickTool(window, "inspect");
      await window.evaluate(() => window.__afterframeTest.selectLayers([]));
      await expect.poll(async () => (await state()).selectedIds).toEqual([]);
      await window.locator(`[data-editor-layer-wrapper="${id}"]`).locator("div").first().click();
      await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
      const s = await state();
      expect([s.historyIndex, s.historyLength]).toEqual([1, 3]);
      await window.evaluate(() => window.__afterframeTest.redo());
      await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
    });

    // It zoomed Crop, which is not on screen, and moved the crop under the
    // region: a step, with the region somewhere else on the photo.
    test("the wheel over the split moves neither the crop nor the region", async () => {
      await window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
      await expect.poll(async () => (await state()).historyLength).toBe(2);
      await pickTool(window, "split");
      await regionMade();
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      const seen = async () => {
        const { photo: { geometry: { crop } }, imageZoom, historyIndex, historyLength } = await state();
        return { crop, imageZoom, historyIndex, historyLength, rect: (await splitState(window)).rect };
      };
      const before = await seen();

      await window.evaluate(() => {
        window.__wheels = 0;
        window.addEventListener("wheel", () => { window.__wheels += 1; }, { passive: true });
      });
      const box = await window.locator("[data-editor-viewport='true']").boundingBox();
      await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (const [dx, dy] of [[60, 0], [-20, 0], [0, 120], [0, -240]]) await window.mouse.wheel(dx, dy);
      await expect.poll(() => window.evaluate(() => window.__wheels), { timeout: 10_000 }).toBe(4);
      await window.waitForTimeout(400); // past the rest after which a pan is a step
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      expect(await seen()).toEqual(before);
    });
  });

  test("count stepper reshapes the region, keeps 3:4 panels, and is undoable", async () => {
    await window.getByRole("button", { name: "Fewer panels" }).click();
    await expect(window.getByTestId("split-count")).toHaveText("3");
    let s = await splitState(window);
    expect(s.isAutoCount).toBe(false);
    expect(s.rect.height).toBeCloseTo(1, 2);
    expect(s.rect.width).toBeCloseTo(0.75, 2);
    expect(s.rect.x).toBeCloseTo(0.125, 2);
    await expect(window.getByTestId("split-panel-size")).toHaveText("600 × 800");

    await window.evaluate(() => window.__afterframeTest.undo());
    await expect(window.getByTestId("split-count")).toHaveText("4");
    s = await splitState(window);
    expect(s.isAutoCount).toBe(true);
    await window.evaluate(() => window.__afterframeTest.redo());
    await expect(window.getByTestId("split-count")).toHaveText("3");
  });

  test("aspect preset changes the panel shape around the same centre", async () => {
    await window.getByRole("button", { name: "1:1" }).click();
    const s = await splitState(window);
    expect(s.aspectKey).toBe("1:1");
    expect(s.count).toBe(3);
    // 3 square panels at full height = 2400px wide = the whole photo.
    expect(s.rect.width).toBeCloseTo(1, 2);
    await expect(window.getByTestId("split-panel-size")).toHaveText("800 × 800");
    await window.getByRole("button", { name: "3:4" }).click();
    await expect(window.getByTestId("split-panel-size")).toHaveText("600 × 800");
  });

  test("custom W:H typed into the ratio inputs drives the panel shape", async () => {
    const inputs = [window.getByTestId("split-custom-width"), window.getByTestId("split-custom-height")];
    // Empty with one of the ratios on, and half typed no ratio yet.
    for (const input of inputs) await expect(input).toHaveValue("");
    await inputs[0].fill("2");
    expect((await splitState(window)).aspectKey).toBe("3:4");
    await inputs[1].fill("1");
    await window.getByTestId("split-custom-height").press("Enter");
    let s = await splitState(window);
    expect(s.aspectKey).toBe("custom");
    expect(s.custom).toEqual({ width: 2, height: 1 });
    // 3 panels of 2:1 at full height would be 4800px wide: the width wins, so
    // the region is the full 2400px and each panel is 800 × 400.
    await expect(window.getByTestId("split-panel-size")).toHaveText("800 × 400");
    await window.getByRole("button", { name: "3:4" }).click();
    s = await splitState(window);
    expect(s.aspectKey).toBe("3:4");
    expect(s.custom).toEqual({ width: 2, height: 1 }); // the edit keeps it
    for (const input of inputs) await expect(input).toHaveValue("");
    await expect(window.getByTestId("split-panel-size")).toHaveText("600 × 800");
  });

  test("Export writes N seamless panels into <stem>_split and registers them as versions", async () => {
    expect(fs.existsSync(outDir)).toBe(false);
    await window.getByTestId("split-export").click();
    const files = [1, 2, 3].map((i) => path.join(outDir, `pano-fixture_split_0${i}.jpg`));
    await expect.poll(() => files.every((file) => fs.existsSync(file)), { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => (await splitState(window)).exporting, { timeout: 30_000 }).toBe(false);
    expect(fs.readdirSync(outDir)).toHaveLength(3);

    // Region = centre 1800px at full height → three 600×800 panels.
    let totalWidth = 0;
    for (const file of files) {
      const m = await sharp(file).metadata();
      expect(m.height).toBe(H);
      expect(m.width / m.height).toBeCloseTo(3 / 4, 2);
      totalWidth += m.width;
    }
    expect(totalWidth).toBe(1800);

    // Seamless: each panel equals the matching slice of the source (JPEG noise
    // only), so concatenating them reproduces the region with no gap/overlap.
    let left = 300;
    for (const file of files) {
      const m = await sharp(file).metadata();
      const panel = await sharp(file).raw().toBuffer();
      const source = await sharp(fixturePath).extract({ left, top: 0, width: m.width, height: H }).raw().toBuffer();
      expect(await meanAbsDiff(panel, source)).toBeLessThan(6);
      left += m.width;
    }

    // Every panel joined the original's version stack.
    const origin = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), fixturePath);
    expect(origin?.resource_set_id).toBeTruthy();
    for (const file of files) {
      await expect.poll(
        () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.resource_set_id || null), file),
        { timeout: 10_000 },
      ).toBe(origin.resource_set_id);
    }
    const originAfter = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), fixturePath);
    expect((originAfter.version_siblings || []).length).toBeGreaterThanOrEqual(3);
  });

  test("without the subfolder option the panels land directly in the target folder", async () => {
    const flatDir = path.join(tmp, "flat");
    fs.mkdirSync(flatDir);
    await window.getByTestId("split-subfolder").uncheck();
    await expect(window.getByTestId("split-output-dir")).toHaveAttribute("data-path", tmp);
    const results = await window.evaluate((dir) => window.__afterframeTest.exportSplit(dir), flatDir);
    expect(results.map((r) => path.basename(r.path)).sort()).toEqual([
      "pano-fixture_split_01.jpg", "pano-fixture_split_02.jpg", "pano-fixture_split_03.jpg",
    ]);
    expect(fs.readdirSync(flatDir).sort()).toEqual([
      "pano-fixture_split_01.jpg", "pano-fixture_split_02.jpg", "pano-fixture_split_03.jpg",
    ]);
    await window.getByTestId("split-subfolder").check();
    await expect(window.getByTestId("split-output-dir")).toHaveAttribute("data-path", outDir);
  });

  // The layers are cut with the artboard (R3, C4): with a text on the photo nothing holds
  // the export back, Enter exports the panels, and the text is in them. Undone at the end:
  // the tests after cut the bare photo.
  test("Enter exports the panels with a text layer in them", async () => {
    const panels = () => fs.readdirSync(tmp).filter((name) => name.startsWith("pano-fixture_split_0")).sort();
    // Into the photo's own folder, where the tests above wrote no panel.
    await window.getByTestId("split-subfolder").uncheck();
    await expect(window.getByTestId("split-output-dir")).toHaveAttribute("data-path", tmp);
    expect(panels()).toEqual([]);

    await window.evaluate(() => window.__afterframeTest.addTextLayer("In the panels"));
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().leaves.length)).toBe(1);
    await expect(window.getByTestId("split-export")).toBeEnabled();
    // Off the checkbox, which keeps Enter to itself as any field does.
    await window.getByTestId("split-subfolder").blur();
    await window.keyboard.press("Enter");
    await expect.poll(panels, { timeout: 30_000 }).toEqual([
      "pano-fixture_split_01.jpg", "pano-fixture_split_02.jpg", "pano-fixture_split_03.jpg",
    ]);
    await expect.poll(async () => (await splitState(window)).exporting, { timeout: 30_000 }).toBe(false);
    const last = await window.evaluate(() => window.__afterframeTest.lastSplitExport());
    expect(last.route).toBe("canvas");
    // The text is white, in the middle, where the photo is half way to red and to green:
    // white in the panels where the photo is not.
    const [cut, photo] = await Promise.all([stitch(last.paths), windowOf(fixturePath, spanOf(last.windows))]);
    let white = 0;
    for (let i = 0; i < cut.data.length; i += 4) {
      if (cut.data[i] > 230 && cut.data[i + 1] > 230 && cut.data[i + 2] > 230 && photo.data[i + 1] < 200) white += 1;
    }
    expect(white, "the text's pixels").toBeGreaterThan(1000);

    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().leaves.length)).toBe(0);
    await window.getByTestId("split-subfolder").check();
  });

  // With the original gone the panels are cut on the canvas, from the picture in the
  // editor, as Save As falls back (R3, D9): before, the export failed. The photo is the
  // whole one, so the panels are as large as the panel reads.
  test("a JPEG whose original is gone is cut on the canvas, as Save As is", async () => {
    const s = await splitState(window);
    const away = `${fixturePath}.away`;
    fs.renameSync(fixturePath, away);
    try {
      const canvasDir = path.join(tmp, "canvas");
      const results = await window.evaluate((dir) => window.__afterframeTest.exportSplit(dir, false), canvasDir);
      expect(results).toHaveLength(s.count);
      const last = await window.evaluate(() => window.__afterframeTest.lastSplitExport());
      expect(last.route).toBe("canvas");
      expect(last.smaller).toBeNull();
      expect(last.windows).toEqual(s.windows);
      await expect(window.getByTestId("toast-card").filter({ hasText: "Split export failed" })).toHaveCount(0);
      for (const [i, at] of last.windows.entries()) {
        const m = await sharp(results[i].path).metadata();
        expect([m.width, m.height]).toEqual([at.width, at.height]);
        const panel = await sharp(results[i].path).removeAlpha().raw().toBuffer();
        const source = await sharp(away).extract(at).raw().toBuffer();
        expect(await meanAbsDiff(panel, source), `panel ${i + 1}`).toBeLessThan(6);
      }
    } finally {
      fs.renameSync(away, fixturePath);
    }
  });

  // A photo turned by its EXIF tag, then by 90° more, mirrored, straightened and cropped:
  // side by side its panels are the block of the artboard Save As writes. (After the tests
  // on the pano photo: it opens another one.) JPEG panels each start their own 8 × 8
  // blocks, so they are held to a mean difference, not to the byte (0.55 measured).
  test("a turned, mirrored, straightened and cropped photo splits into the block Save As writes", async () => {
    const turned = path.join(tmp, "turned.jpg");
    await writeStriped(turned, { width: 1600, height: 1000, orientation: 6, format: "jpeg" });
    await registerPhoto(window, turned);
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), turned);
    await waitForEditor(window, { preview: true });
    await dismissToasts(window); // the exports' cards, over the crop panel's buttons
    const state = () => window.evaluate(() => window.__afterframeTest.getState());
    const drag = async (from, to) => {
      await window.mouse.move(from.x, from.y);
      await window.mouse.down();
      await window.mouse.move(to.x, to.y, { steps: 12 });
      await window.mouse.up();
    };
    await pickTool(window, "crop");
    await window.getByRole("button", { name: "90° R", exact: true }).click();
    await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
    await window.getByRole("button", { name: "Flip H", exact: true }).click();
    await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
    // The ruler: 600 px over ±45°, so +47 px is 7°.
    const ruler = await window.getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    await drag(zero, { x: zero.x + 47, y: zero.y });
    await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(7, 0);
    const { photo: { geometry: { crop } } } = await state();
    const corner = await window.locator('[data-crop-handle="se"]').boundingBox();
    const at = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
    await drag(at, { x: at.x - 60, y: at.y - 30 });
    await expect.poll(async () => (await state()).photo.geometry.crop.w).toBeLessThan(crop.w - 0.02);
    await window.evaluate(() => window.__afterframeTest.waitForRender());

    await pickTool(window, "split");
    await expect.poll(async () => (await splitState(window)).windows, { timeout: 10_000 }).toBeTruthy();
    const s = await splitState(window);
    const dir = path.join(tmp, "turned");
    const results = await window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir);
    expect(results).toHaveLength(s.count);
    const last = await window.evaluate(() => window.__afterframeTest.lastSplitExport());
    expect(last.route).toBe("sharp");
    expect([last.board, last.windows]).toEqual([s.board, s.windows]);
    for (const [i, file] of results.entries()) {
      expect([file.width, file.height], `panel ${i + 1}`).toEqual([s.windows[i].width, s.windows[i].height]);
    }

    const whole = path.join(tmp, "turned-whole.png");
    await window.evaluate((p) => window.__afterframeTest.saveAs(p), whole);
    await expect.poll(() => fs.existsSync(whole), { timeout: 20_000 }).toBe(true);
    expect(await sharp(whole).metadata()).toMatchObject({ width: s.board.w, height: s.board.h });
    const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
    const diff = meanDiff(panels, block);
    test.info().annotations.push({ type: "mean difference", description: String(diff) });
    expect(diff).toBeLessThanOrEqual(3);
  });

  // Last: it swaps the shared editor's photo. sharp in the main process cannot
  // decode HEVC, so the native export of a HEIC failed and no panel was
  // written. It falls back to the canvas path, like the single-image save,
  // which draws the photo from the JPEG the app renders a HEIC to. A line of
  // text on it is in the panel it is over (R3, C4).
  test("a HEIC splits too, with a line of text", async () => {
    const heic = path.join(tmp, "IMG_4021.HEIC");
    fs.copyFileSync(HEIC_FIXTURE, heic);
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), heic);
    await expect.poll(
      () => window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), heic),
      { timeout: 15_000 },
    ).toBeTruthy();
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), heic);
    await waitForEditor(window, { preview: true });
    await pickTool(window, "split");
    await expect.poll(async () => (await splitState(window)).rect, { timeout: 10_000 }).toBeTruthy();
    // Narrow panels, so the region (two 9:16 panels, 600 of the 800 px) sits
    // off the photo's left edge and a slice cut from the wrong place shows.
    await window.getByRole("button", { name: "9:16" }).click();
    await expect.poll(async () => (await splitState(window)).rect.x).toBeGreaterThan(0.1);
    const s = await splitState(window);
    expect(s.count).toBe(2);
    // In the middle of the second panel.
    await putLayers(window, [{
      id: "words", type: "text", text: "HH", fontFamily: "Inter", fontSize: 160, fontWeight: 800, bold: true, align: "center",
      fillMode: "solid", fillColor: "#ff00ff", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0,
      opacity: 100, rotation: 0, glow: false, shadow: false, anchor: { u: s.rect.x + s.rect.width * 0.75, v: 0.5 },
    }]);
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().leaves.length)).toBe(1);
    await window.evaluate(() => window.__afterframeTest.waitForRender());
    const heicOut = path.join(tmp, "IMG_4021_split");
    await expect(window.getByTestId("split-output-dir")).toHaveAttribute("data-path", heicOut);

    await dismissToasts(window); // the cards of the split and the save, over the Export button
    const toasts = window.getByTestId("toast-card");
    await window.getByTestId("split-export").click();
    await expect(toasts).toHaveCount(1, { timeout: 30_000 });
    await expect(toasts).toContainText(`Exported ${s.count} panels`);
    const files = fs.readdirSync(heicOut).sort();
    expect(files).toEqual(Array.from({ length: s.count }, (_, i) => `IMG_4021_split_0${i + 1}.jpg`));
    let width = 0;
    for (const file of files) {
      const m = await sharp(path.join(heicOut, file)).metadata();
      expect(m.height).toBe(Math.round(s.rect.height * 533));
      width += m.width;
    }
    expect(Math.abs(width - Math.round(s.rect.width * 800))).toBeLessThanOrEqual(1);
    expect((await window.evaluate(() => window.__afterframeTest.lastSplitExport())).route).toBe("canvas");

    // And they are the photo: each panel matches its slice of the JPEG the
    // app rendered the HEIC to (sips on macOS, Pillow elsewhere), the second
    // above the text; the text is in the second only.
    const cache = path.join(userDataDir, "transcode-cache");
    const renders = fs.readdirSync(cache).filter((f) => f.endsWith(".jpg") && !f.startsWith("."));
    expect(renders).toHaveLength(1); // the spec's other photo is a JPEG, never rendered
    const reference = path.join(cache, renders[0]);
    expect((await sharp(reference).metadata()).width).toBe(800);
    let left = Math.round(s.rect.x * 800);
    const top = Math.round(s.rect.y * 533);
    const magenta = [];
    for (const [i, file] of files.entries()) {
      const m = await sharp(path.join(heicOut, file)).metadata();
      const rows = i === 1 ? Math.round(m.height * 0.3) : m.height;
      const panel = await sharp(path.join(heicOut, file)).removeAlpha().extract({ left: 0, top: 0, width: m.width, height: rows }).raw().toBuffer();
      const slice = await sharp(reference).removeAlpha().extract({ left, top, width: m.width, height: rows }).raw().toBuffer();
      expect(await meanAbsDiff(panel, slice), `panel ${i + 1}`).toBeLessThan(6);
      const whole = await sharp(path.join(heicOut, file)).removeAlpha().raw().toBuffer();
      let n = 0;
      for (let p = 0; p < whole.length; p += 3) if (whole[p] > 200 && whole[p + 1] < 60 && whole[p + 2] > 200) n += 1;
      magenta.push(n);
      left += m.width;
    }
    expect(magenta[0], "no text in the first panel").toBeLessThan(20);
    expect(magenta[1], "the text in the second").toBeGreaterThan(200);
  });
});
