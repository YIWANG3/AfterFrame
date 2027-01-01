// #708, #709, #722, #723 and #724. Setup, drawn in chalk, and the tour, which runs
// in the real sample gallery with its lightbox, ratings, editor, search and collections.
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, showContactSheet, sizeWindow, waitForEditor, escapeEditor } = require("./helpers/app");

const button = (page, name) => page.getByRole("button", { name, exact: true });
const radio = (page, name) => page.getByRole("radio", { name, exact: true });

const ratingOf = (w, id) => w.evaluate(async (assetId) => {
  const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 100 });
  return rows.find((row) => row.asset_id === assetId)?.app_rating;
}, id);

// Whether the tour's light is on this control, all of it.
const lights = (w, selector) => w.evaluate((target) => {
  const light = document.querySelector("[data-tour-spotlight]").getBoundingClientRect();
  const el = document.querySelector(target).getBoundingClientRect();
  return el.width > 0 && el.top >= light.top && el.bottom <= light.bottom && el.left >= light.left && el.right <= light.right;
}, selector);

async function checkPreviewHint(w) {
  const hint = w.getByText(/0\.5–1\s*MB/);
  await expect(hint).toBeVisible();
  const lines = await hint.evaluate((p) => p.clientHeight / parseFloat(getComputedStyle(p).lineHeight));
  expect(Math.round(lines)).toBe(1);
}

