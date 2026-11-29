const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MARKER,
  readJpegHeader,
  hasOnlyCanvasSegments,
  replaceAppSegments,
  iccDescribesSrgb,
  setExifPixelDimensions,
} = require("./jpegSegments");

function segment(marker, payload) {
  const body = Buffer.from(payload);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

const SOI = Buffer.from([0xff, MARKER.SOI]);
const DQT = segment(0xdb, [0, ...Array(64).fill(1)]);
const SOF = segment(0xc0, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]);
const SOS = segment(MARKER.SOS, [1, 1, 0, 0, 63, 0]);
const SCAN = Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, MARKER.EOI]);
const JFIF = segment(MARKER.APP0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"));
const ICC = segment(MARKER.APP2, Buffer.from("ICC_PROFILE\0\x01\x01profile", "latin1"));
const ADOBE = segment(MARKER.APP14, Buffer.from("Adobe\0\x64\0\0\0\0\x01", "latin1"));
const COMMENT = segment(MARKER.COM, Buffer.from("made by a canvas", "latin1"));

test("readJpegHeader lists the segments before the scan and where the scan starts", () => {
  const jpeg = Buffer.concat([SOI, JFIF, ICC, DQT, SOF, SOS, SCAN]);
  const header = readJpegHeader(jpeg);
  assert.deepEqual(header.segments.map((s) => s.marker), [MARKER.APP0, MARKER.APP2, 0xdb, 0xc0]);
  assert.ok(header.segments[1].bytes.equals(ICC));
  assert.equal(header.segments[1].payload.toString("latin1", 0, 11), "ICC_PROFILE");
  assert.equal(header.scanStart, SOI.length + JFIF.length + ICC.length + DQT.length + SOF.length);
});

test("readJpegHeader skips fill bytes before a marker", () => {
  const jpeg = Buffer.concat([SOI, Buffer.from([0xff, 0xff]), DQT, Buffer.from([0xff]), SOS, SCAN]);
  const header = readJpegHeader(jpeg);
  assert.deepEqual(header.segments.map((s) => s.marker), [0xdb]);
  assert.ok(header.segments[0].bytes.equals(DQT));
  assert.equal(jpeg[header.scanStart + 1], MARKER.SOS);
});

test("readJpegHeader gives up on anything it can't walk", () => {
  assert.equal(readJpegHeader(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")), null);
  assert.equal(readJpegHeader(Buffer.from([0xff, 0xd8])), null);
  assert.equal(readJpegHeader("not a buffer"), null);
  // A segment longer than the file, no scan at all, a stray byte, a restart marker.
  assert.equal(readJpegHeader(Buffer.concat([SOI, DQT.subarray(0, 20)])), null);
  assert.equal(readJpegHeader(Buffer.concat([SOI, DQT, SOF])), null);
  assert.equal(readJpegHeader(Buffer.concat([SOI, Buffer.from([0x00]), DQT, SOS, SCAN])), null);
  assert.equal(readJpegHeader(Buffer.concat([SOI, Buffer.from([0xff, 0xd0]), DQT, SOS, SCAN])), null);
});

test("only a JFIF header, an ICC profile and an Adobe marker count as what a canvas writes", () => {
  const plain = (...segments) => hasOnlyCanvasSegments(readJpegHeader(Buffer.concat([SOI, ...segments, DQT, SOF, SOS, SCAN])));
  assert.equal(plain(), true);
  assert.equal(plain(JFIF, ICC), true);
  assert.equal(plain(ADOBE, COMMENT), true);
  assert.equal(plain(JFIF, segment(MARKER.APP1, Buffer.from("Exif\0\0II*\0", "latin1"))), false);
  assert.equal(plain(segment(MARKER.APP1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x/>", "latin1"))), false);
  assert.equal(plain(segment(MARKER.APP2, Buffer.from("MPF\0II*\0", "latin1"))), false);
  assert.equal(plain(segment(0xed, Buffer.from("Photoshop 3.0\0", "latin1"))), false);
});

test("replaceAppSegments swaps the APPn and COM segments and copies the rest byte for byte", () => {
  const jpeg = Buffer.concat([SOI, JFIF, ICC, COMMENT, DQT, ADOBE, SOF, SOS, SCAN]);
  const exif = segment(MARKER.APP1, Buffer.from("Exif\0\0MM\0*", "latin1"));
  const out = replaceAppSegments(jpeg, readJpegHeader(jpeg), [exif, ICC]);
  assert.ok(out.equals(Buffer.concat([SOI, exif, ICC, DQT, ADOBE, SOF, SOS, SCAN])));
});

// A profile with just a description tag, as a v2 'desc' or a v4 'mluc'.
function profile(type, text) {
  let tag;
  if (type === "desc") {
    const ascii = Buffer.from(`${text}\0`, "latin1");
    tag = Buffer.concat([Buffer.from("desc\0\0\0\0", "latin1"), Buffer.alloc(4), ascii, Buffer.alloc(79)]);
    tag.writeUInt32BE(ascii.length, 8);
  } else {
    const utf16 = Buffer.from(text, "utf16le").swap16();
    tag = Buffer.concat([Buffer.from("mluc\0\0\0\0", "latin1"), Buffer.alloc(20), utf16]);
    tag.writeUInt32BE(1, 8);
    tag.writeUInt32BE(12, 12);
    tag.write("enUS", 16, "latin1");
    tag.writeUInt32BE(utf16.length, 20);
    tag.writeUInt32BE(28, 24);
  }
  const head = Buffer.alloc(144);
  head.writeUInt32BE(1, 128);
  head.write("desc", 132, "latin1");
  head.writeUInt32BE(144, 136);
  head.writeUInt32BE(tag.length, 140);
  const icc = Buffer.concat([head, tag]);
  icc.writeUInt32BE(icc.length, 0);
  return icc;
}

test("iccDescribesSrgb reads the description of v2 and v4 profiles", () => {
  assert.equal(iccDescribesSrgb(profile("mluc", "sRGB")), true);
  assert.equal(iccDescribesSrgb(profile("desc", "sRGB IEC61966-2.1")), true);
  assert.equal(iccDescribesSrgb(profile("mluc", "Display P3")), false);
  assert.equal(iccDescribesSrgb(profile("desc", "Adobe RGB (1998)")), false);
  assert.equal(iccDescribesSrgb(Buffer.alloc(40)), false);
  assert.equal(iccDescribesSrgb(profile("mluc", "sRGB").subarray(0, 150)), false);
});

// "Exif\0\0" + a TIFF block: IFD0 with the Exif IFD pointer, the Exif IFD with
// PixelXDimension and PixelYDimension of the given type.
function exifPayload({ order = "II", type = 4 } = {}) {
  const le = order === "II";
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 24 + 4);
  const w16 = (v, o) => (le ? tiff.writeUInt16LE(v, o) : tiff.writeUInt16BE(v, o));
  const w32 = (v, o) => (le ? tiff.writeUInt32LE(v, o) : tiff.writeUInt32BE(v, o));
  tiff.write(order, 0, "latin1");
  w16(42, 2);
  w32(8, 4);
  w16(1, 8);
  w16(0x8769, 10); w16(4, 12); w32(1, 14); w32(26, 18);
  w16(2, 26);
  for (const [k, tag] of [[0, 0xa002], [1, 0xa003]]) {
    const e = 28 + k * 12;
    w16(tag, e); w16(type, e + 2); w32(1, e + 4);
    if (type === 4) w32(1, e + 8); else w16(1, e + 8);
  }
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
}

test("setExifPixelDimensions writes the size into LONG or SHORT tags, either byte order", () => {
  for (const order of ["II", "MM"]) {
    for (const type of [4, 3]) {
      const payload = exifPayload({ order, type });
      assert.equal(setExifPixelDimensions(payload, 8192, 5464), true, `${order} type ${type}`);
      const tiff = payload.subarray(6);
      const at = (k) => 28 + k * 12 + 8;
      const read = (o) => (type === 4
        ? (order === "II" ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o))
        : (order === "II" ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o)));
      assert.deepEqual([read(at(0)), read(at(1))], [8192, 5464], `${order} type ${type}`);
    }
  }
});

test("setExifPixelDimensions refuses a block it can't walk or that lacks the tags", () => {
  assert.equal(setExifPixelDimensions(Buffer.from("XMP\0\0\0", "latin1"), 1, 1), false);
  assert.equal(setExifPixelDimensions(exifPayload().subarray(0, 30), 1, 1), false);
  const noTags = exifPayload();
  noTags.writeUInt16LE(0x0100, 6 + 28);
  assert.equal(setExifPixelDimensions(noTags, 1, 1), false);
});
