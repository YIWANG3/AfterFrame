// No file the web shell is given goes missing without a word. RAW, video and
// audio are the desktop app's: a drop says so at once, and the picker, which
// offers image/* as before (RAW too, on a Mac), says so when its import ends.
// Any other type is named by extension, and a dropped folder as a folder, so
// the drop zone promises photos only. A photo this browser can't decode is
// named when the import finishes, and the rest come in.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const JPEG = "/e2e/fixtures/real-images/0Y1A6707-9.jpg";
const DNG = "/e2e/fixtures/raw/luna-evening.dng";
const FIXTURES = path.join(__dirname, "..", "e2e", "fixtures");
const SKIPPED_ONE = "1 file(s) skipped: video, audio and RAW require the desktop app";

// Drops files on the gallery as a drag from Finder does, each File typed the
// way Chrome types it (a DNG is image/x-adobe-dng). A file is { url } fetched
// from the dev server, or { text } for bytes that are no image at all. `then`
// is a further batch, dropped when the window event `after` fires, every file
// read first.
async function dropFiles(page, files, { then = [], after = null } = {}) {
  await page.evaluate(async ({ batches, after }) => {
    const transfers = [];
    for (const files of batches) {
      const dt = new DataTransfer();
      for (const { url, text, name, type } of files) {
        const body = url ? await (await fetch(url)).blob() : text;
        dt.items.add(new File([body], name, { type }));
      }
      transfers.push(dt);
    }
    const drop = (dataTransfer) => {
      const zone = document.querySelector('[data-testid="gallery-drop-zone"]');
      for (const type of ["dragenter", "dragover", "drop"]) {
        zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      }
    };
    if (transfers[1]) window.addEventListener(after, () => drop(transfers[1]), { once: true });
    drop(transfers[0]);
  }, { batches: [files, ...(then.length ? [then] : [])], after });
}

const jpeg = { url: JPEG, name: "0Y1A6707-9.jpg", type: "image/jpeg" };
const dng = { url: DNG, name: "luna-evening.dng", type: "image/x-adobe-dng" };
const broken = { text: "not a jpeg", name: "broken.jpg", type: "image/jpeg" };
const card = (page, stem) => page.locator(`img[alt="${stem}"]`);
const toasts = (page) => page.getByTestId("toast-card");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>';

// Drags files and folders from disk over the gallery as Chrome makes a drag
// from Finder (a page can't put a folder in a DataTransfer of its own), and
// gives back the drop.
async function dragFromDisk(page, paths) {
  const client = await page.context().newCDPSession(page);
  const box = await page.getByTestId("gallery-drop-zone").boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const send = (type) => client.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files: paths, dragOperationsMask: 1 } });
  await send("dragEnter");
  await send("dragOver");
  return { drop: () => send("drop") };
}
const dropFromDisk = async (page, paths) => (await dragFromDisk(page, paths)).drop();

// A folder on disk holding one of the fixtures' photos.
function folderWith(testInfo, name, photo) {
  const folder = testInfo.outputPath(name);
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, "real-images", photo), path.join(folder, photo));
  return folder;
}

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
  await dropFiles(page, [jpeg, broken]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  const toast = toasts(page).filter({ hasText: "Couldn't import 1 file" });
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("broken.jpg");
  await expect(card(page, "broken")).toHaveCount(0);
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
});

test("each import names its own undecodable photo, though the next starts before the poller has seen the first end", async ({ page }) => {
  // The second drop comes the moment the first import has failed to decode
  // broken.jpg and ended, inside the job poller's first 250 ms: the poller
  // sees both end at once, or the first end while the second runs. The first
  // one's report must still be its own; one lost, or the second's handed out
  // for both, leaves broken.jpg unnamed.
  await page.evaluate(() => {
    const decode = window.createImageBitmap;
    window.createImageBitmap = function (source, ...rest) {
      const decoded = decode.call(this, source, ...rest);
      // After the import's own handling of the failure (microtasks).
      if (source?.name === "broken.jpg") decoded.catch(() => setTimeout(() => window.dispatchEvent(new Event("e2e:first-import-ended"))));
      return decoded;
    };
  });
  await dropFiles(page, [broken], { then: [jpeg, { ...broken, name: "broken-2.jpg" }], after: "e2e:first-import-ended" });
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page).filter({ hasText: "broken-2.jpg" })).toHaveCount(1);
  await expect(toasts(page).filter({ hasText: "broken.jpg" })).toHaveCount(1);
  // Two reports, not one that names both.
  await expect(toasts(page).filter({ hasText: "Couldn't import 1 file" })).toHaveCount(2);
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
});

