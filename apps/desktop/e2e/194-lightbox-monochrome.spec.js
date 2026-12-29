// Black and white lasts for one lightbox visit. Only the large photo
// changes colour, including when its full-resolution layer takes over.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, callTool, atCiWindow } = require("./helpers/app");
const { lightbox, clickLightboxControl, revealLightboxControl, pinLightboxControls } = require("./helpers/lightbox");
const { captureElement } = require("./helpers/screenshot");
const { readRaw, pixelAt } = require("./helpers/pixels");

async function center(file) {
  const raw = await readRaw(file);
  return pixelAt(raw, Math.floor(raw.width / 2), Math.floor(raw.height / 2)).slice(0, 3);
}

async function zoomIn(stage) {
  const box = await stage.boundingBox();
  await stage.dispatchEvent("wheel", { deltaY: -100, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  await expect(stage.locator("[data-lightbox-photo]")).toHaveAttribute("data-lightbox-photo", "zoomed");
}

// The orange fixture has a bright midtone at the center. Exclude a blank
// or loading frame, which could also have three equal channels.
function isGray(rgb) {
  return Math.min(...rgb) > 60 && Math.max(...rgb) < 210 && Math.max(...rgb) - Math.min(...rgb) <= 3;
}
const isColor = (rgb) => Math.max(...rgb) - Math.min(...rgb) > 60;
const toggle = (w) => w.getByRole("button", { name: "Black and white preview", includeHidden: true });
// What a button of the bar does now, and its key, in words under it while the pointer is on it.
const tipOf = (button) => button.locator(".lightbox-tip");
const firstPhoto = (w) => galleryCards(w).and(w.locator('[data-asset-type="image"]')).first();

test("preview, zoom and detail go gray while thumbnails, original and export stay in color", async () => {
  const { app, window: w, userDataDir, mcpPort } = await launchApp({ testName: "monochrome-detail", lightboxGpu: false });
  try {
    await w.locator("[data-toolbar-search]").fill("002-orange");
    await expect(galleryCards(w)).toHaveCount(1);
    const card = firstPhoto(w);
    await expect(card).toHaveAttribute("data-image-path", /002-orange\.jpg$/);
    await expect(card).toBeVisible({ timeout: 15_000 });
    const id = await card.getAttribute("data-asset-id");
    const file = await card.getAttribute("data-image-path");
    const original = fs.readFileSync(file);
    await card.dblclick();
    await pinLightboxControls(w);
    const stage = lightbox(w).locator("[data-lightbox-viewport]");
    const detail = stage.locator('[data-lightbox-layer="detail"]');
    const sample = async (locator) => center(await captureElement(app, w, locator));
    await expect(toggle(w)).toHaveAttribute("aria-pressed", "false");
    await expect(detail).toHaveCSS("visibility", "visible");
    await expect.poll(async () => isColor(await sample(stage))).toBe(true);
    await toggle(w).click();
    await expect(toggle(w)).toHaveAttribute("aria-pressed", "true");
    await expect(tipOf(toggle(w))).toHaveText("Show in color");
    await expect(tipOf(toggle(w))).toBeVisible();
    await expect.poll(async () => isGray(await sample(stage))).toBe(true);
    await expect.poll(async () => isColor(await sample(lightbox(w).locator('[data-on="true"] img')))).toBe(true);

    await zoomIn(stage);
    await expect(detail).toHaveCSS("visibility", "visible");
    await expect.poll(async () => isGray(await sample(stage))).toBe(true);
    const output = await callTool(mcpPort, "export_assets", {
      asset_ids: [id], dest_dir: path.join(userDataDir, "export"), format: "png",
    });
    expect(output.exported).toBe(1);
    expect(await center(output.results[0].path)).toEqual(await center(original));
    await toggle(w).click();
    await expect.poll(async () => isColor(await sample(stage))).toBe(true);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await expect.poll(async () => isColor(await sample(card.locator("img").first()))).toBe(true);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the switch follows photos, skips videos and resets when the lightbox closes", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "monochrome-session" });
  try {
    const stage = lightbox(w).locator("[data-lightbox-viewport]");
    // Require the native layer where this build and machine support it.
    const gpu = process.platform === "darwin" && await w.evaluate(async () =>
      Boolean(window.mediaWorkspace.largeImageOpen && await navigator.gpu?.requestAdapter()));
    const fullSize = stage.locator(gpu ? '[data-lightbox-layer="gpu"]' : '[data-lightbox-layer="detail"]');
    const pick = async (title) => {
      const strip = lightbox(w).locator(".lightbox-filmstrip");
      await revealLightboxControl(w, strip);
      await strip.getByTitle(title, { exact: true }).click();
      await expect(lightbox(w).locator("[data-lightbox-title]")).toHaveText(title);
      if (title.endsWith(".jpg")) await expect(fullSize).toBeVisible({ timeout: 15_000 });
    };
    const sample = async () => center(await captureElement(app, w, stage));
    await firstPhoto(w).dblclick();
    await pick("002-orange.jpg");
    await clickLightboxControl(w, toggle(w));
    await expect.poll(async () => isGray(await sample())).toBe(true);
    await zoomIn(stage);
    await expect(fullSize).toBeVisible();
    await expect.poll(async () => isGray(await sample())).toBe(true);
    await pick("004-green.jpg");
    await expect(toggle(w)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => isGray(await sample())).toBe(true);
    await pick("z-sample-video.mp4");
    await expect(toggle(w)).toHaveCount(0);
    await expect(stage.locator("[data-lightbox-photo]")).toHaveCount(0);
    await pick("002-orange.jpg");
    await expect(toggle(w)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => isGray(await sample())).toBe(true);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await firstPhoto(w).dblclick();
    await expect(toggle(w)).toHaveAttribute("aria-pressed", "false");
    await pick("002-orange.jpg");
    await expect.poll(async () => isColor(await sample())).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("at 125% with Details open the photo title and controls still fit", async () => {
  const ctx = await launchApp({ testName: "monochrome-narrow" });
  const { app, window: w, userDataDir } = ctx;
  try {
    await atCiWindow(ctx, async () => {
      await w.evaluate(() => window.mediaWorkspace.setUiScale(1.25));
      await w.waitForFunction(() => innerWidth < 830);
      await firstPhoto(w).dblclick();
      await clickLightboxControl(w, w.getByTestId("lightbox-info-toggle"));
      const pane = w.getByTestId("lightbox-info");
      await expect(pane).toBeVisible();
      await clickLightboxControl(w, toggle(w));
      await expect(toggle(w)).toHaveAttribute("aria-pressed", "true");
      const title = await lightbox(w).locator("[data-lightbox-title]").boundingBox();
      const edit = lightbox(w).getByRole("button", { name: /^Edit/, includeHidden: true });
      await expect(tipOf(edit)).toHaveText(/^Edit/);
      await expect(tipOf(edit).locator("kbd")).toHaveText("E");
      const action = await edit.boundingBox();
      const close = await lightbox(w).locator("[data-lightbox-dismiss]").boundingBox();
      expect(action.width).toBeCloseTo(action.height, 0);
      expect(title.width).toBeGreaterThan(80);
      expect(title.x + title.width).toBeLessThan(action.x);
      expect(close.x + close.width).toBeLessThan((await pane.boundingBox()).x);
      await clickLightboxControl(w, lightbox(w).getByRole("button", { name: /^Info/, includeHidden: true }));
      await expect(pane).toHaveCount(0);
    });
  } finally {
    await closeApp(app, userDataDir);
  }
});
