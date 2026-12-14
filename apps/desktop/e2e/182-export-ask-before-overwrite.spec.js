// #615 (M1). With no export preset, Split's Export and a batch collage wrote their files
// over any of the same name without a word: an unrelated pano_split/pano_split_01.png,
// the first batch's collage_01.jpg, and through a link named like a panel, a file
// outside the folder. Now, where any of the set's names is taken, one dialog asks for
// the export: Replace (the files it counted written over in one step, never through a
// link, nor a locked file), Keep Both (the whole set under one free name) or Cancel
// (nothing written). Where none is, nothing is asked. Both of Split's routes (the main
// process's cut, and the canvas, with a margin), with and without the <stem>_split
// folder, and a batch collage twice into one folder.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, galleryCards } = require("./helpers/app");

sharp.cache(false);

const onWindows = process.platform === "win32";

// What a file is: its bytes' hash, size, inode, and the mean of its pixels.
async function facts(file) {
  const buffer = fs.readFileSync(file);
  const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 3) for (let c = 0; c < 3; c += 1) sum[c] += data[i + c];
  const n = data.length / 3;
  return {
    sha: crypto.createHash("sha256").update(buffer).digest("hex"),
    ino: fs.statSync(file).ino,
    width: info.width, height: info.height,
    mean: sum.map((s) => Math.round(s / n)),
  };
}
const isMagenta = ({ mean: [r, g, b] }) => r > 230 && g < 30 && b > 230;

// Nothing like a panel: 321 × 123 of magenta.
async function plant(file, format = "png") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 321, height: 123, channels: 3, background: "#ff00ff" } }).toFormat(format).toFile(file);
  return facts(file);
}

async function writePano(file) {
  const W = 2400;
  const H = 600;
  const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      raw[i] = Math.round((x / (W - 1)) * 255);
      raw[i + 1] = 80 + ((x >> 6) & 1) * 60;
      raw[i + 2] = Math.round((y / (H - 1)) * 255);
    }
  }
  await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toFile(file);
}

const backdoor = (w, name, ...args) => w.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const splitState = (w) => backdoor(w, "getSplitState");
const confirmDialog = (w) => w.locator('[data-layer="confirm"]');

// How many times the dialog was there, from now on.
async function countDialogs(w) {
  await w.evaluate(() => {
    window.__asked = 0;
    let open = false;
    window.__askedObserver?.disconnect();
    window.__askedObserver = new MutationObserver(() => {
      const now = !!document.querySelector('[data-layer="confirm"]');
      if (now && !open) window.__asked += 1;
      open = now;
    });
    window.__askedObserver.observe(document.body, { subtree: true, childList: true });
  });
}
const dialogsShown = (w) => w.evaluate(() => window.__asked);

