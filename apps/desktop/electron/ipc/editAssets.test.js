const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { createDialogs } = require("./dialogs");
const { register } = require("./editAssets");
const { fileIdentity, orientationOf } = require("./renditionInfo");
const { fingerprintOf, lutOf } = require("../editRecipes");
const EXAMPLES = require("../../shared/fixtures/edit-document.json");
const { USER_FRAME_FORMAT, createImageLayer, findNode } = require("../../shared/editDocument.mjs");
const { assetPathOf, checkRecipe, createRecipe, mapPictures } = require("../../shared/editRecipe.mjs");

const sha1 = (bytes) => crypto.createHash("sha1").update(bytes).digest("hex");
const picture = (color, format = "png", size = 4) => sharp({ create: { width: size, height: size, channels: 4, background: color } }).toFormat(format).toBuffer();
const dataUrl = (bytes) => `data:image/png;base64,${bytes.toString("base64")}`;
const assetOf = (bytes, ext = "png") => ({ kind: "asset", sha1: sha1(bytes), ext });

// A library, a folder of the user's, one that is nobody's business, and what the app has.
async function setup(t, { transcodeToJpeg = async () => null, hasDb = true, platform = process.platform } = {}) {
  t.mock.method(console, "warn", () => {});
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-edit-assets-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, "a.afcatalog");
  const userData = path.join(dir, "userData");
  const put = (name, bytes) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    return file;
  };
  put("a.afcatalog/catalog.db", "");
  const photo = put("photos/IMG_42.JPG", await sharp({ create: { width: 8, height: 6, channels: 3, background: "#404040" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer());
  const handlers = new Map();
  const isAllowed = async (file) => !file.startsWith(path.join(dir, "private"));
  const stored = { text: null };
  // The dialog a picture is chosen in: what is chosen, and what it was asked for with.
  const picking = { filePaths: [], asked: [], settings: {} };
  const dialogs = createDialogs({
    dialog: { showOpenDialog: async (options) => { picking.asked.push(options); return { canceled: !picking.filePaths.length, filePaths: picking.filePaths }; } },
    platform: "darwin",
    readAppSettings: () => picking.settings,
    updateAppSettings: async (mutate) => { picking.settings = await mutate(picking.settings); },
  });
  const services = {
    luts: null,
    renditionInfo: async ({ path: file }) => ({ orientation: orientationOf(await sharp(file).metadata()) }),
  };
  const api = register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    catalog: { path: () => root, state: () => ({ currentCatalogPath: root, catalogHasDb: () => hasDb }) },
    commands: {
      getEditRecipe: async (assetId) => ({ asset_id: assetId, path: photo, recipe_text: stored.text, source: null, sources: { s1: null } }),
      checkSources: async () => ({}),
    },
    services,
    heldOriginals: { versionOf: async (file) => ((await isAllowed(file)) ? fileIdentity(file) : null) },
    media: { isAllowedMediaPathLoaded: isAllowed },
    transcodeToJpeg,
    getUserDataPath: () => userData,
    dialogs, platform, nativeBin: dir, t: () => (key) => key,
  });
  const doc = structuredClone(EXAMPLES.framed);
  doc.sources.s1 = { ...doc.sources.s1, path: photo, fingerprint: null, orientation: 1 };
  const layers = findNode(doc, "photo").node.children;
  layers.splice(1); // its sticker is of a library that is not there
  const add = (id, members) => {
    const layer = createImageLayer({ id, anchor: { u: 0.5, v: 0.5 }, height: 0.1, ...members });
    layers.push(layer);
    return layer;
  };
  const call = (channel, ...args) => handlers.get(`workspace:${channel}`)({}, ...args);
  const version = await fileIdentity(photo);
  return {
    dir, root, userData, put, photo, doc, add, version, api, call, stored, services, picking,
    prepare: (blobs, s1 = { version }) => call("prepare-edit-recipe", { doc, blobs, sources: { s1 } }),
    fileOf: (asset) => path.join(root, ...assetPathOf(asset)),
    keptFiles: () => fs.readdirSync(path.join(root, "edit-assets"), { recursive: true }).filter((name) => /\.\w+$/.test(name)).map((name) => path.basename(name)).sort(),
  };
}

