// Three smaller things of the library: the Tags page in columns, the words of the lightbox's
// toolbar, and a comparison that has something to show from the start.
//
// Each group of the Tags page is in as many columns as there is room for, so that a tag's count
// is near its name; the row's menu comes where the count is while the pointer is on it. What a
// button of the lightbox's toolbar does, and its key, are under it a moment after the pointer has
// come, one at a time, and gone as it is pressed (lightbox/Tip.jsx). A comparison has the photos'
// previews under the originals until those are read.

const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, atWindowSize, galleryCards } = require("./helpers/app");
const { lightbox, pinLightboxControls } = require("./helpers/lightbox");
const { crop, meanOf, readRaw } = require("./helpers/pixels");
const { captureElement } = require("./helpers/screenshot");

sharp.cache(false);

let ctx;
const page = () => ctx.window;
const cards = () => galleryCards(page());
const pointerAway = () => page().mouse.move(1, 1);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "tags-tips-compare" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

// ── A comparison ─────────────────────────────────────────────────────────────

// The originals of these names are read only once what this gives is called: the main process
// reads every picture the page asks for (electron/media/protocol.js). The previews are others'.
async function holdOriginals(names) {
  await ctx.app.evaluate(({ net }, held) => {
    const { fetch } = net;
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    globalThis.letOriginalsThrough = () => {
      net.fetch = fetch;
      open();
    };
    net.fetch = async (url, ...rest) => {
      if (held.some((name) => decodeURIComponent(String(url)).endsWith(`/${name}`))) await gate;
      return fetch(url, ...rest);
    };
  }, names);
  return () => ctx.app.evaluate(() => globalThis.letOriginalsThrough());
}
// The mean colour of the middle fifth of a picture, each way.
const middleOf = (picture, { x, y, w, h } = { x: 0, y: 0, w: picture.width, h: picture.height }) => meanOf(crop(picture, {
  x: Math.round(x + w * 0.4), y: Math.round(y + h * 0.4), w: Math.round(w * 0.2), h: Math.round(h * 0.2),
})).slice(0, 3);

test("a comparison shows the photos' previews at once, and the originals once they are read", async () => {
  test.setTimeout(90_000);
  const names = ["0Y1A6707-9.jpg", "IMG_0695-Enhanced-NR-3.jpg"]; // 2400 × 1600 each
  const cardOf = (name) => cards().and(page().locator(`[data-image-path$='${name}']`));
  const files = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await cardOf(name).getAttribute("data-image-path")])));
  const letThrough = await holdOriginals(names);
  try {
    await cardOf(names[0]).click();
    await cardOf(names[1]).click({ modifiers: ["ControlOrMeta"] });
    await cardOf(names[0]).click({ button: "right" });
    await page().getByText("Compare", { exact: true }).click();
    await expect(page().getByTestId("compare-header")).toBeVisible();

    const original = (name) => page().locator(`[data-testid="compare-image"][alt="${name}"]`);
    const cell = (name) => original(name).locator("..");
    const preview = (name) => cell(name).getByTestId("compare-preview");
    const wide = (img) => img.evaluate((el) => (el.complete ? el.naturalWidth : 0));
    // Whether what is seen of a photo is that photo and not the black behind it.
    const isSeen = async (name) => {
      const shot = await readRaw(await captureElement(ctx.app, page(), cell(name)));
      const k = Math.min(shot.width / 2400, shot.height / 1600);
      const [w, h] = [2400 * k, 1600 * k];
      const seen = middleOf(shot, { x: (shot.width - w) / 2, y: (shot.height - h) / 2, w, h });
      const wanted = middleOf(await readRaw(files[name]));
      return seen.every((v, c) => Math.abs(v - wanted[c]) < 15);
    };

    await expect(page().getByTestId("compare-image")).toHaveCount(2);
    for (const name of names) {
      await expect.poll(() => wide(preview(name)), { timeout: 10_000 }).toBe(512);
      await expect(preview(name)).toBeVisible();
      await expect(original(name)).toBeHidden();
      expect(await wide(original(name))).toBe(0);
      await expect.poll(() => isSeen(name), { timeout: 10_000, message: `the preview of ${name}` }).toBe(true);
    }

    await letThrough();
    for (const name of names) {
      await expect(original(name)).toBeVisible({ timeout: 15_000 });
      expect(await wide(original(name))).toBe(2400);
      // Over the preview, in the same place.
      expect(await original(name).boundingBox()).toEqual(await preview(name).boundingBox());
      await expect.poll(() => isSeen(name), { timeout: 10_000, message: `the original of ${name}` }).toBe(true);
    }
    await page().getByTestId("compare-close").click();
    await expect(page().getByTestId("compare-header")).toHaveCount(0);
  } finally {
    await letThrough();
  }
});

// ── The lightbox's toolbar ───────────────────────────────────────────────────