// The dialog, answered: "replace", "keep" or "cancel", after `meanwhile` (what happens
// while it is open). Resolves to what it said.
async function answer(w, choice, meanwhile = null) {
  const dialog = confirmDialog(w);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  const said = (await dialog.innerText()).replace(/\s+/g, " ").trim();
  await meanwhile?.();
  if (choice === "cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  else await dialog.locator(`[data-choice='${choice}']`).click();
  await expect(dialog).toHaveCount(0);
  return said;
}

async function dismissToasts(w) {
  const dismiss = w.getByTestId("toast-card").getByRole("button", { name: "Dismiss" });
  while (await dismiss.count()) await dismiss.first().click({ timeout: 2_000 }).catch(() => {});
}

// Split's Export pressed, the dialog answered where `choice` is given, and its end awaited.
async function exportSplit(w, choice = null, meanwhile = null) {
  await dismissToasts(w);
  await w.getByTestId("split-export").click();
  const said = choice ? await answer(w, choice, meanwhile) : null;
  await expect.poll(async () => (await splitState(w)).exporting, { timeout: 60_000 }).toBe(false);
  return { said, last: await backdoor(w, "lastSplitExport") };
}

async function openSplit(w) {
  await w.getByTestId("tool-split").click();
  await expect.poll(async () => (await splitState(w)).windows, { timeout: 15_000 }).toBeTruthy();
  return splitState(w);
}

const list = (dir) => fs.readdirSync(dir).sort();
const panelNames = (count, suffix = "") => Array.from({ length: count }, (_, i) => `pano_split_0${i + 1}${suffix}.png`);

test("Split without a preset asks before writing over files of its panels' names", async () => {
  test.setTimeout(240_000);
  const ctx = await launchApp({ testName: "export-ask-split" });
  const { app, window: w, userDataDir, catalogDir } = ctx;
  try {
    await galleryCards(w).first().waitFor();
    await expect.poll(() => w.evaluate(() => localStorage.getItem("afterframe.pref.export.presets"))).toBe(null);
    const dir = path.join(fs.realpathSync.native(userDataDir), "m1");
    fs.mkdirSync(dir);
    const source = path.join(dir, "pano.png");
    await writePano(source);
    const own = path.join(dir, "pano_split");
    const unrelated = path.join(own, "pano_split_01.png");
    const planted = await plant(unrelated);
    // In the library too, a photo of its own.
    const detailOf = (file) => w.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    await w.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), unrelated);
    const before = await detailOf(unrelated);
    expect(before?.asset_id).toBeTruthy();
    await w.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), source);
    await w.evaluate((p) => window.__afterframeTest.openEditor(p), source);
    await waitForEditor(w, { preview: true });
    const s = await openSplit(w);
    expect([s.outputDir, s.subfolder, s.resolvedOutputDir]).toEqual([null, true, own]);
    await countDialogs(w);

    // Cancel: nothing written, the file as it was.
    const cancelled = await exportSplit(w, "cancel");
    expect(cancelled.said).toContain("Replace Existing Files?");
    expect(cancelled.said).toContain("“pano_split” already has a file with one of these names.");
    expect(cancelled.last).toBe(null);
    expect(await facts(unrelated)).toEqual(planted);
    expect(list(dir)).toEqual(["pano.png", "pano_split"]);
    expect(list(own)).toEqual(["pano_split_01.png"]);
    await expect(w.getByTestId("toast-card").filter({ hasText: "Exported" })).toHaveCount(0);

    // Keep Both, on the main process's route: the whole set in a folder of its own.
    const kept = await exportSplit(w, "keep");
    expect(kept.last.route).toBe("sharp");
    const second = path.join(dir, "pano_split 2");
    expect(kept.last.paths).toEqual(panelNames(s.count).map((name) => path.join(second, name)));
    expect(list(second)).toEqual(panelNames(s.count));
    expect(await facts(unrelated)).toEqual(planted);
    expect(list(own)).toEqual(["pano_split_01.png"]);

    // Replace, on the same route: the unrelated file is panel 1 now, in the library too.
    // A file that comes at the last panel's name while the dialog is open was not counted,
    // and is not written over: that panel takes " 2" beside it.
    const lastName = panelNames(s.count).at(-1);
    const latecomer = path.join(own, lastName);
    let late;
    const replaced = await exportSplit(w, "replace", async () => { late = await plant(latecomer); });
    expect(replaced.said).toContain("“pano_split” already has a file with one of these names.");
    expect(replaced.last.route).toBe("sharp");
    expect(replaced.last.paths).toEqual([
      ...panelNames(s.count - 1).map((name) => path.join(own, name)),
      path.join(own, lastName.replace(".png", " 2.png")),
    ]);
    expect(await facts(latecomer)).toEqual(late);
    const panel1 = await facts(unrelated);
    expect([panel1.width, panel1.height]).toEqual([s.windows[0].width, s.windows[0].height]);
    expect(isMagenta(panel1)).toBe(false);
    expect(panel1.ino).not.toBe(planted.ino); // a new file in its place, not written into
    const after = await detailOf(unrelated);
    expect(after.asset_id).toBe(before.asset_id);
    for (const key of ["image_preview_path", "image_preview_hd_path"]) {
      const preview = after[key] && (path.isAbsolute(after[key]) ? after[key] : path.join(catalogDir, after[key]));
      expect(preview, key).toBeTruthy();
      expect(isMagenta(await facts(preview)), `${key} shows the panel`).toBe(false);
    }
    const origin = await detailOf(source);
    expect((origin.version_siblings || []).map(({ asset_id: id }) => id)).toContain(before.asset_id);
    expect(await dialogsShown(w)).toBe(3);

    // The canvas's route (a margin): Replace writes over the panels of the last export.
    await backdoor(w, "openTool", "frame");
    await backdoor(w, "setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
    const padded = await openSplit(w);
    expect(padded.count).toBeLessThan(s.count);
    const lastPanel = path.join(own, lastName.replace(".png", " 2.png"));
    const oldLast = await facts(lastPanel);
    const inodes = panelNames(padded.count).map((name) => fs.statSync(path.join(own, name)).ino);
    const canvas = await exportSplit(w, "replace");
    expect(canvas.said).toContain(`“pano_split” already has ${padded.count} files with these names.`);
    expect(canvas.last.route).toBe("canvas");
    for (const [i, file] of canvas.last.paths.entries()) {
      expect(file).toBe(path.join(own, panelNames(padded.count)[i]));
      const made = await facts(file);
      expect([made.width, made.height], `panel ${i + 1}`).toEqual([padded.windows[i].width, padded.windows[i].height]);
      expect(made.ino, `panel ${i + 1} is a new file in its place`).not.toBe(inodes[i]);
    }
    // Files at names this set does not have are not this export's: left as they were.
    expect(list(own)).toEqual([...panelNames(s.count), lastName.replace(".png", " 2.png")].sort());
    expect(await facts(lastPanel)).toEqual(oldLast);
    expect(await facts(latecomer)).toEqual(late);

    // A link named like a panel: Replace is refused and writes nothing, what it points
    // to stays as it is; Keep Both writes the set beside it.
    if (!onWindows) {
      const elsewhere = path.join(dir, "elsewhere");
      const victim = path.join(elsewhere, "victim.png");
      const victimBefore = await plant(victim);
      const link = path.join(own, "pano_split_02.png");
      fs.rmSync(link);
      fs.symlinkSync(victim, link);
      const panelBefore = await facts(unrelated);
      const refused = await exportSplit(w, "replace");
      expect(refused.last).toBe(null);
      await expect(w.getByTestId("toast-card").filter({ hasText: "Split export failed" }).filter({ hasText: "pano_split_02.png is a link, a folder or a locked file" }))
        .toBeVisible();
      expect(await facts(victim)).toEqual(victimBefore);
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
      expect(await facts(unrelated)).toEqual(panelBefore);
      const beside = await exportSplit(w, "keep");
      expect(beside.last.route).toBe("canvas");
      expect(beside.last.paths.map((file) => path.dirname(file))).toEqual(Array(padded.count).fill(path.join(dir, "pano_split 3")));
      expect(await facts(victim)).toEqual(victimBefore);
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);

      // A locked (read-only) file at a panel's name: refused before anything is written,
      // not half the set written over and the rest failing.
      fs.rmSync(link);
      await plant(link);
      fs.chmodSync(link, 0o444);
      const lockedBefore = await facts(link);
      const locked = await exportSplit(w, "replace");
      expect(locked.last).toBe(null);
      await expect(w.getByTestId("toast-card").filter({ hasText: "Split export failed" }).filter({ hasText: "pano_split_02.png is a link, a folder or a locked file" }))
        .toBeVisible();
      expect(await facts(link)).toEqual(lockedBefore);
      expect(await facts(unrelated)).toEqual(panelBefore);
      fs.chmodSync(link, 0o644);
    }

    // Without the subfolder: into the photo's own folder, where Keep Both numbers every
    // panel alike, never one on its own.
    await backdoor(w, "undo");
    await openSplit(w);
    await expect.poll(async () => (await splitState(w)).count).toBe(s.count);
    await w.getByTestId("split-subfolder").uncheck();
    await expect(w.getByTestId("split-output-dir")).toHaveAttribute("data-path", dir);
    const flat = path.join(dir, "pano_split_01.png");
    const flatPlanted = await plant(flat);
    const numbered = await exportSplit(w, "keep");
    expect(numbered.said).toContain("“m1” already has a file with one of these names.");
    expect(numbered.last.route).toBe("sharp");
    expect(numbered.last.paths).toEqual(panelNames(s.count, " 2").map((name) => path.join(dir, name)));
    expect(await facts(flat)).toEqual(flatPlanted);
    expect(list(dir).filter((name) => name.startsWith("pano_split_0"))).toEqual(
      [...panelNames(1), ...panelNames(s.count, " 2")].sort(),
    );
    await w.getByTestId("split-subfolder").check();

    // Where none of the names is taken nothing is asked (the folder is made, as before).
    await countDialogs(w);
    const fresh = path.join(dir, "fresh", "deeper");
    const files = await w.evaluate((d) => window.__afterframeTest.exportSplit(d, true), fresh);
    expect(files.map((file) => file.path)).toEqual(panelNames(s.count).map((name) => path.join(fresh, "pano_split", name)));
    expect(await dialogsShown(w)).toBe(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a batch collage into the folder of an earlier one asks before writing over its pages", async () => {
  test.setTimeout(240_000);
  const ctx = await launchApp({ testName: "export-ask-collage" });
  const { app, window: w, userDataDir } = ctx;
  try {
    const cards = galleryCards(w);
    await cards.first().waitFor();
    const out = path.join(fs.realpathSync.native(userDataDir), "collage-out");
    fs.mkdirSync(out);
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, out);
    await cards.first().click();
    await cards.nth(7).click({ modifiers: ["Shift"] });
    await cards.first().click({ button: "right" });
    await w.getByText("Collage", { exact: true }).click();
    await w.getByRole("button", { name: "Batch", exact: true }).click();
    await expect(w.getByTestId("batch-page-card")).toHaveCount(2);
    await expect.poll(() => w.locator("[data-testid='batch-page-card'] canvas").evaluateAll(
      (canvases) => canvases.length === 2 && canvases.every((canvas) => canvas.width > 0),
    )).toBe(true);
    const exportButton = w.getByRole("button", { name: /Export 2 to folder/ });
    const pages = ["collage_01.jpg", "collage_02.jpg"];
    const decodes = async (file) => {
      try {
        return fs.existsSync(file) && !!(await sharp(file).metadata()).width;
      } catch {
        return false;
      }
    };
    // Every file there decodes, and the button is back.
    const finished = async (names) => {
      await expect.poll(async () => (await Promise.all(names.map((name) => decodes(path.join(out, name))))).every(Boolean), { timeout: 60_000 }).toBe(true);
      await expect(exportButton).toBeEnabled({ timeout: 60_000 });
    };
    const shas = async () => Object.fromEntries(await Promise.all(list(out).map(async (name) => [name, (await facts(path.join(out, name))).sha])));
    await countDialogs(w);

    // The first batch: nothing there, nothing asked.
    await exportButton.click();
    await finished(pages);
    expect(list(out)).toEqual(pages);
    expect(await dialogsShown(w)).toBe(0);
    const first = await shas();

    // The second, into the folder remembered: asked. Cancel writes nothing.
    await dismissToasts(w);
    await exportButton.click();
    expect(await answer(w, "cancel")).toContain("“collage-out” already has 2 files with these names.");
    await expect(exportButton).toBeEnabled();
    expect(await shas()).toEqual(first);

    // Keep Both: the batch beside the first, one number for all its pages.
    await exportButton.click();
    await answer(w, "keep");
    await finished(["collage_01 2.jpg", "collage_02 2.jpg"]);
    expect(list(out)).toEqual(["collage_01 2.jpg", "collage_01.jpg", "collage_02 2.jpg", "collage_02.jpg"]);
    const second = await shas();
    expect([second["collage_01.jpg"], second["collage_02.jpg"]]).toEqual([first["collage_01.jpg"], first["collage_02.jpg"]]);

    // Replace: both pages are written over, each a new file in its place (here the first
    // an unrelated picture of its name).
    const unrelated = path.join(out, "collage_01.jpg");
    await plant(unrelated, "jpeg");
    const inodes = pages.map((name) => fs.statSync(path.join(out, name)).ino);
    await dismissToasts(w);
    await exportButton.click();
    await answer(w, "replace");
    await expect.poll(async () => (await decodes(unrelated)) && !isMagenta(await facts(unrelated)), { timeout: 60_000 }).toBe(true);
    await expect.poll(() => pages.map((name) => fs.statSync(path.join(out, name)).ino).every((ino, i) => ino !== inodes[i]), { timeout: 60_000 })
      .toBe(true);
    await finished(pages);
    const page = await facts(unrelated);
    expect([page.width, page.height]).toEqual([4096, 4096]);
    expect(list(out)).toEqual(["collage_01 2.jpg", "collage_01.jpg", "collage_02 2.jpg", "collage_02.jpg"]);
    await expect(w.getByTestId("toast-card").filter({ hasText: /pages failed|Export failed/ })).toHaveCount(0);
    expect(await dialogsShown(w)).toBe(3);
  } finally {
    await closeApp(app, userDataDir);
  }
});