test("every picture of an edit is copied into the library, under its content's hash, and the document says so", async (t) => {
  const { put, doc, add, prepare, fileOf, keptFiles, userData } = await setup(t);
  const [raw, ink, sticker, badge, logo, saved, other] = await Promise.all(["red", "lime", "blue", "gray", "white", "teal", "navy"].map((color, i) => picture(color, ["png", "png", "webp", "png", "png", "png", "jpeg"][i])));
  add("ink", {
    source: { kind: "file", path: put("stickers/raw.png", raw) }, pixels: { kind: "blob", sha1: "b1" },
    generation: { kind: "handwriting", rawPath: path.join(userData, "../stickers/raw.png"), text: "夏天", prompt: "write 夏天", refImage: put("Desktop/look.jpg", other) },
  });
  add("cat", { source: { kind: "library", id: sha1(sticker), path: put("stickers/cat.webp", sticker) } });
  add("badge", { source: { kind: "brand-logo", logoRef: { id: "leica" }, bind: "driver" }, pixels: { kind: "blob", sha1: "b2" } });
  add("mine", { source: { kind: "personal-logo", key: "logo-1" } });
  put("userData/afterframe/personal-logos/logo-1.png", logo);
  put("userData/afterframe/personal-logos.json", JSON.stringify({ version: 1, logos: [{ id: "logo-1", file: "logo-1.png", tintable: true }] }));
  doc.components["user:1@1"] = {
    id: "user:1", version: 1, name: "我的", origin: "user", format: USER_FRAME_FORMAT,
    def: { layers: [{ type: "sticker", stickerPath: put("stickers/no extension", other) }, { type: "sticker", stickerPath: dataUrl(saved) }] },
  };

  const answer = await prepare({ b1: dataUrl(ink), b2: dataUrl(badge) });
  assert.deepEqual([answer.reason, answer.at], [null, null]);
  const at = (id) => findNode(answer.doc, id).node;
  assert.deepEqual([at("ink").source, at("ink").pixels, at("ink").generation.rawPath], [assetOf(raw), assetOf(ink), `asset:${sha1(raw)}.png`]);
  assert.equal(at("ink").generation.refImage, undefined);
  assert.equal(at("ink").generation.prompt, "write 夏天");
  assert.deepEqual(at("cat").source, assetOf(sticker, "webp"));
  assert.deepEqual(at("badge").pixels, assetOf(badge));
  assert.deepEqual(at("mine").source, { kind: "personal-logo", key: "logo-1", asset: assetOf(logo), tintable: true });
  assert.deepEqual(answer.doc.components["user:1@1"].def.layers.map(({ stickerPath }) => stickerPath), [`asset:${sha1(other)}.jpg`, `asset:${sha1(saved)}.png`]);
  const kept = [[raw, "png"], [ink, "png"], [sticker, "webp"], [badge, "png"], [logo, "png"], [other, "jpg"], [saved, "png"]];
  assert.deepEqual(keptFiles(), kept.map(([bytes, ext]) => `${sha1(bytes)}.${ext}`).sort());
  for (const [bytes, ext] of kept) assert.ok(fs.readFileSync(fileOf(assetOf(bytes, ext))).equals(bytes), "its own bytes");
});

test("what is stored is read back with its pictures where they are, and is the same when it is stored again", async (t) => {
  const { add, put, prepare, call, stored, fileOf, photo } = await setup(t);
  const ink = await picture("lime");
  add("ink", { source: { kind: "file", path: put("raw.png", await picture("red")) }, pixels: { kind: "blob", sha1: "b1" } });
  const first = await prepare({ b1: dataUrl(ink) });
  const recipe = createRecipe({ doc: first.doc, file: { format: "jpeg", quality: 92, width: 8, height: 6, fingerprint: await fingerprintOf(photo) } });
  assert.equal(checkRecipe(recipe), null);
  stored.text = JSON.stringify(recipe);
  const { doc, missing, readOnly } = await call("get-edit-recipe", "out1");
  assert.deepEqual([missing, readOnly], [[], null]);
  assert.equal(findNode(doc, "ink").node.pixels.path, fileOf(assetOf(ink)));
  const again = await call("prepare-edit-recipe", { doc, sources: { s1: { version: await fileIdentity(photo) } } });
  assert.deepEqual(again.doc, JSON.parse(JSON.stringify(first.doc)));
});

