// What an agent hands edit_asset as a recipe: what is put right of it (its names, what it says
// of the photo), what is looked up on this computer (its pictures, its LUT), and what is
// refused, each with where in it that is. Nothing of it is drawn here: e2e 219 does.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { USER_FRAME_FORMAT, createGroup, createImageLayer, findNode, validateDoc } = require("../../shared/editDocument.mjs");
const { MAX_RECIPE_BYTES, assetPathOf } = require("../../shared/editRecipe.mjs");
const { withKnownWords, withTypedWords } = require("./boundWords");
const { createGivenRecipe } = require("./givenRecipe");
const { said } = require("./recipeWords");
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
  // What it says of the photo's file, and whether its LUT is one that was stored (this one
  // has no hash of its file), is for who looks the photo up (editAgain.js).
  assert.deepEqual([given.photo, given.lut], [{ rendition: "original", fingerprint: framed.sources.s1.fingerprint ?? null }, { at: "doc.artboards[0].children[0].adjustments[0]", isStored: false }]);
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
  board.children.push(createImageLayer({ id: "mark", place: PLACE, height: 0.1, source: { kind: "brand-logo", logoRef: { variant: "symbol" }, bind: "p-1" } }));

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

test("the pictures made of the photo keep their names, and of each only its shape is taken as given", async (t) => {
  const { read } = computer(t);
  const doc = example();
  const [board] = doc.artboards;
  const photo = photoIn(doc);
  Object.assign(photo, { id: "p-1", source: { kind: "source", sid: "s3" } });
  photo.sourceVersions = [["s2", "flatten"], ["s3", "repaint"]].map(([sid, via]) => ({ source: { kind: "source", sid }, via, at: "2026-12-23T08:00:00Z", job: null }));
  Object.assign(board, { driver: "p-1", size: { ...board.size, target: "p-1" } });
  board.children.find(({ type }) => type === "instance").slots.photo = "p-1";
  Object.assign(doc.sources, { s2: { ...doc.sources.s1, assetId: 7, path: "/etc/passwd", s1Aspect: 0.8 }, s3: { ...doc.sources.s1, assetId: null } });
  const { doc: now, photoId, made } = await read(doc);
  assert.deepEqual([photoId, made], ["a1", { s2: "7", s3: null }]);
  const unknown = { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1 };
  assert.deepEqual(now.sources, { s1: { ...unknown, s1Aspect: 0.6667 }, s2: { ...unknown, s1Aspect: 0.8 }, s3: { ...unknown, s1Aspect: 0.6667 } });
  assert.deepEqual([photoIn(now).id, photoIn(now).source, photoIn(now).sourceVersions], ["photo", photo.source, photo.sourceVersions]);
  assert.deepEqual((await read(example())).made, {});
  // The photo itself is s1 where there are others, and is there.
  const renamed = JSON.parse(JSON.stringify(doc).replaceAll('"s1"', '"mine"'));
  assert.match(await why(read(renamed)), /^recipe\.sources: it is of one photo: its source s1, .*\(sources\)$/);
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
  assert.equal((await read(off)).lut, null);
  assert.deepEqual((await read(withHash("a".repeat(40)))).lut, { at: "artboards[0].children[0].adjustments[0]", isStored: true });
});

