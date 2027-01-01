// The − and + beside the thumbnail slider are buttons: a click, or Enter and
// Space on them, goes one step, the same one the = and - keys go in the
// gallery. At the end of the slider the one that leads nowhere says so,
// and keeps the focus: a keyboard user who went one step too far is not sent
// to the top of the page.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const slider = () => w().getByLabel("Thumbnail size");
const smaller = () => w().getByRole("button", { name: "Smaller thumbnails", exact: true });
const larger = () => w().getByRole("button", { name: "Larger thumbnails", exact: true });
const sizeTo = async (value) => {
  await slider().fill(String(value));
  await expect(slider()).toHaveValue(String(value));
};

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "thumbnail-buttons" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await ctx.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setSize(1440, win.getSize()[1]);
  });
  await expect(slider()).toBeVisible();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a click goes one step, and the photos follow", async () => {
  await sizeTo(200);
  const width = async () => (await galleryCards(w()).first().boundingBox()).width;
  const before = await width();
  await larger().click();
  await expect(slider()).toHaveValue("220");
  await larger().click();
  await larger().click();
  await expect(slider()).toHaveValue("260");
  await expect.poll(width).toBeGreaterThan(before);
  await smaller().click();
  await expect(slider()).toHaveValue("240");
});

test("it is the step of the keys", async () => {
  for (const [key, button] of [["Equal", larger], ["Minus", smaller]]) {
    await sizeTo(200);
    await slider().blur();
    await w().keyboard.press(key);
    await expect(slider()).not.toHaveValue("200");
    const byKey = await slider().inputValue();
    await sizeTo(200);
    await button().click();
    await expect(slider()).toHaveValue(byKey);
  }
});

test("the keyboard presses them", async () => {
  await sizeTo(200);
  await slider().focus();
  await w().keyboard.press("Tab");
  await expect(larger()).toBeFocused();
  await w().keyboard.press("Enter");
  await expect(slider()).toHaveValue("220");
  await w().keyboard.press("Space");
  await expect(slider()).toHaveValue("240");
  await w().keyboard.press("Shift+Tab");
  await w().keyboard.press("Shift+Tab");
  await expect(smaller()).toBeFocused();
  await w().keyboard.press("Enter");
  await expect(slider()).toHaveValue("220");
});

test("at either end the button says there is no more, and stays where the focus is", async () => {
  await sizeTo(280);
  await expect(larger()).not.toHaveAttribute("aria-disabled");
  const rest = await larger().evaluate((button) => getComputedStyle(button).color);
  await larger().focus();
  await w().keyboard.press("Enter");
  await expect(slider()).toHaveValue("300");
  await expect(larger()).toHaveAttribute("aria-disabled", "true");
  await expect(larger()).toBeFocused();
  await w().keyboard.press("Enter");
  await expect(slider()).toHaveValue("300");
  await expect.poll(() => larger().evaluate((button) => {
    const { color, opacity } = getComputedStyle(button);
    return `${color} ${opacity}`;
  })).not.toBe(`${rest} 1`);

  const min = await slider().getAttribute("min");
  await sizeTo(min);
  await expect(smaller()).toHaveAttribute("aria-disabled", "true");
  await expect(larger()).not.toHaveAttribute("aria-disabled");
  await larger().click();
  await expect.poll(async () => Number(await slider().inputValue())).toBeGreaterThan(Number(min));
  await sizeTo(200);
});
