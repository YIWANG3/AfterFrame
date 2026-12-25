// Groups in the recipe an edit is stored with. The editor's own: saved, opened again from its
// original and written over, where nothing of the picture is another too: layers put in a
// group, or on the other side of the photo's edge, or changed where they are not seen, are a
// change to keep. And the one an agent gives and gets back: stored, changed, drawn and refused.
//
// And a recipe from before there were any, opened as the edit it was: the one in
// shared/fixtures/rc1-recipe.json was stored by the first build that stores any (main at
// 1f23f341, before a recipe had groups), its paths taken out; rc1-recipe.jpg is the file it
// saved then. Opened here and saved, it is that file again. Neither is made anew when this
// fails: they say what is in libraries already.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, waitForEditor, closeEditor, dismissToasts, expectSoundDocument, mcpCall, callToolOk, importAndWait } = require("./helpers/app");
const { atPhoto, isCameraLogo } = require("./helpers/document");
const { fileRaw, gridDiff, writeGradient } = require("./helpers/parity");
const { sqlite } = require("./helpers/sqlite");

const FIXTURES = path.join(__dirname, "../shared/fixtures");
const OF_RC1 = JSON.parse(fs.readFileSync(path.join(FIXTURES, "rc1-recipe.json"), "utf8"));

let ctx;
let dir;
const [W, H] = [1200, 800]; // the photos'
const inDir = (name) => path.join(dir, name);
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const catalog = (sql) => sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), sql);
const recipeOf = (id) => JSON.parse(catalog(`SELECT recipe_json FROM asset_links WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`));

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "groups-recipe", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  // The photo that recipe is of, as it was made for it: its template says the camera's data.
  const gradient = path.join(ctx.userDataDir, "gradient.png");
  await writeGradient(gradient, { width: W, height: H });
  await sharp(gradient).withExif({
    IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
    IFD2: { LensModel: "RF50mm F1.8 STM", FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400", FocalLength: "50/1" },
  }).jpeg({ quality: 95 }).toFile(inDir("photo.jpg"));
  // The same picture, taken by other cameras, and by none.
  for (const [name, Make, Model] of [["canon.jpg", "Canon", "Canon EOS R5"], ["sony.jpg", "SONY", "ILCE-7M4"], ["acme.jpg", "Acme Optics", "Acme One"]]) {
    await sharp(gradient).withExif({ IFD0: { Make, Model } }).jpeg({ quality: 95 }).toFile(inDir(name));
  }
  await sharp(gradient).jpeg({ quality: 95 }).toFile(inDir("scan.jpg"));
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
const rowOf = async (id) => (await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }))).find(({ asset_id: asset }) => asset === id);
const inGroup = (children, patch) => ({ id: "title", type: "group", kind: "group", name: "Title", children, ...patch });
// The mean difference of two files, of 255.
async function apart(one, other) {
  const { width, height } = await sharp(one).metadata();
  return gridDiff(await fileRaw(one, width, height), await fileRaw(other, width, height)).mean;
}

// ── The editor's own ─────────────────────────────────────────────────────────

const page = () => ctx.window;
const press = (keys) => page().keyboard.press(keys);
const bytesOf = (name) => fs.readFileSync(inDir(name));
const rendered = async () => {
  await call("waitForRender");
  return call("getState");
};
// With the sizes a text of the editor's own always has: one put on the other side of the
// photo's edge is given them, which would be a change of its own. Its middle is at x, y of the
// photo it is on, or on the artboard `at` that place of it, where it is as large: its sizes are
// against the photo's width there, and against its shorter side on the artboard.
const text = (id, { x = 0.5, y = 0.5, at, ...over } = {}) => {
  const k = at ? W / H : 1;
  return {
    id, type: "text", text: id, fontFamily: "Inter", fontSize: 70 * k, fontWeight: 600, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, ...(at ? { at } : { anchor: { u: x, v: y } }),
    bgMode: "none", strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0,
    shadow: false, shadowX: 0, shadowY: 4 * k, shadowBlur: 12 * k, glow: false, glowBlur: 24 * k, ...over,
  };
};
// `at` of what has its middle at x, y of the photo, with the margins there are now.
async function overPhoto(x, y) {
  await rendered();
  return atPhoto(page(), x, y);
}
const nodeIn = (doc, id) => {
  const find = (node) => (node.id === id ? node : (node.children ?? []).map(find).find(Boolean));
  return find(doc.artboards[0]);
};
const idsIn = (node) => node.children.map(({ id }) => id);
// The artboard but for the panels' ratio, which is the last one picked where it has none.
const contentsOf = ({ artboards: [board] }) => ({ ...board, slices: null });

