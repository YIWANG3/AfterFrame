const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const exifr = require("exifr");

const { openExif, exifTags, describingExif, withExifText, withPngExif } = require("./exifBlock");
const { withJpegExif } = require("./jpegSegments");

const PREFIX = Buffer.from("Exif\0\0", "latin1");
const [ASCII, SHORT, LONG, UNDEFINED, UTF8] = [2, 3, 4, 7, 129];
const THUMBNAIL = Buffer.from("the uncropped photo, small", "latin1");
const MAKER_NOTE = Buffer.from("OLYMP\0 a serial number at an offset", "latin1");

// A block as a camera writes it: IFD0, the Exif IFD, a maker note, a thumbnail in IFD1.
// Each IFD: [tag, type, value], a string, a Buffer or a number.
function block({ le = true, ifd0 = [], exif = null, thumbnail = true } = {}) {
  const u16 = (v) => { const b = Buffer.alloc(2); if (le) b.writeUInt16LE(v); else b.writeUInt16BE(v); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); if (le) b.writeUInt32LE(v); else b.writeUInt32BE(v); return b; };
  const directory = (rows, at, next) => {
    let extraAt = at + 2 + rows.length * 12 + 4;
    const extras = [];
    const entries = rows.map(([tag, type, value]) => {
      if (typeof value === "number") return Buffer.concat([u16(tag), u16(type), u32(1), type === SHORT ? Buffer.concat([u16(value), u16(0)]) : u32(value)]);
      const bytes = typeof value === "string" ? Buffer.from(`${value}\0`) : value;
      if (bytes.length <= 4) return Buffer.concat([u16(tag), u16(type), u32(bytes.length), bytes, Buffer.alloc(4 - bytes.length)]);
      const entry = Buffer.concat([u16(tag), u16(type), u32(bytes.length), u32(extraAt)]);
      extras.push(bytes);
      extraAt += bytes.length;
      return entry;
    });
    return { bytes: Buffer.concat([u16(rows.length), ...entries, u32(next), ...extras]), end: extraAt };
  };
  const sizeOf = (rows) => directory(rows, 0, 0).end;
  const top = [...ifd0, ...(exif ? [[0x8769, LONG, 0]] : [])];
  const exifAt = 8 + sizeOf(top);
  const thumbAt = exifAt + (exif ? sizeOf(exif) : 0);
  const parts = [directory([...ifd0, ...(exif ? [[0x8769, LONG, exifAt]] : [])], 8, thumbnail ? thumbAt : 0).bytes];
  if (exif) parts.push(directory(exif, exifAt, 0).bytes);
  if (thumbnail) {
    const rows = [[0x0201, LONG, thumbAt + 2 + 2 * 12 + 4], [0x0202, LONG, THUMBNAIL.length]];
    parts.push(directory(rows, thumbAt, 0).bytes, THUMBNAIL);
  }
  return Buffer.concat([PREFIX, Buffer.from(le ? "II*\0" : "MM\0*", "latin1"), u32(8), ...parts]);
}

const CAMERA = {
  ifd0: [
    [0x0100, LONG, 6000], [0x0101, LONG, 4000], [0x010f, ASCII, "OLYMPUS"], [0x0112, SHORT, 6],
    [0x013b, ASCII, "林晓"], [0x8298, ASCII, "© 2026 林晓"],
  ],
  exif: [
    [0x9207, SHORT, 5], [0x9214, UNDEFINED, Buffer.alloc(8, 1)], [0x927c, UNDEFINED, MAKER_NOTE], [0xa002, LONG, 6000], [0xa003, LONG, 4000],
    [0xa431, ASCII, "143008611"],
  ],
};

const plain = (format) => sharp({ create: { width: 90, height: 50, channels: 3, background: "#456" } })[format]().toBuffer();

