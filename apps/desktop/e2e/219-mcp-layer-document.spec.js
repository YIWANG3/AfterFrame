// An edit read back over MCP and changed: get_edit_recipe gives what a file was saved with,
// edit_asset draws it again on the original, and apply_frame puts another frame in place of
// the one a file has. By the files that come out: what was changed is, what wasn't is as it
// was, and nothing is there twice.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, openEditorOn, waitForEditor, closeEditor, dismissToasts, mcpCall, callToolOk, importAndWait, panelOf, pickTool,
} = require("./helpers/app");

// Windows can't write over a file libvips holds.
sharp.cache(false);

const [WIDTH, HEIGHT] = [1500, 1000];
const CROP = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }; // 1200 × 800
const PAD = 0.2; // 160 px under it
const TEXT = { size: 0.06, color: "#ff2020", bold: true, align: "center" };
const ON_PHOTO = { ...TEXT, type: "text", text: "HARBOUR", x: 0.5, y: 0.3 };
const LENSES = { "wide.jpg": "RF16mm F2.8 STM", "long.jpg": "RF100-400mm F5.6-8 IS USM" };
const IN_MARGIN = { ...TEXT, type: "text", text: "CAPTION", x: 0.5, y: 0.98 };

let ctx;
let dir;
let photo; // its asset id
const inDir = (name) => path.join(dir, name);
const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const testApi = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

// What a tool that refuses says.
async function refusal(name, args) {
  const result = await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args });
  expect(result.isError, result.content[0].text.slice(0, 300)).toBe(true);
  return result.content[0].text;
}

const frame = async (id, template, options = {}) => (await tool("apply_frame", { asset_ids: [id], template, ...options })).results[0];
const recipeOf = async (id) => (await tool("get_edit_recipe", { asset_id: id })).recipe;
const nodesOf = (recipe) => recipe.doc.artboards[0].children.flatMap((node) => [node, ...(node.children ?? [])]);
const textOf = (recipe, words) => nodesOf(recipe).find(({ text }) => text === words);

async function pixelsOf(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
// The mean difference of two files' channels, 0 to 255; their sizes are the same.
async function apart(a, b) {
  const [one, other] = [await pixelsOf(a), await pixelsOf(b)];
  expect([other.width, other.height]).toEqual([one.width, one.height]);
  let sum = 0;
  for (let i = 0; i < one.data.length; i += 1) sum += Math.abs(one.data[i] - other.data[i]);
  return sum / one.data.length;
}
// The files are JPEGs drawn by a GPU: the same edit comes to far less than a word more.
const SAME = 0.05;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "mcp-layer-document", catalogFixture: "empty" });
  dir = path.join(ctx.userDataDir, "photos");
  fs.mkdirSync(dir);
  const plain = (name, width, height, background) => sharp({ create: { width, height, channels: 3, background } }).jpeg().toFile(inDir(name));
  await plain("harbour.jpg", WIDTH, HEIGHT, "#4a78a0");
  await plain("bridge.jpg", WIDTH, HEIGHT, "#a0784a");
  await plain("tower.jpg", HEIGHT, WIDTH, "#789a50");
  for (const [name, LensModel] of Object.entries(LENSES)) {
    await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: "#4a78a0" } })
      .withExif({ IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { LensModel } }).jpeg().toFile(inDir(name));
  }
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  photo = await assetOf(inDir("harbour.jpg"));
  // Beside the photos, and no photo of the library.
  await sharp({ create: { width: 80, height: 80, channels: 4, background: "#ffcc00" } }).png().toFile(inDir("star.png"));
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("an edit is read back, one thing in it changed, and drawn again with that thing changed and nothing twice", async () => {
  test.setTimeout(120_000);
  const edit = (layers) => tool("edit_asset", { asset_id: photo, geometry: { crop: CROP }, canvas: { pad: { bottom: PAD } }, layers });
  const first = await edit([ON_PHOTO, IN_MARGIN]);
  expect([first.width, first.height, first.recipe_error]).toEqual([1200, 960, undefined]);
  expect((await tool("get_asset", { asset_id: first.new_asset_id })).edit_source).toEqual({ asset_id: photo, name: "harbour.jpg", slice: null });

  const read = await tool("get_edit_recipe", { asset_id: first.new_asset_id });
  expect(read).toMatchObject({
    asset_id: first.new_asset_id, sources: [{ asset_id: photo, missing: false, changed: false }], read_only: null, output_changed: false, slice: null,
  });
  const { recipe } = read;
  expect(textOf(recipe, "HARBOUR").anchor).toBeTruthy(); // on the photo
  expect(textOf(recipe, "CAPTION").place).toBeTruthy(); // in the margin

  // As it is, it is the same picture: with the file's id, or the original's.
  const again = await tool("edit_asset", { asset_id: first.new_asset_id, recipe });
  expect(again).toMatchObject({ source_asset_id: first.new_asset_id, original_asset_id: photo, rebased: true, width: 1200, height: 960 });
  expect(await apart(again.path, first.path)).toBeLessThan(SAME);
  const direct = await tool("edit_asset", { asset_id: photo, recipe: recipe.doc });
  expect(direct.rebased).toBeUndefined();
  expect(await apart(direct.path, first.path)).toBeLessThan(SAME);

  // Other words: the picture of an edit that had them from the start. Drawn over the file,
  // the first ones would be under them.
  textOf(recipe, "HARBOUR").text = "PIER";
  const changed = await tool("edit_asset", { asset_id: first.new_asset_id, recipe });
  expect(changed.rebased).toBe(true);
  const fromTheStart = await edit([{ ...ON_PHOTO, text: "PIER" }, IN_MARGIN]);
  expect(await apart(changed.path, fromTheStart.path)).toBeLessThan(SAME);
  expect(await apart(changed.path, first.path)).toBeGreaterThan(4 * SAME); // and that is seen

  // It is an edit of the original like the first, made from it.
  const second = await tool("get_edit_recipe", { asset_id: changed.new_asset_id });
  expect(second.sources).toEqual([{ sid: "s1", asset_id: photo, via: null, in_use: true, missing: false, changed: false }]);
  expect(second.recipe.provenance).toMatchObject({ via: "agent", derivedFrom: first.new_asset_id });
  expect(textOf(second.recipe, "PIER")).toBeTruthy();
  expect(textOf(second.recipe, "HARBOUR")).toBeUndefined();
  const family = await tool("get_asset", { asset_id: photo });
  expect(JSON.stringify(family)).toContain(changed.new_asset_id);
});

