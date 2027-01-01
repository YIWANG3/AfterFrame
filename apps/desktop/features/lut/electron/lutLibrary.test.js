const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { refuseReads } = require("../../../shared/fixtures/refuseReads.cjs");
const { createLutLibrary, lutId } = require("./lutLibrary");

const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex");

function cube(n, f = (r, g, b) => [r, g, b], header = "") {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(5)).join(" "));
  }
  return `${header}LUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

// These are of the user's own LUTs: `list` is without the app's (builtInLuts.test.js).
function setup({ platform } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lut-library-"));
  let folders = [];
  let full = false;
  const given = {
    libraryDir: path.join(dir, "userData", "luts"),
    indexPath: path.join(dir, "userData", "luts-index.json"),
    readFolders: () => folders,
    changeFolders: async (change) => {
      const next = change(folders);
      if (full) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      folders = next;
    },
    logger: { warn() {} },
    platform,
  };
  const created = createLutLibrary(given);
  const library = {
    ...created,
    list: async () => {
      const listed = await created.list();
      return { ...listed, luts: listed.luts.filter(({ source }) => source !== "builtin") };
    },
  };
  const write = (rel, text) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return { dir, library, write, again: () => createLutLibrary(given), folders: () => folders, fill: (yes) => { full = yes; }, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("an empty library lists nothing and reports where it lives", async () => {
  const { library, cleanup } = setup();
  try {
    const res = await library.list();
    assert.equal(res.luts.length, 0);
    assert.equal(res.library.count, 0);
    assert.match(res.library.dir, /luts$/);
  } finally {
    cleanup();
  }
});

test("importing a folder keeps the pack's name and the folder each file sat in; duplicates are skipped", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    write("LUTIFY/3D LUTs (CUBE)/STANDARD/Revenant - Rec709.cube", cube(3, (r, g, b) => [r * 0.9, g, b]));
    write("LUTIFY/3D LUTs (CUBE)/LOG/Revenant - LOG.cube", cube(3, (r, g, b) => [r, g * 0.9, b]));
    write("LUTIFY copy/LOG/Revenant - LOG.cube", cube(3, (r, g, b) => [r, g * 0.9, b])); // same bytes
    write("LUTIFY/readme.txt", "not a LUT");
    const first = await library.importPaths([path.join(dir, "LUTIFY")]);
    assert.equal(first.imported.length, 2);
    assert.equal(first.duplicates.length, 0);
    const second = await library.importPaths([path.join(dir, "LUTIFY copy")]);
    assert.equal(second.imported.length, 0);
    assert.equal(second.duplicates.length, 1);

    const listed = await library.list();
    assert.deepEqual(listed.luts.map((l) => `${l.group} | ${l.name}`).sort(), [
      "LUTIFY / LOG | Revenant - LOG",
      "LUTIFY / STANDARD | Revenant - Rec709",
    ]);
    // The duplicate points at the copy already in the library.
    assert.equal(second.duplicates[0], listed.luts.find((l) => l.name === "Revenant - LOG").id);
    assert.equal(listed.library.count, 2);
    assert.ok(listed.library.bytes > 0);
    // The Log guess reads the folder too.
    assert.equal(listed.luts.find((l) => l.name === "Revenant - LOG").log, true);
    assert.equal(listed.luts.find((l) => l.name === "Revenant - Rec709").log, false);
  } finally {
    cleanup();
  }
});

test("on Windows no folder or file is called something that ends in a dot or a space, which its programs can't open; elsewhere a name stays", async () => {
  const onWindows = process.platform === "win32";
  const long = (end) => `${"x".repeat(79)}${end}`;
  // Folders called the first can't be made there, nor what other platforms make of these.
  const packs = [...(onWindows ? [] : ["Looks."]), long(". of the pack"), long("  of the pack")];
  for (const platform of onWindows ? ["win32"] : ["win32", "darwin"]) {
    const { library, write, cleanup } = setup({ platform });
    try {
      for (const [i, pack] of packs.entries()) {
        const file = write(`${pack}/Warm..cube`, cube(3, (r, g, b) => [r, g, b * (0.7 + i * 0.1)]));
        assert.equal((await library.importPaths([file])).imported.length, 1);
      }
      const { luts } = await library.list();
      const [short, dot, space, name] = platform === "win32" ? ["Looks", long(""), long(""), "Warm"] : ["Looks.", long("."), long(" "), "Warm."];
      assert.deepEqual(luts.map(({ group }) => group).sort(), [...(onWindows ? [] : [short]), dot, space].sort());
      assert.ok(luts.every((lut) => lut.name.startsWith(name) && /[^. ]$/.test(lut.name) === (platform === "win32")), luts.map((lut) => lut.name).join());
    } finally {
      cleanup();
    }
  }
});

test("a file with the same name but other content is kept beside, renamed", async () => {
  const { library, write, cleanup } = setup();
  try {
    const a = write("a/Packs/Warm.cube", cube(2, (r, g, b) => [r, g, b * 0.8]));
    const b = write("b/Packs/Warm.cube", cube(2, (r, g, b) => [r, g, b * 0.7]));
    await library.importPaths([a]);
    await library.importPaths([b]);
    const names = (await library.list()).luts.map((l) => l.name).sort();
    assert.deepEqual(names, ["Warm", "Warm (1)"]);
  } finally {
    cleanup();
  }
});

test("unusable files are refused on import with a reason, and nothing is copied for them", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    const oneD = write("in/one-d.cube", "LUT_1D_SIZE 2\n0 0 0\n1 1 1\n");
    const short = write("in/short.cube", cube(3).split("\n").slice(0, -3).join("\n"));
    const res = await library.importPaths([oneD, short, path.join(dir, "in/missing.cube")]);
    assert.deepEqual(res.failed.map((f) => [f.name, f.error]).sort(), [["one-d.cube", "lut_1d_unsupported"], ["short.cube", "row_count"]]);
    assert.equal((await library.list()).luts.length, 0);
  } finally {
    cleanup();
  }
});

test("an added folder is read in place, never copied; it reports unavailable once it's gone", async () => {
  const { dir, library, write, folders, cleanup } = setup();
  try {
    write("Drive/Sony/Phntm_Neutral_Slog3.cube", cube(2));
    const added = await library.addFolder(path.join(dir, "Drive"));
    assert.equal(added.ok, true);
    assert.deepEqual(folders(), [path.join(dir, "Drive")]);
    let listed = await library.list();
    assert.equal(listed.library.count, 0);
    assert.equal(listed.luts.length, 1);
    assert.equal(listed.luts[0].source, "folder");
    assert.equal(listed.luts[0].group, "Sony");
    assert.equal(listed.luts[0].log, true);
    assert.equal(await library.libraryPath(listed.luts[0].id), null, "not ours to delete");
    const text = await library.read(listed.luts[0].id);
    assert.match(text.text, /^LUT_3D_SIZE 2/);

    fs.rmSync(path.join(dir, "Drive"), { recursive: true });
    listed = await library.list();
    assert.equal(listed.folders[0].available, false);
    assert.equal(listed.luts.length, 0);
    assert.deepEqual(await library.read(lutId(path.join(dir, "Drive/Sony/Phntm_Neutral_Slog3.cube"))), { error: "missing" });

    await library.removeFolder(path.join(dir, "Drive"));
    assert.deepEqual(folders(), []);
    assert.equal((await library.addFolder(path.join(dir, "nope"))).error, "not_a_folder");
  } finally {
    cleanup();
  }
});

test("a change to the folders is made to the list as it is by then, not as it was read", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lut-library-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [one, two, three] = ["one", "two", "three"].map((name) => path.join(dir, name));
  for (const folder of [one, three]) fs.mkdirSync(folder);
  let saved = [one, two];
  const library = createLutLibrary({
    libraryDir: path.join(dir, "luts"),
    indexPath: path.join(dir, "index.json"),
    readFolders: () => [one, two], // as before the changes: they are on their way to the file
    changeFolders: async (change) => { saved = change(saved); },
  });
  await library.removeFolder(one);
  await library.addFolder(three);
  await library.removeFolder(two);
  assert.deepEqual(saved, [three]);
  assert.deepEqual(await library.addFolder(one), { ok: true, folder: one }, "left out, and back again");
  assert.deepEqual(saved, [three, one]);

  // As many as there can be, by then: no more, and who is told so can keep the one it was for.
  saved = Array.from({ length: 19 }, (_, i) => path.join(dir, String(i)));
  assert.equal((await library.addFolder(one)).ok, true);
  assert.deepEqual(await library.addFolder(three), { error: "too_many_folders" });
  assert.equal(saved.length, 20);
  assert.equal(saved.includes(three), false);
  assert.deepEqual(await library.addFolder(one), { ok: true, folder: one }, "there already");
});

test("a folder that could not be saved, or be left out, answers why", async () => {
  const { dir, library, folders, fill, cleanup } = setup();
  try {
    const drive = path.join(dir, "Drive");
    fs.mkdirSync(drive);
    fill(true);
    assert.deepEqual(await library.addFolder(drive), { error: "not_saved" });
    assert.deepEqual(folders(), []);
    fill(false);
    assert.deepEqual(await library.addFolder(drive), { ok: true, folder: drive });
    fill(true);
    assert.deepEqual(await library.addFolder(drive), { ok: true, folder: drive }, "there already: nothing to save");
    assert.deepEqual(await library.removeFolder(drive), { error: "not_saved" });
    assert.deepEqual(folders(), [drive]);
    fill(false);
    assert.deepEqual(await library.removeFolder(drive), { ok: true });
    assert.deepEqual(folders(), []);
  } finally {
    cleanup();
  }
});

test("in an added folder, a LUT is headed by its pack and the folder it sits in, so copies of a pack stay apart", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    write("Resource/LUTIFY/Triune/3D LUTs (CUBE)/ALEXA/Gravity - Alexa.cube", cube(2));
    write("Resource/LUTIFY 2/Triune/3D LUTs (CUBE)/ALEXA/Gravity - Alexa.cube", cube(2));
    write("Resource/Kodak Gold.cube", cube(2));
    await library.addFolder(path.join(dir, "Resource"));
    const groups = (await library.list()).luts.map((l) => `${l.group} | ${l.name}`).sort();
    assert.deepEqual(groups, [
      "LUTIFY / ALEXA | Gravity - Alexa",
      "LUTIFY 2 / ALEXA | Gravity - Alexa",
      "Resource | Kodak Gold",
    ]);
  } finally {
    cleanup();
  }
});

test("the library folder can't be added to itself", async () => {
  const { library, cleanup } = setup();
  try {
    fs.mkdirSync(library.libraryDir, { recursive: true });
    assert.equal((await library.addFolder(library.libraryDir)).error, "inside_library");
  } finally {
    cleanup();
  }
});

test("a Log mark overrides the guess, survives a rescan, and clears back to the guess", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    write("in/Kodak 2383.cube", cube(2));
    await library.importPaths([path.join(dir, "in")]);
    let [entry] = (await library.list()).luts;
    assert.equal(entry.log, false);
    await library.setLogMark(entry.id, "log");
    [entry] = (await library.list()).luts;
    assert.equal(entry.log, true);
    assert.equal(entry.logMarked, true);
    await library.setLogMark(entry.id, null);
    [entry] = (await library.list()).luts;
    assert.equal(entry.log, false);
    assert.equal(entry.logMarked, false);
  } finally {
    cleanup();
  }
});

test("a Log mark follows the file when it's moved to another folder", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    const file = write("Drive/Warm/Kodak 2383.cube", cube(2));
    await library.addFolder(path.join(dir, "Drive"));
    let [entry] = (await library.list()).luts;
    await library.setLogMark(entry.id, "log");
    fs.mkdirSync(path.join(dir, "Drive/Moved"));
    fs.renameSync(file, path.join(dir, "Drive/Moved/Kodak 2383.cube"));
    [entry] = (await library.list()).luts;
    assert.equal(entry.group, "Moved");
    assert.equal(entry.log, true);
    assert.equal(entry.logMarked, true);
  } finally {
    cleanup();
  }
});

test("files dropped into the library folder in Finder are listed on the next scan; removed ones go", async () => {
  const { library, cleanup } = setup();
  try {
    assert.equal((await library.list()).luts.length, 0);
    fs.mkdirSync(path.join(library.libraryDir, "By hand"), { recursive: true });
    fs.writeFileSync(path.join(library.libraryDir, "By hand", "Teal.cube"), cube(2));
    fs.writeFileSync(path.join(library.libraryDir, "notes.txt"), "not a LUT");
    let listed = await library.list();
    assert.deepEqual(listed.luts.map((l) => `${l.group} | ${l.name}`), ["By hand | Teal"]);
    assert.equal(listed.library.count, 1);
    fs.rmSync(path.join(library.libraryDir, "By hand", "Teal.cube"));
    listed = await library.list();
    assert.equal(listed.luts.length, 0);
  } finally {
    cleanup();
  }
});

test("favourites and the recently used follow a moved file; the recent list is most recent first and bounded", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    for (let i = 0; i < 14; i++) write(`Drive/Pack/Look ${i}.cube`, cube(2, (r, g, b) => [r, g, b * (1 - i / 100)]));
    await library.addFolder(path.join(dir, "Drive"));
    const byName = async () => new Map((await library.list()).luts.map((l) => [l.name, l]));
    let luts = await byName();
    assert.equal((await library.setFavorite(luts.get("Look 3").id, true)).favorite, true);
    for (let i = 0; i < 14; i++) await library.noteUsed(luts.get(`Look ${i}`).id);
    const used = await library.noteUsed(luts.get("Look 5").id);
    assert.equal(used.recent.length, 12);
    assert.equal(used.recent[0], luts.get("Look 5").id);
    assert.equal(used.recent[1], luts.get("Look 13").id);

    fs.mkdirSync(path.join(dir, "Drive/Elsewhere"));
    fs.renameSync(path.join(dir, "Drive/Pack/Look 3.cube"), path.join(dir, "Drive/Elsewhere/Look 3.cube"));
    luts = await byName();
    assert.equal(luts.get("Look 3").group, "Elsewhere");
    assert.equal(luts.get("Look 3").favorite, true);
    assert.equal(luts.get("Look 5").recent, 0);
    assert.equal(luts.get("Look 0").recent, -1, "pushed out of the twelve");
    await library.setFavorite(luts.get("Look 3").id, false);
    assert.equal((await byName()).get("Look 3").favorite, false);
  } finally {
    cleanup();
  }
});

test("headers are cached by size and mtime: a rescan reads only what changed", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    const file = write("Drive/a.cube", cube(2, undefined, "TITLE \"first\"\n"));
    await library.addFolder(path.join(dir, "Drive"));
    assert.equal((await library.list()).luts[0].title, "first");
    fs.writeFileSync(file, cube(2, undefined, "TITLE \"second, and longer\"\n"));
    assert.equal((await library.list()).luts[0].title, "second, and longer");
  } finally {
    cleanup();
  }
});

test("a LUT's revision is of its file as it is: another one however the file is replaced, the same one while it isn't", async () => {
  const { library, write, cleanup } = setup();
  try {
    const colour = (...rgb) => cube(3, () => rgb);
    const file = write("in/Look.cube", colour(0, 0, 1));
    await library.importPaths([file]);
    const listed = async () => {
      const { luts } = await library.list();
      assert.equal(luts.length, 1);
      return luts[0];
    };
    const { id, path: own, revision: first } = await listed();
    const seen = new Set([first]);
    // The same: read again, listed again.
    assert.deepEqual(await library.read(id), { text: colour(0, 0, 1), revision: first, hash: sha1(colour(0, 0, 1)) });
    assert.equal((await listed()).revision, first);

    const before = fs.statSync(own);
    const isAnother = async (text, how) => {
      const lut = await listed();
      assert.equal(lut.id, id, how);
      assert.ok(!seen.has(lut.revision), how);
      seen.add(lut.revision);
      assert.deepEqual(await library.read(id), { text, revision: lut.revision, hash: sha1(text) }, how);
    };
    // Written over, as long as it was. (Later than one tick of the coarsest clock.)
    const tick = () => new Promise((resolve) => { setTimeout(resolve, 20); });
    await tick();
    fs.writeFileSync(own, colour(0, 1, 0));
    await isAnother(colour(0, 1, 0), "the same size");
    // With its dates put back as well.
    await tick();
    fs.writeFileSync(own, colour(1, 0, 0));
    fs.utimesSync(own, before.atime, before.mtime);
    await isAnother(colour(1, 0, 0), "the same size and dates");
    // Another file moved into its place, of the same size and dates (as an unzipped pack's are).
    const next = write("in/next.cube", colour(1, 1, 0));
    fs.utimesSync(next, before.atime, before.mtime);
    fs.renameSync(next, own);
    await isAnother(colour(1, 1, 0), "another file moved there");
    // Of another size.
    fs.writeFileSync(own, cube(2));
    await isAnother(cube(2), "another size");
  } finally {
    cleanup();
  }
});

// What a saved edit was graded with, on another computer or after it was moved.
test("the library's own LUT is found by what is in it, a folder's of the user's is not", async () => {
  const { dir, library, write, cleanup } = setup();
  try {
    const look = cube(3, () => [0, 0, 1]);
    const theirs = cube(3, () => [0, 1, 0]);
    await library.importPaths([write("in/Look.cube", look)]);
    write("folder/Theirs.cube", theirs);
    await library.addFolder(path.join(dir, "folder"));
    const { luts } = await library.list();
    const own = luts.find(({ name }) => name === "Look");
    assert.equal(await library.idOfHash(sha1(look)), own.id);
    const moved = path.join(path.dirname(own.path), "Another name.cube");
    fs.renameSync(own.path, moved);
    fs.utimesSync(moved, 1_766_361_600, 1_766_361_600);
    assert.equal(await library.idOfHash(sha1(look)), lutId(moved));
    assert.equal(await library.idOfHash(sha1(theirs)), null);
    assert.equal(luts.length, 2, "and the folder's is in the list");
    // Another content at the same size and date, which the index takes for the old one.
    fs.writeFileSync(moved, cube(3, () => [1, 0, 0]));
    fs.utimesSync(moved, 1_766_361_600, 1_766_361_600);
    assert.equal(await library.idOfHash(sha1(look)), null);
  } finally {
    cleanup();
  }
});

test("a LUT read while its file is written comes whole, with the revision of what was read", async () => {
  const { library, write, cleanup } = setup();
  const { open } = fs.promises;
  try {
    const old = cube(3, () => [0, 0, 1]);
    const fresh = cube(3, () => [0, 1, 0]);
    await library.importPaths([write("in/Look.cube", old)]);
    const { id, path: own } = (await library.list()).luts[0];
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    // Written over once it is read, and before it is seen whether it was.
    let written = false;
    fs.promises.open = async (...args) => {
      const handle = await open(...args);
      const { readFile } = handle;
      handle.readFile = async (...how) => {
        const text = await readFile.apply(handle, how);
        if (!written) fs.writeFileSync(own, fresh);
        written = true;
        return text;
      };
      return handle;
    };
    const read = await library.read(id);
    fs.promises.open = open;
    assert.deepEqual([read.text, read.hash], [fresh, sha1(fresh)]);
    assert.equal(read.revision, (await library.list()).luts[0].revision);
  } finally {
    fs.promises.open = open;
    cleanup();
  }
});

// A library whose index has a mark of each kind, as the app finds it at its next start.
async function withMarks() {
  const made = setup();
  const files = ["A", "B", "C"].map((name, i) => made.write(`in/${name}.cube`, cube(2, () => [i / 3, 0, 0])));
  await made.library.importPaths(files);
  const idOf = Object.fromEntries((await made.library.list()).luts.map(({ id, name }) => [name, id]));
  await made.library.setFavorite(idOf.A, true);
  await made.library.setLogMark(idOf.B, "log");
  await made.library.noteUsed(idOf.C);
  const index = path.join(made.dir, "userData", "luts-index.json");
  const saved = JSON.stringify(JSON.parse(fs.readFileSync(index, "utf8"))); // not as it is written: other bytes
  fs.writeFileSync(index, saved);
  const library = made.again();
  const marks = async () => Object.fromEntries((await library.list()).luts.filter(({ source }) => source !== "builtin")
    .map(({ name, favorite, log, recent }) => [name, [favorite && "favourite", log && "log", recent >= 0 && `used ${recent}`].filter(Boolean).join(", ")]));
  return { ...made, library, idOf, index, saved, marks, onDisk: () => fs.promises.readFile(index, "utf8") };
}

test("favourites, Log marks and the recently used that can't be read for a moment are there all the same", async (t) => {
  const { index, marks, cleanup } = await withMarks();
  t.after(cleanup);
  const held = refuseReads(t, index, { refused: (n) => n === 1 });
  assert.deepEqual(await marks(), { A: "favourite", B: "log", C: "used 0" });
  assert.equal(held.reads, 2);
});

test("while they can't be read the LUTs are listed, and nothing is written over them; then they are there again", async (t) => {
  const { library, write, idOf, index, saved, marks, onDisk, cleanup } = await withMarks();
  t.after(cleanup);
  const held = refuseReads(t, index);
  assert.deepEqual(await marks(), { A: "", B: "", C: "" });
  const added = await library.importPaths([write("in/D.cube", cube(2, () => [1, 1, 1]))]);
  assert.equal(added.imported.length, 1);
  assert.equal(await library.idOfHash(sha1(cube(2, () => [1, 1, 1]))), added.imported[0]);
  const notSaved = { error: "not_saved" };
  assert.deepEqual(await library.setFavorite(idOf.B, true), notSaved);
  assert.deepEqual(await library.setLogMark(idOf.C, "log"), notSaved);
  assert.deepEqual(await library.noteUsed(idOf.A), notSaved);
  assert.equal(await onDisk(), saved);

  held.release();
  assert.deepEqual(await library.setFavorite(idOf.B, true), { ok: true, favorite: true });
  assert.deepEqual(await marks(), { A: "favourite", B: "favourite, log", C: "used 0", D: "" });
  const { favorites, logMarks, recent } = JSON.parse(await onDisk());
  assert.deepEqual([Object.keys(favorites).length, Object.keys(logMarks).length, recent.length], [2, 1, 1]);
});

test("changes asked for while the index is waited for are made in that order", async (t) => {
  const { library, idOf, index, marks, cleanup } = await withMarks();
  t.after(cleanup);
  const held = refuseReads(t, index, { refused: (n) => n <= 6 }); // all there are for the list, and the first after it
  assert.deepEqual(await marks(), { A: "", B: "", C: "" });
  assert.equal(held.reads, 5);
  await Promise.all([
    library.noteUsed(idOf.A), library.noteUsed(idOf.B),
    library.setFavorite(idOf.C, true), library.setFavorite(idOf.C, false),
    library.setLogMark(idOf.C, "log"), library.setLogMark(idOf.C, "normal"),
  ]);
  assert.equal(held.reads, 7);
  assert.deepEqual(await marks(), { A: "favourite, used 1", B: "log, used 0", C: "used 2" });
});

test("an index that is no JSON starts empty", async (t) => {
  const { library, idOf, index, marks, cleanup } = await withMarks();
  t.after(cleanup);
  fs.writeFileSync(index, '{"version":1,"favor');
  assert.deepEqual(await marks(), { A: "", B: "", C: "" });
  assert.deepEqual(await library.setFavorite(idOf.B, true), { ok: true, favorite: true });
  assert.deepEqual(await marks(), { A: "", B: "favourite", C: "" });
});
