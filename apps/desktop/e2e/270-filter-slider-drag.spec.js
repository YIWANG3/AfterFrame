// The sliders in the filter bar's panels (the share of a colour, ISO, aperture,
// focal length) are followed by a drag all the way: the panel is opened from a
// chip that can itself be dragged along the bar, and the chip leaves the drag
// alone. The thumb and its number move at once; the gallery is asked when the
// drag stops or ends, not for every value passed. Closing the panel keeps the
// last value, and nothing changes after it is closed.

const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callToolOk, galleryCards, showFacet } = require("./helpers/app");
const sliders = require("./helpers/filterSliders");
const { ignoreRealMouse } = require("./helpers/mouse");
const { sqlite } = require("./helpers/sqlite");

// One app across the file; each test starts from a cleared bar.
test.describe.configure({ mode: "serial" });

const PHOTOS = 13;
const BLUE = "#395aa3";
let ctx;
let order; // the chips, as they are put in the bar
const w = () => ctx.window;
const bar = () => w().locator("[data-filter-bar]");
const chip = (id) => bar().locator(`[data-facet-chip="${id}"]`);
const panel = () => w().locator("[data-popover-panel]");
const number = () => panel().getByRole("spinbutton").first();
const chipOrder = () => bar().locator("[data-facet-chip]").evaluateAll((all) => all.map((el) => el.dataset.facetChip));
// The n-th photo is 5n % blue, and was taken at ISO 100n.
const withShare = (percent) => Array.from({ length: PHOTOS }, (_, i) => 5 * (i + 1)).filter((share) => share >= percent).length;
const withIso = (least) => Array.from({ length: PHOTOS }, (_, i) => 100 * (i + 1)).filter((iso) => iso >= least).length;

const libraryCount = () => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }).then((all) => all.length));

// How often the gallery and the options' counts were asked for; `log`: the filters
// the gallery was asked with each time, and when.
const asked = () => ctx.app.evaluate(() => globalThis.__asked);
const askedAnew = () => ctx.app.evaluate(() => { globalThis.__asked = { browse: 0, facets: 0, log: [] }; });
const askedFor = async (key) => (await asked()).log.map(({ filters }) => filters?.[key]);
// The filters the gallery was last asked with.
const lastAsked = () => ctx.app.evaluate(() => globalThis.__lastFilters);
const settled = () => expect(bar()).toHaveAttribute("data-facets-ready", "true");

const pauseForEver = (waits) => sliders.pauseForEver(w(), waits);
const waiting = () => sliders.waitingSliders(w());
const dragTo = (slider, to) => sliders.dragSlider(w(), slider, to);

async function openColour() {
  await chip("color").getByRole("button").click();
  await w().locator("[data-color-hex-input]").fill(BLUE);
  await w().locator("[data-color-hex-input]").press("Enter");
  await expect(galleryCards(w())).toHaveCount(PHOTOS);
  await settled();
  return w().getByTestId("color-share");
}

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "filter-slider-drag",
    prepareCatalog(catalogDir) {
      sqlite(path.join(catalogDir, "catalog.sqlite3"), `
        CREATE TEMP TABLE blue AS SELECT hex, l, a, b FROM asset_colors WHERE hex = '${BLUE}';
        CREATE TEMP TABLE photos AS SELECT asset_id, ROW_NUMBER() OVER (ORDER BY stem) AS n FROM assets WHERE asset_type = 'image';
        DELETE FROM asset_colors;
        INSERT INTO asset_colors (asset_id, rank, hex, share, l, a, b) SELECT asset_id, 0, hex, n * 0.05, l, a, b FROM photos, blue;
        UPDATE assets SET metadata_json = json_set(metadata_json, '$.iso', 100 * (SELECT n FROM photos WHERE photos.asset_id = assets.asset_id))
          WHERE asset_id IN (SELECT asset_id FROM photos);`);
    },
  });
  await ignoreRealMouse(ctx);
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.__asked = { browse: 0, facets: 0, log: [] };
    for (const [channel, name] of [["workspace:browse", "browse"], ["workspace:facet-values", "facets"]]) {
      const own = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (...args) => {
        // Not what covers and the Discover page read, which is ahead of time a while after the start.
        if (name === "browse" && !("search" in args[1])) return own(...args);
        globalThis.__asked[name] += 1;
        if (name === "browse") {
          globalThis.__lastFilters = args[1].filters;
          globalThis.__asked.log.push({ filters: args[1].filters, at: Date.now() });
        }
        const answer = await own(...args);
        if (name === "facets") await globalThis.__optionsHeld;
        return answer;
      });
    }
  });
  await showFacet(w(), "iso");
  await showFacet(w(), "color");
  order = await chipOrder();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

