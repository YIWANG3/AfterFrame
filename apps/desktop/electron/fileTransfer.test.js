// Copy Files To… / Move Files To… (fileTransfer.js): a pair travels together,
// nothing is overwritten, a move tells the sidecar where each file went.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { transferFiles, targetNames } = require("./fileTransfer");

function scene(t) {
  // The real path as the code compares it: .native, which on Windows also
  // turns the temp dir's 8.3 short name (RUNNER~1) into the long one.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-transfer-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalogPath = path.join(root, "main.afcatalog");
  fs.mkdirSync(path.join(catalogPath, "derived"), { recursive: true });
  const write = (rel, body = rel) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  const entry = (id, rel, raw = null) => ({ asset_id: id, path: path.join(root, rel), exists: true, raw });
  const relinks = [];
  const relinkMoved = async (moves) => { relinks.push(...moves); return { relinked: moves.length, failed: [] }; };
  return { root, catalogPath, write, entry, relinks, relinkMoved, dest: path.join(root, "Delivered") };
}

test("copy puts every file and its paired RAW in the folder and leaves the originals", async (t) => {
  const { root, write, entry, relinks, relinkMoved, catalogPath, dest } = scene(t);
  write("Shoot/DSC_1.JPG", "jpg");
  write("Shoot/DSC_1.dng", "raw");
  write("Shoot/solo.jpg");
  const pair = entry("p", "Shoot/DSC_1.JPG", { asset_id: "r", path: path.join(root, "Shoot/DSC_1.dng"), exists: true });
  const progress = [];
  const result = await transferFiles({
    entries: [pair, entry("s", "Shoot/solo.jpg")], dest, mode: "copy", catalogPath, relinkMoved,
    onProgress: (p) => progress.push(p),
  });
  assert.deepEqual(fs.readdirSync(dest).sort(), ["DSC_1.JPG", "DSC_1.dng", "solo.jpg"]);
  assert.equal(fs.readFileSync(path.join(dest, "DSC_1.dng"), "utf8"), "raw");
  assert.ok(fs.existsSync(pair.path), "the original stays");
  assert.equal(relinks.length, 0, "a copy is not a move");
  assert.equal(result.photos, 2);
  assert.equal(result.files, 3);
  assert.deepEqual(progress.at(-1), { done: 3, total: 3 });
});

test("copy keeps the file's modified time", async (t) => {
  const { write, entry, relinkMoved, catalogPath, dest } = scene(t);
  const src = write("Shoot/a.jpg");
  const when = new Date("2024-05-01T10:00:00Z");
  fs.utimesSync(src, when, when);
  await transferFiles({ entries: [entry("a", "Shoot/a.jpg")], dest, mode: "copy", catalogPath, relinkMoved });
  assert.equal(fs.statSync(path.join(dest, "a.jpg")).mtime.getTime(), when.getTime());
});

test("move moves the files and hands the sidecar where each one went", async (t) => {
  const { root, write, entry, relinks, relinkMoved, catalogPath, dest } = scene(t);
  write("Shoot/DSC_1.JPG");
  write("Shoot/DSC_1.dng");
  const pair = entry("p", "Shoot/DSC_1.JPG", { asset_id: "r", path: path.join(root, "Shoot/DSC_1.dng"), exists: true });
  const result = await transferFiles({ entries: [pair], dest, mode: "move", catalogPath, relinkMoved });
  assert.equal(fs.existsSync(path.join(root, "Shoot/DSC_1.JPG")), false);
  assert.equal(fs.existsSync(path.join(root, "Shoot/DSC_1.dng")), false);
  assert.deepEqual(relinks, [
    { asset_id: "p", new_path: path.join(dest, "DSC_1.JPG") },
    { asset_id: "r", new_path: path.join(dest, "DSC_1.dng") },
  ]);
  assert.equal(result.files, 2);
  assert.equal(result.photos, 1);
});

