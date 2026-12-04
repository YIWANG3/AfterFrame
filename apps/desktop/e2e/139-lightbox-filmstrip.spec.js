// The lightbox's filmstrip comes up from the window's bottom edge when the
// lightbox opens, already centred on its photo and with its thumbnails drawn.
//
// It used to scroll sideways from its start to the photo for most of a second,
// with the thumbnails grey for the first part of it: each began to load only
// once it had scrolled on screen, under a URL without the grid's revision
// token (so what the grid had loaded was fetched again), and then faded in.
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { pinLightboxControls } = require("./helpers/lightbox");

const STEMS = Array.from({ length: 60 }, (_, i) => `strip-${String(i + 1).padStart(2, "0")}`);
// Far enough in that the strip has to scroll to it.
const MIDDLE = "image_strip_31";

// The clones share one preview file; give each its own, so a thumbnail loaded
// for one photo is not also every other's.
function separatePreviews(catalogDir) {
  const db = path.join(catalogDir, "catalog.sqlite3");
  const rows = execFileSync("sqlite3", ["-separator", "\t", db,
    "SELECT cache_key, asset_id, relative_path FROM preview_entries WHERE kind = 'preview' AND asset_id LIKE 'image_strip_%'"])
    .toString().trim().split(/\r?\n/).map((line) => line.split("\t"));
  const sql = rows.map(([key, id, relative]) => {
    const own = path.posix.join(path.posix.dirname(relative), `${id}.jpg`);
    fs.copyFileSync(path.join(catalogDir, relative), path.join(catalogDir, own));
    return `UPDATE preview_entries SET relative_path = '${own}' WHERE cache_key = '${key}';`;
  });
  execFileSync("sqlite3", [db], { input: sql.join("\n") });
}

let ctx;
const viewport = () => ctx.window.locator("[data-lightbox-viewport='true']");
const strip = () => ctx.window.locator("[data-layer='lightbox'] .lightbox-filmstrip");
const card = (id) => ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
const close = async () => {
  await ctx.window.keyboard.press("Escape");
  await expect(viewport()).toHaveCount(0);
};

