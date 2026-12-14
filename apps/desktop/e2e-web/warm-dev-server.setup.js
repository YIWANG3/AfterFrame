// Runs before the dev project's specs (playwright.web.config.js, project
// dev-warmup). A fresh vite dev server compiles the app's modules when a page
// first asks for them, then has Tailwind build src/index.css, and only then
// does the welcome page render. On the nightly's runner that first load took
// longer than the 5 s a spec waits for the welcome page: 01-web-smoke's first
// case failed there on three nights of four, and every spec after it passed.
// This load waits for the same button with room for a cold server, so every
// spec's own wait meets a server that has compiled the app once.
const { test, expect } = require("@playwright/test");

test("the dev server has compiled the app", async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible({ timeout: 30_000 });
});
