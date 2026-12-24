// A picture from a file, put into the edit on the web: there is no path to it and no library
// to keep a copy in, only an object URL, which lasts as long as the editor is open.
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");

const state = (page) => page.evaluate(() => window.__afterframeTest.getState());

test("a picture from the visitor's own files goes on the artboard, comes back after an undo, and is in the download, upright", async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  const photo = await sharp({ create: { width: 1200, height: 1200, channels: 3, background: "#7f7f7f" } }).jpeg().toBuffer();
  await page.evaluate(async (base64) => {
    const blob = await (await fetch(`data:image/jpeg;base64,${base64}`)).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "grey.jpg", { type: "image/jpeg" }));
    const target = document.querySelector('img[alt="AfterFrame"]').closest("section");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, photo.toString("base64"));
  await page.locator('img[alt="grey"]').first().click({ timeout: 20_000 });
  await page.keyboard.press("e");
  const button = page.getByTestId("insert-image");
  await expect(button).toBeEnabled({ timeout: 20_000 });

  const choose = async (file) => {
    const chooser = page.waitForEvent("filechooser");
    await button.click();
    await (await chooser).setFiles(file);
  };
  await choose({ name: "Broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is no picture") });
  await expect(page.getByTestId("toast-card").filter({ hasText: "That picture could not be read" })).toContainText("Broken.jpg");
  expect((await state(page)).layers).toEqual([]);

  // 600 × 400 in its file, red on the left: 400 × 600 as it is shown, red above.
  const picture = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#dc1414" } })
    .composite([{ input: { create: { width: 300, height: 400, channels: 3, background: "#1414dc" } }, left: 300, top: 0 }])
    .withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
  await choose({ name: "Turned.jpg", mimeType: "image/jpeg", buffer: picture });
  await expect.poll(async () => (await state(page)).layers.length).toBe(1);
  const { layers: [layer], selectedIds, panel } = await state(page);
  expect(layer).toMatchObject({ naturalWidth: 400, naturalHeight: 600 });
  expect({ selectedIds, panel }).toEqual({ selectedIds: [layer.id], panel: "layer" });
  await expect(page.locator(`[data-layer-row="${layer.id}"]`)).toContainText("Turned");

  for (const [key, count] of [["ControlOrMeta+z", 0], ["ControlOrMeta+Shift+z", 1]]) {
    await page.keyboard.press(key);
    await expect.poll(async () => (await state(page)).layers.length).toBe(count);
  }

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { data, info } = await sharp(await (await download).path()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1200, 1200]);
  const at = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  // Half the artboard at most, no larger than its own pixels: 400 × 600, in the middle.
  for (const [x, y, color, what] of [
    [600, 450, [220, 20, 20], "red above"], [600, 750, [20, 20, 220], "blue below"],
    [420, 320, [220, 20, 20], "its corner"], [780, 880, [20, 20, 220], "its other corner"],
    [380, 600, [127, 127, 127], "the photo beside it"], [600, 280, [127, 127, 127], "the photo above it"],
  ]) {
    const got = at(x, y);
    expect(Math.max(...got.map((v, i) => Math.abs(v - color[i]))), `${what}: ${got}`).toBeLessThan(24);
  }
});
