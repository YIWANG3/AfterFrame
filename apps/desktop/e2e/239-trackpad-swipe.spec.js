// Two fingers on a Mac's trackpad, over the lightbox's photo: down closes it, up
// brings out the details, sideways turns the page, and on a zoomed photo they
// move it (#784). A mouse
// wheel still zooms (22-lightbox-zoom), and so does a pinch.
//
// The scrolling goes in as real input. When the fingers touch down and lift is
// said by the main process, as native/trackpad.mm has it say; the last test
// has the addon itself say it.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { lightbox } = require("./helpers/lightbox");

const ADDON = process.env.AFTERFRAME_E2E_EXECUTABLE
  ? path.resolve(path.dirname(process.env.AFTERFRAME_E2E_EXECUTABLE), "..", "Resources", "native", "bin", "trackpad.node")
  : path.resolve(__dirname, "..", "native", "bin", "trackpad.node");

let ctx, w;
const grid = () => w.getByTestId("gallery-scroll");
const stack = () => lightbox(w).locator("[data-lightbox-photo]");
const photo = () => lightbox(w).locator("[data-lightbox-layer='preview']");
const pane = () => w.getByTestId("lightbox-info");
const shows = (index) => expect(lightbox(w).locator("[data-lightbox-position]")).toContainText(new RegExp(`^${index} / `));
// How far aside the photo is, as a share of the window; the strip of photos moves it.
const aside = () => stack().evaluate((el) => (parseFloat(/-?[\d.]+(?=%)/.exec(el.style.translate)?.[0] ?? 0)) / 100);
const frames = () => w.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const view = () => photo().evaluate((image) => {
  const [, tx, ty, scale] = /translate3d\(([-\d.e]+)px, ([-\d.e]+)px, 0(?:px)?\) scale\(([-\d.e]+)\)/.exec(image.style.transform).map(Number);
  return { tx, ty, scale };
});

// On a Mac the page finds out itself whether it was said before a scroll. Elsewhere it takes
// every scroll it knows of no fingers for as a mouse wheel's, as nobody but this test speaks
// of any: there they are not sent until it has heard.
async function say(phase, natural = true) {
  const heard = () => w.evaluate(() => window.heard);
  const before = await heard();
  await ctx.app.evaluate(({ BrowserWindow }, args) => {
    BrowserWindow.getAllWindows()[0].webContents.send("app:trackpad", ...args);
  }, [phase, natural]);
  if (process.platform !== "darwin") await expect.poll(heard).toBeGreaterThan(before);
}

// Scrolls over the middle of the window, a step a frame. Positive goes down
// (right) with the content.
async function scroll(steps, modifiers = []) {
  await ctx.app.evaluate(async ({ BrowserWindow }, { list, held }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const [width, height] = window.getContentSize();
    for (const [deltaX, deltaY] of list) {
      window.webContents.sendInputEvent({
        type: "mouseWheel", x: Math.round(width / 2), y: Math.round(height / 2), deltaX, deltaY, canScroll: true, modifiers: held,
      });
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, { list: steps, held: modifiers });
  await frames();
}
const down = (count, by = 20) => Array.from({ length: count }, () => [0, by]);

async function open() {
  await galleryCards(w).first().dblclick();
  await expect(photo()).toBeVisible({ timeout: 10_000 });
  // It has come out of its card.
  await expect(lightbox(w)).not.toHaveAttribute("data-photo-motion");
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  // Enough photos for the gallery to scroll.
  ctx = await launchApp({ testName: "trackpad-swipe", prepareCatalog: (dir) => cloneAssets(dir, Array.from({ length: 60 }, (_, i) => "swipe-" + i)) });
  w = ctx.window;
  await expect(galleryCards(w).first().locator("img").first()).toBeVisible({ timeout: 30_000 });
  await w.evaluate(() => {
    window.heard = 0;
    window.mediaWorkspace.onTrackpad(() => { window.heard += 1; });
  });
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });
test.beforeEach(open);
test.afterEach(async () => {
  await say("wheel");
  if (await lightbox(w).count()) await w.keyboard.press("Escape");
  await expect(lightbox(w)).toHaveCount(0);
});

test("two fingers down take the photo with them and close the lightbox; their momentum does not scroll the gallery", async () => {
  const fitted = await view();
  await say("began");
  await scroll(down(6));
  // Held: it has moved, not zoomed, and the gallery shows behind it.
  await expect(stack()).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 0, 1\d\d\)/);
  expect(await view()).toEqual(fitted);
  const backdrop = await lightbox(w).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(Number(/\/ ([\d.]+)\)/.exec(backdrop)?.[1])).toBeLessThan(0.9);

  await say("ended");
  await expect(lightbox(w)).toHaveCount(0);
  await scroll([[0, -60], [0, -40], [0, -20]]);
  expect(await grid().evaluate((el) => el.scrollTop)).toBe(0);
  // The next scroll is the gallery's again.
  await say("rested");
  await say("began");
  await scroll([[0, -60], [0, -40]]);
  await say("ended");
  await expect.poll(() => grid().evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await grid().evaluate((el) => { el.scrollTop = 0; });
});