test("a name already taken gets a number, the same one for a photo and its RAW", async (t) => {
  const { root, write, entry, relinkMoved, catalogPath, dest } = scene(t);
  write("Delivered/DSC_1.dng", "already there");
  write("Shoot/DSC_1.JPG");
  write("Shoot/DSC_1.dng");
  write("Other/DSC_1.JPG", "second camera");
  const pair = entry("p", "Shoot/DSC_1.JPG", { asset_id: "r", path: path.join(root, "Shoot/DSC_1.dng"), exists: true });
  const result = await transferFiles({ entries: [pair, entry("o", "Other/DSC_1.JPG")], dest, mode: "copy", catalogPath, relinkMoved });
  assert.deepEqual(fs.readdirSync(dest).sort(), ["DSC_1 2.JPG", "DSC_1 2.dng", "DSC_1.JPG", "DSC_1.dng"]);
  assert.equal(fs.readFileSync(path.join(dest, "DSC_1.dng"), "utf8"), "already there", "never overwritten");
  assert.equal(fs.readFileSync(path.join(dest, "DSC_1.JPG"), "utf8"), "second camera");
  assert.equal(result.renamed, 1);
});

test("names compare without case, as the Mac's disk does", () => {
  const taken = new Set(["a.jpg"]);
  assert.deepEqual(targetNames(["/x/A.JPG"], "/nowhere", taken, () => false), { names: ["A 2.JPG"], renamed: true });
  assert.ok(taken.has("a 2.jpg"));
});

test("a file already in the folder stays, a missing one is counted", async (t) => {
  const { write, entry, relinks, relinkMoved, catalogPath, dest } = scene(t);
  write("Delivered/here.jpg");
  const result = await transferFiles({
    entries: [entry("h", "Delivered/here.jpg"), { ...entry("g", "Shoot/gone.jpg"), exists: false }],
    dest, mode: "move", catalogPath, relinkMoved,
  });
  assert.deepEqual(fs.readdirSync(dest), ["here.jpg"]);
  assert.equal(result.alreadyThere, 1);
  assert.equal(result.missing, 1);
  assert.equal(result.files, 0);
  assert.equal(relinks.length, 0);
});

test("move copies a file AfterFrame made in the catalog instead of taking it out", async (t) => {
  const { write, entry, relinks, relinkMoved, catalogPath, dest } = scene(t);
  write("main.afcatalog/derived/a_crop_1.jpg");
  const result = await transferFiles({ entries: [entry("c", "main.afcatalog/derived/a_crop_1.jpg")], dest, mode: "move", catalogPath, relinkMoved });
  assert.ok(fs.existsSync(path.join(catalogPath, "derived", "a_crop_1.jpg")));
  assert.ok(fs.existsSync(path.join(dest, "a_crop_1.jpg")));
  assert.equal(result.copiedInstead, 1);
  assert.equal(relinks.length, 0);
});

test("a folder inside the library is refused", async (t) => {
  const { write, entry, relinkMoved, catalogPath } = scene(t);
  write("Shoot/a.jpg");
  await assert.rejects(
    transferFiles({ entries: [entry("a", "Shoot/a.jpg")], dest: path.join(catalogPath, "out"), mode: "move", catalogPath, relinkMoved }),
    { code: "INSIDE_CATALOG" },
  );
});

