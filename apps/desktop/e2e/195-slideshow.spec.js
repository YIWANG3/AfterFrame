// Slides follow the gallery order, even when the selection was made
// backwards. Pausing, paging and exiting keep the photo under the user's keys.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, atCiWindow } = require("./helpers/app");
const { clickLightboxControl, lightbox } = require("./helpers/lightbox");
const { sqlite } = require("./helpers/sqlite");

const title = (w) => lightbox(w).locator("[data-lightbox-title]");
const strip = (w) => lightbox(w).locator(".lightbox-filmstrip button");
const action = (w, name) => lightbox(w).getByRole("group", { name: "Slideshow", includeHidden: true })
  .getByRole("button", { name, exact: true, includeHidden: true });
const cardName = async (card) => path.basename(await card.getAttribute("data-image-path"));
async function fromMenu(w, card) {
  await card.click({ button: "right" });
  await w.getByTestId("gallery-context-menu").getByText("Play slideshow", { exact: true }).click();
}

test("play stays at the top right with room for Stop, the filename and Details", async () => {
  const ctx = await launchApp({ testName: "slideshow-header" });
  const { app, window: w, userDataDir } = ctx;
  try {
    await atCiWindow(ctx, async () => {
      // A maximized Inspector leaves the least room beside Details.
      const handle = w.locator('.pane-resize-handle[data-value^="-"]');
      await expect(handle).toBeVisible();
      const edge = await handle.boundingBox();
      await w.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
      await w.mouse.down();
      await w.mouse.move(edge.x - 150, edge.y + edge.height / 2, { steps: 5 });
      await w.mouse.up();
      await expect(handle).toHaveAttribute("data-value", "-420");
      await w.evaluate(() => window.mediaWorkspace.setUiScale(1.25));
      await w.waitForFunction(() => innerWidth < 830);
      await galleryCards(w).and(w.locator('[data-asset-type="image"]')).first().dblclick();
      await clickLightboxControl(w, w.getByTestId("lightbox-info-toggle"));
      const pane = w.getByTestId("lightbox-info");
      await expect(pane).toBeVisible();
      const play = action(w, "Play slideshow");
      const start = await play.boundingBox();
      const close = await lightbox(w).locator("[data-lightbox-dismiss]").boundingBox();
      expect(start.y + start.height / 2).toBeCloseTo(close.y + close.height / 2, 0);
      expect(start.x + start.width).toBeLessThan(close.x);
      expect(close.x + close.width).toBeLessThan((await pane.boundingBox()).x);

      await clickLightboxControl(w, play);
      const pause = action(w, "Pause");
      await expect(pause).toBeVisible();
      expect(await pause.boundingBox()).toEqual(start);
      const name = await title(w).boundingBox();
      const stop = await action(w, "End slideshow").boundingBox();
      expect(name.width).toBeGreaterThan(80);
      expect(name.y).toBeGreaterThanOrEqual(stop.y + stop.height);
      expect(name.x + name.width).toBeLessThan((await pane.boundingBox()).x);
      const position = await lightbox(w).locator("[data-lightbox-position]").boundingBox();
      expect(position.y).toBeGreaterThanOrEqual(name.y + name.height);
      await w.mouse.click(start.x + start.width / 2, start.y + start.height / 2);
      await expect(action(w, "Resume")).toBeVisible();
      await clickLightboxControl(w, action(w, "End slideshow"));
      await expect(lightbox(w)).toHaveCount(0);
    });
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a noncontiguous selection plays in order, pauses, ends and replays", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "slideshow-selection" });
  try {
    const photos = galleryCards(w).and(w.locator('[data-asset-type="image"]'));
    const a = photos.first(), b = photos.nth(2);
    await b.click();
    await a.click({ modifiers: ["ControlOrMeta"] });
    await expect(b).toHaveAttribute("data-selected", "true");
    const first = await cardName(a), last = await cardName(b);
    await fromMenu(w, b);
    await expect(title(w)).toHaveText(first);
    await expect(strip(w)).toHaveCount(2);
    await expect(action(w, "Pause")).toHaveCount(1);
    await w.keyboard.press("Space");
    await expect(action(w, "Resume")).toHaveCount(1);
    await w.keyboard.press("ArrowRight");
    await expect(title(w)).toHaveText(last);
    await w.keyboard.press("ArrowLeft");
    await expect(title(w)).toHaveText(first);
    await w.waitForTimeout(4400); // past the automatic advance deadline
    await expect(title(w)).toHaveText(first);
    await clickLightboxControl(w, action(w, "Resume"));
    await expect(title(w)).toHaveText(last, { timeout: 10_000 });
    await expect(action(w, "Replay")).toHaveCount(1, { timeout: 10_000 });
    await clickLightboxControl(w, strip(w).last());
    await expect(action(w, "Replay")).toHaveCount(1);
    await w.keyboard.press("ControlOrMeta+p");
    await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "true");
    await w.keyboard.press("Space");
    await w.keyboard.press("Escape");
    await expect(action(w, "Replay")).toHaveCount(1);
    await expect(title(w)).toHaveText(last);
    await w.keyboard.press("Space");
    await expect(title(w)).toHaveText(first);
    await expect(action(w, "Pause")).toHaveCount(1);
    await w.keyboard.press("ArrowRight");
    await expect(title(w)).toHaveText(last);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await expect(b).toHaveAttribute("data-selected", "true");
    await expect(a).toHaveAttribute("data-selected", "false");
    await w.keyboard.press("Space");
    await expect(title(w)).toHaveText(last);
    await expect(action(w, "Play slideshow")).toHaveCount(1);
    await w.keyboard.press("Space");
    await expect(lightbox(w)).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

function collection(dir) {
  sqlite(path.join(dir, "catalog.sqlite3"), `
    INSERT INTO collections (collection_id, name, kind) VALUES ('show195', 'Evening', 'manual');
    INSERT INTO collection_items (collection_id, asset_id)
      SELECT 'show195', asset_id FROM assets WHERE stem IN ('001-red', '002-orange', '004-green') OR asset_type='video';
  `);
}

test("starting in the lightbox stays inside the collection, skips video and stops on the shown photo", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "slideshow-folder", prepareCatalog: collection });
  try {
    await w.locator('[data-collection-id="show195"]').click();
    await expect(galleryCards(w)).toHaveCount(4);
    const photos = galleryCards(w).and(w.locator('[data-asset-type="image"]'));
    const middle = await cardName(photos.nth(1));
    const last = await cardName(photos.last());
    await photos.nth(1).dblclick();
    await expect(strip(w)).toHaveCount(4);
    const preview = await lightbox(w).locator('[data-lightbox-layer="preview"]').elementHandle();
    await clickLightboxControl(w, action(w, "Play slideshow"));
    await expect(strip(w)).toHaveCount(3);
    expect(await preview.evaluate((el) => el.isConnected)).toBe(true);
    await expect(title(w)).toHaveText(middle);
    await w.keyboard.press("ControlOrMeta+p");
    await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "true");
    await w.keyboard.press("Escape");
    await expect(action(w, "Resume")).toHaveCount(1);
    await clickLightboxControl(w, action(w, "Resume"));
    await clickLightboxControl(w, action(w, "Pause"));
    await clickLightboxControl(w, strip(w).last());
    await expect(title(w)).toHaveText(last);
    await w.keyboard.press("ArrowRight");
    await expect(title(w)).toHaveText(last);
    await clickLightboxControl(w, action(w, "End slideshow"));
    await expect(lightbox(w)).toHaveCount(0);
    await expect(photos.last()).toHaveAttribute("data-selected", "true");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a filtered slideshow pauses for typing in Details and cancels the next advance on exit", async () => {
  const { app, window: w, userDataDir } = await launchApp({
    testName: "slideshow-focus",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"),
        "UPDATE assets SET app_rating = CASE WHEN stem IN ('001-red','002-orange') THEN 5 ELSE 0 END");
    },
  });
  try {
    await w.getByRole("button", { name: /^Rated\s*2$/ }).click();
    await expect(galleryCards(w)).toHaveCount(2);
    const first = galleryCards(w).first();
    await fromMenu(w, first);
    await expect(action(w, "Pause")).toHaveCount(1);
    await expect(strip(w)).toHaveCount(2);
    await w.keyboard.press("i");
    const info = w.getByTestId("lightbox-info");
    await info.getByTestId("tag-add").click();
    const input = info.getByTestId("tag-add-input");
    await input.pressSequentially("blue sky");
    await expect(input).toHaveValue("blue sky");
    await expect(action(w, "Resume")).toHaveCount(1);
    await input.press("Enter");
    await expect(info.locator('[data-tag="blue sky"]')).toBeVisible();
    await clickLightboxControl(w, action(w, "Resume"));
    await expect(action(w, "Pause")).toHaveCount(1);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await w.waitForTimeout(4400);
    await expect(first).toHaveAttribute("data-selected", "true");
  } finally {
    await closeApp(app, userDataDir);
  }
});

