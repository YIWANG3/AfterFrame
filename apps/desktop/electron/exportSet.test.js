const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { exportSetTargets, numberedNames } = require("./exportSet");

const onWindows = process.platform === "win32";
const NAMES = ["pano_split_01.png", "pano_split_02.png", "pano_split_03.png"];

// A photo's folder, by its real path (the temporary folder is behind a link on a Mac).
function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-export-set-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ask = (dir, patch = {}) => exportSetTargets({ dir, folder: "pano_split", names: NAMES, ...patch });

test("nothing of the set's names there: no clash, and the folder is made only where asked", async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  assert.deepEqual(await ask(dir), { paths: NAMES.map((name) => path.join(home, name)), existing: [], unreplaceable: [] });
  assert.equal(fs.existsSync(home), false);
  await ask(dir, { create: true });
  assert.ok(fs.statSync(home).isDirectory());
  // Without a folder of their own: in `dir` itself, made with its parents as before.
  const out = path.join(dir, "out", "deeper");
  const flat = await exportSetTargets({ dir: out, names: NAMES, create: true });
  assert.deepEqual(flat.paths, NAMES.map((name) => path.join(out, name)));
  assert.ok(fs.statSync(out).isDirectory());
});

test("the taken names are said, and a link or a folder at one is no file to write over", { skip: onWindows && "links need privileges on Windows" }, async (t) => {
  const dir = folder(t);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, NAMES[0]), "an unrelated picture");
  fs.writeFileSync(path.join(dir, "victim.png"), "outside the folder");
  fs.symlinkSync(path.join(dir, "victim.png"), path.join(home, NAMES[1]));
  fs.mkdirSync(path.join(home, NAMES[2]));
  const found = await ask(dir, { create: true });
  assert.deepEqual(found.existing, NAMES.map((name) => path.join(home, name)));
  assert.deepEqual(found.unreplaceable, [path.join(home, NAMES[1]), path.join(home, NAMES[2])]);
  assert.equal(fs.readFileSync(path.join(dir, "victim.png"), "utf8"), "outside the folder");
  // A dangling link is there too.
  fs.rmSync(path.join(dir, "victim.png"));
  assert.equal((await ask(dir)).existing.length, 3);
});

test("Keep Both with a folder: the first free \"<folder> n\", made at once, the names as they were", async (t) => {
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, "pano_split"));
  fs.mkdirSync(path.join(dir, "pano_split 2")); // empty, but someone's
  const kept = await ask(dir, { keepBoth: true });
  const home = path.join(dir, "pano_split 3");
  assert.deepEqual(kept.paths, NAMES.map((name) => path.join(home, name)));
  assert.ok(fs.statSync(home).isDirectory());
  // Two at once each get a folder of their own.
  const [a, b] = await Promise.all([ask(dir, { keepBoth: true }), ask(dir, { keepBoth: true })]);
  assert.notEqual(path.dirname(a.paths[0]), path.dirname(b.paths[0]));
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
