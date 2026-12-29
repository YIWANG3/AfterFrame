const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { createRecipeFiles, createRecipeReader, fingerprintOf, isUnchanged, lutOf, writtenAs } = require("./editRecipes");
const { fileIdentity } = require("./ipc/renditionInfo");
const EXAMPLES = require("../shared/fixtures/edit-document.json");
const { createGroup, createImageLayer, findNode } = require("../shared/editDocument.mjs");
const { assetPathOf, checkRecipe, createRecipe } = require("../shared/editRecipe.mjs");

const sha1 = (...parts) => {
  const hash = crypto.createHash("sha1");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};

function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-recipes-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// ── Fingerprints ─────────────────────────────────────────────────────────────

test("a fingerprint is a file's size, its date in whole ms rounded down, and a hash of its size and both its ends", async (t) => {
  const file = path.join(folder(t), "a.jpg");
  const KIB = 1024;
  for (const size of [0, 10, 64 * KIB, 100 * KIB, 300 * KIB]) {
    const bytes = Buffer.from(Array.from({ length: size }, (_, i) => (i * 7919) % 251));
    fs.writeFileSync(file, bytes);
    fs.utimesSync(file, 1766361600, 1766361600.1239);
    const { mtimeNs } = fs.statSync(file, { bigint: true });
    const taken = await fingerprintOf(file);
    assert.deepEqual(taken, {
      size, mtimeMs: Number(mtimeNs / 1_000_000n), quick: sha1(String(size), bytes.subarray(0, 64 * KIB), bytes.subarray(Math.max(0, size - 64 * KIB))),
    });
    assert.deepEqual(await fingerprintOf(file, { quick: false }), { size, mtimeMs: taken.mtimeMs });
  }
  assert.equal(await fingerprintOf(path.join(path.dirname(file), "gone.jpg")), null);
});

test("a file with another date is the same by its content, and what cannot be read is another", async (t) => {
  const file = path.join(folder(t), "a.jpg");
  fs.writeFileSync(file, "the picture");
  const was = await fingerprintOf(file);
  assert.equal(await isUnchanged(was, file), true);
  fs.utimesSync(file, 1, 1);
  assert.equal(await isUnchanged(was, file), true, "synced, or on another disk");
  fs.writeFileSync(file, "the pictura");
  fs.utimesSync(file, 2, 2); // or both were written in one ms
  assert.equal(await isUnchanged(was, file), false);
  assert.equal(await isUnchanged(null, file), false);
  fs.rmSync(file);
  assert.equal(await isUnchanged(was, file), false);
});