function offlineCollection(dir, corrupt) {
  collection(dir);
  const db = path.join(dir, "catalog.sqlite3");
  // Keep the orange preview, remove the other two from the private
  // catalog or leave them in place with undecodable bytes.
  const paths = sqlite(db, "SELECT relative_path FROM preview_entries JOIN assets USING(asset_id) WHERE stem IN ('001-red','004-green')");
  for (const relative of paths.split(/\r?\n/)) {
    const file = path.resolve(dir, relative);
    expect(file.startsWith(dir + path.sep)).toBe(true);
    if (corrupt) fs.writeFileSync(file, "invalid JPEG");
    else fs.unlinkSync(file);
  }
  sqlite(db, `
    UPDATE assets SET created_at = CASE WHEN stem='002-orange' THEN '2026-10-01' ELSE '2026-09-01' END
      WHERE stem IN ('001-red','002-orange','004-green');
    UPDATE assets SET exists_on_disk=0, canonical_path=canonical_path || '.missing'
      WHERE stem IN ('001-red','002-orange','004-green');
    UPDATE asset_files SET path=path || '.missing'
      WHERE asset_id IN (SELECT asset_id FROM assets WHERE exists_on_disk=0);
    UPDATE image_lookup_registry SET image_path=image_path || '.missing'
      WHERE image_asset_id IN (SELECT asset_id FROM assets WHERE exists_on_disk=0);
  `);
  if (!corrupt) sqlite(db, "DELETE FROM preview_entries WHERE asset_id IN (SELECT asset_id FROM assets WHERE stem IN ('001-red','004-green'))");
}

