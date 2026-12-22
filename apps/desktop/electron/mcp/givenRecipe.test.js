// What an agent hands edit_asset as a recipe: what is put right of it (its names, what it says
// of the photo), what is looked up on this computer (its pictures, its LUT), and what is
// refused, each with where in it that is. Nothing of it is drawn here: e2e 219 does.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createImageLayer, findNode, validateDoc } = require("../../shared/editDocument.mjs");
const { MAX_RECIPE_BYTES, assetPathOf } = require("../../shared/editRecipe.mjs");
const { createGivenRecipe } = require("./givenRecipe");
const { framed } = require("../../shared/fixtures/edit-document.json");

const PLACE = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
const ANCHOR = { u: 0.5, v: 0.5 };
const node = (doc, id) => findNode(doc, id).node;
const photoIn = (doc) => doc.artboards[0].children[0];

// The framed example, with a picture this computer has: an asset kept in the library.
function example() {
  const doc = JSON.parse(JSON.stringify(framed));
  photoIn(doc).children = photoIn(doc).children.filter(({ id }) => id !== "k1");
  return doc;
}

const envelope = (doc, patch = {}) => ({
  kind: "afterframe.edit-recipe", v: 1, doc,
  file: { format: "jpeg", quality: 92, width: 10, height: 10, slice: null, fingerprint: null },
  render: { route: "canvas", app: "0.6.0", maskKeys: { s1: { renditionKey: "r", modelKey: "m" } } },
  provenance: { via: "editor" }, assets: [], ...patch,
});

// A library with a kept picture, a folder it may read with a sticker in it, and one it may not.
function computer(t, { capabilities = {}, luts = { k2383: "a".repeat(40) }, logos = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-given-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const catalog = path.join(dir, "library.afcatalog");
  const kept = Buffer.from("a picture that was kept");
  const asset = { kind: "asset", sha1: crypto.createHash("sha1").update(kept).digest("hex"), ext: "png" };
  const keptAt = path.join(catalog, ...assetPathOf(asset));
  fs.mkdirSync(path.dirname(keptAt), { recursive: true });
  fs.writeFileSync(keptAt, kept);
  for (const name of ["photos", "private"]) {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, "star.png"), "a star");
  }
  const read = createGivenRecipe({
    catalogPath: () => catalog,
    capabilities: () => capabilities,
    isAllowed: async (file) => file.startsWith(path.join(dir, "photos")) || file.startsWith(catalog),
    personalLogos: () => logos,
    luts: () => luts && {
      read: async (id) => (Object.hasOwn(luts, id) ? { text: "", hash: luts[id] } : { error: "missing" }),
      idOfHash: async (hash) => Object.keys(luts).find((id) => luts[id] === hash) ?? null,
    },
  });
  return { read, dir, asset, keptAt, star: path.join(dir, "photos", "star.png"), secret: path.join(dir, "private", "star.png") };
}

const why = (promise) => promise.then(() => null, (error) => error.message);
const sticker = (patch) => createImageLayer({ id: "star", anchor: ANCHOR, scale: 0.2, ...patch });
const withSticker = (patch) => {
  const doc = example();
  photoIn(doc).children.push(sticker(patch));
  return doc;
};

test("a stored recipe comes back as its document, its photo's file left for the asset to say", async (t) => {
  const { read, asset, keptAt } = computer(t);
  const given = await read(envelope(withSticker({ source: asset })));
  assert.deepEqual(validateDoc(given.doc, { forWrite: true }), []);
  assert.deepEqual(given.doc.sources, { s1: { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, s1Aspect: 0.6667 } });
  assert.deepEqual(node(given.doc, "star").source, { ...asset, path: keptAt });
  assert.equal(given.photoId, "a1");
  assert.equal(given.isNeutral, true); // it has a LUT
  assert.equal(given.needsDepth, true);
  assert.equal(given.note, null);
  assert.equal(photoIn(given.doc).adjustments[0].lut.hash, "a".repeat(40));
  // The document alone is as good.
  assert.deepEqual((await read(withSticker({ source: asset }))).doc, given.doc);
});

