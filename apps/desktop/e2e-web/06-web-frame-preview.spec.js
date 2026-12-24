// A frame on the web: its artboard is drawn in effects, so in dev mode, under
// StrictMode, it is drawn, its camera too, and drawn again after another tool. And
// the templates' thumbnails are of the photo.
const { test, expect } = require("@playwright/test");
const { pickTool } = require("../e2e/helpers/app");

// Its sides are whole pixels in the 2200 px preview as well. Red on the left, blue
// on the right.
const SIZE = { width: 3600, height: 1800 };

async function dropPhoto(page, name) {
  await page.evaluate(async ({ name, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    for (const [x, color] of [[0, "#c00000"], [width / 2, "#0000c0"]]) {
      context.fillStyle = color;
      context.fillRect(x, 0, width / 2, height);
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
  await dropPhoto(page, "halves");
  const card = page.locator('img[alt="halves"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await page.keyboard.press("e");
  await expect(page.getByText(`Crop ${SIZE.width} × ${SIZE.height}`)).toBeVisible({ timeout: 20_000 });
}

const isRed = ([r, , b]) => r > 160 && b < 40;
const isBlue = ([r, , b]) => b > 160 && r < 40;

test("a frame's artboard is drawn, its camera too, and drawn again after another tool", async ({ page }) => {
  test.setTimeout(120_000);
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
  const photoIsThere = () => expect.poll(async () => {
    const [left, right] = await pixels([[0.45, 0.5], [0.55, 0.5]]) ?? [];
    return !!left && isRed(left) && isBlue(right);
  }, { timeout: 10_000 }).toBe(true);
  const template = (id) => page.locator(`[data-frame-template="${id}"]`);

  await pickTool(page, "frame");
  // The photo is in the thumbnails: on the left and on the right of a bar's.
  const thumb = template("bar-id").locator("img");
  await expect(thumb).toBeVisible({ timeout: 30_000 });
  const [left, right] = await thumb.evaluate(async (img) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    return [0.25, 0.75].map((fx) => [...context.getImageData(Math.floor(fx * canvas.width), Math.floor(canvas.height / 3), 1, 1).data]);
  });
  expect(isRed(left), `${left}`).toBe(true);
  expect(isBlue(right), `${right}`).toBe(true);

  await template("blur-card").locator("button").first().click();
  await expect(page.locator('canvas[data-frame-background="blur"]')).toBeVisible();
  await photoIsThere();
  // Above the photo it is the photo, blurred: red on the left, blue on the right.
  const [redder, bluer] = await pixels([[0.2, -0.03], [0.8, -0.03]]);
  expect([redder[3], bluer[3]]).toEqual([255, 255]);
  expect(redder[0], `${redder}`).toBeGreaterThan(redder[2] + 40);
  expect(bluer[2], `${bluer}`).toBeGreaterThan(bluer[0] + 40);

  await template("camera-screen").locator("button").first().click();
  const camera = page.locator('[data-frame-mockup][data-mockup-ready="true"]');
  await expect(camera).toBeVisible({ timeout: 15_000 });
  await photoIsThere();

  await pickTool(page, "crop");
  await expect(page.locator("canvas[data-frame-background]")).toHaveCount(0);
  await pickTool(page, "frame");
  await expect(camera).toBeVisible({ timeout: 15_000 });
  await photoIsThere();
});
