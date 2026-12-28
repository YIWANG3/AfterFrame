// Golden / characterization tests — crop + transform. Part of the EditorOverlay
// refactor safety net (Phase 0): they PIN current behavior (output dimensions +
// transform state + undo/redo) so the decomposition can't silently change it.
// Drive via the __afterframeTest backdoor + real crop-panel buttons; assert on
// the saved file with sharp.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openTool } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-golden-tf-"));
const out = (n) => path.join(tmp, n);
const save = (window, p) => window.evaluate((x) => window.__afterframeTest.saveAs(x), p);
const state = (window) => window.evaluate(() => window.__afterframeTest.getState());
// A backdoor edit and a save in one evaluate, with no task between them for
// React to render in: the save must still export the transform the edit left
// (saveAs waits for the render, editorTestApi.js). Polling getState() first
// let CI save a frame early, an undone rotation still rotated (2026-11-27)
// and a 1:1 crop uncropped (2026-11-24).
const thenSave = (window, call, p) => window.evaluate(async ([name, arg, x]) => {
  const t = window.__afterframeTest;
  await t[name](arg);
  await t.saveAs(x);
}, [call[0], call[1] ?? null, p]);

async function waitPreview(window) {
  await window.waitForFunction(() => typeof window.__afterframeTest?.getPreviewReady === "function", null, { timeout: 10_000 });
  // Preview decoded only — NOT waitForEditor({ preview: true }): that waits
  // for the initial snapshot, which needs the viewport measurements this
  // spec deliberately holds back until releaseEditorMeasurements().
  await window.waitForFunction(() => window.__afterframeTest.getPreviewReady() === true, null, { timeout: 10_000 });
}