// Samples the strip on every frame from the one it appears in.
const watchStrip = () => ctx.window.evaluate(() => {
  const seen = { frames: [], starts: 0 };
  window.__strip = seen;
  document.addEventListener("animationstart", (event) => {
    if (event.animationName === "lightbox-filmstrip-in") seen.starts += 1;
  });
  const sample = () => {
    if (window.__strip !== seen) return;
    const el = document.querySelector("[data-layer='lightbox'] .lightbox-filmstrip");
    if (el) {
      const box = el.getBoundingClientRect();
      const shown = [...el.children].filter((thumb) => {
        const r = thumb.getBoundingClientRect();
        return r.right > box.left && r.left < box.right;
      });
      const on = el.querySelector("[data-on='true']").getBoundingClientRect();
      seen.frames.push({
        top: box.top,
        left: el.scrollLeft,
        offCentre: Math.abs((on.left + on.right) / 2 - (box.left + box.right) / 2),
        // No image yet, or one still on its way in.
        blank: shown.filter((thumb) => {
          const img = thumb.querySelector("img");
          return !img || getComputedStyle(img).opacity !== "1";
        }).length,
      });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
});

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "lightbox-filmstrip",
    prepareCatalog: (dir) => {
      cloneAssets(dir, STEMS, { source: "0Y1A6707-9" });
      separatePreviews(dir);
    },
  });
  const { window } = ctx;
  // A machine may have animations turned off (Windows Server).
  await window.emulateMedia({ reducedMotion: "no-preference" });
  await window.getByPlaceholder("Search", { exact: true }).fill("strip-");
  await expect(galleryCards(window).first()).toHaveAttribute("data-asset-id", /^image_strip_/, { timeout: 15_000 });
  // Pinned, so the strip is in sight from the start.
  await galleryCards(window).first().dblclick();
  await expect(viewport()).toBeVisible();
  await pinLightboxControls(window);
  await close();
  // The grid draws only the rows near the screen.
  const scroller = window.getByTestId("gallery-scroll");
  await expect(async () => {
    if (await card(MIDDLE).count() === 0) await scroller.evaluate((el) => { el.scrollTop += el.clientHeight / 2; });
    await expect(card(MIDDLE)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await card(MIDDLE).scrollIntoViewIfNeeded();
  await expect.poll(() => card(MIDDLE).locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("it comes up from the bottom, centred and drawn from its first frame", async () => {
  const { window } = ctx;
  // Every thumbnail the grid has up, by photo.
  const gridSrc = await galleryCards(window).evaluateAll((cards) => Object.fromEntries(
    cards.map((el) => [el.dataset.assetId, el.querySelector("img")?.getAttribute("src")]).filter(([, src]) => src),
  ));
  expect(Object.keys(gridSrc).length).toBeGreaterThan(1);

  await watchStrip();
  await card(MIDDLE).dblclick();
  await expect(strip()).toBeVisible();
  // Longer than the sideways scroll took.
  await window.waitForTimeout(1200);
  const { frames, starts } = await window.evaluate(() => window.__strip);
  expect(starts).toBe(1);
  const last = frames.at(-1);

  // Up from under the window's bottom edge, and nowhere else.
  const windowHeight = await window.evaluate(() => window.innerHeight);
  expect(frames[0].top, "the first frame has it below the window").toBeGreaterThan(windowHeight - 8);
  expect(last.top).toBeLessThan(windowHeight - 64);
  expect(last.left, "the strip is long enough to scroll").toBeGreaterThan(100);
  expect([...new Set(frames.map((f) => Math.round(f.left)))], "it never scrolls sideways").toEqual([Math.round(last.left)]);
  expect(Math.max(...frames.map((f) => f.offCentre))).toBeLessThanOrEqual(1);
  expect(Math.max(...frames.map((f) => f.blank)), "thumbnails not drawn").toBe(0);

  // The grid's own URLs: what it has loaded is not fetched again.
  const stripSrc = await strip().locator("img").evaluateAll((images) => images.map((img) => img.getAttribute("src")));
  for (const [id, src] of Object.entries(gridSrc)) {
    const own = stripSrc.find((candidate) => candidate.includes(`${id}.jpg`));
    if (own) expect(own).toBe(src);
  }
  expect(stripSrc).toContain(gridSrc[MIDDLE]);
  await close();
});

test("thumbnails off either end load before they are scrolled to", async () => {
  const { window } = ctx;
  await card(MIDDLE).dblclick();
  await expect(strip()).toBeVisible();
  // 24 to each side of the photo: past the edge of any window this size.
  await expect.poll(() => strip().evaluate((el) => {
    const thumbs = [...el.children];
    const on = thumbs.findIndex((thumb) => thumb.dataset.on === "true");
    const near = thumbs.slice(Math.max(0, on - 24), on + 25);
    // Loaded, and nothing left pulsing under them.
    return near.length === 49
      && near.every((thumb) => thumb.querySelector("img")?.naturalWidth > 0 && !thumb.querySelector(".animate-pulse"));
  }), { timeout: 10_000 }).toBe(true);
  await close();
});

test("a step to another photo scrolls the strip and does not bring it up again", async () => {
  const { window } = ctx;
  await card(MIDDLE).dblclick();
  await expect(strip()).toBeVisible();
  await window.waitForTimeout(400);
  const before = await strip().evaluate((el) => el.scrollLeft);
  await watchStrip();
  await window.keyboard.press("ArrowRight");
  await expect(strip().locator("[data-on='true']")).toHaveAttribute("title", "strip-32.jpg");
  // One thumbnail (50px) and the gap (3px) further along.
  await expect.poll(async () => Math.round(await strip().evaluate((el) => el.scrollLeft) - before)).toBe(53);
  const { frames, starts } = await window.evaluate(() => window.__strip);
  expect(starts).toBe(0);
  expect(new Set(frames.map((f) => f.top)).size).toBe(1);
  await close();
});

test("with reduced motion it is simply there", async () => {
  const { window } = ctx;
  await window.emulateMedia({ reducedMotion: "reduce" });
  await watchStrip();
  await card("image_strip_32").dblclick();
  await expect(strip()).toBeVisible();
  await window.waitForTimeout(400);
  const { frames, starts } = await window.evaluate(() => window.__strip);
  expect(starts).toBe(0);
  expect(new Set(frames.map((f) => f.top)).size).toBe(1);
  await close();
});
