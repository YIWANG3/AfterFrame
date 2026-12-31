// A photo in the lightbox on Apple silicon, of any size and in any still format
// ImageIO reads (JPEG, HEIC, PNG, TIFF, ...): the original is decoded natively
// and drawn on the GPU (electron/ipc/largeImage.js, src/components/lightbox/),
// so it stays sharp while the view moves. It looks like the <img> it would
// otherwise be, in its colours and orientation too; and whatever can't be
// drawn this way (transparency, an animation) is that <img>.
// On a display with HDR, a photo that has it is drawn with its highlights.
//
// What is on screen is compared with an <img> of the same file laid over the
// same place, both captured off the window: a surface Chromium can't read draws
// black without an error anywhere.

const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, importAndWait, byImagePath } = require("./helpers/app");
const { clickLightboxControl } = require("./helpers/lightbox");

const ADDON = process.env.AFTERFRAME_E2E_EXECUTABLE
  ? path.resolve(path.dirname(process.env.AFTERFRAME_E2E_EXECUTABLE), "..", "Resources", "native", "bin", "large-image.node")
  : path.resolve(__dirname, "..", "native", "bin", "large-image.node");
test.skip(process.platform !== "darwin" || !fs.existsSync(ADDON), "a build without the GPU layer");

// [width, height]: not a size a 3:2 sensor has, so a picture turned or
// stretched can't look right. Past 20 MP, where the GPU drew only JPEGs until
// 0.5.31, and well under it.
const LARGE = [5600, 3760];
const SMALL = [3400, 2300];

// Four differently coloured corners, over detail one pixel fine. `tint` tells
// the photos apart.
async function chart([width, height], tint) {
  const half = { w: Math.floor(width / 2), h: Math.floor(height / 2) };
  const block = (r, g, b) => sharp({ create: { width: half.w, height: half.h, channels: 3, background: { r, g, b } } }).png().toBuffer();
  const noise = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: tint } })
    .composite([
      { input: await block(200, 40, 40), left: 0, top: 0 },
      { input: await block(40, 170, 60), left: half.w, top: 0 },
      { input: await block(40, 70, 210), left: 0, top: half.h },
      { input: noise, tile: true, blend: "soft-light" },
    ]);
}

let ctx, dir, gpu;
const photos = {};
// What an <img> of the original would show, where that isn't the file itself:
// the <img> of a TIFF shows sips' JPEG of it, ten levels off the TIFF on this
// chart. The GPU draws the TIFF, so it is compared with a lossless copy.
const references = {};

test.beforeAll(async () => {
  test.setTimeout(180_000);
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-gpu-")));
  const save = async (name, size, tint, options, then = (image) => image) => {
    photos[name] = path.join(dir, `${name}.jpg`);
    await then(await chart(size, tint)).jpeg({ quality: 92, ...options }).toFile(photos[name]);
  };
  await save("full", LARGE, "#e0a020", { chromaSubsampling: "4:4:4" });
  await save("half", LARGE, "#20b0c0", { chromaSubsampling: "4:2:0" });
  await save("wide", LARGE, "#c040c0", { chromaSubsampling: "4:4:4" }, (image) => image.withIccProfile("p3"));
  await save("turned", LARGE, "#806020", { chromaSubsampling: "4:4:4" }, (image) => image.withMetadata({ orientation: 6 }));
  await save("progressive", LARGE, "#608040", { progressive: true });
  await save("small", SMALL, "#404080", { chromaSubsampling: "4:2:0" });
  const other = async (name, ext, size, tint, encode) => {
    photos[name] = path.join(dir, `${name}.${ext}`);
    await (await encode(await chart(size, tint))).toFile(photos[name]);
  };
  await other("png", "png", [2400, 1640], "#a06060", (image) => image.png());
  await other("tiff", "tif", SMALL, "#60a060", (image) => image.tiff({ compression: "lzw" }));
  // HEIC through ImageIO, as a camera or a phone writes one.
  await other("heic-source", "png", SMALL, "#6060a0", (image) => image.png());
  photos.heic = path.join(dir, "heic.heic");
  execFileSync("sips", ["-s", "format", "heic", photos["heic-source"], "--out", photos.heic], { stdio: "ignore" });
  fs.rmSync(photos["heic-source"]);
  delete photos["heic-source"];
  // Transparent, and an animation: an <img> shows them as the GPU layer can't.
  await other("transparent", "png", [1600, 1100], "#a0a060", async (image) => sharp(await image.png().toBuffer()).removeAlpha().ensureAlpha(0.6).png());
  await other("gif", "gif", [1600, 1100], "#60a0a0", (image) => image.gif());
  // HDR: fixtures/hdr/make.swift says what is in them.
  for (const name of ["gainmap", "pq"]) {
    photos[name] = path.join(dir, `${name}.heic`);
    fs.copyFileSync(path.join(__dirname, "fixtures", "hdr", `${name}.heic`), photos[name]);
  }
  // A JPEG that says it has a gain map the way Google's first Ultra HDR did.
  photos.ultrahdr = path.join(dir, "ultrahdr.jpg");
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0"/></rdf:RDF></x:xmpmeta>');
  const plain = await (await chart([1600, 1100], "#80a040")).jpeg().toBuffer();
  fs.writeFileSync(photos.ultrahdr, Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 255]), xmp, plain.subarray(2)]));
  ctx = await launchApp({ testName: "lightbox-gpu" });
  await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
  // After the import, so it isn't a photo of the library.
  references.tiff = path.join(dir, "tiff-reference.png");
  await sharp(photos.tiff).png().toFile(references.tiff);
  // A virtual machine may have no GPU for WebGPU: the photos are <img> there.
  gpu = await ctx.window.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const viewport = () => ctx.window.locator("[data-lightbox-viewport='true']");
