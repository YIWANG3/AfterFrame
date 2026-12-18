// A version clicked in the Inspector just as a search's answer lands, before
// React has drawn it, still brings that photo into view in the grid.
//
// The race (seen on GitHub's macOS runner, 74-version-navigation's second
// test): the search's browse answers and loadBrowser marks its scope as the
// loaded one, but React draws the new rows later, from a Scheduler task, and
// Chromium handles input ahead of that task. A click in between found the
// photo among the last render's rows (the whole library, narrowed locally by
// the typed text), took revealAsset's "already loaded" shortcut and loaded
// nothing. The search's first page then replaced those rows: the photo was
// selected and shown in the Inspector, and nowhere in the grid.
//
// Here the gap is held open, not hit by chance. The main process holds the
// search's answer. The page holds React's Scheduler ticks (MessagePort
// messages) from before that answer is let go until the click, so the click
// always comes after loadBrowser has taken the answer and before React draws
// it. No product code is changed for this.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

test.describe("A version clicked as a search lands", () => {
  let app, window, userDataDir;
  const reveals = [];
  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({
      testName: "version-as-search-lands",
      prepareCatalog(catalogDir) {
        execFileSync(devPython(process.platform), [path.join(__dirname, "fixtures/seed-version-navigation.py"), catalogDir]);
      },
    }));
    window.on("console", (message) => {
      if (message.text().startsWith("[reveal]")) reveals.push(message.text());
    });
    await app.evaluate(({ ipcMain }) => {
      // armed: hold the next answer to a "nav-" search until release().
      // detailsAfter: Inspector detail reads for nav-0000 after that answer
      // went out. loadBrowser's continuation asks for one (refreshShownDetail)
      // right after it takes the rows, so one arriving means it has run.
      const race = { armed: false, held: false, release: null, landed: false, detailsAfter: 0 };
      globalThis.versionRace = race;
      const browse = ipcMain._invokeHandlers.get("workspace:browse");
      ipcMain.removeHandler("workspace:browse");
      ipcMain.handle("workspace:browse", async (event, options) => {
        const result = await browse(event, options);
        if (race.armed && options?.search === "nav-") {
          race.armed = false;
          race.held = true;
          await new Promise((resolve) => { race.release = resolve; });
          race.landed = true;
        }
        return result;
      });
      const detail = ipcMain._invokeHandlers.get("workspace:detail-by-id");
      ipcMain.removeHandler("workspace:detail-by-id");
      ipcMain.handle("workspace:detail-by-id", (event, assetId) => {
        if (race.landed && assetId === "navigation-0000") race.detailsAfter += 1;
        return detail(event, assetId);
      });
    });
  });
  test.afterAll(async () => closeApp(app, userDataDir));

  const card = (id) => window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const link = (id) => window.locator(`[data-testid='version-sibling'][data-asset-id='${id}']`);
  const race = (key) => app.evaluate((_electron, name) => globalThis.versionRace[name], key);
  async function expectRevealed(id, name) {
    await expect(window.getByTestId("inspector-asset-title")).toHaveText(name);
    // No click or scrollIntoView here: the app must bring the virtualized
    // card into view itself.
    await expect(card(id), `reveal log: ${JSON.stringify(reveals)}`).toBeInViewport({ timeout: 15000 });
    await expect(card(id)).toHaveAttribute("data-selected", "true");
  }

  // React 19's Scheduler runs every render that isn't synchronous, and the
  // effects after it, from port.postMessage(null). Held, they wait until the
  // returned function sends them; the count says how many were held.
  async function holdReactRenders() {
    await window.evaluate(() => {
      const post = MessagePort.prototype.postMessage;
      const held = [];
      MessagePort.prototype.postMessage = function postMessage(message, ...rest) {
        if (message !== null) return post.call(this, message, ...rest);
        held.push(() => post.call(this, message, ...rest));
        return undefined;
      };
      window.__releaseReactRenders = () => {
        MessagePort.prototype.postMessage = post;
        const count = held.length;
        for (const send of held.splice(0)) send();
        return count;
      };
    });
  }

  test("the grid scrolls to a version clicked after the search answered, before it was drawn", async () => {
    // The grid holds every photo, nav-0399 among them (past the first page),
    // and shows the top, nav-0000 selected: as 74's first test leaves it.
    await expect(card("navigation-0000")).toBeVisible();
    await card("navigation-0000").click();
    await link("navigation-0399").click();
    await expectRevealed("navigation-0399", "nav-0399.jpg");
    await link("navigation-0000").click();
    await expectRevealed("navigation-0000", "nav-0000.jpg");

    // The search's first page holds nav-0000 to nav-0179, not nav-0399.
    const search = window.getByPlaceholder("Search", { exact: true });
    await app.evaluate(() => { globalThis.versionRace.armed = true; });
    await search.fill("nav-");
    await expect.poll(() => race("held")).toBe(true);
    // Pressed now, released after the answer: moving and pressing the mouse
    // may set state, and a synchronous render then would draw the answer
    // before the click.
    await link("navigation-0399").hover();
    await window.mouse.down();
    await window.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await holdReactRenders();
    await app.evaluate(() => globalThis.versionRace.release());
    await expect.poll(() => race("detailsAfter")).toBeGreaterThan(0);
    await window.mouse.up();
    const held = await window.evaluate(() => window.__releaseReactRenders());
    // React's render of the answer waited for the click.
    expect(held).toBeGreaterThan(0);

    await expectRevealed("navigation-0399", "nav-0399.jpg");
    await expect(search).toHaveValue("nav-");
  });
});
