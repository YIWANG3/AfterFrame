// #708, #709, #722, #723 and #724. Setup can show photos without opening a catalog.
// The tour runs in the real sample gallery, with its lightbox, ratings and editor.
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, showContactSheet, sizeWindow, waitForEditor } = require("./helpers/app");

const button = (page, name) => page.getByRole("button", { name, exact: true });
const radio = (page, name) => page.getByRole("radio", { name, exact: true });

async function checkPreviewHint(w) {
  const hint = w.getByText(/0\.5–1\s*MB/);
  await expect(hint).toBeVisible();
  const lines = await hint.evaluate((p) => p.clientHeight / parseFloat(getComputedStyle(p).lineHeight));
  expect(Math.round(lines)).toBe(1);
}

test("the cover cycles through bundled photos with matching captions before a catalog is opened", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "setup-photos", noCatalog: true });
  try {
    await w.emulateMedia({ reducedMotion: "reduce" });
    const photos = w.getByRole("figure", { name: "Sample photos" });
    const picture = photos.locator("img").last();
    await expect(button(photos, "Play slideshow")).toBeVisible();
    await expect(picture).toHaveAttribute("src", /sample-12\.jpg$/);
    await expect(picture).toHaveJSProperty("naturalWidth", 2400);
    await expect(photos).toContainText("160 mm");
    await button(photos, "Previous photo").click();
    await expect(picture).toHaveAttribute("src", /sample-15\.jpg$/);
    await expect(photos).toContainText("Canon EOS 6D Mark II");
    await button(photos, "Next photo").click();
    await expect(photos).toContainText("160 mm");

    await w.emulateMedia({ reducedMotion: "no-preference" });
    await button(photos, "Play slideshow").click();
    await expect(picture).toHaveAttribute("src", /sample-01\.jpg$/, { timeout: 15_000 });
    await expect(photos).toContainText("125 mm");
    await button(photos, "Pause slideshow").click();
    await expect(button(photos, "Play slideshow")).toBeVisible();
    await radio(w, "简体中文").click();
    await button(w, "下一张照片").click();
    const carousel = w.getByRole("figure", { name: "示例照片" });
    await expect(carousel).toContainText("ISO 3200");
    // #727: sample-04 now has its own camera and exposure data.
    await button(carousel, "下一张照片").click();
    await expect(carousel.locator("img").last()).toHaveAttribute("src", /sample-03\.jpg$/);
    await button(carousel, "下一张照片").click();
    await expect(carousel.locator("img").last()).toHaveAttribute("src", /sample-04\.jpg$/);
    await expect(carousel).toContainText("CFV 100C/907X");
    await expect(carousel).toContainText("75 mm · f/5.6 · 23s · ISO 400");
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
    await expect(w.getByRole("heading", { name: "欢迎使用 AfterFrame" })).toBeVisible();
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
    await expect(button(w, "Browse Sample Library")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await checkPreviewHint(w);
    await radio(w, "简体中文").click();
    await expect(w.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(w.getByRole("heading", { name: "欢迎使用 AfterFrame" })).toBeVisible();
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
    await expect(button(tour, "Next")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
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
    await w.keyboard.press("5");
    await expect(w.getByTestId("inspector-rating")).toHaveAttribute("data-value", "5", { timeout: 15_000 });
    await expect(tour).toContainText("press E");
    await expect(spot).toHaveAttribute("data-tour-spotlight", "edit");
    await expect(spot).toHaveAttribute("data-target", "photo");
    await w.keyboard.press("e");
    await waitForEditor(w, { preview: true, timeout: 30_000, previewTimeout: 30_000 });
    await expect(spot).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(w.locator("[data-layer='editor']")).toHaveCount(0);
    await expect(tour).toHaveCount(0);

    await button(w, "Quick tour").click();
    await button(tour, "Next").click();
    await expect(tour).toContainText("Rate a favorite");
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
    await button(w, "Create My Library").click();
    await expect(w.getByText("My Photos.afcatalog", { exact: true })).toBeVisible({ timeout: 30_000 });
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
    await expect(stars).toHaveAttribute("data-value", String(rating));
    await expect(spot).toHaveAttribute("data-tour-spotlight", "edit");
    await expect.poll(litPhoto).toBe(second);
    await cards.nth(1).click({ button: "right" });
    const edit = w.locator('[data-gallery-action="edit"]');
    await w.mouse.move(5, 5);
    await expect(edit).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await edit.click();
    await waitForEditor(w, { preview: true, timeout: 30_000, previewTimeout: 30_000 });
    await w.keyboard.press("Escape");
    await expect(spot).toHaveCount(0);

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
