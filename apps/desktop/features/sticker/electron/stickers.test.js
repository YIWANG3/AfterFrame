const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { refuseReads } = require("../../../shared/fixtures/refuseReads.cjs");
const { register, sweepStaleScratch } = require("./stickers");

// Every folder these tests make goes when the file is done (review
// 2026-11-27: each run left its folders in the temp dir).
const made = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

const event = {};

// `temp` is the app's temp dir, where detections put their scratch folders.
function registered({ platform = "darwin", nativeBin = path.join(os.tmpdir(), "no-such-native-bin"), temp = tempDir("af-stickers-temp-") } = {}) {
  const userData = tempDir("af-stickers-");
  const handlers = new Map();
  const allowed = [];
  register({
    app: { getPath: (name) => (name === "temp" ? temp : userData) },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    nativeBin,
    platform,
    media: { addAllowedMediaDir: (dir) => allowed.push(dir) },
  });
  return { handlers, allowed, userData, call: (channel, ...args) => handlers.get(channel)(event, ...args) };
}

// A real PNG, so sharp can read it back for the thumbnail.
function png(width, height) {
  return sharp({ create: { width, height, channels: 4, background: { r: 200, g: 20, b: 20, alpha: 1 } } }).png().toBuffer();
}

test("the feature answers exactly the channels its manifest declares", async () => {
  const { default: manifest } = await import("../manifest.mjs");
  const { handlers } = registered();
  assert.deepEqual([...handlers.keys()].sort(), manifest.contributes.ipc.map(([, channel]) => channel).sort());
});

test("save → list → star → delete round trip under <userData>/stickers/, with a thumbnail for each", async () => {
  const { call, userData } = registered();
  assert.deepEqual(await call("workspace:sticker-list"), []);

  const entry = await call("workspace:sticker-save", { bytes: await png(600, 300), name: "Cat", width: 600, height: 300, sourceLabel: "cat.jpg" });
  assert.equal(entry.name, "Cat");
  assert.equal(entry.starred, false);
  assert.ok(fs.existsSync(entry.path), "the PNG is in the library folder");
  assert.equal(path.dirname(entry.path), path.join(userData, "stickers"));
  assert.ok(fs.existsSync(entry.thumbPath), "a thumbnail sits next to it");
  const thumb = await sharp(entry.thumbPath).metadata();
  assert.equal(thumb.width, 512, "the thumbnail's long edge is 512");

  // Saving the same bytes again dedupes by content and moves the entry to the front.
  const other = await call("workspace:sticker-save", { bytes: await png(40, 40), name: "Dot" });
  await call("workspace:sticker-save", { bytes: await png(600, 300), name: "Cat again" });
  const list = await call("workspace:sticker-list");
  assert.deepEqual(list.map((s) => s.name), ["Cat again", "Dot"]);
  assert.equal(list.length, 2);

  assert.equal((await call("workspace:sticker-toggle-star", other.id)).starred, true);
  assert.equal((await call("workspace:sticker-list")).find((s) => s.id === other.id).starred, true);

  assert.equal(await call("workspace:sticker-delete", other.id), true);
  assert.equal(await call("workspace:sticker-delete", other.id), false);
  assert.ok(!fs.existsSync(other.path) && !fs.existsSync(other.thumbPath), "delete removes both files");
  assert.deepEqual((await call("workspace:sticker-list")).map((s) => s.name), ["Cat again"]);
});

// The renderer says the size the cut-out was before its outline was baked in: the
// entry has the file's, which is what a layer of it is drawn at.
test("an entry is as large as its file, outline and all", async () => {
  const { call } = registered();
  const outlined = await call("workspace:sticker-save", { bytes: await png(632, 332), width: 600, height: 300 });
  assert.deepEqual([outlined.width, outlined.height], [632, 332]);
  assert.deepEqual((await call("workspace:sticker-list")).map((s) => [s.width, s.height]), [[632, 332]]);
  const unsaid = await call("workspace:sticker-save", { bytes: await png(41, 17) });
  assert.deepEqual([unsaid.width, unsaid.height], [41, 17]);
  // What is not a PNG has the size it was said to have.
  const other = await call("workspace:sticker-save", { bytes: Buffer.from("not a picture"), width: 12, height: 34 });
  assert.deepEqual([other.width, other.height], [12, 34]);
});

