// The try page's language: it opens in the system's, and the switch at the
// sidebar's foot (on a phone, on the welcome page too) changes it for good.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect, devices } = require("@playwright/test");

const { defaultBrowserType, ...PHONE } = devices["iPhone 13"];
const SAMPLES = { en: "Browse Sample Library", "zh-CN": "浏览示例图库" };

const samples = (page, lang) => page.getByRole("button", { name: SAMPLES[lang] });
const toggle = (page) => page.getByTestId("language-switch");
const html = (page) => page.locator("html");

async function expectLanguage(page, lang) {
  await expect(samples(page, lang)).toBeVisible();
  await expect(html(page)).toHaveAttribute("lang", lang);
}

for (const [locale, lang] of [["en-US", "en"], ["zh-CN", "zh-CN"], ["zh-TW", "zh-CN"], ["fr-FR", "en"]]) {
  test.describe(`a ${locale} system`, () => {
    test.use({ locale });
    test(`opens the page in ${lang}`, async ({ page }) => {
      await page.goto("/web.html");
      await expectLanguage(page, lang);
    });
  });
}

// Chrome's list of languages for websites can have Chinese first on an English system.
test("the languages asked of websites don't decide it", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "language", { get: () => "zh-CN" });
    Object.defineProperty(Navigator.prototype, "languages", { get: () => ["zh-CN", "zh"] });
  });
  await page.goto("/web.html");
  await expectLanguage(page, "en");
});

test("the switch changes the language at once, and a reload keeps it", async ({ page }) => {
  await page.goto("/web.html");
  await expectLanguage(page, "en");
  await expect(toggle(page)).toHaveCount(1);
  await expect(toggle(page)).toHaveText("中文");
  await toggle(page).click();
  await expectLanguage(page, "zh-CN");
  await expect(toggle(page)).toHaveText("English");
  await page.reload();
  await expectLanguage(page, "zh-CN");
  await toggle(page).click();
  await expectLanguage(page, "en");
  await page.reload();
  await expectLanguage(page, "en");
});

test("the switch is there with photos open, and keeps them", async ({ page }) => {
  await page.goto("/web.html");
  await samples(page, "en").click();
  const cards = page.locator('[data-gallery-item="true"]');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  const shown = await cards.count();
  await toggle(page).click();
  await expect(html(page)).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByTestId("sidebar-tags")).toContainText("标签");
  await expect(cards).toHaveCount(shown);
});

// The site's Chinese pages link to ?lang=zh-CN.
test("a link's language opens the page, until another is chosen", async ({ page }) => {
  await page.goto("/web.html?lang=zh-CN");
  await expectLanguage(page, "zh-CN");
  await page.reload();
  await expectLanguage(page, "zh-CN");
  await toggle(page).click();
  await expectLanguage(page, "en");
  await expect(page).toHaveURL(/\/web\.html$/);
  await page.reload();
  await expectLanguage(page, "en");
});

test("every link to the try page on the site's Chinese pages asks for Chinese", () => {
  const site = path.join(__dirname, "../../../site");
  for (const file of fs.readdirSync(site).filter((name) => name.endsWith("-zh.html"))) {
    const links = fs.readFileSync(path.join(site, file), "utf8").match(/try\/web\.html[^"]*/g);
    expect(links, file).not.toBeNull();
    expect(new Set(links), file).toEqual(new Set(["try/web.html?lang=zh-CN"]));
  }
});

for (const lang of ["en", "zh-CN"]) {
  test(`the sidebar's foot is whole, at the width it opens with and the narrowest (${lang})`, async ({ page }) => {
    await page.goto(`/web.html?lang=${lang}`);
    await expectLanguage(page, lang);
    const cut = () => page.evaluate(() => ["desktop-hint", "language-switch"].map((id) => {
      const side = document.querySelector("aside.border-r").getBoundingClientRect();
      const row = document.querySelector(`[data-testid="${id}"]`);
      const text = document.createRange();
      text.selectNodeContents(row);
      const box = text.getBoundingClientRect();
      return { id, outside: box.right > side.right || box.bottom > side.bottom, cut: row.scrollWidth > row.clientWidth };
    }));
    const whole = ["desktop-hint", "language-switch"].map((id) => ({ id, outside: false, cut: false }));
    expect(await cut()).toEqual(whole);
    const handle = page.locator(".sidebar-resize");
    const from = await handle.boundingBox();
    await page.mouse.move(from.x + from.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(100, 400, { steps: 8 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute("data-value", "200");
    await expect.poll(cut).toEqual(whole);
  });
}

test.describe("a phone", () => {
  test.use({ ...PHONE, locale: "en-US" });
  test("has the switch on the welcome page and in the drawer", async ({ page }) => {
    await page.goto("/web.html");
    await expectLanguage(page, "en");
    const welcome = page.getByTestId("gallery-drop-zone").getByTestId("language-switch");
    await welcome.tap();
    await expectLanguage(page, "zh-CN");
    await page.getByTestId("drawer-open").tap();
    const drawer = page.locator("aside.border-r").getByTestId("language-switch");
    await expect(drawer).toBeVisible();
    await drawer.tap();
    await expect(html(page)).toHaveAttribute("lang", "en");
  });
});
