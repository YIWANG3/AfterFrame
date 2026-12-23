// Privacy is opt-in. Filtered exports never feed a source metadata block
// into the save encoder. Rebuild EXIF from an allowlist on a blank pixel,
// then require the actual container to have exactly the expected blocks.
const sharp = require("./sharp");
const { buildExifPayload, withExifText } = require("./exif");
const { openExif, withPngExif } = require("./exifBlock");
const { withJpegExif, readJpegHeader, setExifPixelDimensions } = require("./jpegSegments");
const { readChunks } = require("./ipc/pngText");

function requireVerified(condition) {
  if (!condition) throw new Error("Unverified export metadata");
}

function credit(value) {
  if (value == null) return null;
  requireVerified(typeof value === "string" && !/[\0\ufffd]/.test(value) && Buffer.byteLength(value) <= 16384);
  return value;
}

async function sharingPolicy(source, mode, readSharingFields) {
  const fields = mode === "strip" ? {} : await readSharingFields(source);
  requireVerified(fields && typeof fields === "object");
  const text = { artist: credit(fields.artist), copyright: credit(fields.copyright) };
  const reference = sharp({ create: { width: 1, height: 1, channels: 3, background: "#fff" } }).withIccProfile("srgb");
  if (mode !== "strip") {
    const safe = mode === "location" ? buildExifPayload({
      camera_make: fields.camera_make, camera_model: fields.camera_model,
      capture_time: fields.capture_time, lens_make: fields.lens_make, lens_model: fields.lens_model,
      iso: fields.iso, aperture: fields.aperture, shutter_speed: fields.shutter_speed,
      focal_length: fields.focal_length, flash: fields.flash, white_balance: fields.white_balance,
    }) : {};
    reference.withExif({ ...safe, IFD0: { ...safe?.IFD0, Orientation: "1" } });
  }
  const meta = await sharp(await reference.jpeg().toBuffer()).metadata();
  const block = mode === "strip" ? null : withExifText(meta.exif, text);
  requireVerified(meta.icc && (mode === "strip" || block));
  return { icc: meta.icc, block };
}

function withWebpExif(data, block) {
  // A standard colour profile already requires the extended WebP header.
  requireVerified(data.toString("latin1", 12, 16) === "VP8X");
  const tiff = openExif(block).tiff;
  const suffix = Buffer.alloc(8 + tiff.length + tiff.length % 2);
  suffix.write("EXIF", 0, "latin1");
  suffix.writeUInt32LE(tiff.length, 4);
  tiff.copy(suffix, 8);
  const webp = Buffer.concat([data, suffix]);
  webp.writeUInt32LE(webp.length - 8, 4);
  webp[20] |= 0x08;
  return webp;
}

function attach(data, format, policy, dim) {
  if (!policy.block) return { data, block: null };
  const block = Buffer.from(policy.block);
  requireVerified(setExifPixelDimensions(block, dim.width, dim.height));
  const written = format === "jpeg" ? withJpegExif(data, block)
    : format === "png" ? withPngExif(data, block) : withWebpExif(data, block);
  requireVerified(written);
  return { data: written, block };
}

function checkJpeg(data, icc, block) {
  const header = readJpegHeader(data);
  let profiles = 0;
  let exifs = 0;
  for (const { marker, payload } of header.segments) {
    if (marker === 0xe1) {
      requireVerified(block && payload.equals(block));
      exifs++;
    } else if (marker === 0xe2) {
      requireVerified(payload.subarray(0, 14).equals(Buffer.from("ICC_PROFILE\0\x01\x01")) && payload.subarray(14).equals(icc));
      profiles++;
    } else {
      // Quantization, Huffman tables, baseline frame, restart interval.
      requireVerified([0xdb, 0xc4, 0xc0, 0xdd].includes(marker));
    }
  }
  requireVerified(profiles === 1 && exifs === Number(!!block));
  // A fresh baseline encode has one scan. Reject comments, extra scans,
  // embedded images and trailers after it, even if a decoder ignores them.
  let at = header.scanStart + 2 + data.readUInt16BE(header.scanStart + 2);
  while ((at = data.indexOf(0xff, at)) >= 0) {
    const marker = data[at + 1];
    if (marker === 0xd9 && at + 2 === data.length) return;
    requireVerified(marker === 0 || (marker >= 0xd0 && marker <= 0xd7));
    at += 2;
  }
  requireVerified(false);
}

function checkPng(data, block) {
  const chunks = readChunks(data);
  requireVerified(chunks && chunks.reduce((n, chunk) => n + chunk.bytes.length, 8) === data.length);
  let exifs = 0;
  for (const chunk of chunks) {
    if (chunk.type === "eXIf") {
      requireVerified(block && chunk.data.equals(openExif(block).tiff));
      exifs++;
    } else {
      requireVerified(["IHDR", "iCCP", "pHYs", "IDAT", "IEND"].includes(chunk.type));
    }
  }
  requireVerified(exifs === Number(!!block) && chunks.filter((chunk) => chunk.type === "iCCP").length === 1);
}

function checkWebp(data, icc, block) {
  requireVerified(data.toString("latin1", 0, 4) === "RIFF" && data.readUInt32LE(4) + 8 === data.length);
  let profiles = 0;
  let exifs = 0;
  let at = 12;
  while (at < data.length) {
    const type = data.toString("latin1", at, at + 4);
    const size = data.readUInt32LE(at + 4);
    const payload = data.subarray(at + 8, at + 8 + size);
    if (type === "EXIF") {
      requireVerified(block && payload.equals(openExif(block).tiff));
      exifs++;
    } else if (type === "ICCP") {
      requireVerified(payload.equals(icc));
      profiles++;
    } else {
      requireVerified(["VP8X", "ALPH", "VP8 ", "VP8L"].includes(type));
    }
    at += 8 + size + size % 2;
  }
  requireVerified(at === data.length && profiles === 1 && exifs === Number(!!block));
}

// Inspect the final bytes, including any PNG optimization. Do not echo
// source values or decoder messages to an error dialog or the console.
async function verify(data, format, policy, block) {
  const meta = await sharp(data, { limitInputPixels: false }).metadata();
  requireVerified(meta.format === format && meta.icc?.equals(policy.icc) && !meta.xmp && !meta.iptc);
  requireVerified(block ? meta.orientation === 1 && openExif(meta.exif)?.tiff.equals(openExif(block).tiff) : !meta.exif);
  if (format === "jpeg") checkJpeg(data, policy.icc, block);
  else if (format === "png") checkPng(data, block);
  else checkWebp(data, policy.icc, block);
}

module.exports = { sharingPolicy, attach, verify };
