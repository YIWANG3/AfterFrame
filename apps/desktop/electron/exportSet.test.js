const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { exportSetTargets, numberedNames, replaces } = require("./exportSet");

const onWindows = process.platform === "win32";
const NAMES = ["pano_split_01.png", "pano_split_02.png", "pano_split_03.png"];

// A photo's folder, by its real path (the temporary folder is behind a link on a Mac).
function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-export-set-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ask = (dir, patch = {}) => exportSetTargets({ dir, folder: "pano_split", names: NAMES, ...patch });

// The folder is made by the first file's write (imageMetadata's `create`): an export that
// fails before it leaves no empty folder.
test("nothing of the set's names there: no clash, and nothing made", async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  assert.deepEqual(await ask(dir), { paths: NAMES.map((name) => path.join(home, name)), existing: [], unreplaceable: [] });
  // Without a folder of their own: in `dir` itself, which need not be there yet.
  const out = path.join(dir, "out", "deeper");
  const flat = await exportSetTargets({ dir: out, names: NAMES });
  assert.deepEqual(flat.paths, NAMES.map((name) => path.join(out, name)));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("the taken names are said, and a link or a folder at one is no file to write over", { skip: onWindows && "links need privileges on Windows" }, async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "an unrelated picture");
  fs.writeFileSync(path.join(dir, "victim.png"), "outside the folder");
  fs.symlinkSync(path.join(dir, "victim.png"), path.join(home, NAMES[1]));
  fs.mkdirSync(path.join(home, NAMES[2]));
  const found = await ask(dir);
  assert.deepEqual(found.existing, NAMES.map((name) => path.join(home, name)));
  assert.deepEqual(found.unreplaceable, [path.join(home, NAMES[1]), path.join(home, NAMES[2])]);
  assert.equal(fs.readFileSync(path.join(dir, "victim.png"), "utf8"), "outside the folder");
  // A dangling link is there too.
  fs.rmSync(path.join(dir, "victim.png"));
  assert.equal((await ask(dir)).existing.length, 3);
});

test("Keep Both with a folder: the first free \"<folder> n\", the names as they were, nothing made", async (t) => {
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, "pano_split"));
  fs.mkdirSync(path.join(dir, "pano_split 2")); // empty, but someone's
  fs.writeFileSync(path.join(dir, "pano_split 3"), "a file of that name");
  const kept = await ask(dir, { keepBoth: true });
  const home = path.join(dir, "pano_split 4");
  assert.deepEqual(kept.paths, NAMES.map((name) => path.join(home, name)));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["pano_split", "pano_split 2", "pano_split 3"]);
});

// Each file numbered on its own made a set of mixed names: "pano_split_01 2.png" beside
// "pano_split_02.png" where only the first was taken.
test("Keep Both without a folder: one number for the whole set, free for every file of it", async (t) => {
  const dir = folder(t);
  for (const name of [NAMES[0], "pano_split_03 2.png"]) fs.writeFileSync(path.join(dir, name), "taken");
  const kept = await exportSetTargets({ dir, names: NAMES, keepBoth: true });
  assert.deepEqual(kept.paths.map((file) => path.basename(file)), ["pano_split_01 3.png", "pano_split_02 3.png", "pano_split_03 3.png"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), [NAMES[0], "pano_split_03 2.png"]);
});

test("a set's names take their number before the extension, as a single file's does", () => {
  assert.deepEqual(numberedNames(["collage_01.jpg", "collage_02.jpg"], 2), ["collage_01 2.jpg", "collage_02 2.jpg"]);
  assert.deepEqual(numberedNames(["no-extension"], 4), ["no-extension 4"]);
});

test("only names in one folder: no path, no way out of it", async (t) => {
  const dir = folder(t);
  await assert.rejects(exportSetTargets({ dir: "relative", names: NAMES }), /absolute/);
  for (const names of [["../escape.png"], ["a/b.png"], [".."], [""], [], ["x.png", "x.png"]]) {
    await assert.rejects(exportSetTargets({ dir, names }), /names|different/, JSON.stringify(names));
  }
  for (const bad of ["..", "a/b", "."]) {
    await assert.rejects(exportSetTargets({ dir, folder: bad, names: NAMES }), /folder name/, bad);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

// Replace refused before anything is written, where the write would refuse one of the
// files half way through the set (atomicReplace's assertReplaceable), or where the set's
// folder is a link and its files are somewhere else.
test("a read-only file at one of the names is no file to write over", { skip: onWindows && "permissions differ on Windows" }, async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  for (const name of NAMES.slice(0, 2)) fs.writeFileSync(path.join(home, name), "someone's");
  fs.chmodSync(path.join(home, NAMES[1]), 0o444);
  const found = await ask(dir);
  assert.deepEqual(found.existing, NAMES.slice(0, 2).map((name) => path.join(home, name)));
  assert.deepEqual(found.unreplaceable, [path.join(home, NAMES[1])]);
});

test("the set's own folder a link: none of its files is written over", { skip: onWindows && "links need privileges on Windows" }, async (t) => {
  const dir = folder(t);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, NAMES[0]), "someone's, outside the photo's folder");
  fs.symlinkSync(elsewhere, path.join(dir, "pano_split"));
  const found = await ask(dir);
  assert.deepEqual(found.existing, [path.join(dir, "pano_split", NAMES[0])]);
  assert.deepEqual(found.unreplaceable, [path.join(dir, "pano_split")]);
  // Nothing taken: nothing to refuse, the files go where the link goes, as they always did.
  fs.rmSync(path.join(elsewhere, NAMES[0]));
  assert.deepEqual((await ask(dir)).unreplaceable, []);
  // Keep Both: a folder beside it.
  fs.writeFileSync(path.join(elsewhere, NAMES[0]), "someone's");
  assert.equal(path.dirname((await ask(dir, { keepBoth: true })).paths[0]), path.join(dir, "pano_split 2"));
});

