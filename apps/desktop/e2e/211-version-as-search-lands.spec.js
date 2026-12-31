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
// came, which both land with the scope the grid already shows. And a fourth
// case: in the contact sheet, a Refresh's answer is the whole library's
// index, and a version clicked as it lands must leave every photo in the
// sheet, which loads no more as it scrolls.
//
// Here the gap is held open, not hit by chance. The main process holds the
// browse's answer. The page holds React's Scheduler ticks (MessagePort
// messages) from before that answer is let go until the click, so the click
// always comes after loadBrowser has taken the answer and before React draws
// it. No product code is changed for this.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, showContactSheet } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

// The app on the version-navigation catalog, its browse handler wrapped:
// versionRace.hold(name, search) holds the next first-page answer to a browse
// for `search` (the empty string for none) until versionRace.release(name,
// selected).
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
      // ids: the photos in the held answer, in order.
      // detailsAfter: Inspector detail reads for `selected`, the photo the
      // Inspector shows, since the last release. loadBrowser's continuation
      // asks for one (refreshShownDetail) right after it takes the rows, so
      // one arriving means it has run.
      const race = { holds: {}, counting: false, detailsAfter: 0, selected: null };
      race.hold = (name, search) => {
        race.holds[name] = { search, armed: true, held: false, ids: null, release: null };
      };
      race.release = (name, selected) => {
        race.detailsAfter = 0;
        race.selected = selected;
        race.counting = true;
        race.holds[name].release();
      };
      globalThis.versionRace = race;
      const browse = ipcMain._invokeHandlers.get("workspace:browse");
      ipcMain.removeHandler("workspace:browse");
      ipcMain.handle("workspace:browse", async (event, options) => {
        const result = await browse(event, options);
        const firstPage = options?.packedIndex && !options?.offset;
        // Text is asked about first (find); the browse has what that came to.
        const words = options?.search?.words ?? options?.search ?? "";
        const hold = firstPage && Object.values(race.holds).find((h) => h.armed && h.search === words);
        if (hold) {
          hold.armed = false;
          hold.held = true;
          // The contact sheet's answer is its packed index ({ fields, rows }).
          if (typeof result === "string") {
            const { fields, rows } = JSON.parse(result);
            const at = fields.indexOf("asset_id");
            hold.ids = rows.map((values) => values[at]);
          } else hold.ids = result.map((row) => row.asset_id);
          await new Promise((resolve) => { hold.release = resolve; });
        }
        return result;
      });
      const detail = ipcMain._invokeHandlers.get("workspace:detail-by-id");
      ipcMain.removeHandler("workspace:detail-by-id");
      ipcMain.handle("workspace:detail-by-id", (event, assetId) => {
        if (race.counting && assetId === race.selected) race.detailsAfter += 1;
        return detail(event, assetId);
      });
    });
  });
  test.afterAll(async () => closeApp(ctx.app, ctx.userDataDir));

  const card = (id) => ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const link = (id) => ctx.window.locator(`[data-testid='version-sibling'][data-asset-id='${id}']`);
  const hold = (name, search) => ctx.app.evaluate((_electron, args) => globalThis.versionRace.hold(...args), [name, search]);
  const held = (name) => ctx.app.evaluate((_electron, key) => globalThis.versionRace.holds[key].held, name);
  const heldIds = (name) => ctx.app.evaluate((_electron, key) => globalThis.versionRace.holds[key].ids, name);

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
      window.__heldReactRenders = () => kept.length;
    });
  }

  // Clicks the `id` version after loadBrowser has taken `name`'s held answer
  // and before React draws it. `selected`: the photo the Inspector shows.
  async function clickVersionAsItLands(name, id, selected) {
    // Pressed now, released after the answer: moving and pressing the mouse
    // may set state, and a synchronous render then would draw the answer
    // before the click.
    await link(id).hover();
    await ctx.window.mouse.down();
    await ctx.window.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await holdReactRenders();
    await ctx.app.evaluate((_electron, args) => globalThis.versionRace.release(...args), [name, selected]);
    await expect.poll(() => ctx.app.evaluate(() => globalThis.versionRace.detailsAfter)).toBeGreaterThan(0);
    await ctx.window.mouse.up();
    const heldRenders = await ctx.window.evaluate(() => window.__releaseReactRenders());
    // React's render of the answer waited for the click.
    expect(heldRenders).toBeGreaterThan(0);
  }

  // The nav-0399 version, clicked as `name`'s answer lands, with nav-0000
  // shown: the grid must bring nav-0399 into view.
  async function clickFarVersionAsItLands(name) {
    // Drawn, the held answer (a first page) leaves nav-0399 out of the grid.
    expect(await heldIds(name)).not.toContain("navigation-0399");
    await clickVersionAsItLands(name, "navigation-0399", "navigation-0000");
    await expectRevealed("navigation-0399", "nav-0399.jpg");
  }

  return { ctx, hold, held, heldIds, link, expectRevealed, loadEveryPhoto, holdReactRenders, clickVersionAsItLands, clickFarVersionAsItLands };
}

