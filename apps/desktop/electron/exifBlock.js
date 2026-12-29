// A photo's EXIF as the block it is: a small TIFF, in a JPEG's APP1, a PNG's eXIf, a
// WebP's EXIF chunk or a HEIC's Exif item. A save carries the source's own block over
// (exif.js) and does not write it anew field by field: every field a camera or a person
// put there comes along, exact, and a name keeps its letters, where sharp's withExif
// writes "??" for 林晓. Pure functions on Buffers; a block that can't be walked is null.

const zlib = require("node:zlib");

const PREFIX = Buffer.from("Exif\0\0", "latin1");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR_END = 33; // the signature and the IHDR chunk, always the first

const ASCII = 2;
const UTF8 = 129; // EXIF 3.0's text, laid out as ASCII is; libexif doesn't know it
const TAG = { artist: 0x013b, copyright: 0x8298, exifIfd: 0x8769, gpsIfd: 0x8825 };

// What is true of the source's file and not of a picture made from it.
// IFD0: how its pixels are stored (their size, bits, compression, strips, profile) and
// how large they print (0x011a, 0x011b, 0x0128): the saved picture says its own.
const STORAGE_TAGS = new Set([
  0x0100, 0x0101, 0x0102, 0x0103, 0x0106, 0x0111, 0x0115, 0x0116, 0x0117, 0x011a, 0x011b, 0x011c, 0x0128, 0x8773,
]);
// The Exif IFD: the maker note (0x927c), whose offsets count from the start of the block
// and are wrong once it moves (an Olympus' serial number then lacks its first digits); the
// interoperability IFD (0xa005), the DCF kind and size of the file; and where the subject
// is, in the source's pixels (0x9214, 0xa214).
const SOURCE_TAGS = new Set([0x927c, 0xa005, 0x9214, 0xa214]);

// The TIFF of a block, with or without the "Exif\0\0" a JPEG has before it:
// { tiff, u16, u32, set16, set32, ifd0, entries(offset) }, `entries` the offsets of a
// directory's entries. Its Buffer is the block's own memory.
function openExif(block) {
  if (!Buffer.isBuffer(block)) return null;
  const tiff = block.subarray(0, PREFIX.length).equals(PREFIX) ? block.subarray(PREFIX.length) : block;
  if (tiff.length < 8) return null;
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const le = order === "II";
  const u16 = (at) => (le ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at) => (le ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const set16 = (value, at) => (le ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at));
  const set32 = (value, at) => (le ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at));
  const entries = (offset) => {
    if (offset < 8 || offset + 2 > tiff.length) return null;
    const count = u16(offset);
    if (offset + 2 + count * 12 > tiff.length) return null;
    return Array.from({ length: count }, (_, e) => offset + 2 + e * 12);
  };
  return { tiff, u16, u32, set16, set32, ifd0: u32(4), entries };
}

// Where the directory that `tag` of IFD0 points to starts; null without one.
function subIfd(exif, tag) {
  const pointer = exif.entries(exif.ifd0)?.find((entry) => exif.u16(entry) === tag);
  return pointer == null ? null : exif.u32(pointer + 8);
}

// The tags a block has, by sharp's names for its directories.
function exifTags(block) {
  const exif = openExif(block);
  const tagsAt = (offset) => new Set((offset != null && exif.entries(offset) || []).map((entry) => exif.u16(entry)));
  if (!exif) return { IFD0: new Set(), IFD2: new Set(), IFD3: new Set() };
  return { IFD0: tagsAt(exif.ifd0), IFD2: tagsAt(subIfd(exif, TAG.exifIfd)), IFD3: tagsAt(subIfd(exif, TAG.gpsIfd)) };
}

// A copy of the block without what is only true of the source's file, its thumbnail
// among it. The bytes that nothing points to any more are still in there: they go when
// the block is written out by libexif (exif.js).
function describingExif(block) {
  const exif = openExif(Buffer.isBuffer(block) ? Buffer.from(block) : null);
  if (!exif?.entries(exif.ifd0)) return null;
  const { tiff, u16, set16, set32 } = exif;
  const keep = (offset, dropped) => {
    let end = offset + 2;
    const kept = exif.entries(offset).filter((entry) => !dropped.has(u16(entry)));
    for (const entry of kept) {
      if (u16(entry + 2) === UTF8) set16(ASCII, entry + 2);
      tiff.copyWithin(end, entry, entry + 12);
      end += 12;
    }
    set16(kept.length, offset);
    // What comes after IFD0 is the thumbnail's directory; after the Exif IFD, nothing.
    if (end + 4 <= tiff.length) set32(0, end);
  };
  const details = subIfd(exif, TAG.exifIfd);
  keep(exif.ifd0, STORAGE_TAGS);
  if (details != null && details !== exif.ifd0 && exif.entries(details)) keep(details, SOURCE_TAGS);
  return Buffer.concat([PREFIX, tiff]);
}

