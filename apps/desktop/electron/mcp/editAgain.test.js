// The tools on a file that was saved with its edit: get_edit_recipe reads it, edit_asset draws
// a recipe on the original or the asset it is given with, apply_frame puts another frame in
// place of the one it has or says why not, show_in_app says what was opened. Through the real
// JSON-RPC endpoint, with a fake library and renderer: what the recipe itself may be is
// givenRecipe.test.js's, what is drawn is e2e 219's.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRecipe, storedDoc } = require("../../shared/editRecipe.mjs");
const { createMcpServer } = require("./server");
const { WHY } = require("./editAgain");
const { fingerprintOf } = require("../editRecipes");
const { framed } = require("../../shared/fixtures/edit-document.json");

const HASH = "a".repeat(40);
const PRINT = { size: 10, mtimeMs: 1, quick: "0".repeat(40) };

// The framed example without its LUT and with nothing behind the subject, of the photo `assetId`.
function docOf(assetId, { frame = true } = {}) {
  const doc = JSON.parse(JSON.stringify(framed));
  const [board] = doc.artboards;
  const [photo] = board.children;
  photo.children = photo.children.filter(({ type }) => type === "text").map((text) => ({ ...text, occlusion: null }));
  photo.adjustments = [];
  if (!frame) {
    board.children = [photo];
    doc.components = {};
    board.size.pad = { top: 0, right: 0, bottom: 0, left: 0 };
  }
  return storedDoc(doc, { sources: { s1: { assetId, path: `/photos/${assetId}.jpg`, rendition: "original", fingerprint: PRINT, orientation: 1 } } });
}
const recipeOf = (doc, { slice = null, format = "jpeg", maskKeys = { s1: { renditionKey: "r", modelKey: "m" } } } = {}) => createRecipe({
  doc, file: { format, quality: 90, width: 100, height: 100, slice, fingerprint: PRINT }, render: { route: "canvas", app: "0.6.0", maskKeys },
});

/**
 * A server on a library of `original` and `out`, saved from it by `recipe`.
 * @param {object} options
 *   recipe: out's; null for none. answer: what of getEditRecipe's answer is otherwise
 *   refusal: the renderer's word on whether the frame can be replaced; cannot: what it
 *   answers for one it couldn't draw; more: other assets, { [id]: { recipe, source } };
 *   made: what of its answer for one it drew is otherwise
 */