test("list backfills a missing thumbnail from the full PNG", async () => {
  const { call } = registered();
  const entry = await call("workspace:sticker-save", { bytes: await png(50, 50) });
  fs.unlinkSync(entry.thumbPath);
  const [listed] = await call("workspace:sticker-list");
  assert.ok(fs.existsSync(listed.thumbPath));
});

// Enough of a PNG to say its size (the signature and the IHDR chunk), then
// nothing an image library could read.
function pngHead(width, height, rest = Buffer.alloc(0)) {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  head.set([8, 6, 0, 0, 0], 24);
  return Buffer.concat([head, rest]);
}

const scratchIn = (temp) => fs.readdirSync(temp).filter((name) => name.startsWith("afterframe-sticker-"));

test("detect refuses off macOS, no picture, one that is too small, and a missing helper, before making a folder or spawning anything", async () => {
  const temp = tempDir("af-stickers-temp-");
  // A tool that says when it ran, for all but the last.
  const ran = path.join(temp, "ran");
  const nativeBin = nativeBinWith(`touch "${ran}"`);
  const detect = (options, setup) => registered({ temp, nativeBin, ...setup }).call("workspace:sticker-detect", options);

  await assert.rejects(detect({ pngBytes: pngHead(64, 64) }, { platform: "win32" }), /requires macOS/);
  const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#c0392b" } }).jpeg().toBuffer();
  const missing = [undefined, null, {}, { pngBytes: null }, { pngBytes: "iVBORw0KGgo" }, { pngBytes: new ArrayBuffer(0) }, { pngBytes: pngHead(64, 64).subarray(0, 23) }, { pngBytes: jpeg }];
  // Not bytes; and a PNG but for its signature, or but for its first chunk.
  missing.push({ pngBytes: [...pngHead(64, 64)] });
  const unsigned = pngHead(64, 64);
  unsigned[0] = 0x88;
  const headless = pngHead(64, 64);
  headless.write("IDAT", 12, "latin1");
  missing.push({ pngBytes: unsigned }, { pngBytes: headless });
  for (const options of missing) await assert.rejects(detect(options), /No picture to cut out from/);
  // The path of a file that would do is not taken in place of its picture.
  const file = path.join(temp, "photo.png");
  fs.writeFileSync(file, await png(64, 64));
  await assert.rejects(detect({ sourcePath: file }), /No picture to cut out from/);
  for (const [width, height] of [[20, 40], [40, 20], [31, 4000], [0, 0]]) {
    await assert.rejects(detect({ pngBytes: pngHead(width, height) }), /Selection is too small/);
  }
  // As small as one may be, so it is the tool that is missing.
  await assert.rejects(detect({ pngBytes: pngHead(32, 32) }, { nativeBin: path.join(temp, "no-such-bin") }), /Sticker tool missing/);
  assert.ok(!fs.existsSync(ran), "the tool was not run");
  assert.deepEqual(scratchIn(temp), []);
});

test("cleanup-scratch removes only folders the feature made", async () => {
  const { call } = registered();
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-sticker-"));
  const theirs = fs.mkdtempSync(path.join(os.tmpdir(), "af-other-"));
  assert.equal(await call("workspace:sticker-cleanup-scratch", mine), true);
  assert.ok(!fs.existsSync(mine));
  assert.equal(await call("workspace:sticker-cleanup-scratch", theirs), false);
  assert.ok(fs.existsSync(theirs));
  assert.equal(await call("workspace:sticker-cleanup-scratch", null), false);
  fs.rmSync(theirs, { recursive: true, force: true });
});

// A sticker tool in a folder of its own: `script` is its shell body, or none
// for a tool that is only there (never run).
function nativeBinWith(script) {
  const dir = tempDir("af-stickers-bin-");
  const tool = path.join(dir, "extract-sticker");
  fs.writeFileSync(tool, `#!/bin/sh\n${script || "exit 0"}\n`);
  fs.chmodSync(tool, 0o755);
  return dir;
}

const shellTool = { skip: process.platform === "win32" && "a shell-script tool" };