// `layers`, or what it gives with the margins there, on the photo, and saved as `name` beside it.
async function savedWith(name, layers, edit = async () => {}, photo = "photo.jpg") {
  await openEditorOn(page(), await rowOf(await assetOf(inDir(photo))), "artboard");
  await call("setPad", { bottom: 0.3 });
  await call("putLayers", typeof layers === "function" ? await layers() : layers);
  await edit();
  await rendered();
  const doc = await call("getDocument");
  await call("saveAs", inDir(name));
  await expectSoundDocument(page());
  await closeEditor(page());
  return doc;
}
// That file opened as the edit it is, on its original, with nothing to write over it.
async function openAgain(name) {
  await dismissToasts(page());
  expect(await call("openEditor", await rowOf(await assetOf(inDir(name))), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(page(), { preview: true });
  await rendered();
  await expect(overwriteButton()).toBeDisabled();
  return call("getDocument");
}
const overwriteButton = () => page().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
// Written over with what the edit is now. → the document its recipe has then
async function overwrite(name) {
  await dismissToasts(page());
  await overwriteButton().click();
  const question = page().locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite" });
  const saved = page().getByTestId("toast-card").filter({ hasText: /^Saved/ });
  await expect(question.or(saved)).toBeVisible(); // asked once while the photo is open
  if (await question.count()) await question.click();
  await expect(saved).toHaveCount(1, { timeout: 30_000 });
  await expect(overwriteButton()).toBeDisabled();
  return recipeOf(await assetOf(inDir(name))).doc;
}

test("an edit with groups on the photo and beside it opens again from its original with all of them as they were, and is saved again to the byte", async () => {
  test.setTimeout(120_000);
  const layers = ["a", "b", "hidden", "c"].map((id, i) => text(id, { x: 0.35 + i * 0.1, y: 0.3 + i * 0.1 }));
  const beside = () => Promise.all(["x", "y"].map(async (id, i) => text(id, { at: await overPhoto(0.4 + i * 0.2, 1.15), fillColor: "#404040" })));
  const doc = await savedWith("grouped.jpg", async () => [...layers, ...await beside()], async () => {
    const group = async (ids) => {
      await call("groupLayers", ids);
      return (await rendered()).selectedIds[0];
    };
    const inner = await group(["a", "b", "hidden"]);
    const outer = await group([inner, "c"]);
    const own = await group(["x", "y"]);
    const now = await call("getDocument");
    Object.assign(nodeIn(now, inner), { name: "Title", opacity: 60 });
    Object.assign(nodeIn(now, outer), { name: "All of it", opacity: 80 });
    Object.assign(nodeIn(now, own), { name: "Caption", locked: true });
    nodeIn(now, "hidden").visible = false;
    await call("loadDocument", now);
  });
  expect(idsIn(nodeIn(doc, "photo"))).toHaveLength(1);
  expect(contentsOf(recipeOf(await assetOf(inDir("grouped.jpg"))).doc)).toEqual(contentsOf(doc));

  expect(contentsOf(await openAgain("grouped.jpg"))).toEqual(contentsOf(doc));
  await call("saveAs", inDir("grouped-again.jpg"));
  await closeEditor(page());
  expect(bytesOf("grouped-again.jpg").equals(bytesOf("grouped.jpg"))).toBe(true);
});

test("layers of an edit opened again put in a group, which changes nothing of the picture, are written over it: the group is there the next time", async () => {
  test.setTimeout(120_000);
  await savedWith("apart.jpg", [text("a", { y: 0.3 }), text("b", { y: 0.5 })]);
  fs.copyFileSync(inDir("apart.jpg"), inDir("before.jpg"));
  await openAgain("apart.jpg");
  await call("selectLayers", ["a", "b"]);
  await press("ControlOrMeta+g");
  await expect.poll(async () => (await rendered()).historyIndex).toBe(1);
  const [group] = (await rendered()).selectedIds;
  await expect(overwriteButton()).toBeEnabled();
  const now = await call("getDocument");
  expect(idsIn(nodeIn(now, group))).toEqual(["a", "b"]);
  expect(contentsOf(await overwrite("apart.jpg"))).toEqual(contentsOf(now));
  expect(await apart(inDir("apart.jpg"), inDir("before.jpg")), "the picture").toBe(0);
  await closeEditor(page());
  expect(idsIn(nodeIn(await openAgain("apart.jpg"), "photo"))).toEqual([group]);
  await closeEditor(page());
});

test("a layer of an edit opened again taken off the photo by its row's menu, or put on it, looks as it did and is written over it: the recipe has it on that side", async () => {
  test.setTimeout(120_000);
  await savedWith("sides.jpg", async () => [text("on", { y: 0.4 }), text("beside", { at: await overPhoto(0.5, 0.7) })]);
  fs.copyFileSync(inDir("sides.jpg"), inDir("before.jpg"));
  await openAgain("sides.jpg");
  await call("setLayersPanel", true);
  const sides = (doc) => [idsIn(nodeIn(doc, "photo")), idsIn(doc.artboards[0])];
  expect(sides(await call("getDocument"))).toEqual([["on"], ["photo", "beside"]]);
  // Each leaves them in the order they are drawn in, which would be another picture.
  for (const [id, key, after] of [
    ["on", "detach", [[], ["photo", "on", "beside"]]],
    ["on", "attach", [["on"], ["photo", "beside"]]],
    ["beside", "attach", [["on", "beside"], ["photo"]]],
  ]) {
    await page().locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`).click({ button: "right" });
    await page().getByTestId("layer-menu").locator(`[data-menu-item="${key}"]`).click();
    await expect.poll(async () => sides(await call("getDocument")), { message: `${id}, ${key}` }).toEqual(after);
    await rendered();
    await expect(overwriteButton(), `${id}, ${key}`).toBeEnabled();
    expect(sides(await overwrite("sides.jpg")), `${id}, ${key}, stored`).toEqual(after);
    expect(await apart(inDir("sides.jpg"), inDir("before.jpg")), `${id}, ${key}, the picture`).toBeLessThan(0.05);
  }
  await expectSoundDocument(page());
  await closeEditor(page());
  expect(sides(await openAgain("sides.jpg"))).toEqual([["on", "beside"], ["photo"]]);
  await closeEditor(page());
});

test("what is not seen of an edit opened again is written over it as well: a layer in a hidden group, by its words and its eye, and a frame that says nothing, taken apart", async () => {
  test.setTimeout(120_000);
  const row = (id) => page().locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
  // Made in the edit there is, taken back and made again: Overwrite is there with it alone.
  const isTold = async (name, change, read) => {
    const { historyIndex } = await rendered();
    await change();
    await expect.poll(async () => (await rendered()).historyIndex, { message: name }).toBe(historyIndex + 1);
    await expect(overwriteButton(), name).toBeEnabled();
    const after = read(await call("getDocument"));
    await call("undo");
    await expect(overwriteButton(), `${name}, undone`).toBeDisabled();
    await call("redo");
    expect(read(await overwrite(`${name}.jpg`)), `${name}, stored`).toEqual(after);
    await closeEditor(page());
    expect(read(await openAgain(`${name}.jpg`)), `${name}, opened again`).toEqual(after);
    await closeEditor(page());
    return after;
  };

  for (const [name, change, is] of [
    ["words", async () => { await row("a").click(); await page().locator('[data-editor-section="Content"] textarea').fill("Night boats"); }, { text: "Night boats" }],
    ["eye", async () => { await row("a").hover(); await row("a").getByTestId("layer-visibility").click(); }, { visible: false }],
  ]) {
    let group;
    await savedWith(`${name}.jpg`, [text("a", { y: 0.3 }), text("b", { y: 0.5 }), text("seen", { y: 0.7 })], async () => {
      await call("groupLayers", ["a", "b"]);
      [group] = (await rendered()).selectedIds;
      await call("setLayerFields", [group], { visible: false });
    });
    await openAgain(`${name}.jpg`);
    await call("setLayersPanel", true);
    if (await row(group).getAttribute("aria-expanded") !== "true") await row(group).getByRole("button", { name: "Expand", exact: true }).click();
    expect(await isTold(name, change, (doc) => nodeIn(doc, "a"))).toMatchObject(is);
  }

  await savedWith("card.jpg", [], async () => {
    await call("applyFramePreset", "palette-card");
    await expect.poll(async () => (await rendered()).historyIndex).toBe(2); // the margins, and it
  }, "scan.jpg");
  expect(idsIn((await openAgain("card.jpg")).artboards[0])).toEqual(["photo", "frame"]);
  expect(await isTold("card", () => call("detachFrame"), (doc) => idsIn(doc.artboards[0]))).toEqual(["photo"]);
});

// ── An agent's ───────────────────────────────────────────────────────────────

test("a group an agent makes is stored, read back and changed as a layer is, and drawn as the editor draws it", async () => {
  test.setTimeout(120_000);
  const photo = await assetOf(inDir("photo.jpg"));
  // One over the other: at half of its own each, the one under is seen through the other.
  const words = (text) => ({ type: "text", text, x: 0.5, y: 0.5, size: 0.2, color: "#ffffff", bold: true });
  const loose = await tool("edit_asset", { asset_id: photo, layers: [words("HARBOUR"), { ...words("PIER"), color: "#202020" }] });
  const draw = async (from, change) => {
    const { recipe, read_only: readOnly } = await tool("get_edit_recipe", { asset_id: from.new_asset_id });
    expect(readOnly).toBe(null);
    change(recipe.doc.artboards[0].children[0]);
    const made = await tool("edit_asset", { asset_id: from.new_asset_id, recipe });
    expect(made).toMatchObject({ rebased: true, original_asset_id: photo });
    expect(made.recipe_error).toBeUndefined();
    return made;
  };
  const grouped = await draw(loose, (on) => { on.children = [inGroup(on.children)]; });
  expect(await apart(grouped.path, loose.path)).toBeLessThan(0.05);
  const half = await draw(grouped, (on) => {
    expect(on.children).toEqual([expect.objectContaining({ id: "title", type: "group", name: "Title", opacity: 100, children: [expect.objectContaining({ text: "HARBOUR" }), expect.objectContaining({ text: "PIER" })] })]);
    on.children[0].opacity = 50;
  });
  const each = await draw(grouped, (on) => { for (const layer of on.children[0].children) layer.opacity = 50; });
  expect(await apart(half.path, each.path)).toBeGreaterThan(0.5);

  expect(await call("openEditor", await rowOf(grouped.new_asset_id), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(ctx.window, { preview: true });
  const doc = await call("getDocument");
  doc.artboards[0].children[0].children[0].opacity = 50;
  await call("loadDocument", doc);
  await call("saveAs", inDir("half.jpg"));
  await closeEditor(ctx.window);
  expect(await apart(half.path, inDir("half.jpg"))).toBeLessThan(0.05);
});

test("a camera's logo on the photo is, where an agent draws the recipe on a photo of another camera, that one's, as beside the photo; on one of the same camera, or of none, it is drawn as it was", async () => {
  test.setTimeout(120_000);
  // In the margin, where there is nothing else: the one is laid out there, the other is on the photo.
  const logoOn = async (name, side) => {
    const doc = await savedWith(name, [], async () => {
      await page().locator('[data-editor-panel="artboard"] [data-place-camera-logo]').first().click();
      await expect.poll(async () => (await rendered()).leaves.filter(isCameraLogo)).toHaveLength(1);
      if (side === "photo") await call("attachLayers", (await rendered()).leaves.map(({ id }) => id));
    });
    const [node] = side === "photo" ? nodeIn(doc, "photo").children : doc.artboards[0].children.slice(1);
    expect(node.source.kind).toBe("brand-logo");
    return node;
  };
  // What is in the margin of a file: its middle and its size, and the mark itself at one size.
  const inkOf = async (file) => {
    const margin = await sharp(file).extract({ left: 0, top: 830, width: 1200, height: 200 }).png().toBuffer();
    const { data, info } = await sharp(margin).trim({ background: "#ffffff", threshold: 60 }).png().toBuffer({ resolveWithObject: true });
    return { x: info.width / 2 - info.trimOffsetLeft, y: info.height / 2 - info.trimOffsetTop, width: info.width, height: info.height, mark: await fileRaw(data, 200, 50) };
  };
  const drawnOn = async (photo, name) => {
    const { recipe } = await tool("get_edit_recipe", { asset_id: await assetOf(inDir(name)) });
    const made = await tool("edit_asset", { asset_id: await assetOf(inDir(photo)), recipe });
    return { ...made, doc: recipeOf(made.new_asset_id).doc };
  };
  await logoOn("beside.jpg", "board");
  const logo = await logoOn("attached.jpg", "photo");

  // The very file of its own photo, on another of the same camera.
  const own = await drawnOn("photo.jpg", "attached.jpg");
  const canon = await drawnOn("canon.jpg", "attached.jpg");
  const pixelsOf = (file) => sharp(file).raw().toBuffer();
  expect((await pixelsOf(canon.path)).equals(await pixelsOf(own.path))).toBe(true);
  expect(await apart(own.path, inDir("attached.jpg"))).toBeLessThan(0.05);
  const scan = await drawnOn("scan.jpg", "attached.jpg");
  expect((await pixelsOf(scan.path)).equals(await pixelsOf(own.path))).toBe(true);

  // Sony's: the one beside the photo there, as large, about the middle Canon's had.
  const sony = await drawnOn("sony.jpg", "attached.jpg");
  expect(sony.note).toBeUndefined();
  const { anchor, rotation, tint } = nodeIn(sony.doc, logo.id);
  expect({ anchor, rotation, tint }).toEqual({ anchor: logo.anchor, rotation: logo.rotation, tint: logo.tint });
  const [was, now, beside] = await Promise.all([own.path, sony.path, (await drawnOn("sony.jpg", "beside.jpg")).path].map(inkOf));
  for (const side of ["x", "y"]) expect(Math.abs(now[side] - was[side]), `its middle, ${side}`).toBeLessThan(3);
  for (const side of ["width", "height"]) expect(Math.abs(now[side] - beside[side]), `its ${side}`).toBeLessThanOrEqual(1);
  expect(gridDiff(now.mark, was.mark).mean).toBeGreaterThan(20);
  expect(gridDiff(now.mark, beside.mark).mean).toBeLessThan(10);

  // Of a camera there is no logo of, there is none, there as beside the photo, and that is said.
  const acme = await drawnOn("acme.jpg", "attached.jpg");
  expect(acme.note).toBe(`Nothing is seen of layer "${logo.id}": the photo's camera has no logo.`);
  expect(await apart(acme.path, (await drawnOn("acme.jpg", "beside.jpg")).path)).toBeLessThan(0.05);
});

test("a frame, a wash and a group that cuts off are refused in a group, with where that is, and nothing is written", async () => {
  test.setTimeout(60_000);
  const { results: [framed] } = await tool("apply_frame", { asset_ids: [await assetOf(inDir("photo.jpg"))], template: "bar-id" });
  const { recipe } = await tool("get_edit_recipe", { asset_id: framed.new_asset_id });
  const derived = path.dirname(framed.path);
  const before = fs.readdirSync(derived).sort();
  const refusal = async (change) => {
    const bad = structuredClone(recipe);
    change(bad.doc.artboards[0].children);
    const { isError, content: [{ text }] } = await mcpCall(ctx.mcpPort, "tools/call", { name: "edit_asset", arguments: { asset_id: framed.new_asset_id, recipe: bad } });
    expect(isError, text).toBe(true);
    return text;
  };
  const wash = { id: "wash", type: "shape", shape: "wash", mode: "solid", color: "#000000" };
  const place = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
  const at = "recipe.doc.artboards[0].children";
  const why = "never in a group (layer)";
  const frame = await refusal((over) => { over[1] = inGroup([over[1]]); });
  expect(frame).toContain(`${at}[1].children[0]: `);
  expect(frame).toContain(why);
  expect(await refusal((over) => { over.push(inGroup([wash])); })).toContain(`${at}[2].children[0]: `);
  expect(await refusal((over) => { over[0].children.push(inGroup([wash])); })).toContain(`${at}[0].children[0].children[0]: `);
  const text = { id: "words", type: "text", text: "cut", place };
  expect(await refusal((over) => { over.push(inGroup([text], { kind: "clip", width: 0.2, height: 0.2, place })); })).toContain(`${at}[2]: `);
  expect(await refusal((over) => { over.push(inGroup([])); })).toContain(`${at}[2].children: a group has a layer in it`);
  // Nor one taken onto the photo from beside it, with the place it had there.
  expect(await refusal((over) => { over[0].children.push(inGroup([{ ...text, anchor: { u: 0.5, v: 0.5 } }])); })).toContain(`${at}[0].children[0].children[0].place: `);
  expect(fs.readdirSync(derived).sort()).toEqual(before);
});

test("a recipe the first version that stores one left opens as that edit, and is saved as the file it was", async () => {
  test.setTimeout(120_000);
  // In the library as that version had it: in the place of another edit's of the photo, whose
  // file and photo it is of here.
  const { new_asset_id: id } = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetOf(inDir("photo.jpg")), layers: [{ type: "text", text: "another", x: 0.5, y: 0.5 }] });
  const { doc: { sources }, file } = recipeOf(id);
  const stored = { ...OF_RC1.recipe, doc: { ...OF_RC1.recipe.doc, sources }, file };
  catalog(`UPDATE asset_links SET recipe_json = '${JSON.stringify(stored).replaceAll("'", "''")}' WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`);
  for (const [name, bytes] of Object.entries(OF_RC1.pictures)) {
    const kept = path.join(ctx.catalogDir, "edit-assets", name.slice(0, 2), name);
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, Buffer.from(bytes, "base64"));
  }

  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  expect(await call("openEditor", rows.find(({ asset_id: asset }) => asset === id), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(ctx.window, { preview: true });
  await call("saveAs", inDir("again.jpg"));
  await closeEditor(ctx.window);

  // The edit is stored as it was: not a field of it is another, but for the panels' ratio,
  // the last one picked where an edit has none.
  const again = recipeOf(await assetOf(inDir("again.jpg")));
  const editOf = ({ doc: { artboards: [board], ...doc } }) => ({ ...doc, sources: null, artboards: [{ ...board, slices: null }] });
  expect(editOf(again)).toEqual(editOf(OF_RC1.recipe));
  expect(again.assets).toEqual(OF_RC1.recipe.assets);
  const { width, height } = OF_RC1.recipe.file;
  expect(again.file).toMatchObject({ width, height });
  // And drawn as it was. On the Mac that file is of, it is the same bytes; drawn without its
  // GPU, a mean of 0.3 and a cell of 7. Its line of words 4 thousandths to the side is a cell
  // of 35, the picture turned 2 degrees more one of 15, the wash 5 % fainter a mean of 1.1.
  const [now, then] = await Promise.all([inDir("again.jpg"), path.join(FIXTURES, "rc1-recipe.jpg")].map((from) => fileRaw(from, width, height)));
  const apart = gridDiff(now, then);
  expect(apart.mean, JSON.stringify(apart)).toBeLessThan(0.7);
  expect(apart.max, JSON.stringify(apart)).toBeLessThan(12);
});