// Windows has no read-only folders to make the copy fail with.
test("a file that can't be written is reported and the rest go on", { skip: process.platform === "win32" }, async (t) => {
  const { write, entry, relinkMoved, catalogPath, dest } = scene(t);
  write("Shoot/a.jpg");
  write("Shoot/b.jpg");
  // The folder turns read-only after the first file.
  const entries = [entry("a", "Shoot/a.jpg"), entry("b", "Shoot/b.jpg")];
  const progress = [];
  const result = await transferFiles({
    entries, dest, mode: "copy", catalogPath, relinkMoved,
    onProgress: (p) => { progress.push(p); if (p.done === 1) fs.chmodSync(dest, 0o500); },
  });
  fs.chmodSync(dest, 0o700);
  assert.equal(result.files, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(path.basename(result.failed[0].path), "b.jpg");
});

// Exercise the cross-device path even on a runner with one disk.
function separateVolumes(t) {
  t.mock.method(fs.promises, "link", async () => { throw Object.assign(new Error("different volumes"), { code: "EXDEV" }); });
  t.mock.method(fs.promises, "rename", async () => { throw Object.assign(new Error("different volumes"), { code: "EXDEV" }); });
}

test("a cross-volume move commits each file before removing it or advancing progress", async (t) => {
  const { write, entry, dest, catalogPath, relinks, relinkMoved } = scene(t);
  const first = write("Shoot/1.jpg");
  const next = write("Shoot/2.jpg");
  separateVolumes(t);
  const atCommit = [];
  await assert.rejects(transferFiles({
    entries: [entry("a", "Shoot/1.jpg"), entry("b", "Shoot/2.jpg")], dest, mode: "move", catalogPath,
    relinkMoved: async (moves) => {
      atCommit.push([fs.existsSync(first), fs.existsSync(moves[0].new_path)]);
      return relinkMoved(moves);
    },
    onProgress: () => { throw new Error("interrupted"); },
  }), /interrupted/);
  assert.deepEqual(atCommit, [[true, true]]);
  assert.deepEqual(relinks, [{ asset_id: "a", new_path: path.join(dest, "1.jpg") }]);
  assert.equal(fs.existsSync(first), false);
  assert.ok(fs.existsSync(next));
});

test("a refusal, timeout or incomplete reply leaves the source intact and doesn't count as a move", async (t) => {
  const { write, entry, dest, catalogPath } = scene(t);
  separateVolumes(t);
  for (const [id, reply] of Object.entries({
    mismatch: { relinked: 0, failed: [{ status: "fingerprint_mismatch" }] },
    timeout: null,
    empty: { failed: [] },
  })) {
    const source = write(`Shoot/${id}.jpg`, "original");
    const result = await transferFiles({
      entries: [entry(id, `Shoot/${id}.jpg`)], dest, mode: "move", catalogPath,
      relinkMoved: async () => { if (!reply) throw new Error("timeout"); return reply; },
    });
    assert.equal(fs.readFileSync(source, "utf8"), "original");
    assert.equal(fs.readFileSync(path.join(dest, path.basename(source)), "utf8"), "original");
    assert.equal(result.photos, 0);
    assert.equal(result.files, 0);
    assert.equal(result.relinkFailed, 1);
  }
});

test("a replaced source or a disconnected target before cleanup never costs the original", async (t) => {
  const { write, entry, dest, catalogPath } = scene(t);
  separateVolumes(t);
  for (const id of ["replace", "disconnect"]) {
    const file = write(`Shoot/${id}.jpg`, "original");
    const result = await transferFiles({
      entries: [entry(id, `Shoot/${id}.jpg`)], dest, mode: "move", catalogPath,
      relinkMoved: async ([move]) => {
        if (id === "replace") fs.writeFileSync(file, "another original");
        else fs.unlinkSync(move.new_path);
        return { relinked: 1, failed: [] };
      },
    });
    assert.equal(fs.readFileSync(file, "utf8"), id === "replace" ? "another original" : "original");
    assert.equal(result.files, 0);
    assert.equal(result.relinkFailed, 1);
  }
});

test("if only the JPEG fits on another disk, neither it nor its RAW moves and the batch stops", async (t) => {
  const { write, entry, dest, catalogPath, relinks, relinkMoved } = scene(t);
  separateVolumes(t);
  const jpeg = write("Shoot/pair.jpg", "photo");
  const raw = write("Shoot/pair.dng", "larger raw");
  const next = write("Shoot/next.jpg", "next");
  t.mock.method(fs.promises, "statfs", async () => ({ blocks: 1e11, bsize: 1, bavail: 16 * 1024 ** 2 + 6 }));
  const result = await transferFiles({
    entries: [entry("j", "Shoot/pair.jpg", entry("r", "Shoot/pair.dng")), entry("n", "Shoot/next.jpg")],
    dest, mode: "move", catalogPath, relinkMoved,
  });
  assert.equal(result.files, 0);
  assert.match(result.failed[0].error, /ENOSPC/);
  assert.deepEqual(relinks, []);
  for (const file of [jpeg, raw, next]) assert.ok(fs.existsSync(file));
  assert.deepEqual(fs.readdirSync(dest), []);
});

test("a sync failure before relinking never removes the source or leaves a partial copy", async (t) => {
  const { write, entry, dest, catalogPath, relinks, relinkMoved } = scene(t);
  separateVolumes(t);
  const original = write("Shoot/1.jpg");
  const open = fs.promises.open;
  t.mock.method(fs.promises, "open", async (...args) => {
    const handle = await open(...args);
    handle.sync = async () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); };
    return handle;
  });
  const result = await transferFiles({ entries: [entry("1", "Shoot/1.jpg")], dest, mode: "move", catalogPath, relinkMoved });
  assert.equal(result.files, 0);
  assert.deepEqual(relinks, []);
  assert.ok(fs.existsSync(original));
  assert.deepEqual(fs.readdirSync(dest), []);
});