test("words that say what the photo's data does are another photo's on that, and the text's own once they are changed", async () => {
  test.setTimeout(120_000);
  const [wide, long] = [await assetOf(inDir("wide.jpg")), await assetOf(inDir("long.jpg"))];
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  await openEditorOn(ctx.window, rows.find(({ asset_id: id }) => id === wide));
  await waitForEditor(ctx.window);
  await pickTool(ctx.window, "frame");
  const template = ctx.window.locator('[data-frame-template="margin-gold"] button').first();
  await template.click();
  // It is on, and what it can say of the photo is under it, in the same panel.
  await expect(template).toHaveAttribute("aria-current", "true");
  expect(await panelOf(ctx.window)).toBe("frame");
  await testApi("waitForRender");
  await ctx.window.locator("[data-token='lens_model']").click();
  await expect.poll(async () => JSON.stringify(await testApi("getDocument"))).toContain('"bind":{"content":"{lens_model}"');
  await testApi("saveAs", inDir("wide-lens.jpg"));
  await closeEditor(ctx.window);
  const saved = await assetOf(inDir("wide-lens.jpg"));

  const withWords = async (id, change) => {
    const recipe = await recipeOf(saved);
    const words = textOf(recipe, LENSES["wide.jpg"]);
    expect(words.bind).toMatchObject({ content: "{lens_model}", resolved: LENSES["wide.jpg"] });
    Object.assign(words, change);
    const made = await tool("edit_asset", { asset_id: id, recipe });
    expect(made.note).toBeUndefined();
    return made;
  };
  const typed = (id, text) => withWords(id, { text, bind: null });
  expect(await apart((await withWords(long, {})).path, (await typed(long, LENSES["long.jpg"])).path)).toBeLessThan(SAME);
  const changed = await withWords(saved, { text: "FIFTY" });
  expect(await apart(changed.path, (await typed(saved, "FIFTY")).path)).toBeLessThan(SAME);
  expect(textOf(await recipeOf(changed.new_asset_id), "FIFTY").bind).toBe(null);
  expect(await apart(changed.path, (await withWords(saved, {})).path)).toBeGreaterThan(2 * SAME); // and that is seen
});

