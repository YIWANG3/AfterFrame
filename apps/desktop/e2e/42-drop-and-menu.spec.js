// The native application menu and the two file-handoff paths that no spec
// had driven (coverage report B3/B9): every menu item's click handler in
// main.js was dead (13-i18n only reads labels), and so were the drop
// affordance, queueExternalImport / flushExternalImports (macOS open-file,
// i.e. files dropped on the Dock icon) and the renderer's external-import
// listener. Menu items are clicked in the main process through Electron's
// Menu API — the same handlers the real menu runs.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { hasFileClipboard, comparablePath, readClipboardFiles, clearClipboard } = require("./helpers/clipboard");
const { TINY_JPEG } = require("./helpers/images");

let ctx;
const cards = () => galleryCards(ctx.window);

async function clickMenu(menuLabel, itemLabel) {
  const found = await ctx.app.evaluate(({ Menu, BrowserWindow }, labels) => {
    const top = Menu.getApplicationMenu()?.items.find((i) => i.label === labels.menuLabel);
    const item = top?.submenu?.items.find((i) => i.label === labels.itemLabel);
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  }, { menuLabel, itemLabel });
  expect(found, `${menuLabel} › ${itemLabel} should exist in the application menu`).toBe(true);
}

const bridge = (fn) => ctx.window.evaluate(fn);

const copiedToast = () => ctx.window.locator("[data-testid='toast-card']").filter({ hasText: /^Copied \d+ photos?/ });

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "drop-menu" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("AfterFrame › Settings… opens the settings overlay", async () => {
  await clickMenu("AfterFrame", "Settings…");
  await expect(ctx.window.getByText("Appearance")).toBeVisible({ timeout: 5_000 });
  // Settings owns the keyboard once it has taken focus; send Escape to it,
  // not to whatever held focus a frame earlier.
  await ctx.window.waitForFunction(() => document.querySelector("[data-settings-overlay]")?.contains(document.activeElement));
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByText("Appearance")).toHaveCount(0);
});

test("Edit › Select All, Copy Name, Copy File Path, Delete act on the gallery selection", async () => {
  const first = cards().first();
  const firstName = path.basename(await first.getAttribute("data-image-path"));
  await first.click();
  await clickMenu("Edit", "Select All");
  await expect(ctx.window.locator("[data-gallery-item='true'][data-selected='true']")).toHaveCount(await cards().count());

  await first.click(); // back to a single selection
  await clickMenu("Edit", "Copy Name");
  await expect.poll(() => ctx.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(firstName);
  await clickMenu("Edit", "Copy File Path");
  await expect.poll(() => ctx.app.evaluate(({ clipboard }) => clipboard.readText())).toMatch(new RegExp(`[\\\\/]${firstName.replace(".", "\\.")}$`));

  await clickMenu("Edit", "Delete");
  await expect(ctx.window.getByText("Remove from catalog")).toBeVisible({ timeout: 5_000 });
  await ctx.window.locator("[data-top-layer]").getByRole("button", { name: "Cancel" }).click();
  await expect(ctx.window.getByText("Remove from catalog")).toHaveCount(0);
});

// This writes the real system clipboard (the one Finder / Explorer read), so
// it ends by clearing it. Read back through helpers/clipboard: macOS and Windows.
test("Edit › Copy and ⌘C put the selected photos on the clipboard as files, like Finder", async () => {
  test.skip(!hasFileClipboard, "the file clipboard is read back through the macOS pasteboard or Windows' FileDropList");
  const first = cards().nth(0);
  const second = cards().nth(1);
  const paths = [await first.getAttribute("data-image-path"), await second.getAttribute("data-image-path")].map(comparablePath);
  await first.click();
  await second.click({ modifiers: ["Shift"] });
  await expect(ctx.window.locator("[data-gallery-item='true'][data-selected='true']")).toHaveCount(2);

  await clickMenu("Edit", "Copy");
  await expect(ctx.window.getByText("Copied 2 photos", { exact: true })).toBeVisible({ timeout: 5_000 });
  // The pasteboard is written and read back through separate processes; a
  // read right behind the toast once saw one file of two on the CI Mac.
  await expect.poll(() => readClipboardFiles().sort()).toEqual([...paths].sort());
  await expect(copiedToast()).toHaveCount(0, { timeout: 5_000 });

  // ⌘C in the grid is the renderer's (then prevented, so the menu's
  // accelerator cannot copy a second time): one toast, one file. The toast
  // is counted before the clipboard is read: the toast lives 2 s, and the
  // read-back spawns a process (on a slow Windows box, longer than that).
  await first.click();
  await ctx.window.keyboard.press("ControlOrMeta+c");
  await expect(ctx.window.getByText("Copied 1 photo", { exact: true })).toBeVisible({ timeout: 5_000 });
  await expect(copiedToast()).toHaveCount(1);
  await expect.poll(() => readClipboardFiles()).toEqual([paths[0]]);
  await expect(copiedToast()).toHaveCount(0, { timeout: 5_000 });

  clearClipboard();
  expect(readClipboardFiles()).toEqual([]);
});

test("⌘C in a text field still copies the text, not the selected photos", async () => {
  const all = await cards().count();
  await cards().nth(0).click();
  const search = ctx.window.getByPlaceholder("Search");
  await search.fill("copy me");
  await search.selectText();
  await ctx.window.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => ctx.app.evaluate(({ clipboard }) => clipboard.readText())).toBe("copy me");
  await expect(copiedToast()).toHaveCount(0);
  // The menu item, with the field focused, copies its selection too.
  await ctx.app.evaluate(({ clipboard }) => clipboard.writeText("something else"));
  await clickMenu("Edit", "Copy");
  await expect.poll(() => ctx.app.evaluate(({ clipboard }) => clipboard.readText())).toBe("copy me");
  await expect(copiedToast()).toHaveCount(0);
  // "copy me" matches nothing. Clearing it fetches the gallery again, and the
  // next test counts the cards: wait for them all to be back (CI read 0 there
  // and then got 14 from Refresh, 2026-12-01).
  await search.fill("");
  await expect(cards()).toHaveCount(all);
  await ctx.window.keyboard.press("Escape");
  await ctx.app.evaluate(({ clipboard }) => clipboard.clear());
});

