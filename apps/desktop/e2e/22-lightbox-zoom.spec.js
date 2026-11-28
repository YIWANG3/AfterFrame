const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { clickLightboxControl } = require("./helpers/lightbox");

test.describe("Lightbox progressive zoom", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "lightbox-zoom" }));
  });

  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("uses the 512px preview for zoom but keeps detail visible while panning", async () => {
    const card = galleryCards(window).first();
    await expect(card).toBeVisible({ timeout: 10_000 });
    await card.dblclick();

    const viewport = window.locator("[data-lightbox-viewport='true']");
    const preview = viewport.locator("[data-lightbox-layer='preview']");
    await expect(preview).toBeVisible({ timeout: 5_000 });
    // A media:// URL into previews/ (on Windows its backslashes arrive as %5C).
    await expect(preview).toHaveAttribute("src", /(\/|%5C)previews(\/|%5C)/i);

    const detail = viewport.locator("[data-lightbox-layer='detail']");
    await expect(detail).toHaveCount(1);
    await expect(detail).toHaveCSS("visibility", "visible", { timeout: 5_000 });

    const initialTransform = await preview.evaluate((image) => image.style.transform);
    await viewport.dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 });
    await expect.poll(() => preview.evaluate((image) => image.style.transform)).not.toBe(initialTransform);

    await viewport.dispatchEvent("wheel", { deltaY: -20, clientX: 500, clientY: 350 });
    await expect(detail).toHaveCSS("visibility", "hidden");
    await expect(detail).toHaveCSS("visibility", "visible", { timeout: 5_000 });

    const detailTransformBeforePan = await detail.evaluate((image) => image.style.transform);
    const box = await viewport.boundingBox();
    await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await window.mouse.down();
    await window.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40);
    await expect(detail).toHaveCSS("visibility", "visible");
    await expect.poll(() => detail.evaluate((image) => image.style.transform)).not.toBe(detailTransformBeforePan);
    await window.mouse.up();

    // Unpinned, the zoom row comes out when the pointer reaches it.
    await clickLightboxControl(window, window.getByTitle(/reset to fit/i));
    await expect(detail).toHaveCSS("visibility", "visible", { timeout: 5_000 });
  });

  test("a wheel notch zooms one button step, however fast the wheel turns", async () => {
    const viewport = window.locator("[data-lightbox-viewport='true']");
    const preview = viewport.locator("[data-lightbox-layer='preview']");
    const scale = () => preview.evaluate((image) => Number(/scale\(([^)]+)\)/.exec(image.style.transform)?.[1] || 0));
    // The view paints on the next frame, so right after the reset above the
    // transform can still be the zoomed one: read once two reads agree.
    const frames = () => window.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const settledScale = async () => {
      let last = await scale();
      await expect.poll(async () => {
        await frames();
        const now = await scale();
        const same = now === last;
        last = now;
        return same;
      }).toBe(true);
      return last;
    };
    await expect.poll(scale).toBeGreaterThan(0);
    const fitted = await settledScale();

    // A Windows notch (deltaY 100) zooms by the + button's step, not four times over.
    await viewport.dispatchEvent("wheel", { deltaY: -100, clientX: 500, clientY: 350 });
    await expect.poll(scale).not.toBe(fitted);
    const notch = await settledScale();
    expect(notch / fitted).toBeCloseTo(1.35, 2);

    // A fast spin coalesced into one big delta zooms no further than one notch.
    await viewport.dispatchEvent("wheel", { deltaY: -1000, clientX: 500, clientY: 350 });
    await expect.poll(scale).not.toBe(notch);
    expect((await settledScale()) / notch).toBeCloseTo(1.35, 2);

    await clickLightboxControl(window, window.getByTitle(/reset to fit/i));
    await expect.poll(scale).toBeCloseTo(fitted, 5);
  });
});
