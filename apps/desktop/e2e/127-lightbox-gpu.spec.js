// A large JPEG (20 MP and up) in the lightbox on Apple silicon: the original is
// decoded natively and drawn on the GPU (electron/ipc/largeImage.js,
// src/components/lightbox/), so it stays sharp while the view moves. It looks
// like the <img> every other photo gets, in its colours and orientation too;
// and whatever can't be drawn this way is that <img>.
//
// What is on screen is compared with an <img> of the same file laid over the
// same place, both captured off the window: a surface Chromium can't read draws
// black without an error anywhere.

const fs = require("node:fs");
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

// [width, height]: past 20 MP, and not a size a 3:2 sensor has, so a picture
// turned or stretched can't look right.
const LARGE = [5600, 3760];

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
  await save("small", [4000, 3000], "#404080", {});
  ctx = await launchApp({ testName: "lightbox-gpu" });
  await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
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

async function open(name) {
  const card = ctx.window.locator(byImagePath(photos[name])).first();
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
  }, `media://${photos[name].split("/").map(encodeURIComponent).join("/")}`);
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
  ["full", "4:4:4 colour"],
  ["half", "4:2:0 colour"],
  ["wide", "Display P3"],
  ["turned", "turned by its EXIF orientation"],
]) {
  test(`a large JPEG is drawn on the GPU as an <img> would show it: ${what}`, async () => {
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

test("zooming, it is sharp from the first frame and never gives way to the preview", async () => {
  await open("full");
  await expectOnGpu();
  await ctx.window.evaluate(() => {
    window.__hidden = 0;
    const watch = () => {
      const canvas = document.querySelector("[data-lightbox-layer='gpu']");
      if (!canvas || getComputedStyle(canvas).visibility !== "visible") window.__hidden++;
      window.__watch = requestAnimationFrame(watch);
    };
    watch();
  });
  const scale = () => layer("preview").evaluate((image) => Number(/scale\(([^)]+)\)/.exec(image.style.transform)?.[1] || 0));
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
  expect(await ctx.window.evaluate(() => { cancelAnimationFrame(window.__watch); return window.__hidden; })).toBe(0);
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

test("stepping through quickly shows the photo stopped at, and gives the others back", async () => {
  await open("full");
  await expectOnGpu();
  // Away and back, away from the end it is at.
  const [at, of] = (await viewport().locator("xpath=..").textContent()).match(/(\d+) \/ (\d+)/).slice(1).map(Number);
  const [away, back] = at > of / 2 ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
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

test("a smaller JPEG, and one the decoder refuses, are the <img> they always were", async () => {
  await open("small");
  await expect(layer("detail")).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
  await close();
  await open("progressive");
  await expect(layer("detail")).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  await expect(layer("gpu")).toHaveCount(0);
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
