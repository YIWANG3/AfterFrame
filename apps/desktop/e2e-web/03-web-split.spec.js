// Split on the web bridge: no file system, so the N panels arrive as
// sequential browser downloads named after the source file.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { pickTool } = require("../e2e/helpers/app");
const { putLayers } = require("../e2e/helpers/document");

const FIXTURE = "/e2e/fixtures/real-images/0Y1A6707-9.jpg"; // 2400 × 1600

async function dropFiles(page, urls) {
  await page.evaluate(async ({ urls }) => {
    const dt = new DataTransfer();
    for (const url of urls) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fixture fetch failed: ${url}`);
      dt.items.add(new File([await res.blob()], url.split("/").pop(), { type: "image/jpeg" }));
    }
    const empty = Array.from(document.querySelectorAll("div")).find((d) => d.textContent === "No assets in this view");
    const target = empty?.parentElement || document.querySelector('[data-testid="welcome"]')?.closest("section");
    if (!target) throw new Error("no gallery drop target");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  }, { urls });
}

// The fixture dropped in and opened in the editor.
async function openFixture(page) {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await dropFiles(page, [FIXTURE]);
  const card = page.locator('img[alt="0Y1A6707-9"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await page.keyboard.press("e");
  await expect(page.getByTestId("insert-text")).toBeVisible();
}

test("split exports N panels as browser downloads", async ({ page }) => {
  await openFixture(page);
  await pickTool(page, "split");
  // 2400 × 1600 at 3:4 → floor(2400 / 1200) = 2 panels of 1200 × 1600.
  await expect(page.getByTestId("split-count")).toHaveText("2");
  await expect(page.getByTestId("split-panel-size")).toHaveText("1200 × 1600");
  await expect(page.getByTestId("split-web-hint")).toBeVisible();
  await expect(page.getByTestId("split-output-dir")).toHaveCount(0);

  const downloads = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.getByTestId("split-export").click();
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(2);
  expect(downloads.sort()).toEqual(["0Y1A6707-9_split_01.jpg", "0Y1A6707-9_split_02.jpg"]);
  await expect(page.getByText("Exported 2 panels")).toBeVisible();
});

// A text on the photo is cut with it (R3): the panels are drawn on the canvas, as Save As
// is, and the downloads have the text across the two of them.
test("a text layer is in the panels downloaded", async ({ page }) => {
  await openFixture(page);
  await putLayers(page, [{
    id: "words", type: "text", text: "HHHH", fontFamily: "Inter", fontSize: 200, fontWeight: 800, bold: true, align: "center",
    fillMode: "solid", fillColor: "#ff00ff", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0,
    opacity: 100, rotation: 0, glow: false, shadow: false, anchor: { u: 0.5, v: 0.5 },
  }]);
  await expect.poll(() => page.evaluate(() => window.__afterframeTest.getState().leaves.length)).toBe(1);
  await pickTool(page, "split");
  await expect(page.getByTestId("split-count")).toHaveText("2");
  await expect(page.getByTestId("split-panel-size")).toHaveText("1200 × 1600");

  const downloads = [];
  page.on("download", (d) => downloads.push(d));
  await page.getByTestId("split-export").click();
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(2);
  let magenta = 0;
  for (const download of downloads) {
    const { data, info } = await sharp(await download.path()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([1200, 1600]);
    for (let i = 0; i < data.length; i += 3) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) magenta += 1;
  }
  expect(magenta, "the text's pixels").toBeGreaterThan(1000);
  await expect(page.getByText("Exported 2 panels")).toBeVisible();
});