// A tool that keeps what it was given and finds one subject.
const recordingTool = (kept) => [
  `printf '%s' "$1" > "${kept}/input-path"`,
  `cp "$1" "${kept}/input"`,
  `printf '{"sourceWidth":64,"sourceHeight":48,"instances":[{"index":1,"filename":"instance_0.png","width":10,"height":12}]}' > "$2/manifest.json"`,
].join("\n");

test("detect hands the tool the very bytes it got, in the scratch folder, which the renderer may show", shellTool, async () => {
  const temp = tempDir("af-stickers-temp-");
  const kept = tempDir("af-stickers-kept-");
  const bytes = await png(64, 48);
  const { call, allowed } = registered({ nativeBin: nativeBinWith(recordingTool(kept)), temp });
  // As a renderer's ArrayBuffer comes across, as a typed array does (one that
  // starts further into its buffer, too), and as Node has it.
  const shifted = new Uint8Array(bytes.length + 5);
  shifted.set(bytes, 5);
  const ways = [
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    new Uint8Array(bytes),
    shifted.subarray(5),
    bytes,
  ];
  for (const pngBytes of ways) {
    const result = await call("workspace:sticker-detect", { pngBytes });
    const inputPath = fs.readFileSync(path.join(kept, "input-path"), "utf-8");
    assert.equal(inputPath, path.join(result.scratchDir, "input.png"));
    assert.ok(fs.readFileSync(path.join(kept, "input")).equals(bytes), "the tool's input is the bytes sent");
    assert.equal(path.dirname(result.scratchDir), temp);
    assert.equal(allowed.at(-1), result.scratchDir);
    assert.deepEqual(result, {
      scratchDir: result.scratchDir,
      sourceWidth: 64,
      sourceHeight: 48,
      instances: [{ index: 1, filename: "instance_0.png", width: 10, height: 12, absolutePath: path.join(result.scratchDir, "instance_0.png") }],
    });
  }
  assert.equal(scratchIn(temp).length, ways.length, "each detection has a folder of its own, kept for the renderer");
});

test("detect reads no more of the picture than its size: the pixels are the tool's to read", shellTool, async () => {
  const temp = tempDir("af-stickers-temp-");
  const kept = tempDir("af-stickers-kept-");
  const { call } = registered({ nativeBin: nativeBinWith(recordingTool(kept)), temp });
  for (const edge of [64, 32]) {
    const pngBytes = pngHead(edge, edge, Buffer.from("not a pixel of this can be decoded"));
    await assert.rejects(sharp(pngBytes).raw().toBuffer(), "an image library refuses it");
    const { instances } = await call("workspace:sticker-detect", { pngBytes });
    assert.equal(instances.length, 1);
    assert.ok(fs.readFileSync(path.join(kept, "input")).equals(pngBytes), "the tool has it all the same");
  }
});

test("a detection that fails removes its scratch folder: it never reaches the renderer to clean up", shellTool, async () => {
  // Review 2026-11-27: a failure after the folder was made left it behind.
  const temp = tempDir("af-stickers-temp-");
  const { call, allowed } = registered({ nativeBin: nativeBinWith(), temp }); // runs, and writes no manifest
  await assert.rejects(call("workspace:sticker-detect", { pngBytes: pngHead(64, 64) }), /no manifest/);
  assert.equal(allowed.length, 1, "the folder had been made");
  assert.deepEqual(scratchIn(temp), []);
});

test("a sticker tool that cannot be started leaves no scratch folder", async () => {
  const temp = tempDir("af-stickers-temp-");
  const nativeBin = tempDir("af-stickers-bin-");
  fs.mkdirSync(path.join(nativeBin, "extract-sticker")); // there, and not a program on any system
  const { call, allowed } = registered({ nativeBin, temp });
  await assert.rejects(call("workspace:sticker-detect", { pngBytes: pngHead(64, 64) }));
  assert.equal(allowed.length, 1, "the folder had been made");
  assert.deepEqual(scratchIn(temp), []);
});

test("a sticker tool that fails leaves no scratch folder either", shellTool, async () => {
  const temp = tempDir("af-stickers-temp-");
  const { call } = registered({ nativeBin: nativeBinWith("echo 'no subject found' >&2\nexit 3"), temp });
  await assert.rejects(call("workspace:sticker-detect", { pngBytes: await png(100, 100) }), /no subject found/);
  assert.deepEqual(scratchIn(temp), []);
});

