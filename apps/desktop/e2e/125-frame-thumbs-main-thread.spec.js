// The Frame tool draws a thumbnail of every template, and they must not hold
// the window meanwhile: none is read back from the GPU (each such read waits
// for the GPU process on the main thread, and on the macOS CI machine they
// added up to a minute in which a save stood still), and other work gets to
// run between two of them.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor } = require("./helpers/app");

// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const FIX = path.join(__dirname, "fixtures", "frame-thumbs-1600.jpg");

test.describe("Frame template thumbnails", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 60, g: 90, b: 140 } } }).jpeg().toFile(FIX);
    ({ app, window, userDataDir } = await launchApp({ testName: "frame-thumbs" }));
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(window, { preview: true });
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(FIX, { force: true });
  });

  test("they are drawn in memory, one task at a time, with the photo in them", async () => {
    // What a worker read is counted by the page: the pixel workers are kept and reused
    // (inMemoryCopy), so the reads they answered are counted, not the workers made. Only the
    // thumbnails' own: the photo's colours are read in a worker as the panel opens, too.
    const readsBefore = await window.evaluate(() => window.__afterframeTest.getWorkerReads("frame-thumbs"));
    await window.evaluate(() => {
      const log = { thumbs: [], reads: [], copies: [] };
      window.__thumbLog = log;
      const inMemory = (canvas) => !!canvas.getContext("2d")?.getContextAttributes().willReadFrequently;
      const sizeOf = (c) => `${c.width}x${c.height}`;
      // The task something happens in: a message that posts itself again.
      let task = 0;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { task += 1; port2.postMessage(null); };
      port2.postMessage(null);

      const toDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function (type, ...rest) {
        if (!inMemory(this)) log.reads.push(`toDataURL ${type} ${sizeOf(this)}`);
        if (type === "image/jpeg") log.thumbs.push({ task, width: this.width, height: this.height });
        return toDataURL.call(this, type, ...rest);
      };
      const getImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        if (!inMemory(this.canvas)) log.reads.push(`getImageData ${sizeOf(this.canvas)}`);
        return getImageData.apply(this, args);
      };
      // A canvas on the GPU drawn on one in memory is a read, too.
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
        if (source instanceof HTMLCanvasElement && inMemory(this.canvas) && !inMemory(source)) {
          log.copies.push({ source: sizeOf(source), onto: sizeOf(this.canvas) });
        }
        return drawImage.call(this, source, ...rest);
      };
    });
    await window.evaluate(() => window.__afterframeTest.setTool("frame"));
    const cells = window.locator("[data-frame-template]");
    await expect(cells.first()).toBeVisible();
    const count = await cells.count();
    expect(count).toBeGreaterThan(10);
    await expect(cells.locator("img")).toHaveCount(count, { timeout: 30_000 });

    const log = await window.evaluate(() => window.__thumbLog);
    expect(log.reads).toEqual([]);
    // Nor is a canvas on the GPU drawn into one: the small photo they start
    // from comes out of a worker. (The 280 px copy of the preview is the
    // panel's photo-colour swatch, read when the panel opens.)
    expect(log.copies.filter((c) => c.onto !== "280x280" || c.source !== "1600x1000")).toEqual([]);
    expect(await window.evaluate(() => window.__afterframeTest.getWorkerReads("frame-thumbs")), "copies a worker read").toBeGreaterThan(readsBefore);
    expect(log.thumbs.length % count).toBe(0);
    // No two in one task.
    const tasks = log.thumbs.map((t) => t.task);
    expect(new Set(tasks).size).toBe(tasks.length);

    // The photo is in them: its blue in the middle of a plain info bar's.
    const pixel = await cells.locator("img").first().evaluate((img) => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      return [...x.getImageData(c.width / 2, c.height / 3, 1, 1).data];
    });
    [60, 90, 140].forEach((v, i) => expect(Math.abs(pixel[i] - v)).toBeLessThan(12));
  });
});
