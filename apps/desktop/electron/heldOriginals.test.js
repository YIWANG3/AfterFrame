const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { createHeldOriginals } = require("./heldOriginals");
const { createMediaAllowlist } = require("./media/allowlist");
const { fileIdentity } = require("./ipc/renditionInfo");

const PHOTO = Buffer.from("the photo as it was opened");

function setup(t, { isAllowed = async () => true } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-held-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const photos = path.join(root, "photos");
  const dir = path.join(root, "userData", "edit-originals");
  fs.mkdirSync(photos);
  const write = (name) => {
    const file = path.join(photos, name);
    fs.writeFileSync(file, PHOTO);
    return file;
  };
  return { root, dir, write, held: createHeldOriginals({ dir, isAllowed }) };
}

test("the copy has the photo's bytes and name, and is this app's own", async (t) => {
  const { dir, write, held } = setup(t);
  const photo = write("IMG_0001.JPG");
  const { id, path: copy } = await held.hold(photo);
  assert.deepEqual(fs.readFileSync(copy), PHOTO);
  assert.equal(path.basename(copy), "IMG_0001.JPG");
  assert.ok(copy.startsWith(path.join(dir, String(process.pid)) + path.sep));
  await held.inTurn(id, async (hold) => {
    assert.deepEqual([hold.original, hold.target, hold.format], [photo, photo, "jpeg"]);
  });
});

test("a copy stands for the photo as it was when the copy was made", async (t) => {
  const { write, held } = setup(t);
  const photo = write("a.jpg");
  const before = await fileIdentity(photo);
  const first = await held.hold(photo);
  assert.equal(held.identityOf(first.path), before);
  assert.equal(held.identityOf(photo), null);

  fs.writeFileSync(photo, "overwritten, and opened again");
  const second = await held.hold(photo);
  assert.deepEqual(fs.readFileSync(first.path), PHOTO);
  assert.equal(fs.readFileSync(second.path, "utf8"), "overwritten, and opened again");
  assert.equal(held.identityOf(first.path), before);
  assert.notEqual(held.identityOf(second.path), before);
});

test("what can't be written back is not copied", async (t) => {
  const { root, dir, write, held } = setup(t);
  for (const name of ["a.heic", "a.cr3", "a.dng", "a.tif", "a.avif", "a.mov", "a"]) {
    await assert.rejects(held.hold(write(name)), /can't be overwritten/);
  }
  await assert.rejects(held.hold(path.join(root, "gone.jpg")), { code: "ENOENT" });
  fs.mkdirSync(path.join(root, "folder.jpg"));
  await assert.rejects(held.hold(path.join(root, "folder.jpg")), /Not a file/);
  assert.equal(fs.existsSync(dir), false);
});

test("the editor's copy is not taken for an original", async (t) => {
  const { write, held } = setup(t);
  const { path: copy } = await held.hold(write("a.jpg"));
  await assert.rejects(held.hold(copy), /own copy/);
});

test("media:// serves the copy, and nothing it refused before", async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-held-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ["userData", "library", "elsewhere"]) fs.mkdirSync(path.join(root, name));
  const known = path.join(root, "library", "a.jpg");
  const unknown = path.join(root, "elsewhere", "b.jpg");
  fs.writeFileSync(known, PHOTO);
  fs.writeFileSync(unknown, PHOTO);
  const media = createMediaAllowlist({
    getCatalogPath: () => null, catalogHasDb: () => false, loadCatalogRoots: async () => [],
  });
  media.addBaselineMediaDir(path.join(root, "userData"));
  media.addAllowedMediaDir(path.join(root, "library"));
  const held = createHeldOriginals({
    dir: path.join(root, "userData", "edit-originals"), isAllowed: media.isAllowedMediaPathLoaded,
  });

  const { path: copy } = await held.hold(known);
  assert.equal(await media.isAllowedMediaPathLoaded(copy), true);
  await assert.rejects(held.hold(unknown), /Not a photo of this library/);
  await assert.rejects(held.hold(path.join(root, "library", "..", "elsewhere", "b.jpg")), /Not a photo of this library/);
  assert.equal(await media.isAllowedMediaPathLoaded(unknown), false);
  assert.equal(await media.isAllowedMediaPathLoaded(path.join(root, "a.jpg")), false);
});

test("released: the copy is gone, and asking again is harmless", async (t) => {
  const { write, held } = setup(t);
  const { id, path: copy } = await held.hold(write("a.jpg"));
  await held.release(id);
  await held.release(id);
  await held.release("never held");
  assert.equal(fs.existsSync(path.dirname(copy)), false);
  assert.equal(held.identityOf(copy), null);
  assert.throws(() => held.inTurn(id, async () => {}), /no longer open/);
});

test("writes go one after the other, and the copy outlives the last of them", async (t) => {
  const { write, held } = setup(t);
  const { id, path: copy } = await held.hold(write("a.jpg"));
  const steps = [];
  const pause = () => new Promise((resolve) => setImmediate(resolve));
  const first = held.inTurn(id, async () => { steps.push("1"); await pause(); steps.push("1 done"); throw new Error("disk full"); });
  const second = held.inTurn(id, async () => { steps.push("2"); await pause(); steps.push(`copy ${fs.existsSync(copy)}`); });
  const released = held.release(id).then(() => steps.push("released"));
  await assert.rejects(first, /disk full/);
  await Promise.all([second, released]);
  assert.deepEqual(steps, ["1", "1 done", "2", "copy true", "released"]);
  assert.equal(fs.existsSync(copy), false);
});

test("a copy a job reads stays when the editor and the app close, until the next start", async (t) => {
  const { dir, write, held } = setup(t);
  const closed = await held.hold(write("a.jpg"));
  const open = await held.hold(write("b.jpg"));
  const plain = await held.hold(write("c.jpg"));
  held.pin(closed.path);
  held.pin(open.path);
  held.pin(path.join(dir, "not-a-copy.jpg"));
  await held.release(closed.id);
  held.releaseAll();
  assert.deepEqual([closed, open, plain].map((hold) => fs.existsSync(hold.path)), [true, true, false]);

  await createHeldOriginals({ dir, isAllowed: async () => true }).removeLeftovers();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("quitting removes every copy", async (t) => {
  const { dir, write, held } = setup(t);
  await held.hold(write("a.jpg"));
  await held.hold(write("b.jpg"));
  held.releaseAll();
  held.releaseAll();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a start removes what apps that are gone left, and only that", async (t) => {
  const { dir, held } = setup(t);
  await held.removeLeftovers(); // no folder yet
  const gone = spawnSync(process.execPath, ["--version"]).pid;
  for (const name of [String(gone), String(process.pid), String(process.ppid), "notes"]) {
    fs.mkdirSync(path.join(dir, name, "1"), { recursive: true });
    fs.writeFileSync(path.join(dir, name, "1", "a.jpg"), PHOTO);
  }
  await held.removeLeftovers();
  assert.deepEqual(fs.readdirSync(dir).sort(), [String(process.ppid), "notes"].sort());
});

test("a very long name is cut, its extension kept", async (t) => {
  const { write, held } = setup(t);
  const { path: copy } = await held.hold(write(`${"日".repeat(80)}.jpeg`));
  assert.equal(path.basename(copy), `${"日".repeat(80)}.jpeg`);
  const { path: cut } = await held.hold(write(`${"x".repeat(180)}.jpeg`));
  assert.equal(path.basename(cut), `${"x".repeat(100)}.jpeg`);
});
