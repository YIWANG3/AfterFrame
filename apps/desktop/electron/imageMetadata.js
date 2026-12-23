// Writing an edited image back to disk WITH the original's metadata: the
// source's EXIF (its own block, or rebuilt from the sidecar's parser for a file
// sharp reads none of: exif.js) plus the source's XMP packet.
// Extracted from main.js (review 2026-09-16 §2).
//
// The parser is reached through the sidecar's `read-image-metadata` command
// (resident process, so the packaged binary in release builds). It used to be
// a `python3 -c` spawn importing the sidecar's source tree, which packaged
// builds don't ship — every edited export from a release build lost its EXIF.

const path = require("node:path");
const fs = require("node:fs");
const sharp = require("./sharp");
const { writeNew, writeOver, writeWhole } = require("./atomicReplace");
const { replaces } = require("./exportSet");

const { composeExif, withExifBlock, withExifText } = require("./exif");
const {
  MARKER,
  readJpegHeader,
  hasOnlyCanvasSegments,
  replaceAppSegments,
  iccDescribesSrgb,
  setExifPixelDimensions,
} = require("./jpegSegments");
const { exportFormatForTarget } = require("../shared/formats.mjs");

// The source's EXIF ({ block, fields }, exif.js) and XMP packet, each null when
// there is none or it can't be read. `strict`: what can't be read is an error.
// `exifPath`: the EXIF is that file's (a RAW, for the picture it is edited as),
// the XMP the source's all the same: a RAW's XMP holds the develop settings and
// crop of another program, which would be applied again to pixels that are
// already the result (as saveFile's exifOf takes the EXIF alone).
async function readSourceParts(readSourceMetadata, sourceMetadataPath, { strict = false, exifPath = null } = {}) {
  const exifFrom = exifPath || sourceMetadataPath;
  if (!exifFrom) return { exif: null, xmp: null };
  const sharpMeta = (file) => sharp(file, { limitInputPixels: false }).metadata();
  // Settled independently: a source sharp can't open (most RAW) still
  // gets its EXIF, and a sidecar failure still keeps the XMP.
  const [structured, sourceSharpMeta, exifSharpMeta] = await Promise.allSettled([
    Promise.resolve().then(() => readSourceMetadata(exifFrom)),
    sourceMetadataPath ? sharpMeta(sourceMetadataPath) : Promise.resolve({ xmp: null }),
    exifFrom === sourceMetadataPath ? null : sharpMeta(exifFrom),
  ]);
  if (strict) {
    for (const part of [structured, sourceSharpMeta]) if (part.status === "rejected") throw part.reason;
  }
  if (structured.status === "rejected") console.warn("[save-image] failed to read source EXIF:", structured.reason);
  const own = (exifFrom === sourceMetadataPath ? sourceSharpMeta : exifSharpMeta).value?.exif ?? null;
  const read = await composeExif(structured.value ?? null, own);
  const exif = read && { block: read.block ?? withExifText(null, read.text), fields: read.fields };
  let xmp = null;
  if (sourceSharpMeta.status === "fulfilled") {
    xmp = sourceSharpMeta.value.xmp ? sourceSharpMeta.value.xmp.toString("utf8") : null;
  } else {
    console.warn("[save-image] failed to read source XMP:", sourceSharpMeta.reason);
  }
  return { exif, xmp };
}

// The picture `input` (its bytes) as a sharp pipeline that writes the metadata every
// save has: Orientation 1 (the pixels are upright), the sRGB profile withMetadata
// adds, the source's EXIF and XMP when there are any. sharp takes no EXIF block of
// another picture, so the source's goes into the bytes it reads.
async function withSourceMetadata(input, { exif, xmp }, extra = {}) {
  const picture = exif?.block ? await withExifBlock(input, exif.block) : input;
  let out = sharp(picture, { limitInputPixels: false }).withMetadata({ orientation: 1, ...extra });
  if (exif) out = exif.block ? out.withExifMerge(exif.fields) : out.withExif(exif.fields);
  if (xmp) out = out.withXmp(xmp);
  return out;
}

// The renderer's JPEG with the metadata put in front of its pixels, or null
// when it isn't the plain sRGB JPEG a canvas writes (then it is re-encoded).
// The segments come from sharp itself: a 1 × 1 JPEG encoded with the same
// metadata calls as the re-encode, so they are the ones it would write, byte
// for byte, once the two values libvips takes from the image itself match the
// photo's: the density (passed in) and the pixel size (patched in after).
async function spliceIntoJpeg(buffer, parts) {
  const header = readJpegHeader(buffer);
  if (!header || !hasOnlyCanvasSegments(header)) return null;
  // Header only: no pixels are decoded. One sharp can't read goes on to the
  // re-encode, which reports it as it always has.
  const info = await sharp(buffer, { limitInputPixels: false }).metadata().catch(() => null);
  if (info?.format !== "jpeg" || info.space !== "srgb" || info.channels !== 3) return null;
  if (!info.density || (info.resolutionUnit && info.resolutionUnit !== "inch")) return null;
  if (info.icc && !iccDescribesSrgb(info.icc)) return null;

  const stub = await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000" } }).jpeg().toBuffer();
  const carrier = await (await withSourceMetadata(stub, parts, { density: info.density })).jpeg().toBuffer();
  const carrierHeader = readJpegHeader(carrier);
  if (!carrierHeader) return null;
  const appSegments = [];
  for (const segment of carrierHeader.segments) {
    if (segment.marker < MARKER.APP0 || segment.marker > MARKER.APP15) continue;
    const isExif = segment.marker === MARKER.APP1 && segment.payload.subarray(0, 6).toString("latin1") === "Exif\0\0";
    if (isExif && !setExifPixelDimensions(segment.payload, info.width, info.height)) return null;
    appSegments.push(segment.bytes);
  }
  return replaceAppSegments(buffer, header, appSegments);
}