test("View › Toggle Theme flips the applied theme; Refresh reloads the gallery", async () => {
  const before = await bridge(() => document.documentElement.dataset.theme);
  await clickMenu("View", "Toggle Theme");
  await expect.poll(() => bridge(() => document.documentElement.dataset.theme)).not.toBe(before);
  await clickMenu("View", "Toggle Theme");
  await expect.poll(() => bridge(() => document.documentElement.dataset.theme)).toBe(before);
  const count = await cards().count();
  await clickMenu("View", "Refresh");
  await expect(cards()).toHaveCount(count);
});

test("File › Generate Previews and Run Enrichment start their jobs; Verify Files reports", async () => {
  test.setTimeout(90_000);
  await clickMenu("File", "Generate Previews");
  await expect.poll(() => bridge(() => window.mediaWorkspace.getPreviewStatus().then((s) => s.jobId)), { timeout: 10_000 }).toBeTruthy();
  await expect.poll(() => bridge(() => window.mediaWorkspace.getPreviewStatus().then((s) => s.status)), { timeout: 60_000 }).toBe("succeeded");

  await clickMenu("File", "Run Enrichment");
  await expect.poll(() => bridge(() => window.mediaWorkspace.getEnrichmentStatus().then((s) => s.jobId)), { timeout: 10_000 }).toBeTruthy();
  await expect.poll(() => bridge(() => window.mediaWorkspace.getEnrichmentStatus().then((s) => s.status)), { timeout: 60_000 }).toBe("succeeded");

  await clickMenu("File", "Verify Files");
  await expect(ctx.window.getByText("All files present")).toBeVisible({ timeout: 15_000 });
});

test("dragging files over the gallery shows the drop affordance and leaving hides it", async () => {
  const zone = ctx.window.getByTestId("gallery-drop-zone");
  const dt = await ctx.window.evaluateHandle(() => {
    const t = new DataTransfer();
    t.items.add(new File(["x"], "drop.jpg", { type: "image/jpeg" }));
    return t;
  });
  await zone.dispatchEvent("dragover", { dataTransfer: dt });
  await expect(ctx.window.getByText("Drop to import")).toBeVisible();
  // The desktop imports a dropped folder (the web shell says photos only).
  await expect(ctx.window.getByText("Files and folders will be added to the catalog")).toBeVisible();
  await zone.dispatchEvent("dragleave", { dataTransfer: dt, relatedTarget: null });
  await expect(ctx.window.getByText("Drop to import")).toHaveCount(0);
  // A synthetic File has no on-disk path, so the drop resolves nothing to
  // import — and must not crash or leave the affordance behind.
  await zone.dispatchEvent("dragover", { dataTransfer: dt });
  await zone.dispatchEvent("drop", { dataTransfer: dt });
  await expect(ctx.window.getByText("Drop to import")).toHaveCount(0);
});

