// The gallery stays where it was under whatever is opened over it: the editor, closed without
// a save or after one, and the collage. A picture saved there is a new photo of the library, and
// by default the newest is first, so it comes in ahead of the ones on screen: each of those goes
// one place on, and the one at the end of its row went down to the next. After a collage, and in
// a search that was answered again with the new photo in it, the grid went back to its first
// page: to the top, with the first photo selected.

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
      await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight * 0.8; });
      return Number(await scroller().getAttribute("data-count"));
    }, { timeout: 30_000 }).toBeGreaterThanOrEqual(3 * PAGE);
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

  // What `act` does leaves the card where it is, at every frame, and selected. Where a new photo
  // comes in ahead (`pushed`), the card is one place on by the end.
  async function staysPut({ id, left, top }, act, { pushed = true } = {}) {
    await w().evaluate((assetId) => {
      const grid = document.querySelector("[data-testid='gallery-scroll']");
      const seen = window.__seen = { tops: new Set(), on: true };
      const look = () => {
        const card = grid.querySelector(`[data-asset-id="${assetId}"]`);
        seen.tops.add(card ? Math.round(card.getBoundingClientRect().top) : "gone");
        if (seen.on) requestAnimationFrame(look);
      };
      look();
    }, id);
    await act();
    if (pushed) {
      await expect.poll(async () => (await shown()).find((card) => card.id === id)?.left ?? "gone",
        { message: "the new photo has come in ahead", timeout: 20_000 }).not.toBe(left);
    }
    await settled();
    const tops = await w().evaluate(() => { window.__seen.on = false; return [...window.__seen.tops]; });
    expect(tops.filter((at) => at === "gone" || Math.abs(at - top) > 1), `the card was at ${top}`).toEqual([]);
    expect(await primary()).toBe(id);
  }

  async function edit(id) {
    await dismissToasts(w());
    await cardOf(id).click();
    await expect.poll(primary).toBe(id);
    await w().keyboard.press("e");
    await expect(editor()).toBeVisible({ timeout: 15_000 });
    await waitForEditor(w(), { preview: true });
  }
  async function saveAs() {
    const file = newFile("saved");
    await w().evaluate((to) => window.__afterframeTest.saveAs(to), file);
    await expect(toast(path.basename(file))).toBeVisible({ timeout: 30_000 });
    return file;
  }
  const idOf = async (file) => (await w().evaluate((at) => window.mediaWorkspace.getAssetDetail(at), file)).asset_id;

  // These photos in a collage of their own, exported and closed again. The first one is where the
  // menu is opened, which makes it the one the Inspector shows.
  async function collage(ids) {
    await dismissToasts(w());
    for (const id of ids.slice(1)) await cardOf(id).click({ modifiers: id === ids[1] ? [] : ["ControlOrMeta"] });
    await cardOf(ids[0]).click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(selected).toEqual([...ids].sort());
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
      await editor().getByRole("button", { name: "Overwrite", exact: true }).click();
      await w().locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite", exact: true }).click();
      await expect(w().getByTestId("toast-card")).toBeVisible({ timeout: 30_000 });
      await closeEditor(w());
    }, { pushed: false });
  });

  for (const mode of ["grid", "tiles", "justified", "waterfall"]) {
    test(`a picture saved as a new photo leaves the ones on screen where they are: ${mode}`, async () => {
      test.setTimeout(90_000);
      // The Layout button is hidden in a toolbar of 640 px or less: give it room.
      await atWindowSize(ctx, [1440, 900], async () => {
        await w().getByTestId("display-mode-trigger").click();
        await w().getByTestId(`display-mode-${mode}`).click();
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
    await atWindowSize(ctx, [1440, 900], async () => {
      await w().getByTestId("display-mode-trigger").click();
      await w().getByTestId("display-mode-grid").click();
    });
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

  test("a collage leaves the grid where it is, with the same photos selected", async () => {
    test.setTimeout(90_000);
    await goDeep();
    const card = await endOfRow();
    const cards = await shown();
    const other = cards[cards.findIndex(({ id }) => id === card.id) - 1];
    await staysPut(card, () => collage([card.id, other.id]));
    expect(await selected()).toEqual([other.id, card.id].sort());
  });

  test("also of the last photos of the library", async () => {
    test.setTimeout(90_000);
    const count = (await order()).length;
    await expect.poll(async () => {
      await scroller().evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
      return Number(await scroller().getAttribute("data-count"));
    }, { timeout: 30_000 }).toBe(count);
    await settled();
    const ids = (await shown()).slice(-2).map(({ id }) => id).reverse();
    await collage(ids);
    await expect.poll(async () => Number(await scroller().getAttribute("data-count")), { timeout: 20_000 }).toBe(count + 1);
    await settled();
    expect(await primary()).toBe(ids[0]);
    expect(await selected()).toEqual([...ids].sort());
    expect((await shown()).map(({ id }) => id)).toEqual(expect.arrayContaining(ids));
  });

  test("RAW and JPG pairs put together or taken apart leave it there too", async () => {
    await goDeep();
    const card = await endOfRow();
    await cardOf(card.id).click();
    await expect.poll(primary).toBe(card.id);
    await staysPut(card, async () => {
      await w().evaluate(() => window.dispatchEvent(new Event("afterframe:raw-pairs-changed")));
      await w().waitForTimeout(1500);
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

  test("a search answered again, with the new photo in it, goes on where it was; another text starts at the top", async () => {
    test.setTimeout(120_000);
    // The picture model is stood in for: every photo shows a dusk, the oldest the most, and the
    // first few of them a noon.
    const all = (await order()).toReversed();
    await ctx.app.evaluate(({ ipcMain }, ids) => {
      globalThis.found = ids;
      ipcMain.removeHandler("workspace:find");
      ipcMain.handle("workspace:find", (_event, { text }) => {
        const here = text === "dusk" ? globalThis.found : globalThis.found.slice(0, 20);
        return { words: text, filters: [], conditions: [], ids: here, alike: here, weaker: [], pictures: "used" };
      });
    }, all);
    await box().fill("dusk");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(all[0]);
    await box().evaluate((input) => input.blur());
    await goDeep();
    const card = await endOfRow();
    expect(all.indexOf(card.id)).toBeGreaterThan(PAGE);
    await staysPut(card, async () => {
      await edit(card.id);
      const saved = await idOf(await saveAs());
      await ctx.app.evaluate((_, id) => { globalThis.found = [id, ...globalThis.found]; }, saved);
      // Its picture has been compared: what the end of that job says (src/hooks/useJobs.js).
      await w().evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
      await escapeEditor(w());
    });

    const [first] = await ctx.app.evaluate(() => globalThis.found);
    await box().fill("noon");
    await expect.poll(async () => (await shown())[0]?.id, { timeout: 20_000 }).toBe(first);
    expect(await scroller().evaluate((grid) => grid.scrollTop)).toBe(0);
    await expect.poll(primary).toBe(first);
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
      await openEditorOn(w(), await w().evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), card.id));
      await saveAs();
      await escapeEditor(w());
      await w().keyboard.press("Escape");
      await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
    });
  });
});