test("a picture added to the photo has a LUT of its own, looked up as the photo's is", async (t) => {
  const { read, star } = computer(t, { luts: { k2383: "a".repeat(40), look: "b".repeat(40) } });
  const [item] = photoIn(example()).adjustments;
  const graded = (lut, more = {}) => [{ ...item, lut, ...more }];
  const both = (adjustments) => {
    const doc = withSticker({ source: { kind: "file", path: star }, adjustments });
    doc.artboards[0].children.push(createImageLayer({ id: "beside", place: PLACE, height: 0.1, source: { kind: "file", path: star }, adjustments: graded({ id: "look" }) }));
    return doc;
  };
  const { doc, lut, note } = await read(both(graded({ id: "gone", name: "Look", hash: "b".repeat(40) })));
  assert.deepEqual(node(doc, "star").adjustments[0].lut, { id: "look", name: "Look", hash: "b".repeat(40) });
  assert.deepEqual(node(doc, "beside").adjustments[0].lut, { id: "look", name: "look", hash: "b".repeat(40) });
  assert.equal(photoIn(doc).adjustments[0].lut.hash, "a".repeat(40));
  // Whether the photo is to be the neutral render of a RAW goes by its own LUT alone.
  assert.deepEqual([lut, note], [{ at: "artboards[0].children[0].adjustments[0]", isStored: false }, null]);
  const only = both(graded({ id: "look", name: "Look" }));
  photoIn(only).adjustments = [];
  assert.equal((await read(only)).lut, null);
  // Another file by now, or none, and what is no strength: said with the picture it is of.
  assert.equal((await read(both(graded({ id: "look", name: "Look", hash: "c".repeat(40) })))).note,
    "The file of the LUT of \"star\" is another one than when the recipe was stored: it is drawn with today's.");
  const at = "recipe.artboards[0].children[0].children[1].adjustments[0]";
  assert.equal(await why(read(both(graded({ id: "gone", name: "Look" })))), `${at}.lut: the user has no such LUT: Look`);
  assert.equal(await why(read(both(graded({ name: "Look" })))), `${at}.lut.id: a LUT is named by its id`);
  assert.equal(await why(read(both(graded({ id: "look" }, { strength: 70 })))), `${at}.strength: a LUT's strength is from 0 to 1`);
  assert.equal(await why(read(both(graded({ id: "gone" }, { enabled: false })))), null);
});