// The gallery with the bar above it and nothing it is narrowed by, from wherever a test has left.
async function startOver() {
  await w().mouse.up();
  await sliders.endPauses(w());
  const open = w().locator("[data-popover-panel], [data-filter-groups-dialog]");
  while (await open.count()) await w().keyboard.press("Escape");
  if (!(await bar().isVisible())) await w().getByRole("button", { name: /^All Assets/ }).click();
  const clear = bar().getByRole("button", { name: /^Clear/ });
  if (await clear.count()) await clear.click();
  await expect(clear).toHaveCount(0);
  await settled();
}
test.afterEach(startOver);

test("the share of a colour follows a drag to its end, and the gallery is asked a few times, not for every value", async () => {
  const slider = await openColour();
  await pauseForEver();
  await askedAnew();
  await dragTo(slider, 0.5);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeGreaterThanOrEqual(40);
  expect(reached).toBeLessThanOrEqual(50);
  await expect(number()).toHaveValue(String(reached));
  expect(await waiting()).toBe(1);
  await expect(galleryCards(w())).toHaveCount(PHOTOS);
  expect((await asked()).browse).toBe(0);
  await w().mouse.up();

  await expect(chip("color")).toContainText(`≥${reached}%`);
  await expect(galleryCards(w())).toHaveCount(withShare(reached));
  await settled();
  expect(await waiting()).toBe(0);
  expect(await slider.inputValue()).toBe(String(reached));
  // Once; once more should the library have changed meanwhile.
  expect((await asked()).browse).toBeLessThanOrEqual(2);
  expect((await asked()).facets).toBeLessThanOrEqual(2);
  // The chip whose panel this is has not been moved along the bar.
  expect(await chipOrder()).toEqual(order);

  // Back to nothing it is no condition any more, and the colour still is.
  await askedAnew();
  await dragTo(slider, -0.1);
  await expect(number()).toHaveValue("0");
  expect(await waiting()).toBe(1);
  expect((await asked()).browse).toBe(0);
  await w().mouse.up();
  await expect(galleryCards(w())).toHaveCount(PHOTOS);
  await expect(chip("color")).not.toContainText("%");
  await settled();
  expect((await asked()).log.map(({ filters }) => filters)).toEqual([{ color: BLUE }]);
});

