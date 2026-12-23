// A JPEG's header segments, read and rewritten without touching the scan
// (the entropy-coded pixels). This is what lets a save attach EXIF, XMP and an
// ICC profile to the JPEG the renderer already encoded, instead of decoding it
// and encoding it a second time (imageMetadata.js). Pure functions on Buffers.

const { openExif } = require("./exifBlock");

const MARKER = {
  SOI: 0xd8,
  EOI: 0xd9,
  SOS: 0xda,
  APP0: 0xe0,
  APP1: 0xe1,
  APP2: 0xe2,
  APP14: 0xee,
  APP15: 0xef,
  COM: 0xfe,
};

const isApp = (marker) => marker >= MARKER.APP0 && marker <= MARKER.APP15;

// The segments before the first scan, each as its complete bytes (0xFF, the
// marker, the length and the payload), plus where the first scan's marker
// starts. Null when the bytes are not a JPEG this can walk, so the caller can
// fall back to decoding it.
function readJpegHeader(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  if (buffer[0] !== 0xff || buffer[1] !== MARKER.SOI) return null;
  const segments = [];
  let i = 2;
  while (i < buffer.length) {
    if (buffer[i] !== 0xff) return null;
    // Any number of 0xFF fill bytes may come before a marker.
    let m = i + 1;
    while (m < buffer.length && buffer[m] === 0xff) m++;
    if (m + 2 >= buffer.length) return null;
    const marker = buffer[m];
    // A stuffed zero, TEM, RSTn, SOI or EOI has no business before the scan.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= MARKER.EOI)) return null;
    if (marker === MARKER.SOS) return { segments, scanStart: m - 1 };
    const length = buffer.readUInt16BE(m + 1);
    const end = m + 1 + length;
    if (length < 2 || end > buffer.length) return null;
    segments.push({ marker, bytes: buffer.subarray(m - 1, end), payload: buffer.subarray(m + 3, end) });
    i = end;
  }
  return null;
}

const startsWith = (payload, signature) =>
  payload.length >= signature.length && payload.subarray(0, signature.length).toString("latin1") === signature;

// What the renderer's canvas encoder writes in front of the pixels: a JFIF
// header and an ICC profile, or less. Only such a file is spliced; one that
// carries anything more (EXIF, XMP, IPTC, an MPF gain map, ...) is decoded and
// re-encoded as before, which is what decides what happens to all that.
function hasOnlyCanvasSegments(header) {
  return header.segments.every(({ marker, payload }) => {
    if (!isApp(marker)) return true;
    if (marker === MARKER.APP0) return startsWith(payload, "JFIF\0") || startsWith(payload, "JFXX\0");
    if (marker === MARKER.APP2) return startsWith(payload, "ICC_PROFILE\0");
    return marker === MARKER.APP14 && startsWith(payload, "Adobe");
  });
}

// The JPEG with its APPn and COM segments replaced by `appSegments` (complete
// segments, as readJpegHeader returns them). The quantisation and Huffman
// tables, the frame header and every byte from the first scan on are copied as
// they are. APP14 stays: it says how to turn the scan's channels into colours.
function replaceAppSegments(jpeg, header, appSegments) {
  const kept = header.segments
    .filter(({ marker }) => marker === MARKER.APP14 || !(isApp(marker) || marker === MARKER.COM))
    .map(({ bytes }) => bytes);
  return Buffer.concat([jpeg.subarray(0, 2), ...appSegments, ...kept, jpeg.subarray(header.scanStart)]);
}

// The JPEG with `block` (exifBlock.js) for its EXIF, in place of its own; null for
// anything else, and for a block longer than a segment holds.
function withJpegExif(jpeg, block) {
  const header = readJpegHeader(jpeg);
  // A PNG's or a WebP's block may be the bare TIFF.
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), openExif(block).tiff]);
  const length = payload.length + 2;
  if (!header || length > 0xffff) return null;
  const exif = Buffer.from([0xff, MARKER.APP1, length >> 8, length & 255]);
  const others = header.segments.filter((segment) => !(segment.marker === MARKER.APP1 && startsWith(segment.payload, "Exif\0\0")));
  return Buffer.concat([jpeg.subarray(0, 2), exif, payload, ...others.map(({ bytes }) => bytes), jpeg.subarray(header.scanStart)]);
}

// The profile's description ('desc' in v2 profiles, a 'mluc' in v4) names sRGB.
// Chrome's canvas profile and libvips's own both say exactly "sRGB".
function iccDescribesSrgb(icc) {
  if (!Buffer.isBuffer(icc) || icc.length < 132) return false;
  const count = icc.readUInt32BE(128);
  for (let k = 0; k < count; k++) {
    const entry = 132 + k * 12;
    if (entry + 12 > icc.length) return false;
    if (icc.toString("latin1", entry, entry + 4) !== "desc") continue;
    const offset = icc.readUInt32BE(entry + 4);
    const size = icc.readUInt32BE(entry + 8);
    if (offset + size > icc.length || size < 12) return false;
    const tag = icc.subarray(offset, offset + size);
    const type = tag.toString("latin1", 0, 4);
    if (type === "desc") {
      const length = tag.readUInt32BE(8);
      return /sRGB/.test(tag.toString("latin1", 12, Math.min(tag.length, 12 + length)));
    }
    if (type === "mluc") {
      const records = tag.readUInt32BE(8);
      const recordSize = tag.readUInt32BE(12);
      for (let r = 0; r < records; r++) {
        const record = 16 + r * recordSize;
        if (record + 12 > tag.length) return false;
        const length = tag.readUInt32BE(record + 4);
        const start = tag.readUInt32BE(record + 8);
        if (start + length > tag.length) return false;
        // UTF-16BE: swap to the little-endian Node decodes.
        const text = Buffer.from(tag.subarray(start, start + length)).swap16().toString("utf16le");
        if (/sRGB/.test(text)) return true;
      }
      return false;
    }
    return false;
  }
  return false;
}

// Rewrites PixelXDimension and PixelYDimension (Exif IFD, tags 0xA002 and
// 0xA003) in an "Exif\0\0" APP1 payload, in place. libvips writes the size of
// the image it encoded there; the metadata is built on a 1 × 1 stand-in, so
// they have to be set to the real photo's. False when the block can't be
// walked or doesn't hold both tags.
function setExifPixelDimensions(payload, width, height) {
  if (!startsWith(payload, "Exif\0\0")) return false;
  const exif = openExif(payload);
  if (!exif) return false;
  const { u16, u32, set16, set32, entries } = exif;
  const pointer = entries(exif.ifd0)?.find((entry) => u16(entry) === 0x8769);
  const exifIfd = pointer != null ? entries(u32(pointer + 8)) : null;
  if (!exifIfd) return false;
  let set = 0;
  for (const entry of exifIfd) {
    const tag = u16(entry);
    if (tag !== 0xa002 && tag !== 0xa003) continue;
    const value = tag === 0xa002 ? width : height;
    const type = u16(entry + 2);
    if (u32(entry + 4) !== 1) return false;
    if (type === 4) set32(value, entry + 8);
    else if (type === 3 && value <= 0xffff) set16(value, entry + 8);
    else return false;
    set++;
  }
  return set === 2;
}

module.exports = {
  MARKER,
  readJpegHeader,
  hasOnlyCanvasSegments,
  replaceAppSegments,
  withJpegExif,
  iccDescribesSrgb,
  setExifPixelDimensions,
};