test.describe("A version clicked as a search lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickFarVersionAsItLands } = launchHolding("version-as-search-lands");

  test("the grid scrolls to a version clicked after the search answered, before it was drawn", async () => {
    await loadEveryPhoto();
    // The search's first page holds nav-0000 to nav-0179, not nav-0399.
    const search = ctx.window.getByPlaceholder("Search", { exact: true });
    await hold("typed", "nav-");
    await search.fill("nav-");
    await expect.poll(() => held("typed")).toBe(true);
    await clickFarVersionAsItLands("typed");
    await expect(search).toHaveValue("nav-");
    // The search matches 400 of the 414 photos. The rows read past its first
    // page join that page, not the whole library drawn before it.
    await expect(ctx.window.getByTestId("gallery-scroll")).toHaveAttribute("data-count", "400");
  });
});

// The step before: the search is answered, and the answer is in the scope but
// not drawn. The click went by the scope on screen and asked again; drawn, the
// answer passed for a search the user had gone to since, and the click came to
// nothing (06-save on GitHub's macOS runner). Held as above, with the answer
// to the question in place of the browse's.
test.describe("A version clicked as a search is answered", () => {
  const { ctx, loadEveryPhoto, link, expectRevealed, holdReactRenders } = launchHolding("version-as-search-is-answered");

  test("the grid leaves the search for a version outside it, clicked before the answer was drawn", async () => {
    await loadEveryPhoto();
    await ctx.app.evaluate(({ ipcMain }) => {
      const race = globalThis.answerRace = { asked: 0, held: 0, release: null };
      const answered = new Promise((resolve) => { race.release = resolve; });
      const find = ipcMain._invokeHandlers.get("workspace:find");
      ipcMain.removeHandler("workspace:find");
      ipcMain.handle("workspace:find", async (event, ...args) => {
        race.asked += 1;
        const answer = await find(event, ...args);
        race.held += 1;
        await answered;
        return answer;
      });
    });
    const asked = () => ctx.app.evaluate(() => globalThis.answerRace.asked);
    const search = ctx.window.getByPlaceholder("Search", { exact: true });
    await search.fill("nav-00"); // nav-0000 to nav-0099, not nav-0399
    await expect.poll(() => ctx.app.evaluate(() => globalThis.answerRace.held)).toBe(1);
    // Pressed now, released after the answer, as clickVersionAsItLands does.
    await link("navigation-0399").hover();
    await ctx.window.mouse.down();
    await ctx.window.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await holdReactRenders();
    await ctx.app.evaluate(() => globalThis.answerRace.release());
    // Answers come in the order they are sent: with this one, the search's is in.
    await ctx.window.evaluate(async () => { await window.mediaWorkspace.getInfo(); });
    expect(await ctx.window.evaluate(() => window.__heldReactRenders())).toBeGreaterThan(0);
    await ctx.window.mouse.up();
    expect(await ctx.window.evaluate(() => window.__releaseReactRenders())).toBeGreaterThan(0);
    await expectRevealed("navigation-0399", "nav-0399.jpg");
    await expect(search).toHaveValue("");
    expect(await asked()).toBe(1); // the click had the answer
  });
});