test("an edit is put on another photo of the shape, and not on one of another", async () => {
  test.setTimeout(90_000);
  const [bridge, tower] = [await assetOf(inDir("bridge.jpg")), await assetOf(inDir("tower.jpg"))];
  const layers = [ON_PHOTO];
  const made = await tool("edit_asset", { asset_id: photo, geometry: { crop: CROP }, layers });
  const recipe = await recipeOf(made.new_asset_id);
  const onBridge = await tool("edit_asset", { asset_id: bridge, recipe });
  expect(onBridge.rebased).toBeUndefined();
  const itself = await tool("edit_asset", { asset_id: bridge, geometry: { crop: CROP }, layers });
  expect(await apart(onBridge.path, itself.path)).toBeLessThan(SAME);
  expect((await tool("get_edit_recipe", { asset_id: onBridge.new_asset_id })).sources[0].asset_id).toBe(bridge);
  expect(await refusal("edit_asset", { asset_id: tower, recipe })).toContain("is of a photo 1.500 wide to its height, and this one is 0.667 (1000 × 1500)");
});

test("a new layer: a picture of the library's folders, and words that say no font or size", async () => {
  test.setTimeout(90_000);
  const made = await tool("edit_asset", { asset_id: photo, layers: [ON_PHOTO] });
  const recipe = await recipeOf(made.new_asset_id);
  const [picture] = recipe.doc.artboards[0].children;
  picture.children.push(
    { id: "star", type: "image", source: { kind: "file", path: inDir("star.png") }, anchor: { u: 0.8, v: 0.8 }, scale: 0.1 },
    { id: "note", type: "text", text: "new", anchor: { u: 0.2, v: 0.8 } },
  );
  const more = await tool("edit_asset", { asset_id: made.new_asset_id, recipe });
  const { data, width } = await pixelsOf(more.path);
  const at = (x, y) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  const [r, g, b] = at(WIDTH * 0.8, HEIGHT * 0.8);
  expect(r > 240 && g > 190 && b < 30, `the star: ${[r, g, b]}`).toBe(true);
  // White, somewhere in where the words are: they are there.
  let lightest = 0;
  for (let y = HEIGHT * 0.7; y < HEIGHT * 0.9; y += 2) for (let x = WIDTH * 0.1; x < WIDTH * 0.3; x += 2) lightest = Math.max(lightest, Math.min(...at(x, y)));
  expect(lightest).toBeGreaterThan(230);
  // The picture is kept with the library, and read back without its path.
  const again = await recipeOf(more.new_asset_id);
  expect(nodesOf(again).find(({ id }) => id === "star").source).toMatchObject({ kind: "asset", ext: "png" });
  expect(await apart((await tool("edit_asset", { asset_id: more.new_asset_id, recipe: again })).path, more.path)).toBeLessThan(SAME);

  // Written over by another program since, it is drawn as it is now; and of words that are
  // outside the picture it is said that they are.
  await sharp({ create: { width: 80, height: 80, channels: 4, background: "#0022ff" } }).png().toFile(inDir("star.png"));
  picture.children.push({ id: "far", type: "text", text: "far", anchor: { u: 3, v: 0.5 } });
  const since = await tool("edit_asset", { asset_id: made.new_asset_id, recipe });
  const now = (await pixelsOf(since.path)).data.subarray((HEIGHT * 0.8 * width + WIDTH * 0.8) * 3).subarray(0, 3);
  expect(now[0] < 30 && now[2] > 230, `the star: ${[...now]}`).toBe(true);
  expect(since.note).toBe('Nothing is seen of layer "far": it is outside the picture.');
});

test("a frame on a file with one goes in its place, and twice is once", async () => {
  test.setTimeout(120_000);
  const plain = await frame(photo, "margin-gold");
  expect(plain.error).toBeUndefined();
  expect(plain).not.toHaveProperty("rebased");
  const other = await frame(photo, "bar-id", { ratio: "1:1" });

  const replaced = await frame(other.new_asset_id, "margin-gold");
  expect(replaced).toMatchObject({ source_asset_id: other.new_asset_id, original_asset_id: photo, rebased: true, width: plain.width, height: plain.height });
  expect(replaced).not.toHaveProperty("reason");
  expect(await apart(replaced.path, plain.path)).toBeLessThan(SAME);
  const twice = await frame(replaced.new_asset_id, "margin-gold");
  expect(twice.rebased).toBe(true);
  expect(await apart(twice.path, plain.path)).toBeLessThan(SAME);
  expect(nodesOf(await recipeOf(twice.new_asset_id)).filter(({ type }) => type === "instance")).toHaveLength(1);

  // The words of an edit stay on the photo in it.
  const worded = await tool("edit_asset", { asset_id: photo, layers: [ON_PHOTO] });
  const framed = await frame(worded.new_asset_id, "bar-id");
  expect(framed.rebased).toBe(true);
  const reframed = await frame(framed.new_asset_id, "margin-gold");
  expect(reframed).toMatchObject({ rebased: true, width: plain.width, height: plain.height });
  expect(textOf(await recipeOf(reframed.new_asset_id), "HARBOUR")).toBeTruthy();
  expect(await apart(reframed.path, plain.path)).toBeGreaterThan(4 * SAME);
});