// What Blink does with a file drop the page didn't take: a new tab per file,
// or the file in place of the page.
test("a file the page didn't take opens no window and doesn't replace the app", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-straydrop-"));
  const file = path.join(dir, "stray.jpg");
  fs.writeFileSync(file, TINY_JPEG);
  try {
    const url = require("node:url").pathToFileURL(file).href;
    await ctx.window.evaluate((href) => { window.open(href, "_blank"); }, url);
    await ctx.window.waitForTimeout(500);
    expect(await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    // The navigation is asked for the way Electron does, not started: one the
    // app cancels leaves Playwright waiting for it to finish.
    const navigation = await ctx.app.evaluate(({ BrowserWindow }, href) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const stopped = (target) => {
        let prevented = false;
        contents.emit("will-navigate", { preventDefault() { prevented = true; } }, target);
        return prevented;
      };
      return { toFile: stopped(href), reload: stopped(contents.getURL()) };
    }, url);
    expect(navigation).toEqual({ toFile: true, reload: false });
    await expect(cards().first()).toBeVisible();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("files handed over by macOS open-file are batched and imported", async () => {
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-openfile-"));
  const files = ["dock_a.jpg", "dock_b.jpg"].map((name) => path.join(dir, name));
  for (const file of files) fs.writeFileSync(file, TINY_JPEG);
  try {
    const before = (await bridge(() => window.mediaWorkspace.getSummary())).browse_assets;
    // Two open-file events inside the 50 ms batching window → one import.
    await ctx.app.evaluate(({ app }, paths) => {
      for (const p of paths) app.emit("open-file", { preventDefault() {} }, p);
    }, files);
    // The gallery windows its cards (a small CI viewport renders fewer than
    // the catalog holds), so verify through the catalog and the sidebar badge.
    await expect(ctx.window.getByRole("button", { name: `All Assets ${before + 2}` })).toBeVisible({ timeout: 30_000 });
    const names = await bridge(async () => (await window.mediaWorkspace.browseImages({ status: "all", limit: 100 })).map((r) => r.image_path.split(/[\\/]/).pop()));
    expect(names).toEqual(expect.arrayContaining(["dock_a.jpg", "dock_b.jpg"]));
    await expect(ctx.window.locator(`[data-gallery-item='true'][data-image-path$="dock_a.jpg"]`)).toBeVisible({ timeout: 10_000 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A launch with files (a dock drop that starts the app; on Windows the files
// it was opened with) hands them over before there is a window. They were
// lost twice over: the flush on did-finish-load gave up because isLoading()
// is still true there, and the page imported before its catalog had loaded.
// Replaces the window, so it runs last; macOS only, where the app outlives
// its last window.
test("files handed over before the window exists are imported once it has loaded", async () => {
  test.skip(process.platform !== "darwin", "needs the app to outlive its window");
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-launchfile-"));
  const file = path.join(dir, "launch_file.jpg");
  fs.writeFileSync(file, TINY_JPEG);
  try {
    const before = (await bridge(() => window.mediaWorkspace.getSummary())).browse_assets;
    const reopened = ctx.app.waitForEvent("window");
    await ctx.app.evaluate(({ app, BrowserWindow }, p) => {
      BrowserWindow.getAllWindows()[0].destroy();
      app.emit("open-file", { preventDefault() {} }, p);
      // After the 50 ms batch has found no window, as on a cold launch.
      setTimeout(() => app.emit("activate"), 150);
    }, file);
    ctx.window = await reopened;
    await expect(ctx.window.getByRole("button", { name: `All Assets ${before + 1}` })).toBeVisible({ timeout: 30_000 });
    const names = await bridge(async () => (await window.mediaWorkspace.browseImages({ status: "all", limit: 100 })).map((r) => r.image_path.split(/[\\/]/).pop()));
    expect(names).toContain("launch_file.jpg");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
