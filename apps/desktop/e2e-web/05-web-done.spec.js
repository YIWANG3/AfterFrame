// The crop tool's Done on the web: the photo stays whole, the Text tool shows what
// the crop leaves of it, as sharp as the photo is (in dev mode, so under
// StrictMode), and the download is that. And a frame, whose canvas is drawn in
// effects, drawn under StrictMode too.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

// Large enough for the sharp raster over the 2200 px preview; its sides are whole
// pixels in both. A square of its middle, red and blue, green on either side.
const SIZE = { width: 3600, height: 1800 };

async function dropPhoto(page, name) {
  await page.evaluate(async ({ name, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    for (const [x, w, color] of [[0, 900, "#00a000"], [900, 900, "#c00000"], [1800, 900, "#0000c0"], [2700, 900, "#00a000"]]) {
      context.fillStyle = color;
      context.fillRect(x, 0, w, height);
    }
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], `${name}.jpg`, { type: "image/jpeg" }));
    const empty = Array.from(document.querySelectorAll("div")).find((d) => d.textContent === "No assets in this view");
    const target = empty?.parentElement || document.querySelector('img[alt="AfterFrame"]')?.closest("section");
    if (!target) throw new Error("no gallery drop target");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { name, ...SIZE });
}

// The editor open on the photo, in the crop tool.
async function openPhoto(page) {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await dropPhoto(page, "columns");
  const card = page.locator('img[alt="columns"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await page.keyboard.press("e");
  await expect(page.getByText("Crop 3600 × 1800")).toBeVisible({ timeout: 20_000 });
}

test("Done shows the crop in the Text tool, sharp, and the download is the crop", async ({ page }) => {
  await openPhoto(page);
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  await expect(page.getByText("Crop 1800 × 1800")).toBeVisible();

  await page.getByTestId("crop-done").click();
  await expect(page.getByTitle("Add text layer", { exact: true })).toBeVisible();
  await expect(page.getByText("Edited", { exact: true })).toBeVisible();
  const content = page.locator("[data-editor-photo-pan-hotspot='true']");
  const { width, height } = await content.boundingBox();
  expect(width / height).toBeCloseTo(1, 2);
  await expect(page.locator("canvas[data-roi]")).toBeVisible({ timeout: 15_000 });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^columns.*\.jpg$/);
  const { data, info } = await sharp(await (await download).path()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1800, 1800]);
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [...data.subarray(i, i + 3)];
  };
  for (const [fx, r, b] of [[0.01, 192, 0], [0.45, 192, 0], [0.55, 0, 192], [0.99, 0, 192]]) {
    const pixel = at(fx, 0.5);
    expect(Math.max(Math.abs(pixel[0] - r), pixel[1], Math.abs(pixel[2] - b)), `${fx}: ${pixel}`).toBeLessThan(24);
  }
});

test("a frame's artboard is drawn, its camera too, and drawn again after another tool", async ({ page }) => {
  await openPhoto(page);
  // Points of the artboard's own canvas, as fractions of the photo's place on it.
  const pixels = (points) => page.evaluate((at) => {
    const canvas = document.querySelector("canvas[data-frame-background]");
    const photo = document.querySelector("[data-frame-photo]");
    if (!canvas?.width || !photo) return null;
    const a = canvas.getBoundingClientRect(), p = photo.getBoundingClientRect();
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext("2d");
    context.drawImage(canvas, 0, 0);
    return at.map(([fx, fy]) => [...context.getImageData(
      Math.floor(((p.x - a.x + fx * p.width) / a.width) * canvas.width),
      Math.floor(((p.y - a.y + fy * p.height) / a.height) * canvas.height), 1, 1,
    ).data]);
  }, points);
  // The photo's red and its blue, beside its middle.
  const photoIsThere = () => expect.poll(async () => {
    const [left, right] = await pixels([[0.45, 0.5], [0.55, 0.5]]) ?? [];
    return !!left && left[0] > 160 && left[2] < 40 && right[2] > 160 && right[0] < 40;
  }, { timeout: 10_000 }).toBe(true);
  const template = (id) => page.locator(`[data-frame-template="${id}"] button`).first();

  await page.getByTestId("tool-frame").click();
  await template("blur-card").click();
  await expect(page.locator('canvas[data-frame-background="blur"]')).toBeVisible();
  await photoIsThere();
  // Above the photo it is the photo, blurred: red on the left, blue on the right.
  const [left, right] = await pixels([[0.35, -0.03], [0.65, -0.03]]);
  expect([left[3], right[3]]).toEqual([255, 255]);
  expect(left[0], `${left}`).toBeGreaterThan(left[2] + 40);
  expect(right[2], `${right}`).toBeGreaterThan(right[0] + 40);

  await template("camera-screen").click();
  const camera = page.locator('[data-frame-mockup][data-mockup-ready="true"]');
  await expect(camera).toBeVisible({ timeout: 15_000 });
  await photoIsThere();

  await page.getByTestId("tool-crop").click();
  await expect(page.locator("canvas[data-frame-background]")).toHaveCount(0);
  await page.getByTestId("tool-frame").click();
  await expect(camera).toBeVisible({ timeout: 15_000 });
  await photoIsThere();
});
