// What the app says of a photo it saved from the editor, outside the editor: "Edited from …"
// in its details, in the grid and in the lightbox, with a word for what is wrong with the
// original or with the file by now, and the two ways to edit it. Each state is made for real:
// saved from the editor, then a file is changed, moved or removed.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, openEditorOn, waitForEditor, closeEditor, dismissToasts, importAndWait, byImagePath, galleryCards,
} = require("./helpers/app");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");
const { pinLightboxControls } = require("./helpers/lightbox");
const { sqlite } = require("./helpers/sqlite");

const ORIGINAL = "Edit from Original";
const FILE = "Edit This File";
// Of each version: the word, the button that stands out, and whether the original's can be pressed.
const STATES = {
  kept: { word: null, primary: ORIGINAL, canEditOriginal: true },
  changed: { word: "Changed since", primary: FILE, canEditOriginal: true },
  replaced: { word: "Original changed", primary: FILE, canEditOriginal: true },
  moved: { word: "Original missing", primary: "Relink" },
  removed: { word: "Original not in library", primary: ORIGINAL, canEditOriginal: false },
  newer: { word: "Can’t reopen this edit", primary: ORIGINAL, canEditOriginal: false },
};

test.describe.configure({ mode: "serial" }); // one library: each test goes on from the one before

let ctx;
let dir;
const w = () => ctx.window;
const call = (name, ...args) => w().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const inDir = (name) => path.join(dir, name);
const edited = (name) => inDir(`${name}_edited.jpg`);
const assetOf = (file) => w().evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const card = (file) => galleryCards(w()).and(w().locator(byImagePath(file)));

const details = () => w().locator("[data-inspector-variant='panel']");
const lightboxDetails = () => w().locator("[data-inspector-variant='lightbox']");
const titleIn = (pane) => pane.getByTestId("inspector-asset-title");
const rowIn = (pane) => pane.getByTestId("inspector-edited-from");
const wordIn = (pane) => pane.getByTestId("inspector-edited-from-word");
const button = (pane, name) => rowIn(pane).getByRole("button", { name, exact: true });

async function select(file) {
  await card(file).click();
  await expect(titleIn(details())).toHaveText(path.basename(file));
}

async function expectRow(pane, name, { word, primary, canEditOriginal }) {
  await expect(rowIn(pane)).toContainText(`Edited from ${name}.jpg`);
  await expect(wordIn(pane)).toHaveText(word ? [word] : []);
  if (word) await expect(wordIn(pane)).toHaveCSS("user-select", "text"); // it can be copied
  await expect(rowIn(pane).locator("[data-primary='true']")).toHaveAccessibleName(primary);
  await expect(button(pane, FILE)).toBeEnabled();
  if (primary === "Relink") await expect(button(pane, ORIGINAL)).toHaveCount(0);
  else await expect(button(pane, ORIGINAL)).toBeEnabled({ enabled: canEditOriginal });
}

const picture = (file, background) => sharp({ create: { width: 600, height: 400, channels: 3, background } }).jpeg().toFile(file);

// A version of the photo, cut in the editor.
async function saveVersionOf(photo, target) {
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  await openEditorOn(w(), rows.find((row) => row.image_path === photo));
  await call("loadRecipe", { geometry: { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } });
  await dismissToasts(w());
  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await w().getByRole("button", { name: /^Save As…$/ }).click();
  await expect(w().getByTestId("toast-card").filter({ hasText: /^Saved/ })).toHaveCount(1, { timeout: 30_000 });
}

