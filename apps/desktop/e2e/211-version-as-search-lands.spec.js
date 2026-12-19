// A version clicked in the Inspector just as a browse's answer lands, before
// React has drawn it, still brings that photo into view in the grid.
//
// The race (seen on GitHub's macOS runner, 74-version-navigation's second
// test): a browse answers and loadBrowser marks its scope as the loaded one,
// but React draws the new rows later, from a Scheduler task, and Chromium
// handles input ahead of that task. A click in between found the photo among
// the last render's rows (the whole library, loaded by an earlier version
// click), took revealAsset's "already loaded" shortcut and loaded nothing.
// The browse's first page then replaced those rows: the photo was selected
// and shown in the Inspector, and nowhere in the grid. Three browses here: a
// search typed; the toolbar's Refresh and a search cleared before its answer
// came, which both land with the scope the grid already shows.
//
// Here the gap is held open, not hit by chance. The main process holds the
// browse's answer. The page holds React's Scheduler ticks (MessagePort
// messages) from before that answer is let go until the click, so the click
// always comes after loadBrowser has taken the answer and before React draws
// it. No product code is changed for this.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

// The app on the version-navigation catalog, its browse handler wrapped:
// versionRace.hold(name, search) holds the next first-page answer to a browse
// for `search` (the empty string for none) until versionRace.release(name).
function launchHolding(testName) {
  const ctx = { reveals: [] };
  test.beforeAll(async () => {
    Object.assign(ctx, await launchApp({
      testName,
      prepareCatalog(catalogDir) {
        execFileSync(devPython(process.platform), [path.join(__dirname, "fixtures/seed-version-navigation.py"), catalogDir]);
      },
    }));
    ctx.window.on("console", (message) => {
      if (message.text().startsWith("[reveal]")) ctx.reveals.push(message.text());
    });
    await ctx.app.evaluate(({ ipcMain }) => {
      // hasTarget: whether the held answer has nav-0399 in it.
      // detailsAfter: Inspector detail reads for nav-0000 since the last
      // release. loadBrowser's continuation asks for one (refreshShownDetail)
      // right after it takes the rows, so one arriving means it has run.
      const race = { holds: {}, counting: false, detailsAfter: 0 };
      race.hold = (name, search) => {
        race.holds[name] = { search, armed: true, held: false, hasTarget: null, release: null };
      };
      race.release = (name) => {
        race.detailsAfter = 0;
        race.counting = true;
        race.holds[name].release();
      };
      globalThis.versionRace = race;
      const browse = ipcMain._invokeHandlers.get("workspace:browse");
      ipcMain.removeHandler("workspace:browse");
      ipcMain.handle("workspace:browse", async (event, options) => {
        const result = await browse(event, options);
        const firstPage = options?.packedIndex && !options?.offset;
        const hold = firstPage && Object.values(race.holds)
          .find((h) => h.armed && h.search === (options?.search || ""));
        if (hold) {
          hold.armed = false;
          hold.held = true;
          hold.hasTarget = result.some((row) => row.asset_id === "navigation-0399");
          await new Promise((resolve) => { hold.release = resolve; });
        }
        return result;
      });
      const detail = ipcMain._invokeHandlers.get("workspace:detail-by-id");
      ipcMain.removeHandler("workspace:detail-by-id");
      ipcMain.handle("workspace:detail-by-id", (event, assetId) => {
        if (race.counting && assetId === "navigation-0000") race.detailsAfter += 1;
        return detail(event, assetId);
      });
    });
  });
  test.afterAll(async () => closeApp(ctx.app, ctx.userDataDir));

  const card = (id) => ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const link = (id) => ctx.window.locator(`[data-testid='version-sibling'][data-asset-id='${id}']`);
  const hold = (name, search) => ctx.app.evaluate((_electron, args) => globalThis.versionRace.hold(...args), [name, search]);
  const held = (name) => ctx.app.evaluate((_electron, key) => globalThis.versionRace.holds[key].held, name);

  async function expectRevealed(id, name) {
    await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText(name);
    // No click or scrollIntoView here: the app must bring the virtualized
    // card into view itself.
    await expect(card(id), `reveal log: ${JSON.stringify(ctx.reveals)}`).toBeInViewport({ timeout: 15000 });
    await expect(card(id)).toHaveAttribute("data-selected", "true");
  }

  // The grid holds every photo, nav-0399 among them (past the first page),
  // and shows the top, nav-0000 selected: as 74's first test leaves it.
  async function loadEveryPhoto() {
    await expect(card("navigation-0000")).toBeVisible();
    await card("navigation-0000").click();
    await link("navigation-0399").click();
    await expectRevealed("navigation-0399", "nav-0399.jpg");
    await link("navigation-0000").click();
    await expectRevealed("navigation-0000", "nav-0000.jpg");
  }

  // React 19's Scheduler runs every render that isn't synchronous, and the
  // effects after it, from port.postMessage(null). Held, they wait until the
  // returned function sends them; the count says how many were held.
  async function holdReactRenders() {
    await ctx.window.evaluate(() => {
      const post = MessagePort.prototype.postMessage;
      const kept = [];
      MessagePort.prototype.postMessage = function postMessage(message, ...rest) {
        if (message !== null) return post.call(this, message, ...rest);
        kept.push(() => post.call(this, message, ...rest));
        return undefined;
      };
      window.__releaseReactRenders = () => {
        MessagePort.prototype.postMessage = post;
        const count = kept.length;
        for (const send of kept.splice(0)) send();
        return count;
      };
    });
  }

  // Clicks the nav-0399 version after loadBrowser has taken `name`'s held
  // answer and before React draws it, then checks the grid shows nav-0399.
  async function clickVersionAsItLands(name) {
    // Drawn, the held answer (a first page) leaves nav-0399 out of the grid.
    expect(await ctx.app.evaluate((_electron, key) => globalThis.versionRace.holds[key].hasTarget, name)).toBe(false);
    // Pressed now, released after the answer: moving and pressing the mouse
    // may set state, and a synchronous render then would draw the answer
    // before the click.
    await link("navigation-0399").hover();
    await ctx.window.mouse.down();
    await ctx.window.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await holdReactRenders();
    await ctx.app.evaluate((_electron, key) => globalThis.versionRace.release(key), name);
    await expect.poll(() => ctx.app.evaluate(() => globalThis.versionRace.detailsAfter)).toBeGreaterThan(0);
    await ctx.window.mouse.up();
    const heldRenders = await ctx.window.evaluate(() => window.__releaseReactRenders());
    // React's render of the answer waited for the click.
    expect(heldRenders).toBeGreaterThan(0);
    await expectRevealed("navigation-0399", "nav-0399.jpg");
  }

  return { ctx, hold, held, loadEveryPhoto, clickVersionAsItLands };
}

