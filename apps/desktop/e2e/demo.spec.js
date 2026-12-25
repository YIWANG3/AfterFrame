// Demo / "watch me" spec — same coverage as the real suite, but slowed
// down so a human can follow along. Not run by default; invoke with:
//   DEMO=1 npx playwright test demo.spec.js
//
// Each step has an explicit pause so the Electron window stays on screen
// long enough to see what just happened. Total runtime ~60-90s.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const BEAT = 1200; // ms between visible steps

test.describe.configure({ mode: "serial" });

test.skip(!process.env.DEMO, "set DEMO=1 to run the slow walkthrough");

test.describe("Demo (slow walkthrough)", () => {
  let app, window, userDataDir;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-demo-"));

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "demo" }));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("01 — app launches and gallery shows the 14 seeded images", async () => {
    await galleryCards(window).first().waitFor({ timeout: 15_000 });
    const count = await galleryCards(window).count();
    expect(count).toBe(14);
    await window.waitForTimeout(BEAT);
  });

  test("02 — sidebar nav: jump to Stickers view, then back", async () => {
    await window.getByRole("button", { name: /Stickers/i }).first().click();
    await window.waitForTimeout(BEAT);
    await window.getByRole("button", { name: /All Assets/i }).first().click();
    await window.waitForTimeout(BEAT);
  });

  test("03 — select first card (you should see the accent ring)", async () => {
    const firstCard = galleryCards(window).first();
    await firstCard.click();
    await expect(firstCard).toHaveAttribute("data-selected", "true");
    await window.waitForTimeout(BEAT);
  });

  test("04 — press E to open the editor", async () => {
    await window.keyboard.press("e");
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await window.waitForTimeout(BEAT);
  });

  test("05 — tour the right card: Crop, the photo's panel and its pages, the templates", async () => {
    // Crop is the default; just dwell
    await expect(window.getByText(/Aspect Ratio/i).first()).toBeVisible();
    await window.waitForTimeout(BEAT);

    const panel = (name) => window.locator(`[data-editor-panel="${name}"]`);
    await window.getByTestId("crop-done").click();
    await expect(panel("image")).toBeVisible();
    await window.waitForTimeout(BEAT);

    for (const page of ["cutout", "repaint"]) {
      await window.getByTestId(`image-${page}`).click();
      await expect(panel(page)).toBeVisible();
      await window.waitForTimeout(BEAT);
      await window.getByTestId("panel-back").click();
      await expect(panel("image")).toBeVisible();
    }

    await window.getByTestId("insert-frame").click();
    await expect(panel("frames")).toBeVisible();
    await window.waitForTimeout(BEAT);
    await window.getByTestId("panel-back").click();
  });

  test("06 — add a text from the insert bar, typed at once", async () => {
    await window.getByTestId("insert-text").click();
    await expect(window.locator('[data-editor-panel="layer"]')).toBeVisible();
    await window.waitForTimeout(BEAT);
    await window.keyboard.type("DEMO RUN", { delay: 80 });
    await window.keyboard.press("Escape");
    const { leaves: layers } = await window.evaluate(() => window.__afterframeTest.getState());
    expect(layers.map(({ text }) => text)).toEqual(["DEMO RUN"]);
    await window.waitForTimeout(BEAT * 2);
  });

  test("07 — save the edited image (canvas path with text layer)", async () => {
    const out = path.join(tmpDir, "demo-output.jpg");
    await window.evaluate(async (p) => { await window.__afterframeTest.saveAs(p); }, out);
    expect(fs.existsSync(out)).toBe(true);
    console.log(`[demo] wrote ${out} (${fs.statSync(out).size} bytes)`);
    await window.waitForTimeout(BEAT);
  });

  test("08 — close editor", async () => {
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await window.waitForTimeout(BEAT);
  });
});
