// A note inside a PNG: its tEXt chunks, read and written without touching the
// pixels. A cache that keeps PNGs can say in the file itself what it is of, so
// the two are never apart (a file beside it is one more thing to trim, and to
// lose). Pure functions on Buffers; anything that is not a whole PNG is null.

const zlib = require("node:zlib");

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The chunks of a whole PNG, IHDR to IEND, each with its checksum right.
function readChunks(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 8).equals(SIGNATURE)) return null;
  const chunks = [];
  // A chunk: the data's length, the type, the data, the CRC of type and data.
  for (let at = SIGNATURE.length; at + 12 <= buffer.length;) {
    const end = at + 12 + buffer.readUInt32BE(at);
    if (end > buffer.length) return null;
    if (zlib.crc32(buffer.subarray(at + 4, end - 4)) !== buffer.readUInt32BE(end - 4)) return null;
    const type = buffer.toString("latin1", at + 4, at + 8);
    chunks.push({ type, data: buffer.subarray(at + 8, end - 4), bytes: buffer.subarray(at, end) });
    if (type === "IEND") return chunks[0].type === "IHDR" && chunks[0].data.length === 13 ? chunks : null;
    at = end;
  }
  return null;
}

// tEXt holds keyword, NUL, text, all of it Latin-1.
function textOf(chunk, key) {
  if (chunk.type !== "tEXt") return null;
  const text = chunk.data.toString("latin1");
  return text.startsWith(`${key}\0`) ? text.slice(key.length + 1) : null;
}

// Whether all of it is there: a file cut short, or with damaged bytes, is not.
function isCompletePng(buffer) {
  return readChunks(buffer) !== null;
}

// { width, height } in pixels.
function pngSize(buffer) {
  const header = readChunks(buffer)?.[0].data;
  return header ? { width: header.readUInt32BE(0), height: header.readUInt32BE(4) } : null;
}

// The text kept under `key`, null when there is none.
function readPngText(buffer, key) {
  for (const chunk of readChunks(buffer) ?? []) {
    const text = textOf(chunk, key);
    if (text !== null) return text;
  }
  return null;
}

// The same picture with `value` under `key`, in place of what was there.
function withPngText(buffer, key, value) {
  const chunks = readChunks(buffer);
  if (!chunks) return null;
  const data = Buffer.from(`${key}\0${value}`, "latin1");
  const note = Buffer.alloc(12 + data.length);
  note.writeUInt32BE(data.length, 0);
  note.write("tEXt", 4, "latin1");
  data.copy(note, 8);
  note.writeUInt32BE(zlib.crc32(note.subarray(4, 8 + data.length)), 8 + data.length);
  const [header, ...rest] = chunks.filter((chunk) => textOf(chunk, key) === null).map((chunk) => chunk.bytes);
  return Buffer.concat([SIGNATURE, header, note, ...rest]);
}

module.exports = { isCompletePng, pngSize, readPngText, withPngText };