test("the first screen is drawn for its theme, and the words keep clear of the picture, the window's buttons and its edges", async ({}, testInfo) => {
  test.slow();
  const { app, window: w, userDataDir } = await launchApp({ testName: "setup-screen", noCatalog: true });
  try {
    const boat = (theme) => w.locator(`.first-run-boat[data-chalk="${theme}"]`);
    await expect(boat("dark")).toBeVisible();
    await expect(boat("dark")).toHaveJSProperty("naturalWidth", 884);
    await expect(boat("light")).toBeHidden();
    await radio(w, "Light").click();
    await expect(boat("light")).toBeVisible();
    await expect(boat("dark")).toBeHidden();
    // The titles' own font, cut down to what they need.
    const title = w.getByRole("heading", { name: "Start with one photo." });
    await expect(title).toHaveCSS("font-family", /^"AfterFrame Title"/);
    for (const text of ["Start with one photo.", "从一张照片开始。"]) {
      expect(await w.evaluate(async (said) => {
        const faces = await document.fonts.load('400 40px "AfterFrame Title"', said);
        return faces.length > 0 && faces.every((face) => face.status === "loaded");
      }, text)).toBe(true);
    }

    const measure = () => w.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const column = document.querySelector(".first-run-column");
      // The river at its highest, on the right, and the boat's sail on the left.
      const river = [...document.querySelectorAll(".first-run-river")].find((el) => box(el).width);
      const words = box(column.firstElementChild);
      const skip = box(document.querySelector(".first-run-skip"));
      return {
        cut: column.scrollHeight - column.clientHeight,
        overRiver: Math.round(words.bottom - box(river).top),
        left: Math.round(words.left), right: Math.round(innerWidth - words.right),
        sideways: document.documentElement.scrollWidth - innerWidth,
        skipOverTitle: Math.round(skip.bottom - box(document.querySelector("h1")).top),
      };
    });
    for (const language of ["English", "简体中文"]) {
      await radio(w, language).click();
      for (const [size, scale] of [[[1024, 684], 1], [[1024, 684], 1.25], [[1280, 800], 1], [[1280, 800], 0.8], [[1600, 1000], 1.1]]) {
        await w.evaluate((value) => window.mediaWorkspace.setUiScale(value), scale);
        await sizeWindow(app, w, size);
        const at = `${language} ${size.join("×")} at ${scale}`;
        await expect.poll(async () => (await measure()).cut, { message: at }).toBeLessThanOrEqual(0);
        const found = await measure();
        expect(found.overRiver, at).toBeLessThanOrEqual(30); // its crest starts that far under the strip's top
        expect(found.left, at).toBeGreaterThan(300);
        expect(found.right, at).toBeGreaterThanOrEqual(16);
        expect(found.sideways, at).toBeLessThanOrEqual(0);
        expect(found.skipOverTitle, at).toBeLessThanOrEqual(0);
        // Playwright's own picture is wrong in a zoomed window.
        const win = await app.browserWindow(w);
        const picture = await win.evaluate(async (bw) => (await bw.webContents.capturePage()).toPNG().toString("base64"));
        await testInfo.attach(at, { body: Buffer.from(picture, "base64"), contentType: "image/png" });
      }
    }
    expect(fs.existsSync(path.join(userDataDir, "afterframe", "sample.afcatalog"))).toBe(false);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the system language follows OS changes until a choice is made in setup or Settings", async () => {
  test.slow();
  let { app, window: w, userDataDir } = await launchApp({
    testName: "setup-locale", noCatalog: true, env: { AFTERFRAME_E2E_SYSTEM_LANGUAGE: "zh-Hans-US" },
  });
  const menuLabels = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map(i => i.label));
  async function restart(language) {
    await closeApp(app);
    ({ app, window: w } = await launchApp({
      noCatalog: true, reuseUserDataDir: userDataDir, env: { AFTERFRAME_E2E_SYSTEM_LANGUAGE: language },
    }));
  }
  try {
    await expect(radio(w, "简体中文")).toBeChecked();
    await expect(w.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(w.getByRole("heading", { name: "从一张照片开始。" })).toBeVisible();
    expect(await menuLabels()).toContain("文件");

    // No manual choice. An unsupported OS language now falls back to English.
    await restart("ja-JP");
    await expect(radio(w, "English")).toBeChecked();
    await expect(w.locator("html")).toHaveAttribute("lang", "en");
    expect(await menuLabels()).toContain("File");

    // Explicitly choosing the already highlighted language should save it.
    await radio(w, "English").click();
    await expect(button(w, "Browse Sample Library")).toBeEnabled();
    await restart("zh-Hant-TW");
    await expect(radio(w, "English")).toBeChecked();
    expect(await menuLabels()).toContain("File");

    await button(w, "Skip for now").click();
    await expect(button(w, "Language / 语言")).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    const settings = w.locator("[data-settings-overlay]");
    await settings.getByRole("combobox").first().selectOption("zh-CN");
    await expect.poll(menuLabels).toContain("文件");
    await w.keyboard.press("Escape");
    await restart("en-US");
    await expect(button(w, "语言 / Language")).toBeVisible();
    await expect(w.locator("html")).toHaveAttribute("lang", "zh-CN");
    expect(await menuLabels()).toContain("文件");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("welcome changes language in place and reopens setup only from its own button", async () => {
  test.slow();
  const env = { AFTERFRAME_E2E_SYSTEM_LANGUAGE: "en-US" };
  let { app, window: w, userDataDir } = await launchApp({ testName: "welcome-language", noCatalog: true, env });
  try {
    await sizeWindow(app, w, [1024, 684]);
    await button(w, "Skip for now").click();
    const trigger = button(w, "Language / 语言");
    await trigger.click();
    await expect(w.getByRole("menuitemradio", { name: "English" })).toHaveAttribute("aria-checked", "true");
    await expect(w.locator(".first-run")).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(w.getByRole("menuitemradio")).toHaveCount(0);
    await trigger.click();
    await w.keyboard.press("ArrowDown");
    await w.keyboard.press("Enter");
    await expect(button(w, "首次设置")).toBeInViewport();
    await expect(button(w, "语言 / Language")).toBeFocused();
    await expect(w.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(w.locator(".first-run")).toHaveCount(0);
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map(i => i.label))).toContain("文件");
    expect(fs.existsSync(path.join(userDataDir, "afterframe", "sample.afcatalog"))).toBe(false);

    await closeApp(app);
    ({ app, window: w } = await launchApp({ noCatalog: true, reuseUserDataDir: userDataDir, env }));
    await button(w, "语言 / Language").click();
    await expect(w.getByRole("menuitemradio", { name: "简体中文" })).toHaveAttribute("aria-checked", "true");
    await w.getByRole("menuitemradio", { name: "English" }).click();
    await button(w, "First-time setup").click();
    await expect(radio(w, "English")).toBeChecked();
    await expect(w.getByRole("switch")).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("language, appearance and previews survive an interrupted setup and a skip", async () => {
  test.slow();
  let { app, window: w, userDataDir } = await launchApp({ testName: "setup", noCatalog: true });
  try {
    await sizeWindow(app, w, [1024, 684]);
    await expect(radio(w, "English")).toBeChecked();
    await expect(radio(w, "Dark")).toBeChecked();
    const preview = w.getByRole("switch", { name: "HD previews on import" });
    await expect(preview).toBeEnabled();
    await expect(preview).not.toBeChecked();
    await expect(button(w, "Browse Sample Library")).toBeInViewport();
    await expect(button(w, "Browse Sample Library")).toHaveCSS("background-color", "rgb(245, 238, 216)");
    await checkPreviewHint(w);
    await radio(w, "简体中文").click();
    await expect(w.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(w.getByRole("heading", { name: "从一张照片开始。" })).toBeVisible();
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map(i => i.label))).toContain("文件");
    await radio(w, "跟随系统").click();
    await expect(radio(w, "跟随系统")).toBeChecked();
    await radio(w, "浅色").click();
    await expect(w.locator("html")).toHaveAttribute("data-theme", "light");
    await checkPreviewHint(w);
    await w.getByRole("switch", { name: "导入时生成高清预览" }).click();
    await expect(w.getByRole("switch")).toBeChecked();

    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async (...args) => {
        globalThis.pickerTitle = args.at(-1).title;
        return { canceled: true };
      };
    });
    await button(w, "新建图库").click();
    await expect.poll(() => app.evaluate(() => globalThis.pickerTitle)).toBe("新建图库");
    await expect(button(w, "浏览示例图库")).toBeEnabled();
    expect(fs.existsSync(path.join(userDataDir, "afterframe", "sample.afcatalog"))).toBe(false);

    // Choosing Chinese has written settings.json. It is still the first run.
    await closeApp(app);
    ({ app, window: w } = await launchApp({ noCatalog: true, reuseUserDataDir: userDataDir }));
    await expect(radio(w, "简体中文")).toBeChecked();
    await expect(radio(w, "浅色")).toBeChecked();
    await expect(w.getByRole("switch")).toBeChecked();
    await button(w, "暂时跳过").click();
    await expect(button(w, "语言 / Language")).toBeVisible();
    await closeApp(app);
    ({ app, window: w } = await launchApp({ noCatalog: true, reuseUserDataDir: userDataDir }));
    await expect(button(w, "语言 / Language")).toBeVisible();
    await expect(radio(w, "简体中文")).toHaveCount(0);
    await w.keyboard.press("ControlOrMeta+,");
    const settings = w.locator("[data-settings-overlay]");
    await expect(settings.getByRole("combobox").first()).toHaveValue("zh-CN");
    await expect(settings.getByRole("combobox").nth(1)).toHaveValue("light");
    await button(settings, "图库").click();
    const hd = settings.getByText(/生成高清预览图/).locator("xpath=ancestor::div[contains(@class,'justify-between')][1]").getByRole("switch");
    await expect(hd).toBeChecked();
    await hd.click();
    await w.keyboard.press("Escape");
    await button(w, "首次设置").click();
    await expect(w.getByRole("switch")).toBeEnabled();
    await expect(w.getByRole("switch")).not.toBeChecked();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("upgrading an older profile with an offline catalog keeps its language and skips both guides", async () => {
  test.slow();
  // An installation from before setup existed has app settings but no setup preference.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-upgrade-"));
  fs.mkdirSync(path.join(dir, "afterframe"));
  fs.writeFileSync(path.join(dir, "afterframe", "settings.json"), JSON.stringify({
    locale: "zh-CN", lastCatalogPath: path.join(dir, "Offline.afcatalog"),
  }));
  const { app, window: w } = await launchApp({ noCatalog: true, reuseUserDataDir: dir });
  try {
    await expect(button(w, "语言 / Language")).toBeVisible();
    await expect(button(w, "所有图库")).toBeVisible();
    await expect(radio(w, "简体中文")).toHaveCount(0);
    await button(w, "浏览示例图库").click();
    await expect(button(w, "上手引导")).toBeVisible({ timeout: 120_000 });
    await expect(w.getByRole("region", { name: "上手引导" })).toHaveCount(0);
  } finally {
    await closeApp(app, dir);
  }
});

test("the tour follows real sample photos, can be skipped or replayed, and stays out of personal catalogs", async () => {
  test.setTimeout(240_000);
  let { app, window: w, userDataDir } = await launchApp({ testName: "sample-tour", noCatalog: true });
  try {
    await button(w, "Browse Sample Library").click();
    const tour = w.getByRole("region", { name: "Quick tour" });
    await expect(tour).toContainText("View a photo", { timeout: 120_000 });
    await w.mouse.move(10, 10);
    await expect(button(tour, "Next")).toHaveCSS("background-color", "rgb(245, 238, 216)");
    // The way out of the sample library and its reset come back after the tour.
    await expect(button(w, "Reset Sample Library")).toHaveCount(0);
    await expect(button(w, "Create My Library")).toHaveCount(0);
    await expect(w.locator(".sample-catalog-banner svg:not(button svg)")).toHaveCount(0);
    const spot = w.locator("[data-tour-spotlight]");
    await expect(spot).toHaveAttribute("data-tour-spotlight", "view");
    await expect(spot).toHaveCSS("pointer-events", "none");
    await galleryCards(w).first().dblclick();
    await expect(w.locator("[data-layer='lightbox']")).toBeVisible();
    await expect(spot).toBeHidden();
    await w.keyboard.press("Escape");
    await expect(w.locator("[data-layer='lightbox']")).toHaveCount(0);
    await expect(tour).toContainText("press 5");
    await expect(spot).toHaveAttribute("data-target", "rating");
    // The next step goes on to another photo, so its rating is asked for by its id.
    const rated = await w.getByTestId("gallery-scroll").getAttribute("data-primary");
    await w.keyboard.press("5");
    await expect(tour).toContainText("press E", { timeout: 15_000 });
    await expect.poll(() => ratingOf(w, rated)).toBe(5);
    await expect(spot).toHaveAttribute("data-tour-spotlight", "edit");
    await expect(spot).toHaveAttribute("data-target", "photo");
    await w.keyboard.press("e");
    await waitForEditor(w, { preview: true, timeout: 30_000, previewTimeout: 30_000 });
    await expect(spot).toHaveCount(0);
    await escapeEditor(w);

    // Then search. What it finds is seen in the full light, and the tip stays,
    // also when nothing is found.
    await expect(tour).toContainText("Try typing");
    await expect(spot).toHaveAttribute("data-tour-spotlight", "search");
    expect(await lights(w, '[data-testid="search-box"]')).toBe(true);
    // It can be typed right away: in the gallery, E would open the editor again.
    const query = w.getByTestId("search-box").getByRole("textbox");
    await expect(query).toBeFocused();
    await w.keyboard.type("five stars");
    await expect(query).toHaveValue("five stars");
    await expect(spot).toHaveCount(0);
    await expect(tour).toContainText("Try typing");
    await query.fill("zzzz nothing");
    await expect(galleryCards(w)).toHaveCount(0, { timeout: 15_000 });
    await expect(tour).toContainText("Try typing");
    // Back to the steps about a photo, and there is none: the tips stay.
    await button(tour, "Previous tip").click();
    await expect(tour).toContainText("press E");
    await expect(spot).toBeHidden();
    await button(tour, "Next").click();
    await expect(query).toBeFocused();
    await w.keyboard.press("Backspace"); // what was there is selected
    await expect(query).toHaveValue("");
    await expect(spot).toBeVisible();
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });

    // A collection: made with +, and photos put in it.
    await button(tour, "Next").click();
    await expect(tour).toContainText("Make a collection");
    expect(await lights(w, '[data-sidebar-section-toggle="folders"]')).toBe(true);
    await button(w, "New collection").click();
    await expect(spot).toBeHidden();
    const name = w.getByRole("navigation").locator("input");
    await name.fill("Best of");
    await name.press("Enter");
    await expect(w.getByRole("button", { name: /^Best of/ })).toBeVisible({ timeout: 15_000 });
    await expect(tour).toContainText("Make a collection");
    await expect(spot).toHaveCount(0);
    await galleryCards(w).first().click({ button: "right" });
    await w.getByText("Add to Collection", { exact: true }).hover();
    await w.getByRole("button", { name: "Best of", exact: true }).click();
    await expect(tour).toContainText("Your own photos", { timeout: 30_000 });
    expect(await lights(w, '[data-testid="library-switcher"]')).toBe(true);
    await expect(button(tour, "Create My Library")).toBeVisible();
    await button(tour, "Keep looking").click();
    await expect(tour).toHaveCount(0);
    await expect(spot).toHaveCount(0);
    await expect(button(w, "Reset Sample Library")).toBeVisible();

    // By Next, with no photo selected: the first one is, so the stars are there.
    await galleryCards(w).first().click({ modifiers: ["ControlOrMeta"] });
    await expect(w.getByTestId("inspector-rating")).toHaveCount(0);
    await button(w, "Quick tour").click();
    await button(tour, "Next").click();
    await expect(tour).toContainText("Rate a favorite");
    await expect(spot).toHaveAttribute("data-target", "rating");
    // A replay on the same five-star photo still recognizes the action.
    await expect(w.getByTestId("inspector-rating")).toHaveAttribute("data-value", "5");
    await w.keyboard.press("5");
    await expect(tour).toContainText("Try an edit");
    await button(tour, "Previous tip").click();
    await expect(tour).toContainText("Rate a favorite");
    await button(tour, "Previous tip").click();
    await expect(tour).toContainText("View a photo");
    await button(tour, "Skip tour").click();
    await expect(tour).toHaveCount(0);
    await expect(spot).toHaveCount(0);
    await closeApp(app);
    ({ app, window: w } = await launchApp({ withCatalog: false, reuseUserDataDir: userDataDir }));
    await expect(button(w, "Quick tour")).toBeVisible({ timeout: 30_000 });
    await expect(w.getByRole("region", { name: "Quick tour" })).toHaveCount(0);
    await button(w, "Quick tour").click();
    await expect(w.getByRole("region", { name: "Quick tour" })).toBeVisible();
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, path.join(userDataDir, "My Photos.afcatalog"));
    // The way to a library of one's own is the last step.
    for (let step = 2; step <= 6; step++) await button(w, "Next").click();
    await button(w, "Create My Library").click();
    await expect(w.getByTestId("library-switcher")).toContainText("My Photos", { timeout: 30_000 });
    await expect(w.getByRole("region", { name: "Quick tour" })).toHaveCount(0);
    await expect(button(w, "Quick tour")).toHaveCount(0);
    await expect(w.locator("[data-tour-spotlight]")).toHaveCount(0);
    await expect(galleryCards(w)).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the sample spotlight follows the visible photo and lets clicks through to the real controls", async () => {
  test.setTimeout(180_000);
  const { app, window: w, userDataDir } = await launchApp({ testName: "tour-spotlight", noCatalog: true });
  try {
    await w.emulateMedia({ reducedMotion: "reduce" });
    await sizeWindow(app, w, [1280, 800]);
    await button(w, "Browse Sample Library").click();
    const spot = w.locator("[data-tour-spotlight]");
    const scroll = w.getByTestId("gallery-scroll");
    await expect(spot).toBeVisible({ timeout: 120_000 });
    const litPhoto = () => spot.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("[data-gallery-item]")?.dataset.assetId;
    });
    const cards = galleryCards(w);
    await expect.poll(litPhoto).toBe(await cards.first().getAttribute("data-asset-id"));
    const second = await cards.nth(1).getAttribute("data-asset-id");
    await cards.nth(1).click();
    await expect.poll(litPhoto).toBe(second);
    await sizeWindow(app, w, [1024, 684]);
    await expect.poll(litPhoto).toBe(second);
    await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => {
      const photo = await litPhoto();
      return !!photo && photo !== second;
    }).toBe(true);
    await expect(scroll).toHaveAttribute("data-primary", second);
    await scroll.evaluate((el) => { el.scrollTop = 0; });
    await expect.poll(litPhoto).toBe(second);

    await button(w, "Next").click();
    await expect(spot).toHaveAttribute("data-target", "rating");
    const stars = w.getByTestId("inspector-rating");
    await expect.poll(() => stars.evaluate((el) => {
      const frame = document.querySelector("[data-tour-spotlight]").getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return rect.top >= frame.top && rect.bottom <= frame.bottom && rect.left >= frame.left && rect.right <= frame.right;
    })).toBe(true);
    // Clicking the current rating would clear it on a pre-rated sample.
    const rating = (await stars.getAttribute("data-value")) === "4" ? 3 : 4;
    await stars.getByRole("button").nth(rating - 1).click();
    await expect(spot).toHaveAttribute("data-tour-spotlight", "edit");
    await expect.poll(() => ratingOf(w, second)).toBe(rating);
    // The edit is tried on the next photo, and E would open just that one.
    const third = await cards.nth(2).getAttribute("data-asset-id");
    await expect.poll(litPhoto).toBe(third);
    await expect(scroll).toHaveAttribute("data-primary", third);
    await cards.nth(2).click({ button: "right" });
    const edit = w.locator('[data-gallery-action="edit"]');
    await w.mouse.move(5, 5);
    await expect(edit).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await edit.click();
    await waitForEditor(w, { preview: true, timeout: 30_000, previewTimeout: 30_000 });
    await escapeEditor(w);
    await expect(spot).toHaveAttribute("data-tour-spotlight", "search");

    await button(w, "Skip tour").click();
    await button(w, "Quick tour").click();
    await showContactSheet(w);
    await expect(spot).toBeVisible();
    await expect.poll(async () => (await spot.boundingBox())?.width).toBeLessThan(130);
    const box = await spot.boundingBox();
    await w.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(w.locator("[data-layer='lightbox']")).toBeVisible();
    await expect(spot).toBeHidden();
  } finally {
    await closeApp(app, userDataDir);
  }
});
