import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import { createRequire } from "node:module";
import { URL } from "node:url";
import {
  USER_FRAME_FORMAT, createGroup, createImageLayer, createShapeLayer, deepFreeze, findNode, stableHash, validateDoc,
} from "./editDocument.mjs";
import {
  FRAME_ID, MAX_RECIPE_BYTES, NOT_STORED, RECIPE_VERSION, RENDITIONS,
  assetPathOf, checkRecipe, checkStoredDoc, createRecipe, isAnyBehind, lutsIn, mapLuts, mapPictures, picturesToKeep, readOnlyKind, readRecipe,
  refOfText, renditionOf, sameFile, sourceIdOf, storedDoc, versionsOf, viaOf,
} from "./editRecipe.mjs";

const EXAMPLES = JSON.parse(fs.readFileSync(new URL("./fixtures/edit-document.json", import.meta.url), "utf8"));
const copy = (value) => JSON.parse(JSON.stringify(value));
const node = (doc, id) => findNode(doc, id).node;

// A hash for each name, and the asset of it.
const sha = (name) => stableHash(name);
const asset = (name, ext = "png") => ({ kind: "asset", sha1: sha(name), ext });
const named = (name, ext = "png") => `${sha(name)}.${ext}`;
const print = (name, patch) => ({ size: 8123456, mtimeMs: 1766361600000, quick: sha(name), ...patch });

const PLACE = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
const ANCHOR = { u: 0.5, v: 0.5 };
const URL_OF = "data:image/png;base64,AAAA";