test("so does ISO, whose photos show where the drag stops, the button still down", async () => {
  await chip("iso").getByRole("button").click();
  const slider = panel().locator("input[type=range]").first();
  await askedAnew();
  await pauseForEver([1000]); // the options are in, so it is the short wait that counts
  await dragTo(slider, 0.6);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeGreaterThanOrEqual(700);
  expect(reached).toBeLessThanOrEqual(900);
  await expect(galleryCards(w())).toHaveCount(withIso(reached));
  // Once; more only where a busy machine stalls in the middle of the drag.
  expect((await asked()).browse).toBeLessThanOrEqual(4);

  // And on from there, let go of before it has stopped.
  await settled();
  await sliders.endPauses(w());
  await pauseForEver();
  const box = await slider.boundingBox();
  await w().mouse.move(box.x + 8 + (box.width - 16) * 0.3, box.y + box.height / 2, { steps: 12 });
  const back = Number(await slider.inputValue());
  expect(back).toBeGreaterThanOrEqual(400);
  expect(back).toBeLessThanOrEqual(500);
  expect(await waiting()).toBe(1);
  await w().mouse.up();
  expect(await waiting()).toBe(0);
  await expect.poll(lastAsked).toEqual({ iso_min: back });
  await expect(galleryCards(w())).toHaveCount(withIso(back));
  await settled();
  expect((await asked()).browse).toBeLessThanOrEqual(8);
  expect(await chipOrder()).toEqual(order);

  // Back to its end it is no condition any more.
  await askedAnew();
  await dragTo(slider, -0.1);
  await expect(number()).toHaveValue("100");
  expect(await waiting()).toBe(1);
  expect((await asked()).browse).toBe(0);
  await w().mouse.up();
  await expect.poll(lastAsked).toBeUndefined();
  await expect(chip("iso")).toHaveText("ISO");
  await expect(galleryCards(w())).toHaveCount(await libraryCount());
});

test("while the options of the last stop are still out, the next stop waits for them, but no longer than a second", async () => {
  await chip("iso").getByRole("button").click();
  const slider = panel().locator("input[type=range]").first();
  await slider.evaluate((el) => el.addEventListener("input", () => { globalThis.__movedAt = Date.now(); }));
  await askedAnew();
  await ctx.app.evaluate(() => { globalThis.__optionsHeld = new Promise((resolve) => { globalThis.__giveOptions = resolve; }); });
  let reached;
  try {
    await dragTo(slider, 0.3);
    await expect.poll(lastAsked).toEqual({ iso_min: Number(await slider.inputValue()) });
    const box = await slider.boundingBox();
    await w().mouse.move(box.x + 8 + (box.width - 16) * 0.6, box.y + box.height / 2, { steps: 12 });
    reached = Number(await slider.inputValue());
    expect(reached).toBeGreaterThanOrEqual(700);
    await expect.poll(lastAsked).toEqual({ iso_min: reached });
    await expect(bar()).toHaveAttribute("data-facets-ready", "false");
    const { at } = (await asked()).log.find(({ filters }) => filters.iso_min === reached);
    const waited = at - await w().evaluate(() => globalThis.__movedAt);
    expect(waited).toBeGreaterThanOrEqual(950);
    expect(waited).toBeLessThan(3_000); // a busy machine's time to ask included
  } finally {
    await ctx.app.evaluate(() => { globalThis.__giveOptions(); globalThis.__optionsHeld = undefined; });
  }
  await w().mouse.up();
  await expect(galleryCards(w())).toHaveCount(withIso(reached));
});

test("Escape in the middle of a drag closes the panel on the last value, and letting go changes nothing", async () => {
  const slider = await openColour();
  await pauseForEver();
  await dragTo(slider, 0.4);
  const reached = Number(await slider.inputValue());
  await w().keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
  await expect(chip("color")).toContainText(`≥${reached}%`);
  await expect(galleryCards(w())).toHaveCount(withShare(reached));
  await settled();
  await askedAnew();
  const { x, y } = await galleryCards(w()).first().boundingBox();
  await w().mouse.move(x + 20, y + 20, { steps: 4 });
  await w().mouse.up();
  expect(await waiting()).toBe(0); // and so nothing is written later
  await settled();
  expect((await asked()).browse).toBe(0);
  await expect(chip("color")).toContainText(`≥${reached}%`);
  await expect(galleryCards(w())).toHaveCount(withShare(reached));
});