async function server(t, { recipe = recipeOf(docOf("original")), answer = {}, refusal = null, cannot = null, view = null, more = {}, made = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-again-"));
  const file = (name) => path.join(dir, name);
  fs.writeFileSync(file("raw.dng"), "a RAW");
  const photo = (id, name, edit = null) => ({ asset_id: id, asset_type: "image", image_path: file(name), image_metadata: { camera_model: id }, raw_metadata: null, edit_source: edit });
  const assets = {
    original: photo("original", "IMG_1.jpg"),
    other: photo("other", "IMG_2.jpg"),
    raw: { ...photo("raw", "raw.dng"), asset_type: "raw" },
    out: photo("out", "IMG_1_edit.jpg", recipe && { asset_id: "original", name: "IMG_1.jpg", slice: recipe.file.slice }),
    ...Object.fromEntries(Object.keys(more).map((id) => [id, photo(id, `${id}.jpg`)])),
  };
  const recipes = { out: recipe && { recipe, source: answer.source?.assetId ?? "original" }, ...more };
  const asked = [];
  const mcp = createMcpServer({
    catalog: { state: () => ({ currentCatalogPath: dir, catalogHasDb: () => true }) },
    commands: {
      async assetDetail({ assetId }) {
        if (!assets[assetId]) throw new Error(`Unknown export asset: ${assetId}`);
        return assets[assetId];
      },
      getAssetLocation: async () => null,
      listRepaintHistory: async () => [],
      ensureHdPreviews: async () => null,
      getEditRecipe: async (id) => (assets[id] ? { asset_id: id, recipe_text: recipes[id] ? JSON.stringify(recipes[id].recipe) : null, source: recipes[id] ? { asset_id: recipes[id].source } : null } : null),
      renderRawFull: async (_raw, target) => { fs.writeFileSync(target, "a render"); return { renderer: "libraw" }; },
    },
    tasks: {},
    platform: "darwin",
    nativeBin: dir,
    getUserDataPath: () => file("user-data"),
    media: { isAllowedMediaPathLoaded: async (at) => at.startsWith(dir) },
    services: {
      luts: { read: async () => ({ text: "", hash: HASH }), idOfHash: async () => null },
      editRecipes: {
        getEditRecipe: async (id) => recipes[id] && {
          assetId: id, recipe: recipes[id].recipe, doc: recipes[id].recipe.doc, readOnly: null,
          output: { path: assets[id].image_path, version: "1", changed: false },
          source: { assetId: "original", assetType: "image", path: assets.original.image_path, state: "present", version: "1", changed: false },
          missing: [], lut: null, ...answer,
        },
      },
    },
    agentBridge: {
      requireWindow() {},
      revealAssetsInApp: async () => ({}),
      async askRenderer(kind, payload) {
        asked.push({ kind, payload });
        if (kind === "reframe") return { refusal };
        if (kind === "frameCheck") return {};
        if (kind === "open_view") return view;
        if (cannot && payload.document) return { cannot };
        return { asset: { asset_id: `new${asked.length}` }, saved_path: payload.savePath, width: 64, height: 48, recipe: { stored: true }, ...made };
      },
    },
  }, { port: 0 });
  await mcp.start();
  t.after(async () => {
    await new Promise((resolve) => mcp.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function call(name, args) {
    const res = await fetch(`http://127.0.0.1:${mcp.server.address().port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    const [{ text }] = result.content;
    return result.isError ? { error: text.replace(/^Error: /, "") } : JSON.parse(text);
  }
  const drawn = () => asked.filter(({ kind }) => kind === "edit" || kind === "frame").map(({ payload }) => payload);
  return { call, asked, drawn, assets, dir };
}
const nameOf = (file) => path.basename(file);

// ── get_edit_recipe ──────────────────────────────────────────────────────────

test("get_edit_recipe gives the recipe as it is stored, and what there is of its photo now", async (t) => {
  const recipe = recipeOf(docOf("original"));
  const { call } = await server(t, { recipe });
  assert.deepEqual(await call("get_edit_recipe", { asset_id: "out" }), {
    asset_id: "out", sources: [{ asset_id: "original", missing: false, changed: false }],
    recipe, read_only: null, output_changed: false, slice: null,
  });
  assert.deepEqual((await call("get_asset", { asset_id: "out" })).edit_source, { asset_id: "original", name: "IMG_1.jpg", slice: null });
});

test("a text bound to the photo's data is given with what it said, for edit_asset to tell words that were changed", async (t) => {
  const doc = docOf("original");
  const [photo] = doc.artboards[0].children;
  // As a text of a frame's that was made a layer of its own is stored.
  photo.children = [{ ...photo.children[0], text: "50mm", bind: { exif: { fields: ["focal"], labeled: false }, from: "driver" } }];
  const { call, drawn } = await server(t, { recipe: recipeOf(doc) });
  const given = async (text) => {
    const { recipe } = await call("get_edit_recipe", { asset_id: "out" });
    const [words] = recipe.doc.artboards[0].children[0].children;
    assert.equal(words.bind.resolved, "50mm");
    if (text) words.text = text;
    await call("edit_asset", { asset_id: "out", recipe });
    return drawn().at(-1).document.artboards[0].children[0].children[0];
  };
  assert.deepEqual((await given()).bind, { exif: { fields: ["focal"], labeled: false }, from: "driver", resolved: "50mm" });
  const changed = await given("Fifty");
  assert.deepEqual([changed.text, changed.bind], ["Fifty", null]);
});

test("get_edit_recipe says what is gone, changed, a slice, or not to be drawn here", async (t) => {
  const slice = { index: 1, count: 3 };
  const gone = await server(t, {
    recipe: recipeOf(docOf("original"), { slice }),
    answer: { source: null, output: { path: "/x", version: "2", changed: true }, readOnly: { reason: "newer-recipe", at: "v", code: "newer-recipe" } },
  });
  const { recipe: _recipe, ...said } = await gone.call("get_edit_recipe", { asset_id: "out" });
  assert.deepEqual(said, {
    asset_id: "out", sources: [{ asset_id: "original", missing: true, changed: null }],
    read_only: { reason: "newer (newer-recipe)", at: "v" }, output_changed: true, slice,
  });
  // No depth helper in this native/bin: what the main process read without knowing it.
  const { read_only: readOnly } = await (await server(t)).call("get_edit_recipe", { asset_id: "out" });
  assert.equal(readOnly, null);
  const doc = docOf("original");
  doc.artboards[0].children[0].children[0].occlusion = { mask: "depth", invert: false, z: 0.4 };
  const here = await (await server(t, { recipe: recipeOf(doc) })).call("get_edit_recipe", { asset_id: "out" });
  assert.deepEqual(here.read_only, { reason: "unsupported (mask-unavailable)", at: "doc.artboards[0].children[0].children[0].occlusion" });
});

test("get_edit_recipe of a photo without one says why, and is an error only for no asset", async (t) => {
  const { call } = await server(t);
  const { note, ...none } = await call("get_edit_recipe", { asset_id: "original" });
  assert.deepEqual(none, { asset_id: "original", sources: [], recipe: null, read_only: null, output_changed: false, slice: null });
  assert.match(note, /^This file has no edit stored: /);
  assert.match((await call("get_edit_recipe", { asset_id: "nothing" })).error, /Unknown export asset/);
});

// ── edit_asset by a recipe ───────────────────────────────────────────────────

test("a recipe with the file it was read of is drawn on that file's original, and says so", async (t) => {
  const recipe = recipeOf(docOf("original"));
  const { call, drawn, assets } = await server(t, { recipe });
  const made = await call("edit_asset", { asset_id: "out", recipe });
  const [payload] = drawn();
  assert.equal(payload.pixelPath, assets.original.image_path);
  assert.equal(payload.originPath, assets.original.image_path);
  assert.equal(payload.assetId, "original");
  assert.equal(payload.derivedFrom, "out");
  assert.deepEqual(payload.exifItem, { image_metadata: { camera_model: "original" }, raw_metadata: null });
  assert.ok(!("madeOnExif" in payload));
  assert.equal(payload.document.schema, "afterframe.edit");
  assert.equal(payload.quality, 90); // the file's own
  assert.match(nameOf(payload.savePath), /^IMG_1_edit_[\d_]+\.jpg$/);
  assert.deepEqual([made.source_asset_id, made.original_asset_id, made.rebased], ["out", "original", true]);
});

test("with the original, or another photo, it is drawn on that one", async (t) => {
  const recipe = recipeOf(docOf("original"), { format: "png" });
  const { call, drawn, assets } = await server(t, { recipe });
  const made = await call("edit_asset", { asset_id: "original", recipe });
  assert.equal(made.rebased, undefined);
  assert.equal(made.source_asset_id, "original");
  await call("edit_asset", { asset_id: "other", recipe: recipe.doc, quality: 70, format: "jpeg" });
  const [first, second] = drawn();
  assert.deepEqual([first.pixelPath, first.derivedFrom, nameOf(first.savePath).endsWith(".png")], [assets.original.image_path, undefined, true]);
  assert.deepEqual([second.pixelPath, second.quality, nameOf(second.savePath).endsWith(".jpg")], [assets.other.image_path, 70, true]);
  // On another photo a logo on it is that one's camera's: the renderer is told whose it was.
  assert.ok(!("madeOnExif" in first));
  assert.deepEqual([second.exifItem, second.madeOnExif].map((item) => item.image_metadata.camera_model), ["other", "original"]);
  // A recipe of another photo, put on a file that is an edit: on the file, as on any photo.
  const elsewhere = await call("edit_asset", { asset_id: "out", recipe: recipeOf(docOf("other")) });
  assert.equal(elsewhere.rebased, undefined);
  assert.equal(drawn()[2].pixelPath, assets.out.image_path);
  // Nobody knows by now, where the photo it is of is not in the library any more, or it says none.
  for (const of of ["deleted", null]) await call("edit_asset", { asset_id: "other", recipe: docOf(of) });
  for (const { madeOnExif } of drawn().slice(3)) assert.deepEqual(madeOnExif, { image_metadata: undefined, raw_metadata: undefined });
});

test("the original is known by the id it had when the file was saved, too", async (t) => {
  const recipe = recipeOf(docOf("before"));
  const { call, drawn, assets } = await server(t, { recipe });
  assert.equal((await call("edit_asset", { asset_id: "out", recipe })).rebased, true);
  assert.equal(drawn()[0].pixelPath, assets.original.image_path);
});

test("where the original can't be read, the edit is not put on the file a second time", async (t) => {
  const recipe = recipeOf(docOf("original"));
  for (const [source, why] of [
    [null, WHY.notInLibrary],
    [{ assetId: "original", state: "missing" }, WHY.missing],
    [{ assetId: "original", state: "unknown" }, WHY.offline],
  ]) {
    const { call, drawn } = await server(t, { recipe, answer: { source } });
    const { error } = await call("edit_asset", { asset_id: "out", recipe });
    assert.ok(error.includes(`can't be drawn: ${why}.`), error);
    assert.deepEqual(drawn(), []);
  }
  const changed = await server(t, { recipe, answer: { source: { assetId: "original", state: "present", changed: true } } });
  assert.match((await changed.call("edit_asset", { asset_id: "out", recipe })).note, /^The original has changed since/);
});

test("that the original has changed is said where it is named itself, too", async (t) => {
  const { call, assets } = await server(t);
  fs.writeFileSync(assets.original.image_path, "a photo");
  const doc = docOf("original");
  const noteWith = async (fingerprint, assetId = "original") => {
    doc.sources.s1.fingerprint = fingerprint;
    return (await call("edit_asset", { asset_id: assetId, recipe: doc })).note;
  };
  assert.match(await noteWith(PRINT), /^The original has changed since the recipe was stored/);
  assert.equal(await noteWith(await fingerprintOf(assets.original.image_path)), undefined);
  assert.equal(await noteWith(null), undefined); // it says nothing of the file
  assert.equal(await noteWith(PRINT, "other"), undefined); // it is of another photo
  fs.rmSync(assets.original.image_path);
  assert.equal(await noteWith(PRINT), undefined);
});

test("a recipe is the whole edit, and what is refused of it is refused before a photo is looked up", async (t) => {
  const recipe = recipeOf(docOf("original"));
  const { call, asked } = await server(t, { recipe });
  for (const more of [{ geometry: {} }, { canvas: {} }, { layers: [] }]) {
    assert.match((await call("edit_asset", { asset_id: "nothing", recipe, ...more })).error, /^A recipe is the whole edit/);
  }
  assert.match((await call("edit_asset", { asset_id: "nothing", recipe: null })).error, /^recipe: a recipe is get_edit_recipe's/);
  assert.match((await call("edit_asset", { asset_id: "nothing", recipe, quality: 0 })).error, /^quality is a whole number/);
  const doc = docOf("original");
  doc.artboards[0].children[0].adjustments = [{ id: "a", kind: "exposure", v: 1, enabled: true, mask: null, strength: 1 }];
  assert.match((await call("edit_asset", { asset_id: "nothing", recipe: recipeOf(doc) })).error, /^recipe\.doc\.artboards\[0\]\.children\[0\]\.adjustments\[0\]: /);
  assert.deepEqual(asked, []);
});

test("what is said of a slice's recipe, and of one drawn without the depth", async (t) => {
  const doc = docOf("original");
  const { call, drawn } = await server(t);
  assert.match((await call("edit_asset", { asset_id: "original", recipe: recipeOf(doc, { slice: { index: 0, count: 2 } }) })).note, /one panel of a split photo/);
  await call("edit_asset", { asset_id: "original", recipe: recipeOf(doc, { maskKeys: null }) });
  assert.deepEqual(drawn().map(({ needsDepth }) => needsDepth), [true, false]);
});

test("a RAW is drawn from its neutral render where the recipe was made on that, and not from its preview instead", async (t) => {
  const doc = docOf("raw");
  doc.sources.s1.rendition = "raw-neutral";
  const { call, drawn, dir } = await server(t);
  const made = await call("edit_asset", { asset_id: "raw", recipe: doc });
  const [payload] = drawn();
  assert.equal(path.dirname(payload.pixelPath), path.join(dir, "user-data", "raw-edit-cache"));
  assert.deepEqual([payload.neutral, payload.source, made.source], [true, "full-render", "full-render"]);
  fs.rmSync(path.join(dir, "raw.dng"));
  assert.match((await call("edit_asset", { asset_id: "raw", recipe: doc })).error, /the RAW could not be rendered for its LUT/);
  assert.equal(drawn().length, 1);
});

test("a RAW that was saved with its LUT on the camera's own picture is drawn on that again; one that gets a LUT is not", async (t) => {
  const lut = { id: "lut-1", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.7, lut: { id: "k2383", name: "Kodak 2383", input: "display" } };
  const graded = (hash) => {
    const doc = docOf("raw");
    doc.sources.s1.rendition = "raw-hd";
    doc.artboards[0].children[0].adjustments = [{ ...lut, lut: { ...lut.lut, ...(hash && { hash }) } }];
    return doc;
  };
  const plain = docOf("raw");
  plain.sources.s1.rendition = "raw-hd";
  // `out` was saved from the RAW: by its id, and by the RAW's own.
  const neutralFor = async (stored, assetId, doc) => {
    const { call, drawn, assets } = await server(t, { recipe: recipeOf(stored), answer: { source: { assetId: "raw", state: "present", changed: false } } });
    assert.equal((await call("edit_asset", { asset_id: assetId, recipe: doc })).error, undefined);
    assert.equal(drawn()[0].originPath, assets.raw.image_path);
    return !!drawn()[0].neutral;
  };
  assert.equal(await neutralFor(graded(HASH), "out", graded(HASH)), false);
  assert.equal(await neutralFor(graded(HASH), "raw", graded(HASH)), false);
  // Put in by the agent: whatever it says of a hash, where the file's own recipe is there to ask.
  assert.equal(await neutralFor(plain, "out", graded()), true);
  assert.equal(await neutralFor(plain, "out", graded(HASH)), true);
  assert.equal(await neutralFor(plain, "raw", graded()), true);
  // One of another photo's is new to this one.
  const others = graded(HASH);
  others.sources.s1.assetId = "other";
  assert.equal(await neutralFor(plain, "raw", others), true);
});

test("what is not to be seen on the file is said: layers by name, and pictures that could not be drawn", async (t) => {
  const recipe = recipeOf(docOf("original"));
  const note = async (made, tool = "edit_asset", args = { asset_id: "original", recipe }) => (await server(t, { recipe, made })).call(tool, args);
  assert.equal((await note({})).note, undefined);
  assert.equal((await note({ unseen: [{ id: "far", why: "outside" }, { id: "t", why: "empty" }, { id: "gone", why: "outside" }, { id: "mark", why: "noLogo" }] })).note,
    'Nothing is seen of layer "t": there are no words in it on this photo. Nothing is seen of layer "far", "gone": it is outside the picture. Nothing is seen of layer "mark": the photo\'s camera has no logo.');
  assert.equal((await note({ missing: 1 })).note, "1 of the pictures could not be drawn, and is not on the file.");
  // Beside what there is to say of the recipe itself.
  const panel = recipeOf(docOf("original"), { slice: { index: 0, count: 2 } });
  assert.match((await note({ missing: 1 }, "edit_asset", { asset_id: "original", recipe: panel })).note, /one panel of a split photo.*\. 1 of the pictures/);
  const { results: [row] } = await note({ missing: 2 }, "apply_frame", { asset_ids: ["other"], template: "border-stack" });
  assert.equal(row.note, "2 of the pictures could not be drawn, and are not on the file.");
});

// ── apply_frame ──────────────────────────────────────────────────────────────

test("a frame on a file with one goes in its place, on the original", async (t) => {
  const recipe = recipeOf(docOf("original"));
  const { call, drawn, asked, assets } = await server(t, { recipe });
  const { results: [row] } = await call("apply_frame", { asset_ids: ["out"], template: "border-stack" });
  assert.deepEqual([row.source_asset_id, row.original_asset_id, row.rebased, row.reason], ["out", "original", true, undefined]);
  const [payload] = drawn();
  assert.deepEqual(payload.document, recipe.doc);
  assert.deepEqual([payload.pixelPath, payload.originPath, payload.assetId, payload.derivedFrom], [assets.original.image_path, assets.original.image_path, "original", "out"]);
  assert.deepEqual(payload.exifItem, { image_metadata: { camera_model: "original" }, raw_metadata: null });
  assert.equal(payload.templateId, "border-stack");
  assert.match(nameOf(payload.savePath), /^IMG_1_frame_/);
  assert.equal(asked.find(({ kind }) => kind === "reframe").payload.answer.assetId, "out");
});

test("where it can't, the picture is framed as it is, and the row says why", async (t) => {
  const plain = (payload, assets) => {
    assert.equal(payload.document, undefined);
    assert.deepEqual([payload.pixelPath, payload.originPath, payload.assetId], [assets.out.image_path, assets.out.image_path, "out"]);
    assert.match(nameOf(payload.savePath), /^IMG_1_edit_frame_/);
  };
  for (const [word, sentence] of Object.entries(WHY)) {
    const { call, drawn, assets } = await server(t, { refusal: word });
    const { results: [row] } = await call("apply_frame", { asset_ids: ["out"], template: "border-stack" });
    assert.deepEqual([row.rebased, row.reason], [false, `Framed as the picture it is, with all that is on it: ${sentence}.`]);
    plain(drawn()[0], assets);
  }
  // Or once it was tried: nothing was written of it.
  const { call, drawn, assets } = await server(t, { cannot: "could not load image: /x.png. Nothing was saved." });
  const { results: [row] } = await call("apply_frame", { asset_ids: ["out"], template: "border-stack" });
  assert.deepEqual([row.rebased, row.reason], [false, "Framed as the picture it is, with all that is on it: could not load image: /x.png."]);
  assert.equal(drawn().length, 2);
  plain(drawn()[1], assets);
});

test("a photo that has a frame itself, or was made from one that has, gets no other in its place", async (t) => {
  const text = recipeOf(docOf("original", { frame: false }));
  // out: words on `original`, which is a file saved with a frame itself, or a crop of one.
  for (const more of [
    { original: { recipe: recipeOf(docOf("first")), source: "first" }, first: { recipe: null } },
    { original: { recipe: text, source: "second" }, second: { recipe: recipeOf(docOf("first")), source: "first" } },
  ]) {
    const { original, ...rest } = more;
    const { call } = await server(t, { recipe: text, more: { ...rest, original } });
    const { results: [row] } = await call("apply_frame", { asset_ids: ["out"], template: "border-stack" });
    assert.deepEqual([row.rebased, row.reason], [false, `Framed as the picture it is, with all that is on it: ${WHY.framedOriginal}.`]);
  }
  // One that goes round in a circle ends.
  const { call } = await server(t, { recipe: text, more: { original: { recipe: text, source: "out" } } });
  assert.equal((await call("apply_frame", { asset_ids: ["out"], template: "border-stack" })).results[0].rebased, true);
});

test("a panel of a split photo is an error that names what to frame, and the others are framed", async (t) => {
  const { call, drawn } = await server(t, { recipe: recipeOf(docOf("original"), { slice: { index: 1, count: 3 } }) });
  const { results } = await call("apply_frame", { asset_ids: ["out", "other"], template: "border-stack" });
  assert.equal(results[0].error, "Asset out is panel 2 of 3 of a split photo, and a frame goes on a whole one: frame its original, asset original.");
  assert.ok(results[1].new_asset_id);
  assert.equal(drawn().length, 1);
});

test("a photo without an edit is framed as ever: one question, and nothing of an original said", async (t) => {
  const { call, asked, drawn } = await server(t);
  const { results: [row] } = await call("apply_frame", { asset_ids: ["other"], template: "border-stack" });
  assert.deepEqual(asked.map(({ kind }) => kind), ["frameCheck", "frame"]);
  assert.deepEqual(Object.keys(drawn()[0]).sort(), ["assetId", "exifItem", "options", "originPath", "pixelPath", "quality", "savePath", "source", "templateId", "version"]);
  assert.ok(!("rebased" in row) && !("reason" in row) && !("original_asset_id" in row));
});

// ── show_in_app ──────────────────────────────────────────────────────────────

test("show_in_app says what the editor opened, and why it is not the original", async (t) => {
  const show = async (view) => (await server(t, { view })).call("show_in_app", { asset_ids: ["out"], view: "editor" });
  assert.deepEqual(await show({ opened: "editor", asset_id: "out", editing: "original", reason: null }), { opened: "editor", asset_id: "out", editing: "original", reason: null });
  // Every reason of the editor's (openRecipe.js, App.jsx openEditor) has a sentence.
  for (const word of ["newer", "unsupported", "unreadable", "notInLibrary", "missing", "offline", "sourceChanged", "outputChanged"]) {
    const said = await show({ opened: "editor", asset_id: "out", editing: "file", reason: word });
    assert.equal(said.reason, `The saved file is open, not its original with the edit on it: ${WHY[word]}.`);
    assert.equal(said.editing, "file");
  }
  for (const [word, sentence] of [
    ["notFound", "there is no such photo in the library"], ["notAPhoto", "it is no photo: the editor doesn't open videos and audio"],
    ["fileMissing", "its file is not on the disk"], ["superseded", "another photo was opened, or the user went elsewhere, before it was ready"],
  ]) {
    assert.deepEqual(await show({ opened: null, asset_id: "out", editing: null, reason: word }), { opened: null, asset_id: "out", editing: null, reason: `Nothing was opened: ${sentence}.` });
  }
});