test("a picture is stored once, and each save that uses it makes its date a new one", async (t) => {
  const { add, put, prepare, fileOf, keptFiles } = await setup(t);
  const bytes = await picture("red");
  const layer = add("star", { source: { kind: "file", path: put("star.png", bytes) } });
  add("same", { source: { kind: "file", path: put("the same star.png", bytes) } });
  const { doc } = await prepare();
  assert.equal(keptFiles().length, 1);
  const file = fileOf(assetOf(bytes));
  const isNew = () => Date.now() - fs.statSync(file).mtimeMs < 60_000;
  const { ino } = fs.statSync(file, { bigint: true });
  fs.utimesSync(file, 1, 1);
  await prepare();
  assert.ok(isNew(), "from its own file");
  assert.equal(keptFiles().length, 1);
  // Opened again: it is in the library already.
  fs.utimesSync(file, 1, 1);
  layer.source = { ...findNode(doc, "star").node.source, path: file };
  assert.equal((await prepare()).reason, null);
  assert.ok(isNew(), "from the library");
  assert.equal(fs.statSync(file, { bigint: true }).ino, ino, "and is not written again");
});

test("two saves of one picture at a time are both stored", async (t) => {
  const { add, put, prepare, keptFiles } = await setup(t);
  add("star", { source: { kind: "file", path: put("star.png", await picture("red")) } });
  const answers = await Promise.all([prepare(), prepare(), prepare()]);
  assert.deepEqual(answers.map(({ reason }) => reason), [null, null, null]);
  assert.equal(keptFiles().length, 1);
});

test("a picture that is not in the library any more is not said to be", async (t) => {
  const { add, prepare } = await setup(t);
  add("star", { source: assetOf(await picture("red")) });
  assert.deepEqual(await prepare(), { doc: null, reason: "assets", at: "artboards[0].children[0].children[1].source" });
});

// A kill on a disk without hard links, a power loss or a sync client leaves such a file, and
// its name is all a later save sees of it.
test("a file that has a picture's name and not its bytes is not taken for it, and is written over", async (t) => {
  const { root, add, put, prepare, fileOf, keptFiles } = await setup(t);
  const bytes = await picture("red", "png", 64);
  const layer = add("star", { source: { kind: "file", path: put("star.png", bytes) } });
  const file = fileOf(assetOf(bytes));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const [what, broken] of [["cut short", bytes.subarray(0, 40)], ["empty", Buffer.alloc(0)], ["never flushed", Buffer.alloc(bytes.length)]]) {
    fs.writeFileSync(file, broken);
    // Opened again there is nothing to write it from.
    for (const source of [assetOf(bytes), { kind: "personal-logo", key: "deleted", asset: assetOf(bytes) }]) {
      layer.source = source;
      assert.equal((await prepare()).reason, "assets", `${what}, ${source.kind}`);
    }
    layer.source = { kind: "file", path: path.join(path.dirname(root), "star.png") };
    assert.equal((await prepare()).reason, null, what);
    assert.ok(fs.readFileSync(file).equals(bytes), what);
    assert.deepEqual(keptFiles(), [path.basename(file)]);
  }
});

// What is cut off in the middle can only leave a part under another name.
test("a picture is not written at its name, on a disk without hard links either", async (t) => {
  const { add, put, prepare, fileOf } = await setup(t);
  const bytes = await picture("red");
  add("star", { source: { kind: "file", path: put("star.png", bytes) } });
  t.mock.method(fs.promises, "link", async () => { throw Object.assign(new Error("no links here"), { code: "ENOTSUP" }); });
  const opened = [];
  for (const how of ["open", "writeFile"]) {
    const real = fs.promises[how];
    t.mock.method(fs.promises, how, (file, ...rest) => { opened.push(file); return real(file, ...rest); });
  }
  assert.equal((await prepare()).reason, null);
  assert.ok(opened.length > 0 && !opened.includes(fileOf(assetOf(bytes))));
  assert.ok(fs.readFileSync(fileOf(assetOf(bytes))).equals(bytes));
});