test("so it does with the far end of a range", async () => {
  await chip("iso").getByRole("button").click();
  await pauseForEver();
  const slider = panel().locator("input[type=range]").last();
  await dragTo(slider, 0.45);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeLessThanOrEqual(800);
  expect(await waiting()).toBe(1);
  await expect(galleryCards(w())).toHaveCount(await libraryCount());
  await w().keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
  await expect.poll(lastAsked).toEqual({ iso_max: reached });
  await w().mouse.up();
  await expect(galleryCards(w())).toHaveCount(PHOTOS - withIso(reached + 1));
  expect(await waiting()).toBe(0);

  // And with the panel left open, as it is let go of.
  await chip("iso").getByRole("button").click();
  await dragTo(slider, 0.25);
  const less = Number(await slider.inputValue());
  expect(less).toBeLessThanOrEqual(500);
  expect(await waiting()).toBe(1);
  await w().mouse.up();
  await expect.poll(lastAsked).toEqual({ iso_max: less });
  await expect(panel()).toBeVisible();
  await expect(galleryCards(w())).toHaveCount(PHOTOS - withIso(less + 1));

  // The near end leaves it where it is.
  await dragTo(panel().locator("input[type=range]").first(), 0.1);
  const least = Number(await panel().locator("input[type=range]").first().inputValue());
  expect(least).toBeGreaterThan(100);
  expect(least).toBeLessThan(less);
  await w().mouse.up();
  await expect.poll(lastAsked).toEqual({ iso_min: least, iso_max: less });
});

test("a number typed, dragged or stepped with the keys counts too, also when the panel is closed at once", async () => {
  const slider = await openColour();
  await pauseForEver();
  await number().click();
  await number().fill("39");
  await bar().click({ position: { x: 2, y: 2 } }); // outside the panel
  await expect(panel()).toHaveCount(0);
  await expect(chip("color")).toContainText("≥39%");
  await expect(galleryCards(w())).toHaveCount(withShare(39));

  await chip("color").getByRole("button").click();
  await slider.focus();
  await w().keyboard.press("ArrowRight");
  await w().keyboard.press("ArrowRight");
  await expect(number()).toHaveValue("41");
  await expect(galleryCards(w())).toHaveCount(withShare(41));
  // Held down, and the panel closed meanwhile.
  for (let i = 0; i < 5; i += 1) await w().keyboard.down("ArrowRight");
  await expect(number()).toHaveValue("46");
  await w().keyboard.press("Escape");
  await w().keyboard.up("ArrowRight");
  await expect(chip("color")).toContainText("≥46%");
  await expect(galleryCards(w())).toHaveCount(withShare(46));
  await settled();
  expect(await waiting()).toBe(0);

  // And closed with its own chip.
  await chip("color").getByRole("button").click();
  await slider.focus();
  for (let i = 0; i < 3; i += 1) await w().keyboard.down("ArrowRight");
  await expect(number()).toHaveValue("49");
  await chip("color").getByRole("button").click();
  await expect(panel()).toHaveCount(0);
  expect(await waiting()).toBe(0);
  await expect(chip("color")).toContainText("≥49%");
  await w().keyboard.up("ArrowRight");
  await expect(galleryCards(w())).toHaveCount(withShare(49));
  await settled();

  // And with the focus gone on before the key is up.
  await chip("color").getByRole("button").click();
  await slider.focus();
  await askedAnew();
  for (let i = 0; i < 2; i += 1) await w().keyboard.down("ArrowRight");
  await expect(number()).toHaveValue("51");
  expect(await waiting()).toBe(1);
  await chip("iso").getByRole("button").focus();
  expect(await waiting()).toBe(0);
  await expect(chip("color")).toContainText("≥51%");
  await w().keyboard.up("ArrowRight");
  await expect.poll(async () => (await lastAsked()).color_share_min).toBe(0.51);
  // Once: not for the step between, nor for the first digit of two.
  await settled();
  expect(await askedFor("color_share_min")).toEqual([0.51]);
  await number().click();
  await number().selectText();
  await askedAnew();
  await w().keyboard.press("5");
  await w().keyboard.press("3");
  expect(await waiting()).toBe(1);
  await chip("iso").getByRole("button").focus();
  await expect.poll(async () => (await lastAsked()).color_share_min).toBe(0.53);
  await settled();
  expect(await askedFor("color_share_min")).toEqual([0.53]);

  // One step for each pixel. A key pressed meanwhile, the focus elsewhere, finds the value there.
  const { x, y, width, height } = await number().boundingBox();
  await w().mouse.move(x + width / 2, y + height / 2);
  await w().mouse.down();
  await w().mouse.move(x + width / 2 + 10, y + height / 2, { steps: 10 });
  await expect(number()).toHaveValue("63");
  expect(await waiting()).toBe(1);
  await w().keyboard.press("Shift");
  expect(await waiting()).toBe(0);
  await expect(chip("color")).toContainText("≥63%");
  await w().mouse.move(x + width / 2 + 14, y + height / 2, { steps: 4 });
  await w().mouse.up();
  await expect(number()).toHaveValue("67");
  expect(await waiting()).toBe(0);
  await expect.poll(async () => (await lastAsked()).color_share_min).toBe(0.67);
  await expect(galleryCards(w())).toHaveCount(withShare(67));
});

