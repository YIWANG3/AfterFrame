// Reveal in Finder (⌘↩, the right-click menu) on several photos selects every
// one of them (#503), not just the one under the pointer.
//
// What Finder then selects can't be read back from here, so the app writes
// what it would reveal to AFTERFRAME_REVEAL_LOG and opens no window
// (electron/revealFiles.js): the paths the renderer sent, and what main does
// with them — on macOS one Finder call selecting them all (the file-drag
// addon's reveal) and for one photo showItemInFolder as before; on Windows
// one Explorer call per folder with that folder's files
// (electron/revealWindows.js), for one photo too, since Windows 11's Explorer
// drops showItemInFolder's selection the first time it opens a folder. The
// file viewers' side was checked outside the specs: by hand in Finder, and on
// a Windows runner's desktop by reading back every Explorer window's
// selection; a window per folder, exactly those files selected in each.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const REVEAL = process.platform === "win32" ? "Show in File Explorer" : "Reveal in Finder";
const FILE_VIEWER = process.platform === "win32" ? "File Explorer" : "Finder";

let ctx;
let logDir;
let logFile;
const cards = () => galleryCards(ctx.window);
const selected = () => ctx.window.locator("[data-gallery-item='true'][data-selected='true']");
// The question in front of the app. A job's card in the corner may still be there, with a Cancel of its own.
const question = () => ctx.window.locator("[data-layer='confirm']");
const pathOf = (card) => card.getAttribute("data-image-path");
const sorted = (list) => [...list].sort();

function reveals() {
  try {
    return fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

// Does `act`, and returns the one reveal it made.
async function revealBy(act) {
  const before = reveals().length;
  await act();
  await expect.poll(() => reveals().length).toBe(before + 1);
  return reveals()[before];
}

// The files by folder: [{ folder, files }], each sorted.
function byFolder(files) {
  const { dirname } = process.platform === "win32" ? path.win32 : path.posix;
  const groups = new Map();
  for (const file of files) groups.set(dirname(file), [...(groups.get(dirname(file)) || []), file]);
  return [...groups].map(([folder, list]) => ({ folder, files: sorted(list) })).sort((a, b) => a.folder.localeCompare(b.folder));
}

// Every one of `files` reached main, which selects them all: on macOS in one
// Finder call, on Windows in one Explorer call per folder.
function expectEvery(reveal, files) {
  expect(sorted(reveal.requested)).toEqual(sorted(files));
  expect(sorted(reveal.files)).toEqual(sorted(files));
  expect(reveal.showItemInFolder).toBeUndefined();
  if (process.platform === "darwin") {
    expect(sorted(reveal.finder)).toEqual(sorted(files));
  } else {
    const groups = reveal.explorer.map(({ folder, files: list }) => ({ folder, files: sorted(list) }));
    expect(groups.sort((a, b) => a.folder.localeCompare(b.folder))).toEqual(byFolder(files));
  }
}

// One photo: on macOS showItemInFolder on it, the way it always went; on
// Windows the Explorer call with it alone, which checks the window shows it
// selected.
function expectOne(reveal, file) {
  const done = process.platform === "win32"
    ? { explorer: [{ folder: path.win32.dirname(file), files: [file] }] }
    : { showItemInFolder: [file] };
  expect(reveal).toEqual({ requested: [file], files: [file], ...done });
}

async function revealFromMenu(card) {
  await card.click({ button: "right" });
  await ctx.window.getByText(REVEAL, { exact: true }).click();
}

test.beforeAll(async () => {
  logDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-reveal-"));
  logFile = path.join(logDir, "reveal.jsonl");
  ctx = await launchApp({ testName: "reveal-several", env: { AFTERFRAME_REVEAL_LOG: logFile } });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (logDir) fs.rmSync(logDir, { recursive: true, force: true });
});

test("one photo: ⌘↩ and the right-click menu reveal just it", async () => {
  const card = cards().nth(0);
  const file = await pathOf(card);
  await card.click();
  await expect(selected()).toHaveCount(1);
  expectOne(await revealBy(() => ctx.window.keyboard.press("ControlOrMeta+Enter")), file);
  expectOne(await revealBy(() => revealFromMenu(card)), file);
});

test("several photos: ⌘↩ and the right-click menu reveal every one", async () => {
  await cards().nth(0).click();
  await cards().nth(2).click({ modifiers: ["Shift"] });
  await expect(selected()).toHaveCount(3);
  const files = await selected().evaluateAll((els) => els.map((el) => el.getAttribute("data-image-path")));

  expectEvery(await revealBy(() => ctx.window.keyboard.press("ControlOrMeta+Enter")), files);
  // On one of them: the whole selection.
  expectEvery(await revealBy(() => revealFromMenu(cards().nth(1))), files);
  // On a photo outside it: that photo alone.
  const other = cards().nth(5);
  expectOne(await revealBy(() => revealFromMenu(other)), await pathOf(other));
});

test("the whole library, from a few folders: every photo, no question", async () => {
  await cards().nth(0).click();
  await ctx.window.keyboard.press("ControlOrMeta+a");
  const count = await cards().count();
  await expect(selected()).toHaveCount(count);
  const files = await selected().evaluateAll((els) => els.map((el) => el.getAttribute("data-image-path")));
  expect(byFolder(files).length, "the fixture's photos are in more than one folder").toBeGreaterThan(1);

  expectEvery(await revealBy(() => ctx.window.keyboard.press("ControlOrMeta+Enter")), files);
  await expect(question()).toHaveCount(0);
});

test("photos from more than ten folders ask first, since each opens a window", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-reveal-folders-"));
  try {
    const dirs = [];
    for (let i = 0; i < 11; i += 1) {
      const dir = path.join(root, `shoot-${String(i).padStart(2, "0")}`);
      fs.mkdirSync(dir);
      await writeUniqueJpeg(path.join(dir, `revealmany${String(i).padStart(2, "0")}.jpg`), { width: 64, height: 48 });
      dirs.push(dir);
    }
    expect(await importAndWait(ctx.mcpPort, { image_dirs: dirs })).toMatchObject({ status: "succeeded" });

    const search = ctx.window.getByPlaceholder("Search");
    await search.fill("revealmany");
    await expect(cards()).toHaveCount(11, { timeout: 15_000 });
    await cards().nth(0).click();
    await ctx.window.keyboard.press("ControlOrMeta+a");
    await expect(selected()).toHaveCount(11);
    const files = await selected().evaluateAll((els) => els.map((el) => el.getAttribute("data-image-path")));

    const before = reveals().length;
    const title = ctx.window.getByText(`Open 11 ${FILE_VIEWER} windows?`, { exact: true });
    await ctx.window.keyboard.press("ControlOrMeta+Enter");
    await expect(title).toBeVisible();
    await expect(ctx.window.getByText(`These photos are in 11 folders, and ${FILE_VIEWER} opens a window for each.`, { exact: true })).toBeVisible();
    await question().getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(title).toHaveCount(0);
    // Cancelled: nothing reached main.
    await ctx.window.waitForTimeout(500);
    expect(reveals().length).toBe(before);

    expectEvery(await revealBy(async () => {
      await ctx.window.keyboard.press("ControlOrMeta+Enter");
      await question().getByRole("button", { name: "Show All", exact: true }).click();
    }), files);
    expect(byFolder(files)).toHaveLength(11);

    await search.fill("");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