const layer = (name) => viewport().locator(`[data-lightbox-layer='${name}']`);
const frames = () => ctx.window.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const live = () => ctx.app.evaluate((_electron, file) => process.getBuiltinModule("module").createRequire(file)(file).live(), ADDON);

// The photo's card, with the grid scrolled to where it is: the grid draws only the cards within
// 800 px of its screen. Where a photo is changes from run to run, as photos are ordered by the
// second they were imported in, then by name: when an import runs into a new second, full.jpg
// comes last instead of first, and in CI's window the first row is then too far away.
async function cardOf(name) {
  const selector = byImagePath(photos[name]);
  // More than once if need be: the grid gets the imported photos a moment after the import ends.
  // In view, not only drawn: the grid draws a moment after it scrolls, and could take it away again.
  await expect.poll(() => ctx.window.getByTestId("gallery-scroll").evaluate(async (grid, wanted) => {
    const inView = () => {
      const card = grid.querySelector(wanted)?.getBoundingClientRect(), view = grid.getBoundingClientRect();
      return Boolean(card) && card.bottom > view.top && card.top < view.bottom;
    };
    for (let top = 0; !inView() && top < grid.scrollHeight; top += grid.clientHeight / 2) {
      grid.scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    if (!inView()) grid.scrollTop = 0; // the first row may need longer to be drawn than it was in view
    return inView();
  }, selector), { timeout: 30_000 }).toBe(true);
  return ctx.window.locator(selector).first();
}
async function open(name) {
  const card = await cardOf(name);
  await card.scrollIntoViewIfNeeded();
  await card.dblclick();
  await expect(layer("preview")).toBeVisible({ timeout: 10_000 });
}
async function close() {
  await ctx.window.keyboard.press("Escape");
  await expect(viewport()).toHaveCount(0);
}
test.afterEach(async () => {
  if (ctx && await viewport().count()) await close();
});

// The middle of the window, as it is on screen.
const capture = () => ctx.app.evaluate(async ({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0];
  const [w, h] = win.getContentSize();
  const image = await win.webContents.capturePage({ x: Math.round(w / 2 - 260), y: Math.round(h / 2 - 160), width: 520, height: 320 });
  return image.toBitmap().toString("base64");
});
function difference(a, b) {
  const [x, y] = [Buffer.from(a, "base64"), Buffer.from(b, "base64")];
  expect(x.length).toBe(y.length);
  let sum = 0, counted = 0;
  for (let i = 0; i < x.length; i += 4) for (let c = 0; c < 3; c++) { sum += Math.abs(x[i + c] - y[i + c]); counted++; }
  return sum / counted;
}

// How far what is on screen is from an <img> of the same photo in its place.
async function differenceFromImg(name) {
  const source = references[name] || photos[name];
  await ctx.window.mouse.move(2, 400);
  await ctx.window.waitForTimeout(400);   // the controls fade
  await frames();
  const drawn = await capture();
  await viewport().evaluate(async (el, src) => {
    const preview = el.querySelector("[data-lightbox-layer='preview']");
    const reference = new Image();
    reference.id = "reference";
    reference.src = src;
    await reference.decode().catch(() => {});
    reference.style.cssText = preview.style.cssText;
    reference.className = preview.className;
    el.append(reference);
    for (const other of el.querySelectorAll("[data-lightbox-layer]")) other.dataset.was = other.style.visibility;
    for (const other of el.querySelectorAll("[data-lightbox-layer]")) other.style.visibility = "hidden";
  }, `media://${source.split("/").map(encodeURIComponent).join("/")}`);
  await ctx.window.waitForTimeout(800);
  const reference = await capture();
  await viewport().evaluate((el) => {
    el.querySelector("#reference").remove();
    for (const other of el.querySelectorAll("[data-lightbox-layer]")) other.style.visibility = other.dataset.was;
  });
  await frames();
  return difference(drawn, reference);
}

async function expectOnGpu() {
  test.skip(!gpu, "no WebGPU here");
  await expect(layer("gpu")).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  await expect(layer("detail")).toHaveCount(0);
}

for (const [name, what] of [
  ["full", "a JPEG past 20 MP, 4:4:4 colour"],
  ["half", "a JPEG past 20 MP, 4:2:0 colour"],
  ["wide", "a JPEG in Display P3"],
  ["turned", "a JPEG turned by its EXIF orientation"],
  ["small", "a JPEG under 20 MP"],
  ["progressive", "a progressive JPEG"],
  ["heic", "HEIC"],
  ["png", "PNG"],
  ["tiff", "TIFF"],
]) {
  test(`a photo is drawn on the GPU as an <img> would show it: ${what}`, async () => {
    await open(name);
    await expectOnGpu();
    // Shown small both sharpen differently; the colours and the layout are what count.
    expect(await differenceFromImg(name)).toBeLessThan(5);
    // Past 1:1, not at it: there the GPU layer puts the photo on whole pixels
    // (one of its pixels per screen pixel) and an <img> keeps its fraction of
    // one, so on a 1x display every <img> pixel is a mix of its neighbours.
    await viewport().dblclick({ position: { x: 500, y: 350 } });
    await viewport().dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 });
    expect(await differenceFromImg(name)).toBeLessThan(4);
  });
}