test.describe("A version clicked as a search lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickVersionAsItLands } = launchHolding("version-as-search-lands");

  test("the grid scrolls to a version clicked after the search answered, before it was drawn", async () => {
    await loadEveryPhoto();
    // The search's first page holds nav-0000 to nav-0179, not nav-0399.
    const search = ctx.window.getByPlaceholder("Search", { exact: true });
    await hold("typed", "nav-");
    await search.fill("nav-");
    await expect.poll(() => held("typed")).toBe(true);
    await clickVersionAsItLands("typed");
    await expect(search).toHaveValue("nav-");
  });
});

test.describe("A version clicked as a Refresh lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickVersionAsItLands } = launchHolding("version-as-refresh-lands");

  test("the grid scrolls to a version clicked after the toolbar's Refresh answered, before it was drawn", async () => {
    await loadEveryPhoto();
    // A full Refresh reads the first page again, in the scope already shown.
    await hold("refresh", "");
    await ctx.window.locator(".app-toolbar button[title='Refresh']").click();
    await expect.poll(() => held("refresh")).toBe(true);
    await clickVersionAsItLands("refresh");
  });
});

test.describe("A version clicked as a cleared search lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickVersionAsItLands } = launchHolding("version-as-cleared-search-lands");

  test("the grid scrolls to a version clicked after a search cleared before its answer came", async () => {
    await loadEveryPhoto();
    const search = ctx.window.getByPlaceholder("Search", { exact: true });
    await hold("typed", "nav-");
    await search.fill("nav-");
    await expect.poll(() => held("typed")).toBe(true);
    // Cleared before the search answered: the browse that follows is for
    // the whole library again, the scope the grid still shows.
    await hold("cleared", "");
    await search.fill("");
    await expect.poll(() => held("cleared")).toBe(true);
    // The search's answer, now superseded, is dropped as it lands.
    await ctx.app.evaluate(() => globalThis.versionRace.holds.typed.release());
    await clickVersionAsItLands("cleared");
    await expect(search).toHaveValue("");
  });
});
