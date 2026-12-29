// #707. File Actions in the grid's menu sends just one photo. The last test
// uses the OS clipboard and a real Chromium paste event, serialized by
// playwright.config.js with the other clipboard specs.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait, waitForEditor, closeEditor, dismissToasts } = require("./helpers/app");
const { lightbox, pinLightboxControls } = require("./helpers/lightbox");
const { turnHeifClockwise, writeExif, readExif } = require("./helpers/images");
const { hasFileClipboard, readClipboardFiles, clearClipboard } = require("./helpers/clipboard");

sharp.cache(false);
const solid = (width, height, background) => sharp({ create: { width, height, channels: 4, background } });
const card = (w, name) => galleryCards(w).and(w.locator('[data-image-path$="' + name + '"]'));
const toast = (w, text) => w.getByTestId("toast-card").filter({ hasText: text });

async function command(w, name, words = { files: "File Actions", copy: "Copy Small Image" }) {
  await card(w, name).click({ button: "right" });
  const menu = w.getByTestId("gallery-context-menu");
  await menu.getByText(words.files, { exact: true }).hover();
  return menu.getByRole("button", { name: words.copy });
}

async function captureImages(app) {
  // Keep the actual NativeImage. A failed command must leave it alone.
  await app.evaluate(({ clipboard }) => {
    globalThis.__copies = [];
    clipboard.writeImage = (image) => { globalThis.__copies.push(image); };
    clipboard.readImage = () => globalThis.__copies.at(-1);
  });
}

async function captured(app) {
  const images = await app.evaluate(() => globalThis.__copies.map((v) => v.toPNG().toString("base64")));
  return images.map((data) => sharp(Buffer.from(data, "base64")));
}

async function menuShots(w) {
  if (!process.env.AF_EXPORT_SHOTS) return;
  const menu = w.getByTestId("gallery-context-menu");
  const sub = menu.locator("[data-submenu]");
  for (const theme of ["dark", "light"]) {
    await menu.evaluate((el, value) => { el.ownerDocument.documentElement.dataset.theme = value; }, theme);
    await sub.screenshot({ path: path.join(process.env.AF_EXPORT_SHOTS, "copy-small-" + theme + ".png"), animations: "disabled" });
  }
}

test("a single image, a missing original and a turned HEIC, in Chinese too", async () => {
  const { app, window: w, userDataDir, mcpPort } = await launchApp({ testName: "copy-grid", catalogFixture: "empty", lightboxGpu: false });
  try {
    await captureImages(app);
    const dir = path.join(fs.realpathSync.native(userDataDir), "photos");
    fs.mkdirSync(dir);
    const photo = path.join(dir, "view.jpg");
    const phone = path.join(dir, "phone.heic");
    await solid(6000, 4000, "#ec7023").jpeg().toFile(photo);
    fs.copyFileSync(path.join(__dirname, "fixtures/heic/iphone-style.heic"), phone);
    turnHeifClockwise(phone);
    await sharp(Buffer.concat([Buffer.alloc(4800), Buffer.alloc(4800, 255)]), {
      raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    }).webp({ loop: 0 }).toFile(path.join(dir, "moving.webp"));
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await expect(galleryCards(w)).toHaveCount(3);
    await expect(await command(w, "moving.webp")).toBeDisabled();
    await w.keyboard.press("Escape");
    const copy = await command(w, "view.jpg");
    await expect(copy).toBeEnabled();
    await menuShots(w);
    await copy.click();
    await expect(toast(w, "Copied 1600 × 1067 px")).toBeVisible({ timeout: 20_000 });
    const [image] = await captured(app);
    expect(await image.metadata()).toMatchObject({ width: 1600, height: 1067 });
    await card(w, "view.jpg").click();
    await w.keyboard.press("ControlOrMeta+a");
    await expect(await command(w, "view.jpg")).toBeDisabled();
    await w.keyboard.press("Escape");
    await card(w, "view.jpg").click();
    const offline = await command(w, "view.jpg");
    fs.renameSync(photo, path.join(userDataDir, "offline.jpg"));
    await offline.click();
    await expect(toast(w, "Original missing or offline")).toBeVisible();
    expect(await captured(app)).toHaveLength(1);
    await dismissToasts(w);
    await card(w, "phone.heic").click();
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await (await command(w, "phone.heic", { files: "文件操作", copy: "复制小图" })).click();
    await expect(toast(w, "已复制 533 × 800 像素")).toBeVisible({ timeout: 20_000 });
    const images = await captured(app);
    expect(images).toHaveLength(2);
    expect(await images[1].metadata()).toMatchObject({ width: 533, height: 800 });
    expect(fs.readdirSync(dir).sort()).toEqual(["moving.webp", "phone.heic"]);
  } finally { await closeApp(app, userDataDir); }
});