test("offline photos with previews remain playable and a fully unavailable selection stops", async () => {
  const { app, window: w, userDataDir } = await launchApp({
    testName: "slideshow-offline",
    prepareCatalog: (dir) => offlineCollection(dir, false),
  });
  try {
    await w.locator('[data-collection-id="show195"]').click();
    await expect(galleryCards(w)).toHaveCount(4);
    const card = (stem) => galleryCards(w).and(w.locator(`[data-image-path*="${stem}"]`));
    await expect(card("002-orange")).toHaveAttribute("data-image-path", /\.missing$/);
    await expect(card("001-red")).toContainText("Missing");
    await fromMenu(w, card("002-orange"));
    await expect(w.getByText("Skipped unavailable photos")).toBeVisible();
    await expect(strip(w)).toHaveCount(1);
    await expect(lightbox(w).locator('[data-lightbox-layer="preview"]')).toBeVisible();
    await expect(title(w)).toHaveText(/002-orange/);
    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveCount(0);
    await card("001-red").click();
    await card("004-green").click({ modifiers: ["ControlOrMeta"] });
    await fromMenu(w, card("001-red"));
    await expect(w.getByText("No photos available for this slideshow")).toBeVisible();
    await expect(lightbox(w)).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a failed last preview leaves Replay on the last usable photo", async () => {
  const { app, window: w, userDataDir } = await launchApp({
    testName: "slideshow-broken-last",
    prepareCatalog: (dir) => offlineCollection(dir, true),
  });
  try {
    await w.locator('[data-collection-id="show195"]').click();
    await expect(galleryCards(w)).toHaveCount(4);
    const orange = galleryCards(w).and(w.locator('[data-image-path*="002-orange"]'));
    const red = galleryCards(w).and(w.locator('[data-image-path*="001-red"]'));
    await orange.click();
    await red.click({ modifiers: ["ControlOrMeta"] });
    await fromMenu(w, orange);
    await expect(title(w)).toHaveText(/002-orange/);
    await expect(strip(w)).toHaveCount(2);
    await w.keyboard.press("ArrowRight");
    await expect(w.getByText("Skipped unavailable photos")).toBeVisible();
    await expect(strip(w)).toHaveCount(1);
    await expect(action(w, "Replay")).toHaveCount(1);
    await expect(title(w)).toHaveText(/002-orange/);
    await expect(lightbox(w).locator('[data-lightbox-layer="preview"]')).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a selection of unreadable previews ends after each source fails", async () => {
  const { app, window: w, userDataDir } = await launchApp({
    testName: "slideshow-broken",
    prepareCatalog: (dir) => offlineCollection(dir, true),
  });
  try {
    await w.locator('[data-collection-id="show195"]').click();
    await expect(galleryCards(w)).toHaveCount(4);
    const red = galleryCards(w).and(w.locator('[data-image-path*="001-red"]'));
    const green = galleryCards(w).and(w.locator('[data-image-path*="004-green"]'));
    await red.click();
    await green.click({ modifiers: ["ControlOrMeta"] });
    await fromMenu(w, green);
    await expect(w.getByText("No photos available for this slideshow")).toBeVisible();
    await expect(lightbox(w)).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});
