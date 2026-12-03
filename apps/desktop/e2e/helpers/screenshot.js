const sharp = require("sharp");

// CDP's clipped Page.captureScreenshot temporarily presents the clipped surface
// in our transparent macOS Electron window. Polling locator.screenshot() makes
// the entire app visibly flicker. Capture the existing full surface through
// Electron, then crop the pixels without changing what the window displays.
async function captureElement(app, page, locator) {
  await locator.waitFor({ state: "visible" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const box = await locator.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (!box || box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0
    || box.x + box.width > viewport.width || box.y + box.height > viewport.height) {
    throw new Error("captureElement requires an element fully inside the visible viewport");
  }
  const browserWindow = await app.browserWindow(page);
  let dataUrl;
  try {
    dataUrl = await browserWindow.evaluate(async (win) =>
      (await win.webContents.capturePage()).toDataURL());
  } finally {
    await browserWindow.dispose();
  }
  const pixels = sharp(Buffer.from(dataUrl.split(",")[1], "base64"));
  const { width, height } = await pixels.metadata();
  if (!width || !height) {
    // capturePage() returns an empty image when the window is occluded,
    // minimized or not painted yet; say so instead of failing inside extract().
    throw new Error("captureElement: capturePage() returned an empty image — is the app window visible?");
  }
  const scaleX = width / viewport.width;
  const scaleY = height / viewport.height;
  const left = Math.floor(box.x * scaleX);
  const top = Math.floor(box.y * scaleY);
  return pixels.extract({
    left, top,
    width: Math.min(width, Math.ceil((box.x + box.width) * scaleX)) - left,
    height: Math.min(height, Math.ceil((box.y + box.height) * scaleY)) - top,
  }).png().toBuffer();
}

// What the editor shows of the picture a save writes: the composed output with
// margins, a ratio or a camera, else the crop (the whole photo without one).
// The layers, their masks and the straightened photo are in it, which
// sampleDisplayPixel (the photo's own canvas, not there in a frame) has none of.
// For the Text, Frame and LUT tools, where the output is on screen whole (LUT:
// without its layers);
// deselect first, or the selection's handles are in the picture too. Returns
// (fx, fy) => [r, g, b], 0..1 across that picture.
async function captureComposed(app, page) {
  const view = page.locator("[data-editor-viewport]");
  const rect = await page.evaluate(() => {
    const s = window.__afterframeTest.getState();
    const pad = s.canvasPad || {};
    const framed = !!(pad.top || pad.right || pad.bottom || pad.left || s.canvasAspect || s.canvasMockup);
    return framed ? s.outputRect : s.outputContentRect;
  });
  if (!rect) throw new Error("captureComposed: the editor shows no picture yet");
  const box = await view.boundingBox();
  const { data, info } = await sharp(await captureElement(app, page, view))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const kx = info.width / box.width, ky = info.height / box.height;
  return (fx, fy) => {
    const x = Math.round((rect.x + fx * rect.width) * kx - 0.5);
    const y = Math.round((rect.y + fy * rect.height) * ky - 0.5);
    if (x < 0 || y < 0 || x >= info.width || y >= info.height) {
      throw new Error(`captureComposed: (${fx}, ${fy}) is outside the editor's viewport`);
    }
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
}

// One pixel of it. Each call takes a screenshot: for more than a few, sample
// one captureComposed().
async function sampleComposedPixel(app, page, fx, fy) {
  return (await captureComposed(app, page))(fx, fy);
}

module.exports = { captureElement, captureComposed, sampleComposedPixel };