test("whatever the agent calls the photo, its source and its frame, they are s1, photo and frame, and so is all that names them", async (t) => {
  const { read } = computer(t);
  const doc = example();
  const [board] = doc.artboards;
  doc.sources = { mine: doc.sources.s1 };
  photoIn(doc).id = "p-1";
  photoIn(doc).source.sid = "mine";
  Object.assign(board, { driver: "p-1", fill: { kind: "derived", mode: "blur", from: "p-1", blur: 50 } });
  const bar = board.children.find(({ type }) => type === "instance");
  Object.assign(bar, { id: "the bar", slots: { photo: "p-1" }, overrides: { model: { bind: { content: "{camera_model}", from: "p-1" } } } });
  board.size.target = "the bar";
  board.children.find(({ id }) => id === "sig").bind = { content: "{author}", from: "p-1" };
  board.children.push(createImageLayer({ id: "mark", place: PLACE, height: 0.1, source: { kind: "brand-logo", logoRef: { id: "leica" }, bind: "p-1" } }));

  const { doc: now } = await read(doc);
  assert.deepEqual(validateDoc(now, { forWrite: true }), []);
  const [at] = now.artboards;
  assert.deepEqual([Object.keys(now.sources), at.driver, at.size.target, at.fill.from], [["s1"], "photo", "frame", "photo"]);
  assert.deepEqual(at.children.map(({ id }) => id), ["photo", "frame", "sig", "mark"]);
  assert.deepEqual(node(now, "photo").source, { kind: "source", sid: "s1" });
  assert.deepEqual(node(now, "frame").slots, { photo: "photo" });
  assert.equal(node(now, "frame").overrides.model.bind.from, "photo");
  assert.equal(node(now, "sig").bind.from, "photo");
  assert.equal(node(now, "mark").source.bind, "photo");
  assert.ok(!JSON.stringify(now).includes("p-1"));
});

test("what a node leaves out is filled in", async (t) => {
  const { read } = computer(t);
  const doc = example();
  photoIn(doc).children = [{ id: "t", type: "text", text: "new", anchor: ANCHOR }];
  assert.deepEqual(Object.keys(node((await read(doc)).doc, "t")).sort(),
    ["anchor", "autoColor", "bind", "blend", "id", "locked", "name", "occlusion", "opacity", "rotation", "text", "type", "visible"]);
});

test("a picture is one this library may read, named by its absolute path or as it is kept", async (t) => {
  const { read, star, secret, asset } = computer(t);
  const { doc } = await read(withSticker({ source: { kind: "file", path: star } }));
  assert.deepEqual(node(doc, "star").source, { kind: "file", path: star });
  const at = "recipe.artboards[0].children[0].children[1].source: ";
  for (const [source, text] of [
    [{ kind: "file", path: "star.png" }, `${at}a picture's path is an absolute one (path)`],
    [{ kind: "file", path: "../photos/star.png" }, `${at}a picture's path is an absolute one (path)`],
    [{ kind: "file", path: "data:image/png;base64,AAAA" }, `${at}a picture's path is an absolute one (path)`],
    [{ kind: "file", path: secret }, `${at}no picture this library can use: ${secret}`],
    [{ kind: "file", path: `${path.dirname(star)}/../private/star.png` }, `${at}no picture this library can use: ${path.dirname(star)}/../private/star.png`],
    [{ kind: "file", path: `${star}.none` }, `${at}no picture this library can use: ${star}.none`],
    [{ kind: "file", path: path.dirname(star) }, `${at}no picture this library can use: ${path.dirname(star)}`],
    [{ kind: "blob", sha1: "b1" }, `${at}a picture is { kind: "file", path } or { kind: "asset", sha1, ext } (picture)`],
    [{ kind: "library", id: asset.sha1, path: star }, `${at}a picture is { kind: "file", path } or { kind: "asset", sha1, ext } (picture)`],
    [{ ...asset, sha1: "../../../../etc/passwd" }, `${at}a kept picture is named by the 40 hex digits of its sha1, and png, jpg or webp (asset)`],
    [{ ...asset, ext: "../png" }, `${at}a kept picture is named by the 40 hex digits of its sha1, and png, jpg or webp (asset)`],
    [{ ...asset, sha1: "0".repeat(40) }, `${at}this picture is not in the library any more`],
  ]) assert.equal(await why(read(withSticker({ source }))), text);
  // The other system's absolute path is none here, and is not looked for under the app's own folder.
  const windows = "C:\\photos\\star.png";
  assert.equal(await why(read(withSticker({ source: { kind: "file", path: windows } }))),
    process.platform === "win32" ? `${at}no picture this library can use: ${windows}` : `${at}a picture's path is an absolute one (path)`);
  // Where the agent says a kept one is, is no matter.
  const elsewhere = await read(withSticker({ source: { ...asset, path: secret } }));
  assert.notEqual(node(elsewhere.doc, "star").source.path, secret);
});

test("a kept picture that is not whole is refused", async (t) => {
  const { read, asset, keptAt } = computer(t);
  fs.writeFileSync(keptAt, "a pict");
  assert.match(await why(read(withSticker({ source: asset }))), /children\[1\]\.source: this picture is not in the library any more$/);
});

