// Save-pipeline tests — the most important regression check.
// Verifies the editor's full Save flow lands a real JPEG on disk for
// three distinct paths:
//   1. native-sharp fast-path (no overlay layers, source intact)
//   2. canvas fallback with a text layer (uses drawLayers.js)
//   3. canvas fallback with stickerless rotate/crop (still native fast path)

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const exifr = require("exifr");
const { launchApp, closeApp, waitForEditor, galleryCards } = require("./helpers/app");
const { REAL_IMAGE_PATHS } = require("./fixtures/make-real-images");

async function openEditorOnFirstAsset(window) {
  // Wait for gallery, single-click to select, press E to open editor (the
  // app's keyboard shortcut). Double-click would open the lightbox instead.
  await galleryCards(window).first().waitFor({ timeout: 15_000 });
  await galleryCards(window).first().click();
  await window.keyboard.press("e");
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(window);
}

async function saveTo(window, savePath) {
  return await window.evaluate(async (p) => {
    await window.__afterframeTest.saveAs(p);
  }, savePath);
}

test.describe("Save pipeline", () => {
  let app, window, userDataDir;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-save-out-"));

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "save" }));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("select card + press E opens the editor", async () => {
    await openEditorOnFirstAsset(window);
  });

  test("native sharp save: editor with no overlay layers writes a JPG", async () => {
    const out = path.join(tmpDir, "native-save.jpg");
    await saveTo(window, out);
    expect(fs.existsSync(out)).toBe(true);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBeGreaterThan(0);
    expect(meta.height).toBeGreaterThan(0);
  });

  test("canvas fallback save: add a text layer then save", async () => {
    // Switch to Text tool + add a layer (addTextLayer returns post-add count)
    await window.waitForFunction(() => typeof window.__afterframeTest?.setTool === "function", null, { timeout: 10_000 });
    await window.evaluate(() => window.__afterframeTest.setTool("text"));
    const result = await window.evaluate(() => window.__afterframeTest.addTextLayer("Hello E2E"));
    expect(result.id).toBeTruthy();
    expect(result.count).toBeGreaterThan(0);

    // Save — this exercises drawLayers.js (canvas path)
    const out = path.join(tmpDir, "text-layer-save.jpg");
    await saveTo(window, out);
    expect(fs.existsSync(out)).toBe(true);
    const stat = fs.statSync(out);
    expect(stat.size).toBeGreaterThan(1000); // non-trivial output
  });

  // Every saved edit must be linked back to the original as a version in the
  // same resource set (stack), AND the original must reference the new image —
  // both directions. Guards the editor save → quick-register → catalog chain.
  test("saved edit joins the original's version stack (original ↔ new reference)", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor?.());

    // The ORIGINAL by stem, not "the first card": the two saves above joined
    // its version stack, the gallery collapses a stack to one card, and which
    // member heads it differs between machines (CI showed text-layer-save).
    const origin = await window.evaluate(async () => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 100 });
      const row = rows.find((r) => r.stem === "0Y1A6707-9");
      return row ? { assetId: row.asset_id, imagePath: row.image_path } : null;
    });
    expect(origin, "0Y1A6707-9 should be in the seeded catalog").toBeTruthy();
    const originId = origin.assetId;
    const originBefore = await window.evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), originId);
    expect(originBefore?.resource_set_id).toBeTruthy();

    await window.evaluate((p) => window.__afterframeTest.openEditor(p), origin.imagePath);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await window.waitForFunction(() => typeof window.__afterframeTest?.saveAs === "function", null, { timeout: 10_000 });
    await waitForEditor(window, { preview: true });
    const out = path.join(tmpDir, "linked-edit.jpg");
    await saveTo(window, out);
    expect(fs.existsSync(out)).toBe(true);
    const outReal = fs.realpathSync(out);

    // The new file was registered into the catalog (quick-register ran).
    let newDetail;
    await expect
      .poll(async () => {
        newDetail = await window.evaluate(
          (paths) => window.mediaWorkspace.getAssetDetail(paths[0]).then((d) => d || window.mediaWorkspace.getAssetDetail(paths[1])),
          [outReal, out],
        );
        return newDetail?.asset_id || null;
      }, { timeout: 10_000 })
      .toBeTruthy();

    // NEW → ORIGINAL: same resource set + lists the original as a sibling.
    expect(newDetail.resource_set_id).toBe(originBefore.resource_set_id);
    expect((newDetail.version_siblings || []).map((s) => s.asset_id)).toContain(originId);

    // ORIGINAL → NEW: the original's version stack now includes the new image.
    const originAfter = await window.evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), originId);
    expect((originAfter.version_siblings || []).map((s) => s.asset_id)).toContain(newDetail.asset_id);

    // A related version may be outside the loaded gallery because of search,
    // filtering or pagination. Clicking its inspector thumbnail must still
    // load that asset instead of clearing the inspector to "Select an asset".
    await window.evaluate(() => window.__afterframeTest.closeEditor?.());
    const originName = path.basename(originBefore.image_path);
    const versionName = path.basename(newDetail.image_path);
    // Move off the original first so selecting it after the search performs a
    // fresh detail load (the editor-save test intentionally left it selected).
    await galleryCards(window).nth(1).click();
    await window.getByPlaceholder("Search").fill(originName);
    await expect(galleryCards(window)).toHaveCount(1);
    await galleryCards(window).first().click();

    const linkedVersion = window.getByRole("button", { name: newDetail.stem, exact: true });
    await expect(linkedVersion).toBeVisible();
    await linkedVersion.click();
    await expect(window.getByTestId("inspector-asset-title")).toHaveText(versionName);
    await expect(window.getByText("Select an asset", { exact: true })).toHaveCount(0);
    await expect(window.getByPlaceholder("Search")).toHaveValue("");
    await expect(window.locator(`[data-gallery-item='true'][data-asset-id='${newDetail.asset_id}']`)).toBeInViewport();

    // Switching back to the visible original uses the normal gallery-backed
    // selection path, so both directions of the version stack remain usable.
    const linkedOriginal = window.getByRole("button", { name: originBefore.stem, exact: true });
    await expect(linkedOriginal).toBeVisible();
    // The inspector replaces this exact node as soon as selection changes;
    // dispatch the pointer's click event directly so Playwright does not wait
    // for a node that is intentionally about to detach.
    await linkedOriginal.dispatchEvent("click");
    await expect(window.getByTestId("inspector-asset-title")).toHaveText(originName);
    await window.getByPlaceholder("Search").fill("");
  });

  test("rotate save: 90° turn writes swapped dimensions", async () => {
    // Fresh editor session so the text layer from the previous test doesn't
    // force the canvas path — rotate/crop alone stays on the native one.
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await openEditorOnFirstAsset(window);

    const before = await sharp(path.join(tmpDir, "native-save.jpg")).metadata();

    await window.waitForFunction(() => typeof window.__afterframeTest?.setTool === "function", null, { timeout: 10_000 });
    await window.evaluate(() => window.__afterframeTest.setTool("crop"));
    // Rotating before the preview finishes decoding is silently ignored
    await waitForEditor(window, { preview: true });
    await window.getByRole("button", { name: /90° L/ }).click();
    // commitTransform is React state: save once the turn is in it.
    await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().quarterTurns)).not.toBe(0);
    const out = path.join(tmpDir, "rotated-save.jpg");
    await saveTo(window, out);

    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(before.height);
    expect(meta.height).toBe(before.width);
  });

  // Every save put up a "Saved" card for 20 s, and they stacked: after four
  // saves the stack covered the Crop panel's buttons in the corner below it,
  // and a click there waited for the cards to go (111-canvas-save-worker spent
  // 20 s a test on it). A save now replaces the card the last one put up.
  test("saves in a row leave one Saved card, for the latest file, clear of the editor's buttons", async () => {
    await saveTo(window, path.join(tmpDir, "again-1.jpg"));
    await saveTo(window, path.join(tmpDir, "again-2.jpg"));
    const saved = window.getByTestId("toast-card").filter({ hasText: /^Saved/ });
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("again-2.jpg");
    const turn = window.getByRole("button", { name: /90° L/ });
    const box = await turn.boundingBox();
    const hit = await window.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent ?? null, {
      x: box.x + box.width / 2, y: box.y + box.height / 2,
    });
    expect(hit).toMatch(/90° L/);
  });

  // Canvas exports (frame, text, collage, split) hand main the pixels plus the
  // original's path; main re-attaches its EXIF through the resident sidecar.
  // Packaged builds once read it with a `python3 -c` import of sidecar source
  // they don't ship, so every framed export lost its camera data.
  test("canvas export carries the source photo's EXIF", async () => {
    const source = REAL_IMAGE_PATHS[0];
    const expected = await exifr.parse(source);
    expect(expected.Make).toBeTruthy(); // a real camera file, not a bare fixture
    const out = path.join(tmpDir, "exif-carry.jpg");
    const pixels = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#808080" } }).png().toBuffer();
    await window.evaluate(async ({ p, bytes, src }) => {
      await window.mediaWorkspace.saveImage(p, new Uint8Array(bytes).buffer, src);
    }, { p: out, bytes: [...pixels], src: source });

    const exif = await exifr.parse(out);
    expect(exif.Make).toBe(expected.Make);
    expect(exif.Model).toBe(expected.Model);
    expect(exif.ISO).toBe(expected.ISO);
    expect(exif.FNumber).toBe(expected.FNumber);
  });

  // The editor's canvas save sends a 0.92 JPEG for a JPEG target. Main puts
  // the source's metadata in front of it instead of decoding it and encoding
  // it again, so the pixels on disk are the ones the renderer encoded.
  test("a canvas JPEG is written as the renderer encoded it, the source's EXIF spliced in", async () => {
    const source = REAL_IMAGE_PATHS[0];
    const expected = await exifr.parse(source);
    const out = path.join(tmpDir, "canvas-jpeg.jpg");
    const encoded = Buffer.from(await window.evaluate(async ({ p, src }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      const gradient = ctx.createLinearGradient(0, 0, 96, 64);
      gradient.addColorStop(0, "#c33");
      gradient.addColorStop(1, "#39c");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 96, 64);
      ctx.fillStyle = "#fff";
      ctx.fillText("AfterFrame", 8, 36);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      const bytes = await blob.arrayBuffer();
      await window.mediaWorkspace.saveImage(p, bytes, src);
      return [...new Uint8Array(bytes)];
    }, { p: out, src: source }));

    expect(withoutAppSegments(fs.readFileSync(out)).equals(withoutAppSegments(encoded))).toBe(true);
    const exif = await exifr.parse(out, { translateValues: false });
    expect(exif.Make).toBe(expected.Make);
    expect(exif.Model).toBe(expected.Model);
    expect(exif.Orientation).toBe(1);
    expect([exif.ExifImageWidth, exif.ExifImageHeight]).toEqual([96, 64]);
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height]).toEqual([96, 64]);
    expect(meta.icc).toBeTruthy();
  });

  // Another program exports over a WebP while the app is open. libvips kept the
  // file it had read first, so every later save was of the old picture
  // (electron/sharp.js turns that cache off).
  test("a WebP replaced on disk after a save is saved as it is now", async () => {
    const source = path.join(tmpDir, "replaced.webp");
    const picture = (width, height, background) => sharp({ create: { width, height, channels: 3, background } }).webp().toBuffer();
    const saveFromEditor = async (name) => {
      await window.evaluate(() => window.__afterframeTest.closeEditor?.());
      await window.evaluate((p) => window.__afterframeTest.openEditor(p), source);
      await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
      await waitForEditor(window, { preview: true });
      const out = path.join(tmpDir, name);
      await saveTo(window, out);
      const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const [red, , blue] = data;
      return { size: [info.width, info.height], colour: red > blue ? "red" : "blue" };
    };

    fs.writeFileSync(source, await picture(600, 400, "#e01010"));
    // In the catalog, so the editor may read it (it opens by path).
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), source);
    expect(await saveFromEditor("replaced-1.jpg")).toEqual({ size: [600, 400], colour: "red" });

    // Written over, then a new file renamed onto it: how editors replace one.
    fs.writeFileSync(source, await picture(400, 600, "#1010e0"));
    expect(await saveFromEditor("replaced-2.jpg")).toEqual({ size: [400, 600], colour: "blue" });

    fs.writeFileSync(`${source}.new`, await picture(500, 300, "#e01010"));
    // Windows refuses while the sidecar is still making the new preview.
    await expect(() => fs.renameSync(`${source}.new`, source)).toPass({ timeout: 10_000 });
    expect(await saveFromEditor("replaced-3.jpg")).toEqual({ size: [500, 300], colour: "red" });
  });
});

// A JPEG minus its APPn segments (JFIF, EXIF, XMP, ICC): what is left is the
// encoder's own output, its tables and the scan.
function withoutAppSegments(jpeg) {
  const parts = [jpeg.subarray(0, 2)];
  let i = 2;
  while (jpeg[i] === 0xff && jpeg[i + 1] !== 0xda) {
    const end = i + 2 + jpeg.readUInt16BE(i + 2);
    if (jpeg[i + 1] < 0xe0 || jpeg[i + 1] > 0xef) parts.push(jpeg.subarray(i, end));
    i = end;
  }
  parts.push(jpeg.subarray(i));
  return Buffer.concat(parts);
}
