// A note in a PNG's tEXt: it comes back as written, the picture is untouched,
// and a file cut short is never taken for a whole one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const sharp = require("sharp");
const { isAnimatedPng, isCompletePng, pngSize, readPngText, withPngText } = require("./pngText");

// Pixels of no pattern, so the file is more than a header.
const pixels = Buffer.from(Array.from({ length: 24 * 16 * 3 }, (_, i) => (i * i * 31) % 251));
const raw = { raw: { width: 24, height: 16, channels: 3 } };
const png = () => sharp(pixels, raw).png().toBuffer();

test("a note comes back as it was written", async () => {
  const before = await png();
  assert.equal(readPngText(before, "AfterFrame-Depth"), null);
  const note = JSON.stringify({ v: 2, space: "S1", srcW: 6000, modelKey: "bundled:Depth.mlpackage:1" });
  const after = withPngText(before, "AfterFrame-Depth", note);
  assert.equal(readPngText(after, "AfterFrame-Depth"), note);
  assert.equal(readPngText(after, "AfterFrame"), null, "another keyword, though this one starts with it");
  assert.equal(readPngText(withPngText(before, "Empty", ""), "Empty"), "");
});

test("writing a note again replaces it, and only it", async () => {
  let file = withPngText(await png(), "Comment", "kept");
  file = withPngText(file, "AfterFrame-Depth", "first");
  file = withPngText(file, "AfterFrame-Depth", "second");
  assert.equal(readPngText(file, "AfterFrame-Depth"), "second");
  assert.equal(readPngText(file, "Comment"), "kept");
  assert.equal(file.toString("latin1").split("AfterFrame-Depth").length - 1, 1, "one chunk of it");
});

test("the picture with a note is still a PNG, pixel for pixel", async () => {
  const file = withPngText(await png(), "AfterFrame-Depth", "note");
  assert.deepEqual(await sharp(file).raw().toBuffer(), pixels);
  assert.deepEqual(pngSize(file), { width: 24, height: 16 });
  assert.ok(isCompletePng(file));
});

test("a PNG cut short anywhere, or damaged, is not whole", async () => {
  const file = withPngText(await png(), "AfterFrame-Depth", "note");
  for (let length = 0; length < file.length; length += 1) {
    const cut = file.subarray(0, length);
    assert.equal(isCompletePng(cut), false, `${length} of ${file.length} bytes`);
    assert.equal(readPngText(cut, "AfterFrame-Depth"), null, `${length} of ${file.length} bytes`);
  }
  const damaged = Buffer.from(file);
  damaged[file.length - 20] ^= 1;
  assert.equal(isCompletePng(damaged), false);
  // A chunk that claims to go on past the end of the file.
  const long = Buffer.from(file);
  long.writeUInt32BE(0xffffffff, 8);
  assert.equal(isCompletePng(long), false);
});

test("pngSize reads width and height from the IHDR chunk, null for anything else", async () => {
  const of = (width, height, format) => sharp({ create: { width, height, channels: 3, background: "#000" } }).toFormat(format).toBuffer();
  assert.deepEqual(pngSize(await of(7, 5, "png")), { width: 7, height: 5 });
  assert.equal(pngSize(await of(7, 5, "jpeg")), null);
  assert.equal(pngSize(Buffer.from([0x89, 0x50])), null);
  assert.equal(pngSize(null), null);
});

test("what is not a PNG is neither read nor written", async () => {
  const jpeg = await sharp(pixels, raw).jpeg().toBuffer();
  const noHeader = Buffer.concat([(await png()).subarray(0, 8), chunk("IEND")]);
  for (const bytes of [jpeg, Buffer.alloc(0), Buffer.from("not a picture"), noHeader]) {
    assert.equal(isCompletePng(bytes), false);
    assert.equal(readPngText(bytes, "AfterFrame-Depth"), null);
    assert.equal(withPngText(bytes, "AfterFrame-Depth", "note"), null);
  }
});

function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

test("an animated PNG is told by what comes before its picture, whatever its notes say", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-apng-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const isAnimated = async (bytes) => {
    const file = path.join(dir, "a.png");
    fs.writeFileSync(file, bytes);
    return isAnimatedPng(file);
  };
  const still = await png();
  const afterHeader = 8 + 25; // the signature and IHDR
  const withChunk = (at, extra) => Buffer.concat([still.subarray(0, at), extra, still.subarray(at)]);
  const acTL = chunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]));
  assert.equal(await isAnimated(still), false);
  assert.equal(await isAnimated(withPngText(still, "Comment", "acTL")), false);
  assert.equal(await isAnimated(withChunk(afterHeader, acTL)), true);
  assert.equal(await isAnimated(withChunk(still.length - 12, acTL)), false, "after the picture it is nothing");
  assert.equal(await isAnimated(withPngText(withChunk(afterHeader, acTL), "Comment", "a note")), true);
  for (const size of [0, 8, 20, afterHeader + 4]) assert.equal(await isAnimated(still.subarray(0, size)), false);
});