test("a logo of the user's is theirs, or the one that was kept of it", async (t) => {
  const { read, asset } = computer(t, { logos: [{ id: "mine" }] });
  const placed = (source) => {
    const doc = example();
    doc.artboards[0].children.push(createImageLayer({ id: "mark", place: PLACE, height: 0.1, source }));
    return doc;
  };
  const gone = { kind: "asset", sha1: "0".repeat(40), ext: "png" };
  assert.equal(await why(read(placed({ kind: "personal-logo", key: "mine", asset: gone }))), null);
  assert.equal(await why(read(placed({ kind: "personal-logo", key: "deleted", asset }))), null);
  assert.equal(await why(read(placed({ kind: "personal-logo", key: "deleted", asset: gone }))), "recipe.artboards[0].children[3].source: the user has no such logo");
  assert.equal(await why(read(placed({ kind: "personal-logo", key: "deleted" }))), "recipe.artboards[0].children[3].source: the user has no such logo");
});

test("the LUT is found by its id, else by what is in it; without one nothing is drawn", async (t) => {
  const lutOf = ({ doc }) => photoIn(doc).adjustments[0].lut;
  const withHash = (hash, id = "k2383") => {
    const doc = example();
    Object.assign(photoIn(doc).adjustments[0].lut, { hash, id });
    return doc;
  };
  const { read } = computer(t, { luts: { k2383: "a".repeat(40), moved: "b".repeat(40) } });
  assert.deepEqual(lutOf(await read(withHash("b".repeat(40), "before"))), { id: "moved", name: "Kodak 2383", hash: "b".repeat(40), input: "display" });
  assert.equal((await read(withHash("a".repeat(40)))).note, null);
  // Another file by the id's: drawn with today's, as the editor does, and said.
  const other = await read(withHash("c".repeat(40)));
  assert.equal(lutOf(other).hash, "a".repeat(40));
  assert.match(other.note, /^The LUT's file is another one/);

  const at = "recipe.artboards[0].children[0].adjustments[0]";
  assert.equal(await why(read(withHash("d".repeat(40), "gone"))), `${at}.lut: the user has no such LUT: Kodak 2383`);
  assert.equal(await why(read(withHash(null, "gone"))), `${at}.lut: the user has no such LUT: Kodak 2383`);
  assert.equal(await why(computer(t, { luts: null }).read(example())), `${at}.lut: the user has no such LUT: Kodak 2383`);
  for (const strength of [-0.1, 1.1, "0.5"]) {
    const doc = example();
    photoIn(doc).adjustments[0].strength = strength;
    assert.equal(await why(read(doc)), `${at}.strength: a LUT's strength is from 0 to 1`);
  }
  const doc = example();
  delete photoIn(doc).adjustments[0].lut.id;
  assert.equal(await why(read(doc)), `${at}.lut.id: a LUT is named by its id`);
  // One that is off is not drawn, so it need not be there.
  const off = withHash(null, "gone");
  photoIn(off).adjustments[0].enabled = false;
  assert.equal((await read(off)).isNeutral, false);
});

test("what the save would leave out is refused: a second LUT, one of a sticker, a logo without its pixels, a picture of no size", async (t) => {
  const { read, star } = computer(t);
  const [lut] = photoIn(example()).adjustments;
  const second = example();
  photoIn(second).adjustments.push({ ...lut, id: "lut-2" });
  assert.match(await why(read(second)), /^recipe\.artboards\[0\]\.children\[0\]\.adjustments\[1\]: a photo has one LUT/);
  const masked = example();
  photoIn(masked).adjustments[0].mask = { mask: "depth", z: 0.4 };
  assert.match(await why(read(masked)), /^recipe\.artboards\[0\]\.children\[0\]\.adjustments\[0\]: a photo has one LUT/);
  assert.match(await why(read(withSticker({ source: { kind: "file", path: star }, adjustments: [lut] }))),
    /^recipe\.artboards\[0\]\.children\[0\]\.children\[1\]\.adjustments\[0\]: a photo has one LUT/);
  assert.equal(await why(read(withSticker({ source: { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" } }))),
    "recipe.artboards[0].children[0].children[1].pixels: a logo on the photo is drawn of its pixels");
  assert.match(await why(read(withSticker({ source: { kind: "file", path: star }, scale: undefined }))),
    /^recipe\.artboards\[0\]\.children\[0\]\.children\[1\]: a picture has a size/);
});

test("what this version, or this computer, does not draw is refused, with where it is", async (t) => {
  const withAdjustment = (kind) => {
    const doc = example();
    photoIn(doc).adjustments = [{ id: "a", kind, v: 1, enabled: true, mask: null, strength: 1 }];
    return doc;
  };
  const { read } = computer(t);
  const at = "doc.artboards[0].children[0]";
  assert.equal(await why(read(envelope(withAdjustment("exposure")))), `recipe.${at}.adjustments[0]: AfterFrame doesn't make this adjustment yet, only a LUT (unimplemented-adjustment)`);
  assert.match(await why(read(envelope(withAdjustment("sepia")))), /adjustments\[0\]: .*\(unknown-adjustment\)$/);
  assert.equal(await why(computer(t, { capabilities: { lut: false } }).read(envelope(example()))), `recipe.${at}.adjustments[0]: this computer can't draw it (no-executor)`);
  const noLut = example();
  photoIn(noLut).adjustments = [];
  assert.equal(await why(computer(t, { capabilities: { depth: false } }).read(envelope(noLut))), `recipe.${at}.children[0].occlusion: this computer can't work out how deep the photo is (mask-unavailable)`);
});

test("a recipe that isn't one is refused, with what one is", async (t) => {
  const { read } = computer(t);
  const what = "a recipe is get_edit_recipe's `recipe`, or the `doc` in it alone";
  for (const value of [null, [], "{}", 7]) assert.equal(await why(read(value)), `recipe: ${what} (kind)`);
  assert.equal(await why(read({})), `recipe.schema: ${what} (schema)`);
  assert.equal(await why(read({ asset_id: "1", recipe: envelope(example()) })), `recipe.schema: ${what} (schema)`);
  assert.equal(await why(read({ kind: "other", v: 1, doc: example() })), `recipe.kind: ${what} (kind)`);
  assert.match(await why(read(envelope(example(), { v: 2 }))), /^recipe\.v: newer-recipe$/);
  assert.match(await why(read(envelope(null))), /^recipe\.doc: /);
  assert.equal(await why(read({ ...example(), version: 9 })), "recipe.version: newer-version");
});

test("ids of two, a photo of two, and a tree that is not one are refused where they are", async (t) => {
  const { read } = computer(t);
  const twice = example();
  photoIn(twice).children.push({ ...photoIn(twice).children[0] });
  assert.equal(await why(read(twice)), "recipe.artboards[0].children[0].children[1]: each layer has an id of its own (duplicate-id)");
  // Two that come to one name once the photo has its own.
  const clash = example();
  photoIn(clash).id = "p";
  Object.assign(clash.artboards[0], { driver: "p", size: { ...clash.artboards[0].size, target: "p" } });
  clash.artboards[0].children[1].slots.photo = "p";
  photoIn(clash).children[0].id = "photo";
  assert.match(await why(read(clash)), /^recipe\.artboards\[0\]\.children\[0\]\.children\[0\]: .*\(duplicate-id\)$/);
  // Neither of the two is quietly taken for the other.
  const two = example();
  two.sources = { mine: two.sources.s1, s1: two.sources.s1 };
  photoIn(two).source.sid = "mine";
  assert.match(await why(read(two)), /^recipe\.sources: .*\(sources\)$/);
  const cropped = example();
  photoIn(cropped).geometry.crop.w = 3;
  assert.equal(await why(read(cropped)), "recipe.artboards[0].children[0].geometry.crop: crop-fits");
  const typed = example();
  typed.artboards[0].children[2].fontSize = "big";
  assert.equal(await why(read(typed)), "recipe.artboards[0].children[2].fontSize: bad-number");
});

test("too much of it is refused before it is read: a million layers, or brackets without end", async (t) => {
  const { read } = computer(t);
  const many = example();
  photoIn(many).children = Array.from({ length: 1e4 }, (_, i) => ({ id: `t${i}`, type: "text", text: "x", anchor: ANCHOR }));
  assert.match(await why(read(many)), new RegExp(`^recipe: it is \\d{6} bytes, and a recipe has at most ${MAX_RECIPE_BYTES} \\(too-large\\)$`));
  const nested = (depth) => JSON.parse(`${"[".repeat(depth)}${"]".repeat(depth)}`);
  const deep = example();
  photoIn(deep).children[0].style = nested(100);
  assert.match(await why(read(deep)), /^recipe\.artboards\.0\.children\.0\.children\.0\.style\.0\.0.*…: it is nested too deep \(too-deep\)$/);
  for (const depth of [5000, 100_000]) assert.match(await why(read({ ...example(), more: nested(depth) })), /nested too deep/);
});

test("a file drawn without the depth keeps what is behind in front, and that is said", async (t) => {
  const { read } = computer(t);
  const without = envelope(example(), { render: { route: "canvas", app: "0.6.0", maskKeys: null } });
  const given = await read(without);
  assert.equal(given.needsDepth, false);
  assert.match(given.note, /drawn without the photo's depth/);
  assert.equal((await read(without.doc)).needsDepth, true);
  // Nothing behind, nothing to say.
  photoIn(without.doc).children = [];
  assert.equal((await read(without)).note, null);
});

test("a RAW's neutral render is asked for by the recipe made on it", async (t) => {
  const { read } = computer(t);
  const doc = example();
  photoIn(doc).adjustments = [];
  assert.equal((await read(doc)).isNeutral, false);
  doc.sources.s1.rendition = "raw-neutral";
  assert.equal((await read(doc)).isNeutral, true);
});