// What the menu's Delete from Catalog asks of the selected photos.
async function askToRemove(file) {
  await card(file).click({ button: "right" });
  await w().getByText("Delete from Catalog", { exact: true }).click();
  await expect(w().getByRole("heading", { name: "Remove from catalog" })).toBeVisible();
  return w().locator("[data-top-layer]").filter({ hasText: "Remove from catalog" });
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  ctx = await launchApp({ testName: "edited-from", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  const names = [...Object.keys(STATES), "gone", "plain"];
  for (const [index, name] of names.entries()) await picture(inDir(`${name}.jpg`), { r: 30 + index * 25, g: 90, b: 200 - index * 20 });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  for (const name of names.slice(0, -1)) await saveVersionOf(inDir(`${name}.jpg`), edited(name));
  await closeEditor(w());
  await dismissToasts(w());
  await expect(card(edited("gone"))).toBeVisible();
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("removing an original says how many versions lose it, and nothing where none is left behind", async () => {
  const sentence = "edited version";
  await select(inDir("plain.jpg"));
  let dialog = await askToRemove(inDir("plain.jpg"));
  await expect(dialog).toContainText("only the catalog records.");
  await expect(dialog).not.toContainText(sentence);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Its version goes with it.
  await select(inDir("removed.jpg"));
  await card(edited("removed")).click({ modifiers: ["ControlOrMeta"] });
  dialog = await askToRemove(edited("removed"));
  await expect(dialog).toContainText("2");
  await expect(dialog).not.toContainText(sentence);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await select(inDir("removed.jpg"));
  dialog = await askToRemove(inDir("removed.jpg"));
  await expect(dialog).toContainText("only the catalog records. 1 edited version can't be edited from its original until that is back in the library.");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(card(inDir("removed.jpg"))).toHaveCount(0);
});

test("each version says what it was edited from and what is wrong by now, and one button stands out", async () => {
  await picture(edited("changed"), "#123456");
  await picture(inDir("replaced.jpg"), "#654321");
  fs.mkdirSync(inDir("elsewhere"));
  fs.renameSync(inDir("moved.jpg"), inDir("elsewhere/moved.jpg"));
  const id = await assetOf(edited("newer"));
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
    `UPDATE asset_links SET recipe_json = json_set(recipe_json, '$.v', 2) WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`);

  for (const [name, state] of Object.entries(STATES)) {
    await test.step(name, async () => {
      await select(edited(name));
      await expectRow(details(), name, state);
      // Of an original that is not in the library there is only the name.
      await expect(rowIn(details()).getByTestId("inspector-edited-from-original")).toHaveCount(name === "removed" ? 0 : 1);
    });
  }
  await select(inDir("plain.jpg"));
  await expect(rowIn(details())).toHaveCount(0);

  await call("setLocale", "zh-CN");
  await card(edited("replaced")).click();
  await expect(rowIn(details())).toContainText("编辑自 replaced.jpg");
  await expect(wordIn(details())).toHaveText("原图换过");
  await expect(rowIn(details()).locator("[data-primary='true']")).toHaveAccessibleName("编辑这个文件");
  await expect(button(details(), "从原图再次编辑")).toBeEnabled();
  await call("setLocale", "en");
});

test("in the narrowest panel the original keeps a part of its name, nothing leaves the row, and nothing moves for the word", async () => {
  const setWidth = (px) => w().evaluate((width) => localStorage.setItem("afterframe.pref.inspectorWidth", String(width)), px);
  const width = await w().evaluate(() => localStorage.getItem("afterframe.pref.inspectorWidth"));
  const reload = async () => {
    await w().reload();
    await expect(card(edited("kept"))).toBeVisible({ timeout: 15_000 });
  };
  await setWidth(240);
  await reload();
  try {
    const measure = async (pane, name) => {
      const { word } = STATES[name];
      await expect(wordIn(pane)).toHaveText(word ? [word] : []);
      const boxes = await rowIn(pane).evaluate((row) => {
        const from = row.getBoundingClientRect();
        const of = (node) => {
          const { left, right, top, width } = node.getBoundingClientRect();
          return { left, right, width, top: top - from.top, isCut: node.scrollWidth > node.clientWidth };
        };
        const named = [...row.querySelectorAll("[title]")];
        return { row: of(row), name: of(named[0]), word: named[1] ? of(named[1]) : null, buttons: [...row.querySelectorAll("[data-primary]")].map(of) };
      });
      const said = `${name}: ${JSON.stringify(boxes)}`;
      expect(boxes.name.width, said).toBeGreaterThan(35);
      expect(boxes.buttons, said).toHaveLength(2);
      for (const { left, right } of [boxes.name, ...(boxes.word ? [boxes.word] : []), ...boxes.buttons]) {
        expect(left, said).toBeGreaterThanOrEqual(boxes.row.left - 0.5);
        expect(right, said).toBeLessThanOrEqual(boxes.row.right + 0.5);
      }
      expect(boxes.word?.isCut ?? false, said).toBe(false);
      return { said, places: [boxes.name, ...boxes.buttons].flatMap(({ left, top }) => [left, top]), sizes: boxes.buttons.map(({ width }) => width) };
    };
    // The one without a word is how each is before its word comes.
    const inPanel = {};
    for (const name of Object.keys(STATES)) {
      await select(edited(name));
      inPanel[name] = await measure(details(), name);
    }
    const { kept } = inPanel;
    for (const { said, places, sizes } of Object.values(inPanel)) {
      const moved = [...places, ...sizes].map((value, index) => Math.abs(value - [...kept.places, ...kept.sizes][index]));
      expect(Math.max(...moved), said).toBeLessThan(1); // a scrollbar, where only one has it
    }
    await card(edited("replaced")).dblclick();
    await w().keyboard.press("i");
    await expect(titleIn(lightboxDetails())).toHaveText("replaced_edited.jpg");
    await measure(lightboxDetails(), "replaced");
    await w().keyboard.press("i");
    await expect(lightboxDetails()).toHaveCount(0);
    await w().keyboard.press("Escape");
    await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
    // At the panel's own width the word is whole in the one line, and the name is what gives way to it.
    await setWidth(300);
    await reload();
    await select(edited("removed"));
    await expect(wordIn(details())).toHaveText(STATES.removed.word);
    expect(await wordIn(details()).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await rowIn(details()).evaluate((row) => row.querySelector("[title]").getBoundingClientRect().top - row.getBoundingClientRect().top)).toBeLessThan(5);
  } finally {
    await w().evaluate((was) => (was === null
      ? localStorage.removeItem("afterframe.pref.inspectorWidth") : localStorage.setItem("afterframe.pref.inspectorWidth", was)), width);
    await reload();
    await select(edited("kept")); // the first photo is selected by the reload
  }
});

test("a file that is gone itself has no way to be edited", async () => {
  fs.rmSync(edited("gone"));
  await select(edited("gone"));
  await expect(details().getByTestId("inspector-missing")).toBeVisible();
  await expect(rowIn(details())).toContainText("Edited from gone.jpg");
  await expect(rowIn(details()).locator("[data-primary]")).toHaveCount(0);
  await expect(wordIn(details())).toHaveCount(0);
});

test("a photo never has the word of the one before, however quickly they change", async () => {
  await select(edited("kept"));
  await w().evaluate(() => {
    const pane = document.querySelector("[data-inspector-variant='panel']").parentElement;
    const read = () => {
      const text = (id) => pane.querySelector(`[data-testid='${id}']`)?.textContent ?? null;
      window.__seen.push([text("inspector-asset-title"), text("inspector-edited-from-word")]);
    };
    window.__seen = [];
    window.__watch = new MutationObserver(read);
    window.__watch.observe(pane, { subtree: true, childList: true, characterData: true });
  });
  const count = await galleryCards(w()).count();
  for (const pause of [0, 60, 200]) {
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      for (let press = 0; press < count; press += 1) {
        await w().keyboard.press(key);
        await w().waitForTimeout(pause);
      }
    }
  }
  // Each left with its word there, however slow the machine: the passes above may be too quick
  // for any to come.
  for (const [name, { word }] of Object.entries(STATES)) {
    await select(edited(name));
    await expect(wordIn(details())).toHaveText(word ? [word] : []);
  }
  const seen = await w().evaluate(() => { window.__watch.disconnect(); return window.__seen; });
  const words = new Map(Object.entries(STATES).map(([name, { word }]) => [`${name}_edited.jpg`, word]));
  expect(seen.filter(([title, word]) => word !== null && word !== words.get(title))).toEqual([]);
  expect(new Set(seen.map(([, word]) => word)), "words came and went").toEqual(new Set(words.values()));
});

test("the original's name shows the original", async () => {
  await select(edited("kept"));
  await rowIn(details()).getByTestId("inspector-edited-from-original").click();
  await expect(titleIn(details())).toHaveText("kept.jpg");
  await expect(rowIn(details())).toHaveCount(0);
  await expect(card(inDir("kept.jpg"))).toHaveAttribute("data-selected", "true");
});

test("Relink looks for the original, not for the version", async () => {
  await select(edited("moved"));
  await ctx.app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, inDir("elsewhere/moved.jpg"));
  const [original, version] = [await assetOf(inDir("moved.jpg")), await assetOf(edited("moved"))];
  await button(details(), "Relink").click();
  await expect(w().getByTestId("toast-card").filter({ hasText: "Relinked" })).toBeVisible();
  await expectRow(details(), "moved", STATES.kept);
  await expect(titleIn(details())).toHaveText("moved_edited.jpg");
  expect(await assetOf(inDir("elsewhere/moved.jpg"))).toBe(original);
  expect(await assetOf(edited("moved"))).toBe(version);
});