test("a button pressed with Space while the mouse holds a number is for the number as it is then", async () => {
  await chip("iso").getByRole("button").click();
  await number().fill("200");
  await number().press("Enter");
  await expect(galleryCards(w())).toHaveCount(withIso(200));
  await w().getByRole("button", { name: "Save as smart collection" }).click();
  const name = w().locator("[data-smart-name-input] input");
  await name.fill("Above an ISO");
  await name.press("Enter");
  const saved = w().locator("[data-smart-collection]").filter({ hasText: "Above an ISO" });
  await saved.click({ button: "right" });
  await w().locator("[data-menu-item='edit-rules']").click();
  await expect(w().locator("[data-smart-editing]")).toContainText("Above an ISO");

  // The mouse takes the number on by `steps` of 50 each, and `button` has the focus.
  let at;
  const press = async () => {
    const { x, y, width, height } = await number().boundingBox();
    at = { x: x + width / 2, y: y + height / 2 };
    await w().mouse.move(at.x, at.y);
    await w().mouse.down();
  };
  const moveOn = async (steps) => {
    at.x += steps;
    await w().mouse.move(at.x, at.y, { steps });
  };
  const actions = w().locator("[data-filter-actions]");
  await chip("iso").getByRole("button").click();
  await settled();
  await pauseForEver();
  await press();
  await moveOn(4);
  await expect(number()).toHaveValue("400");
  await w().mouse.up();
  const save = actions.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled();
  await save.focus();
  await press();
  await moveOn(4);
  await askedAnew();
  await w().keyboard.down("Space");
  await moveOn(2);
  await w().keyboard.down("Space"); // held down, it repeats
  await moveOn(1);
  await expect(number()).toHaveValue("750");
  await settled();
  expect(await askedFor("iso_min")).toEqual([600]);
  await w().keyboard.up("Space");
  await expect(w().locator("[data-smart-editing]")).toHaveCount(0);
  await w().mouse.up();
  const rules = () => w().evaluate(() => window.mediaWorkspace.listCollections().then((all) => all.find((one) => one.name === "Above an ISO").rules));
  expect((await rules()).filters).toEqual({ iso_min: 750 });

  // Clear is the last word, also once the mouse lets go.
  await sliders.endPauses(w());
  await w().getByRole("button", { name: /^All Assets/ }).click();
  await w().getByTitle("Rating ≥ 1").click();
  const clear = bar().getByRole("button", { name: /^Clear/ });
  await expect(clear).toBeVisible();
  await settled();
  await chip("iso").getByRole("button").click();
  await pauseForEver();
  await clear.focus();
  await press();
  await w().keyboard.down("Space");
  await moveOn(4);
  await expect(number()).toHaveValue("300");
  await w().keyboard.up("Space");
  await expect(clear).toHaveCount(0);
  await w().mouse.up();
  expect(await waiting()).toBe(0);
  await expect(chip("iso")).toHaveText("ISO");
  await expect(galleryCards(w())).toHaveCount(await libraryCount());
});

