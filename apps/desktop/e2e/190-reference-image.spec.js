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
const modal = () => w.getByTestId("reference-dialog");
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
  await expect(modal().getByRole("alert")).toHaveCount(0);
  await expect(w.getByTestId("gallery-title")).toHaveText("Matches", { timeout: 50_000 });
  await expect.poll(() => w.getByTestId("reference-thumbnail").locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(async () => galleryCards(w).evaluateAll((cards) =>
    cards.slice(0, 2).map((card) => card.dataset.assetId).sort())).toEqual([ORIGINAL, COPY].sort());
}

// Supply the browser's default paste action without consulting the host
// clipboard. If the dialog swallows the shortcut, the paste will not fire.
async function paste(copiedFile = null) {
  await w.evaluate((data) => {
    window.addEventListener("keydown", function onPasteShortcut(event) {
      if (event.key.toLowerCase() !== "v") return;
      window.removeEventListener("keydown", onPasteShortcut);
      const prevented = event.defaultPrevented;
      event.preventDefault();
      if (prevented) return;
      const dt = new DataTransfer();
      if (data) dt.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "copied.jpg", { type: "image/jpeg" }));
      event.target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
    });
  }, copiedFile);
  await w.keyboard.press("ControlOrMeta+v");
}

test("a rotated drop matches both exports, can be narrowed and returns to the prior search", async () => {
  test.setTimeout(90_000);
  const before = snapshot();
  const original = fs.readFileSync(source);
  // Search has a single pill, with both buttons outside the typing area.
  await expect(query()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const overlap = await query().evaluate((input) => {
    const area = input.getBoundingClientRect();
    const textStart = area.left + parseFloat(getComputedStyle(input).paddingLeft);
    const button = input.parentNode.querySelector('[data-testid="reference-open"]');
    return button.getBoundingClientRect().right - textStart;
  });
  expect(overlap).toBeLessThanOrEqual(0);
  await query().fill("001-red");
  await expect(galleryCards(w)).toHaveCount(1);
  await w.getByTestId("reference-open").click();
  await expect(modal()).toBeVisible();
  const rotated = await sharp(original).rotate(90).jpeg().toBuffer();
  const transfer = await w.evaluateHandle((data) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], "outside.jpg", { type: "image/jpeg" }));
    return dt;
  }, rotated.toString("base64"));
  await modal().dispatchEvent("dragover", { dataTransfer: transfer });
  if (process.env.AF_REF_SHOTS) await w.screenshot({ path: path.join(process.env.AF_REF_SHOTS, "reference-drop.png") });
  await modal().dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  await matches();
  await expect(query()).toHaveValue("");
  await query().fill("B0016108-copy");
  await expect(galleryCards(w)).toHaveCount(1);
  await expect(galleryCards(w).first()).toHaveAttribute("data-asset-id", COPY);
  await query().clear();
  await matches();
  await back().click();
  await expect(query()).toHaveValue("001-red");
  await expect(galleryCards(w)).toHaveCount(1);
  await expect(w.getByTestId("reference-thumbnail")).toHaveCount(0);
  expect(snapshot()).toBe(before);
  expect(fs.readFileSync(source).equals(original)).toBe(true);
});

test("an explicit paste uses the clipboard image and a file can replace it", async () => {
  test.setTimeout(120_000);
  await query().clear();
  await expect(galleryCards(w).nth(3)).toBeVisible();
  const before = snapshot();
  await ctx.app.evaluate(({ clipboard, nativeImage }, file) => {
    clipboard.readImage = () => nativeImage.createFromPath(file);
  }, source);
  await w.getByTestId("reference-open").click();
  await paste();
  await matches();
  if (process.env.AF_REF_SHOTS) await w.screenshot({ path: path.join(process.env.AF_REF_SHOTS, "reference-results.png") });
  await w.getByTestId("reference-thumbnail").click();
  await w.getByTestId("reference-file").setInputFiles(source);
  await expect(modal()).toHaveCount(0, { timeout: 50_000 });
  await matches();
  await back().click();
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  expect(snapshot()).toBe(before);
});

test("a copied file takes precedence over an empty native bitmap", async () => {
  const before = snapshot();
  await ctx.app.evaluate(({ clipboard, nativeImage }) => { clipboard.readImage = () => nativeImage.createEmpty(); });
  await w.getByTestId("reference-open").click();
  await paste(fs.readFileSync(source).toString("base64"));
  await matches();
  await back().click();
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  expect(snapshot()).toBe(before);
});

test("empty clipboard, corrupt input and Escape leave the gallery unchanged", async () => {
  test.setTimeout(60_000);
  const before = snapshot();
  await ctx.app.evaluate(({ clipboard, nativeImage }) => { clipboard.readImage = () => nativeImage.createEmpty(); });
  await w.getByTestId("reference-open").click();
  await modal().getByRole("button", { name: /Paste image/ }).click();
  await expect(modal().getByRole("alert")).toContainText("Copy an image");
  await w.getByTestId("reference-file").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("bad") });
  await expect(modal().getByRole("alert")).toContainText("JPEG or PNG", { timeout: 15_000 });
  // After a failed comparison, focus must stay in the dialog so a
  // keyboard paste retries there, never in the gallery behind it.
  await paste();
  await expect(modal().getByRole("alert")).toContainText("Copy an image");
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
  await expect(modal()).toContainText("Finding similar photos");
  await w.keyboard.press("Escape");
  await expect(modal()).toHaveCount(0);
  await w.evaluate(() => window.finishReferenceRead());
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  expect(snapshot()).toBe(before);
});

test("a library with only standalone RAW previews indexed can return matches", async () => {
  // Isolate the already generated photo preview. RAW indexing produces the
  // same preview and hash, but its asset type used to exclude it entirely.
  sqlite(db, `DELETE FROM asset_visual WHERE asset_id!='${ORIGINAL}';
              UPDATE assets SET asset_type='raw' WHERE asset_id='${ORIGINAL}';`);
  const before = snapshot();
  try {
    await w.getByTestId("reference-open").click();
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
  await w.getByTestId("reference-open").click();
  await w.getByTestId("reference-file").setInputFiles(source);
  await expect(modal().getByRole("alert")).toContainText("No indexed photos", { timeout: 50_000 });
  await modal().getByRole("button", { name: "Cancel" }).click();
  await expect(modal()).toHaveCount(0);
  await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
  expect(snapshot()).toBe(before);
});
