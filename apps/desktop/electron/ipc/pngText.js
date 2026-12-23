// A note inside a PNG: its tEXt chunks, read and written without touching the
// pixels. A cache that keeps PNGs can say in the file itself what it is of, so
// the two are never apart (a file beside it is one more thing to trim, and to
// lose). Pure functions on Buffers (but isAnimatedPng); anything that is not a
// whole PNG is null.

const fs = require("node:fs");
const zlib = require("node:zlib");
const { promisify } = require("node:util");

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

// Whether the file is an animated PNG, which says so (acTL) before its first
// picture; libvips reads that picture and knows of no other. The chunks' heads
// alone are read.
async function isAnimatedPng(file) {
  const handle = await fs.promises.open(file, "r");
  try {
    const head = Buffer.alloc(8);
    for (let at = SIGNATURE.length; (await handle.read(head, 0, 8, at)).bytesRead === 8; at += 12 + head.readUInt32BE(0)) {
      const type = head.toString("latin1", 4, 8);
      if (type === "acTL") return true;
      if (type === "IDAT" || type === "IEND") return false;
    }
    return false;
  } finally {
    await handle.close();
  }
}

// Repack the same filtered scanlines. No colour conversion or palette
// reduction, even for an indexed, 16-bit or fully transparent source. All
// other chunks (including the profile and text) survive byte-for-byte.
async function optimizePng(buffer) {
  const chunks = readChunks(buffer);
  const parts = chunks?.filter((chunk) => chunk.type === "IDAT");
  if (!parts?.length) return buffer;
  const input = Buffer.concat(parts.map((part) => part.data));
  let rows;
  try {
    rows = await promisify(zlib.inflate)(input, { maxOutputLength: 128 * 1024 * 1024 });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") return buffer;
    throw error;
  }
  const compressed = await promisify(zlib.deflate)(rows, { level: 9 });
  if (compressed.length >= input.length) return buffer;
  const block = Buffer.alloc(12 + compressed.length);
  block.writeUInt32BE(compressed.length);
  block.write("IDAT", 4, "latin1");
  compressed.copy(block, 8);
  block.writeUInt32BE(zlib.crc32(block.subarray(4, -4)), block.length - 4);
  return Buffer.concat([SIGNATURE, ...chunks.filter((chunk) => chunk.type !== "IDAT" || chunk === parts[0])
    .map((chunk) => chunk === parts[0] ? block : chunk.bytes)]);
}

module.exports = { isAnimatedPng, isCompletePng, pngSize, readChunks, readPngText, withPngText, optimizePng };