// What an open editor has: the framed example, and a picture in each place there is one.
const RAW_INK = "/Users/me/handwriting/raw-1.png";
const LOOK = "/Users/me/Desktop/look.jpg";
const LIBRARY = `/Users/me/stickers/${sha("cat")}.png`;
function session() {
  const doc = copy(EXAMPLES.framed);
  const photo = node(doc, "photo");
  photo.children.push(
    createImageLayer({
      id: "ink", anchor: ANCHOR, height: 0.1, source: { kind: "file", path: RAW_INK }, pixels: { kind: "blob", sha1: "b1" },
      matte: { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 }, tint: { fill: "#fff" },
      generation: { kind: "handwriting", rawPath: RAW_INK, text: "夏天", prompt: "write 夏天", refImage: LOOK },
    }),
    createImageLayer({
      id: "badge", anchor: ANCHOR, height: 0.1, source: { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" }, pixels: { kind: "blob", sha1: "b2" },
    }),
    createImageLayer({ id: "cat", anchor: ANCHOR, height: 0.1, source: { kind: "library", id: sha("cat"), path: LIBRARY } }),
  );
  doc.artboards[0].children.push(
    createImageLayer({
      id: "board-badge", place: PLACE, height: 0.1, source: { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" }, pixels: { kind: "blob", sha1: "b3" },
    }),
    createImageLayer({ id: "mine", place: PLACE, height: 0.1, source: { kind: "personal-logo", key: "logo-1" }, pixels: { kind: "blob", sha1: "b4" } }),
    createImageLayer({
      id: "again", place: PLACE, height: 0.1, source: { kind: "file", path: "/Users/me/star.png" }, sourceVersions: [{ source: { kind: "file", path: "/Users/me/old-star.png" } }],
    }),
  );
  const frame = doc.artboards[0].children.find(({ type }) => type === "instance");
  frame.overrides = { ...frame.overrides, logo: { source: { kind: "personal-logo", key: "logo-2" } } };
  doc.components["user:1@1"] = {
    id: "user:1", version: 1, name: "我的", origin: "user", format: USER_FRAME_FORMAT,
    def: {
      layers: [
        { type: "sticker", stickerPath: LIBRARY },
        { type: "sticker", stickerPath: URL_OF },
        { type: "sticker", stickerPath: "/Users/me/mine.png", logoRef: { source: "personal", id: "logo-3", color: "#fff" } },
        { type: "sticker", stickerPath: "/Users/me/ink.png", handwriting: { rawPath: "/Users/me/raw-2.png", refImagePath: LOOK, fill: "#000" } },
        { type: "text", text: "data:image/png;base64,typed by the user" },
      ],
    },
  };
  return doc;
}

// The place of each, and what it is there. What a recipe goes without is marked.
const PLACES = [
  ['components["user:1@1"].def.layers[0].stickerPath', { kind: "file", path: LIBRARY }],
  ['components["user:1@1"].def.layers[1].stickerPath', { kind: "file", path: URL_OF }],
  ['components["user:1@1"].def.layers[2].stickerPath', { kind: "file", path: "/Users/me/mine.png" }],
  ['components["user:1@1"].def.layers[2].logoRef', { kind: "personal-logo", key: "logo-3" }],
  ['components["user:1@1"].def.layers[3].stickerPath', { kind: "file", path: "/Users/me/ink.png" }],
  ['components["user:1@1"].def.layers[3].handwriting.rawPath', { kind: "file", path: "/Users/me/raw-2.png" }],
  ['components["user:1@1"].def.layers[3].handwriting.refImagePath', { kind: "file", path: LOOK }, "left out"],
  ["artboards[0].children[0].source", { kind: "source", sid: "s1" }],
  ["artboards[0].children[0].children[1].source", { kind: "library", id: "3f9c0e6a51d27b8894c3fe20ad517c96b0e4d2f1" }],
  ["artboards[0].children[0].children[2].source", { kind: "file", path: RAW_INK }],
  ["artboards[0].children[0].children[2].pixels", { kind: "blob", sha1: "b1" }],
  ["artboards[0].children[0].children[2].generation.rawPath", { kind: "file", path: RAW_INK }],
  ["artboards[0].children[0].children[2].generation.refImage", { kind: "file", path: LOOK }, "left out"],
  ["artboards[0].children[0].children[3].source", { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" }],
  ["artboards[0].children[0].children[3].pixels", { kind: "blob", sha1: "b2" }],
  ["artboards[0].children[0].children[4].source", { kind: "library", id: sha("cat"), path: LIBRARY }],
  ['artboards[0].children[1].overrides["logo"].source', { kind: "personal-logo", key: "logo-2" }],
  ["artboards[0].children[3].source", { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" }],
  ["artboards[0].children[3].pixels", { kind: "blob", sha1: "b3" }, "left out"],
  ["artboards[0].children[4].source", { kind: "personal-logo", key: "logo-1" }],
  ["artboards[0].children[4].pixels", { kind: "blob", sha1: "b4" }],
  ["artboards[0].children[5].source", { kind: "file", path: "/Users/me/star.png" }],
  ["artboards[0].children[5].sourceVersions[0].source", { kind: "file", path: "/Users/me/old-star.png" }],
];
const GROUP = createGroup({ id: "group", children: [createImageLayer({ id: "deep", place: PLACE, height: 0.1, source: { kind: "file", path: "/Users/me/deep.webp" } })] });
// The same with all that is over the photo in groups, one in another on the photo, and what is
// beside it that is no frame.
function grouped() {
  const doc = session();
  const [board] = doc.artboards;
  const photo = node(doc, "photo");
  photo.children = [createGroup({ id: "g1", name: "标题", opacity: 60, children: [createGroup({ id: "g2", children: photo.children })] })];
  board.children = [...board.children.slice(0, 2), createGroup({ id: "g3", locked: true, children: board.children.slice(2) })];
  return doc;
}

const nameFor = (ref) => ref.path ?? ref.key ?? ref.sha1 ?? ref.id;
// As the main process keeps them: each under a hash, a logo beside its own reference.
const keep = (ref) => {
  if (ref.kind === "personal-logo") return { ...ref, asset: asset(nameFor(ref)), tintable: true };
  return ["blob", "library", "file"].includes(ref.kind) ? asset(nameFor(ref)) : undefined;
};
const KNOWN = { fingerprint: print("photo"), rendition: "original", orientation: 6 };
const stored = (doc = session()) => storedDoc(doc, { sources: { s1: KNOWN }, keep });
const FILE = { format: "jpeg", quality: 92, width: 6000, height: 4000, fingerprint: print("file") };
const recipeOf = (doc = stored(), patch) => createRecipe({ doc, file: FILE, render: { route: "canvas", app: "0.5.32" }, provenance: { at: "2026-12-22T08:00:00Z" }, ...patch });

// One of them after `change`.
function broken(change, make = recipeOf) {
  const value = copy(make());
  change(value);
  return value;
}

// ── The walk ─────────────────────────────────────────────────────────────────

test("the walk goes to every picture of a document, wherever it is", () => {
  const doc = session();
  doc.artboards[0].children.push(copy(GROUP));
  assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
  const found = [];
  const same = mapPictures(deepFreeze(doc), ({ ref, at, leftOut }) => { found.push([at, ref, ...(leftOut ? ["left out"] : [])]); });
  assert.deepEqual(found, [...PLACES, ["artboards[0].children[6].children[0].source", GROUP.children[0].source]]);
  assert.equal(same, doc);
});

test("the walk says what a picture is there: what one is made of, what is drawn of it, or what is kept of a logo", () => {
  const found = [];
  mapPictures(stored(), ({ at, place }) => { found.push([at, place]); });
  for (const [at, place] of found) assert.equal(place, at.endsWith(".pixels") ? "pixels" : at.endsWith(".asset") ? "kept" : "source", at);
  assert.equal(found.filter(([, place]) => place === "kept").length, 3);
});

test("a document that is walked is not written in, and shares what did not change", () => {
  const doc = deepFreeze(session());
  const next = mapPictures(doc, ({ ref }) => (ref.kind === "blob" && ref.sha1 === "b2" ? asset("b2") : undefined));
  assert.deepEqual(node(next, "badge").pixels, asset("b2"));
  assert.equal(next.components, doc.components);
  assert.equal(next.sources, doc.sources);
  assert.equal(node(next, "ink"), node(doc, "ink"));
  assert.equal(next.artboards[0].children[1], doc.artboards[0].children[1]);
  assert.notEqual(node(next, "photo"), node(doc, "photo"));
});

test("where a document has a string, a picture is put in as one", () => {
  const [sticker] = mapPictures(session(), ({ ref }) => (ref.path === LIBRARY ? asset("cat") : undefined)).components["user:1@1"].def.layers;
  assert.equal(sticker.stickerPath, `asset:${named("cat")}`);
});

test("a string stands for an asset by its name or its place in a catalog, and for a file otherwise", () => {
  const { sha1, ext } = asset("a", "webp");
  assert.deepEqual(refOfText(`asset:${sha1}.${ext}`), { kind: "asset", sha1, ext });
  for (const path of [`/c.afcatalog/edit-assets/${sha1.slice(0, 2)}/${sha1}.webp`, `C:\\c.afcatalog\\edit-assets\\${sha1.slice(0, 2)}\\${sha1}.webp`]) {
    assert.deepEqual(refOfText(path), { kind: "asset", sha1, ext, path });
  }
  for (const path of [LIBRARY, URL_OF, `asset:../${sha1}.webp`, `asset:${sha1}.heic`, "asset:x.png"]) assert.deepEqual(refOfText(path), { kind: "file", path });
});

// ── Storing ──────────────────────────────────────────────────────────────────

test("what a save copies is each picture once, and nothing a recipe goes without", () => {
  const doc = session();
  const kept = picturesToKeep(doc);
  const wanted = PLACES.filter(([, ref, leftOut]) => !leftOut && !["source", "brand-logo"].includes(ref.kind));
  const once = wanted.filter(([, ref], i) => wanted.findIndex(([, other]) => stableHash(other) === stableHash(ref)) === i);
  assert.deepEqual(kept, once.map(([at, ref]) => ({ ref, at })));
  assert.equal(kept.filter(({ ref }) => ref.path === RAW_INK).length, 1); // its source, and what its ink was cut out of
});

test("what is in edit-assets already is named too, a logo with the picture kept of it and not both", () => {
  const kept = picturesToKeep(stored()).map(({ ref }) => ref);
  assert.ok(kept.some((ref) => ref.kind === "asset" && ref.sha1 === sha("b1")));
  assert.deepEqual(kept.find((ref) => ref.key === "logo-1"), { kind: "personal-logo", key: "logo-1", asset: asset("logo-1"), tintable: true });
  assert.ok(!kept.some((ref) => ref.kind === "asset" && ref.sha1 === sha("logo-1")));
});

test("a stored document has no path of this computer but its photo's, and no picture of a session", () => {
  const doc = stored(deepFreeze(session()));
  assert.equal(checkStoredDoc(doc), null);
  const text = JSON.stringify({ ...doc, sources: null });
  for (const gone of ["/Users/", '"blob"', '"library"', '"file"']) assert.ok(!text.includes(gone), gone);
  assert.deepEqual(doc.sources.s1, { ...EXAMPLES.framed.sources.s1, ...KNOWN });
});

test("a stored handwriting has its prompt and its two pictures, and not the one it was to look like", () => {
  const { source, pixels, generation, tint } = node(stored(), "ink");
  assert.deepEqual([source, pixels, tint], [asset(RAW_INK), asset("b1"), { fill: "#fff" }]);
  assert.deepEqual(generation, { kind: "handwriting", rawPath: `asset:${named(RAW_INK)}`, text: "夏天", prompt: "write 夏天" });
});

test("a camera's logo keeps its pixels on the photo only: on the artboard the layout finds it again", () => {
  const doc = stored();
  assert.deepEqual(node(doc, "badge").pixels, asset("b2"));
  assert.equal("pixels" in node(doc, "board-badge"), false);
  assert.deepEqual(node(doc, "board-badge").source, node(session(), "board-badge").source);
});

test("a logo of the user's stays the user's, with the picture kept of it beside", () => {
  const doc = stored();
  assert.deepEqual(node(doc, "mine").source, { kind: "personal-logo", key: "logo-1", asset: asset("logo-1"), tintable: true });
  const { logoRef } = doc.components["user:1@1"].def.layers[2];
  assert.deepEqual(logoRef, { source: "personal", id: "logo-3", color: "#fff", asset: asset("logo-3"), tintable: true });
  // One that is there no more, and was never kept: only its name.
  const lost = storedDoc(session(), { sources: { s1: KNOWN }, keep: (ref) => (ref.kind === "personal-logo" ? undefined : keep(ref)) });
  assert.deepEqual(node(lost, "mine").source, { kind: "personal-logo", key: "logo-1" });
  assert.equal(checkStoredDoc(lost), null);
});

test("a saved logo is the user's by its id, whatever else a template says of it", () => {
  const doc = session();
  const layer = doc.components["user:1@1"].def.layers[2];
  layer.logoRef = { ...layer.logoRef, variant: "wordmark", kind: "wordmark", strict: false };
  assert.deepEqual(picturesToKeep(doc), picturesToKeep(session()));
  const kept = stored(doc);
  assert.equal(checkStoredDoc(kept), null);
  assert.deepEqual(kept.components["user:1@1"].def.layers[2].logoRef, { ...layer.logoRef, asset: asset("logo-3"), tintable: true });
});

test("a LUT's hash is stored, which finds it on another computer", () => {
  const doc = session();
  node(doc, "photo").adjustments[0].lut.hash = sha("k2383");
  assert.equal(node(stored(doc), "photo").adjustments[0].lut.hash, sha("k2383"));
});

test("the walk of the LUTs goes to the photo's first, then to each picture's, wherever that is, and writes in nothing", () => {
  const doc = session();
  const [ofPhoto] = node(doc, "photo").adjustments;
  const graded = (id, patch) => createImageLayer({ id, source: { kind: "file", path: "/a.png" }, adjustments: [{ ...ofPhoto, ...patch, lut: { id } }] });
  node(doc, "photo").children.push({ ...graded("on it", { strength: 0.2 }), anchor: ANCHOR });
  doc.artboards[0].children.push(createGroup({ id: "g", children: [{ ...graded("in a group", { enabled: false }), place: PLACE }] }));
  node(doc, "cat").adjustments = [{ id: "e", kind: "exposure", v: 1 }, { id: "empty", kind: "lut", v: 1 }];
  deepFreeze(doc);
  assert.deepEqual(lutsIn(doc).map(({ lut, strength, enabled, node: { id } }) => [id, lut.id, strength, enabled]), [
    ["photo", ofPhoto.lut.id, ofPhoto.strength, true], ["on it", "on it", 0.2, true], ["in a group", "in a group", ofPhoto.strength, false],
  ]);
  const asked = [];
  assert.equal(mapLuts(doc, ({ lut, at }) => { asked.push([at, lut?.id]); }), doc);
  assert.deepEqual(asked.filter(([, id]) => !id).map(([at]) => at), [`${findNode(doc, "cat").path}.adjustments[1]`], "one that names none is asked about too");

  const changed = mapLuts(doc, ({ lut }) => (lut?.id === "in a group" ? { ...lut, hash: sha("cube") } : undefined));
  assert.deepEqual(node(changed, "in a group").adjustments, [{ ...ofPhoto, enabled: false, lut: { id: "in a group", hash: sha("cube") } }]);
  assert.equal(node(changed, "photo"), node(doc, "photo"));
  assert.equal(changed.sources, doc.sources);
});

test("opened, each asset has its path; stored again it is the same document", () => {
  const once = stored();
  const path = (ref) => ["/c.afcatalog", ...assetPathOf(ref)].join("/");
  const open = mapPictures(once, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: path(ref) } : undefined));
  assert.equal(node(open, "cat").source.path, path(asset(LIBRARY)));
  assert.equal(node(open, "ink").generation.rawPath, path(asset(RAW_INK)));
  assert.equal(open.components["user:1@1"].def.layers[0].stickerPath, path(asset(LIBRARY)));
  assert.equal(node(open, "mine").source.asset.path, path(asset("logo-1")));
  assert.equal(checkStoredDoc(open).reason, "assets");
  assert.equal(stableHash(storedDoc(open)), stableHash(once));
});

test("a photo whose file could not be read is stored with no fingerprint, not without the word", () => {
  const doc = storedDoc(session(), { sources: { s1: { ...KNOWN, fingerprint: null } }, keep });
  assert.equal(doc.sources.s1.fingerprint, null);
  assert.equal(checkStoredDoc(doc), null);
});

test("what is known of each source is put over its own, and one nothing is known of stays as it is", () => {
  const { sources, ...doc } = session();
  const [s2, s3] = ["/photos/two.png", "/photos/three.png"].map((path) => ({ ...sources.s1, path, fingerprint: null }));
  const stored = storedDoc({ ...doc, sources: { ...sources, s2, s3 } }, { sources: { s1: KNOWN, s2: { fingerprint: KNOWN.fingerprint }, s9: KNOWN }, keep });
  assert.deepEqual(stored.sources, { s1: { ...sources.s1, ...KNOWN }, s2: { ...s2, fingerprint: KNOWN.fingerprint }, s3 });
  assert.deepEqual(Object.keys(stored.sources), ["s1", "s2", "s3"]);
});

test("an asset's place is made of a hash and one of three extensions, or of nothing", () => {
  assert.deepEqual(assetPathOf(asset("a", "jpg")), ["edit-assets", sha("a").slice(0, 2), named("a", "jpg")]);
  for (const ref of [
    { sha1: "../../../etc/passwd", ext: "png" }, { sha1: sha("a").toUpperCase(), ext: "png" }, { sha1: `${sha("a")}\n`, ext: "png" }, { sha1: [sha("a")], ext: "png" },
    { sha1: sha("a"), ext: "heic" }, { sha1: sha("a"), ext: "png/../x" }, { sha1: sha("a") }, {},
  ]) assert.throws(() => assetPathOf({ kind: "asset", ...ref }), RangeError);
});

// ── The envelope ─────────────────────────────────────────────────────────────

test("a recipe has its document, its file, how it was made and the names of its assets", () => {
  const recipe = recipeOf();
  assert.deepEqual(Object.keys(recipe), ["kind", "v", "doc", "file", "render", "provenance", "assets"]);
  assert.deepEqual([recipe.kind, recipe.v], ["afterframe.edit-recipe", 1]);
  assert.deepEqual(recipe.file, { slice: null, ...FILE });
  assert.deepEqual(recipe.render, { route: "canvas", app: "0.5.32", maskKeys: null });
  assert.deepEqual(recipe.provenance, { via: "editor", batchId: null, derivedFrom: null, at: "2026-12-22T08:00:00Z" });
  const names = [LIBRARY, URL_OF, "/Users/me/mine.png", "logo-3", "/Users/me/ink.png", "/Users/me/raw-2.png", "3f9c0e6a51d27b8894c3fe20ad517c96b0e4d2f1",
    RAW_INK, "b1", "b2", "logo-2", "logo-1", "b4", "/Users/me/star.png", "/Users/me/old-star.png"];
  assert.deepEqual(recipe.assets, names.map((name) => named(name)).sort());
  assert.equal(checkRecipe(recipe), null);
  // What a save has no word for is null, and not left out of the text.
  const bare = createRecipe({ doc: stored(), file: { ...FILE, slice: undefined }, render: { maskKeys: undefined } });
  assert.deepEqual([bare.file.slice, bare.render.maskKeys], [null, null]);
});

test("a recipe that is made is the same one when it is read", () => {
  const recipe = recipeOf();
  const read = readRecipe(JSON.stringify(recipe));
  assert.equal(read.readOnly, null);
  assert.equal(stableHash(read.recipe), stableHash(recipe));
  assert.equal(stableHash(read.doc), stableHash(recipe.doc));
  assert.equal(readRecipe(recipe).readOnly, null); // what its text says does too
});

test("each kind of bad recipe is refused with one word, and where", () => {
  const photo = (recipe) => node(recipe.doc, "photo");
  const cases = [
    [(r) => { r.kind = "afterframe.edit"; }, "invalid", "kind"],
    [(r) => { r.v = 2; }, "invalid", "v"],
    [(r) => { delete r.doc; }, "invalid", "doc"],
    [(r) => { r.doc.version = 1; }, "invalid", "doc.version"],
    [(r) => { photo(r).opacity = "x"; photo(r).source.sid = "s9"; }, "invalid"],
    [(r) => { r.doc.sources.s2 = copy(r.doc.sources.s1); }, "invalid", "doc.sources"],
    [(r) => { r.doc.sources.s1.rendition = "raw-embedded"; }, "invalid", 'doc.sources["s1"].rendition'],
    [(r) => { r.doc.sources.s1.orientation = 9; }, "invalid", 'doc.sources["s1"].orientation'],
    [(r) => { r.doc.sources.s1.fingerprint.quick = "x"; }, "invalid", 'doc.sources["s1"].fingerprint'],
    [(r) => { delete r.file; }, "invalid", "file"],
    [(r) => { r.file.format = "heic"; }, "invalid", "file.format"],
    [(r) => { r.file.quality = 0; }, "invalid", "file.quality"],
    [(r) => { r.file.width = 1.5; }, "invalid", "file.width"],
    [(r) => { r.file.slice = { index: 3, count: 3 }; }, "invalid", "file.slice"],
    [(r) => { r.file.fingerprint.mtimeMs = 0.5; }, "invalid", "file.fingerprint"],
    [(r) => { r.file.fingerprint = null; }, "invalid", "file.fingerprint"],
    [(r) => { delete r.render; }, "invalid", "render"],
    [(r) => { delete r.render.maskKeys; }, "invalid", "render.maskKeys"],
    [(r) => { r.provenance = null; }, "invalid", "provenance"],
    [(r) => { r.assets.pop(); }, "assets", "assets"],
    [(r) => { r.assets.push("x.png"); }, "assets", "assets"],
    [(r) => { r.assets = [r.assets.join()]; }, "assets", "assets"],
    [(r) => { r.assets = [r.assets]; }, "assets", "assets"],
    [(r) => { r.assets[0] = { toString: 1 }; }, "assets", "assets"],
    [(r) => { r.assets = null; }, "assets", "assets"],
    [(r) => { node(r.doc, "t1").text = "字".repeat(MAX_RECIPE_BYTES / 3); }, "too_large", ""],
  ];
  for (const [change, reason, at] of cases) {
    const found = checkRecipe(broken(change));
    assert.equal(found?.reason, reason, String(change));
    if (at !== undefined) assert.equal(found.at, at);
    assert.ok(NOT_STORED.includes(found.reason));
  }
  for (const value of [null, undefined, "x", [], {}]) assert.equal(checkRecipe(value).reason, "invalid");
});

test("a document with its layers in groups is stored and read as it is, with the pictures it has without them", () => {
  const doc = stored(grouped());
  assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
  assert.deepEqual([checkStoredDoc(doc), checkRecipe(recipeOf(doc))], [null, null]);
  assert.deepEqual(readRecipe(JSON.stringify(recipeOf(doc))), { recipe: recipeOf(doc), doc, readOnly: null });
  assert.deepEqual(recipeOf(doc).assets, recipeOf().assets);
  assert.deepEqual(picturesToKeep(grouped()).map(({ ref }) => ref), picturesToKeep(session()).map(({ ref }) => ref));
  for (const id of ["ink", "badge", "board-badge", "mine"]) assert.deepEqual(node(doc, id), node(stored(), id));
});

// The edit on a repaint of its photo, which was flattened before that: three sources.
function repainted(doc = stored(), inUse = "s3") {
  const next = copy(doc);
  for (const [sid, name] of [["s2", "flattened"], ["s3", "repainted"]]) {
    next.sources[sid] = { assetId: name, path: `/photos/${name}.png`, rendition: "original", fingerprint: print(name), s1Aspect: next.sources.s1.s1Aspect, orientation: 1 };
  }
  Object.assign(node(next, "photo"), {
    source: { kind: "source", sid: inUse },
    sourceVersions: [["s2", "flatten", null], ["s3", "repaint", "job-1"]].map(([sid, via, job]) => ({ source: { kind: "source", sid }, via, at: "2026-12-23T08:00:00Z", job })),
  });
  return next;
}

test("a photo has the pictures that were made of it as sources too, and is drawn from any of them", () => {
  for (const [inUse, via] of [["s1", null], ["s2", "flatten"], ["s3", "repaint"]]) {
    const doc = repainted(stored(), inUse);
    assert.deepEqual([sourceIdOf(doc), viaOf(doc, inUse)], [inUse, via]);
    assert.deepEqual([checkStoredDoc(doc), checkRecipe(recipeOf(doc))], [null, null]);
    assert.deepEqual(readRecipe(JSON.stringify(recipeOf(doc))), { recipe: recipeOf(doc), doc, readOnly: null });
    assert.deepEqual(readRecipe(doc, { given: true }), { recipe: null, doc, readOnly: null });
  }
  assert.deepEqual(versionsOf(repainted()).map(({ source: { sid } }) => sid), ["s2", "s3"]);
  assert.deepEqual([versionsOf(stored()), sourceIdOf(stored())], [[], "s1"]);
  // They are files of the user's: nothing of them is copied into the library.
  assert.deepEqual(recipeOf(repainted()).assets, recipeOf().assets);
});

test("each source is one the photo names, and as one is said to be", () => {
  const cases = [
    [(d) => { node(d, "photo").sourceVersions.pop(); node(d, "photo").source.sid = "s2"; }, "sources", "sources"],
    [(d) => { node(d, "photo").sourceVersions = []; node(d, "photo").source.sid = "s1"; }, "sources", "sources"],
    [(d) => { d.sources.s4 = copy(d.sources.s3); }, "sources", "sources"],
    [(d) => { delete d.sources.s1; }, "sources", "sources"],
    [(d) => { d.sources.s3.rendition = "raw-embedded"; }, 'sources["s3"].rendition', "rendition"],
    [(d) => { d.sources.s2.path = 5; }, 'sources["s2"].path', "path"],
    [(d) => { delete d.sources.s3.fingerprint; }, 'sources["s3"].fingerprint', "fingerprint"],
    // Named by another picture, it is nothing the photo was made into.
    [(d) => { node(d, "cat").sourceVersions = node(d, "photo").sourceVersions.splice(0, 1); }, "sources", "sources"],
  ];
  for (const [change, at, code] of cases) {
    const doc = broken(change, repainted);
    assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
    assert.deepEqual(checkStoredDoc(doc), { reason: "invalid", at, code }, String(change));
    const { readOnly } = readRecipe(recipeOf(doc));
    assert.equal(readOnlyKind(readOnly), ["sources", "rendition"].includes(code) ? "newer" : "unreadable");
  }
  const twice = broken((d) => { node(d, "cat").sourceVersions = copy(node(d, "photo").sourceVersions); }, repainted);
  assert.equal(checkStoredDoc(twice).code, "unknown-source");
});

test("a document with no photo of its own is refused, and not an error", () => {
  const doc = stored();
  delete doc.sources;
  node(doc, "photo").source = { kind: "brand-logo", logoRef: { id: "leica" } };
  assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
  assert.deepEqual(checkStoredDoc(doc), { reason: "invalid", at: "sources", code: "sources" });
});

test("a document has the layers the editor has, its frame by the name the editor finds it by", () => {
  const frameOf = (doc) => doc.artboards[0].children.find(({ type }) => type === "instance");
  const cases = [
    [(doc) => { frameOf(doc).id = "mark"; }, "artboards[0].children[1]", "frame"],
    [(doc) => { doc.artboards[0].children = doc.artboards[0].children.filter((layer) => layer !== frameOf(doc)); node(doc, "cat").id = FRAME_ID; }, "artboards[0].children[0].children[4]", "frame"],
    // In a group on the photo a wash, on the artboard its frame, and one that cuts off.
    [(doc) => { node(doc, "photo").children.push(createGroup({ id: "g", children: [createShapeLayer({ id: "wash" })] })); }, "artboards[0].children[0].children[5].children[0]", "layer"],
    [(doc) => { doc.artboards[0].children[1] = createGroup({ id: "g", children: [frameOf(doc)] }); }, "artboards[0].children[1].children[0]", "layer"],
    [(doc) => { doc.artboards[0].children.push({ ...copy(GROUP), kind: "clip", width: 0.2, height: 0.2, place: PLACE }); }, "artboards[0].children[6]", "layer"],
    [(doc) => { doc.artboards[0].children.push(createShapeLayer({ id: "wash" })); }, "artboards[0].children[6]", "layer"],
  ];
  for (const [change, at, code] of cases) {
    const doc = broken(change, stored);
    assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
    assert.deepEqual(checkStoredDoc(doc), { reason: "invalid", at, code });
    const { readOnly } = readRecipe(recipeOf(doc));
    assert.deepEqual(readOnly, { reason: code, at: `doc.${at}`, code });
    assert.equal(readOnlyKind(readOnly), "newer");
  }
});

test("a picture only this session finds is refused, wherever it is", () => {
  const other = [
    [{ kind: "blob", sha1: "b9" }, "picture"], [{ kind: "library", id: sha("x"), path: LIBRARY }, "picture"], [{ kind: "file", path: "/x.png" }, "picture"],
    [{ kind: "file", path: URL_OF }, "picture"], [{ ...asset("x"), path: "/x.png" }, "path"], [{ ...asset("x"), sha1: "../../x" }, "asset"], [{ ...asset("x"), ext: "heic" }, "asset"],
  ];
  // The photo's own source is one of the document's, and a saved logo is always the user's.
  const places = PLACES.filter(([at, ref, leftOut]) => !leftOut && ref.kind !== "source" && !at.endsWith("logoRef")).map(([at]) => at);
  assert.equal(places.length, 18);
  for (const place of places) {
    for (const [ref, code] of other) {
      const doc = mapPictures(stored(), ({ at }) => (at === place ? ref : undefined));
      // A string that is no asset's is a file's.
      assert.deepEqual(checkStoredDoc(doc), { reason: "assets", at: place, code: place.endsWith("Path") ? "picture" : code });
    }
  }
  for (const pixels of [URL_OF, 5, { path: "/x.png" }, { kind: "later" }]) {
    const doc = broken((d) => { node(d, "cat").pixels = pixels; }, stored);
    assert.equal(checkStoredDoc(doc)?.reason, "assets");
  }
});

test("a picture is drawn from its path whatever it says it is, so none has one, and each is of a kind its place takes", () => {
  const [ink, cat, mine] = [2, 4].map((i) => `artboards[0].children[0].children[${i}]`).concat("artboards[0].children[4]");
  const [passport, online] = ["/Users/me/passport.png", "https://example.invalid/x.png"];
  const logo = { kind: "personal-logo", key: "x" };
  const cases = [
    [(d) => { node(d, "cat").pixels = { kind: "source", sid: "s1", path: passport }; }, `${cat}.pixels`],
    [(d) => { node(d, "cat").pixels = { kind: "mockup", path: URL_OF }; }, `${cat}.pixels`],
    [(d) => { node(d, "cat").pixels = { kind: "source", sid: "s9" }; }, `${cat}.pixels`],
    [(d) => { node(d, "cat").pixels = logo; }, `${cat}.pixels`],
    [(d) => { node(d, "cat").source = { kind: "brand-logo", logoRef: { id: "leica" }, path: passport }; }, `${cat}.source`],
    [(d) => { node(d, "cat").source = { kind: "mockup", path: passport }; }, `${cat}.source`],
    [(d) => { node(d, "cat").source = { kind: "mockup", id: "auto" }; }, `${cat}.source`, "unknown-source"],
    [(d) => { node(d, "cat").source = { kind: "source", sid: "s1" }; }, `${cat}.source`, "unknown-source"],
    [(d) => { node(d, "ink").generation.rawPath = { kind: "file", path: passport }; }, `${ink}.generation.rawPath`],
    [(d) => { node(d, "ink").generation.rawPath = asset("x"); }, `${ink}.generation.rawPath`],
    [(d) => { node(d, "ink").generation.rawPath = { toString: 1 }; }, `${ink}.generation.rawPath`],
    // What is kept of a logo is a file, and no other logo.
    [(d) => { node(d, "mine").source.asset = { kind: "brand-logo", logoRef: { id: "leica" } }; }, `${mine}.source.asset`],
    [(d) => { node(d, "mine").source.asset = { ...logo, asset: asset("x") }; }, `${mine}.source.asset`],
    [(d) => { node(d, "mine").source.asset = { ...asset("x"), path: passport }; }, `${mine}.source.asset`, "path"],
    [(d) => { d.components["user:1@1"].def.layers[2].logoRef.asset.sha1 = "../../x"; }, 'components["user:1@1"].def.layers[2].logoRef.asset', "asset"],
    // One that says it is the user's is drawn as that, from the path it has.
    [(d) => { node(d, "cat").source = { kind: "brand-logo", logoRef: { source: "personal", asset: { path: online } } }; }, `${cat}.source`, "camera-logo"],
    [(d) => { node(d, "cat").source = { kind: "brand-logo", logoRef: { variant: "symbol", asset: asset("x") } }; }, `${cat}.source`, "camera-logo"],
    [(d) => { node(d, FRAME_ID).overrides.model = { source: { kind: "brand-logo", logoRef: { source: "personal", asset: { path: passport } } } }; }, 'artboards[0].children[1].overrides["model"].source', "camera-logo"],
  ];
  for (const [change, at, code = "picture"] of cases) {
    const doc = broken(change, stored);
    assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
    assert.deepEqual(checkStoredDoc(doc), { reason: "assets", at, code }, String(change));
    assert.deepEqual(readRecipe(recipeOf(doc)).readOnly, { reason: code === "unknown-source" ? code : "unreadable", at: `doc.${at}`, code });
  }
});

test("a picture in a picture in a picture is refused, however deep it goes", () => {
  let nested = asset("x");
  for (let i = 0; i < 10000; i += 1) nested = { kind: "personal-logo", key: "x", asset: nested };
  for (const [name, at] of [["pixels", ".pixels"], ["source", ".source.asset"]]) {
    const doc = stored();
    node(doc, "cat")[name] = nested;
    assert.deepEqual(checkStoredDoc(doc), { reason: "assets", at: `artboards[0].children[0].children[4]${at}`, code: "picture" });
    assert.equal(readRecipe(recipeOf(doc)).readOnly.reason, "unreadable");
  }
});

test("a document that storedDoc did not go over is refused for what it should have taken off", () => {
  const doc = broken((d) => { node(d, "ink").generation.refImage = `asset:${named("look")}`; }, stored);
  assert.deepEqual(checkStoredDoc(doc), { reason: "assets", at: "artboards[0].children[0].children[2].generation.refImage", code: "picture" });
});

test("words that begin as a picture's URL does are words", () => {
  const doc = broken((d) => { node(d, "t1").text = URL_OF; }, stored);
  assert.equal(checkStoredDoc(doc), null);
});

test("its size is that of its text in UTF-8, and 256 KiB of it are taken", () => {
  const sized = (words, bytes = 0) => {
    const recipe = recipeOf(broken((d) => { node(d, "t1").text = words; }, stored));
    recipe.doc.artboards[0].name = "";
    const spare = bytes && bytes - Buffer.byteLength(JSON.stringify(recipe));
    recipe.doc.artboards[0].name = "a".repeat(spare);
    return recipe;
  };
  for (const words of ["ascii", "é", "夏".repeat(50000), "🌊".repeat(30000), "\ud83c", '"\n'.repeat(500)]) {
    const recipe = sized(words, MAX_RECIPE_BYTES);
    assert.equal(Buffer.byteLength(JSON.stringify(recipe)), MAX_RECIPE_BYTES);
    assert.equal(checkRecipe(recipe), null);
    recipe.doc.artboards[0].name += "a";
    assert.equal(checkRecipe(recipe).reason, "too_large");
  }
});

// ── Reading ──────────────────────────────────────────────────────────────────

test("a recipe of a later version is not read: only what made it knows what it says", () => {
  const later = { ...recipeOf(), v: RECIPE_VERSION + 1, doc: { of: "another shape" } };
  const read = readRecipe(JSON.stringify(later));
  assert.deepEqual(read, { recipe: later, doc: null, readOnly: { reason: "newer-recipe", at: "v", code: "newer-recipe" } });
  assert.equal(readOnlyKind(read.readOnly), "newer");
  assert.equal(checkRecipe(later).at, "v"); // and never written
});

test("a recipe that cannot be opened says why, and which of the three things that is", () => {
  const cases = [
    ["{", "unreadable", "unreadable"], ["null", "unreadable", "unreadable"], ["[]", "unreadable", "unreadable"], [undefined, "unreadable", "unreadable"],
    [{ ...recipeOf(), kind: "x" }, "unreadable", "unreadable"], [{ ...recipeOf(), v: 0 }, "unreadable", "unreadable"], [{ ...recipeOf(), v: "2" }, "unreadable", "unreadable"],
    [{ ...recipeOf(), doc: null }, "unreadable", "unreadable"], [broken((r) => { r.doc.version = 1; }), "unreadable", "unreadable"],
    [broken((r) => { r.doc.version = 3; }), "newer-version", "newer"],
    [broken((r) => { node(r.doc, "t1").type = "path"; }), "unknown-node", "newer"],
    [broken((r) => { node(r.doc, "photo").source.sid = "s9"; }), "unreadable", "unreadable"],
    [broken((r) => { node(r.doc, "cat").source.sha1 = "../../x"; }), "unreadable", "unreadable"],
    [broken((r) => { node(r.doc, "cat").source = { kind: "file", path: "/etc/passwd" }; }), "unreadable", "unreadable"],
    [broken((r) => { delete r.file; }), "unreadable", "unreadable"], [broken((r) => { r.file.quality = "x"; }), "unreadable", "unreadable"],
    [broken((r) => { r.file.slice = 7; }), "unreadable", "unreadable"], [broken((r) => { r.file.fingerprint = 5; }), "unreadable", "unreadable"],
    [broken((r) => { r.render = null; }), "unreadable", "unreadable"], [broken((r) => { delete r.render.maskKeys; }), "unreadable", "unreadable"],
    [broken((r) => { r.doc.sources.s2 = copy(r.doc.sources.s1); }), "sources", "newer"],
    [recipeOf(EXAMPLES.collage), "sources", "newer"],
    [broken((r) => { r.doc.sources.s1.rendition = "raw-embedded"; }), "rendition", "newer"],
    [broken((r) => { const [board] = r.doc.artboards; board.children.length = 1; board.children[0].id = board.driver = board.size.target = "other"; }), "photo", "newer"],
  ];
  for (const [raw, reason, kind] of cases) {
    const read = readRecipe(raw);
    assert.equal(read.readOnly?.reason, reason, JSON.stringify(raw)?.slice(0, 80));
    assert.equal(read.doc, null);
    assert.equal(readOnlyKind(read.readOnly), kind);
  }
});

test("a recipe with what this computer lacks is read-only there, and not anywhere else", () => {
  const read = readRecipe(recipeOf(), { capabilities: { lut: false } });
  assert.deepEqual(read.readOnly, { reason: "no-executor", at: "doc.artboards[0].children[0].adjustments[0]", code: "no-executor" });
  assert.equal(readOnlyKind(read.readOnly), "unsupported");
  assert.equal(readOnlyKind(readRecipe(recipeOf(), { capabilities: { depth: false } }).readOnly), "unsupported");
  assert.equal(readRecipe(recipeOf(), { capabilities: { lut: true, depth: true } }).readOnly, null);
});

test("the photo's depth is asked for by what is shown behind its subject, in a group too", () => {
  const asked = (change) => isAnyBehind(broken(change, () => EXAMPLES.groups));
  const behind = { mask: "depth", invert: false, z: 0.4 };
  assert.equal(asked(() => {}), true); // t1, in a group
  const front = (doc) => { node(doc, "t1").occlusion = null; };
  assert.equal(asked(front), false);
  assert.equal(asked((doc) => { node(doc, "t1").occlusion.z = 1; }), false); // 1 is before everything
  assert.equal(asked((doc) => { front(doc); node(doc, "t2").occlusion = behind; }), true); // in a group in that
  assert.equal(asked((doc) => { front(doc); node(doc, "photo").children.push({ ...node(doc, "t1"), id: "t3", occlusion: behind }); }), true);
  for (const id of ["t1", "group-1"]) assert.equal(asked((doc) => { node(doc, id).visible = false; }), false, `${id} is hidden`);
  assert.equal(asked((doc) => { front(doc); node(doc, "t2").occlusion = behind; node(doc, "group-2").visible = false; }), false);
  assert.equal(isAnyBehind(EXAMPLES.framed), true);
});

test("a recipe the first version that stores one left in a library is read, and made again, as it was", () => {
  // Of a photo with a crop, a wash, words and a picture on it, in a template's frame, with
  // words of the user's beside it. e2e 225 has the file it is of.
  const { recipe, pictures } = JSON.parse(fs.readFileSync(new URL("./fixtures/rc1-recipe.json", import.meta.url), "utf8"));
  const { doc, readOnly } = readRecipe(JSON.stringify(recipe));
  assert.equal(readOnly, null);
  assert.deepEqual(doc, recipe.doc);
  const { file, render, provenance } = recipe;
  assert.deepEqual(createRecipe({ doc, file, render, provenance }), recipe);
  assert.deepEqual(recipe.assets, Object.keys(pictures));
});

test("fields this version does not know are in the envelope still, and in the document", () => {
  const { recipe, doc } = readRecipe(broken((r) => { r.later = 1; r.doc.later = 2; }));
  assert.deepEqual([recipe.later, doc.later], [1, 2]);
});

// ── An agent's ───────────────────────────────────────────────────────────────

test("an agent gives a recipe or its document alone, and an asset's path is not taken from it", () => {
  const recipe = recipeOf();
  const same = stableHash(recipe.doc);
  const opened = mapPictures(recipe.doc, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: `/elsewhere/edit-assets/ab/${ref.sha1}.${ref.ext}` } : undefined));
  for (const value of [recipe, { ...recipe, doc: opened }, { kind: recipe.kind, v: 1, doc: recipe.doc }]) {
    const read = readRecipe(value, { given: true });
    assert.equal(read.readOnly, null);
    assert.equal(stableHash(read.doc), same);
  }
  for (const value of [recipe.doc, opened, JSON.stringify(recipe.doc)]) assert.deepEqual(readRecipe(value, { given: true }), { recipe: null, doc: recipe.doc, readOnly: null });
  // The catalog has none of these.
  for (const value of [recipe.doc, { ...recipe, doc: opened }]) assert.equal(readRecipe(value).readOnly.reason, "unreadable");
});

test("an agent's pictures may be files, by an absolute path, and are kept as the editor's are", () => {
  for (const path of ["/Users/me/star.png", "C:\\Pictures\\star.png", "d:/star.png", "\\\\nas\\photos\\star.png"]) {
    const doc = broken((d) => { node(d, "cat").source = { kind: "file", path }; d.components["user:1@1"].def.layers[0].stickerPath = path; }, stored);
    assert.deepEqual(checkStoredDoc(doc), { reason: "assets", at: 'components["user:1@1"].def.layers[0].stickerPath', code: "picture" });
    const read = readRecipe(doc, { given: true });
    assert.equal(read.readOnly, null);
    assert.deepEqual(node(read.doc, "cat").source, { kind: "file", path });
    assert.equal(picturesToKeep(read.doc).filter(({ ref }) => ref.kind === "file").length, 1);
    assert.equal(checkStoredDoc(storedDoc(read.doc, { keep })), null);
  }
});

test("what an agent gives that cannot be drawn is refused with where, and with what is wrong there", () => {
  const at = "artboards[0].children[0].children[4].source";
  const cases = [
    [(d) => { node(d, "cat").source = { kind: "file", path: "star.png" }; }, "unreadable", at, "path"],
    [(d) => { node(d, "cat").source = { kind: "file", path: "../star.png" }; }, "unreadable", at, "path"],
    [(d) => { node(d, "cat").source = { kind: "file", path: "C:star.png" }; }, "unreadable", at, "path"],
    [(d) => { node(d, "cat").source = { kind: "file", path: URL_OF }; }, "unreadable", at, "path"],
    [(d) => { node(d, "cat").source = { kind: "file" }; }, "unreadable", at, "path"],
    [(d) => { node(d, "cat").source = { kind: "blob", sha1: "b1" }; }, "unreadable", at, "picture"],
    [(d) => { node(d, "cat").source = { kind: "library", id: sha("cat"), path: LIBRARY }; }, "unreadable", at, "picture"],
    [(d) => { node(d, "cat").source.sha1 = "../../x"; }, "unreadable", at, "asset"],
    [(d) => { node(d, "mine").source.asset = { kind: "file", path: "/x.png" }; }, "unreadable", "artboards[0].children[4].source.asset", "picture"],
    [(d) => { node(d, "t1").fontSize = "big"; }, "unreadable", "artboards[0].children[0].children[0].fontSize", "bad-number"],
    [(d) => { node(d, "photo").adjustments[0].kind = "exposure"; }, "unimplemented-adjustment", "artboards[0].children[0].adjustments[0]", "unimplemented-adjustment"],
    [(d) => { delete d.schema; }, "unreadable", "schema", "schema"],
    [(d) => { d.version = 1; }, "unreadable", "version", "version"],
  ];
  for (const [change, reason, where, code] of cases) {
    const doc = broken(change, stored);
    assert.deepEqual(readRecipe(doc, { given: true }).readOnly, { reason, at: where, code }, String(change));
    assert.deepEqual(readRecipe({ ...recipeOf(), doc }, { given: true }).readOnly, { reason, at: `doc.${where}`, code });
  }
  assert.deepEqual(readRecipe({ ...recipeOf(), v: 2 }, { given: true }).readOnly, { reason: "newer-recipe", at: "v", code: "newer-recipe" });
  for (const value of [null, 5, "{", [], {}, { recipe: recipeOf() }]) assert.equal(readRecipe(value, { given: true }).readOnly.reason, "unreadable");
});

// ── The photo's file ─────────────────────────────────────────────────────────

test("a file is the one it was by its size and date, or by what is in it when only its date is another", () => {
  const was = print("a");
  const { size, mtimeMs } = was;
  const cases = [
    [was, was, true],
    [was, { size, mtimeMs }, true], // its content is not asked for
    [was, { size, mtimeMs: mtimeMs + 1 }, null], // it is now
    [was, { size, mtimeMs: mtimeMs + 1, quick: sha("a") }, true],
    [was, { size, mtimeMs: mtimeMs + 1, quick: sha("b") }, false],
    [was, { size, mtimeMs: mtimeMs + 1, quick: null }, false],
    [was, { size: size + 1, mtimeMs, quick: sha("a") }, false],
    [was, null, false],
    [was, undefined, false],
    [{ ...was, quick: null }, { size, mtimeMs }, true],
    [{ ...was, quick: null }, { size, mtimeMs: mtimeMs + 1 }, false],
    [{ ...was, quick: null }, { size, mtimeMs: mtimeMs + 1, quick: null }, false],
    [{ ...was, quick: null, gone: true }, { size, mtimeMs }, false],
    [{ ...was, gone: true }, was, false],
    [null, was, false],
    [{ size, mtimeMs }, was, false], // of no recipe
    [{}, {}, false],
  ];
  for (const [then, now, same] of cases) assert.equal(sameFile(then, now), same, JSON.stringify([then, now]));
});

test("a source says which picture of the photo was edited", () => {
  const cases = [
    [{}, "original"],
    [{ path: "/a.JPG" }, "original"],
    [{ path: "/a.heic" }, "transcode"],
    [{ source: "transcode", path: "/a.jpg" }, "transcode"],
    [{ source: "hd", path: "/a.CR3" }, "raw-hd"],
    [{ source: "full-render", path: "/a.CR3" }, "raw-render"],
    [{ source: "full-render", path: "/a.CR3", neutral: true }, "raw-neutral"],
    [{ neutral: true }, "raw-neutral"],
    // The editor's of a RAW: rawEditSource's answer, or none.
    [{ full: true, path: "/a.CR3" }, "raw-render"],
    [{ full: false, path: "/a.CR3" }, "raw-hd"],
    [{ full: true, neutral: true }, "raw-neutral"],
  ];
  for (const [read, rendition] of cases) assert.equal(renditionOf(read), rendition, JSON.stringify(read));
  assert.deepEqual([...new Set(cases.map(([, rendition]) => rendition))].sort(), [...RENDITIONS].sort());
  for (const source of ["preview", "raw-hd", "toString", null]) assert.throws(() => renditionOf({ source }), RangeError);
});

test("the main process requires it as it is", () => {
  assert.equal(createRequire(import.meta.url)("./editRecipe.mjs").checkRecipe, checkRecipe);
});