test("margins and a caption that are no template's are not taken apart", async () => {
  test.setTimeout(90_000);
  const own = await tool("edit_asset", { asset_id: photo, canvas: { pad: { bottom: PAD } }, layers: [IN_MARGIN] });
  const framed = await frame(own.new_asset_id, "margin-gold");
  expect(framed).toMatchObject({ rebased: false, reason: expect.stringContaining("are not a template's, and are kept") });
  expect(framed.error).toBeUndefined();
  // The picture with its margin in the frame: as large as a photo of that size is framed.
  expect(framed.height).toBeGreaterThan(own.height);
  expect((await tool("get_edit_recipe", { asset_id: framed.new_asset_id })).sources[0].asset_id).toBe(own.new_asset_id);
});

test("a frame, words on it, and a frame again: the first is in the picture, and that is said", async () => {
  test.setTimeout(90_000);
  const framed = await frame(photo, "bar-id");
  const worded = await tool("add_text", { asset_id: framed.new_asset_id, text: "SOLD" });
  expect(worded.recipe_error).toBeUndefined();
  const again = await frame(worded.new_asset_id, "margin-gold");
  expect(again).toMatchObject({ rebased: false, reason: expect.stringContaining("has a frame of its own") });
  expect(again.height).toBeGreaterThan(framed.height);
});

test("a file that has changed since is framed as it is, and that is said", async () => {
  test.setTimeout(90_000);
  const framed = await frame(photo, "bar-id");
  await sharp({ create: { width: 600, height: 400, channels: 3, background: "#333333" } }).jpeg().toFile(framed.path);
  expect((await tool("get_edit_recipe", { asset_id: framed.new_asset_id })).output_changed).toBe(true);
  expect(await frame(framed.new_asset_id, "margin-gold")).toMatchObject({ rebased: false, reason: expect.stringContaining("the file has changed since it was saved") });
});

test("one panel of a split photo gets no frame, and its recipe is the whole picture's", async () => {
  test.setTimeout(120_000);
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  await openEditorOn(ctx.window, rows.find(({ asset_id: id }) => id === photo));
  await waitForEditor(ctx.window);
  await testApi("loadRecipe", { geometry: { crop: CROP } });
  const panels = await testApi("exportSplit", dir, false);
  await closeEditor(ctx.window);
  const panel = await assetOf(panels[0].path);
  expect((await frame(panel, "margin-gold")).error).toBe(`Asset ${panel} is panel 1 of ${panels.length} of a split photo, and a frame goes on a whole one: frame its original, asset ${photo}.`);
  const { recipe, slice } = await tool("get_edit_recipe", { asset_id: panel });
  expect(slice).toEqual({ index: 0, count: panels.length });
  const whole = await tool("edit_asset", { asset_id: panel, recipe });
  expect(whole).toMatchObject({ rebased: true, width: 1200, height: 800, note: expect.stringContaining("one panel of a split photo") });
});

