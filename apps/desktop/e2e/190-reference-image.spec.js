// The clipboard is stubbed inside this Electron process. The system clipboard
// is neither read nor written. No reference is ever imported.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { devPython } = require("../electron/sidecar/transport");

const ORIGINAL = "image_1f9dab80c352819829ab31a8";
const COPY = "image_lookalike_copy";
let ctx, w, db, source;
const box = () => w.getByTestId("search-box");
const back = () => w.getByRole("button", { name: "Back to previous search" });
const query = () => w.locator("[data-toolbar-search]");
const snapshot = () => sqlite(db, `
  SELECT COUNT(*) FROM assets;
  SELECT COUNT(*) FROM image_lookup_registry;
  SELECT COUNT(*) FROM preview_entries;
  SELECT asset_id, phash, length(embedding), dup_group FROM asset_visual ORDER BY asset_id;
`);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({
    testName: "reference-image",
    prepareCatalog(dir) {
      execFileSync(devPython(process.platform), [path.join(__dirname, "fixtures/seed-lookalikes.py"), dir]);
    },
  });
  w = ctx.window;
  db = path.join(ctx.catalogDir, "catalog.sqlite3");
  await expect(w.getByRole("button", { name: /^Look-alikes/ })).toBeVisible({ timeout: 60_000 });
  source = sqlite(db, `SELECT canonical_path FROM assets WHERE asset_id='${ORIGINAL}'`);
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

async function matches() {
  await expect(w.getByTestId("gallery-title")).toHaveText("Matches", { timeout: 50_000 });
  await expect.poll(() => w.getByTestId("reference-thumbnail").locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(async () => galleryCards(w).evaluateAll((cards) =>
    cards.slice(0, 2).map((card) => card.dataset.assetId).sort())).toEqual([ORIGINAL, COPY].sort());
}

// The browser's default paste action, without consulting the host clipboard.
async function paste({ file = null, text = "" } = {}) {
  await query().focus();
  await query().evaluate((input, data) => {
    const dt = new DataTransfer();
    if (data.file) dt.items.add(new File([Uint8Array.from(atob(data.file), (c) => c.charCodeAt(0))], "copied.jpg", { type: "image/jpeg" }));
    if (data.text) dt.setData("text/plain", data.text);
    input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  }, { file, text });
}

test("a rotated drop on the box matches both exports, can be narrowed and returns to the prior search", async () => {
  test.setTimeout(90_000);
  const before = snapshot();
  const original = fs.readFileSync(source);
  // One pill: the text, then the one button beside it.
  await expect(query()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await query().fill("001-red");
  await expect(galleryCards(w)).toHaveCount(1);
  const [area, button] = [await query().boundingBox(), await w.getByTestId("reference-open").boundingBox()];
  expect(button.x).toBeGreaterThanOrEqual(area.x + area.width);
  await expect(w.locator(".toolbar-search > button:visible")).toHaveCount(2); // clear, image

  const rotated = await sharp(original).rotate(90).jpeg().toBuffer();
  const transfer = await w.evaluateHandle((data) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], "outside.jpg", { type: "image/jpeg" }));
    return dt;
  }, rotated.toString("base64"));
  await box().dispatchEvent("dragenter", { dataTransfer: transfer });
  await box().dispatchEvent("dragover", { dataTransfer: transfer });
  await expect(box()).toHaveAttribute("data-over", "true");
  if (process.env.AF_REF_SHOTS) await w.screenshot({ path: path.join(process.env.AF_REF_SHOTS, "reference-drop.png") });
  await box().dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  await matches();
  await expect(box()).not.toHaveAttribute("data-over", "true");
  await expect(query()).toHaveValue("");
  // Words beside the image narrow what it found.
  await query().fill("B0016108-copy");
  await expect(galleryCards(w)).toHaveCount(1);
  await expect(galleryCards(w).first()).toHaveAttribute("data-asset-id", COPY);
  await expect(w.getByTestId("reference-thumbnail")).toBeVisible();
  await query().clear();
  await matches();
  await back().click();
  await expect(query()).toHaveValue("001-red");
  await expect(galleryCards(w)).toHaveCount(1);
  await expect(w.getByTestId("reference-thumbnail")).toHaveCount(0);
  // Compared, not imported: the drop never reached the grid behind the box.
  expect(snapshot()).toBe(before);
  expect(fs.readFileSync(source).equals(original)).toBe(true);
});