// The image as it goes to disk: `bytes` when the renderer's own JPEG is kept,
// else the `pipeline` that encodes it.
async function prepareImage(format, outputBuffer, parts, { quality } = {}) {
  // A JPEG for a JPEG target (the editor's canvas save, a split panel cut by
  // canvas) is written as the renderer encoded it, the metadata spliced in:
  // decoding it and encoding it again took 0.4 s and 250 MB for 45 MP, and
  // cost the photo a second lossy generation.
  if (format === "jpeg") {
    const bytes = await spliceIntoJpeg(outputBuffer, parts);
    if (bytes) return { bytes };
  }

  // Everything else is encoded here: a PNG for a PNG target stays lossless, a
  // collage's lossless PNG for a JPEG target gets its one lossy pass.
  let pipeline = await withSourceMetadata(outputBuffer, parts);
  if (format === "png") {
    pipeline = pipeline.png();
  } else if (format === "webp") {
    pipeline = pipeline.webp(quality ? { quality } : undefined);
  } else {
    pipeline = pipeline.jpeg(quality ? { quality } : undefined);
  }
  return { pipeline };
}

// options: { quality, exifPath } (readSourceParts); `parts`: what readSourceParts gave for
// this source already, where many files are written from it (the split's panels).
// `unique`: never over a file, under the first free name (atomicReplace's writeNew), in
// a folder that is there already unless `create`; `replace`: the files the user chose to
// write over (Replace, exportSet.js), in the folder `replaceIn` (its real path): one of
// those is written over, not through a link (writeOver), any other path as `unique`;
// `create`: make the folder first (mkdir -p), as an export without a preset always did
// (a preset's is prepare-export-directory's, and one that is missing is a drive not
// there); none of them: the path a save panel gave, written as it is.
// Resolves to { path }, and `created` where an exclusive write made a new file there
// (not one written over, not a save panel's).
async function writeImageWithSourceMetadata(readSourceMetadata, targetPath, outputBuffer, sourceMetadataPath, options) {
  const parts = options?.parts
    ?? await readSourceParts(readSourceMetadata, sourceMetadataPath, { exifPath: options?.exifPath ?? null });
  const exclusive = !!(options?.unique || options?.replace);
  if (!exclusive || options?.create) await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const { bytes, pipeline } = await prepareImage(exportFormatForTarget(targetPath), outputBuffer, parts, options);
  const write = (file) => bytes ? fs.promises.writeFile(file, bytes) : pipeline.toFile(file);
  const size = { bytes: bytes?.byteLength ?? 0 };
  if (await replaces(options, targetPath)) {
    const saved = await writeOver(targetPath, write, size);
    return saved.replaced ? { path: saved.path } : { path: saved.path, created: true };
  }
  if (exclusive) {
    const saved = await writeNew(targetPath, write, size);
    return { path: saved.path, created: true };
  }
  await writeWhole(targetPath, write, size);
  return { path: targetPath };
}

// The same image as bytes, for replacing the source itself. Nothing else has
// the source's metadata then, so a source that can't be read is an error and
// not a photo without its EXIF. `ofAnotherFile`: another file is replaced, and what
// is written is what writeImageWithSourceMetadata writes, `exifPath` and all.
async function encodeImageWithSourceMetadata(readSourceMetadata, targetPath, outputBuffer, sourceMetadataPath, options) {
  const { ofAnotherFile = false, exifPath = null } = options ?? {};
  const parts = await readSourceParts(readSourceMetadata, sourceMetadataPath, { strict: !ofAnotherFile, exifPath });
  const { bytes, pipeline } = await prepareImage(exportFormatForTarget(targetPath), outputBuffer, parts, options);
  return bytes || pipeline.toBuffer();
}

// readSourceMetadata(path) → Promise<structured fields | null>: the sidecar's
// read-image-metadata (main.js binds it to sidecarCommands). readSourceParts: the
// metadata a write takes, read once for the many files cut from one source (review
// 2026-11-28, B6), and handed to each as `parts`.
function createImageMetadataWriter({ readSourceMetadata }) {
  return {
    writeImageWithSourceMetadata: (targetPath, outputBuffer, sourceMetadataPath, options) =>
      writeImageWithSourceMetadata(readSourceMetadata, targetPath, outputBuffer, sourceMetadataPath, options),
    encodeImageWithSourceMetadata: (targetPath, outputBuffer, sourceMetadataPath, options) =>
      encodeImageWithSourceMetadata(readSourceMetadata, targetPath, outputBuffer, sourceMetadataPath, options),
    readSourceParts: (sourceMetadataPath, { exifPath = null } = {}) =>
      readSourceParts(readSourceMetadata, sourceMetadataPath, { exifPath }),
  };
}

module.exports = { createImageMetadataWriter };