// Counts the frames in which the GPU layer isn't showing; stop() → how many.
async function watchGpuLayer() {
  await ctx.window.evaluate(() => {
    window.__hidden = 0;
    const watch = () => {
      const canvas = document.querySelector("[data-lightbox-layer='gpu']");
      if (!canvas || getComputedStyle(canvas).visibility !== "visible") window.__hidden++;
      window.__watch = requestAnimationFrame(watch);
    };
    watch();
  });
  return { stop: () => ctx.window.evaluate(() => { cancelAnimationFrame(window.__watch); return window.__hidden; }) };
}
const scale = () => layer("preview").evaluate((image) => Number(/scale\(([^)]+)\)/.exec(image.style.transform)?.[1] || 0));

test("zooming, it is sharp from the first frame and never gives way to the preview", async () => {
  await open("full");
  await expectOnGpu();
  const watching = await watchGpuLayer();
  const fitted = await scale();
  await viewport().dblclick({ position: { x: 500, y: 350 } });
  await expect.poll(scale).not.toBe(fitted);
  await frames();
  const first = await capture();
  await ctx.window.waitForTimeout(700);
  expect(difference(first, await capture())).toBeLessThan(2);

  // Wheel, drag, and back.
  await viewport().dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 });
  await frames();
  const box = await viewport().boundingBox();
  await ctx.window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 });
  await ctx.window.mouse.up();
  await clickLightboxControl(ctx.window, ctx.window.getByTitle(/reset to fit/i));
  await expect.poll(scale).toBeCloseTo(fitted, 5);
  expect(await watching.stop()).toBe(0);
  expect(await differenceFromImg("full")).toBeLessThan(5);

  // It keeps its place when the window and the details change its room.
  await ctx.app.evaluate(({ BrowserWindow }) => { const [w, h] = BrowserWindow.getAllWindows()[0].getContentSize(); BrowserWindow.getAllWindows()[0].setContentSize(w - 120, h - 80); });
  await ctx.window.keyboard.press("i");
  await expect(ctx.window.getByTestId("lightbox-info")).toBeVisible();
  expect(await differenceFromImg("full")).toBeLessThan(5);
  await ctx.window.keyboard.press("i");
  const interfaceScale = (factor) => ctx.app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f), factor);
  await interfaceScale(1.25);
  try {
    await ctx.window.waitForTimeout(300);
    expect(await differenceFromImg("full")).toBeLessThan(5);
  } finally {
    await interfaceScale(1);
  }
});

