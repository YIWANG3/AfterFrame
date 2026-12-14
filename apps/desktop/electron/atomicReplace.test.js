const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { renameWithRetry, replaceFile, writeWhole, writeNew, writeOver, removeUnfinished } = require("./atomicReplace");

const OLD = Buffer.from("the old photo");
const NEW = Buffer.from("the new photo, a little longer");
const onWindows = process.platform === "win32";
const asRoot = process.getuid?.() === 0;

// A folder with one photo in it. Its path is the real one: the temporary
// folder is itself behind a link on a Mac.
function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-replace-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const photo = path.join(dir, "photo.jpg");
  fs.writeFileSync(photo, OLD);
  return { dir, photo };
}

test("concurrent exports keep the old file and publish each finished copy under a different name", async (t) => {
  const { dir, photo } = folder(t);
  const results = await Promise.all(["first", "second"].map((body) =>
    writeNew(photo, (file) => fs.promises.writeFile(file, body))));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["photo 2.jpg", "photo 3.jpg", "photo.jpg"]);
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(results.map((saved) => fs.readFileSync(saved.path, "utf8")), ["first", "second"]);
});

test("a failed preset export leaves no placeholder and never recreates a disconnected folder", async (t) => {
  const { dir, photo } = folder(t);
  await assert.rejects(writeNew(photo, async (temp) => {
    await fs.promises.writeFile(temp, NEW);
    throw new Error("interrupted");
  }), /interrupted/);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
  await assert.rejects(writeNew(path.join(dir, "gone", "photo.jpg"), (temp) => fs.promises.writeFile(temp, NEW)), { code: "ENOENT" });
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

const failing = (code) => async () => { throw Object.assign(new Error(code), { code }); };

test("the file holds the new bytes and nothing else is left in the folder", async (t) => {
  const { dir, photo } = folder(t);
  assert.equal(await replaceFile(photo, NEW), photo);
  assert.deepEqual(fs.readFileSync(photo), NEW);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a shorter file leaves nothing of the longer one behind", async (t) => {
  const { photo } = folder(t);
  await replaceFile(photo, Buffer.from("x"));
  assert.equal(fs.readFileSync(photo, "utf8"), "x");
});

test("a write that fails half way leaves the old file and no temporary one", async (t) => {
  const { dir, photo } = folder(t);
  const write = async (file) => {
    fs.writeFileSync(file, NEW.subarray(0, 5));
    throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  };
  await assert.rejects(replaceFile(photo, NEW, { write }), { code: "ENOSPC" });
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a rename that keeps failing leaves the old file and no temporary one", async (t) => {
  const { dir, photo } = folder(t);
  await assert.rejects(replaceFile(photo, NEW, { rename: failing("EBUSY"), pauseMs: 0 }), { code: "EBUSY" });
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("quitting in the middle of a write leaves the old file and no temporary one", async (t) => {
  const { dir, photo } = folder(t);
  const write = async (file) => {
    fs.writeFileSync(file, NEW);
    removeUnfinished();
  };
  await assert.rejects(replaceFile(photo, NEW, { write }), { code: "ENOENT" });
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a rename refused for a moment is tried again, any other error is not", async () => {
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    let calls = 0;
    const rename = async () => { calls += 1; if (calls < 3) await failing(code)(); };
    await renameWithRetry("a", "b", { rename, pauseMs: 0 });
    assert.equal(calls, 3);
  }
  let calls = 0;
  const rename = async () => { calls += 1; await failing("ENOSPC")(); };
  await assert.rejects(renameWithRetry("a", "b", { rename, pauseMs: 0 }), { code: "ENOSPC" });
  assert.equal(calls, 1);
});

test("a file that is gone, or a folder, is refused and not created", async (t) => {
  const { dir } = folder(t);
  await assert.rejects(replaceFile(path.join(dir, "gone.jpg"), NEW), { code: "ENOENT" });
  await assert.rejects(replaceFile(dir, NEW), /Not a file/);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a read-only file is refused", { skip: asRoot }, async (t) => {
  const { dir, photo } = folder(t);
  fs.chmodSync(photo, 0o444);
  try {
    await assert.rejects(replaceFile(photo, NEW), (err) => ["EACCES", "EPERM"].includes(err.code));
  } finally {
    fs.chmodSync(photo, 0o644);
  }
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a read-only folder fails and leaves the old file", { skip: onWindows || asRoot }, async (t) => {
  const { dir, photo } = folder(t);
  fs.chmodSync(dir, 0o555);
  try {
    await assert.rejects(replaceFile(photo, NEW), { code: "EACCES" });
  } finally {
    fs.chmodSync(dir, 0o755);
  }
  assert.deepEqual(fs.readFileSync(photo), OLD);
});

test("the permissions stay", { skip: onWindows }, async (t) => {
  const { photo } = folder(t);
  for (const mode of [0o600, 0o664, 0o755]) {
    fs.chmodSync(photo, mode);
    await replaceFile(photo, NEW);
    assert.equal(fs.statSync(photo).mode & 0o7777, mode);
  }
});

test("a link stays a link, and the file it points to is the one replaced", async (t) => {
  const { dir, photo } = folder(t);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  const link = path.join(elsewhere, "link.jpg");
  try {
    fs.symlinkSync(photo, link);
  } catch (err) {
    if (err.code === "EPERM") return t.skip("this account may not create links");
    throw err;
  }
  assert.equal(await replaceFile(link, NEW), photo);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.deepEqual(fs.readFileSync(photo), NEW);
  assert.deepEqual(fs.readdirSync(elsewhere), ["link.jpg"]);
});

test("a last look at the old file, with the new one written, can keep it", async (t) => {
  const { dir, photo } = folder(t);
  const beforeRename = async () => {
    assert.deepEqual(fs.readFileSync(photo), OLD);
    assert.equal(fs.readdirSync(dir).length, 2);
    throw new Error("another program wrote it");
  };
  await assert.rejects(replaceFile(photo, NEW, { beforeRename }), /another program/);
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("writeWhole makes a new file, or replaces one it is written from, and answers what the writer does", async (t) => {
  const { dir, photo } = folder(t);
  const upper = (from) => async (temp) => {
    const text = fs.readFileSync(from, "utf8"); // whole: nothing has touched the target yet
    fs.writeFileSync(temp, text.toUpperCase());
    return text.length;
  };
  const made = path.join(dir, "made.jpg");
  assert.equal(await writeWhole(made, upper(photo)), OLD.length);
  assert.equal(fs.readFileSync(made, "utf8"), "THE OLD PHOTO");
  assert.equal(await writeWhole(photo, upper(photo)), OLD.length);
  assert.equal(fs.readFileSync(photo, "utf8"), "THE OLD PHOTO");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["made.jpg", "photo.jpg"]);
});

test("writeWhole: a writer that fails leaves the old file, or none, and no temporary one", async (t) => {
  const { dir, photo } = folder(t);
  const half = async (temp) => { fs.writeFileSync(temp, "half"); throw new Error("disk full"); };
  await assert.rejects(writeWhole(photo, half), /disk full/);
  await assert.rejects(writeWhole(path.join(dir, "new.jpg"), half), /disk full/);
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.deepEqual(fs.readdirSync(dir), ["photo.jpg"]);
});

test("a new file of writeWhole has the permissions any new file has", { skip: onWindows }, async (t) => {
  const { dir } = folder(t);
  const made = path.join(dir, "made.jpg");
  await writeWhole(made, async (temp) => fs.writeFileSync(temp, NEW));
  fs.writeFileSync(path.join(dir, "plain"), NEW);
  assert.equal(fs.statSync(made).mode, fs.statSync(path.join(dir, "plain")).mode);
});

test("the modification time is the write's", async (t) => {
  const { photo } = folder(t);
  const longAgo = new Date("2020-01-02T03:04:05Z");
  fs.utimesSync(photo, longAgo, longAgo);
  await replaceFile(photo, NEW);
  assert.ok(fs.statSync(photo).mtimeMs > longAgo.getTime() + 1000);
});

test("on a Mac the creation date and the Finder's attributes stay", { skip: process.platform !== "darwin" }, async (t) => {
  const { photo } = folder(t);
  const longAgo = new Date("2020-01-02T03:04:05Z");
  fs.utimesSync(photo, longAgo, longAgo); // takes the creation date back with it
  execFileSync("/usr/bin/xattr", ["-w", "com.example.afterframe", "kept", photo]);
  await replaceFile(photo, NEW);
  assert.equal(Math.floor(fs.statSync(photo).birthtimeMs / 1000), longAgo.getTime() / 1000);
  assert.equal(execFileSync("/usr/bin/xattr", ["-p", "com.example.afterframe", photo], { encoding: "utf8" }).trim(), "kept");
});

// Replace, for an export's set (exports/exportSet.js): the file of the name is another
// picture, written over in one step, and never through a link to somewhere else.
test("writeOver puts a new file in the old one's place in one step, or writes a free name", async (t) => {
  const { dir, photo } = folder(t);
  const before = fs.statSync(photo).ino;
  assert.equal((await writeOver(photo, (temp) => fs.promises.writeFile(temp, NEW))).path, photo);
  assert.deepEqual(fs.readFileSync(photo), NEW);
  assert.notEqual(fs.statSync(photo).ino, before);
  // A free name as writeNew writes it: exclusively, never over a file that comes meanwhile.
  const free = path.join(dir, "free.jpg");
  const comes = (temp) => fs.promises.writeFile(temp, NEW).then(() => fs.promises.writeFile(free, OLD));
  assert.equal((await writeOver(free, comes)).path, path.join(dir, "free 2.jpg"));
  assert.deepEqual(fs.readFileSync(free), OLD);
  fs.renameSync(path.join(dir, "free 2.jpg"), free);
  assert.deepEqual(fs.readFileSync(free), NEW);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["free.jpg", "photo.jpg"]);
  // A failed write keeps the old file.
  await assert.rejects(writeOver(photo, failing("ENOSPC")), { code: "ENOSPC" });
  assert.deepEqual(fs.readFileSync(photo), NEW);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["free.jpg", "photo.jpg"]);
});

test("writeOver refuses a link at the name and leaves what it points to", { skip: onWindows && "links need privileges on Windows" }, async (t) => {
  const { dir, photo } = folder(t);
  const link = path.join(dir, "panel.jpg");
  fs.symlinkSync(photo, link);
  await assert.rejects(writeOver(link, (temp) => fs.promises.writeFile(temp, NEW)), { code: "ELINK" });
  assert.deepEqual(fs.readFileSync(photo), OLD);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(dir).sort(), ["panel.jpg", "photo.jpg"]);
  // Nor is a folder written over.
  fs.mkdirSync(path.join(dir, "folder.jpg"));
  await assert.rejects(writeOver(path.join(dir, "folder.jpg"), (temp) => fs.promises.writeFile(temp, NEW)), /Not a file/);
});