test("an original added again is the version's again", async () => {
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [inDir("removed.jpg")] })).status).toBe("succeeded");
  await expect(card(inDir("removed.jpg"))).toBeVisible({ timeout: 15_000 });
  await select(edited("removed"));
  await expectRow(details(), "removed", STATES.kept);
});

// Its original is there again.
test("written over from its original it is as before; as the file it is, it has changed since", async () => {
  test.setTimeout(90_000);
  const version = await assetOf(edited("moved"));
  const isChanged = () => w().evaluate((id) => window.mediaWorkspace.getEditRecipe(id).then(({ output }) => output.changed), version);
  for (const [from, state] of [[ORIGINAL, "kept"], [FILE, "changed"]]) {
    await select(edited("moved"));
    await button(details(), from).click();
    await waitForEditor(w(), { preview: true });
    await call("setAspect", from === ORIGINAL ? "1:1" : "4:3");
    await dismissToasts(w());
    await w().getByRole("button", { name: "Overwrite", exact: true }).click();
    await w().locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite" }).click();
    await expect(w().getByTestId("toast-card").filter({ hasText: /^Saved/ })).toHaveCount(1, { timeout: 30_000 });
    await closeEditor(w());
    await expect(titleIn(details())).toHaveText("moved_edited.jpg");
    expect(await isChanged()).toBe(from === FILE);
    await expectRow(details(), "moved", STATES[state]);
  }
});

