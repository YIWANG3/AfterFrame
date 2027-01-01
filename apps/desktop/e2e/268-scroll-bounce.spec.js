// The end of a list gives under two fingers on a Mac's trackpad and comes
// back when they let go, as in the system's own apps: alike in the gallery,
// the sidebar and the details beside them. The events are the system's, with
// the phases of a touch (native/trackpad.mm): only those bounce, and the
// give is drawn by the compositor, so it is read off a picture of the window.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, galleryCards, lacks, onMacOS14, openEditorOn } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");

test.skip(process.platform !== "darwin", "the bounce is the Mac's");

const ADDON = process.env.AFTERFRAME_E2E_EXECUTABLE
  ? path.resolve(path.dirname(process.env.AFTERFRAME_E2E_EXECUTABLE), "..", "Resources", "native", "bin", "trackpad.node")
  : path.resolve(__dirname, "..", "native", "bin", "trackpad.node");
// CGScrollPhase
const [MAY_BEGIN, BEGAN, CHANGED, ENDED] = [128, 1, 2, 4];

let ctx;
const w = () => ctx.window;

const post = (events) => ctx.app.evaluate(async ({ BrowserWindow }, { file, list }) => {
  const addon = process.getBuiltinModule("module").createRequire(file)(file);
  const window = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
  for (const event of list) {
    addon.post({ ...event, window });
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
}, { file: ADDON, list: events });

const picture = async () => Buffer.from(await ctx.app.evaluate(async ({ BrowserWindow }) => (
  (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"))), "base64");

// Once nothing on it changes any more: thumbnails and details come by and by.
async function stillPicture() {
  let last = await picture();
  await expect.poll(async () => {
    const before = last;
    last = await picture();
    return last.equals(before);
  }, { timeout: 15_000, intervals: [150] }).toBe(true);
  return last;
}

// Two fingers go down and pull by 300 px: down the page, or up it (-1).
const pull = (at, sign) => post([
  { phase: MAY_BEGIN, ...at }, { phase: BEGAN, ...at, deltaY: 4 * sign },
  ...Array.from({ length: 25 }, () => ({ phase: CHANGED, ...at, deltaY: 12 * sign })),
]);
const letGo = (at) => post([{ phase: ENDED, ...at }]);

// How many CSS px what is in `box` moved down from `before` to `after`: the
// shift that lays one best on the other.
async function movedBy(before, after, box) {
  const scale = (await sharp(before).metadata()).width / await w().evaluate(() => innerWidth);
  const area = Object.fromEntries(Object.entries(box).map(([side, px]) => [side, Math.round(px * scale)]));
  const [a, b] = await Promise.all([before, after].map((png) => sharp(png).extract(area).greyscale().raw().toBuffer()));
  let best = { difference: Infinity, shift: 0 };
  for (let shift = -160; shift <= 160; shift += 1) {
    let sum = 0;
    let count = 0;
    for (let row = Math.max(0, shift); row < Math.min(area.height, area.height + shift); row += 2) {
      for (let column = 0; column < area.width; column += 7) {
        sum += Math.abs(a[(row - shift) * area.width + column] - b[row * area.width + column]);
        count += 1;
      }
    }
    if (sum / count < best.difference) best = { difference: sum / count, shift };
  }
  return best.shift / scale;
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({
    testName: "scroll-bounce",
    prepareCatalog: (dir) => cloneAssets(dir, Array.from({ length: 60 }, (_, i) => `bounce-${i}`)),
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await w().evaluate(async () => {
    for (let i = 0; i < 40; i += 1) await window.mediaWorkspace.createCollection(`Row ${i}`, "manual");
  });
  await w().reload();
  await expect(w().locator("[data-collection-id]")).toHaveCount(40, { timeout: 15_000 });
  await galleryCards(w()).first().click();
  await expect(w().locator("[data-inspector-variant]")).toBeVisible();
  // The cards of what is analyzed lie over the panes.
  await expect.poll(() => w().evaluate(async () => (await window.mediaWorkspace.getActiveJobs()).length), { timeout: 60_000 }).toBe(0);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

for (const [pane, selector] of Object.entries({
  gallery: "[data-testid='gallery-scroll']",
  sidebar: "aside nav.overscroll-contain",
  details: "[data-inspector-variant] .overflow-y-auto.flex-1",
})) {
  test(`the ${pane} gives at both ends, and comes back`, async () => {
    const scroller = w().locator(selector).first();
    for (const end of ["bottom", "top"]) {
      const place = await scroller.evaluate((node, to) => {
        node.scrollTop = to === "bottom" ? node.scrollHeight : 0;
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height, top: node.scrollTop, range: node.scrollHeight - node.clientHeight };
      }, end);
      expect(place.range, "there is more than fits").toBeGreaterThan(100);
      const at = { x: Math.round(place.x + place.width / 2), y: Math.round(place.y + place.height / 2) };
      // Clear of the scrollbar, and of the toolbar over the gallery's top.
      const bottom = Math.min(place.y + place.height, await w().evaluate(() => innerHeight));
      const box = { left: place.x + 6, top: place.y + 130, width: place.width - 24, height: bottom - place.y - 180 };
      const sign = end === "bottom" ? 1 : -1;
      const before = await stillPicture();
      await pull(at, sign);
      await expect.poll(async () => -sign * await movedBy(before, await picture(), box), { message: `${pane}, past its ${end}`, timeout: 3_000 })
        .toBeGreaterThan(8);
      // What the page is told is its end: what it draws by it stays put.
      expect(await scroller.evaluate((node) => node.scrollTop)).toBe(place.top);
      await letGo(at);
      await expect.poll(async () => Math.abs(await movedBy(before, await picture(), box)), { message: `${pane}, let go` }).toBeLessThan(1);
    }
  });
}

// The page under the panes doesn't scroll: fingers on the toolbar, which is
// over the gallery but not in it, take nothing along.
test("the window itself stays put", async () => {
  const toolbar = await w().locator(".gallery-toolbar").boundingBox();
  const at = { x: Math.round(toolbar.x + 60), y: Math.round(toolbar.y + toolbar.height / 2) };
  const [width, height] = await w().evaluate(() => [innerWidth, innerHeight]);
  const before = await stillPicture();
  await pull(at, -1);
  await w().waitForTimeout(200);
  expect(await movedBy(before, await picture(), { left: 30, top: 60, width: width - 60, height: height - 120 })).toBeCloseTo(0, 0);
  await letGo(at);
});

// The stickers in the Cut Out panel are a list in a pane that scrolls.
test("a list inside a pane leaves the scroll past its end to the pane", async () => {
  test.skip(lacks("stickerExtract") || !onMacOS14(), "cutting out needs macOS 14");
  const [photo] = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));
  await openEditorOn(w(), photo.image_path, "cutout");
  const pane = w().locator("[data-editor-panel='cutout'] > .overflow-y-auto");
  const list = pane.locator(".overflow-y-auto");
  await expect(list).toBeVisible();
  await pane.evaluate((node) => { node.style.paddingBottom = "1200px"; }); // as with many stickers
  const { x, y, width, height } = await list.boundingBox();
  const at = { x: Math.round(x + width / 2), y: Math.round(y + Math.min(height, 40) / 2) };
  await pull(at, 1);
  await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(200);
  await letGo(at);
});