test("a link at a picture's name is replaced, and what it leads to is left alone", async (t) => {
  const { add, put, prepare, fileOf } = await setup(t);
  const bytes = await picture("red");
  add("star", { source: { kind: "file", path: put("star.png", bytes) } });
  const outside = put("Documents/thesis.txt", "years of work");
  const file = fileOf(assetOf(bytes));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.symlinkSync(outside, file);
  } catch (err) {
    if (err.code === "EPERM") return t.skip("this account may not create links");
    throw err;
  }
  assert.equal((await prepare()).reason, null);
  assert.equal(fs.readFileSync(outside, "utf8"), "years of work");
  assert.ok(fs.lstatSync(file).isFile() && fs.readFileSync(file).equals(bytes));
});

// Windows refuses to rename over a file that is being read.
test("a picture another save has just stored is stored, whatever becomes of this one's own", async (t) => {
  const { add, put, prepare, fileOf } = await setup(t);
  const bytes = await picture("red");
  add("star", { source: { kind: "file", path: put("star.png", bytes) } });
  let theirs = bytes;
  t.mock.method(fs.promises, "rename", async (_from, to) => {
    fs.writeFileSync(to, theirs);
    throw Object.assign(new Error("in use"), { code: "EEXIST" });
  });
  assert.equal((await prepare()).reason, null);
  assert.ok(fs.readFileSync(fileOf(assetOf(bytes))).equals(bytes));
  fs.rmSync(fileOf(assetOf(bytes)));
  theirs = bytes.subarray(0, 10);
  assert.equal((await prepare()).reason, "assets");
});

test("a write that fails leaves no part of a file", async (t) => {
  const { root, add, put, prepare } = await setup(t);
  add("star", { source: { kind: "file", path: put("star.png", await picture("red")) } });
  const { writeFile } = fs.promises;
  const failing = t.mock.method(fs.promises, "writeFile", async (file, bytes) => {
    await writeFile(file, bytes.subarray(0, 10));
    throw Object.assign(new Error("the drive is gone"), { code: "EIO" });
  });
  assert.equal((await prepare()).reason, "assets");
  assert.equal(failing.mock.callCount(), 1);
  assert.deepEqual(fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => name), ["catalog.db"]);
  failing.mock.restore();
  assert.equal((await prepare()).reason, null);
});

// Only the path rules decide: an agent's document may name any file.
test("only a file the library may show is copied, and nothing outside its folder is written", async (t) => {
  const { dir, add, put, prepare } = await setup(t);
  const layer = add("star", { source: null });
  const secret = put("private/id card.png", await picture("red"));
  const before = fs.readdirSync(dir, { recursive: true }).sort();
  const outside = { kind: "asset", sha1: "../../../../private/id card", ext: "png" };
  for (const source of [
    { kind: "file", path: secret }, { kind: "file", path: path.join(dir, "photos", "..", "private", "id card.png") }, { kind: "library", id: "x", path: secret },
    { kind: "library", id: "x" }, outside, { ...outside, path: secret }, { kind: "blob", sha1: "b9" },
  ]) {
    layer.source = source;
    const { doc, reason } = await prepare();
    assert.deepEqual([doc, reason], [null, "assets"], JSON.stringify(source));
  }
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), before);
});