test("the lightbox says the same in its details, and its pencil is named for what it opens", async () => {
  const pencil = (name) => w().locator("[data-layer='lightbox'] .lightbox-tools").getByRole("button", { name, exact: true });
  await card(edited("kept")).dblclick();
  await pinLightboxControls(w());
  await w().keyboard.press("i");
  await expectRow(lightboxDetails(), "kept", STATES.kept);
  await expect(pencil(ORIGINAL)).toBeVisible();
  await expect(pencil("Edit")).toHaveCount(0);

  await rowIn(lightboxDetails()).getByTestId("inspector-edited-from-original").click();
  await expect(titleIn(lightboxDetails())).toHaveText("kept.jpg");
  await expect(w().locator("[data-lightbox-title]")).toHaveText("kept.jpg");
  await expect(pencil("Edit")).toBeVisible();
  await w().keyboard.press("Escape");

  await card(edited("replaced")).dblclick();
  await expectRow(lightboxDetails(), "replaced", STATES.replaced);
  await expect(pencil("Edit")).toBeVisible();
  await expect(pencil(ORIGINAL)).toHaveCount(0);
  await w().keyboard.press("i");
  await w().keyboard.press("Escape");
  await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
});

test("the original's name in the lightbox goes on to the original, with no other photo on the way", async () => {
  const lightbox = w().locator("[data-layer='lightbox']");
  // The search has the versions and none of their originals; this one is not the first of it.
  await w().locator("[data-toolbar-search]").fill("_edited");
  await expect(card(inDir("kept.jpg"))).toHaveCount(0);
  const first = await galleryCards(w()).first().getAttribute("data-image-path");
  const version = ["kept", "newer"].map(edited).find((file) => file !== first);
  await card(version).dblclick();
  await expect(rowIn(lightboxDetails()).or(lightbox)).not.toHaveCount(0);
  if (!(await lightboxDetails().isVisible())) await w().keyboard.press("i");
  await expect(rowIn(lightboxDetails())).toContainText("Edited from");
  await w().evaluate(() => {
    const title = () => document.querySelector("[data-lightbox-title]")?.textContent;
    window.__seen = [title()];
    window.__watch = new MutationObserver(() => window.__seen.push(title()));
    window.__watch.observe(document.querySelector("[data-layer='lightbox']"), { subtree: true, childList: true, characterData: true });
  });
  await rowIn(lightboxDetails()).getByTestId("inspector-edited-from-original").click();
  const original = path.basename(version).replace("_edited", "");
  await expect(w().locator("[data-lightbox-title]")).toHaveText(original);
  const seen = await w().evaluate(() => { window.__watch.disconnect(); return window.__seen; });
  expect([...new Set(seen)]).toEqual([path.basename(version), original]);
  await w().keyboard.press("i");
  await w().keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);
  await w().locator("[data-toolbar-search]").fill("");
  await expect(card(edited("kept"))).toBeVisible();
});