test("a button pressed right as a slider has stopped for long enough keeps what the slider was moved to", async () => {
  await chip("iso").getByRole("button").click();
  const slider = panel().locator("input[type=range]").first();
  await w().evaluate(() => {
    const start = globalThis.setTimeout;
    globalThis.setTimeout = (callback, delay, ...args) => start(delay !== 180 ? callback : () => {
      globalThis.setTimeout = start;
      callback();
      document.querySelector("[data-filter-bar] [title='Rating ≥ 1']").click();
    }, delay, ...args);
  });
  await slider.focus();
  await w().keyboard.down("ArrowRight");
  await expect.poll(lastAsked).toMatchObject({ rating_min: 1 });
  expect(await lastAsked()).toEqual({ rating_min: 1, iso_min: 150 });
  await expect(chip("iso")).toContainText("150");
  await w().keyboard.up("ArrowRight");
});

test("a slider in a condition group is the group's as it is moved: no photos are read for it", async () => {
  await bar().getByRole("button", { name: "Add filter", exact: true }).click();
  await w().locator("[data-filter-groups-entry]").click();
  const dialog = w().locator("[data-filter-groups-dialog]");
  const group = dialog.locator('[data-filter-group-index="0"]');
  await group.getByRole("button", { name: "Add condition" }).click();
  await w().locator('[data-facet-slot="iso"]').click();
  await w().keyboard.press("Escape");
  await group.locator('[data-facet-chip="iso"]').getByRole("button").click();
  const slider = panel().locator("input[type=range]").first();
  const noCondition = group.getByText("Pick at least one condition in a group");
  await expect(noCondition).toBeVisible();
  await askedAnew();
  await pauseForEver();
  await dragTo(slider, 0.6);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeGreaterThanOrEqual(700);
  await expect(noCondition).toHaveCount(0);
  expect(await waiting()).toBe(0);
  await w().mouse.up();
  await w().keyboard.press("Escape");

  // Beside the group's other condition, and not in the next group.
  const addRating = async (to, n) => {
    await to.getByRole("button", { name: "Add condition" }).click();
    await w().locator('[data-facet-slot="rating"]').click();
    await w().keyboard.press("Escape");
    await to.getByTitle(`Rating ≥ ${n}`).click();
  };
  await addRating(group, 1);
  await addRating(dialog.locator('[data-filter-group-index="1"]'), 5);
  await group.locator('[data-facet-chip="iso"]').getByRole("button").click();
  await dragTo(slider, 0.3);
  const back = Number(await slider.inputValue());
  expect(back).toBeLessThanOrEqual(500);
  await w().mouse.up();
  await w().keyboard.press("Escape");
  expect((await asked()).browse).toBe(0);
  await dialog.locator("[data-filter-groups-apply]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(lastAsked).toEqual({ any_of: [{ iso_min: back, rating_min: 1 }, { rating_min: 5 }] });
});

test("a slider still held when an agent opens another page has its last value", async () => {
  await chip("iso").getByRole("button").click();
  await pauseForEver();
  const slider = panel().locator("input[type=range]").first();
  await dragTo(slider, 0.6);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeGreaterThanOrEqual(700);
  await callToolOk(ctx.mcpPort, "show_in_app", { view: "people" });
  await expect(bar()).toHaveCount(0);
  await expect.poll(lastAsked).toEqual({ iso_min: reached });
  await w().mouse.up();
  await w().getByRole("button", { name: /^All Assets/ }).click();
  await expect(bar()).toBeVisible();
});

// Pastes an image to search by. Its answer, one photo, comes when what this returns is called.
async function searchByImage() {
  await ctx.app.evaluate(() => { globalThis.__answerSearch = undefined; });
  await ctx.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("workspace:search-reference");
    ipcMain.handle("workspace:search-reference", () => new Promise((resolve) => { globalThis.__answerSearch = resolve; }));
  });
  const [asset] = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 }));
  const box = w().locator("[data-toolbar-search]");
  await box.focus();
  await box.evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(8)], "copied.jpg", { type: "image/jpeg" }));
    input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect.poll(() => ctx.app.evaluate(() => typeof globalThis.__answerSearch)).toBe("function");
  return async () => {
    await ctx.app.evaluate((_, id) => globalThis.__answerSearch({ ids: [id], thumbnail: null, vision: "v" }), asset.asset_id);
    await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1 })); // the answer is in by then
  };
}