test("a swipe closes the lightbox, also where the page is scrolled before it hears of the fingers", async () => {
  test.skip(process.platform !== "darwin", "nobody tells of the fingers there");
  const fitted = await view();
  // As it is now and then where the page is busy: the word is on its way, the scroll is there.
  await ctx.app.evaluate(({ ipcMain }) => {
    ipcMain.prependOnceListener("app:trackpad-ask", (event) => event.sender.send("app:trackpad", "began", true));
  });
  await scroll(down(6));
  expect(await view()).toEqual(fitted);
  await expect(stack()).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 0, 1\d\d\)/);
  await say("ended");
  await expect(lightbox(w)).toHaveCount(0);
});

test("a short pull goes back, and what follows the fingers does nothing", async () => {
  const fitted = await view();
  await say("began");
  await scroll(down(20, 3));
  await expect(stack()).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 0, \d\d\)/);
  await say("ended");
  await scroll(down(10));
  await expect(stack()).toHaveCSS("transform", "none");
  await expect(lightbox(w)).not.toHaveAttribute("data-photo-motion");
  await expect(lightbox(w)).toHaveCount(1);
  expect(await view()).toEqual(fitted);
});

test("two fingers sideways take the photos along, and turn the page when they lift, one for a swipe", async () => {
  const width = await w.evaluate(() => window.innerWidth);
  const sideways = (share, steps = 10) => scroll(Array.from({ length: steps }, () => [Math.round((width * share) / steps), 1]));
  await shows(1);

  // Not far enough, and held still so that it is no flick: back.
  await say("began");
  await sideways(-0.12);
  expect(await aside()).toBeLessThan(-0.05);
  await w.waitForTimeout(150);
  await say("ended");
  await expect.poll(aside).toBe(0);
  await shows(1);

  // They have the photos until they lift, however far they went.
  await say("began");
  await sideways(-0.5);
  expect(await aside()).toBeLessThan(-0.35);
  await shows(1);
  await say("ended");
  await shows(2);
  // The momentum after it is not another swipe.
  await sideways(-0.5);
  await expect.poll(aside).toBe(0);
  await shows(2);
  await expect(stack()).toHaveCSS("transform", "none");

  // Without natural scrolling the photos follow the fingers too.
  await say("began", false);
  await sideways(-0.5);
  expect(await aside()).toBeGreaterThan(0.35);
  await say("ended", false);
  await shows(1);

  // A pinch takes over: the page stays.
  await say("began");
  await sideways(-0.5);
  await scroll([[0, 10]], ["control"]);
  await say("ended");
  await expect.poll(aside).toBe(0);
  await shows(1);
});

test("two fingers up bring out the details, once", async () => {
  await expect(pane()).toHaveCount(0);
  for (let i = 0; i < 2; i++) {
    await say("began");
    await scroll(down(10, -20));
    await say("ended");
    await expect(pane()).toBeVisible();
  }
  await w.keyboard.press("i");
  await expect(pane()).toHaveCount(0);
});

test("a photo zoomed in with room still around it closes too", async () => {
  const fitted = await view();
  await scroll([[0, 40]], ["control"]);
  await expect.poll(async () => (await view()).scale).toBeGreaterThan(fitted.scale);
  await say("began");
  await scroll(down(8));
  await say("ended");
  await expect(lightbox(w)).toHaveCount(0);
});

test("without natural scrolling the fingers' own way still counts", async () => {
  await say("began", false);
  await scroll(down(10, -20));
  await say("ended", false);
  await expect(lightbox(w)).toHaveCount(0);
});

test("a pinch zooms, two fingers then move the photo as far as its edge, and a mouse wheel zooms", async () => {
  const fitted = await view();
  await say("began");
  await scroll(down(20, 10), ["control"]);
  await expect.poll(async () => (await view()).scale).toBeGreaterThan(fitted.scale * 1.5);
  const zoomed = await view();
  await scroll([[15, 10]]);
  await expect.poll(async () => (await view()).ty).toBeCloseTo(zoomed.ty + 10, 1);
  expect(await view()).toMatchObject({ scale: zoomed.scale, tx: expect.closeTo(zoomed.tx + 15, 1) });
  // On past the edge: it stops there and the lightbox stays.
  await scroll(down(30, 100));
  await say("ended");
  await expect.poll(async () => (await view()).ty).toBeCloseTo(0, 1);
  await expect(lightbox(w)).toHaveCount(1);
  expect((await view()).scale).toBe(zoomed.scale);

  await say("wheel");
  await scroll([[0, -40]]);
  await expect.poll(async () => (await view()).scale).toBeLessThan(zoomed.scale);
});

test("the main process tells the page what the trackpad does", async () => {
  test.skip(process.platform !== "darwin", "the addon is the Mac's");
  await w.evaluate(() => {
    window.heardPhases = [];
    window.stopHearing = window.mediaWorkspace.onTrackpad((phase) => window.heardPhases.push(phase));
  });
  // CGScrollPhase: 128 may begin, 1 began, 2 changed, 4 ended, 8 cancelled.
  // CGMomentumScrollPhase: 1 begin, 2 continue, 3 end.
  await ctx.app.evaluate((_electron, file) => {
    const addon = process.getBuiltinModule("module").createRequire(file)(file);
    for (const event of [
      { phase: 128 }, { phase: 1 }, { phase: 2 }, { phase: 4 }, { momentum: 1 }, { momentum: 2 }, { momentum: 3 },
      { phase: 128 }, { phase: 8 },
      {}, {},
    ]) addon.post(event);
  }, ADDON);
  await expect.poll(() => w.evaluate(() => window.heardPhases)).toEqual(["began", "ended", "rested", "began", "cancelled", "wheel"]);
  await w.evaluate(() => window.stopHearing());
});
