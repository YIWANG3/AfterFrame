// The Design System page (development builds only) says what the app is drawn with, so it can't
// say anything else: the number beside a sample is the sample's own, and a colour is the
// theme's. No size or colour is written down here either: the page is held to what it draws.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.skip(Boolean(process.env.AFTERFRAME_E2E_EXECUTABLE), "a packaged app doesn't have the page");

let ctx, window;
const page = () => window.getByTestId("design-system");
const section = (title) => page().locator("section").filter({ has: window.getByRole("heading", { name: title, exact: true }) });
const layer = (name) => window.locator(`[data-layer="${name}"]`);

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "design-system" });
  ({ window } = ctx);
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

test.beforeEach(async () => {
  await window.getByRole("button", { name: "Design System", exact: true }).click();
  await expect(page()).toBeVisible();
});
test.afterEach(async () => {
  for (let left = 3; left > 0 && await page().count(); left -= 1) await window.keyboard.press("Escape");
  await expect(page()).toHaveCount(0);
});

// For each size of a table, the heights written under it and those of the samples above.
const heights = (title) => section(title).locator("table").evaluate((table) => {
  const [head, ...rows] = table.rows;
  const written = rows.find((row) => row.cells[0].textContent === "Height");
  const sorted = (numbers) => [...new Set(numbers)].sort((a, b) => a - b);
  return [...head.cells].flatMap((cell, column) => {
    const samples = rows.map((row) => row.cells[column]).filter((td) => td?.dataset.size && td.firstElementChild);
    if (!samples.length) return [];
    return [{
      size: cell.textContent,
      written: sorted(written.cells[column].textContent.split(" / ").map((number) => Math.round(Number(number)))),
      drawn: sorted(samples.map((td) => td.firstElementChild.offsetHeight)),
    }];
  });
});

test("the heights under the buttons and the fields are those of the samples", async () => {
  for (const title of ["Buttons", "Fields"]) {
    await expect.poll(async () => (await heights(title)).length, title).toBeGreaterThan(1);
    for (const { size, written, drawn } of await heights(title)) expect(written, `${title}, ${size}`).toEqual(drawn);
  }
});

test("every number is read, and nothing sticks out of the page", async () => {
  await expect(section("Surfaces")).toContainText(/Radius \d/);
  expect(await page().innerText()).not.toMatch(/undefined|null|NaN/);
  expect(await page().locator(".overflow-y-auto").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
});

test("the colours are the theme's, and follow it", async () => {
  const written = () => section("Colors").getByTitle("app-bg", { exact: true }).locator("xpath=following-sibling::*").textContent();
  const colours = [];
  for (const theme of ["dark", "light"]) {
    const [background, colour] = await window.evaluate((next) => {
      document.documentElement.dataset.theme = next;
      const parts = getComputedStyle(document.documentElement).getPropertyValue("--app-bg").trim();
      return [parts, `#${parts.split(" ").map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`];
    }, theme);
    await expect.poll(written, `${theme}: ${background}`).toBe(colour);
    colours.push(colour);
  }
  expect(colours[0]).not.toBe(colours[1]);
});

test("a question and a popover open above the page, and Escape closes only them", async () => {
  await section("Surfaces").getByRole("button", { name: "ConfirmDialog", exact: true }).click();
  const question = layer("confirm");
  await expect(question.getByText("Message", { exact: true })).toBeVisible();
  await question.getByText("Message", { exact: true }).click(); // what covers it would take the click
  await window.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page()).toBeVisible();

  await section("Surfaces").getByRole("button", { name: "Popover", exact: true }).click();
  const popover = window.locator("[data-popover-panel]");
  const box = popover.getByRole("checkbox", { name: "Checkbox" });
  await box.click();
  await expect(box).toBeChecked();
  await window.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(page()).toBeVisible();

  await window.keyboard.press("Escape");
  await expect(page()).toHaveCount(0);
});
