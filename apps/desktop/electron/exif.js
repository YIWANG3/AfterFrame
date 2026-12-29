// The EXIF a save writes. It is the source's own block where the file has one sharp
// reads (a JPEG, PNG, WebP or HEIC): carried over whole, but for what is only true of
// that file (exifBlock.js). What the block lacks, and all of it for a RAW or a TIFF, comes
// from the sidecar's structured metadata (ImageCandidate fields), turned into the
// {IFD0, IFD2, IFD3} shape sharp's withExif() expects: rationals as "n/d"
// strings, GPS as degrees/minutes/seconds triples with N/S/E/W refs.
// Extracted from main.js (review 2026-09-16 §2) so it can be unit-tested.

const sharp = require("./sharp");
const { describingExif, exifTags, withExifText, withoutGps, withPngExif } = require("./exifBlock");
const { withJpegExif } = require("./jpegSegments");

// The tag of each field buildExifPayload writes, by sharp's names for the directories.
const TAGS = {
  IFD0: { Orientation: 0x0112, Make: 0x010f, Model: 0x0110, Software: 0x0131, DateTime: 0x0132 },
  IFD2: {
    DateTimeOriginal: 0x9003, LensMake: 0xa433, LensModel: 0xa434, ISOSpeedRatings: 0x8827, FNumber: 0x829d,
    ExposureTime: 0x829a, FocalLength: 0x920a, Flash: 0x9209, WhiteBalance: 0xa403, ColorSpace: 0xa001,
  },
  IFD3: { GPSLatitudeRef: 1, GPSLatitude: 2, GPSLongitudeRef: 3, GPSLongitude: 4 },
};

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    [x, y] = [y, x % y];
  }
  return x || 1;
}