test("what can't be drawn is refused with where in the recipe it is, and nothing is written", async () => {
  test.setTimeout(60_000);
  const made = await tool("edit_asset", { asset_id: photo, layers: [ON_PHOTO] });
  const recipe = await recipeOf(made.new_asset_id);
  const derived = path.dirname(made.path);
  const before = fs.readdirSync(derived).sort();
  const outside = path.join(ctx.userDataDir, "private.png");
  await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toFile(outside);
  const spoilt = async (change) => {
    const bad = JSON.parse(JSON.stringify(recipe));
    change(bad.doc.artboards[0].children[0], bad);
    return refusal("edit_asset", { asset_id: made.new_asset_id, recipe: bad });
  };
  const image = (source) => ({ id: "x", type: "image", source, anchor: { u: 0.5, v: 0.5 }, scale: 0.1 });
  const at = "recipe.doc.artboards[0].children[0]";
  expect(await spoilt((node) => node.adjustments.push({ id: "e", kind: "exposure", v: 1, enabled: true, mask: null, strength: 1 }))).toContain(`${at}.adjustments[0]: `);
  expect(await spoilt((node) => node.children.push(image({ kind: "asset", sha1: "../../../catalog", ext: "png" })))).toContain(`${at}.children[1].source: `);
  expect(await spoilt((node) => node.children.push(image({ kind: "file", path: "star.png" })))).toContain(`${at}.children[1].source: `);
  expect(await spoilt((node) => node.children.push(image({ kind: "file", path: "/etc/hosts" })))).toContain(`${at}.children[1].source: no picture this library can use`);
  expect(await spoilt((node) => node.children.push(image({ kind: "blob", sha1: "b" })))).toContain(`${at}.children[1].source: `);
  expect(await spoilt((node) => node.children.push({ ...node.children[0] }))).toContain(`${at}.children[1]: `);
  // What would be drawn otherwise than it says: a name of another tool's, a fraction, a word for a
  // colour, a camera there is no picture of.
  expect(await spoilt((node) => { node.children[0].size = 0.1; })).toContain(`${at}.children[0].size: `);
  expect(await spoilt((node) => { node.children[0].opacity = 0.5; })).toContain(`${at}.children[0].opacity: an opacity is a number from 0 to 100`);
  expect(await spoilt((node) => { node.children[0].fillColor = "reddish"; })).toContain('children[0].fillColor is "reddish", and a colour is #rrggbb');
  const { new_asset_id: framed, path: framedPath } = await frame(photo, "bar-id");
  const withCamera = await recipeOf(framed);
  withCamera.doc.artboards[0].children.find(({ type }) => type === "instance").params.mockup = { id: "no-such-camera" };
  expect(await refusal("edit_asset", { asset_id: framed, recipe: withCamera })).toContain('around the camera "no-such-camera"');
  before.push(path.basename(framedPath));
  before.sort();
  // More than a recipe holds, less than a request may.
  expect(await spoilt((node) => { node.children = Array.from({ length: 2000 }, (_, i) => ({ ...node.children[0], id: `t${i}` })); })).toContain("(too-large)");
  expect(await refusal("edit_asset", { asset_id: made.new_asset_id, recipe: { doc: 1 } })).toContain("get_edit_recipe");
  expect(await refusal("edit_asset", { asset_id: made.new_asset_id, recipe, layers: [ON_PHOTO] })).toContain("A recipe is the whole edit");
  expect(fs.readdirSync(derived).sort()).toEqual(before);
  // A photo as it was imported has none, and that is no error.
  expect(await tool("get_edit_recipe", { asset_id: photo })).toMatchObject({ recipe: null, note: expect.stringContaining("no edit stored") });
});

test("show_in_app opens the original with the edit on it, for the user to write over the file, or says why not", async () => {
  test.setTimeout(120_000);
  const { new_asset_id: id, path: file } = await frame(photo, "bar-id");
  const show = (shown) => tool("show_in_app", { asset_ids: [shown], view: "editor" });
  const button = (name) => ctx.window.getByRole("button", { name, exact: true });
  expect(await show(id)).toEqual({ opened: "editor", asset_id: id, editing: "original", reason: null });
  await waitForEditor(ctx.window, { preview: true });
  expect((await testApi("getDocument")).sources.s1.assetId).toBe(photo);

  await testApi("addTextLayer", "ADDED");
  await dismissToasts(ctx.window);
  await button("Overwrite").click();
  await ctx.window.locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite" }).click();
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: /^Saved/ })).toHaveCount(1, { timeout: 30_000 });
  await closeEditor(ctx.window);
  expect(await assetOf(file)).toBe(id);
  const { recipe, output_changed: isChanged } = await tool("get_edit_recipe", { asset_id: id });
  expect(isChanged).toBe(false);
  expect(textOf(recipe, "ADDED")).toBeTruthy();
  expect(nodesOf(recipe).filter(({ type }) => type === "instance")).toHaveLength(1);

  await sharp({ create: { width: 600, height: 400, channels: 3, background: "#333333" } }).jpeg().toFile(file);
  expect(await show(id)).toEqual({
    opened: "editor", asset_id: id, editing: "file",
    reason: "The saved file is open, not its original with the edit on it: the file has changed since it was saved.",
  });
  await waitForEditor(ctx.window);
  await closeEditor(ctx.window);
  expect(await show(photo)).toEqual({ opened: "editor", asset_id: photo, editing: "file", reason: null });
  await waitForEditor(ctx.window);
  await closeEditor(ctx.window);
});
