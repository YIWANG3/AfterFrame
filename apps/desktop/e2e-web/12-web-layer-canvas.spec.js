// The layer canvas on the web (R5's C4): in dev mode, under StrictMode, which mounts
// the editor, takes it down and mounts it again, the stage's one layer canvas draws a
// text and settles, and draws it again from what it kept after a tool without layers.
// And the site demo's tools tour: its title, put behind the subject on the fake depth
// and moved over the rock by the visitor, is the photo where the subject is and the
// title's colour elsewhere, as the layer canvas draws it.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { openTool } = require("../e2e/helpers/app");

// Its sides are whole pixels in the 2200 px preview as well. Red on the left, blue
// on the right.
const SIZE = { width: 3600, height: 1800 };
const GREEN = "#00ff00";

async function dropPhoto(page, name) {
  await page.evaluate(async ({ name, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    for (const [x, color] of [[0, "#c00000"], [width / 2, "#0000c0"]]) {
      context.fillStyle = color;
      context.fillRect(x, 0, width / 2, height);
    }
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], `${name}.jpg`, { type: "image/jpeg" }));
    const empty = Array.from(document.querySelectorAll("div")).find((d) => d.textContent === "No assets in this view");
    const target = empty?.parentElement || document.querySelector('img[alt="AfterFrame"]')?.closest("section");
    if (!target) throw new Error("no gallery drop target");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { name, ...SIZE });
}

const api = (page, name, ...args) => page.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

// The layer canvas's node of `id` once it has drawn everything it is given (null for
// no layer canvas, or none of it).
async function settledNode(page, id) {
  await api(page, "waitForRender");
  await expect.poll(() => page.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled ?? true), { timeout: 15_000 }).toBe(true);
  return page.evaluate((given) => window.__afterframeTest.getLayerCanvas()?.nodes.find((node) => node.id === given) ?? null, id);
}