test("a button of the lightbox's toolbar says what it does, and its key, while the pointer is on it, one at a time", async () => {
  test.setTimeout(60_000);
  await cards().and(page().locator('[data-asset-type="image"]')).first().dblclick();
  await expect(lightbox(page())).toBeVisible();
  await pinLightboxControls(page());
  const tools = lightbox(page()).locator(".lightbox-tools");
  const button = (name) => tools.getByRole("button", { name, exact: true });
  const mod = process.platform === "darwin" ? "⌘" : "Ctrl+";
  // Each button's name, what it says a press does now, and its key.
  const SAYS = [
    ["Play slideshow", "Play slideshow", null],
    ["Edit", "Edit", "E"],
    ["Soft Proof", "Soft Proof", `${mod}P`],
    ["Black and white preview", "Black and white preview", null],
    ["Info", "Info", "I"],
    ["Pin preview controls", "Unpin preview controls", null], // they are pinned
  ];
  expect(await tools.getByRole("button").evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")))).toEqual(SAYS.map(([name]) => name));
  // The system's own would come as well, a second later.
  await expect(tools.locator("[title]")).toHaveCount(0);

  const seen = () => tools.locator(".lightbox-tip").evaluateAll((tips) => tips.filter((tip) => {
    const { visibility, opacity } = getComputedStyle(tip);
    return visibility === "visible" && Number(opacity) > 0;
  }).map((tip) => [tip.firstChild.textContent, tip.querySelector("kbd")?.textContent ?? null]));
  const { width, height } = await lightbox(page()).boundingBox();
  await page().mouse.move(width / 2, height / 2);
  await expect.poll(seen).toEqual([]);

  // How many there were at the most in any frame, from the first button to the last.
  await page().evaluate(() => {
    const watch = { most: 0, isOn: true };
    window.tipsWatched = watch;
    const look = () => {
      const now = [...document.querySelectorAll(".lightbox-tip")].filter((tip) => getComputedStyle(tip).visibility === "visible" && Number(getComputedStyle(tip).opacity) > 0);
      watch.most = Math.max(watch.most, now.length);
      if (watch.isOn) requestAnimationFrame(look);
    };
    look();
  });
  for (const [name, says, key] of SAYS) {
    await button(name).hover();
    await expect.poll(seen, { message: name }).toEqual([[says, key]]);
    // Under the button, in the middle of it, all of it in the window.
    const [under, tip] = [await button(name).boundingBox(), await button(name).locator(".lightbox-tip").boundingBox()];
    expect(tip.y).toBeGreaterThanOrEqual(under.y + under.height);
    expect(tip.x + tip.width / 2).toBeCloseTo(under.x + under.width / 2, 0);
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(await page().evaluate(() => innerWidth));
  }
  expect(await page().evaluate(() => {
    window.tipsWatched.isOn = false;
    return window.tipsWatched.most;
  })).toBe(1);

  // Pressed, it is gone; then it says what the next press does.
  const mono = button("Black and white preview");
  await mono.hover();
  await expect.poll(seen).toEqual([["Black and white preview", null]]);
  await page().mouse.down();
  await expect.poll(seen).toEqual([]);
  await page().mouse.up();
  await expect(mono).toHaveAttribute("aria-pressed", "true");
  await expect.poll(seen).toEqual([["Show in color", null]]);
  await mono.click();
  await expect(mono).toHaveAttribute("aria-pressed", "false");
  await page().mouse.move(width / 2, height / 2);
  await expect.poll(seen).toEqual([]);
  await page().keyboard.press("Escape");
  await expect(lightbox(page())).toHaveCount(0);
});

// ── The Tags page ────────────────────────────────────────────────────────────

const LONG = "a-tag-whose-name-is-longer-than-any-column-of-the-page-is-wide";
const ROLLS = Array.from({ length: 13 }, (_, i) => `roll-${String(i + 1).padStart(2, "0")}`);
const tagged = () => page().getByTestId("tags-view");
const rows = () => tagged().locator('[data-tags-group="ungrouped"] [data-tag-row]');
const rowOf = (tag) => tagged().locator(`[data-tag-row="${tag}"]`);

async function openTags() {
  if (await tagged().isVisible()) return;
  // The first roll is on three photos, the rest on one.
  await page().evaluate(async ([rolls, long]) => {
    const photos = (await window.mediaWorkspace.browseImages({ status: "all", limit: 100 })).slice(0, 3).map((row) => row.asset_id);
    await window.mediaWorkspace.addAssetTags(photos, rolls.slice(0, 1));
    await window.mediaWorkspace.addAssetTags(photos.slice(0, 1), [...rolls.slice(1), long]);
  }, [ROLLS, LONG]);
  await page().getByTestId("sidebar-tags").click();
  await expect(rowOf(LONG)).toBeVisible();
}
// The rows of the tags in no group, and how much room their columns have.
const laidOut = () => tagged().locator('[data-tags-group="ungrouped"] .grid').evaluate((grid) => {
  const boxOf = (el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom };
  };
  return {
    room: grid.getBoundingClientRect().width,
    rows: [...grid.querySelectorAll("[data-tag-row]")].map((row) => ({
      tag: row.dataset.tagRow, box: boxOf(row), name: boxOf(row.querySelector("[data-tag-open]")), count: boxOf(row.querySelector('[aria-label$=" photo"], [aria-label$=" photos"]')),
    })),
  };
});

