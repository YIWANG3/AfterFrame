// No file the web shell is given goes missing without a word. RAW, video and
// audio are the desktop app's: a drop says so at once, the picker doesn't offer
// RAW and says so too when one is chosen anyway. A photo this browser can't
// decode is named when the import finishes, and the rest come in.
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const JPEG = "/e2e/fixtures/real-images/0Y1A6707-9.jpg";
const DNG = "/e2e/fixtures/raw/luna-evening.dng";
const FIXTURES = path.join(__dirname, "..", "e2e", "fixtures");
const SKIPPED_ONE = "1 file(s) skipped: video, audio and RAW require the desktop app";

// Drops files on the gallery as a drag from Finder does, each File typed the
// way Chrome types it (a DNG is image/x-adobe-dng). A file is { url } fetched
// from the dev server, or { text } for bytes that are no image at all.
async function dropFiles(page, files) {
  await page.evaluate(async (files) => {
    const dt = new DataTransfer();
    for (const { url, text, name, type } of files) {
      const body = url ? await (await fetch(url)).blob() : text;
      dt.items.add(new File([body], name, { type }));
    }
    const zone = document.querySelector('[data-testid="gallery-drop-zone"]');
    for (const type of ["dragenter", "dragover", "drop"]) {
      zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  }, files);
}

const jpeg = { url: JPEG, name: "0Y1A6707-9.jpg", type: "image/jpeg" };
const dng = { url: DNG, name: "luna-evening.dng", type: "image/x-adobe-dng" };
const card = (page, stem) => page.locator(`img[alt="${stem}"]`);
const toasts = (page) => page.getByTestId("toast-card");

test.beforeEach(async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});

test("a RAW file dropped alone is named as the desktop app's, and nothing is added", async ({ page }) => {
  await dropFiles(page, [dng]);
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible();
  await expect(card(page, "luna-evening")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});

test("a JPEG dropped with a RAW file comes in, and the RAW file is counted", async ({ page }) => {
  await dropFiles(page, [jpeg, dng]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible();
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
});

test("a photo this browser can't decode is named once the import finishes", async ({ page }) => {
  await dropFiles(page, [jpeg, { text: "not a jpeg", name: "broken.jpg", type: "image/jpeg" }]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  const toast = toasts(page).filter({ hasText: "Couldn't import 1 file" });
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("broken.jpg");
  await expect(card(page, "broken")).toHaveCount(0);
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
});

test("the picker offers the photo formats and no RAW, and a RAW file chosen anyway is counted", async ({ page }) => {
  // The toolbar's Import is there once the catalog has a photo.
  await dropFiles(page, [jpeg]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".app-toolbar button").first().click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const fileChooser = await chooser;
  const accept = (await fileChooser.element().getAttribute("accept")).split(",");
  expect(accept).toEqual(expect.arrayContaining([".jpg", ".jpeg", ".png", ".heic"]));
  expect(accept.filter((type) => !type.startsWith(".")), "MIME wildcards like image/* admit RAW").toEqual([]);
  for (const raw of [".dng", ".cr2", ".cr3", ".nef", ".arw", ".raf", ".orf", ".rw2"]) expect(accept).not.toContain(raw);

  // "All files" in the dialog still lets one through.
  await fileChooser.setFiles([path.join(FIXTURES, "raw", "luna-evening.dng"), path.join(FIXTURES, "real-images", "IMG_0695-Enhanced-NR-3.jpg")]);
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible();
  await expect(card(page, "luna-evening")).toHaveCount(0);
});