test("a type the catalog doesn't import is named by its extension, not as the desktop app's", async ({ page }) => {
  await dropFiles(page, [{ text: SVG, name: "logo.svg", type: "image/svg+xml" }]);
  const toast = toasts(page).filter({ hasText: "Skipped 1 unsupported file" });
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("SVG");
  // The web shell has no library settings to show the supported formats in.
  await expect(toast.getByRole("button", { name: "Supported formats" })).toHaveCount(0);
  await expect(toasts(page).getByText(SKIPPED_ONE)).toHaveCount(0);
  await expect(card(page, "logo")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});

test("a JPEG whose name has no extension comes in by its type", async ({ page }) => {
  // Some phone pickers hand photos over this way.
  await dropFiles(page, [{ url: JPEG, name: "IMG_0001", type: "image/jpeg" }]);
  await expect(card(page, "IMG_0001")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page)).toHaveCount(0);
});

test("a photo, a RAW file and an SVG chosen in the picker: the photo comes in, the others are named", async ({ page }, testInfo) => {
  // The toolbar's Import is there once the catalog has a photo.
  await dropFiles(page, [jpeg]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".app-toolbar button").first().click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const fileChooser = await chooser;
  // A phone opens its photo library for it, and iOS turns a HEIC into a JPEG.
  // On a Mac the dialog offers RAW files under it too, as it did before.
  expect(await fileChooser.element().getAttribute("accept")).toBe("image/*");
  const svg = testInfo.outputPath("logo.svg");
  fs.writeFileSync(svg, SVG);
  await fileChooser.setFiles([path.join(FIXTURES, "raw", "luna-evening.dng"), svg, path.join(FIXTURES, "real-images", "IMG_0695-Enhanced-NR-3.jpg")]);
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible({ timeout: 15_000 });
  const unsupported = toasts(page).filter({ hasText: "Skipped 1 unsupported file" });
  await expect(unsupported).toContainText("SVG");
  // The web shell has no library settings to show the supported formats in.
  await expect(unsupported.getByRole("button", { name: "Supported formats" })).toHaveCount(0);
  await expect(card(page, "luna-evening")).toHaveCount(0);
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(2);
});

test("a dropped folder is named as a folder, whatever its name looks like", async ({ page }, testInfo) => {
  const folders = ["Shoot 2026", "Trip.2024"].map((name) => folderWith(testInfo, name, "0Y1A6707-9.jpg"));
  await dropFromDisk(page, folders);
  await expect(toasts(page).getByText("Skipped 2 folders: drop the photos inside them instead")).toBeVisible();
  await expect(toasts(page)).toHaveCount(1);
  await expect(card(page, "0Y1A6707-9")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});

test("a folder dropped between a photo and a RAW file is the one passed over", async ({ page }, testInfo) => {
  // In the middle, so a file taken for the folder on either side shows.
  const folder = folderWith(testInfo, "Shoot 2026", "B0016108.jpg");
  await dropFromDisk(page, [path.join(FIXTURES, "real-images", "0Y1A6707-9.jpg"), folder, path.join(FIXTURES, "raw", "luna-evening.dng")]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  await expect(toasts(page).getByText("Skipped 1 folder: drop the photos inside it instead")).toBeVisible();
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible();
  await expect(toasts(page)).toHaveCount(2);
  await expect(card(page, "B0016108")).toHaveCount(0);
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
});

test("dragged over the gallery, the drop zone promises photos, not folders", async ({ page }, testInfo) => {
  // The gallery, and its drop zone, are there once the catalog has a photo.
  await dropFiles(page, [jpeg]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
  const drag = await dragFromDisk(page, [folderWith(testInfo, "Shoot 2026", "B0016108.jpg")]);
  await expect(page.getByText("Drop to import")).toBeVisible();
  await expect(page.getByText("Photos will be added to the catalog")).toBeVisible();
  await expect(page.getByText("Files and folders will be added to the catalog")).toHaveCount(0);
  await drag.drop();
  await expect(toasts(page).getByText("Skipped 1 folder: drop the photos inside it instead")).toBeVisible();
  await expect(page.getByText("Drop to import")).toHaveCount(0);
  await expect(card(page, "B0016108")).toHaveCount(0);
});

test("macOS metadata companions are passed over: a RAW file dropped with two is counted alone", async ({ page }) => {
  // Finder leaves "._" files beside photos on some drives; the desktop import
  // passes them over too. Taken for files, the DNG's companion would make the
  // count 2 and the JPEG's would come in as a card.
  await dropFiles(page, [dng, { ...dng, name: "._luna-evening.dng" }, { ...jpeg, name: "._0Y1A6707-9.jpg" }]);
  await expect(toasts(page).getByText(SKIPPED_ONE)).toBeVisible();
  await expect(toasts(page)).toHaveCount(1);
  await expect(card(page, "._0Y1A6707-9")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});