test("what was written: its fingerprint, and the size it is seen in", async (t) => {
  const file = path.join(folder(t), "a.jpg");
  fs.writeFileSync(file, await sharp({ create: { width: 8, height: 6, channels: 3, background: "#404040" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer());
  const fingerprint = await fingerprintOf(file);
  assert.deepEqual(await writtenAs(file), { fingerprint, width: 6, height: 8 });
  assert.deepEqual(await writtenAs(file, { width: 5, height: 4, format: "jpeg" }), { fingerprint, width: 5, height: 4 });
  // Gone by then: the save is no less a save.
  assert.deepEqual(await writtenAs(path.join(path.dirname(file), "gone.jpg")), { fingerprint: null, width: null, height: null });
});

// ── A stored recipe ──────────────────────────────────────────────────────────

const INK = { kind: "asset", sha1: sha1("ink"), ext: "png" };
const LOGO = { kind: "asset", sha1: sha1("logo"), ext: "webp" };
const LUT = { id: "k2383", name: "Kodak 2383", hash: sha1("cube"), input: "display" };

// A library with a photo, a file saved of it, and what its recipe keeps; the sidecar's
// answers are `answers`'.
async function setup(t, { change = () => {}, recipe: patch = {}, deps = {}, ...answers } = {}) {
  const dir = folder(t);
  const root = path.join(dir, "a.afcatalog");
  const photo = path.join(dir, "IMG_42.JPG");
  const output = path.join(dir, "IMG_42 edited.jpg");
  fs.writeFileSync(photo, "the photo");
  fs.writeFileSync(output, "the saved file");
  const keep = (asset, content) => {
    const file = path.join(root, ...assetPathOf(asset));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  keep(INK, "ink");
  keep(LOGO, "logo");
  const doc = structuredClone(EXAMPLES.framed);
  doc.sources.s1 = { ...doc.sources.s1, path: photo, fingerprint: await fingerprintOf(photo) };
  findNode(doc, "k1").node.source = INK;
  findNode(doc, "photo").node.adjustments[0].lut = { ...LUT };
  change(doc);
  const file = { format: "jpeg", quality: 95, width: 60, height: 40, fingerprint: await fingerprintOf(output) };
  const recipe = { ...createRecipe({ doc, file }), ...patch };
  const records = { s1: "source" in answers ? answers.source : { asset_id: "a1", asset_type: "image", path: photo }, ...answers.made };
  const asked = [];
  const read = createRecipeReader({
    commands: {
      getEditRecipe: async (assetId) => {
        asked.push(["getEditRecipe", assetId]);
        return "stored" in answers ? answers.stored
          : { asset_id: assetId, path: output, recipe_text: JSON.stringify(recipe), source: records.s1, sources: records };
      },
      checkSources: async ({ assetIds }) => {
        asked.push(["checkSources", ...assetIds]);
        return answers.states ?? { a1: { state: "present" } };
      },
    },
    catalogPath: () => root,
    versionOf: fileIdentity,
    luts: () => ({ read: async () => ({ text: "", revision: "1", hash: LUT.hash }), idOfHash: async () => null }),
    ...deps,
  });
  return { dir, root, photo, output, recipe, asked, keep, read: () => read("out1") };
}

test("a recipe comes with the paths of its pictures, its photo and what the file and the photo are by now", async (t) => {
  const { root, photo, output, recipe, asked, read } = await setup(t);
  assert.equal(checkRecipe(recipe), null);
  const answer = await read();
  const source = { assetId: "a1", assetType: "image", path: photo, state: "present", version: await fileIdentity(photo), changed: false };
  assert.deepEqual({ ...answer, recipe: null, doc: null }, {
    assetId: "out1", recipe: null, doc: null, readOnly: null,
    output: { path: output, version: await fileIdentity(output), changed: false },
    source, sources: { s1: source },
    missing: [], lut: { id: LUT.id, name: LUT.name, state: "same" },
  });
  // What is stored has no path of this computer; the document that is opened has them.
  assert.deepEqual(answer.recipe, JSON.parse(JSON.stringify(recipe)));
  assert.deepEqual(findNode(answer.doc, "k1").node.source, { ...INK, path: path.join(root, "edit-assets", INK.sha1.slice(0, 2), `${INK.sha1}.png`) });
  assert.deepEqual(asked, [["getEditRecipe", "out1"], ["checkSources", "a1"]]);
});

test("a file without a recipe, or that is not in the library, has none", async (t) => {
  for (const stored of [null, { asset_id: "out1", path: "/a.jpg", recipe_text: null, source: null }]) {
    const { asked, read } = await setup(t, { stored });
    assert.equal(await read(), null);
    assert.equal(asked.length, 1);
  }
});

test("a file that is written while it is compared has the version from before: an overwrite of it is refused", async (t) => {
  const before = {};
  const { output, photo, read } = await setup(t, {
    deps: {
      versionOf: async (file) => {
        before[file] = await fileIdentity(file);
        fs.writeFileSync(file, "another program's");
        return before[file];
      },
    },
  });
  const answer = await read();
  assert.deepEqual(answer.output, { path: output, version: before[output], changed: true });
  assert.deepEqual([answer.source.version, answer.source.changed], [before[photo], true]);
  assert.notEqual(before[output], await fileIdentity(output));
});

test("the saved file and the photo are each said to have changed", async (t) => {
  const { photo, output, read } = await setup(t);
  fs.writeFileSync(output, "written over");
  assert.deepEqual([(await read()).output.changed, (await read()).source.changed], [true, false]);
  fs.writeFileSync(photo, "written over");
  assert.equal((await read()).source.changed, true);
});

test("a recipe that is not to be opened says why, and what it is of", async (t) => {
  const { output, recipe, read } = await setup(t, { recipe: { v: 2, layers: "of a later version" } });
  const answer = await read();
  assert.deepEqual([answer.doc, answer.readOnly.reason, answer.missing, answer.lut], [null, "newer-recipe", [], null]);
  assert.deepEqual([answer.recipe.v, answer.recipe.layers], [recipe.v, recipe.layers]);
  assert.deepEqual([answer.output.path, answer.output.changed, answer.source.state], [output, false, "present"]);

  const unreadable = await setup(t, { stored: { asset_id: "out1", path: output, recipe_text: "{", source: null, sources: { s1: null } } });
  const none = await unreadable.read();
  assert.deepEqual([none.recipe, none.doc, none.readOnly.reason, none.source, none.output.changed], [null, null, "unreadable", null, true]);
});

test("a photo that is not there is not read, and is not said to have changed", async (t) => {
  for (const state of ["missing", "offline", "unknown"]) {
    const { photo, read } = await setup(t, { states: { a1: { state } } });
    assert.deepEqual((await read()).source, { assetId: "a1", assetType: "image", path: photo, state, version: null, changed: null });
  }
  const { photo, read } = await setup(t, { source: null });
  const { source, sources } = await read();
  assert.equal(source, null);
  assert.deepEqual(sources, { s1: { assetId: null, assetType: null, path: photo, state: "notInLibrary", version: null, changed: null } });
});

test("each picture that was made of the photo is looked up as the photo is, in one question", async (t) => {
  const [repaint, flat, gone] = ["repaint.png", "flat.png", "gone.png"].map((name) => path.join(folder(t), name));
  fs.writeFileSync(repaint, "a repaint");
  fs.writeFileSync(flat, "the edit, flattened");
  const prints = { s2: await fingerprintOf(repaint), s3: await fingerprintOf(flat), s4: null, s5: null };
  const at = { s2: repaint, s3: flat, s4: gone, s5: "/photos/removed.png" };
  const { asked, read, recipe } = await setup(t, {
    change(doc) {
      const versions = Object.keys(prints).map((sid) => ({ source: { kind: "source", sid }, via: "repaint" }));
      for (const [sid, fingerprint] of Object.entries(prints)) doc.sources[sid] = { ...doc.sources.s1, assetId: sid, path: at[sid], fingerprint };
      Object.assign(findNode(doc, "photo").node, { source: versions[0].source, sourceVersions: versions });
    },
    made: { ...Object.fromEntries(["s2", "s3", "s4"].map((sid) => [sid, { asset_id: sid, asset_type: "image", path: at[sid] }])), s5: null },
    states: { a1: { state: "present" }, s2: { state: "present" }, s3: { state: "present" } },
  });
  assert.equal(checkRecipe(recipe), null);
  fs.writeFileSync(flat, "another program's");
  const { source, sources } = await read();
  assert.equal(source, sources.s1);
  const one = (sid, state, version, changed) => ({ assetId: state === "notInLibrary" ? null : sid, assetType: state === "notInLibrary" ? null : "image", path: at[sid], state, version, changed });
  assert.deepEqual({ ...sources, s1: null }, {
    s1: null, s2: one("s2", "present", await fileIdentity(repaint), false), s3: one("s3", "present", await fileIdentity(flat), true),
    s4: one("s4", "missing", null, null), s5: one("s5", "notInLibrary", null, null),
  });
  assert.deepEqual(asked, [["getEditRecipe", "out1"], ["checkSources", "a1", "s2", "s3", "s4"]]);
});

// The sidecar answers for the photos of the grid. A RAW that belongs to another photo is none.
test("a photo the sidecar has no answer for is looked for here", async (t) => {
  const { photo, read } = await setup(t, { states: {} });
  assert.deepEqual([(await read()).source.state, (await read()).source.changed], ["present", false]);
  fs.rmSync(photo);
  assert.deepEqual([(await read()).source.state, (await read()).source.changed], ["missing", null]);
  const away = await setup(t, { states: {}, source: { asset_id: "a1", asset_type: "raw", path: "/Volumes/af-no-such-drive/IMG_42.CR3" } });
  assert.deepEqual([(await away.read()).source.state, (await away.read()).source.changed], ["offline", null]);
});

test("a drive that does not answer keeps nobody waiting", async (t) => {
  const { photo, read } = await setup(t, { deps: { sourceLimitMs: 20 } });
  const { open } = fs.promises;
  t.mock.method(fs.promises, "open", (file, ...how) => (file === photo ? new Promise(() => {}) : open(file, ...how)));
  assert.deepEqual([(await read()).source.state, (await read()).source.changed], ["unknown", null]);
});

test("pictures that are not there are named, a logo of the user's only where none of it is left", async (t) => {
  const logo = (key, asset) => ({ kind: "personal-logo", key, ...(asset ? { asset, tintable: true } : null) });
  const gone = { kind: "asset", sha1: sha1("gone"), ext: "jpg" };
  const add = (doc, id, source) => { findNode(doc, "photo").node.children.push({ ...structuredClone(findNode(doc, "k1").node), id, source }); };
  const { root, read } = await setup(t, {
    change(doc) {
      add(doc, "gone", gone);
      add(doc, "deleted", logo("deleted", LOGO));
      add(doc, "lost", logo("lost", gone));
      add(doc, "here", logo("here", gone));
      add(doc, "never-kept", logo("never-kept"));
    },
    deps: { personalLogos: () => [{ id: "here" }] },
  });
  const { doc, missing } = await read();
  assert.deepEqual(missing.map(({ at, ref }) => [at, ref.kind]), [
    ["artboards[0].children[0].children[2].source", "asset"], ["artboards[0].children[0].children[4].source", "personal-logo"],
  ]);
  assert.equal(findNode(doc, "deleted").node.source.asset.path, path.join(root, ...assetPathOf(LOGO)));
});

test("a picture that is there in part only is named as one that is not", async (t) => {
  const { keep, read } = await setup(t);
  for (const [content, count] of [["in", 1], ["", 1], ["nik", 1], ["ink", 0]]) {
    keep(INK, content);
    assert.deepEqual((await read()).missing.map(({ ref }) => ref.sha1), Array(count).fill(INK.sha1), JSON.stringify(content));
  }
});

test("a LUT is found by its id, or by its content where it was moved, and says what became of it", async (t) => {
  const missing = async () => ({ error: "missing" });
  const other = sha1("another look");
  for (const [luts, state, { id, hash }] of [
    [{ read: async (asked) => ({ hash: asked === LUT.id && LUT.hash }) }, "same", LUT],
    [{ read: async () => ({ hash: other }) }, "changed", { id: LUT.id, hash: other }],
    [{ read: missing, idOfHash: async (asked) => asked === LUT.hash && "moved" }, "same", { id: "moved", hash: LUT.hash }],
    [{ read: missing, idOfHash: async () => null }, "missing", LUT],
    [null, "missing", LUT], // a build without the tool
  ]) {
    const { read } = await setup(t, { deps: { luts: () => luts } });
    const answer = await read();
    assert.deepEqual(answer.lut, { id, name: LUT.name, state });
    assert.deepEqual(lutOf(answer.doc), { ...LUT, id, hash });
  }
  // One saved before its content was known: what its id is of.
  const { read } = await setup(t, { change: (doc) => { lutOf(doc).hash = null; } });
  assert.equal((await read()).lut.state, "same");
  const without = await setup(t, { change: (doc) => { findNode(doc, "photo").node.adjustments = []; } });
  assert.equal((await without.read()).lut, null);
});

// A picture put on the photo or beside it has a LUT of its own, as the photo has.
test("the LUTs of the pictures added to the photo are found as the photo's is, and what is wrong with any of them is said", async (t) => {
  const look = { id: "look", name: "Look", hash: sha1("look"), input: "display" };
  const faded = { id: "faded", name: "Faded", hash: null, input: "display" }; // saved before its hash was kept
  const change = (doc) => {
    const [item] = findNode(doc, "photo").node.adjustments;
    findNode(doc, "k1").node.adjustments = [{ ...item, lut: look }];
    const place = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
    const beside = createImageLayer({ id: "beside", source: INK, height: 0.1, place, adjustments: [{ ...item, lut: faded }] });
    doc.artboards[0].children.push(createGroup({ id: "group", children: [beside] }));
  };
  const all = { [LUT.id]: LUT.hash, look: look.hash, faded: sha1("faded") };
  // By the files the library has, { [id]: hash }.
  const reading = async (files) => {
    const luts = () => ({ read: async (id) => ({ hash: files[id] ?? null }), idOfHash: async (hash) => Object.keys(files).find((id) => files[id] === hash) ?? null });
    const { lut, doc } = await (await setup(t, { change, deps: { luts } })).read();
    return { said: [lut.id, lut.name, lut.state], now: ["photo", "k1", "beside"].map((id) => findNode(doc, id).node.adjustments[0].lut) };
  };
  assert.deepEqual(await reading(all), { said: [LUT.id, LUT.name, "same"], now: [LUT, look, { ...faded, hash: all.faded }] });
  assert.deepEqual(await reading({ ...all, look: null, elsewhere: look.hash }), {
    said: [LUT.id, LUT.name, "same"], now: [LUT, { ...look, id: "elsewhere" }, { ...faded, hash: all.faded }],
  });
  const other = sha1("another look");
  assert.deepEqual(await reading({ ...all, look: other }), { said: ["look", "Look", "changed"], now: [LUT, { ...look, hash: other }, { ...faded, hash: all.faded }] });
  // One that is gone stays as it was, and is said before one that is another, the photo's too.
  assert.deepEqual(await reading({ ...all, [LUT.id]: other, faded: null }), { said: ["faded", "Faded", "missing"], now: [{ ...LUT, hash: other }, look, faded] });
});

test("a LUT that several pictures have is looked for once, and one of a picture is no LUT of the photo", async (t) => {
  const asked = [];
  const library = { read: async (id) => { asked.push(id); return { hash: LUT.hash }; }, idOfHash: async () => null };
  const alone = (doc) => {
    const [item] = findNode(doc, "photo").node.adjustments;
    findNode(doc, "photo").node.adjustments = [];
    findNode(doc, "photo").node.children.push({ ...findNode(doc, "k1").node, id: "k3", adjustments: [item] });
    findNode(doc, "k1").node.adjustments = [item];
  };
  const { read } = await setup(t, { change: alone, deps: { luts: () => library } });
  const answer = await read();
  assert.deepEqual([answer.lut, lutOf(answer.doc), asked], [{ id: LUT.id, name: LUT.name, state: "same" }, null, [LUT.id]]);
});

// ── On its way to the sidecar ────────────────────────────────────────────────

test("a recipe is in a file of its own, in the text it was measured in, until it is taken away", async (t) => {
  const dir = path.join(folder(t), "edit-recipes");
  const files = createRecipeFiles({ dir, pid: 7 });
  const recipe = { kind: "afterframe.edit-recipe", text: "夏天" };
  const [a, b] = await Promise.all([files.write(recipe), files.write(recipe)]);
  assert.notEqual(a, b);
  assert.equal(path.dirname(a), path.join(dir, "7"));
  assert.equal(fs.readFileSync(a, "utf8"), JSON.stringify(recipe));
  await files.remove(a);
  await files.remove(a);
  assert.deepEqual(fs.readdirSync(path.join(dir, "7")), [path.basename(b)]);
  // The next start's, where the app was gone before it could: this process is another.
  await createRecipeFiles({ dir, pid: 7 }).removeLeftovers();
  assert.deepEqual(fs.readdirSync(dir), []);
});