for (const le of [true, false]) {
  const order = le ? "little-endian" : "big-endian";

  test(`describingExif keeps what describes the photo and drops what is of its file (${order})`, () => {
    const source = block({ le, ...CAMERA });
    const before = Buffer.from(source);
    const kept = describingExif(source);
    assert.ok(source.equals(before), "the source's own bytes are left alone");
    const tags = exifTags(kept);
    assert.deepEqual([...tags.IFD0], [0x010f, 0x0112, 0x013b, 0x8298, 0x8769]);
    assert.deepEqual([...tags.IFD2], [0x9207, 0xa002, 0xa003, 0xa431]);
    // No directory after IFD0: that one is the thumbnail's.
    const exif = openExif(kept);
    assert.equal(exif.u32(exif.ifd0 + 2 + tags.IFD0.size * 12), 0);
    assert.ok(exif.tiff.includes(Buffer.from("© 2026 林晓\0")));
  });

  test(`written by sharp, the block has no thumbnail, no maker note, and the picture's own size and turn (${order})`, async () => {
    const described = describingExif(block({ le, ...CAMERA }));
    for (const [format, carrying] of [["jpeg", withJpegExif(await plain("jpeg"), described)], ["png", withPngExif(await plain("png"), described)]]) {
      const saved = await sharp(carrying).withMetadata({ orientation: 1 })[format]().toBuffer();
      const { exif } = await sharp(saved).metadata();
      for (const gone of [THUMBNAIL, MAKER_NOTE]) assert.ok(!exif.includes(gone), `${format}: ${gone}`);
      for (const text of ["林晓\0", "© 2026 林晓\0", "143008611"]) assert.ok(exif.includes(Buffer.from(text)), `${format}: ${text}`);
      const tags = exifTags(exif);
      assert.ok(!tags.IFD0.has(0x0100) && !tags.IFD0.has(0x0101), `${format}: the source's size in IFD0`);
      if (format === "png") continue; // exifr reads no eXIf
      const read = await exifr.parse(saved, { translateValues: false });
      assert.deepEqual([read.Orientation, read.ExifImageWidth, read.ExifImageHeight, read.MeteringMode], [1, 90, 50, 5]);
    }
  });

  test(`withExifText adds the author and the copyright a block lacks, and moves nothing (${order})`, async () => {
    const source = block({ le, ifd0: [[0x010f, ASCII, "Canon"], [0x0132, ASCII, "2026:03:04 05:06:07"]], exif: CAMERA.exif });
    const grown = withExifText(source, { artist: "林晓", copyright: "Li" });
    const exif = openExif(grown);
    const tags = exif.entries(exif.ifd0).map((entry) => exif.u16(entry));
    assert.deepEqual(tags, [0x010f, 0x0132, 0x013b, 0x8298, 0x8769], "in the order of the tags");
    // The maker note is where it was, and the thumbnail's directory still comes after IFD0.
    assert.equal(grown.indexOf(MAKER_NOTE), source.indexOf(MAKER_NOTE));
    const old = openExif(source);
    assert.equal(exif.u32(exif.ifd0 + 2 + tags.length * 12), old.u32(old.ifd0 + 2 + 3 * 12));
    const read = (await sharp(await sharp(withJpegExif(await plain("jpeg"), grown)).keepMetadata().jpeg().toBuffer()).metadata()).exif;
    for (const text of ["Canon\0", "林晓\0", "Li\0", "2026:03:04 05:06:07"]) assert.ok(read.includes(Buffer.from(text)), text);
  });
}

test("an EXIF 3.0 text (type 129), which libexif drops, is written as the UTF-8 it is", async () => {
  const source = block({ ifd0: [[0x013b, UTF8, "林晓"]] });
  const read = async (carried) => (await sharp(await sharp(withJpegExif(await plain("jpeg"), carried)).withMetadata().jpeg().toBuffer()).metadata()).exif;
  assert.ok((await read(describingExif(source))).includes(Buffer.from("林晓\0")));
});

test("withExifText: a new block where there is none; the same one where nothing is lacking", () => {
  const made = withExifText(null, { artist: "林晓", copyright: null });
  assert.deepEqual([...exifTags(made).IFD0], [0x013b]);
  assert.ok(made.includes(Buffer.from("林晓\0")));
  const source = block(CAMERA);
  assert.equal(withExifText(source, { artist: "someone else", copyright: "else" }), source);
  assert.equal(withExifText(source, null), source);
  assert.equal(withExifText(null, null), null);
  assert.equal(withExifText(null, { artist: null, copyright: null }), null);
});

test("a block that can't be walked is null, and has no tags", () => {
  const whole = block(CAMERA);
  for (const bad of [null, undefined, Buffer.alloc(0), Buffer.from("Exif\0\0nonsense"), whole.subarray(0, 30)]) {
    assert.equal(describingExif(bad), null);
    assert.deepEqual(exifTags(bad), { IFD0: new Set(), IFD2: new Set(), IFD3: new Set() });
  }
});

test("only a PNG takes a PNG's chunk, only a JPEG a JPEG's segment, in place of its own", async () => {
  const [jpeg, png] = [await plain("jpeg"), await plain("png")];
  assert.equal(withPngExif(jpeg, block()), null);
  assert.equal(withJpegExif(png, block()), null);
  assert.equal(withJpegExif(jpeg, Buffer.concat([block(), Buffer.alloc(0xffff)])), null, "longer than a segment");
  const once = withJpegExif(jpeg, block({ ifd0: [[0x010f, ASCII, "First"]] }));
  const twice = withJpegExif(once, block({ ifd0: [[0x010f, ASCII, "Second"]] }));
  assert.ok(!twice.includes("First") && twice.includes("Second"));
  // A bare TIFF, as a PNG has it, gets the header a JPEG has before it.
  assert.ok(withJpegExif(jpeg, block(CAMERA).subarray(PREFIX.length)).equals(withJpegExif(jpeg, block(CAMERA))));
  const pixels = (buffer) => sharp(buffer).raw().toBuffer();
  assert.ok((await pixels(twice)).equals(await pixels(jpeg)));
  assert.ok((await pixels(withPngExif(png, block()))).equals(await pixels(png)));
});