test("a write chose to write over only the files Replace counted, in the folder it counted them in", async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "someone's");
  const found = await ask(dir);
  assert.equal(found.home, home);
  const counted = { replace: found.existing, replaceIn: found.home };
  assert.equal(await replaces(counted, path.join(home, NAMES[0])), true);
  assert.equal(await replaces(counted, path.join(home, NAMES[1])), false);
  // Without the folder it was counted in, none.
  assert.equal(await replaces({ replace: found.existing }, path.join(home, NAMES[0])), false);
  assert.equal(await replaces({ replace: true, replaceIn: home }, path.join(home, NAMES[0])), false);
  assert.equal(await replaces({ unique: true }, path.join(home, NAMES[0])), false);
  assert.equal(await replaces(undefined, path.join(home, NAMES[0])), false);
  // The folder gone meanwhile: its names are free.
  fs.rmSync(home, { recursive: true });
  assert.equal(await replaces(counted, path.join(home, NAMES[0])), false);
});

// #615's escape, where the set's folder becomes a link only after the dialog counted its
// files: the files of those names are elsewhere, and nobody was asked about them.
test("the set's own folder made a link while the dialog is open: its file of a counted name is not written over", { skip: onWindows && "links need privileges on Windows" }, async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "counted");
  const found = await ask(dir);
  assert.deepEqual(found.unreplaceable, []);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, NAMES[0]), "outside the photo's folder");
  fs.renameSync(home, path.join(dir, "moved"));
  fs.symlinkSync(elsewhere, home);
  assert.equal(await replaces({ replace: found.existing, replaceIn: found.home }, path.join(home, NAMES[0])), false);
});

// Node's native realpath fails on some Windows volumes (RAM disks, some virtual drives:
// "EISDIR: illegal operation on a directory, realpath"), as it does here when stubbed.
const eisdir = () => Object.assign(new Error("EISDIR: illegal operation on a directory, realpath"), { code: "EISDIR" });

test("the native realpath failing on the set's folder: Node's own counts it and checks it, so Replace still applies", async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "someone's");
  t.mock.method(fs.promises, "realpath", async () => { throw eisdir(); });
  const found = await ask(dir);
  assert.deepEqual([found.existing, found.unreplaceable, found.home], [[path.join(home, NAMES[0])], [], home]);
  const counted = { replace: found.existing, replaceIn: found.home };
  assert.equal(await replaces(counted, path.join(home, NAMES[0])), true);
  assert.equal(await replaces(counted, path.join(home, NAMES[1])), false);
});

test("no realpath at all for the set's folder: Replace refused for it before anything is written, Keep Both offered", async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "someone's");
  fs.writeFileSync(path.join(dir, NAMES[1]), "someone's");
  t.mock.method(fs.promises, "realpath", async () => { throw eisdir(); });
  t.mock.method(fs, "realpath", (_file, ...rest) => rest.at(-1)(eisdir()));
  const found = await ask(dir);
  assert.deepEqual([found.existing, found.unreplaceable, "home" in found], [[path.join(home, NAMES[0])], [home], false]);
  assert.equal(path.dirname((await ask(dir, { keepBoth: true })).paths[0]), path.join(dir, "pano_split 2"));
  // Without a folder of their own: the folder they go into is the one refused.
  const flat = await exportSetTargets({ dir, names: NAMES });
  assert.deepEqual([flat.existing, flat.unreplaceable, "home" in flat], [[path.join(dir, NAMES[1])], [dir], false]);
  // And a write told to replace in it doesn't.
  assert.equal(await replaces({ replace: [path.join(home, NAMES[0])], replaceIn: home }, path.join(home, NAMES[0])), false);
  assert.equal(fs.readFileSync(path.join(home, NAMES[0]), "utf8"), "someone's");
});