test("a drive filling after staging the JPEG keeps both originals and undoes that copy", async (t) => {
  const { write, entry, dest, catalogPath, relinks, relinkMoved } = scene(t);
  separateVolumes(t);
  const jpg = write("Shoot/a.jpg");
  const raw = write("Shoot/a.dng");
  t.mock.method(fs.promises, "statfs", async () => ({
    blocks: 1e11, bsize: 1, bavail: fs.existsSync(path.join(dest, "a.jpg")) ? 0 : 1e10,
  }));
  const result = await transferFiles({
    entries: [entry("j", "Shoot/a.jpg", entry("r", "Shoot/a.dng"))], dest, mode: "move", catalogPath, relinkMoved,
  });
  assert.match(result.failed[0].error, /ENOSPC/);
  assert.deepEqual(relinks, []);
  assert.ok(fs.existsSync(jpg) && fs.existsSync(raw));
  assert.deepEqual(fs.readdirSync(dest), []);
});

test("a same-volume pair can move by hard link when the disk cannot fit a second copy", async (t) => {
  const { write, entry, dest, catalogPath, relinkMoved } = scene(t);
  const jpg = write("Shoot/a.jpg");
  const raw = write("Shoot/a.dng");
  t.mock.method(fs.promises, "statfs", async () => ({ blocks: 1e11, bsize: 1, bavail: 16 * 1024 ** 2 }));
  const result = await transferFiles({
    entries: [entry("j", "Shoot/a.jpg", entry("r", "Shoot/a.dng"))], dest, mode: "move", catalogPath, relinkMoved,
  });
  assert.equal(result.files, 2);
  assert.deepEqual(result.failed, []);
  assert.equal(fs.existsSync(jpg) || fs.existsSync(raw), false);
  assert.deepEqual(fs.readdirSync(dest).sort(), ["a.dng", "a.jpg"]);
});

test("a read-only original only makes the new copy read-only once the write succeeds", async (t) => {
  const { write, entry, dest, catalogPath, relinkMoved } = scene(t);
  const file = write("Shoot/locked.jpg");
  fs.chmodSync(file, 0o444);
  const open = fs.promises.open;
  let modeWhileWriting;
  t.mock.method(fs.promises, "open", async (...args) => {
    const out = await open(...args);
    modeWhileWriting = (await out.stat()).mode;
    return out;
  });
  const result = await transferFiles({
    entries: [entry("j", "Shoot/locked.jpg")], dest, mode: "copy", catalogPath, relinkMoved,
  });
  assert.equal(result.files, 1);
  assert.ok(modeWhileWriting & 0o200);
  assert.equal(fs.statSync(file).mode & 0o200, 0);
  assert.equal(fs.statSync(path.join(dest, "locked.jpg")).mode & 0o200, 0);
});
