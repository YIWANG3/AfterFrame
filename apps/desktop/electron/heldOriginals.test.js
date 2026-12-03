const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const zlib = require("node:zlib");
const sharp = require("sharp");

const { createHeldOriginals } = require("./heldOriginals");
const { createMediaAllowlist } = require("./media/allowlist");
const { fileIdentity } = require("./ipc/renditionInfo");

const solid = (color, width = 8, height = 6) => sharp({ create: { width, height, channels: 3, background: color } });
let PHOTO;
test.before(async () => { PHOTO = await solid("#404040").jpeg().toBuffer(); });

function setup(t, { isAllowed = async () => true } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-held-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const photos = path.join(root, "photos");
  const dir = path.join(root, "userData", "edit-originals");
  fs.mkdirSync(photos);
  const write = (name, bytes = PHOTO) => {
    const file = path.join(photos, name);
    fs.writeFileSync(file, bytes);
    return file;
  };
  const held = createHeldOriginals({ dir, isAllowed });
  // As the editor does: the version is asked for when the photo is loaded.
  const open = async (file) => held.hold(file, await held.versionOf(file));
  return { root, dir, write, held, open };
}

const refused = (reason) => (err) => err.refused === reason;

test("the copy has the photo's bytes and name, and is this app's own", async (t) => {
  const { dir, write, held, open } = setup(t);
  const photo = write("IMG_0001.JPG");
  fs.utimesSync(photo, 1_700_000_000.5, 1_700_000_000.5);
  const { id, path: copy } = await open(photo);
  assert.deepEqual(fs.readFileSync(copy), PHOTO);
  assert.equal(path.basename(copy), "IMG_0001.JPG");
  assert.ok(Math.abs(fs.statSync(copy).mtimeMs - 1_700_000_000_500) < 2);
  assert.ok(copy.startsWith(path.join(dir, String(process.pid)) + path.sep));
  await held.inTurn(id, async (hold) => {
    assert.deepEqual([hold.original, hold.target, hold.format], [photo, photo, "jpeg"]);
  });
});

test("a copy stands for the photo as it was when the copy was made", async (t) => {
  const { write, held, open } = setup(t);
  const photo = write("a.jpg");
  const before = await fileIdentity(photo);
  const first = await open(photo);
  assert.equal(held.identityOf(first.path), before);
  assert.equal(held.identityOf(photo), null);

  const overwritten = await solid("#c0c0c0", 30, 20).jpeg().toBuffer();
  fs.writeFileSync(photo, overwritten);
  const second = await open(photo);
  assert.deepEqual(fs.readFileSync(first.path), PHOTO);
  assert.deepEqual(fs.readFileSync(second.path), overwritten);
  assert.equal(held.identityOf(first.path), before);
  assert.notEqual(held.identityOf(second.path), before);
});

