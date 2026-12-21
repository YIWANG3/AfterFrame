// The lightbox expands from the gallery, then goes back to the CURRENT
// photo. Observe real browser animations at creation so frame timing on a
// busy runner doesn't decide whether the card end of the move is seen.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { sqlite } = require("./helpers/sqlite");
const { lightbox } = require("./helpers/lightbox");

let ctx, w;
const cards = () => galleryCards(w);
const grid = () => w.getByTestId("gallery-scroll");
const picture = () => lightbox(w).locator('[data-lightbox-layer="preview"]');
const frames = () => w.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const settle = () => lightbox(w).evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true })
  .filter((a) => a.effect.getTiming().iterations === 1).map((a) => a.finished)));
const records = () => w.evaluate(() => window.photoAnimations);
const shot = async (name) => {
  if (process.env.AF_MOTION_SHOTS) {
    await expect(w.getByTestId("job-dock-card")).toHaveCount(0, { timeout: 25_000 });
    await w.screenshot({ path: path.join(process.env.AF_MOTION_SHOTS, name + ".png") });
  }
};

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "photo-motion", prepareCatalog(dir) {
    cloneAssets(dir, Array.from({ length: 60 }, (_, i) => "motion-" + i));
    // Keep the varied, original photos first and give them room to scroll.
    sqlite(path.join(dir, "catalog.sqlite3"), "UPDATE assets SET created_at='2000-01-01 00:00:00' WHERE asset_id LIKE 'image_motion_%'");
  } });
  w = ctx.window;
  await expect(cards().nth(1).locator("img").first()).toBeVisible({ timeout: 30_000 });
  await w.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keys, options) {
      const moves = this.hasAttribute("data-lightbox-photo");
      const animation = animate.call(this, keys, options);
      if (moves || this.matches('[data-layer="lightbox"]')) {
        const record = { moves, duration: animation.effect.getTiming().duration };
        if (moves) {
          // Measure the actual painted preview at the card end, including
          // CSS transform origin. Restore the clock before the browser paints.
          // Capture the gallery at this same instant: the cell may still
          // be resizing after a UI scale change.
          record.gallery = Array.from(document.querySelectorAll("[data-gallery-item]"), (card) => {
            const rect = card.firstElementChild.getBoundingClientRect();
            return { id: card.dataset.assetId, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          });
          const time = animation.currentTime;
          animation.currentTime = keys[0].transform.endsWith("scale(1)") ? record.duration : 0;
          const img = this.querySelector('[data-lightbox-layer="preview"]').getBoundingClientRect();
          record.x = img.left + img.width / 2;
          record.y = img.top + img.height / 2;
          animation.currentTime = time;
        }
        if (!moves && window.trackBacking) {
          window.trackBacking.push(["#root", ".noise-overlay"].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor));
          if (this.inert) animation.pause();
        }
        if (!moves && !this.inert) {
          window.previewAsked = Boolean(this.querySelector('[data-lightbox-layer="preview"]')?.getAttribute("src"));
        }
        window.photoAnimations.push(record);
      }
      return animation;
    };
  });
});
test.beforeEach(async () => {
  await w.emulateMedia({ reducedMotion: "no-preference" });
  await grid().evaluate((el) => { el.scrollTop = 0; window.photoAnimations = []; });
  await frames();
});
test.afterEach(async () => {
  if (await lightbox(w).count()) await close();
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

async function open() {
  await cards().first().dblclick();
  await expect(picture()).toBeVisible();
  await settle();
}
// The app leaves the opening move out when the preview needed more than 100 ms
// to load (fitted() in usePhotoMotion.js). On a busy runner drawing the lightbox
// takes longer than that by itself, even with the preview cached. Hold the page's
// clock while the photo opens, so the runner's speed can't use that time up.
async function openWithClockHeld() {
  await w.evaluate(() => {
    const now = performance.now();
    performance.now = () => now;
  });
  try {
    await open();
  } finally {
    await w.evaluate(() => { delete performance.now; });
  }
}
async function close(key = "Escape") {
  await w.keyboard.press(key);
  await expect(lightbox(w)).toHaveCount(0);
}
async function atCard(record, card) {
  const id = await card.getAttribute("data-asset-id");
  const target = record.gallery.find((c) => c.id === id);
  expect(Math.abs(record.x - target.x)).toBeLessThan(1);
  expect(Math.abs(record.y - target.y)).toBeLessThan(1);
}

test("continuous thumbnail and ring corners leave pills, pane clipping and the masked scroll edge alone", async () => {
  await cards().first().click();
  for (const [theme, scale] of [["dark", 1], ["light", 0.9], ["light", 1.25]]) {
    await w.evaluate(async ([theme, scale]) => {
      document.documentElement.dataset.theme = theme;
      await window.mediaWorkspace.setUiScale(scale);
    }, [theme, scale]);
    await expect.poll(() => w.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")))).toBe(scale);
    await frames();
    const result = await cards().first().evaluate((card) => {
      const split = document.querySelector('[data-testid="workspace-split"]');
      const edge = getComputedStyle(split, "::before");
      return {
        frame: getComputedStyle(card.firstElementChild).cornerShape,
        ring: getComputedStyle(card, "::after").cornerShape,
        pill: getComputedStyle(document.querySelector("[data-toolbar-search]")).cornerShape,
        pane: getComputedStyle(split).cornerShape,
        mask: edge.maskImage, blur: edge.backdropFilter,
      };
    });
    expect(result).toMatchObject({ frame: "squircle", ring: "squircle", pill: "round", pane: "round" });
    expect(result.mask).toContain("linear-gradient");
    expect(result.blur).toContain("blur");
    await grid().evaluate((el, value) => { el.scrollTop = value; }, theme === "light" ? 106 : 0);
    await frames();
    if (scale <= 1) await shot("corners-" + theme);
    await grid().evaluate((el) => { el.scrollTop = 0; });
  }
  await w.evaluate(() => { document.documentElement.dataset.theme = "dark"; return window.mediaWorkspace.setUiScale(1); });
  await expect.poll(() => w.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")))).toBe(1);
});

test("opens from the thumbnail, pages without replay and returns to the new card on Space", async () => {
  await openWithClockHeld();
  // The held clock would also hide a preview that is loaded late on purpose.
  expect(await w.evaluate(() => window.previewAsked)).toBe(true);
  const first = (await records()).filter((r) => r.moves);
  expect(first).toHaveLength(1);
  await atCard(first[0], cards().first());
  const src = await picture().getAttribute("src");
  await w.keyboard.press("ArrowRight");
  await expect(picture()).not.toHaveAttribute("src", src);
  await expect(picture()).toBeVisible();
  await settle();
  expect((await records()).filter((r) => r.moves)).toHaveLength(1);
  await close("Space");
  const all = await records();
  const moves = all.filter((r) => r.moves);
  expect(moves).toHaveLength(2);
  await atCard(moves[1], cards().nth(1));
  for (const r of all) expect(r.duration).toBeLessThanOrEqual(220);
});

test("an off-screen card fades out without scrolling the gallery back", async () => {
  await open();
  const end = await grid().evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    window.photoAnimations = [];
    return el.scrollTop;
  });
  expect(end).toBeGreaterThan(500);
  await frames();
  await close();
  expect(await records()).toEqual([{ moves: false, duration: expect.any(Number) }]);
  expect(await grid().evaluate((el) => el.scrollTop)).toBe(end);
});

test("closing during the entrance leaves no animation on the next open", async () => {
  await cards().first().click();
  await w.keyboard.press("Space");
  await expect(lightbox(w)).toBeAttached();
  await close();
  await open();
  await expect(picture()).toBeVisible();
  expect(await lightbox(w).evaluate((el) => el.getAnimations().length)).toBe(0);
});

test("the next keyboard shortcut works even before the exit finishes", async () => {
  await open();
  await w.keyboard.press("Escape");
  await w.keyboard.press("ControlOrMeta+k");
  await expect(w.getByTestId("quick-jump").getByRole("combobox")).toBeFocused();
  await expect(lightbox(w)).toHaveCount(0);
  await w.keyboard.press("Escape");
});

test("light mode keeps the gallery background and the next click reaches the gallery during dismissal", async () => {
  const original = await w.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    window.trackBacking = [];
    return ["#root", ".noise-overlay"].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor);
  });
  try {
    expect(original).not.toContain("rgb(0, 0, 0)");
    await open();
    await expect(w.locator("#root")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveAttribute("inert", "");
    expect(await w.evaluate(() => window.trackBacking)).toEqual([original, original]);
    await cards().nth(1).click({ timeout: 2000 });
    await expect(lightbox(w)).toHaveCount(0);
    await expect(cards().nth(1)).toHaveAttribute("data-selected", "true");
  } finally {
    await w.evaluate(() => {
      delete window.trackBacking;
      document.documentElement.dataset.theme = "dark";
      document.getAnimations().filter((a) => a.playState === "paused").forEach((a) => a.play());
    });
  }
});

test("reduced motion opens and closes directly", async () => {
  await w.emulateMedia({ reducedMotion: "reduce" });
  await open();
  await close();
  expect(await records()).toEqual([]);
});