test("a slider moved while an image is searched by is the later choice: its photos stay", async () => {
  const answer = await searchByImage();
  await chip("iso").getByRole("button").click();
  await pauseForEver();
  const slider = panel().locator("input[type=range]").first();
  await dragTo(slider, 0.6);
  const reached = Number(await slider.inputValue());
  expect(reached).toBeGreaterThanOrEqual(700);
  await answer();
  await w().mouse.up();
  await expect(galleryCards(w())).toHaveCount(withIso(reached));
  await expect(slider).toHaveValue(String(reached));
  await expect(w().getByTestId("gallery-title")).not.toHaveText("Matches");
});

test("what leaves the filters as they are leaves a search by an image out", async () => {
  const answer = await searchByImage();
  await chip("camera").getByRole("button").click();
  await panel().getByRole("button", { name: "Any Camera" }).click();
  await w().keyboard.press("Escape");
  // The number is at its lower end, and dragged further.
  await chip("iso").getByRole("button").click();
  const { x, y, width, height } = await number().boundingBox();
  await w().mouse.move(x + width / 2, y + height / 2);
  await w().mouse.down();
  await w().mouse.move(x + width / 2 - 12, y + height / 2, { steps: 6 });
  await w().mouse.up();
  await answer();
  await expect(w().getByTestId("gallery-title")).toHaveText("Matches");
  await expect(galleryCards(w())).toHaveCount(1);
  await w().keyboard.press("Escape");
  await w().getByRole("button", { name: /^All Assets/ }).click();
  await expect(galleryCards(w())).toHaveCount(await libraryCount());
});

// An agent shows the user a photo that the range leaves out: the view is cleared for it.
for (const [when, isFiltered] of [["whose photos show", true], ["that is still on its way to the gallery", false]]) {
  test(`a slider ${when} gives way to a photo an agent shows, and letting go of it does not hide the photo`, async () => {
    const [asset] = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", filters: { iso_max: 100 }, limit: 1 }));
    const all = await libraryCount();
    await chip("iso").getByRole("button").click();
    const slider = panel().locator("input[type=range]").first();
    if (!isFiltered) await pauseForEver();
    await dragTo(slider, 0.6);
    const reached = Number(await slider.inputValue());
    expect(reached).toBeGreaterThanOrEqual(700);
    await expect(galleryCards(w())).toHaveCount(isFiltered ? withIso(reached) : all);
    if (isFiltered) await pauseForEver();
    else expect(await waiting()).toBe(1);
    await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [asset.asset_id] });
    await expect(galleryCards(w())).toHaveCount(all);
    await expect(bar().getByRole("button", { name: /^Clear/ })).toHaveCount(0);
    await w().mouse.up();
    await settled();
    expect(await waiting()).toBe(0);
    await expect(galleryCards(w())).toHaveCount(all);
    await expect(slider).toHaveValue("100");
    await expect(bar().getByRole("button", { name: /^Clear/ })).toHaveCount(0);
  });
}