test("what can't be written back is not copied", async (t) => {
  const { root, dir, write, held, open } = setup(t);
  for (const name of ["a.heic", "a.cr3", "a.dng", "a.tif", "a.avif", "a.mov", "a"]) {
    await assert.rejects(open(write(name)), /can't be overwritten/);
  }
  await assert.rejects(held.hold(path.join(root, "gone.jpg"), "any"), { code: "ENOENT" });
  fs.mkdirSync(path.join(root, "folder.jpg"));
  await assert.rejects(open(path.join(root, "folder.jpg")), /Not a file/);
  await assert.rejects(open(write("broken.jpg", Buffer.from("not a picture"))));
  assert.equal(fs.existsSync(dir), false);
});

test("a photo that changed since the editor loaded it is not copied", async (t) => {
  const { dir, write, held } = setup(t);
  const photo = write("a.jpg");
  const loaded = await held.versionOf(photo);
  fs.writeFileSync(photo, await solid("#c0c0c0", 30, 20).jpeg().toBuffer());
  await assert.rejects(held.hold(photo, loaded), refused("changed"));
  // Nor one nobody asked the version of.
  await assert.rejects(held.hold(photo, null), refused("changed"));
  await assert.rejects(held.hold(photo), refused("changed"));
  assert.equal(fs.existsSync(dir), false);
  assert.equal(await held.versionOf(path.join(dir, "gone.jpg")), null);
});

test("a photo that changes while it is copied is not held", async (t) => {
  const { dir, write, open } = setup(t);
  const photo = write("a.jpg");
  const { copyFile } = fs.promises;
  t.mock.method(fs.promises, "copyFile", async (...args) => {
    await copyFile(...args);
    fs.writeFileSync(photo, "half of another photo");
  });
  await assert.rejects(open(photo), refused("changed"));
  assert.deepEqual(fs.readdirSync(path.join(dir, String(process.pid))), []);
});

test("a photo of a path the library doesn't have has no version", async (t) => {
  const { write, held } = setup(t, { isAllowed: async () => false });
  assert.equal(await held.versionOf(write("a.jpg")), null);
});

// What the editor would write back as a still 8-bit RGB picture.
const frames = (count) => sharp(Buffer.from(Array.from({ length: count * 12 }, (_, i) => (i < 12 ? 0 : 255))), {
  raw: { width: 2, height: 2 * count, channels: 3, pageHeight: 2 },
});
const cmyk = () => solid("#404040").toColourspace("cmyk");
// The three chunks that make a PNG an animated one, up to what tells it apart.
async function apng() {
  const png = await solid("#404040").png().toBuffer();
  const acTL = Buffer.alloc(20);
  acTL.writeUInt32BE(8, 0);
  acTL.write("acTL", 4, "latin1");
  acTL.writeUInt32BE(1, 8);
  acTL.writeUInt32BE(zlib.crc32(acTL.subarray(4, 16)), 16);
  const afterHeader = 8 + 25;
  return Buffer.concat([png.subarray(0, afterHeader), acTL, png.subarray(afterHeader)]);
}
for (const [what, reason, name, bytes] of [
  ["a PNG under a JPEG's name", "format", "a.jpg", () => solid("#404040").png().toBuffer()],
  ["an animated WebP", "animated", "a.webp", () => frames(2).webp({ loop: 0 }).toBuffer()],
  ["an animated PNG", "animated", "a.png", apng],
  ["a 16-bit PNG", "depth", "a.png", () => solid("#404040").toColourspace("rgb16").png().toBuffer()],
  ["a CMYK JPEG", "cmyk", "a.jpg", () => cmyk().jpeg().toBuffer()],
]) {
  test(`${what} is not held: ${reason}`, async (t) => {
    const { dir, write, open } = setup(t);
    await assert.rejects(open(write(name, await bytes())), refused(reason));
    assert.equal(fs.existsSync(dir), false);
  });
}

test("a still WebP, a grey JPEG and a PNG of 256 colours are held", async (t) => {
  const { write, open } = setup(t);
  await open(write("a.webp", await frames(1).webp().toBuffer()));
  await open(write("a.jpg", await solid("#404040").toColourspace("b-w").jpeg().toBuffer()));
  await open(write("a.png", await solid("#404040").png({ palette: true }).toBuffer()));
});

test("the editor's copy is not taken for an original", async (t) => {
  const { write, open } = setup(t);
  const { path: copy } = await open(write("a.jpg"));
  await assert.rejects(open(copy), /own copy/);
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

  const { path: copy } = await held.hold(known, await held.versionOf(known));
  assert.equal(await media.isAllowedMediaPathLoaded(copy), true);
  await assert.rejects(held.hold(unknown), /Not a photo of this library/);
  await assert.rejects(held.hold(path.join(root, "library", "..", "elsewhere", "b.jpg")), /Not a photo of this library/);
  assert.equal(await media.isAllowedMediaPathLoaded(unknown), false);
  assert.equal(await media.isAllowedMediaPathLoaded(path.join(root, "a.jpg")), false);
});

test("released: the copy is gone, and asking again is harmless", async (t) => {
  const { write, held, open } = setup(t);
  const { id, path: copy } = await open(write("a.jpg"));
  await held.release(id);
  await held.release(id);
  await held.release("never held");
  assert.equal(fs.existsSync(path.dirname(copy)), false);
  assert.equal(held.identityOf(copy), null);
  assert.throws(() => held.inTurn(id, async () => {}), /no longer open/);
});

test("writes go one after the other, and the copy outlives the last of them", async (t) => {
  const { write, held, open } = setup(t);
  const { id, path: copy } = await open(write("a.jpg"));
  const steps = [];
  const pause = () => new Promise((resolve) => { setTimeout(resolve, 25); }); // longer than a removal
  const first = held.inTurn(id, async () => { steps.push("1"); await pause(); steps.push("1 done"); throw new Error("disk full"); });
  const second = held.inTurn(id, async () => { steps.push("2"); await pause(); steps.push(`copy ${fs.existsSync(copy)}`); });
  const released = held.release(id).then(() => steps.push("released"));
  await assert.rejects(first, /disk full/);
  await Promise.all([second, released]);
  assert.deepEqual(steps, ["1", "1 done", "2", "copy true", "released"]);
  assert.equal(fs.existsSync(copy), false);
});

test("two holds of one file take turns, and a hold waits for the write before it", async (t) => {
  const { write, held, open } = setup(t);
  const photo = write("a.jpg");
  const first = await open(photo);
  const second = await open(photo);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
  const steps = [];
  const turn = (id, step) => held.inTurn(id, async () => { steps.push(step); await pause(); steps.push(`${step} done`); });
  const turns = [turn(first.id, "1"), turn(second.id, "2"), turn(first.id, "3")];
  const third = open(photo).then(() => steps.push("held"));
  await Promise.all([...turns, third]);
  assert.deepEqual(steps, ["1", "1 done", "2", "2 done", "3", "3 done", "held"]);
});

test("each hold knows what it wrote itself, and nothing else's", async (t) => {
  const { write, held, open } = setup(t);
  const photo = write("a.jpg");
  const { id } = await open(photo);
  await held.inTurn(id, async (hold) => {
    await held.assertAsLeft(hold);
    fs.writeFileSync(photo, "its own overwrite");
    await held.noteWritten(hold);
    await held.assertAsLeft(hold);
    fs.writeFileSync(photo, "someone else's, after that");
    await assert.rejects(held.assertAsLeft(hold), refused("changed"));
    fs.rmSync(photo);
    await assert.rejects(held.assertAsLeft(hold), refused("changed"));
  });
});

test("a released copy stays until what reads it is over, also when that fails", async (t) => {
  const { write, held, open } = setup(t);
  const { id, path: copy } = await open(write("a.jpg"));
  let fail;
  await held.inTurn(id, async (hold) => held.keepFor(hold, new Promise((_resolve, reject) => { fail = reject; })));
  const released = held.release(id);
  const waits = new Promise((resolve) => { setTimeout(resolve, 50, "waits"); });
  assert.equal(await Promise.race([released, waits]), "waits");
  assert.equal(fs.existsSync(copy), true);
  fail(new Error("locked"));
  await released;
  assert.equal(fs.existsSync(copy), false);
});

test("a file being taken in is known under its links too, until the last overwrite of it is", async (t) => {
  const { root, write, held } = setup(t);
  const photo = write("a.jpg");
  assert.equal(held.isTakingIn(photo), false);
  const first = held.startTakingIn({ target: photo });
  const second = held.startTakingIn({ target: photo });
  assert.deepEqual([photo, write("b.jpg"), path.join(root, "gone.jpg")].map(held.isTakingIn), [true, false, false]);
  const linked = path.join(root, "linked");
  fs.symlinkSync(path.dirname(photo), linked, "junction");
  assert.equal(held.isTakingIn(path.join(linked, "a.jpg")), true);
  first();
  assert.equal(held.isTakingIn(photo), true);
  second();
  assert.equal(held.isTakingIn(photo), false);
});

test("a copy a job reads stays when the editor and the app close, until the next start", async (t) => {
  const { dir, write, held, open } = setup(t);
  const closed = await open(write("a.jpg"));
  const stillOpen = await open(write("b.jpg"));
  const plain = await open(write("c.jpg"));
  held.pin(closed.path);
  held.pin(stillOpen.path);
  held.pin(path.join(dir, "not-a-copy.jpg"));
  await held.release(closed.id);
  held.releaseAll();
  assert.deepEqual([closed, stillOpen, plain].map((hold) => fs.existsSync(hold.path)), [true, true, false]);

  await createHeldOriginals({ dir, isAllowed: async () => true }).removeLeftovers();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("quitting removes every copy", async (t) => {
  const { dir, write, held, open } = setup(t);
  await open(write("a.jpg"));
  await open(write("b.jpg"));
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
  const { write, open } = setup(t);
  const { path: copy } = await open(write(`${"日".repeat(80)}.jpeg`));
  assert.equal(path.basename(copy), `${"日".repeat(80)}.jpeg`);
  const { path: cut } = await open(write(`${"x".repeat(180)}.jpeg`));
  assert.equal(path.basename(cut), `${"x".repeat(100)}.jpeg`);
});
