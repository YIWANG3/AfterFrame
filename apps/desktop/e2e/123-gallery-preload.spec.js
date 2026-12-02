// Thumbnails load 600px before they scroll into view (PreviewImage's
// IntersectionObserver), and no further. They used to wait until they were on
// screen: the <img> was also loading="lazy", and the browser's own look-ahead
// is cut off by body's overflow: clip (#340) and #root's clip-path.
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");

const STEMS = Array.from({ length: 80 }, (_, i) => `preload-${String(i + 1).padStart(2, "0")}`);

let ctx;

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "gallery-preload",
    prepareCatalog: (dir) => cloneAssets(dir, STEMS),
  });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("thumbnails just below the fold load before they are scrolled to", async () => {
  const { window } = ctx;
  // Cards wholly below the window's bottom edge, by how far their top is under it.
  const below = () => window.evaluate(() => {
    const scroll = document.querySelector('[data-testid="gallery-scroll"]');
    const bottom = scroll.getBoundingClientRect().bottom;
    const cards = [...document.querySelectorAll("[data-gallery-item='true']")]
      .map((card) => ({ img: card.querySelector("img"), under: card.getBoundingClientRect().top - bottom }));
    const near = cards.filter((card) => card.under > 0 && card.under < 500);
    const far = cards.filter((card) => card.under > 700);
    return {
      scrollTop: scroll.scrollTop,
      near: near.length,
      nearLoaded: near.filter(({ img }) => img?.complete && img.naturalWidth > 0).length,
      far: far.length,
      farMounted: far.filter(({ img }) => img).length,
    };
  });

  await expect.poll(async () => {
    const { near, nearLoaded } = await below();
    return near > 0 && nearLoaded === near;
  }, { timeout: 10_000 }).toBe(true);
  const { scrollTop, far, farMounted } = await below();
  expect(scrollTop).toBe(0);
  expect(far).toBeGreaterThan(0);
  expect(farMounted).toBe(0);
});