test("what the save would leave out is refused: a second LUT, one of a logo or of an element of the frame, a logo without its pixels, a picture of no size", async (t) => {
  const { read, star } = computer(t);
  const [lut] = photoIn(example()).adjustments;
  const second = example();
  photoIn(second).adjustments.push({ ...lut, id: "lut-2" });
  assert.match(await why(read(second)), /^recipe\.artboards\[0\]\.children\[0\]\.adjustments\[1\]: a photo has one LUT/);
  const masked = example();
  photoIn(masked).adjustments[0].mask = { mask: "depth", z: 0.4 };
  assert.match(await why(read(masked)), /^recipe\.artboards\[0\]\.children\[0\]\.adjustments\[0\]: a photo has one LUT/);
  const onSticker = "recipe.artboards[0].children[0].children[1]";
  const ofSticker = (patch) => why(read(withSticker({ source: { kind: "file", path: star }, ...patch })));
  assert.equal(await ofSticker({ adjustments: [lut, { ...lut, id: "lut-2" }] }), `${onSticker}.adjustments[1]: a picture has one LUT, over all of it`);
  assert.equal(await ofSticker({ adjustments: [{ ...lut, mask: { mask: "depth", z: 0.4 } }], masks: photoIn(example()).masks }), `${onSticker}.adjustments[0]: a picture has one LUT, over all of it`);
  const none = "a LUT is of the photo or of a picture added to it: a logo and handwriting have none";
  assert.equal(await ofSticker({ adjustments: [lut], generation: { kind: "handwriting", prompt: "hello" } }), `${onSticker}.adjustments[0]: ${none}`);
  for (const source of [{ kind: "brand-logo", logoRef: { variant: "symbol" }, bind: "driver" }, { kind: "personal-logo", key: "mine" }]) {
    assert.equal(await ofSticker({ source, adjustments: [lut] }), `${onSticker}.adjustments[0]: ${none}`);
  }
  const inFrame = example();
  inFrame.artboards[0].children.find(({ type }) => type === "instance").overrides = { logo: { adjustments: [lut] } };
  assert.match(await why(read(inFrame)), /\.overrides\["logo"\]\.adjustments: a LUT is of the photo or of a picture added to it: nothing in a frame has one$/);
  assert.equal(await why(read(withSticker({ source: { kind: "brand-logo", logoRef: { variant: "symbol" }, bind: "driver" } }))),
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

test("a group is taken on the photo and beside it, with what the editor puts in one and nothing else", async (t) => {
  const { read, star } = computer(t);
  const wash = { id: "wash", type: "shape", shape: "wash", mode: "solid", color: "#000000" };
  const picture = { id: "p", type: "image", source: { kind: "file", path: star } };
  // On the photo, on the artboard: what the group there has in it, and is.
  const grouped = (side, children, patch) => {
    const doc = example();
    (side === "photo" ? photoIn(doc) : doc.artboards[0]).children.push({ ...createGroup({ id: "g", children }), ...patch });
    return doc;
  };
  const onIt = [words(), { ...picture, scale: 0.2, anchor: ANCHOR }];
  const beside = [words({ anchor: undefined, place: PLACE }), { ...picture, height: 0.1, place: PLACE }];
  const nested = (children, depth) => Array.from({ length: depth }).reduce((inner, _, i) => [createGroup({ id: `g${i}`, children: inner })], children);
  for (const [side, children] of [["photo", onIt], ["board", beside]]) {
    // As faint and as deep as the editor saves one: 1 of 100, and 16 in each other.
    for (const doc of [grouped(side, children), grouped(side, nested(children, 15), { opacity: 1 })]) {
      const { doc: taken } = await read(doc);
      assert.equal(node(taken, "g").children.length, node(doc, "g").children.length);
      assert.deepEqual(node(taken, "p").children, side === "photo" ? undefined : []);
      assert.equal(node(taken, "p").source.path, star);
    }
  }
  const layer = "over the photo are texts, images, shapes, groups of them (kind \"group\") and one frame; a frame is on the artboard itself and a wash on the photo itself, never in a group (layer)";
  const frame = { ...example().artboards[0].children.find(({ type }) => type === "instance"), slots: {} };
  const clip = { kind: "clip", width: 0.2, height: 0.2 };
  for (const [doc, at] of [
    [grouped("photo", [wash]), "children[0].children[1].children[0]"],
    [grouped("photo", [createGroup({ id: "in", children: [wash] })]), "children[0].children[1].children[0].children[0]"],
    [grouped("board", [wash]), "children[3].children[0]"],
    [grouped("board", [{ ...frame, id: "mine" }]), "children[3].children[0]"],
    [grouped("board", beside, { ...clip, place: PLACE }), "children[3]"],
    [grouped("board", [{ ...createGroup({ id: "in", children: beside }), ...clip, place: PLACE }]), "children[3].children[0]"],
  ]) assert.equal(await why(read(doc)), `recipe.artboards[0].${at}: ${layer}`);
});

test("a picture beside the photo with a layer in it is refused: that would be left out", async (t) => {
  const { read, star } = computer(t);
  const picture = { type: "image", height: 0.1, source: { kind: "file", path: star } };
  assert.equal(await why(read(onBoard({ ...picture, children: [] }))), null);
  assert.equal(await why(read(onBoard({ ...picture, children: [words()] }))), "recipe.artboards[0].children[3].children: only the photo and a group have layers in them");
});

test("a recipe that isn't one is refused, with what one is", async (t) => {
  const { read } = computer(t);
  const what = "a recipe is get_edit_recipe's `recipe`, or the `doc` in it alone";
  for (const value of [null, [], "{}", 7]) assert.equal(await why(read(value)), `recipe: ${what} (kind)`);
  assert.equal(await why(read({})), `recipe.schema: ${what} (schema)`);
  assert.equal(await why(read({ asset_id: "1", recipe: envelope(example()) })), `recipe.schema: ${what} (schema)`);
  assert.equal(await why(read({ kind: "other", v: 1, doc: example() })), `recipe.kind: ${what} (kind)`);
  assert.match(await why(read(envelope(example(), { v: 2 }))), /^recipe\.v: a later version of AfterFrame made it \(newer-recipe\)$/);
  assert.match(await why(read(envelope(null))), /^recipe\.doc: /);
  assert.equal(await why(read({ ...example(), version: 9 })), "recipe.version: a later version of AfterFrame made it (newer-version)");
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
  assert.match(await why(read(cropped)), /^recipe\.artboards\[0\]\.children\[0\]\.geometry\.crop: the crop leaves the turned photo: .*overflow: true \(crop-fits\)$/);
  const typed = example();
  typed.artboards[0].children[2].fontSize = "big";
  assert.match(await why(read(typed)), /^recipe\.artboards\[0\]\.children\[2\]\.fontSize: it is a number.*\(bad-number\)$/);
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

// ── What would be left out, and not said ─────────────────────────────────────

const words = (patch) => ({ id: "t", type: "text", text: "new", anchor: ANCHOR, ...patch });
const withWords = (patch) => {
  const doc = example();
  photoIn(doc).children.push(words(patch));
  return doc;
};
const onBoard = (node) => {
  const doc = example();
  doc.artboards[0].children.push({ id: "x", place: PLACE, ...node });
  return doc;
};

test("words that were changed are the text's own; those that were not stay the photo's data", async (t) => {
  const { read } = computer(t);
  const bind = { content: "{lens_model}", from: "photo", resolved: "50mm" };
  const bound = async (patch) => node((await read(withWords({ text: "50mm", bind, ...patch }))).doc, "t");
  assert.deepEqual((await bound()).bind, bind);
  const changed = await bound({ text: "Fifty" });
  assert.deepEqual([changed.text, changed.bind], ["Fifty", null]);
  // The binding changed, not the words: it is the binding that is drawn.
  const other = { ...bind, content: "{camera_model}" };
  assert.deepEqual((await bound({ bind: other })).bind, other);
  // One of its own says what it is bound to, and need not say what the words are.
  assert.deepEqual((await bound({ text: "", bind: { content: "{date}", from: "photo" } })).bind, { content: "{date}", from: "photo" });
  assert.equal(await why(read(withWords({ text: "", bind: { content: "{date}", from: "nobody" } }))),
    'recipe.artboards[0].children[0].children[1].bind.from: what is read of the photo is read of "driver", or of the photo by its id');
  // On the artboard as well.
  const sig = async (text) => node((await read(onBoard({ type: "text", text, bind }))).doc, "x").bind;
  assert.deepEqual([await sig("50mm"), await sig("Fifty")], [bind, null]);
});

test("the words of a template of the user's are told the same way, and what the binding said is not kept in it", () => {
  const doc = example();
  const layer = (text, resolved) => ({ id: "a", type: "text", text, x: 0.5, y: 0.5, tokenSource: { content: "{lens_model}", ...(resolved && { resolved }) } });
  const [key] = Object.keys(doc.components);
  doc.components[key] = { format: USER_FRAME_FORMAT, def: { layers: [layer("50mm", "50mm"), layer("Fifty", "50mm"), layer("50mm")] } };
  const given = withTypedWords(withKnownWords(doc)).components[key].def.layers;
  assert.deepEqual(given.map(({ text, tokenSource }) => [text, tokenSource]), [["50mm", { content: "{lens_model}" }], ["Fifty", null], ["50mm", { content: "{lens_model}" }]]);
});

test("a picture on the photo has the size its scale says, and no other", async (t) => {
  const { read, star } = computer(t);
  const source = { kind: "file", path: star };
  for (const size of [{ width: 0.1 }, { height: 0.1 }, { width: 0.1, height: 0.1 }]) {
    assert.match(await why(read(withSticker({ source, scale: undefined, ...size }))), /children\[1\]: a picture has a size: its scale on the photo/);
  }
  for (const size of [{ width: 0.1 }, { height: 0.1 }, { scale: 0.1 }]) assert.equal(await why(read(onBoard({ type: "image", source, ...size }))), null);
});

test("a name the document has another for is refused, with that", async (t) => {
  const { read, star } = computer(t);
  const at = "recipe.artboards[0].children[0].children[1]";
  for (const [patch, field, says] of [
    [{ text: undefined, content: "Hi" }, "content", "its text"], [{ size: 60 }, "size", "its fontSize"], [{ color: "#ff0000" }, "color", "its fillColor"],
    [{ font: "Inter" }, "font", "its fontFamily"], [{ outline: { width: 2 } }, "outline", "strokeWidth"], [{ glow: { radius: 9 } }, "glow", "glowBlur"], [{ shadow: { x: 1 } }, "shadow", "shadowX"], [{ x: 0.1 }, "x", "its anchor on the photo"], [{ y: 0.1 }, "y", "its anchor on the photo"],
  ]) {
    const refusal = await why(read(withWords(patch)));
    assert.ok(refusal.startsWith(`${at}.${field}: `) && refusal.includes(says), refusal);
  }
  for (const field of ["src", "path", "stickerPath"]) {
    assert.equal(await why(read(withSticker({ source: { kind: "file", path: star }, [field]: star }))), `${at}.${field}: a picture is its source: { kind: "file", path }`);
  }
  // A wash has a colour.
  const wash = { id: "w", type: "shape", shape: "wash", mode: "solid", color: "#112233", opacity: 30, edge: "full", coverage: 1 };
  const washed = example();
  photoIn(washed).children.push(wash);
  assert.equal(await why(read(washed)), null);
});

test("an opacity is of 100: a fraction, a word and more than all are refused, and a 1 is remarked on", async (t) => {
  const { read, star } = computer(t);
  const at = "recipe.artboards[0].children[0].children[1]";
  for (const [field, value] of [["opacity", 0.5], ["opacity", 0.99], ["fillOpacity", 0.8], ["strokeOpacity", 101], ["shadowOpacity", -1], ["bgOpacity", "50"], ["glowOpacity", true]]) {
    assert.match(await why(read(withWords({ [field]: value }))), new RegExp(`^recipe\\.artboards\\[0\\]\\.children\\[0\\]\\.children\\[1\\]\\.${field}: `));
  }
  assert.equal(await why(read(withWords({ opacity: 0.5 }))), `${at}.opacity: an opacity is a number from 0 to 100, and this is 0.5`);
  for (const opacity of [0, 50, 62.5, 100, null]) assert.equal(await why(read(withWords({ fillOpacity: opacity }))), null);
  assert.equal((await read(withWords({ opacity: 100 }))).note, null);
  assert.match((await read(withSticker({ source: { kind: "file", path: star }, opacity: 1 }))).note, /^An opacity is counted from 0 to 100, and that of "star" is 1/);
});

test("a glow is drawn a few times at most, and an agent that counts it to 100 is told so", async (t) => {
  const { read } = computer(t);
  const glow = { glow: true, glowBlur: 20 };
  for (const glowIntensity of [undefined, 1, 4]) assert.equal(await why(read(withWords({ ...glow, glowIntensity }))), null);
  assert.equal(await why(read(withWords({ ...glow, glowIntensity: 50 }))),
    "recipe.artboards[0].children[0].children[1].glowIntensity: it is how often the glow is drawn over itself, 4 times at most (bad-number)");
});

test("a text without words, a fill without its gradient, and a photo that is clear or hidden are refused", async (t) => {
  const { read } = computer(t);
  assert.equal(await why(read(withWords({ text: undefined }))), "recipe.artboards[0].children[0].children[1].text: a text has its words here");
  assert.equal(await why(read(withWords({ text: "" }))), null); // said when it is drawn
  const filled = (fill) => { const doc = example(); doc.artboards[0].fill = fill; return doc; };
  assert.match(await why(read(filled({ kind: "gradient", from: "#000000", to: "#ffffff" }))), /^recipe\.artboards\[0\]\.fill\.gradient: a fill is .*gradient: \{ angle, stops/);
  assert.match(await why(read(filled({ kind: "mesh" }))), /^recipe\.artboards\[0\]\.fill\.kind: a fill is .*\(unsupported\)$/);
  assert.equal(await why(read(filled({ kind: "gradient", gradient: { from: "#000000", to: "#ffffff" } }))), null);
  for (const [field, value] of [["opacity", 40], ["visible", false]]) {
    const doc = example();
    photoIn(doc)[field] = value;
    assert.equal(await why(read(doc)), `recipe.artboards[0].children[0].${field}: the photo itself is always there, and drawn full`);
  }
});

test("a frame has only its own elements, each by the names a layer has", async (t) => {
  const { read } = computer(t);
  const over = (overrides) => { const doc = example(); doc.artboards[0].children.find(({ type }) => type === "instance").overrides = overrides; return doc; };
  assert.equal(await why(read(over({ model: { text: "Mine", fillOpacity: 80 } }))), null);
  assert.match(await why(read(over({ title: { text: "Mine" } }))), /^recipe\.artboards\[0\]\.children\[1\]\.overrides\["title"\]: the frame has no such element: it has .*model/);
  assert.match(await why(read(over({ constructor: { text: "Mine" } }))), /overrides\["constructor"\]: the frame has no such element/);
  assert.match(await why(read(over({ model: { stickerPath: "/x.png" } }))), /overrides\["model"\]\.stickerPath: a picture is its source/);
  assert.match(await why(read(over({ model: { fillOpacity: 0.8 } }))), /overrides\["model"\]\.fillOpacity: an opacity is a number from 0 to 100/);
});

test("a camera's logo is the photo's own camera's: another is not named", async (t) => {
  const { read } = computer(t);
  const mark = (logoRef) => onBoard({ type: "image", height: 0.1, source: { kind: "brand-logo", logoRef, bind: "photo" } });
  assert.equal(await why(read(mark({ variant: "wordmark", kind: null, strict: false, scope: "brand" }))), null);
  for (const field of ["id", "brand"]) {
    assert.equal(await why(read(mark({ [field]: "leica" }))), `recipe.artboards[0].children[3].source.logoRef.${field}: a brand-logo is the logo of the camera that took the photo, and no other can be named`);
  }
});

test("nor is it a logo of the user's by another name, with a picture of its own to be drawn from", async (t) => {
  const { read } = computer(t);
  const says = "a brand-logo is the logo of the camera that took the photo; one of the user's is { kind: \"personal-logo\", key } (camera-logo)";
  for (const logoRef of [{ source: "personal", asset: { path: "https://example.invalid/x.png" } }, { source: "personal", id: "mine" }, { asset: { path: "/x.png" } }]) {
    const source = { kind: "brand-logo", logoRef, bind: "driver" };
    assert.equal(await why(read(onBoard({ type: "image", height: 0.1, source }))), `recipe.artboards[0].children[3].source: ${says}`);
    const doc = example();
    doc.artboards[0].children.find(({ type }) => type === "instance").overrides = { model: { source } };
    assert.equal(await why(read(doc)), `recipe.artboards[0].children[1].overrides["model"].source: ${says}`);
  }
});

test("no refusal is a bare word of the code's", async (t) => {
  const { read } = computer(t);
  const refusals = await Promise.all([
    withWords({ anchor: undefined }), withWords({ anchor: { u: "left", v: 0 } }), onBoard({ type: "text", text: "x", place: undefined }), withWords({ id: undefined }),
    withWords({ type: "sticker" }), withWords({ occlusion: { mask: "depth", z: 4 } }), withWords({ blend: "multiply" }), withWords({ bind: { content: "{iso}", from: "photo" } }),
    withWords({ bind: { exif: { fields: ["speed"] }, from: "photo" } }), withWords({ visible: "yes" }), { ...example(), artboards: [] },
    onBoard({ type: "group", kind: "stack" }), onBoard({ type: "group", kind: "clip" }), withWords({ type: "group", text: undefined, occlusion: { mask: "depth", z: 0.4 } }),
    onBoard({ type: "group", opacity: 101 }), withWords({ children: [words({ id: "in" })] }),
  ].map((doc) => why(read(doc))));
  for (const refusal of refusals) assert.match(refusal, /^recipe[^ ]*: .{12,} \([a-z0-9-]+\)$/);
  assert.match(refusals[0], /anchor: \{ u, v \}/);
  assert.match(refusals[2], /place: \{ h: \{ edge, d \}/);
  assert.match(refusals[6], /blend is "normal"/);
  assert.match(refusals[7], /\{lens_model\}.*focal, aperture, shutter, iso/);
  // Of a group.
  const [stack, clip, behind, opaque, nested] = refusals.slice(11);
  const at = "recipe.artboards[0].children";
  for (const [refusal, code] of [[stack, "unknown-group"], [clip, "clip-size"]]) assert.equal(refusal, `${at}[3]: a group's kind is "group": it is as large as what is in it, and cuts nothing off (${code})`);
  assert.match(behind, /children\[1\]\.occlusion: only a layer on the photo can be behind its subject; of a group each layer in it can, not the group: .*\(occlusion\)$/);
  assert.equal(opaque, `${at}[3].opacity: an opacity is a number from 0 to 100 (bad-number)`);
  assert.equal(nested, `${at}[0].children[1].children: only the photo and a group have layers in them: leave children out, an empty list too (attached-children)`);
  assert.equal(said("a-code-of-tomorrow"), "it is not as get_edit_recipe gives it (a-code-of-tomorrow)");
});