// The first search after the start can take seconds, and after 1.5 s the grid
// looks its words up meanwhile. That took the grid from a version clicked
// before, and the click came to nothing (74's second test on the Windows
// machine, where the first answer took two seconds).
test.describe("A version clicked while a search takes long", () => {
  const { ctx, loadEveryPhoto, link, expectRevealed } = launchHolding("version-in-a-slow-search");

  test("the grid scrolls to it when the search is answered, and nothing else is read meanwhile", async () => {
    await loadEveryPhoto();
    await ctx.app.evaluate(({ ipcMain }) => {
      const slow = globalThis.slowSearch = { asked: 0, release: null, words: 0 };
      const answered = new Promise((resolve) => { slow.release = resolve; });
      const wrap = (channel, before) => {
        const handler = ipcMain._invokeHandlers.get(channel);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (event, ...args) => { await before(...args); return handler(event, ...args); });
      };
      wrap("workspace:find", async () => { slow.asked += 1; await answered; });
      // The words by themselves: a text, where an answered search is an object.
      wrap("workspace:browse", async (options) => { if (options?.search === "nav-") slow.words += 1; });
    });
    const slow = (key) => ctx.app.evaluate((_electron, name) => globalThis.slowSearch[name], key);
    const search = ctx.window.getByPlaceholder("Search", { exact: true });
    await search.fill("nav-");
    await expect.poll(() => slow("asked")).toBe(1);
    await link("navigation-0399").click();
    await expect.poll(() => slow("asked")).toBe(2); // the click asks for itself
    await ctx.window.waitForTimeout(2500);
    expect(await slow("words")).toBe(0);
    await ctx.app.evaluate(() => globalThis.slowSearch.release());
    await expectRevealed("navigation-0399", "nav-0399.jpg");
    await expect(search).toHaveValue("nav-");
    await expect(ctx.window.getByTestId("gallery-scroll")).toHaveAttribute("data-count", "400");
    expect(await slow("words")).toBe(0);
  });
});

test.describe("A version clicked as a Refresh lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickFarVersionAsItLands } = launchHolding("version-as-refresh-lands");

  test("the grid scrolls to a version clicked after the toolbar's Refresh answered, before it was drawn", async () => {
    await loadEveryPhoto();
    // A full Refresh reads the first page again, in the scope already shown.
    await hold("refresh", "");
    await ctx.window.locator(".app-toolbar button[title='Refresh']").click();
    await expect.poll(() => held("refresh")).toBe(true);
    await clickFarVersionAsItLands("refresh");
  });
});

test.describe("A version clicked as a cleared search lands", () => {
  const { ctx, hold, held, loadEveryPhoto, clickFarVersionAsItLands } = launchHolding("version-as-cleared-search-lands");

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
    await clickFarVersionAsItLands("cleared");
    await expect(search).toHaveValue("");
  });
});

test.describe("A version clicked in the contact sheet as a Refresh lands", () => {
  const { ctx, hold, held, heldIds, link, expectRevealed, loadEveryPhoto, clickVersionAsItLands } = launchHolding("version-in-sheet-as-refresh-lands");
  const gallery = () => ctx.window.getByTestId("gallery-scroll");

  test("the contact sheet keeps every photo when a version is clicked after the toolbar's Refresh answered, before it was drawn", async () => {
    await loadEveryPhoto();
    // nav-0399 shown, so the Inspector's version link is nav-0000.
    await link("navigation-0399").click();
    await expectRevealed("navigation-0399", "nav-0399.jpg");
    // The contact sheet loads every photo at once, and no more as it scrolls.
    await showContactSheet(ctx.window);
    await expect(gallery()).toHaveAttribute("data-count", "414");
    await expect(gallery()).toHaveAttribute("data-primary", "navigation-0399");
    // There a full Refresh reads the whole library's index again.
    await hold("refresh", "");
    await ctx.window.locator(".app-toolbar button[title='Refresh']").click();
    await expect.poll(() => held("refresh")).toBe(true);
    const ids = await heldIds("refresh");
    expect(ids).toHaveLength(414);
    expect(ids).toContain("navigation-0000");
    const before = ctx.reveals.length;
    await clickVersionAsItLands("refresh", "navigation-0000", "navigation-0399");
    await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("nav-0000.jpg");
    await expect(gallery()).toHaveAttribute("data-primary", "navigation-0000");
    // Once the reveal has ended, two frames later React has drawn what it set.
    await expect.poll(() => ctx.reveals.slice(before)
      .some((line) => / (already loaded|done|failed|superseded)/.test(line))).toBe(true);
    await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // Every photo is still in the sheet: nothing would load the rest.
    expect(await gallery().getAttribute("data-count"), `reveal log: ${JSON.stringify(ctx.reveals)}`).toBe("414");
  });
});