test("the Tags page has a group in as many columns as there is room for, and each count is near its name", async () => {
  test.setTimeout(60_000);
  await openTags();
  const columnsAt = {};
  for (const width of [1200, 800, 560]) {
    await atWindowSize(ctx, [width, 720], async () => {
      const { room, rows: all } = await laidOut();
      expect(all.length).toBeGreaterThanOrEqual(ROLLS.length + 1);
      // A column is 220 px at the least, 16 px from the next.
      const columns = Math.floor((room + 16) / 236);
      const lefts = [...new Set(all.map(({ box }) => Math.round(box.left)))];
      expect(lefts, `columns at ${width}`).toHaveLength(columns);
      expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
      columnsAt[width] = columns;
      for (const [i, { tag, box, name, count }] of all.entries()) {
        const what = `${tag} at ${width}`;
        expect(Math.round(box.left), what).toBe(lefts[i % columns]); // along the row, then the next row
        expect(box.bottom - box.top, what).toBeCloseTo(28, 0);
        expect(box.top, what).toBeCloseTo(all[0].box.top + 28 * Math.floor(i / columns), 0);
        if (i % columns) expect(box.left - all[i - 1].box.right, what).toBeCloseTo(16, 0);
        // What a row says is in it, the count at its end.
        expect(name.right, what).toBeLessThan(count.left);
        expect(box.right - count.right, what).toBeCloseTo(6, 0);
        expect(count.left - name.left, what).toBeLessThan(456); // no column is as wide as two and the space between them
      }
    });
  }
  expect(columnsAt[1200]).toBeGreaterThanOrEqual(3);
  expect(columnsAt[800]).toBeLessThan(columnsAt[1200]);
  expect(columnsAt[560]).toBe(1);
  // A name too long for its column is cut, not its count.
  expect(await rowOf(LONG).locator("[data-tag-open]").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test("a tag's count is a number, the menu comes in its place under the pointer, and a pinned one is first and keeps its pin in sight", async () => {
  test.setTimeout(60_000);
  await openTags();
  await rowOf(ROLLS[6]).scrollIntoViewIfNeeded(); // the last group is far down the page
  await pointerAway();
  const parts = (tag) => ({
    count: rowOf(tag).locator('[aria-label$=" photo"], [aria-label$=" photos"]'),
    pin: rowOf(tag).locator("[data-tag-pin]"),
    menu: rowOf(tag).locator("[data-tag-menu]"),
  });
  const expectSeen = async (tag, wanted) => {
    for (const [part, isSeen] of Object.entries(wanted)) await expect(parts(tag)[part], `${tag}'s ${part}`).toHaveCSS("opacity", isSeen ? "1" : "0");
  };
  const [often, once] = [ROLLS[0], ROLLS[6]];
  for (const [tag, number, words] of [[often, "3", "3 photos"], [once, "1", "1 photo"]]) {
    await expect(parts(tag).count).toHaveText(number);
    await expect(parts(tag).count).toHaveAttribute("aria-label", words);
    await expect(parts(tag).count).toHaveAttribute("title", words);
  }

  await expectSeen(once, { count: true, pin: false, menu: false });
  const before = await rowOf(once).boundingBox();
  const count = await parts(once).count.boundingBox();
  await rowOf(once).hover();
  await expectSeen(once, { count: false, pin: true, menu: true });
  await expectSeen(often, { count: true, pin: false, menu: false });
  expect(await rowOf(once).boundingBox()).toEqual(before);
  const menu = await parts(once).menu.boundingBox();
  const [x, y] = [count.x + count.width / 2, count.y + count.height / 2];
  expect(x > menu.x && x < menu.x + menu.width && y > menu.y && y < menu.y + menu.height, "the menu's button is where the count was").toBe(true);

  // Pinned, it goes first in its group, and its pin stays without the pointer.
  await expect(parts(once).pin).toHaveAttribute("title", "Pin");
  await parts(once).pin.click();
  await expect(parts(once).pin).toHaveAttribute("aria-pressed", "true");
  await expect(rows().first()).toHaveAttribute("data-tag-row", once);
  await pointerAway();
  await expectSeen(once, { count: true, pin: true, menu: false });

  // From the menu it is let go of again.
  await rowOf(once).hover();
  await parts(once).menu.click();
  const items = page().getByTestId("tag-row-menu").getByRole("button");
  await expect(items).toHaveText(["Show photos", "Move to…", "Rename", "Unpin", "Delete"]);
  await items.nth(3).click();
  await expect(items).toHaveCount(0);
  await expect(parts(once).pin).toHaveAttribute("aria-pressed", "false");
  await expect(rows().first()).toHaveAttribute("data-tag-row", often); // the one of most photos
  await pointerAway();
  await expectSeen(once, { count: true, pin: false, menu: false });
});