// A copy of the block with no GPS directory, for a photo put somewhere else: its altitude
// and bearing are of the old place too. The bytes go as describingExif's do.
function withoutGps(block) {
  const exif = openExif(Buffer.isBuffer(block) ? Buffer.from(block) : null);
  const all = exif?.entries(exif.ifd0);
  if (!all) return null;
  const { tiff, u16, u32, set16, set32, ifd0 } = exif;
  const kept = all.filter((entry) => u16(entry) !== TAG.gpsIfd);
  const after = ifd0 + 2 + all.length * 12;
  const next = after + 4 <= tiff.length ? u32(after) : 0;
  kept.forEach((entry, k) => tiff.copyWithin(ifd0 + 2 + k * 12, entry, entry + 12));
  set16(kept.length, ifd0);
  if (kept.length < all.length) set32(next, ifd0 + 2 + kept.length * 12);
  return Buffer.concat([PREFIX, tiff]);
}

// The block with the author and the copyright in it, `text` { artist, copyright }, where
// it has none itself; a new one without a block. The same block (or null) where there is
// nothing to add. For a file whose EXIF comes as fields (a RAW, a TIFF).
function withExifText(block, text) {
  const has = exifTags(block).IFD0;
  const added = ["artist", "copyright"].filter((key) => text?.[key] && !has.has(TAG[key]));
  if (!added.length) return block ?? null;
  const base = openExif(block);
  const exif = base?.entries(base.ifd0) ? base : openExif(Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const { u16, u32 } = exif;
  const old = exif.entries(exif.ifd0);
  const after = exif.ifd0 + 2 + old.length * 12;
  const next = after + 4 <= exif.tiff.length ? u32(after) : 0;

  // IFD0 again at the end, with the new entries among the old ones (in the order of their
  // tags, as TIFF has it) and their text after it: nothing else moves.
  const start = exif.tiff.length + (exif.tiff.length % 2);
  const rows = old.map((entry) => ({ tag: u16(entry), bytes: exif.tiff.subarray(entry, entry + 12) }));
  const values = [];
  let valueAt = start + 2 + (old.length + added.length) * 12 + 4;
  for (const key of added) {
    const value = Buffer.from(`${text[key]}\0`, "utf8");
    rows.push({ tag: TAG[key], value, valueAt });
    values.push(value, Buffer.alloc(value.length % 2)); // values are at even offsets
    valueAt += value.length + (value.length % 2);
  }
  rows.sort((a, b) => a.tag - b.tag);

  const directory = Buffer.alloc(start - exif.tiff.length + 2 + rows.length * 12 + 4);
  const grown = openExif(Buffer.concat([exif.tiff, directory, ...values]));
  grown.set32(start, 4);
  grown.set16(rows.length, start);
  let at = start + 2;
  for (const row of rows) {
    if (row.bytes) row.bytes.copy(grown.tiff, at);
    else {
      grown.set16(row.tag, at);
      grown.set16(ASCII, at + 2);
      grown.set32(row.value.length, at + 4);
      // Four bytes or fewer are in the entry itself.
      if (row.value.length <= 4) row.value.copy(grown.tiff, at + 8);
      else grown.set32(row.valueAt, at + 8);
    }
    at += 12;
  }
  grown.set32(next, at);
  return Buffer.concat([PREFIX, grown.tiff]);
}

// A PNG with the block in it; null for anything else.
function withPngExif(png, block) {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE) || png.toString("latin1", 12, 16) !== "IHDR") return null;
  const { tiff } = openExif(block);
  const typed = Buffer.concat([Buffer.from("eXIf", "latin1"), tiff]);
  const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(tiff.length);
  checksum.writeUInt32BE(zlib.crc32(typed));
  return Buffer.concat([png.subarray(0, PNG_IHDR_END), length, typed, checksum, png.subarray(PNG_IHDR_END)]);
}

module.exports = { openExif, exifTags, describingExif, withoutGps, withExifText, withPngExif };
