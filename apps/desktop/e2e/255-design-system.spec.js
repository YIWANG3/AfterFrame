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

// For each size of a table: the numbers under it, and the heights of the samples above them.
const columns = (title) => section(title).locator("table").evaluate((table) => {
  const [head, ...rows] = table.rows;
  const samples = rows.filter((row) => row.querySelector("[data-size]"));
  const numbers = rows.filter((row) => !samples.includes(row));
  const sorted = (heights) => [...new Set(heights)].sort((a, b) => a - b);
  return [...head.cells].flatMap((cell, column) => {
    const drawn = samples.map((row) => row.cells[column]).filter((td) => td.dataset.size && td.firstElementChild);
    if (!drawn.length) return [];
    const height = numbers.find((row) => row.cells[0].textContent === "Height").cells[column].textContent;
    return [{
      size: cell.textContent,
      numbers: numbers.map((row) => row.cells[column].textContent),
      written: sorted(height.split(" / ").map((number) => Math.round(Number(number)))),
      drawn: sorted(drawn.map((td) => td.firstElementChild.offsetHeight)),
    }];
  });
});

test("the heights under the buttons and the fields are those of the samples, one for each size", async () => {
  for (const title of ["Buttons", "Fields"]) {
    await expect.poll(async () => (await columns(title)).length, title).toBeGreaterThan(1);
    const sizes = await columns(title);
    for (const { size, numbers, written, drawn } of sizes) {
      expect(written, `${title}, ${size}`).toEqual(drawn);
      expect(numbers, `${title}, ${size}`).not.toContain("");
    }
    expect(new Set(sizes.map(({ drawn }) => drawn.join())).size, title).toBe(sizes.length);
  }
});

test("every number is read, and nothing sticks out of the page", async () => {
  const numbers = page().locator("section").locator("span.tabular-nums, div.tabular-nums, p.tabular-nums");
  await expect(numbers).not.toHaveCount(0);
  expect(await numbers.allTextContents()).not.toContain("");
  expect(await page().innerText()).not.toMatch(/undefined|null|NaN/);
  expect(await page().locator(".overflow-y-auto").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
});

test("a swatch is its variable's colour, says it, and follows the theme", async () => {
  const beside = (title, name, side) => section(title).getByTitle(name, { exact: true }).locator(`xpath=${side}-sibling::*`);
  // As a rule of the app's own gets it, in the theme that is on.
  const colourOf = (css) => window.evaluate((color) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.backgroundColor = color;
    const { backgroundColor } = getComputedStyle(probe);
    probe.remove();
    return backgroundColor;
  }, css);
  // "rgba(255, 255, 255, 0.11)" as the page writes it: "#ffffff 11%".
  const written = (color) => {
    const [r, g, b, alpha] = color.match(/[\d.]+/g).map(Number);
    const hex = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    return alpha === undefined ? hex : `${hex} ${Math.round(alpha * 1e4) / 100}%`;
  };
  const setTheme = (theme) => window.evaluate((next) => { document.documentElement.dataset.theme = next; }, theme);

  const before = await window.evaluate(() => document.documentElement.dataset.theme);
  const seen = [];
  try {
    for (const theme of ["dark", "light"]) {
      await setTheme(theme);
      for (const [title, name, css] of [["Colors", "app-bg", "rgb(var(--app-bg))"], ["Materials", "fill-2", "var(--fill-2)"]]) {
        const colour = await colourOf(css);
        await expect(beside(title, name, "preceding"), `${theme}, ${name}`).toHaveCSS("background-color", colour);
        await expect(beside(title, name, "following"), `${theme}, ${name}`).toHaveText(written(colour));
        seen.push(colour);
      }
    }
  } finally {
    await setTheme(before);
  }
  expect(new Set(seen).size).toBe(4); // two colours, neither the same in both themes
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
