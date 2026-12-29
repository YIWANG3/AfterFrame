// A RAW opens on its thumbnail; the HD preview is made while it is open and
// laid over that. The gallery refreshing meanwhile (an import finishing) brings
// a row that has the HD's path. The picture on screen must not notice.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, galleryCards, importAndWait } = require("./helpers/app");
const { writeSyntheticDng, writeUniqueJpeg } = require("./helpers/images");

const HD = /(\/|%5C)previews-hd(\/|%5C)/i;
const SMALL = /(\/|%5C)previews(\/|%5C)/i;

let app, window, userDataDir, mcpPort, raw;
const viewport = () => window.locator("[data-lightbox-viewport='true']");
const preview = () => viewport().locator("[data-lightbox-layer='preview']");
const detail = () => viewport().locator("[data-lightbox-layer='detail']");
const filmstrip = () => window.locator(".lightbox-filmstrip button");

function folder(name) {
  const dir = path.join(userDataDir, name);
  fs.mkdirSync(dir);
  return fs.realpathSync.native(dir); // as the catalog has it
}

// Imports one more photo, which refreshes the gallery under the lightbox; the
// filmstrip shows the rows it was given.
async function refreshGallery(name) {
  const dir = folder(name);
  await writeUniqueJpeg(path.join(dir, `${name}.jpg`));
  const before = await filmstrip().count();
  expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await expect(filmstrip()).toHaveCount(before + 1);
}

// Counts the times the stage had no visible picture, from here on.
async function watchForBlanks() {
  await viewport().evaluate((stage) => {
    globalThis.blanks = 0;
    const look = () => {
      const shown = [...stage.querySelectorAll("img[data-lightbox-layer]")].some((img) => img.style.visibility !== "hidden");
      if (!shown) globalThis.blanks += 1;
    };
    new MutationObserver(look).observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  });
}

test.beforeEach(async () => {
  ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "lightbox-raw-refresh", catalogFixture: "empty" }));
  const dir = folder("raw");
  raw = path.join(dir, "one.dng");
  await writeSyntheticDng(raw, { previewWidth: 1200, previewHeight: 800 });
  expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await expect(galleryCards(window)).toHaveCount(1);
});

test.afterEach(async () => {
  await closeApp(app, userDataDir);
});

test("a gallery refresh leaves an open RAW's layers and zoom as they are", async () => {
  test.setTimeout(120_000);
  await galleryCards(window).first().dblclick();
  await expect(detail()).toHaveAttribute("src", HD, { timeout: 30_000 });
  await expect(detail()).toBeVisible();
  await viewport().dblclick();
  await expect(detail()).toBeVisible();
  const picture = await preview().elementHandle();
  const sharp = await detail().elementHandle();
  const view = await picture.evaluate((img) => img.style.transform);
  await watchForBlanks();

  await refreshGallery("later");

  expect(await window.evaluate(() => globalThis.blanks)).toBe(0);
  await expect(preview()).toHaveAttribute("src", SMALL);
  await expect(detail()).toHaveAttribute("src", HD);
  await expect(detail()).toBeVisible();
  // The same two pictures, not new ones that had to load again.
  expect(await preview().evaluate((img, was) => img === was, picture)).toBe(true);
  expect(await detail().evaluate((img, was) => img === was, sharp)).toBe(true);
  expect(await picture.evaluate((img) => img.style.transform)).toBe(view);

  // The gallery's row does have the HD by now: opened again, the RAW is on it at once.
  await window.keyboard.press("Escape");
  await expect(viewport()).toHaveCount(0);
  await galleryCards(window).and(window.locator(byImagePath(raw))).dblclick();
  await expect(preview()).toHaveAttribute("src", HD);
  await expect(detail()).toHaveCount(0);
});

// The HD is made, and the lightbox isn't told until globalThis.tellLightbox().
async function holdHdAnswer() {
  await app.evaluate(({ ipcMain }) => {
    const channel = "workspace:ensure-hd-previews";
    const ensure = ipcMain._invokeHandlers.get(channel);
    const told = new Promise((resolve) => { globalThis.tellLightbox = resolve; });
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, paths) => {
      const result = await ensure(event, paths);
      globalThis.hdMade = true;
      await told;
      return result;
    });
  });
}

async function openBeforeTheHd() {
  await holdHdAnswer();
  await galleryCards(window).first().dblclick();
  await expect(preview()).toBeVisible();
  await expect.poll(() => app.evaluate(() => globalThis.hdMade === true), { timeout: 30_000 }).toBe(true);
  await expect(detail()).toHaveCount(0);
}

test("an HD preview the gallery hears of first still joins over the thumbnail", async () => {
  test.setTimeout(120_000);
  await openBeforeTheHd();
  const picture = await preview().elementHandle();
  await watchForBlanks();

  await refreshGallery("later");

  await expect(detail()).toHaveAttribute("src", HD);
  await expect(detail()).toBeVisible();
  expect(await preview().evaluate((img, was) => img === was, picture)).toBe(true);
  await app.evaluate(() => globalThis.tellLightbox());
  await expect(detail()).toBeVisible();
  expect(await window.evaluate(() => globalThis.blanks)).toBe(0);
});

test("a RAW whose thumbnail won't load gets the HD preview the gallery hears of, and keeps it", async () => {
  test.setTimeout(120_000);
  await openBeforeTheHd();
  await preview().dispatchEvent("error");
  await expect(viewport().getByText("Failed to load image")).toBeVisible();

  await refreshGallery("later");

  await expect(preview()).toHaveAttribute("src", HD);
  await expect(preview()).toBeVisible();
  await expect(viewport().getByText("Failed to load image")).toHaveCount(0);
  const picture = await preview().elementHandle();
  await refreshGallery("again");
  expect(await preview().evaluate((img, was) => img === was, picture)).toBe(true);
  await expect(preview()).toBeVisible();
});