test("a photo under 20 MP, too, is sharp from the first frame of a zoom, at every step", async () => {
  await open("small");
  await expectOnGpu();
  const watching = await watchGpuLayer();
  for (const zoom of [
    () => viewport().dblclick({ position: { x: 500, y: 350 } }),
    () => viewport().dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 }),
    () => viewport().dispatchEvent("wheel", { deltaY: 200, clientX: 400, clientY: 300 }),
  ]) {
    const before = await scale();
    await zoom();
    await expect.poll(scale).not.toBe(before);
    await frames();
    const first = await capture();
    await ctx.window.waitForTimeout(500);
    expect(difference(first, await capture())).toBeLessThan(2);
  }
  expect(await watching.stop()).toBe(0);
});

test("a late GPU readback from the previous photo cannot clear the current canvas", async () => {
  test.skip(!gpu, "no WebGPU here");
  const w = ctx.window;
  // Let the first photo finish its real GPU probe, but hold the result
  // until the second photo has set up and drawn on the same canvas.
  await w.evaluate(() => {
    const map = GPUBuffer.prototype.mapAsync;
    let resume;
    const gate = new Promise((resolve) => { resume = resolve; });
    const probe = {
      waiting: false,
      release() {
        GPUBuffer.prototype.mapAsync = map;
        resume();
      },
    };
    window.__photoProbe = probe;
    GPUBuffer.prototype.mapAsync = async function (...args) {
      if (args[0] !== GPUMapMode.READ) return map.apply(this, args);
      GPUBuffer.prototype.mapAsync = map;
      const value = await map.apply(this, args);
      probe.waiting = true;
      await gate;
      return value;
    };
  });
  try {
    await open("full");
    await w.waitForFunction(() => window.__photoProbe.waiting, null, { timeout: 15_000 });
    await clickLightboxControl(w, w.locator(".lightbox-filmstrip").getByTitle("small.jpg", { exact: true }));
    await expect(w.locator("[data-lightbox-title]")).toHaveText("small.jpg");
    await expectOnGpu();
  } finally {
    await w.evaluate(() => {
      window.__photoProbe.release();
      delete window.__photoProbe;
    });
  }
  // A stale unconfigure is noticed when the next frame is drawn.
  await frames();
  const fitted = await scale();
  await viewport().dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 });
  await expect.poll(scale).not.toBe(fitted);
  await frames();
  await expectOnGpu();
  expect(await differenceFromImg("small")).toBeLessThan(5);
  await close();
  await expect.poll(live, { timeout: 10_000 }).toBe(0);
});

test("stepping through quickly shows the photo stopped at, and gives the others back", async () => {
  await open("full");
  await expectOnGpu();
  // Away and back, away from the end it is at.
  const [at, of] = (await viewport().locator("xpath=..").textContent()).match(/(\d+) \/ (\d+)/).slice(1).map(Number);
  const [away, back] = at > of / 2 ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
  // A held arrow returning to a known GPU photo only mounts its preview.
  await ctx.window.keyboard.press(away);
  await expect(layer("preview")).not.toHaveAttribute("alt", "full");
  await ctx.window.evaluate((key) => window.dispatchEvent(new KeyboardEvent("keydown", {
    key, code: key, repeat: true, bubbles: true, cancelable: true,
  })), back);
  await expect(layer("preview")).toHaveAttribute("alt", "full");
  await expect(layer("gpu")).toHaveCount(0);
  await ctx.window.keyboard.up(back);
  await expectOnGpu();
  for (const key of [away, away, back, back, away, back, away, back]) {
    await ctx.window.keyboard.press(key);
    await ctx.window.waitForTimeout(40);
  }
  await expectOnGpu();
  expect(await differenceFromImg("full")).toBeLessThan(5);
  await close();
  // Every surface the decoder made has been given back, the photo's own too.
  await expect.poll(live, { timeout: 10_000 }).toBe(0);
});

