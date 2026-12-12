// File ▸ Verify Files runs as a job while the user browses on (#533). When it
// finished, the grid was refreshed the way the toolbar's Refresh does it:
// the first page alone, so a photo selected further down gave way to the
// first one and the grid went back to its top; in the Missing view the disk
// was checked all over again right after. Now the place is kept, and what
// the full refresh was there for stays: the cards in view ask about their
// originals again, and the Missing view follows what Verify found.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const { launchApp, closeApp, galleryCards, showFacet } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");

const BULK = 400; // past the first page of 180, and the second

test.describe("the end of Verify Files", () => {
  test.describe.configure({ mode: "serial" });
  let ctx;
  let selectedId;
  let goneId;
  let gonePath;
  let goneBytes;
  const sweeps = []; // when the sidecar answered each verify-assets

  const w = () => ctx.window;
  const scroller = () => w().getByTestId("gallery-scroll");
  const cardById = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const verifyCard = () => w().getByTestId("job-dock-card").filter({ hasText: "Verify Files" });
  const checking = () => w().getByTestId("missing-files-checking");
  const missingChip = () => w().locator("[data-filter-bar]").getByRole("button", { name: "Missing files", exact: true });
  const verifyFiles = () => ctx.app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.items.find((entry) => entry.label === "File")
      ?.submenu?.items.find((entry) => entry.label === "Verify Files");
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    ctx = await launchApp({
      testName: "verify-keeps-place",
      prepareCatalog: (dir) => cloneAssets(dir, Array.from({ length: BULK }, (_, i) => `verify-${String(i + 1).padStart(4, "0")}`)),
    });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        if (/\[sidecar:resident\] \S+ verify-assets in \d+ms/.test(line)) sweeps.push(Date.now());
      }
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("the grid keeps its place and its selection, and a card in view whose file went says so", async () => {
    // Down past the first two pages: the cards near the end are past the
    // first page, which is all a full refresh loads.
    const scrollHeight = () => scroller().evaluate((el) => el.scrollHeight);
    for (let page = 0; page < 2; page += 1) {
      const before = await scrollHeight();
      await scroller().evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect.poll(scrollHeight, { timeout: 15_000 }).toBeGreaterThan(before);
    }
    // Near the end, above the seeded photos (imported first, so last): two
    // of the copies on screen, one to select and one whose file goes (after
    // its card was seen with it there). Never a committed fixture. How far
    // up that is depends on the window (two columns on the Windows runner).
    const copiesOnScreen = () => w().evaluate(() => {
      const view = document.querySelector("[data-testid='gallery-scroll']").getBoundingClientRect();
      return [...document.querySelectorAll("[data-gallery-item='true']")]
        .filter((card) => (card.dataset.imagePath || "").includes("clone-images"))
        .filter((card) => { const box = card.getBoundingClientRect(); return box.top >= view.top && box.bottom <= view.bottom; })
        .map((card) => card.dataset.assetId);
    });
    let onScreen = [];
    let up = 0;
    await expect.poll(async () => {
      onScreen = await copiesOnScreen();
      if (onScreen.length < 2) {
        up += 300;
        await scroller().evaluate((el, by) => { el.scrollTop = el.scrollHeight - el.clientHeight - by; }, up);
      }
      return onScreen.length;
    }, { message: "copies on screen", timeout: 20_000 }).toBeGreaterThan(1);
    [selectedId, goneId] = onScreen.slice(-2);
    gonePath = await cardById(goneId).getAttribute("data-image-path");
    expect(gonePath).toContain("clone-images");
    await cardById(selectedId).click();
    await expect(cardById(selectedId)).toHaveAttribute("data-selected", "true");
    await expect(cardById(goneId).locator("[data-source-state='missing']")).toHaveCount(0);
    goneBytes = fs.readFileSync(gonePath);
    fs.rmSync(gonePath);
    const top = await scroller().evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(1000);

    expect(await verifyFiles()).toBe(true);
    await expect(w().getByText("1 file missing", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(verifyCard()).toHaveCount(0);

    await expect(cardById(selectedId)).toHaveAttribute("data-selected", "true");
    await expect(cardById(selectedId)).toBeInViewport();
    expect(Math.abs((await scroller().evaluate((el) => el.scrollTop)) - top)).toBeLessThan(200);
    await expect(cardById(goneId).locator("[data-source-state='missing']")).toHaveCount(1, { timeout: 10_000 });
  });

  test("in the Missing view, it follows what Verify found without checking the disk again", async () => {
    await showFacet(w(), "missing");
    await missingChip().click();
    await expect(missingChip()).toHaveAttribute("aria-pressed", "true");
    await expect(galleryCards(w())).toHaveCount(1, { timeout: 15_000 });
    await expect(cardById(goneId)).toBeVisible();
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });

    // Put back; Verify finds it.
    fs.writeFileSync(gonePath, goneBytes);
    const started = Date.now();
    expect(await verifyFiles()).toBe(true);
    await expect(w().getByText("All files present", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(galleryCards(w())).toHaveCount(0, { timeout: 10_000 });
    const finished = Date.now();
    // Time enough for a check the refresh asked for to have run and answered.
    await w().waitForTimeout(1_500);
    await expect(checking()).toHaveCount(0);
    expect(sweeps.filter((at) => at > started), `verify-assets answered after ${started} (job end ${finished})`).toEqual([]);
  });
});
