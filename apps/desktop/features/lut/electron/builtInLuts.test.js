// The LUTs the app ships with (../builtIn/list.mjs): there from the start, after the user's own,
// not to be changed, and found by every edit that was saved with one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLutLibrary } = require("./lutLibrary");
const { findLuts } = require("../../../electron/editRecipes");
const { parseCube } = require("../../../shared/cubeLut.mjs");
const { BUILT_IN_LUTS, BUILT_IN_SIZE } = require("../builtIn/list.mjs");

const DIR = path.join(__dirname, "..", "builtIn");
const stringsOf = (lng) => JSON.parse(fs.readFileSync(path.join(__dirname, `../renderer/locales/${lng}.json`), "utf8")).builtIn;

// What each one shipped as: the hash of the .cube that is packed in its file. One that is to look
// otherwise gets a slug and a file of its own, and a line here; no line is ever changed or taken
// out: saved edits are graded by that file.
const SHIPPED = {
  "bold-mono": "c282039eef59175555cdb3a7de80ecf5e4e8f0cd",
  "cinema-print": "05893ea47932a138447c35208751dae954c381cb",
  "clear-air": "d1fcf1a6a630d96b4abd8301041fd066dff6461d",
  "honey": "1c6e54c94dfaff6946e19fbc46e7dfcbb1fedd07",
  "mono": "0f3ae3c7d4688c1d18bb1023c194b91fb9b5f5fe",
  "old-album": "aa8d4e62336e7ccb4651b06e9bbf8a13a99d21a8",
  "rich-negative": "8999cfb01b80e4c1c53cf3efc11003dc64d59b63",
  "silver": "7e901656471c59b15c9d811952a2ff554dac547f",
  "soft-portrait": "0ee29b7d0e07b1c9202c3d47f03628f89397474c",
  "teal-orange": "7c26722ba365fb6039136978043d1225aeda757c",
  "tungsten-night": "4377daf29517220ee538e223e6c5428c47726f02",
  "violet-dusk": "1ddbca52638fa6b23857c8d311a1e1679ac9482c",
  "vivid-slide": "81d0228609a7368d0e166c3006d73aaad6b5bdab",
  "warm-print": "9769467797b5717b4d00c1092a77ec86115e1928",
};

async function withLibrary(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lut-builtin-"));
  try {
    const library = createLutLibrary({
      libraryDir: path.join(dir, "luts"), indexPath: path.join(dir, "luts-index.json"),
      readFolders: () => [], changeFolders: async () => {}, logger: { warn() {} },
    });
    await run({ dir, library, builtIns: async () => (await library.list()).luts.filter(({ source }) => source === "builtin") });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("each has its file, as it shipped, and its name in every language", () => withLibrary(async ({ library }) => {
  const hashes = {};
  for (const { id, slug, name, group } of BUILT_IN_LUTS) {
    const { text, hash } = await library.read(id);
    hashes[slug] = hash;
    assert.equal(parseCube(text).size, BUILT_IN_SIZE, slug);
    assert.equal(stringsOf("en").names[slug], name);
    for (const lng of ["en", "zh-CN"]) assert.ok(stringsOf(lng).names[slug] && stringsOf(lng).groups[group], `${slug} in ${lng}`);
  }
  assert.deepEqual(hashes, SHIPPED);
  assert.deepEqual(fs.readdirSync(DIR).filter((name) => name.endsWith(".br")).sort(), Object.keys(SHIPPED).map((slug) => `${slug}.cube.br`).sort());
}));

test("a library with nothing in it lists them, in their own order, and counts none as the user's", () => withLibrary(async ({ library }) => {
  const { luts, library: own } = await library.list();
  assert.deepEqual(luts.map(({ id, name, group }) => ({ id, name, group })), BUILT_IN_LUTS.map(({ id, name, group }) => ({ id, name, group })));
  assert.deepEqual([own.count, own.bytes], [0, 0]);
  assert.ok(luts.every(({ log, error }) => !log && !error));
}));

test("a file of the user's by the same name, with the very same in it, is another LUT, listed before them", () => withLibrary(async ({ dir, library, builtIns }) => {
  const mono = (await builtIns()).find(({ name }) => name === "Mono");
  const twin = path.join(dir, "Mine", "Mono.cube");
  fs.mkdirSync(path.dirname(twin));
  fs.writeFileSync(twin, (await library.read(mono.id)).text);
  const { imported: [mine] } = await library.importPaths([twin]);
  assert.equal((await library.read(mine)).hash, (await library.read(mono.id)).hash);
  const all = async () => new Map((await library.list()).luts.map((lut) => [lut.id, lut]));

  assert.equal([...(await all()).keys()][0], mine);
  await library.setFavorite(mono.id, true);
  assert.deepEqual((await library.noteUsed(mono.id)).recent, [mono.id]);
  let listed = await all();
  assert.deepEqual([listed.get(mono.id), listed.get(mine)].map(({ favorite, recent }) => [favorite, recent]), [[true, 0], [false, -1]]);
  await library.setFavorite(mine, true);
  await library.setFavorite(mono.id, false);
  assert.deepEqual((await library.noteUsed(mine)).recent, [mine, mono.id]);
  listed = await all();
  assert.deepEqual([listed.get(mono.id), listed.get(mine)].map(({ favorite, recent }) => [favorite, recent]), [[false, 1], [true, 0]]);
}));

test("none of them is a file to delete, nor one to mark as for Log footage", () => withLibrary(async ({ library, builtIns }) => {
  for (const { id } of await builtIns()) {
    assert.equal(await library.libraryPath(id), null);
    assert.deepEqual(await library.setLogMark(id, "log"), { error: "not_in_library" });
  }
}));

test("one whose file is damaged is unreadable, not a file the user moved", (t) => withLibrary(async ({ library }) => {
  await library.list();
  t.mock.method(fs.promises, "readFile", async () => Buffer.from("not packed"));
  assert.deepEqual(await library.read("builtin:mono"), { error: "unreadable" });
}));

test("one is read without a scan of the user's folders, which may be on a slow drive", async () => {
  const scan = () => assert.fail("scanned");
  const library = createLutLibrary({ libraryDir: "/none", indexPath: "/none/index.json", readFolders: scan, changeFolders: async () => {} });
  assert.equal((await library.read("builtin:mono")).hash, SHIPPED.mono);
});

test("an edit saved with one finds it on a computer that never had a LUT", async () => {
  let saved;
  await withLibrary(async ({ library }) => {
    const { hash } = await library.read("builtin:teal-orange");
    saved = { id: "builtin:teal-orange", name: "Teal Orange", hash };
  });
  await withLibrary(async ({ library }) => {
    assert.deepEqual((await findLuts(library, [saved])).get(saved), { lut: { id: saved.id, hash: saved.hash }, isAnother: false });
  });
});