function formatExifDateTime(value) {
  if (!value) return null;
  // A time without an offset is what the camera's clock showed, in its own
  // digits. Through Date it would be this computer's time, and an hour that
  // its clocks skip in spring would come back as the next one.
  const clock = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(value);
  if (clock) return `${clock[1]}:${clock[2]}:${clock[3]} ${clock[4]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function toExifRational(value, denominator = 1000) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  const sign = numeric < 0 ? -1 : 1;
  const scaled = Math.round(Math.abs(numeric) * denominator);
  const divisor = gcd(scaled, denominator);
  return `${sign * (scaled / divisor)}/${denominator / divisor}`;
}

function hasMetadataNumber(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

function toExifGpsCoordinate(value) {
  if (!hasMetadataNumber(value)) return null;
  const numeric = Number(value);
  const absolute = Math.abs(numeric);
  const degrees = Math.floor(absolute);
  const minutesFloat = (absolute - degrees) * 60;
  const minutes = Math.floor(minutesFloat);
  const seconds = (minutesFloat - minutes) * 60;
  const secondsRational = toExifRational(seconds, 10000);
  if (!secondsRational) return null;
  return `${degrees}/1 ${minutes}/1 ${secondsRational}`;
}

function pruneEmptyExifDirectories(exif) {
  return Object.fromEntries(
    Object.entries(exif).filter(([, entries]) => entries && Object.keys(entries).length > 0),
  );
}

function buildExifPayload(metadata) {
  if (!metadata) return null;
  const dateTime = formatExifDateTime(metadata.capture_time);
  const exposureTime = metadata.shutter_speed ? toExifRational(metadata.shutter_speed, 1000000) : null;
  const aperture = metadata.aperture ? toExifRational(metadata.aperture, 1000) : null;
  const focalLength = metadata.focal_length ? toExifRational(metadata.focal_length, 1000) : null;
  const latitude = toExifGpsCoordinate(metadata.gps_latitude);
  const longitude = toExifGpsCoordinate(metadata.gps_longitude);

  const exif = pruneEmptyExifDirectories({
    IFD0: {
      Orientation: "1",
      ...(metadata.camera_make ? { Make: String(metadata.camera_make) } : {}),
      ...(metadata.camera_model ? { Model: String(metadata.camera_model) } : {}),
      ...(metadata.software ? { Software: String(metadata.software) } : {}),
      ...(dateTime ? { DateTime: dateTime } : {}),
    },
    IFD2: {
      ...(dateTime ? { DateTimeOriginal: dateTime } : {}),
      ...(metadata.lens_make ? { LensMake: String(metadata.lens_make) } : {}),
      ...(metadata.lens_model ? { LensModel: String(metadata.lens_model) } : {}),
      ...(metadata.iso != null ? { ISOSpeedRatings: String(metadata.iso) } : {}),
      ...(aperture ? { FNumber: aperture } : {}),
      ...(exposureTime ? { ExposureTime: exposureTime } : {}),
      ...(focalLength ? { FocalLength: focalLength } : {}),
      ...(metadata.flash != null ? { Flash: String(metadata.flash) } : {}),
      ...(metadata.white_balance != null ? { WhiteBalance: String(metadata.white_balance) } : {}),
      ...(metadata.color_space != null ? { ColorSpace: String(metadata.color_space) } : {}),
    },
    IFD3: {
      ...(latitude
        ? {
            GPSLatitudeRef: Number(metadata.gps_latitude) >= 0 ? "N" : "S",
            GPSLatitude: latitude,
          }
        : {}),
      ...(longitude
        ? {
            GPSLongitudeRef: Number(metadata.gps_longitude) >= 0 ? "E" : "W",
            GPSLongitude: longitude,
          }
        : {}),
    },
  });

  return Object.keys(exif).length ? exif : null;
}

// The source's block as a save can carry it, and the fields it lacks. It goes through
// libexif once, on a pixel of its own: that leaves out the bytes nothing points to any
// more, and what comes back is what libexif could read. A block it can't is none.
async function carriedBlock(own) {
  const described = describingExif(own);
  if (!described) return null;
  const pixel = await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000" } }).png().toBuffer();
  const written = await sharp(withPngExif(pixel, described)).withMetadata({ orientation: 1 }).jpeg().toBuffer();
  const block = (await sharp(written).metadata()).exif;
  if (!block) return null;
  // libvips writes a few tags of its own (a ColorSpace, for one): not the source's.
  const [before, after] = [exifTags(described), exifTags(block)];
  const lacks = (directory, name) => !before[directory].has(TAGS[directory][name]) || !after[directory].has(TAGS[directory][name]);
  return { block, lacks };
}

// A file's EXIF as a save writes it, of the sidecar's `metadata` and the file's `own`
// block (sharp's metadata().exif), either of them null:
//   block   the file's own, carried over; null without one
//   fields  { IFD0, IFD2, IFD3 } for withExifMerge: what the block lacks (a lens named
//           only in the maker note), everything where there is no block
//   text    { artist, copyright } for a file without a block (withExifText): they can't
//           be fields, sharp writes them in ASCII
// Null where there is nothing.
async function composeExif(metadata, own) {
  const fields = buildExifPayload(metadata);
  const carried = own ? await carriedBlock(own).catch((error) => {
    console.warn("[exif] the source's EXIF block can't be carried over:", error?.message || error);
    return null;
  }) : null;
  if (!carried) {
    const text = metadata?.artist || metadata?.copyright ? { artist: metadata.artist, copyright: metadata.copyright } : null;
    return fields ? { block: null, fields, text } : null;
  }
  const missing = pruneEmptyExifDirectories(Object.fromEntries(Object.entries(fields ?? {}).map(([directory, entries]) =>
    [directory, Object.fromEntries(Object.entries(entries).filter(([name]) => carried.lacks(directory, name)))])));
  return { block: carried.block, fields: missing, text: null };
}

// `image` (a picture's bytes) with `block` for its EXIF: what sharp then copies to the
// file it writes, as it copies a source's. Neither a JPEG nor a PNG: as a PNG.
async function withExifBlock(image, block) {
  return withJpegExif(image, block) ?? withPngExif(image, block)
    ?? withPngExif(await sharp(image, { limitInputPixels: false }).keepMetadata().png({ compressionLevel: 0 }).toBuffer(), block);
}

// A file's EXIF (composeExif), null for none: a save cut from a picture of another file
// (a RAW's rendition, a HEIC's render) keeps that file's. The sidecar reads what sharp
// cannot (a RAW). Where it can't be asked, the block alone will do.
// readImageMetadata(path) → the sidecar's structured metadata (commands.readImageMetadata).
async function readSourceExif(readImageMetadata, file) {
  const [structured, picture] = await Promise.allSettled([
    Promise.resolve().then(() => readImageMetadata(file)),
    sharp(file, { limitInputPixels: false }).metadata(),
  ]);
  const own = picture.value?.exif ?? null;
  if (structured.status === "rejected" && !own) throw structured.reason;
  return await composeExif(structured.value ?? null, own);
}

// `exif` (composeExif's; null: what `file`, the pixels' file, has itself) with `gps`
// ({ latitude, longitude }, where the user put the photo) for its position.
async function withPosition(exif, gps, file) {
  const own = exif?.block ?? (await sharp(file, { limitInputPixels: false }).metadata()).exif ?? null;
  const { IFD3 } = buildExifPayload({ gps_latitude: gps.latitude, gps_longitude: gps.longitude });
  const placed = { block: null, text: null, ...exif, fields: { ...exif?.fields, IFD3 } };
  if (!exifTags(own).IFD3.size) return placed;
  return { ...placed, block: withExifText(withoutGps(own), placed.text), text: null };
}

// An XMP packet without the position it says too, or null where it says none.
function xmpWithoutGps(xmp) {
  const packet = xmp ? xmp.toString("utf8") : "";
  const cleaned = packet
    .replace(/\s+exif:GPS\w+\s*=\s*(?:"[^"]*"|'[^']*')/g, "")
    .replace(/<exif:(GPS\w+)\b[^>]*?(?:\/>|>[\s\S]*?<\/exif:\1>)/g, "");
  return cleaned === packet ? null : cleaned;
}

module.exports = {
  buildExifPayload,
  composeExif,
  readSourceExif,
  withPosition,
  xmpWithoutGps,
  withExifBlock,
  withExifText,
  formatExifDateTime,
  toExifRational,
  toExifGpsCoordinate,
};