test("the saved edit is copied in colour, also after a look at it in black and white, which has no copy of its own", async () => {
  const { app, window: w, userDataDir, mcpPort } = await launchApp({ testName: "copy-edit", catalogFixture: "empty", lightboxGpu: false });
  try {
    await captureImages(app);
    const dir = path.join(fs.realpathSync.native(userDataDir), "photos");
    fs.mkdirSync(dir);
    const file = path.join(dir, "orange.jpg");
    const edit = path.join(dir, "saved.jpg");
    await solid(1200, 800, "#ee5511").jpeg().toFile(file);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await card(w, "orange.jpg").click();
    await w.keyboard.press("e");
    await waitForEditor(w, { preview: true });
    await w.evaluate(() => window.__afterframeTest.loadRecipe({ geometry: { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } }));
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, edit);
    await w.getByRole("button", { name: "Save As…", exact: true }).click();
    await expect(toast(w, /^Saved/)).toBeVisible({ timeout: 20_000 });
    await closeEditor(w);
    await dismissToasts(w);
    const savedBytes = fs.readFileSync(edit);
    await card(w, "saved.jpg").dblclick();
    await pinLightboxControls(w);
    await lightbox(w).getByRole("button", { name: "Black and white preview" }).click();
    await expect(lightbox(w).getByRole("button", { name: "Copy Small Image" })).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await (await command(w, "saved.jpg")).click();
    await expect(toast(w, "Copied 600 × 400 px")).toBeVisible();
    const [image] = await captured(app);
    expect(await image.metadata()).toMatchObject({ width: 600, height: 400 });
    const [red, , blue] = await image.raw().toBuffer();
    expect(red - blue).toBeGreaterThan(160);
    expect(fs.readFileSync(edit).equals(savedBytes)).toBe(true);
  } finally { await closeApp(app, userDataDir); }
});

// Ask Chromium to paste into an editable target. This also checks what a
// receiving application sees, independent of the sender's NativeImage.
async function pastePng(app, w) {
  await w.evaluate(() => {
    const target = document.body.appendChild(document.createElement("div"));
    target.contentEditable = "true";
    target.focus();
    window.__pasted = null;
    target.addEventListener("paste", (event) => {
      event.preventDefault();
      const [file] = event.clipboardData.files;
      target.remove();
      if (file?.type !== "image/png") {
        window.__pasted = "no image";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { window.__pasted = reader.result; };
      reader.readAsDataURL(file);
    }, { once: true });
  });
  const win = await app.browserWindow(w);
  await win.evaluate((window) => window.webContents.paste());
  await w.waitForFunction(() => !!window.__pasted, null, { timeout: 10_000 });
  const url = await w.evaluate(() => window.__pasted);
  expect(url.startsWith("data:image/png;base64,")).toBe(true);
  return Buffer.from(url.split(",")[1], "base64");
}

test("native paste keeps alpha and orientation without exposing source files or metadata", async () => {
  test.skip(!hasFileClipboard, "requires a macOS or Windows system clipboard");
  const { app, window: w, userDataDir, mcpPort } = await launchApp({ testName: "copy-paste", catalogFixture: "empty", lightboxGpu: false });
  try {
    const dir = path.join(fs.realpathSync.native(userDataDir), "photos");
    fs.mkdirSync(dir);
    const file = path.join(dir, "edge.png");
    const edge = await solid(100, 600, "#10ea13").png().toBuffer();
    await solid(800, 600, "#e6231480").composite([{ input: edge, left: 0, top: 0 }])
      .withMetadata({ orientation: 6 }).toFile(file);
    writeExif(file, {
      "GPS:GPSLatitude": 12.25, "GPS:GPSLatitudeRef": "N", "GPS:GPSLongitude": 33.75, "GPS:GPSLongitudeRef": "E",
      "XMP-photoshop:City": "example",
    });
    const original = fs.readFileSync(file);
    expect(readExif(file)["GPS:GPSLatitude"]).toBeCloseTo(12.25);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await expect(card(w, "edge.png")).toBeVisible();
    await app.evaluate(({ clipboard }) => clipboard.writeText("before image"));
    await (await command(w, "edge.png")).click();
    await expect(toast(w, "Copied 600 × 800 px")).toBeVisible({ timeout: 15_000 });
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe("");
    expect(readClipboardFiles()).toEqual([]);
    const bytes = await pastePng(app, w);
    const pasted = sharp(bytes);
    const meta = await pasted.metadata();
    expect(meta).toMatchObject({ width: 600, height: 800, hasAlpha: true });
    expect(meta.iptc || meta.xmp).toBeFalsy();
    // AppKit can add a fresh EXIF directory even for a plain RGBA bitmap
    // with no metadata. Inspect every tag in the pasted file, allowing
    // only the colour space and the dimensions of the upright image.
    const received = path.join(userDataDir, "received.png");
    fs.writeFileSync(received, bytes);
    const tags = readExif(received);
    const technical = {
      "ExifIFD:ColorSpace": 1,
      "ExifIFD:ExifImageWidth": 600, "ExifIFD:ExifImageHeight": 800,
    };
    for (const [key, value] of Object.entries(tags)) {
      if (key === "SourceFile") continue; // ExifTool's input filename
      expect(Object.hasOwn(technical, key), key).toBe(true);
      expect(value, key).toBe(technical[key]);
    }
    const pixels = await pasted.raw().toBuffer();
    // Orientation 6 turns the opaque green left edge into the top edge.
    expect(pixels[1] - pixels[0]).toBeGreaterThan(150);
    const [red, , blue, alpha] = pixels.subarray(-4);
    expect(red - blue).toBeGreaterThan(150);
    expect(Math.abs(alpha - 128)).toBeLessThanOrEqual(1);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
    const broken = await command(w, "edge.png");
    fs.renameSync(file, path.join(userDataDir, "offline.png"));
    await app.evaluate(({ clipboard }) => clipboard.writeText("keep this"));
    await broken.click();
    await expect(toast(w, "Original missing or offline")).toBeVisible();
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe("keep this");
  } finally {
    try { clearClipboard(); } finally { await closeApp(app, userDataDir); }
  }
});