test("a pasted picture is searched for, another file replaces it, and its cross goes back", async () => {
  test.setTimeout(120_000);
  await query().clear();
  await expect(galleryCards(w).nth(3)).toBeVisible();
  const before = snapshot();
  await ctx.app.evaluate(({ clipboard, nativeImage }, file) => {
    clipboard.readImage = () => nativeImage.createFromPath(file);
  }, source);
  await paste();
  await matches();
  if (process.env.AF_REF_SHOTS) await w.screenshot({ path: path.join(process.env.AF_REF_SHOTS, "reference-results.png") });
  const thumbnail = w.getByTestId("reference-thumbnail").locator("img");
  const first = await thumbnail.getAttribute("src");
  await w.getByTestId("reference-file").setInputFiles(path.join(__dirname, "fixtures/pet-images/sealions_01.jpg"));
  await expect(thumbnail).not.toHaveAttribute("src", first, { timeout: 50_000 });
  // Still one step back, however many pictures were tried.
  await w.getByTestId("reference-clear").click();
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  await expect(w.getByTestId("reference-thumbnail")).toHaveCount(0);
  expect(snapshot()).toBe(before);
});

test("a copied file is searched for as a picture, words and numbers as text", async () => {
  const before = snapshot();
  await ctx.app.evaluate(({ clipboard, nativeImage }) => { clipboard.readImage = () => nativeImage.createEmpty(); });
  // Finder puts the file's name beside it.
  await paste({ file: fs.readFileSync(source).toString("base64"), text: "copied.jpg" });
  await matches();
  await back().click();
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  // A spreadsheet puts a picture of the cells beside their text.
  await query().evaluate((input) => { input.value = ""; });
  await paste({ file: fs.readFileSync(source).toString("base64"), text: "001-red\n002-orange" });
  await expect(query()).toHaveValue("001-red, 002-orange");
  await expect(w.getByTestId("pick-list-summary")).toBeVisible();
  await query().fill("");
  await expect(w.getByTestId("pick-list-summary")).toHaveCount(0);
  expect(snapshot()).toBe(before);
});

test("empty clipboard, corrupt input and Escape leave the gallery unchanged", async () => {
  test.setTimeout(60_000);
  const before = snapshot();
  const alert = w.getByTestId("search-error");
  await ctx.app.evaluate(({ clipboard, nativeImage }) => { clipboard.readImage = () => nativeImage.createEmpty(); });
  await paste();
  await expect(alert).toContainText("Copy an image");
  await w.getByTestId("reference-file").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("bad") });
  await expect(alert).toContainText("JPEG or PNG", { timeout: 15_000 });
  await query().press("Escape");
  await expect(alert).toHaveCount(0);
  // Hold the file read until after Escape so even a fast machine exercises
  // the in-flight cancel. The pending bytes must not start a new search.
  await w.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      File.prototype.arrayBuffer = read;
      return new Promise((resolve) => { window.finishReferenceRead = () => resolve(read.call(this)); });
    };
  });
  await w.getByTestId("reference-file").setInputFiles(source);
  await expect(w.getByTestId("search-busy")).toBeVisible();
  await query().press("Escape");
  await expect(w.getByTestId("search-busy")).toHaveCount(0);
  await w.evaluate(() => window.finishReferenceRead());
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  await expect(alert).toHaveCount(0);
  expect(snapshot()).toBe(before);
});

test("a library with only standalone RAW previews indexed can return matches", async () => {
  // Isolate the already generated photo preview. RAW indexing produces the
  // same preview and hash, but its asset type used to exclude it entirely.
  sqlite(db, `DELETE FROM asset_visual WHERE asset_id!='${ORIGINAL}';
              UPDATE assets SET asset_type='raw' WHERE asset_id='${ORIGINAL}';`);
  const before = snapshot();
  try {
    await w.getByTestId("reference-file").setInputFiles(source);
    await expect(w.getByTestId("gallery-title")).toHaveText("Matches", { timeout: 50_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toHaveAttribute("data-asset-id", ORIGINAL);
    await back().click();
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
    expect(snapshot()).toBe(before);
  } finally {
    sqlite(db, `UPDATE assets SET asset_type='image' WHERE asset_id='${ORIGINAL}';`);
  }
});

test("a catalog without an index explains why it has no matches and does not import the reference", async () => {
  // Only the private catalog in this test is emptied of its visual index.
  sqlite(db, "DELETE FROM asset_visual;");
  const before = snapshot();
  await w.getByTestId("reference-file").setInputFiles(source);
  await expect(w.getByTestId("search-error")).toContainText("There are no photos to compare with yet", { timeout: 50_000 });
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  expect(snapshot()).toBe(before);
});