test("an original on a drive that is not connected is offline, not missing", async () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.setTimeout(120_000);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-edited-from-")));
  const image = path.join(root, "drive.dmg");
  createDiskImage(image, { sizeMb: 16, volumeName: `AFE2EED${process.pid}${Date.now().toString(36)}` });
  const volume = attachDiskImage(image);
  try {
    const photo = path.join(volume, "drive.jpg");
    await picture(photo, "#0a7d5c");
    expect((await importAndWait(ctx.mcpPort, { image_dirs: [photo] })).status).toBe("succeeded");
    await saveVersionOf(photo, edited("drive"));
    await closeEditor(w());
    await dismissToasts(w());
    await detachDiskImage(image, volume);
    await select(edited("drive"));
    await expectRow(details(), "drive", { word: "Original offline", primary: ORIGINAL, canEditOriginal: false });
  } finally {
    await detachDiskImage(image, volume);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The document that is open: the photo it is of, and its crop.
async function openedOf() {
  await waitForEditor(w(), { preview: true }); // there is a document before, of no photo
  const { sources, artboards } = await call("getDocument");
  return { photo: sources.s1.assetId, crop: artboards[0].children.find(({ id }) => id === "photo").geometry.crop };
}

test("Edit This File opens the file as it is", async () => {
  await select(edited("kept"));
  await button(details(), FILE).click();
  await expect(w().getByRole("button", { name: /^Save As…$/ })).toBeVisible();
  expect(await openedOf()).toMatchObject({ photo: await assetOf(edited("kept")) });
  await closeEditor(w());
});

test("Edit from Original opens the original with the edit on it, from the grid's details, the lightbox's and the pencil", async () => {
  const kept = await assetOf(inDir("kept.jpg"));
  const expectOriginal = async (photo) => {
    await expect(w().getByRole("button", { name: /^Save As…$/ })).toBeVisible();
    const opened = await openedOf();
    expect(opened).toMatchObject({ photo, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } });
    await closeEditor(w());
  };
  await select(edited("kept"));
  await button(details(), ORIGINAL).click();
  await expectOriginal(kept);

  // Not what it opens by itself, but it can be asked for.
  await select(edited("replaced"));
  await expect(wordIn(details())).toHaveText("Original changed");
  await button(details(), ORIGINAL).click();
  await expectOriginal(await assetOf(inDir("replaced.jpg")));

  await card(edited("kept")).dblclick();
  await pinLightboxControls(w());
  await w().locator("[data-layer='lightbox'] .lightbox-tools").getByRole("button", { name: ORIGINAL, exact: true }).click();
  await expectOriginal(kept);
  await w().keyboard.press("i");
  await button(lightboxDetails(), ORIGINAL).click();
  await expectOriginal(kept);
});