test("a transparent photo, which the decoder turns down, and an animation are the <img> they always were", async () => {
  await open("transparent");
  await expect(layer("detail")).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  await open("gif");
  await expect(layer("detail")).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  await expect.poll(live, { timeout: 10_000 }).toBe(0);
});

test("a photo outside the library is not opened", async () => {
  const outside = path.join(fs.mkdtempSync(path.join(os.homedir(), ".afterframe-e2e-")), "outside.jpg");
  try {
    fs.copyFileSync(photos.full, outside);
    const ask = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.largeImageOpen({ token: crypto.randomUUID(), path: p }), file);
    expect(await ask(outside)).toBeNull();
    expect(await ask(photos.full)).toMatchObject({ width: LARGE[0], height: LARGE[1], orientation: 1 });
  } finally {
    fs.rmSync(path.dirname(outside), { recursive: true, force: true });
  }
  await expect.poll(live, { timeout: 10_000 }).toBe(0);
});

test("a zoomed canvas never shrinks to a sharp patch within the returning preview", async () => {
  await ctx.window.emulateMedia({ reducedMotion: "no-preference" });
  const card = await cardOf("full");
  await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await open("full");
  await expectOnGpu();
  await viewport().dblclick({ position: { x: 500, y: 350 } });
  await expect(ctx.window.locator("[data-lightbox-photo]")).toHaveAttribute("data-lightbox-photo", "zoomed");
  await expect(layer("gpu")).toHaveCSS("opacity", "1");
  // Read the very first frame of the exit, before a slow runner can miss it.
  const result = await layer("gpu").evaluate((canvas) => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return [canvas.closest("[data-layer]").dataset.photoMotion, getComputedStyle(canvas).opacity,
      getComputedStyle(document.querySelector('[data-lightbox-layer="preview"]')).visibility];
  });
  expect(result).toEqual(["return", "0", "visible"]);
  await expect(viewport()).toHaveCount(0);
});

