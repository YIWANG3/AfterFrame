// The gallery stays where it was under whatever is opened over it: the editor, closed without
// a save or after one, and the collage. A picture saved there is a new photo of the library, and
// by default the newest is first, so it comes in ahead of the ones on screen: each of those goes
// one place on, and the one at the end of its row went down to the next. After a collage, and in
// a search that was answered again with the new photo in it, the grid went back to its first
// page: to the top, with the first photo selected.

const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, galleryCards, waitForEditor, openEditorOn, openTool, closeEditor, escapeEditor, dismissToasts, atWindowSize,
} = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { repaintPicture, fakeRepaintProvider, addRepaintProvider, startRepaint, repaintEnd } = require("./helpers/repaint");

const PAGE = 180;
const BULK = 3 * PAGE + 60;

test.describe("the gallery under the editor and the collage", () => {
  let ctx;
  let provider;
  let files = 0;

  const w = () => ctx.window;
  const scroller = () => w().getByTestId("gallery-scroll");
  const cardOf = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const box = () => w().getByTestId("search-box").locator("input").first();
  const editor = () => w().locator("[data-layer='editor']");
  const toast = (hasText) => w().getByTestId("toast-card").filter({ hasText });
  const newFile = (name) => path.join(ctx.userDataDir, `${name}-${++files}.jpg`);
  const order = (options) => w().evaluate(async (asked) => (await window.mediaWorkspace.browseImages({
    status: "all", sort: "imported-desc", limit: 1000, ...asked,
  })).map((row) => row.asset_id), options);

  // The cards that are whole on screen, in the grid's order, each with where it is.
  const shown = () => scroller().evaluate((grid) => {
    const view = grid.getBoundingClientRect();
    const toolbar = document.querySelector(".gallery-toolbar")?.getBoundingClientRect().bottom ?? view.top;
    return [...grid.querySelectorAll("[data-gallery-item='true']")]
      .map((card) => ({ id: card.dataset.assetId, at: card.getBoundingClientRect() }))
      .filter(({ at }) => at.top >= Math.max(view.top, toolbar) && at.bottom <= view.bottom)
      .map(({ id, at }) => ({ id, left: at.left, top: at.top }))
      .sort((a, b) => a.top - b.top || a.left - b.left);
  });
  const primary = () => scroller().getAttribute("data-primary");
  const selected = () => w().evaluate(() => [...document.querySelectorAll("[data-gallery-item='true'][data-selected='true']")]
    .map((card) => card.dataset.assetId).sort());

  // Down past the first page, which is all the grid reads of a place it goes to.
  async function goDeep() {
    await expect.poll(async () => {
      await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
      return Number(await scroller().getAttribute("data-count"));
    }, { timeout: 30_000 }).toBeGreaterThanOrEqual(3 * PAGE);
    await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight * 0.7; });
    await settled();
  }
  async function settled() {
    let last;
    await expect.poll(async () => {
      const now = JSON.stringify(await shown());
      const still = now === last && now !== "[]";
      last = now;
      return still;
    }, { intervals: [200] }).toBe(true);
  }
  // The last one of a row: one place on is the next row. Of a waterfall, any.
  async function endOfRow() {
    const cards = await shown();
    const last = Math.max(...cards.map(({ left }) => left));
    const ends = cards.filter(({ left }) => last - left < 2);
    return ends[Math.floor((ends.length - 1) / 2)];
  }

  // What `act` does leaves the card where it is, at every frame, and selected from when it was.
  // Where a new photo comes in ahead (`pushed`), the card is one place on by the end.
  async function staysPut({ id, left, top }, act, { pushed = true } = {}) {
    await w().evaluate((assetId) => {
      const grid = document.querySelector("[data-testid='gallery-scroll']");
      const seen = window.__seen = { tops: new Set(), primaries: [], on: true };
      const look = () => {
        const card = grid.querySelector(`[data-asset-id="${assetId}"]`);
        seen.tops.add(card ? Math.round(card.getBoundingClientRect().top) : "gone");
        if (seen.primaries.at(-1) !== grid.dataset.primary) seen.primaries.push(grid.dataset.primary);
        if (seen.on) requestAnimationFrame(look);
      };
      look();
    }, id);
    await act();
    if (pushed) {
      await expect.poll(async () => Math.abs(((await shown()).find((card) => card.id === id)?.left ?? left) - left),
        { message: "the new photo has come in ahead", timeout: 20_000 }).toBeGreaterThan(1);
    }
    await settled();
    const { tops, primaries } = await w().evaluate(() => {
      window.__seen.on = false;
      return { tops: [...window.__seen.tops], primaries: window.__seen.primaries };
    });
    expect(tops.filter((at) => at === "gone" || Math.abs(at - top) > 1), `the card was at ${top}`).toEqual([]);
    expect(primaries.slice(primaries.indexOf(id)), "the photos selected one after the other").toEqual([id]);
  }

  async function edit(id) {
    await dismissToasts(w());
    await cardOf(id).click();
    await expect.poll(primary).toBe(id);
    await w().keyboard.press("e");
    await expect(editor()).toBeVisible({ timeout: 15_000 });
    await waitForEditor(w(), { preview: true });
  }
  async function saveAs(name = "saved") {
    const file = newFile(name);
    await w().evaluate((to) => window.__afterframeTest.saveAs(to), file);
    await expect(toast(path.basename(file))).toBeVisible({ timeout: 30_000 });
    return file;
  }
  // Saved over its own file, until that is another one and the button has nothing left to save.
  async function overwrite(id) {
    const { image_path: file } = await w().evaluate((assetId) => window.mediaWorkspace.getAssetDetailById(assetId), id);
    const before = fs.statSync(file).mtimeMs;
    const button = editor().getByRole("button", { name: "Overwrite", exact: true });
    await button.click();
    await w().locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite", exact: true }).click();
    await expect.poll(() => fs.statSync(file).mtimeMs, { timeout: 30_000 }).not.toBe(before);
    await expect(button).toBeDisabled({ timeout: 30_000 });
  }
  const shapeOf = (id) => cardOf(id).evaluate((card) => parseFloat(card.style.getPropertyValue("--img-w")) / parseFloat(card.style.getPropertyValue("--img-h")));
  async function layout(mode) {
    await w().getByTestId("display-mode-trigger").click();
    await w().getByTestId(`display-mode-${mode}`).click();
  }
  const idOf = async (file) => (await w().evaluate((at) => window.mediaWorkspace.getAssetDetail(at), file)).asset_id;

  // Both selected, the first one last: that is the one the Inspector shows.
  async function pick(ids) {
    await dismissToasts(w());
    await cardOf(ids[1]).click();
    await cardOf(ids[0]).click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(selected).toEqual([...ids].sort());
    await expect.poll(primary).toBe(ids[0]);
  }
  // The photos picked in a collage of their own, exported and closed again.
  async function collage(ids) {
    const file = newFile("collage");
    await ctx.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, file);
    await cardOf(ids[0]).click({ button: "right" });
    await w().getByText(/^Collage$/).click();
    const button = w().getByRole("button", { name: "Export", exact: true });
    await expect(button).toBeEnabled({ timeout: 15_000 });
    await button.click();
    await expect(toast("Collage exported")).toBeVisible({ timeout: 30_000 });
    await w().keyboard.press("Escape");
    await expect(w().locator("[data-layer='overlay']")).toHaveCount(0);
  }

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    provider = await fakeRepaintProvider();
    ctx = await launchApp({
      testName: "gallery-keeps-place",
      prepareCatalog: (dir) => cloneAssets(dir, Array.from({ length: BULK }, (_, i) => `place-${String(i + 1).padStart(4, "0")}`)),
    });
    await addRepaintProvider(w(), provider);
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    provider?.close();
  });

  test("the editor closed without a save, or after an overwrite, moves nothing", async () => {
    test.setTimeout(90_000);
    await goDeep();
    const card = await endOfRow();
    await staysPut(card, async () => {
      await edit(card.id);
      await escapeEditor(w());
    }, { pushed: false });
    await staysPut(card, async () => {
      await edit(card.id);
      await w().evaluate(() => window.__afterframeTest.addTextLayer("over"));
      await overwrite(card.id);
      await closeEditor(w());
    }, { pushed: false });
  });

  for (const mode of ["grid", "tiles", "justified", "waterfall"]) {
    test(`a picture saved as a new photo leaves the ones on screen where they are: ${mode}`, async () => {
      test.setTimeout(90_000);
      // The Layout button is hidden in a toolbar of 640 px or less: give it room.
      await atWindowSize(ctx, [1440, 900], async () => {
        await layout(mode);
        await goDeep();
        const card = await endOfRow();
        expect((await order()).indexOf(card.id)).toBeGreaterThan(PAGE);
        await staysPut(card, async () => {
          await edit(card.id);
          await saveAs();
          await escapeEditor(w());
        });
      });
    });
  }

  test("so do a new version of the photo, and a repaint that is done once the editor is closed", async () => {
    test.setTimeout(120_000);
    await atWindowSize(ctx, [1440, 900], () => layout("grid"));
    await goDeep();
    const versioned = await endOfRow();
    await staysPut(versioned, async () => {
      await edit(versioned.id);
      await w().evaluate(() => window.__afterframeTest.addTextLayer("version"));
      await w().evaluate(() => window.__afterframeTest.waitForRender());
      await w().getByTestId("versions-menu").click();
      await w().getByTestId("image-new-version").click();
      await expect(w().getByTestId("toast-card")).toBeVisible({ timeout: 30_000 });
      await closeEditor(w());
    });

    const repainted = await endOfRow();
    provider.answer(await repaintPicture());
    provider.hold();
    await staysPut(repainted, async () => {
      await edit(repainted.id);
      await openTool(w(), "repaint");
      await startRepaint(w(), "make it dusk");
      await closeEditor(w());
      provider.release();
      expect((await repaintEnd(w())).status).toBe("succeeded");
    });
  });

  // After the layouts above: it has a row of its own there from now on, which takes up what comes in
  // ahead of it.
  test("a photo overwritten in another shape, which its row has no room for, stays at its height", async () => {
    test.setTimeout(90_000);
    await atWindowSize(ctx, [1440, 900], async () => {
      await layout("justified");
      await goDeep();
      const card = await endOfRow();
      const before = await shapeOf(card.id);
      await staysPut(card, async () => {
        await edit(card.id);
        await w().evaluate(() => window.__afterframeTest.loadRecipe({ geometry: { crop: { x: 0, y: 0.4, w: 1, h: 0.2 } } }));
        await w().evaluate(() => window.__afterframeTest.waitForRender());
        await overwrite(card.id);
        await closeEditor(w());
      });
      expect(await shapeOf(card.id)).toBeGreaterThan(4 * before);
      await layout("grid");
    });
  });

  test("a collage leaves the grid where it is, with the same photos selected", async () => {
    test.setTimeout(90_000);
    await goDeep();
    const card = await endOfRow();
    const cards = await shown();
    const other = cards[cards.findIndex(({ id }) => id === card.id) - 1];
    await pick([card.id, other.id]);
    await staysPut(card, () => collage([card.id, other.id]));
    expect(await selected()).toEqual([other.id, card.id].sort());
  });

  // At the end of all there is; how many photos that is.
  async function goToTheEnd() {
    const count = (await order()).length;
    await expect.poll(async () => {
      await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
      return Number(await scroller().getAttribute("data-count"));
    }, { timeout: 30_000 }).toBe(count);
    await settled();
    return count;
  }

  test("at the end of the library too, where new photos add a row below", async () => {
    test.setTimeout(120_000);
    const height = () => scroller().evaluate((grid) => grid.scrollHeight);
    const inFirstColumn = async () => {
      const cards = await shown();
      const first = Math.min(...cards.map(({ left }) => left));
      return { columns: new Set(cards.map(({ left }) => Math.round(left))).size, card: cards.find(({ left }) => left - first < 2) };
    };
    // The first of its row stays in it until the row is filled by new ones, and by then the last
    // row of the library was full once. Not where it has one photo only: one more, then.
    let count = await goToTheEnd();
    if (count % (await inFirstColumn()).columns === 1) {
      await edit((await inFirstColumn()).card.id);
      await saveAs();
      await escapeEditor(w());
      await expect.poll(async () => (await order()).length).toBe(count + 1);
      count = await goToTheEnd();
    }
    const before = await height();
    const { columns, card } = await inFirstColumn();
    await staysPut(card, async () => {
      await edit(card.id);
      for (let i = 1; i < columns; i += 1) await saveAs();
      await escapeEditor(w());
      await expect.poll(async () => Number(await scroller().getAttribute("data-count"))).toBe(count + columns - 1);
    });
    expect(await height()).toBeGreaterThan(before);
  });

  test("the last photo of the library stays selected after a collage of it", async () => {
    test.setTimeout(90_000);
    const count = await goToTheEnd();
    const ids = (await shown()).slice(-2).map(({ id }) => id).reverse();
    await pick(ids);
    await collage(ids);
    await expect.poll(async () => Number(await scroller().getAttribute("data-count")), { timeout: 20_000 }).toBe(count + 1);
    await settled();
    expect(await primary()).toBe(ids[0]);
    expect(await selected()).toEqual([...ids].sort());
    expect((await shown()).map(({ id }) => id)).toEqual(expect.arrayContaining(ids));
  });

  test("RAW and JPG pairs put together or taken apart leave it there too, and are seen in the Inspector", async () => {
    await goDeep();
    const card = await endOfRow();
    await cardOf(card.id).click();
    await expect.poll(primary).toBe(card.id);
    await staysPut(card, async () => {
      // Something of the photo that its card doesn't have changes without the window being told,
      // which shows that it has read the photo again.
      await w().evaluate((id) => window.mediaWorkspace.setAssetDescription([id], "a red one"), card.id);
      await w().evaluate(() => window.dispatchEvent(new Event("afterframe:raw-pairs-changed")));
      await expect(w().getByText("a red one", { exact: true })).toBeVisible();
    }, { pushed: false });
  });

  test("at the top of the gallery the new photo is the first one seen", async () => {
    test.setTimeout(60_000);
    await scroller().evaluate((grid) => { grid.scrollTop = 0; });
    await settled();
    const card = await endOfRow();
    await edit(card.id);
    const saved = await idOf(await saveAs());
    await escapeEditor(w());
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(saved);
    expect(await scroller().evaluate((grid) => grid.scrollTop)).toBe(0);
    expect(await primary()).toBe(card.id);
  });

  // The picture model is stood in for: these photos show a dusk, the first the most, and the first
  // few of them a noon.
  const answerWith = (ids) => ctx.app.evaluate(({ ipcMain }, found) => {
    ipcMain.removeHandler("workspace:find");
    ipcMain.handle("workspace:find", (_event, { text }) => {
      const here = text === "dusk" ? found : found.slice(0, 20);
      return { words: text, filters: [], conditions: [], ids: here, alike: here, weaker: [], pictures: "used" };
    });
  }, ids);

  test("a search answered again, with the new photo in it, goes on where it was; another text starts at the top", async () => {
    test.setTimeout(120_000);
    const all = (await order()).toReversed();
    await answerWith(all);
    await box().fill("dusk");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(all[0]);
    await box().evaluate((input) => input.blur());
    await goDeep();
    const card = await endOfRow();
    expect(all.indexOf(card.id)).toBeGreaterThan(PAGE);
    let saved;
    await staysPut(card, async () => {
      await edit(card.id);
      saved = await idOf(await saveAs());
      await answerWith([saved, ...all]);
      // Its picture has been compared: what the end of that job says (src/hooks/useJobs.js).
      await w().evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
      await escapeEditor(w());
    });

    await box().fill("noon");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(saved);
    await expect.poll(primary).toBe(saved);
    // The grid glides up to the first photo, which takes a second or two, and then stays there.
    await expect.poll(() => scroller().evaluate((grid) => grid.scrollTop), { timeout: 20_000 }).toBe(0);
    expect(await scroller().evaluate(async (grid) => {
      const tops = new Set();
      for (const end = performance.now() + 1000; performance.now() < end;) {
        await new Promise(requestAnimationFrame);
        tops.add(grid.scrollTop);
      }
      return [...tops];
    }), "where the grid was in the second after").toEqual([0]);
    await box().fill("");
    await expect(w().getByTestId("search-strip")).toHaveCount(0);
  });

  test("nor does a photo move that a search finds by its name first, and then by what it shows", async () => {
    test.setTimeout(120_000);
    const few = (await order()).slice(-(PAGE + 20));
    await answerWith(few);
    await box().fill("dusk");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(few[0]);
    await box().evaluate((input) => input.blur());
    await expect.poll(async () => {
      await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
      return Number(await scroller().getAttribute("data-count"));
    }, { timeout: 30_000 }).toBe(few.length);
    await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight * 0.5; });
    await settled();
    const card = await endOfRow();
    await staysPut(card, async () => {
      await edit(card.id);
      const saved = await idOf(await saveAs("dusk"));
      await expect.poll(async () => Number(await scroller().getAttribute("data-count")), { timeout: 20_000 }).toBe(few.length + 1);
      await answerWith([saved, ...few]);
      await w().evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
      await escapeEditor(w());
    });
    await box().fill("");
    await expect(w().getByTestId("search-strip")).toHaveCount(0);
  });

  test("a search that puts the photo further on than the grid goes takes the grid there, and begins again without it", async () => {
    test.setTimeout(120_000);
    const all = (await order()).toReversed();
    await answerWith(all);
    await box().fill("dusk");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(all[0]);
    await box().evaluate((input) => input.blur());
    const count = async () => Number(await scroller().getAttribute("data-count"));
    await scroller().evaluate((grid) => { grid.scrollTop = 1000; });
    await settled();
    const card = await endOfRow();
    expect(await count()).toBe(PAGE);
    const others = all.filter((id) => id !== card.id);
    let saved;
    await staysPut(card, async () => {
      await edit(card.id);
      saved = await idOf(await saveAs());
      await answerWith([saved, ...others.slice(0, 260), card.id, ...others.slice(260)]);
      await w().evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
      await expect.poll(count, { timeout: 20_000 }).toBeGreaterThanOrEqual(2 * PAGE);
      await escapeEditor(w());
    }, { pushed: false });
    expect((await shown()).map(({ id }) => id)).toEqual(expect.arrayContaining([card.id, others[259]]));

    // In none of its answers any more: the first one, at the top, as ever.
    await answerWith([saved, ...others]);
    await w().evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await expect.poll(primary, { timeout: 20_000 }).toBe(saved);
    await expect.poll(async () => (await shown())[0]?.id).toBe(saved);
    await box().fill("");
    await expect(w().getByTestId("search-strip")).toHaveCount(0);
  });

  test("so does the place a photo is opened from in the lightbox", async () => {
    test.setTimeout(90_000);
    await goDeep();
    const card = await endOfRow();
    await staysPut(card, async () => {
      await dismissToasts(w());
      await cardOf(card.id).dblclick();
      await expect(w().locator("[data-layer='lightbox']")).toBeVisible();
      const title = w().locator("[data-layer='lightbox'] [data-lightbox-title]");
      const name = await title.textContent();
      await openEditorOn(w(), await w().evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), card.id));
      await saveAs();
      await escapeEditor(w());
      await expect(title).toHaveText(name);
      await w().keyboard.press("Escape");
      await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
    });
  });
});
