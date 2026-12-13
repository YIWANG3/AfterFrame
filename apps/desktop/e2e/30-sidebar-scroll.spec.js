const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test("folders scroll independently inside the rounded sidebar", async () => {
  const ctx = await launchApp({ testName: "sidebar-scroll" });
  const page = ctx.window;
  try {
    await expect(page.getByTestId("sidebar-folder-scroll")).toBeVisible();
    await page.evaluate(async () => {
      for (let i = 0; i < 30; i++) {
        await window.mediaWorkspace.createCollection(`Scroll folder ${String(i).padStart(2, "0")}`, "manual");
      }
    });
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 720));
    await page.reload();
    const list = page.getByTestId("sidebar-folder-scroll");
    await expect(list.getByRole("button", { name: /Scroll folder 29/ })).toBeAttached();
    const sidebar = page.locator("aside.border-r");
    await expect(sidebar.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(sidebar).toHaveCSS("clip-path", "inset(0px round 18px)");
    const nav = page.getByRole("button", { name: /^All Assets/ }).first();
    for (const mode of ["list", "covers"]) {
      if (mode === "covers") {
        await page.getByTestId("sidebar-more-collections").click();
        await page.locator("[data-section-more-menu] [data-menu-item='view']").click();
      }
      await list.evaluate((el) => { el.scrollTop = 0; });
      const listBox = await list.boundingBox();
      const navBefore = await nav.boundingBox();
      await list.hover();
      await page.mouse.wheel(0, 2000);
      await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect(await nav.boundingBox()).toEqual(navBefore);
      expect(await page.locator("aside.border-r").evaluate((el) => el.scrollTop)).toBe(0);
      await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const last = list.getByRole("button", { name: /Scroll folder 29/ });
      const lastBox = await last.boundingBox();
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(listBox.y + listBox.height);
      await last.click();
      await page.keyboard.press("ControlOrMeta+,");
      await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
    }
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

// Smart collections beside forty collections and the folders on disk: the
// sections share the sidebar in proportion to their rows, and the short one
// used to give way down to its heading. Now an open section keeps its first
// rows (sidebarSectionFloors.js), held to an even split in a short window so
// that all of them still fit.
//
// The window is set to 1080×680 here, the most the CI machine's screen gives,
// so the sidebar is the same height everywhere.
test("a short section beside a long one keeps its first rows in view", async () => {
  const ctx = await launchApp({ testName: "sidebar-floors" });
  const page = ctx.window;
  try {
    await page.evaluate(async () => {
      for (let i = 0; i < 40; i++) await window.mediaWorkspace.createCollection(`Long list ${String(i).padStart(2, "0")}`, "manual");
      for (let i = 1; i <= 12; i++) await window.mediaWorkspace.createCollection(`Rated ${i}`, "smart", { filters: { rating_min: 1 } });
    });
    // Windows draws its own 36pt title bar inside the window: 36pt more there
    // gives the sidebar the same height.
    await ctx.app.evaluate(({ BrowserWindow }, height) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(900, 600);
      win.setSize(1080, height);
    }, process.platform === "win32" ? 716 : 680);
    const nav = page.locator("aside.border-r nav");
    // Each open section's rows wholly inside its list's visible box. A row of
    // the folders on disk is any entry of the list, as the floor counts them:
    // on Windows the first is the drive (D:) the folders are on.
    const SECTIONS = {
      smart: ["[data-smart-collections-list]", "[data-smart-collection]"],
      collections: ["[data-testid='sidebar-folder-scroll']", "[data-collection-id]"],
      folders: ["[data-disk-folders-list]", ":scope > *"],
    };
    // How many rows are wholly in view, and how much of the first one shows.
    const rowsInView = () => nav.evaluate((el, sections) => Object.fromEntries(Object.entries(sections).map(([name, [listSel, rowSel]]) => {
      const list = el.querySelector(listSel);
      if (!list) return [name, { whole: -1, first: 0 }];
      const box = list.getBoundingClientRect();
      const rows = Array.from(list.querySelectorAll(rowSel)).map((row) => row.getBoundingClientRect()).filter((r) => r.height > 0);
      const whole = rows.filter((r) => r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5).length;
      const first = rows.length ? Math.max(0, Math.min(rows[0].bottom, box.bottom) - Math.max(rows[0].top, box.top)) : 0;
      return [name, { whole, first }];
    })), SECTIONS);
    const sectionsFit = () => nav.evaluate((el) => {
      const bottom = el.getBoundingClientRect().bottom;
      return Array.from(el.children).every((child) => child.getBoundingClientRect().bottom <= bottom + 0.5);
    });
    // With the entries above put away (Settings › General › Sidebar) the three
    // sections still don't all fit: each keeps its first three rows, the
    // folders on disk included (they used to be squeezed to their heading).
    // With every entry shown they share what is left evenly and none is
    // pushed out: each keeps a whole row in the list view; a cover row is
    // taller than a third of that, so there each shows part of its first.
    const ABOVE = ["recent", "rated", "lookalikes", "discover", "stickers", "people", "tags", "stats"];
    const THREE = { smart: 3, collections: 3, folders: 1 };
    const ONE = { smart: 1, collections: 1, folders: 1 };
    for (const [hidden, least] of [[ABOVE, { list: THREE, covers: THREE }], [[], { list: ONE, covers: null }]]) {
      await page.evaluate((list) => localStorage.setItem("afterframe.pref.sidebar.hidden", JSON.stringify(list)), hidden);
      await page.reload();
      await expect(page.getByTestId("sidebar-folder-scroll").getByRole("button", { name: /Long list 39/ })).toBeAttached();
      await expect(page.locator("[data-smart-collection]")).toHaveCount(12);
      for (const mode of ["list", "covers"]) {
        const covers = await page.locator("[data-smart-collection] img, [data-smart-collection] .h-10").count() > 0;
        if ((mode === "covers") !== covers) {
          await page.getByTestId("sidebar-more-collections").click();
          await page.locator("[data-section-more-menu] [data-menu-item='view']").click();
        }
        const label = `${hidden.length ? "entries above hidden" : "every entry shown"}, ${mode}`;
        await expect.poll(async () => {
          const seen = await rowsInView();
          return Object.keys(SECTIONS)
            .filter((name) => (least[mode] ? seen[name].whole < least[mode][name] : seen[name].first < 16))
            .map((name) => `${name} ${seen[name].whole} whole, ${Math.round(seen[name].first)}px of the first`);
        }, { message: `${label}: sections short of their first rows` }).toEqual([]);
        expect(await sectionsFit(), `${label}: every section inside the sidebar`).toBe(true);
        // The long list still scrolls inside itself.
        expect(await page.getByTestId("sidebar-folder-scroll").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      }
    }
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

// A section folded by its own heading gives its room back at once. Smart
// collections and the folders on disk keep their fold to themselves, so
// folding one doesn't render the sidebar again; the floor it had been given
// used to hold it at its old height, a blank under the heading, until
// something else did.
test("a folded section gives back its room at once", async () => {
  const ctx = await launchApp({ testName: "sidebar-fold-floor" });
  const page = ctx.window;
  try {
    await page.evaluate(async () => {
      for (let i = 0; i < 40; i++) await window.mediaWorkspace.createCollection(`Long list ${String(i).padStart(2, "0")}`, "manual");
      for (let i = 1; i <= 12; i++) await window.mediaWorkspace.createCollection(`Rated ${i}`, "smart", { filters: { rating_min: 1 } });
    });
    await ctx.app.evaluate(({ BrowserWindow }, height) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(900, 600);
      win.setSize(1080, height);
    }, process.platform === "win32" ? 716 : 680);
    await page.reload();
    await expect(page.locator("[data-smart-collection]")).toHaveCount(12);
    const nav = page.locator("aside.border-r nav");
    // Each section's room under its heading, and the floor/cap it was given.
    const boxes = () => nav.evaluate((el) => Object.fromEntries(
      [["smart", "[data-smart-collections]"], ["collections", "[data-sidebar-folders]"], ["folders", "[data-disk-folders]"]].map(([name, sel]) => {
        const root = el.querySelector(`:scope > ${sel}`);
        const heading = root.firstElementChild.getBoundingClientRect();
        return [name, {
          extra: Math.round(root.getBoundingClientRect().bottom - heading.bottom),
          floor: root.style.minHeight,
          cap: root.style.maxHeight,
        }];
      }),
    ));
    // Open, the smart section holds rows under its heading.
    await expect.poll(async () => (await boxes()).smart.extra).toBeGreaterThan(20);

    for (const [toggle, name] of [["smart", "smart"], ["diskFolders", "folders"]]) {
      await page.locator(`[data-sidebar-section-toggle='${toggle}']`).click();
      await expect(page.locator(`[data-sidebar-section-toggle='${toggle}']`)).toHaveAttribute("aria-expanded", "false");
      // Folded: nothing under the heading and no floor/cap left on it, with
      // nothing else in the sidebar changing to put it right.
      expect((await boxes())[name], `${name} folded`).toEqual({ extra: 0, floor: "", cap: "" });
    }
    // The collections heading sits right under the folded smart section.
    const gap = await nav.evaluate((el) => {
      const smart = el.querySelector(":scope > [data-smart-collections]").getBoundingClientRect();
      const collections = el.querySelector(":scope > [data-sidebar-folders]").getBoundingClientRect();
      return Math.round(collections.top - smart.bottom);
    });
    expect(gap).toBe(16);

    // Unfolded again, its rows come back.
    await page.locator("[data-sidebar-section-toggle='smart']").click();
    await expect.poll(async () => (await boxes()).smart.extra).toBeGreaterThan(20);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

// Without static 40%/45% caps, a lone overflowing section (such as an expanded
// Folders tree on a tall window or with other sections folded/short) expands
// all the way to the foot of the sidebar instead of leaving dead space below
// it. When two long sections compete, they share the remaining space evenly.
test("a lone long section expands to the foot of the sidebar, and competing long sections share evenly", async () => {
  test.setTimeout(150_000);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-sidebar-expand-")));
  const photosDir = path.join(root, "Photos");
  for (let i = 0; i < 22; i += 1) {
    const dir = path.join(photosDir, `${2005 + i} Export`);
    fs.mkdirSync(dir, { recursive: true });
    await writeUniqueJpeg(path.join(dir, `p_${i}.jpg`), { width: 16, height: 16 });
  }
  // An empty catalog so the disk folder tree holds only Photos/ and never
  // collapses under a shared ancestor with the checkout's seeded fixtures.
  const ctx = await launchApp({ testName: "sidebar-expand", catalogFixture: "empty" });
  const page = ctx.window;
  const rows = async () => (await page.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })))
    .filter((row) => String(row.image_path || "").startsWith(root));
  try {
    await expect(page.getByTestId("sidebar-folder-scroll")).toBeVisible();
    await importThroughToolbar(ctx.app, page, [photosDir]);
    // All 22 photos in the library before the reload below. The import status
    // alone isn't enough: in an empty catalog it says "not running" before this
    // import has started, and a reload while the window is still registering
    // the folder and starting the job cuts it off, leaving no Photos to expand.
    await expect.poll(async () => (await rows()).length, { timeout: 90_000 }).toBe(22);
    await expect.poll(
      () => page.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)),
      { timeout: 90_000, intervals: [250] },
    ).toBe(false);
    // Hide the extra entries above so the sections share most of <nav>'s
    // height even on CI's 684pt screen — well above the old 45% cap.
    const ABOVE = ["recent", "rated", "lookalikes", "discover", "stickers", "people", "tags", "stats"];
    await page.evaluate((list) => localStorage.setItem("afterframe.pref.sidebar.hidden", JSON.stringify(list)), ABOVE);
    await ctx.app.evaluate(({ BrowserWindow }, height) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(900, 600);
      win.setSize(1080, height);
    }, process.platform === "win32" ? 716 : 680);
    await page.reload();

    const css = (value) => value.replace(/[\\"]/g, "\\$&");
    const nav = page.locator("aside.border-r nav");
    const foldersSection = page.locator("[data-disk-folders]");
    const collectionsSection = page.locator("[data-sidebar-folders]");

    // Expand Photos in Folders: 22 subfolders overflow, while Smart Collections
    // and Collections are empty/short, so Folders expands past 45% all the way
    // to the foot of <nav>.
    const photosToggle = page.locator(`[data-disk-folder-toggle="${css(photosDir)}"]`);
    await expect(photosToggle).toBeAttached({ timeout: 15_000 });
    await photosToggle.dispatchEvent("click");
    await expect(page.locator(`[data-disk-folder="${css(path.join(photosDir, "2026 Export"))}"]`)).toBeAttached();

    await expect.poll(async () => {
      const [navBox, foldersBox] = await Promise.all([nav.boundingBox(), foldersSection.boundingBox()]);
      return foldersBox.height > navBox.height * 0.55
        && Math.abs((navBox.y + navBox.height) - (foldersBox.y + foldersBox.height)) <= 2;
    }).toBe(true);
    const singleNavBox = await nav.boundingBox();
    const singleFoldersBox = await foldersSection.boundingBox();
    expect(await page.locator("[data-disk-folders-list]").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

    // Folding Smart Collections and Collections gives Folders even more room,
    // still anchored cleanly at the foot of <nav>.
    await page.locator("[data-sidebar-section-toggle='smart']").click();
    await page.locator("[data-sidebar-section-toggle='folders']").click();
    await expect.poll(async () => (await foldersSection.boundingBox()).height).toBeGreaterThan(singleFoldersBox.height + 30);
    const aloneFoldersBox = await foldersSection.boundingBox();
    expect(Math.abs((singleNavBox.y + singleNavBox.height) - (aloneFoldersBox.y + aloneFoldersBox.height))).toBeLessThanOrEqual(2);

    // Now unfold Collections and populate 40 collections (far more rows than
    // Folders' 23): both overflowing sections share the remaining space evenly
    // instead of the longer one crushing the shorter one down to its floor.
    await page.locator("[data-sidebar-section-toggle='folders']").click();
    await page.evaluate(async () => {
      for (let i = 0; i < 40; i += 1) {
        await window.mediaWorkspace.createCollection(`Share ${String(i).padStart(2, "0")}`, "manual");
      }
    });
    await page.reload();
    await expect(page.getByTestId("sidebar-folder-scroll").getByRole("button", { name: /Share 39/ })).toBeAttached();
    await expect(photosToggle).toBeAttached({ timeout: 15_000 });
    await photosToggle.dispatchEvent("click");
    await expect(page.locator(`[data-disk-folder="${css(path.join(photosDir, "2026 Export"))}"]`)).toBeAttached();
    await expect.poll(async () => {
      const [cBox, fBox] = await Promise.all([collectionsSection.boundingBox(), foldersSection.boundingBox()]);
      return Math.abs(cBox.height - fBox.height);
    }).toBeLessThanOrEqual(4);
    const finalFoldersBox = await foldersSection.boundingBox();
    expect(Math.abs((singleNavBox.y + singleNavBox.height) - (finalFoldersBox.y + finalFoldersBox.height))).toBeLessThanOrEqual(2);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