test("when the GPU goes away the photo becomes an <img>", async () => {
  await open("half");
  await expectOnGpu();
  await ctx.app.evaluate(({ app }) => process.kill(app.getAppMetrics().find((m) => m.type === "GPU").pid, "SIGKILL"));
  await expect(layer("detail")).toHaveCSS("visibility", "visible", { timeout: 20_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  // The next photo is drawn on the GPU that took its place.
  await open("full");
  await expectOnGpu();
  expect(await differenceFromImg("full")).toBeLessThan(5);
});

// ── HDR ──

// The display under the window, as far as the page and the app can tell: how
// many times SDR white it shows. The machines the specs run on have no HDR.
async function display(headroom) {
  await ctx.app.evaluate(({ ipcMain }, value) => {
    ipcMain.removeHandler("app:large-image-headroom");
    ipcMain.handle("app:large-image-headroom", () => value);
  }, headroom);
  await ctx.window.evaluate((high) => {
    const prototype = MediaQueryList.prototype;
    if (!window.__display) {
      const { get } = Object.getOwnPropertyDescriptor(prototype, "matches");
      window.__display = { listeners: new Set() };
      Object.defineProperty(prototype, "matches", {
        configurable: true,
        get() { return this.media === "(dynamic-range: high)" ? window.__display.high : get.call(this); },
      });
      prototype.addEventListener = function (type, listener, ...rest) {
        if (this.media === "(dynamic-range: high)") window.__display.listeners.add(listener);
        return EventTarget.prototype.addEventListener.call(this, type, listener, ...rest);
      };
    }
    window.__display.high = high;
    for (const listener of window.__display.listeners) listener();
  }, headroom > 1);
}

// Reads the brightest there is in what the page last drew in HDR, in SDR whites:
// a screenshot has no more than white.
async function lightDrawn() {
  await ctx.window.evaluate(() => {
    if (window.__light) { window.__light.read = null; return; }
    const light = window.__light = { read: null };
    const { configure, getCurrentTexture } = GPUCanvasContext.prototype;
    const { submit } = GPUQueue.prototype;
    let device, texture, format;
    GPUCanvasContext.prototype.configure = function (options) {
      ({ device, format } = options);
      texture = null;   // the photo before's
      return configure.call(this, { ...options, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    };
    GPUCanvasContext.prototype.getCurrentTexture = function () { texture = getCurrentTexture.call(this); return texture; };
    GPUQueue.prototype.submit = function (commands) {
      submit.call(this, commands);
      if (!texture || format !== "rgba16float") return;
      const drawn = texture, { width, height } = drawn, bytesPerRow = Math.ceil(width * 8 / 256) * 256;
      texture = null;
      const buffer = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture: drawn }, { buffer, bytesPerRow }, [width, height]);
      submit.call(this, [encoder.finish()]);
      buffer.mapAsync(GPUMapMode.READ).then(() => {
        const values = new Float16Array(buffer.getMappedRange());
        let brightest = 0;
        for (let i = 0; i < values.length; i += 4) brightest = Math.max(brightest, values[i], values[i + 1], values[i + 2]);
        light.read = brightest <= 0.04045 ? brightest / 12.92 : ((brightest + 0.055) / 1.055) ** 2.4;
        buffer.destroy();
      });
    };
  });
  return () => ctx.window.evaluate(() => window.__light.read);
}

test("on an HDR display a photo's highlights are brighter than white, as far as the display goes", async () => {
  test.skip(!gpu, "no WebGPU here");
  await display(16);
  const light = await lightDrawn();
  await open("gainmap");
  await expectOnGpu();
  await expect(layer("gpu")).toHaveAttribute("data-hdr", "true");
  expect(await layer("gpu").evaluate((canvas) => canvas.getContext("webgpu").getConfiguration().toneMapping.mode)).toBe("extended");
  await expect.poll(light).toBeGreaterThan(7.5);
  // Turned upright, and all that isn't a highlight as the SDR picture has it.
  expect(await differenceFromImg("gainmap")).toBeLessThan(5);
  // The display is turned up, which leaves less over white.
  await display(3);
  await expect.poll(light).toBeLessThan(3.05);
  expect(await light()).toBeGreaterThan(2.9);
  expect(await differenceFromImg("gainmap")).toBeLessThan(5);
  await close();

  await display(16);
  await open("pq");
  await expectOnGpu();
  await expect.poll(light).toBeGreaterThan(3.9);
  expect(await light()).toBeLessThan(4.1);
});

test("the photo changes with the display the window is on", async () => {
  test.skip(!gpu, "no WebGPU here");
  await display(1);
  await open("gainmap");
  await expectOnGpu();
  await expect(layer("gpu")).toHaveAttribute("data-hdr", "false");
  await display(8);
  await expect(layer("gpu")).toHaveAttribute("data-hdr", "true");
  await expectOnGpu();
  await display(1);
  await expect(layer("gpu")).toHaveAttribute("data-hdr", "false");
  await expectOnGpu();
  expect(await differenceFromImg("gainmap")).toBeLessThan(5);
});

test("what has no HDR, or can't be read as HDR, is shown as ever", async () => {
  test.skip(!gpu, "no WebGPU here");
  await display(8);
  await open("small");
  await expectOnGpu();
  await expect(layer("gpu")).toHaveAttribute("data-hdr", "false");
  await close();
  // Chromium reads this gain map, the decoder doesn't: only for HDR is it an <img>.
  await display(1);
  await open("ultrahdr");
  await expectOnGpu();
  await display(8);
  await expect(layer("detail")).toBeVisible({ timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  await display(1);
  // No SDR picture in it to draw: Chromium makes one.
  await open("pq");
  await expect(layer("detail")).toBeVisible({ timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  await expect.poll(live, { timeout: 10_000 }).toBe(0);
});