// The stage's pixels, nothing selected nor hovered: a reader of a pixel at a point of
// the page (css px).
async function stage(page) {
  await api(page, "selectLayers", []);
  await page.mouse.move(1, 1);
  await api(page, "waitForRender");
  const view = page.locator("[data-editor-viewport]");
  const at = await view.boundingBox();
  const { data, info } = await sharp(await view.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const k = info.width / at.width;
  return (x, y) => {
    const i = (Math.round((y - at.y) * k) * info.width + Math.round((x - at.x) * k)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
}

// Each point of a box of the page, a css px apart.
function* pointsOf(box) {
  for (let y = Math.ceil(box.y); y < box.y + box.height; y++) {
    for (let x = Math.ceil(box.x); x < box.x + box.width; x++) yield [x, y];
  }
}
const hitBox = (page, id) => page.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));

test("under StrictMode the stage's one layer canvas draws a text and settles, and draws it again from what it kept after a tool without layers", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await dropPhoto(page, "halves");
  const card = page.locator('img[alt="halves"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await page.keyboard.press("e");
  await expect(page.getByText(`Crop ${SIZE.width} × ${SIZE.height}`)).toBeVisible({ timeout: 20_000 });

  await openTool(page, "text");
  const id = "web-words";
  await api(page, "setTestLayers", [{
    id, type: "text", text: "WEB", x: 0.5, y: 0.5, rotation: 0, opacity: 100, align: "center",
    fontFamily: "Plus Jakarta Sans", fontSize: 300, fontWeight: 700, fillMode: "solid", fillColor: GREEN, fillOpacity: 100,
    bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
  }]);
  const green = ([r, g, b]) => g > 200 && r < 90 && b < 90;
  const inked = async () => {
    const at = await stage(page);
    let count = 0;
    for (const [x, y] of pointsOf(await hitBox(page, id))) if (green(at(x, y))) count++;
    return count;
  };

  await expect.poll(async () => (await settledNode(page, id))?.drawn ?? false, { timeout: 15_000 }).toBe(true);
  expect(await page.locator("canvas[data-layer-canvas]").count(), "layer canvases on the stage").toBe(1);
  const first = await inked();
  expect(first, "the text's ink in its hit box").toBeGreaterThan(100);
  const { rasters } = await api(page, "getLayerCanvas");

  // A tool without layers takes the layer canvas down; the compositor keeps what it made.
  await openTool(page, "crop");
  await expect(page.locator("canvas[data-layer-canvas]")).toHaveCount(0);
  await openTool(page, "text");
  await expect.poll(async () => (await settledNode(page, id))?.drawn ?? false, { timeout: 15_000 }).toBe(true);
  expect(await page.locator("canvas[data-layer-canvas]").count(), "layer canvases on the stage").toBe(1);
  expect((await api(page, "getLayerCanvas")).rasters, "pictures made again").toBe(rasters);
  const again = await inked();
  expect(Math.abs(again - first), `its ink ${again} against ${first} before`).toBeLessThanOrEqual(first * 0.05);
});

test("the tools tour's title behind the subject, moved over the rock: the photo where the subject is, the title's colour elsewhere", async ({ page }) => {
  test.setTimeout(120_000);
  // The size the home page gives the app at 1440 × 900 (04-site-demos).
  await page.setViewportSize({ width: 1120, height: 700 });
  await page.goto("/demo.html?lang=en&tour=tools");
  await expect(page.locator(".af-demo-caption")).toHaveText("Your turn", { timeout: 80_000 });
  // The visitor's: no caption nor cursor over the stage.
  await page.evaluate(() => window.postMessage("afterframe-demo:takeover", "*"));
  await expect(page.locator(".af-demo-caption")).toHaveCSS("opacity", "0");

  const id = await page.evaluate(() => window.__afterframeTest.getState().layers.find((layer) => layer.type === "text" && /pacific/i.test(layer.text))?.id);
  expect(id, "the tour's title").toBeTruthy();
  expect(await settledNode(page, id), "drawn behind the subject").toMatchObject({ drawn: true, occluded: true });
  // The tour leaves it on the photo's top edge, over the sky only (its drag is a part of
  // the window's height, and the photo is small at this size): the visitor drags it down
  // over the rock's top, its middle 0.27 of the photo down, all of it on the photo. (The
  // fake depth there: the sky 0, the rock 12 to 15 of 255; the tour's slide to 1 hides
  // all but the sky.)
  const onPhoto = await page.locator("[data-frame-photo]").boundingBox();
  const start = await hitBox(page, id);
  const [x, y] = [start.x + start.width / 2, start.y + start.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, onPhoto.y + onPhoto.height * 0.27, { steps: 8 });
  await page.mouse.up();
  const box = await hitBox(page, id);
  expect(box.y, "all of it on the photo").toBeGreaterThan(onPhoto.y);
  expect(box.y + box.height, "all of it on the photo").toBeLessThan(onPhoto.y + onPhoto.height);
  expect(await settledNode(page, id), "still behind the subject").toMatchObject({ drawn: true, occluded: true });
  const shown = await stage(page);

  // It in front of everything (the document as it is, but with nothing hiding it: its
  // occlusion, which the stage's zPosition is the z of), and the photo without it.
  await page.evaluate(async (given) => {
    const t = window.__afterframeTest;
    const doc = t.getDocument();
    const find = (at) => {
      if (!at || typeof at !== "object") return null;
      if (at.id === given && at.type === "text") return at;
      for (const value of Object.values(at)) {
        const found = find(value);
        if (found) return found;
      }
      return null;
    };
    const layer = find(doc);
    if (!layer?.occlusion) throw new Error(`no occlusion on ${given} in the document`);
    layer.occlusion = null;
    await t.loadDocument(doc);
  }, id);
  await expect.poll(async () => settledNode(page, id)).toMatchObject({ drawn: true, occluded: false });
  expect(await hitBox(page, id), "where it is").toEqual(box);
  const front = await stage(page);
  await api(page, "setLayerFields", [id], { visible: false });
  await expect.poll(async () => (await settledNode(page, id))?.drawn ?? false).toBe(false);
  const hidden = await stage(page);

  // Its ink: where it in front is other than the photo. There, as the tour left it, the
  // photo (the subject in front of it) and the title's colour (the rest), and of each a
  // good part.
  let ink = 0, photo = 0, title = 0;
  for (const [x, y] of pointsOf(box)) {
    const [s, h, f] = [shown(x, y), hidden(x, y), front(x, y)];
    if (apart(f, h) <= 60) continue;
    ink++;
    if (apart(s, h) <= 20) photo++;
    else if (apart(s, f) <= 20) title++;
  }
  const read = `ink ${ink}: the photo at ${photo}, the title's colour at ${title}`;
  expect(ink, read).toBeGreaterThan(200);
  expect(photo / ink, read).toBeGreaterThan(0.1);
  expect(title / ink, read).toBeGreaterThan(0.1);
  console.log(`[12] ${read}`);
});