test("scratch folders a day old are swept; fresh ones and other folders stay", async () => {
  const temp = tempDir("af-stickers-temp-");
  const aged = (name) => {
    const dir = path.join(temp, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "cropped.png"), "x");
    const at = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    fs.utimesSync(dir, at, at);
    return dir;
  };
  const stale = aged("afterframe-sticker-aaaaaaaaaaaa");
  aged("af-other-bbbbbb");
  fs.mkdirSync(path.join(temp, "afterframe-sticker-cccccccccccc"));
  assert.deepEqual(await sweepStaleScratch(temp), [stale]);
  assert.deepEqual(fs.readdirSync(temp).sort(), ["af-other-bbbbbb", "afterframe-sticker-cccccccccccc"]);
  assert.deepEqual(await sweepStaleScratch(path.join(temp, "missing")), []);
});

// The library as another version of the app may have written it: written again, it would be other bytes.
async function withThree() {
  const made = registered();
  const ids = [];
  for (const edge of [40, 50, 60]) ids.unshift((await made.call("workspace:sticker-save", { bytes: await png(edge, edge), name: `${edge}` })).id);
  const file = path.join(made.userData, "stickers", "library.json");
  const saved = JSON.stringify(JSON.parse(fs.readFileSync(file, "utf-8")));
  fs.writeFileSync(file, saved);
  const names = async () => (await made.call("workspace:sticker-list")).map((s) => s.name);
  return { ...made, ids, file, saved, names, onDisk: () => fs.promises.readFile(file, "utf-8") };
}

test("a library that can't be read for a moment is changed all the same", async (t) => {
  const { call, ids, file, names } = await withThree();
  const held = refuseReads(t, file, { refused: (n) => n === 1 });
  assert.equal((await call("workspace:sticker-toggle-star", ids[0])).starred, true);
  assert.equal(held.reads, 2);
  assert.deepEqual(await names(), ["60", "50", "40"]);
});

test("a library that can't be read is left as it is, and the next change is made to all of it", async (t) => {
  const { call, userData, ids, file, saved, names, onDisk } = await withThree();
  const held = refuseReads(t, file);
  const busy = { code: "EBUSY" };
  await assert.rejects(call("workspace:sticker-toggle-star", ids[0]), busy);
  await assert.rejects(call("workspace:sticker-delete", ids[0]), busy);
  await assert.rejects(call("workspace:sticker-save", { bytes: await png(70, 70), name: "70" }), busy);
  await assert.rejects(names(), busy, "not an empty library");
  assert.equal(await onDisk(), saved);
  assert.ok(fs.existsSync(path.join(userData, "stickers", `${ids[0]}.png`)), "one that is still listed keeps its picture");

  held.release();
  await call("workspace:sticker-save", { bytes: await png(70, 70), name: "70" });
  assert.equal((await call("workspace:sticker-toggle-star", ids[2])).starred, true);
  assert.deepEqual(await names(), ["70", "60", "50", "40"]);
});

test("a change that could not be written does not stop the ones after it", async (t) => {
  const { call, ids, saved, names, onDisk } = await withThree();
  const full = t.mock.method(fs.promises, "open", async () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); });
  await assert.rejects(call("workspace:sticker-toggle-star", ids[0]), { code: "ENOSPC" });
  assert.equal(await onDisk(), saved);
  full.mock.restore();
  assert.equal((await call("workspace:sticker-toggle-star", ids[0])).starred, true);
  assert.deepEqual(await names(), ["60", "50", "40"]);
});

test("the library is listed, with the thumbnail made again, also where that can't be noted down", async (t) => {
  const { call, userData, ids, file, saved, onDisk } = await withThree();
  fs.unlinkSync(path.join(userData, "stickers", `${ids[0]}_thumb.png`));
  const warned = t.mock.method(console, "warn", () => {});
  refuseReads(t, file, { refused: (n) => n > 1 });
  const [first] = await call("workspace:sticker-list");
  assert.ok(fs.existsSync(first.thumbPath));
  assert.equal(warned.mock.callCount(), 1);
  assert.equal(await onDisk(), saved);
});
