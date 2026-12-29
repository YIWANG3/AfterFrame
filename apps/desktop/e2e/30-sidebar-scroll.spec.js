// The sidebar scrolls as one: under the library's name, which stays, the
// entries and the three sections follow each other, each section as tall as
// its rows. What doesn't fit is further down. (Each section used to be held to
// a share of the window and to scroll inside, down to a row and a half.)
// One app launch, on the seeded catalog: twelve smart collections, forty
// collections and the folders on disk, in the smallest window CI has.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp } = require("./helpers/app");

const SMART = 12;
const LONG = 40;
const name = (i) => `Long list ${String(i).padStart(2, "0")}`;
const SECTIONS = {
  smart: { root: "[data-smart-collections]", row: "[data-smart-collection]" },
  collections: { root: "[data-sidebar-folders]", row: "[data-collection-id]" },
  folders: { root: "[data-disk-folders]", row: "[data-disk-folder]" },
};

test.describe("the sidebar", () => {
  test.describe.configure({ mode: "serial" });
  let ctx;
  const w = () => ctx.window;
  const nav = () => w().locator("aside.border-r nav");
  const allAssets = () => nav().getByRole("button", { name: /^All Assets/ });
  const collection = (text) => w().locator("[data-collection-id]").filter({ hasText: text });
  const scrolled = () => nav().evaluate((el) => Math.round(el.scrollTop));
  const scrollTo = (top) => nav().evaluate((el, y) => { el.scrollTop = y; }, top);
  const atEnd = () => nav().evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 1);
  // Wholly between the sidebar's edges, not only on the page.
  const inView = (row) => row.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const pane = el.closest("nav").getBoundingClientRect();
    return box.height > 0 && box.top >= pane.top - 0.5 && box.bottom <= pane.bottom + 0.5;
  });
  async function reload() {
    await w().reload();
    await expect(w().locator("[data-smart-collection]")).toHaveCount(SMART);
    await expect(collection(name(LONG - 1))).toBeAttached();
    await expect(w().locator("[data-disk-folder]").first()).toBeAttached();
  }
  async function showCovers(on) {
    if ((await w().locator("[data-collection-id] .h-10").count() > 0) === on) return;
    await w().getByTestId("sidebar-more-collections").click();
    await w().locator("[data-section-more-menu] [data-menu-item='view']").click();
    await expect.poll(() => w().locator("[data-collection-id] .h-10").count().then((count) => count > 0)).toBe(on);
  }

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "sidebar-scroll" });
    await w().evaluate(async ({ smart, names }) => {
      for (const each of names) await window.mediaWorkspace.createCollection(each, "manual");
      for (let i = 1; i <= smart; i += 1) await window.mediaWorkspace.createCollection(`Rated ${i}`, "smart", { filters: { rating_min: 1 } });
    }, { smart: SMART, names: Array.from({ length: LONG }, (_, i) => name(LONG - 1 - i)) });
    // Windows draws its own 36pt title bar inside the window: 36pt more there
    // gives the sidebar the same height.
    await ctx.app.evaluate(({ BrowserWindow }, height) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(900, 600);
      win.setSize(1080, height);
    }, process.platform === "win32" ? 716 : 680);
    await reload();
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("the entries and the sections scroll together, under the library's name", async () => {
    const sidebar = w().locator("aside.border-r");
    await expect(sidebar.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(sidebar).toHaveCSS("clip-path", "inset(0px round 18px)");
    const library = w().getByTestId("library-switcher");
    const named = await library.boundingBox();
    const top = await allAssets().boundingBox();
    // Over any part of it: here a section's rows.
    await w().locator("[data-smart-collection]").first().hover();
    await w().mouse.wheel(0, 300);
    await expect.poll(scrolled).toBe(300);
    expect((await allAssets().boundingBox()).y).toBeCloseTo(top.y - 300, 0);
    expect(await library.boundingBox()).toEqual(named);
    expect(await sidebar.evaluate((el) => el.scrollTop)).toBe(0);
    await w().mouse.wheel(0, 9000);
    await expect.poll(atEnd).toBe(true);
    await w().mouse.wheel(0, -9000);
    await expect.poll(scrolled).toBe(0);
    expect(await allAssets().boundingBox()).toEqual(top);
  });

  for (const covers of [false, true]) {
    test(`${covers ? "covers" : "list"}: every section is as tall as its rows, and the end shows the last row of the last one`, async () => {
      await showCovers(covers);
      const toggle = w().locator("[data-disk-folder-toggle][aria-expanded='false']");
      while (await toggle.count()) await toggle.first().click();
      const seen = await nav().evaluate((el, sections) => ({
        // What scrolls inside the sidebar, other than the sidebar.
        inside: [...el.querySelectorAll("*")].filter((node) => ["auto", "scroll"].includes(getComputedStyle(node).overflowY)).length,
        overflows: el.scrollHeight - el.clientHeight,
        sections: Object.fromEntries(Object.entries(sections).map(([id, { root, row }]) => {
          const box = el.querySelector(root).getBoundingClientRect();
          const rows = [...el.querySelectorAll(row)].map((node) => node.getBoundingClientRect());
          return [id, {
            count: rows.length,
            // Rows past the section's own foot, and how far the last is from it.
            out: rows.filter((r) => r.bottom > box.bottom + 0.5 || r.height < 24).length,
            under: Math.round(box.bottom - rows.at(-1).bottom),
          }];
        })),
      }), SECTIONS);
      expect(seen.inside).toBe(0);
      expect(seen.overflows).toBeGreaterThan(600);
      expect(seen.sections.smart).toEqual({ count: SMART, out: 0, under: 0 });
      expect(seen.sections.collections).toEqual({ count: LONG, out: 0, under: 8 });
      expect(seen.sections.folders).toMatchObject({ out: 0, under: 0 });

      const last = w().locator("[data-disk-folder]").last();
      expect(await inView(last)).toBe(false);
      await w().locator("[data-smart-collection]").first().hover();
      await w().mouse.wheel(0, 20_000);
      await expect.poll(atEnd).toBe(true);
      expect(await inView(last)).toBe(true);
      // It takes a click there: nothing covers it.
      await last.click();
      await expect(last).toHaveClass(/bg-selected/);
      await scrollTo(0);
      await allAssets().click();
    });
  }

  test("the rows are as wide when everything fits, and the scrollbar is clear of the handle that resizes the sidebar", async () => {
    await showCovers(false);
    await scrollTo(0);
    const full = await allAssets().boundingBox();
    const folds = ["smart", "folders", "diskFolders"].map((id) => w().locator(`[data-sidebar-section-toggle='${id}']`));
    for (const fold of folds) await fold.click();
    // A whole sidebar in view doesn't scroll.
    expect(await nav().evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    expect(await allAssets().boundingBox()).toEqual(full);
    for (const fold of folds.reverse()) await fold.click();
    // The thumb is the middle 3pt of the 7 at the sidebar's right.
    const hit = await nav().evaluate((el) => {
      const box = el.getBoundingClientRect();
      return document.elementFromPoint(box.right - 2, box.top + 100) === el;
    });
    expect(hit).toBe(true);
  });

  test("a folded section gives back its room at once", async () => {
    // The room under each heading, and from the first section to the second.
    const room = () => nav().evaluate((el, sections) => Object.fromEntries(Object.entries(sections).map(([id, { root }]) => {
      const node = el.querySelector(root);
      return [id, Math.round(node.getBoundingClientRect().bottom - node.firstElementChild.getBoundingClientRect().bottom)];
    })), SECTIONS);
    for (const [toggle, id] of [["smart", "smart"], ["diskFolders", "folders"]]) {
      const heading = w().locator(`[data-sidebar-section-toggle='${toggle}']`);
      const before = await room();
      expect(before[id]).toBeGreaterThan(20);
      await heading.click();
      await expect(heading).toHaveAttribute("aria-expanded", "false");
      expect(await room()).toEqual({ ...before, [id]: 0 });
    }
    const gap = await nav().evaluate((el, { smart, collections }) => Math.round(
      el.querySelector(collections.root).getBoundingClientRect().top - el.querySelector(smart.root).getBoundingClientRect().bottom), SECTIONS);
    expect(gap).toBe(16);
    await w().locator("[data-sidebar-section-toggle='smart']").click();
    expect((await room()).smart).toBeGreaterThan(20);
    await w().locator("[data-sidebar-section-toggle='diskFolders']").click();
  });

  // Electron hands drags to the OS, so the DOM events are dispatched, as in
  // 105-sidebar-reorder.
  for (const [what, source] of [
    ["a collection", () => collection(name(0))],
    ["a section", () => w().locator("[data-sidebar-section-toggle='folders']").locator("..")],
    ["a folder from Finder", null],
  ]) {
    test(`${what} dragged near the sidebar's foot or top scrolls it, and it stops when let go`, async () => {
      await scrollTo(0);
      const pane = await nav().boundingBox();
      const transfer = await w().evaluateHandle((files) => {
        const data = new DataTransfer();
        if (files) data.items.add(new File(["x"], "From Finder"));
        return data;
      }, !source);
      await source?.().dispatchEvent("dragstart", { dataTransfer: transfer });
      // At a height in the sidebar, on whatever is there.
      const over = (type, y) => w().evaluate(({ x, y: at, dataTransfer, kind }) => {
        document.elementFromPoint(x, at).dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: at, dataTransfer }));
      }, { x: pane.x + 60, y, dataTransfer: transfer, kind: type });
      const still = async () => {
        const at = await scrolled();
        await w().waitForTimeout(150);
        return (await scrolled()) === at;
      };

      // In the middle it stays where it is.
      await over("dragover", pane.y + pane.height / 2);
      expect(await still()).toBe(true);
      expect(await scrolled()).toBe(0);
      await over("dragover", pane.y + pane.height - 4);
      await expect.poll(scrolled).toBeGreaterThan(200);
      await over("dragover", pane.y + pane.height / 2);
      expect(await still()).toBe(true);
      await over("dragover", pane.y + 4);
      await expect.poll(scrolled).toBe(0);
      await over("dragover", pane.y + pane.height - 4);
      await expect.poll(scrolled).toBeGreaterThan(100);
      if (source) await source().dispatchEvent("dragend", { dataTransfer: transfer });
      else await w().locator("aside.border-r").dispatchEvent("dragleave", { dataTransfer: transfer });
      expect(await still()).toBe(true);
      await transfer.dispose();
    });
  }

  test("a collection just made is scrolled to, and so is one opened from elsewhere", async () => {
    await scrollTo(0);
    await reload();
    await w().getByTestId("sidebar-more-collections").click();
    await w().getByTestId("folder-sort-menu").getByRole("button", { name: "Name", exact: true }).click();
    await w().getByTitle("New collection", { exact: true }).click();
    const field = w().getByTestId("sidebar-folder-scroll").locator("input");
    await expect(field).toBeFocused();
    await expect.poll(() => inView(field)).toBe(true);
    await field.fill("Zanzibar");
    await field.press("Enter");
    // By name it comes last, far below the field.
    await expect(collection("Zanzibar")).toBeAttached({ timeout: 15_000 });
    await expect.poll(() => inView(collection("Zanzibar"))).toBe(true);

    // Opened by Quick Jump, from the top and then from the end.
    for (const [from, to] of [[0, name(30)], [99_999, name(3)]]) {
      await scrollTo(from);
      expect(await inView(collection(to))).toBe(false);
      await w().keyboard.press("ControlOrMeta+k");
      const jump = w().getByTestId("quick-jump");
      await jump.getByRole("combobox").fill(to);
      await expect(jump.getByRole("option").first()).toContainText(to);
      await w().keyboard.press("Enter");
      await expect(collection(to)).toHaveClass(/bg-selected/);
      await expect.poll(() => inView(collection(to))).toBe(true);
    }

    // Once: scrolled away from, it stays away, whatever renders the sidebar.
    await scrollTo(99_999);
    const end = await scrolled();
    await w().evaluate(() => window.mediaWorkspace.createCollection("Aaa", "manual"));
    await w().locator("[data-disk-folder]").last().hover();
    await w().getByTestId("sidebar-more-folders").click();
    await w().keyboard.press("Escape");
    expect(await scrolled()).toBe(end);
    expect(await inView(collection(name(3)))).toBe(false);
  });

  test("the keys go through the rows out of view, and the focus ring isn't cut off", async () => {
    await scrollTo(0);
    const row = collection(name(20));
    await collection(name(19)).focus();
    await w().keyboard.press("Tab");
    await expect(row).toBeFocused();
    expect(await inView(row)).toBe(true);
    // The ring is drawn inside the row, which fills the width that scrolls.
    await expect(row).toHaveCSS("outline-style", "solid");
    await expect(row).toHaveCSS("outline-offset", "-2px");
  });

  test("a section's ⋯ menu shows whole with its heading at the foot, and closes when the sidebar scrolls", async () => {
    // Collections' heading just above the sidebar's foot.
    const more = w().getByTestId("sidebar-more-collections");
    await scrollTo(0);
    await more.evaluate((el) => {
      const pane = el.closest("nav");
      pane.scrollTop += el.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 6;
    });
    await more.click();
    const menu = w().locator("[data-section-more-menu]");
    await expect(menu).toBeVisible();
    const shown = await menu.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const covered = [[4, 4], [box.width - 4, box.height - 4]]
        .filter(([x, y]) => !el.contains(document.elementFromPoint(box.left + x, box.top + y))).length;
      return { covered, below: box.bottom - window.innerHeight, left: box.left };
    });
    expect(shown.covered).toBe(0);
    expect(shown.below).toBeLessThanOrEqual(0);
    expect(shown.left).toBeGreaterThanOrEqual(8);
    // Tab goes from the button into the menu, which is beside it on the page.
    await more.focus();
    await w().keyboard.press("Tab");
    expect(await menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await nav().evaluate((el) => { el.scrollTop += 40; });
    await expect(menu).toHaveCount(0);
  });
});