test("a HEIC is stored as what was drawn of it, any other format as a PNG", async (t) => {
  const jpeg = await sharp({ create: { width: 6, height: 4, channels: 3, background: "red" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const asked = [];
  let shown;
  const { add, put, prepare, fileOf } = await setup(t, { transcodeToJpeg: async (file) => { asked.push(path.basename(file)); return shown; } });
  shown = put("transcode-cache/1.jpg", jpeg);
  add("photo-of-a-star", { source: { kind: "file", path: put("star.HEIC", "a format sharp has no decoder for") } });
  const gif = await picture("blue", "gif");
  add("animated", { source: { kind: "file", path: put("star.gif", gif) } });
  const { doc } = await prepare();
  assert.deepEqual(asked, ["star.HEIC"]);
  assert.deepEqual(findNode(doc, "photo-of-a-star").node.source, assetOf(jpeg, "jpg"));
  const { source } = findNode(doc, "animated").node;
  assert.deepEqual([source.ext, (await sharp(fileOf(source)).metadata()).format], ["png", "png"]);
  const pixels = (input) => sharp(input).ensureAlpha().raw().toBuffer();
  assert.ok((await pixels(fileOf(source))).equals(await pixels(gif)));
  // One that could not be converted.
  shown = null;
  assert.equal((await prepare()).reason, "assets");
});

test("a logo of the user's is stored as it is today, as it was kept once it is deleted, and by its name alone where it never was", async (t) => {
  const { add, put, prepare, fileOf } = await setup(t);
  const [old, now] = await Promise.all(["red", "blue"].map((color) => picture(color)));
  const kept = assetOf(old);
  fs.mkdirSync(path.dirname(fileOf(kept)), { recursive: true });
  fs.writeFileSync(fileOf(kept), old);
  add("mine", { source: { kind: "personal-logo", key: "logo-1", asset: { ...kept, path: fileOf(kept) }, tintable: false } });
  add("lost", { source: { kind: "personal-logo", key: "logo-2" } });
  const stored = async () => { const { doc } = await prepare(); return ["mine", "lost"].map((id) => findNode(doc, id).node.source); };
  const lost = { kind: "personal-logo", key: "logo-2" };
  assert.deepEqual(await stored(), [{ kind: "personal-logo", key: "logo-1", asset: kept, tintable: false }, lost]);
  put("userData/afterframe/personal-logos/logo-1.png", now);
  put("userData/afterframe/personal-logos.json", JSON.stringify({ version: 1, logos: [{ id: "logo-1", file: "logo-1.png", tintable: true }] }));
  assert.deepEqual(await stored(), [{ kind: "personal-logo", key: "logo-1", asset: assetOf(now), tintable: true }, lost]);
});

test("the photo has the fingerprint of the version the edit was made on, and the orientation it was turned by", async (t) => {
  const { photo, put, version, prepare } = await setup(t);
  const { doc } = await prepare(undefined, { version, assetId: "a2" });
  assert.deepEqual(doc.sources.s1, { ...EXAMPLES.framed.sources.s1, assetId: "a2", path: photo, fingerprint: await fingerprintOf(photo), orientation: 6 });
  // The pixels are of another file: a RAW's render, upright. The fingerprint is not.
  const pixelPath = put("raw-edit-cache/1.jpg", await picture("red", "jpeg"));
  const raw = (await prepare(undefined, { version, pixelPath, rendition: "raw-render" })).doc.sources.s1;
  assert.deepEqual([raw.orientation, raw.rendition, raw.fingerprint], [1, "raw-render", await fingerprintOf(photo)]);
  // A LUT's render of a RAW looks otherwise on the other system: whose it is stays with it.
  put("raw-edit-cache/1.json", JSON.stringify({ renderer: "libraw" }));
  const rendererIn = async (known) => (await prepare(undefined, { version, pixelPath, ...known })).doc.sources.s1.renderer;
  assert.deepEqual([await rendererIn({ rendition: "raw-neutral" }), await rendererIn({ rendition: "raw-render" })], ["libraw", undefined]);
  // Written over since: what it was is on no disk, and nothing is ever taken for it.
  const { size, mtimeMs } = fs.statSync(photo);
  fs.writeFileSync(photo, await sharp({ create: { width: 9, height: 9, channels: 3, background: "red" } }).jpeg().toBuffer());
  assert.deepEqual((await prepare()).doc.sources.s1.fingerprint, { size, mtimeMs: Math.floor(mtimeMs), quick: null, gone: true });
  // Not said which version it was: not known, and that is no reason to store nothing.
  for (const source of [{}, { version: null }]) assert.equal((await prepare(undefined, source)).doc.sources.s1.fingerprint, null);
});

test("each source has its own fingerprint and orientation, and one nothing is said of stays as it is stored", async (t) => {
  const { put, photo, version, doc, call } = await setup(t);
  // The picture made of the photo is what the edit is on. Shown upright: it has no orientation.
  const made = put("photos/IMG_42_repaint.png", await picture("red"));
  const known = { assetId: "a7", path: made, rendition: "original", orientation: 1 };
  const before = { ...known, assetId: "a8", path: "/gone.png", fingerprint: { size: 1, mtimeMs: 2, quick: "0".repeat(40) } };
  doc.sources.s2 = { ...known, fingerprint: null, s1Aspect: doc.sources.s1.s1Aspect };
  doc.sources.s3 = { ...before, s1Aspect: doc.sources.s1.s1Aspect };
  const entry = { kind: "source", sid: "s2" };
  Object.assign(findNode(doc, "photo").node, { source: entry, sourceVersions: [{ source: entry, via: "repaint" }, { source: { kind: "source", sid: "s3" }, via: "repaint" }] });
  const prepare = (sources) => call("prepare-edit-recipe", { doc, sources });
  const { doc: stored } = await prepare({ s1: { version }, s2: { version: await fileIdentity(made) } });
  assert.deepEqual([stored.sources.s1.fingerprint, stored.sources.s1.orientation], [await fingerprintOf(photo), 6]);
  assert.deepEqual([stored.sources.s2.fingerprint, stored.sources.s2.orientation], [await fingerprintOf(made), 1]);
  assert.deepEqual(stored.sources.s3, doc.sources.s3);
  assert.deepEqual(Object.keys(stored.sources), ["s1", "s2", "s3"]);
  // Of the one the photo is drawn from it has to be said.
  assert.deepEqual(await prepare({ s1: { version } }), { doc: null, reason: "invalid", at: "sources" });
  // Its file is where whoever asks says it is, before where the document has it.
  doc.sources.s2.path = "/moved.png";
  const { s2: moved } = (await prepare({ s2: { version: await fileIdentity(made), path: made } })).doc.sources;
  assert.deepEqual([moved.path, moved.fingerprint], [made, await fingerprintOf(made)]);
});

test("a LUT is stored with the hash it has in the library today, and as it is where it is not there", async (t) => {
  const { services, prepare } = await setup(t);
  const lut = async () => (await prepare()).doc.artboards[0].children[0].adjustments[0].lut;
  const known = await lut(); // no library of LUTs
  const asked = [];
  services.luts = { read: async (id) => { asked.push(id); return { text: "", revision: "1", hash: "f".repeat(64) }; } };
  assert.deepEqual(await lut(), { ...known, hash: "f".repeat(64) });
  assert.deepEqual(asked, [known.id]);
  services.luts = { read: async () => ({ text: null, revision: null, hash: null }) };
  assert.deepEqual(await lut(), known);
  services.luts = { read: async () => { throw new Error("offline"); } };
  assert.deepEqual(await lut(), known);
});

// The window goes on grading by what it read of the LUT (features/lut/renderer/lut/lutPool.js).
test("a LUT whose file was replaced since is stored with the hash of what the picture is graded by", async (t) => {
  const { services, call, doc } = await setup(t);
  services.luts = { read: async () => ({ text: "", revision: "now", hash: "b".repeat(40) }) };
  const { doc: stored } = await call("prepare-edit-recipe", { doc, sources: { s1: {} }, lutHash: "a".repeat(40) });
  assert.equal(lutOf(stored).hash, "a".repeat(40));
});

test("the LUT of a picture added to the photo is stored with its hash too, and found by it once it was moved", async (t) => {
  const { services, stored, call, add, doc, put } = await setup(t);
  const [item] = findNode(doc, "photo").node.adjustments;
  const source = { kind: "file", path: put("photos/star.png", await picture("red")) };
  const graded = (id) => [{ ...item, lut: { ...item.lut, id, name: id, hash: null } }];
  for (const [id, lut] of [["one", "warm"], ["two", "warm"], ["three", "cold"]]) add(id, { source, adjustments: graded(lut) });
  const asked = [];
  services.luts = { read: async (id) => { asked.push(id); return { hash: sha1(`the file of ${id}`) }; } };
  // The window knows what it graded two of them by; of the rest it is the file as it is.
  const request = { doc, sources: { s1: {} }, lutHashes: { warm: "a".repeat(40) } };
  const { doc: ready } = await call("prepare-edit-recipe", request);
  const hashes = (of) => ["photo", "one", "two", "three"].map((id) => findNode(of, id).node.adjustments[0].lut.hash);
  assert.deepEqual(hashes(ready), [sha1(`the file of ${item.lut.id}`), "a".repeat(40), "a".repeat(40), sha1("the file of cold")]);
  assert.deepEqual(asked.sort(), ["cold", item.lut.id].sort());

  const file = { format: "jpeg", quality: 92, width: 8, height: 6, fingerprint: { size: 1, mtimeMs: 1, quick: "0".repeat(40) } };
  stored.text = JSON.stringify(createRecipe({ doc: ready, file }));
  services.luts = { read: async (id) => ({ hash: id === "warm" ? null : sha1(`the file of ${id}`) }), idOfHash: async (hash) => (hash === "a".repeat(40) ? "moved" : null) };
  const answer = await call("get-edit-recipe", "out1");
  assert.deepEqual([answer.lut.state, findNode(answer.doc, "two").node.adjustments[0].lut.id], ["same", "moved"]);
});

// It is drawn from there and saved from there: what the user sees is what is kept.
test("a picture chosen for the artboard is the library's from then on, whatever becomes of its file", async (t) => {
  const { dir, put, add, prepare, call, picking, keptFiles } = await setup(t);
  const [red, blue] = await Promise.all(["red", "blue"].map((color) => picture(color)));
  // Of a folder the window is not shown: its being chosen is the user's leave.
  const file = put("private/Paris.v2.png", red);
  picking.filePaths = [file];
  const first = await call("pick-layer-image");
  assert.deepEqual([first.name, fs.readFileSync(first.path).equals(red)], ["Paris.v2.png", true]);
  put("private/Paris.v2.png", blue);
  const second = await call("pick-layer-image");
  assert.notEqual(second.path, first.path);
  assert.ok(fs.readFileSync(first.path).equals(red) && fs.readFileSync(second.path).equals(blue));
  fs.rmSync(file);
  add("chosen", { source: { kind: "file", path: first.path } });
  const { doc } = await prepare();
  assert.deepEqual(findNode(doc, "chosen").node.source, assetOf(red));
  assert.deepEqual(keptFiles(), [red, blue].map((bytes) => `${sha1(bytes)}.png`).sort());

  const [options] = picking.asked;
  assert.equal(options.title, "dialog.layerImageTitle");
  assert.deepEqual(options.properties, ["openFile"]);
  // The dialog opens the next time where it was used last.
  assert.deepEqual([options.defaultPath, picking.asked[1].defaultPath], [undefined, path.join(dir, "private")]);
  picking.filePaths = [];
  assert.equal(await call("pick-layer-image"), null);
});

test("a JPEG XL can be chosen where the computer decodes it: on Windows, and on macOS 14 and later", async (t) => {
  const release = t.mock.method(os, "release", () => "23.0.0");
  const offered = async (platform, version) => {
    release.mock.mockImplementation(() => version);
    const { call, picking } = await setup(t, { platform });
    await call("pick-layer-image");
    return picking.asked[0].filters[0].extensions;
  };
  const all = ["png", "jpg", "jpeg", "webp", "heic", "heif", "hif", "tif", "tiff", "avif", "gif"];
  assert.deepEqual(await offered("darwin", "23.0.0"), [...all, "jxl"]);
  assert.deepEqual(await offered("darwin", "22.6.0"), all);
  assert.deepEqual(await offered("win32", "10.0.26100"), [...all, "jxl"]);
});

test("a picture chosen is what media:// shows of a HEIC; one that can't be read has a name and no path", async (t) => {
  const jpeg = await picture("red", "jpeg");
  let shown;
  const { put, call, picking } = await setup(t, { transcodeToJpeg: async () => shown });
  shown = put("transcode-cache/1.jpg", jpeg);
  picking.filePaths = [put("star.HEIC", "a format sharp has no decoder for")];
  const { path: kept, name } = await call("pick-layer-image");
  assert.deepEqual([name, path.basename(kept), fs.readFileSync(kept).equals(jpeg)], ["star.HEIC", `${sha1(jpeg)}.jpg`, true]);
  shown = null;
  assert.deepEqual(await call("pick-layer-image"), { path: null, name: "star.HEIC" });
  picking.filePaths = [put("words.png", "not a picture")];
  assert.deepEqual(await call("pick-layer-image"), { path: null, name: "words.png" });
  const empty = await setup(t, { hasDb: false });
  assert.equal(await empty.call("pick-layer-image"), null);
  assert.deepEqual(empty.picking.asked, []);
});

test("a TIFF chosen keeps its transparency; one without any is what media:// shows of it", async (t) => {
  const jpeg = await picture("red", "jpeg");
  let shown;
  const { put, call, picking } = await setup(t, { transcodeToJpeg: async () => shown });
  shown = put("transcode-cache/1.jpg", jpeg);
  picking.filePaths = [put("logo.TIF", await sharp(await picture({ r: 255, g: 0, b: 0, alpha: 0.5 })).tiff({ compression: "lzw" }).toBuffer())];
  const logo = await call("pick-layer-image");
  const { data, info } = await sharp(fs.readFileSync(logo.path)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([logo.name, path.extname(logo.path), info.channels, [...data.subarray(0, 4)]], ["logo.TIF", ".png", 4, [255, 0, 0, 128]]);
  picking.filePaths = [put("photo.tif", await sharp(jpeg).tiff().toBuffer())];
  assert.ok(fs.readFileSync((await call("pick-layer-image")).path).equals(jpeg));
});

test("a picture chosen that the library can't keep is told from one that can't be read", async (t) => {
  const { put, call, picking } = await setup(t);
  put("a.afcatalog/edit-assets", "a file where the folder would be");
  picking.filePaths = [put("star.png", await picture("red"))];
  assert.deepEqual(await call("pick-layer-image"), { path: null, name: "star.png", reason: "not_kept" });
  picking.filePaths = [put("words.png", "not a picture")];
  assert.deepEqual(await call("pick-layer-image"), { path: null, name: "words.png" });
});

test("what cannot be stored is an answer, with why and where", async (t) => {
  const { doc, call, prepare } = await setup(t);
  assert.deepEqual(await call("prepare-edit-recipe", { doc: null }), { doc: null, reason: "invalid", at: "" });
  for (const sources of [undefined, null, {}, { s2: { version: null } }]) {
    assert.deepEqual(await call("prepare-edit-recipe", { doc, sources }), { doc: null, reason: "invalid", at: "sources" });
  }
  findNode(doc, "t1").node.text = "字".repeat(100_000);
  assert.equal((await prepare()).reason, "too_large");
  const empty = await setup(t, { hasDb: false });
  assert.deepEqual(await empty.prepare(), { doc: null, reason: "no_library", at: "" });
  assert.equal(await empty.call("get-edit-recipe", "a1"), null);
});

test("the tools of an agent have the same two as the window", async (t) => {
  const { api, doc, version, prepare } = await setup(t);
  assert.deepEqual(await api.prepareEditRecipe({ doc, sources: { s1: { version } } }), await prepare());
  assert.equal(await api.getEditRecipe("a1"), null);
});

test("no picture of the session is left in what is stored", async (t) => {
  const { add, put, prepare } = await setup(t);
  add("star", { source: { kind: "file", path: put("star.png", await picture("red")) } });
  const { doc } = await prepare();
  mapPictures(doc, ({ ref }) => { assert.equal(ref.path, undefined); });
});