test.describe("Golden: crop + transform", () => {
  let app, window, userDataDir, srcW, srcH;

  test.beforeAll(async () => {
    const fixturePath = await ensureFixture();
    const m = await sharp(fixturePath).metadata();
    srcW = m.width; srcH = m.height;
    ({ app, window, userDataDir } = await launchApp({ testName: "golden-tf" }));
    // Deterministically exercise the CI ordering: image decoding completes
    // before the editor receives its first viewport measurement.
    await window.evaluate(() => {
      const NativeObserver = window.ResizeObserver;
      const pending = new Map();
      let released = false;
      window.ResizeObserver = class extends NativeObserver {
        constructor(callback) {
          super((entries, observer) => {
            if (released) callback(entries, observer);
            else pending.set(observer, () => callback(entries, observer));
          });
        }
        disconnect() { pending.delete(this); super.disconnect(); }
      };
      window.releaseEditorMeasurements = () => {
        released = true;
        for (const deliver of pending.values()) deliver();
        pending.clear();
        window.ResizeObserver = NativeObserver;
      };
    });
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window);
    await openTool(window, "crop");
    await waitPreview(window);
    await window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await window.evaluate(() => window.releaseEditorMeasurements());
    await expect.poll(async () => !!(await state(window)).cropRect).toBe(true);
    await expect.poll(async () => (await state(window)).stageBounds.width).toBeGreaterThan(200);
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test("baseline: no edits → source dimensions preserved", async () => {
    await save(window, out("base.jpg"));
    const m = await sharp(out("base.jpg")).metadata();
    expect(m.width).toBe(srcW);
    expect(m.height).toBe(srcH);
  });

  // The layer coordinate basis (outputRect) is the photo rect (imageRect) on an
  // unedited photo, so layers are shown as they are stored; with a crop it is
  // the crop, and without margins it is never more than that.
  test("outputRect is the photo unedited, the crop cropped, at pad=0 (layer basis)", async () => {
    const SIDES = ["x", "y", "width", "height"];
    const rendered = async () => {
      await window.evaluate(() => window.__afterframeTest.waitForRender());
      return state(window);
    };
    const s = await rendered();
    expect(s.imageRect).toBeTruthy();
    for (const side of SIDES) expect(Math.abs(s.outputRect[side] - s.imageRect[side]), side).toBeLessThan(1e-6);
    expect(s.outputRect).toEqual(s.outputContentRect);
    expect(s.board.size.pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    await window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    const cropped = await rendered();
    expect(cropped.cropRectRendered.width).toBeLessThan(cropped.imageRect.width - 10);
    expect(cropped.outputRect).toEqual(cropped.cropRectRendered);
    expect(cropped.outputRect).toEqual(cropped.outputContentRect);
    expect(cropped.board.size.pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    await window.evaluate(() => window.__afterframeTest.undo());
    expect((await rendered()).outputRect).toEqual(s.outputRect);
  });

  test("rotate 90° L → dims swap + quarterTurns state; undo/redo reverts", async () => {
    await window.getByRole("button", { name: /90° L/ }).click();
    await expect.poll(async () => (await state(window)).photo.geometry.orient.q).not.toBe(0);

    await save(window, out("rot.jpg"));
    const m = await sharp(out("rot.jpg")).metadata();
    expect(m.width).toBe(srcH);
    expect(m.height).toBe(srcW);

    // transform history (Cmd+Z path), each saved straight after (thenSave)
    await thenSave(window, ["undo"], out("rot-undo.jpg"));
    expect((await state(window)).photo.geometry.orient.q).toBe(0);
    const undone = await sharp(out("rot-undo.jpg")).metadata();
    expect([undone.width, undone.height]).toEqual([srcW, srcH]);
    await thenSave(window, ["redo"], out("rot-redo.jpg"));
    expect((await state(window)).photo.geometry.orient.q).not.toBe(0);
    const redone = await sharp(out("rot-redo.jpg")).metadata();
    expect([redone.width, redone.height]).toEqual([srcH, srcW]);

    // leave clean for the next test
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state(window)).photo.geometry.orient.q).toBe(0);
  });

  test("resizing the window after rotation preserves the full photo", async () => {
    const originalSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    const originalMinimum = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
    await window.getByRole("button", { name: /90° L/ }).click();
    await expect.poll(async () => (await state(window)).photo.geometry.orient.q).not.toBe(0);
    const before = (await state(window)).imageRect;
    try {
      // The CI display can clamp growth to its work area. Shrink instead,
      // temporarily lowering the minimum for this isolated test window.
      const targetHeight = originalSize[1] - 120;
      await app.evaluate(({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setMinimumSize(800, 480);
        win.setSize(...size);
      }, [originalSize[0], targetHeight]);
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()[1])).toBe(targetHeight);
      await expect.poll(async () => (await state(window)).imageRect.width).not.toBe(before.width);
      // The photo and the crop are put in the new window in one render (in two,
      // a save between them once gave 507 px of 512 on CI): the crop hugs it.
      await expect.poll(async () => {
        const s = await state(window);
        const r = s.imageRect;
        const c = s.cropRectRendered;
        if (!r || !c) return false;
        return ["x", "y", "width", "height"].every((k) => Math.abs(c[k] - r[k]) < 0.5);
      }).toBe(true);
      await save(window, out("rot-resize.jpg"));
      const resized = await sharp(out("rot-resize.jpg")).metadata();
      expect([resized.width, resized.height]).toEqual([srcH, srcW]);
      // The steps too are the same in every window (and whenever the first
      // ResizeObserver measurement came).
      await window.evaluate(() => window.__afterframeTest.undo());
      await expect.poll(async () => (await state(window)).photo.geometry.orient.q).toBe(0);
      await save(window, out("resize-undo.jpg"));
      const undone = await sharp(out("resize-undo.jpg")).metadata();
      expect([undone.width, undone.height]).toEqual([srcW, srcH]);
      await window.evaluate(() => window.__afterframeTest.redo());
      await expect.poll(async () => (await state(window)).photo.geometry.orient.q).not.toBe(0);
      await save(window, out("resize-redo.jpg"));
      const redone = await sharp(out("resize-redo.jpg")).metadata();
      expect([redone.width, redone.height]).toEqual([srcH, srcW]);
    } finally {
      await app.evaluate(({ BrowserWindow }, { size, minimum }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setMinimumSize(...minimum);
        win.setSize(...size);
      }, { size: originalSize, minimum: originalMinimum });
    }
    // Native window/compositor rounding can differ by a subpixel on restore.
    // The exported pixel dimensions above remain an exact assertion.
    await expect.poll(async () => Math.abs((await state(window)).imageRect.width - before.width)).toBeLessThan(1);
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await state(window)).photo.geometry.orient.q).toBe(0);
  });

  test("flip H → flipX toggles, dimensions unchanged", async () => {
    const before = (await state(window)).photo.geometry.orient.flop;
    await window.getByRole("button", { name: /Flip H/i }).click();
    await expect.poll(async () => (await state(window)).photo.geometry.orient.flop).toBe(!before);

    await save(window, out("flip.jpg"));
    const m = await sharp(out("flip.jpg")).metadata();
    expect(m.width).toBe(srcW);
    expect(m.height).toBe(srcH);

    await window.getByRole("button", { name: /Flip H/i }).click(); // restore
    await expect.poll(async () => (await state(window)).photo.geometry.orient.flop).toBe(before);
  });

  // It was of the photo before its turns once: of a turned one Flip H was top to bottom.
  test("flip H of a turned photo → mirrored left to right, as it is seen; the button is not lit", async () => {
    const before = await state(window);
    const turnButton = window.getByRole("button", { name: /90° R/ });
    await turnButton.click();
    await expect.poll(async () => (await state(window)).photo.geometry.orient.q).toBe(1);
    await window.getByRole("button", { name: /Flip H/i }).click();
    await expect.poll(async () => (await state(window)).photo.geometry.orient.flop).toBe(true);
    await expect(window.getByRole("button", { name: /Flip H/i })).toHaveAttribute("class", await turnButton.getAttribute("class"));

    await save(window, out("turned-flip.jpg"));
    // Small, for the rounding of two JPEGs not to say anything.
    const pixels = (picture) => sharp(picture).removeAlpha().resize(24, 32, { fit: "fill" }).raw().toBuffer();
    const turned = await sharp(await ensureFixture()).rotate(90).png().toBuffer();
    const [saved, mirrored] = await Promise.all([pixels(out("turned-flip.jpg")), pixels(await sharp(turned).flop().png().toBuffer())]);
    const furthest = saved.reduce((most, value, i) => Math.max(most, Math.abs(value - mirrored[i])), 0);
    expect(furthest).toBeLessThan(12);

    await window.evaluate(() => window.__afterframeTest.undo());
    await window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => {
      const s = await state(window);
      return [s.photo.geometry.orient.q, s.photo.geometry.orient.flop, s.historyIndex];
    }).toEqual([0, before.photo.geometry.orient.flop, before.historyIndex]);
  });

  test("aspect 1:1 → cropped output is square", async () => {
    await thenSave(window, ["setAspect", "1:1"], out("square.jpg"));
    expect((await state(window)).photo.geometry.aspect).toBe("1:1");
    const m = await sharp(out("square.jpg")).metadata();
    // centered 1:1 crop → within rounding of square
    expect(Math.abs(m.width - m.height)).toBeLessThanOrEqual(2);
    expect(m.width).toBeLessThan(srcW); // actually cropped, not full frame
  });

  // NOTE: a pad>0 geometry/pixel guard lands with the save-honors-pad step
  // (Phase 2b) — asserting saved output dimensions + a layer's pixel position in
  // the padded canvas, which is far more robust than reading getState rects
  // (null under headless viewport-measurement timing).

  // Last: it closes the editor the other tests share. A slider takes no
  // text, so Esc pressed with the zoom slider focused is the editor's: it
  // leaves Crop, no step, and pressed again closes the editor.
  test("Esc leaves Crop while the zoom slider has focus, and then closes the editor", async () => {
    const { historyIndex } = await state(window);
    const slider = window.getByRole("slider", { name: /image scale/i });
    await slider.focus();
    await expect(slider).toBeFocused();
    await window.keyboard.press("Escape");
    await expect.poll(async () => (await state(window)).mode).toBe("properties");
    expect(await state(window)).toMatchObject({ panel: null, historyIndex });
    await expect(slider).toHaveCount(0);
    expect(await window.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(true);
    await window.keyboard.press("Escape");
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
  });
});
