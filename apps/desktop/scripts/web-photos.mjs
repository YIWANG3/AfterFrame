#!/usr/bin/env node
// Make web-photos/, the try page's sample library, from a folder of finished
// photos (symlinks are fine): each at 2400 px with a 512 px preview, and
// manifest.json, in the order they were taken. Replaces what is there.
//
//   node scripts/web-photos.mjs <folder>
//
// The repository and the site are public, so a photo keeps its pixels (as
// sRGB) and the handful of EXIF fields below, and nothing else: no GPS, serial
// numbers, owner, place names or software. File names are the camera's own,
// without Lightroom's "-Enhanced-NR" and an export's "00054 " numbering.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { manifestEntry, readExif } from "./lib/photo-metadata.mjs";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web-photos");
const EDGE = 2400;
const PREVIEW_EDGE = 512;

const source = process.argv[2];
if (!source) {
  console.error("usage: node scripts/web-photos.mjs <folder>");
  process.exit(1);
}

function safeStem(file) {
  return path.parse(file).name
    .replace(/^\d{5} /, "")
    .replace(/-Enhanced-NR/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-");
}

const rational = (value) => {
  if (Number.isInteger(value)) return `${value}/1`;
  if (value < 1 && Math.abs(1 / value - Math.round(1 / value)) < 1e-4) return `1/${Math.round(1 / value)}`;
  return `${Math.round(value * 1000)}/1000`;
};

// The fields of a manifest entry as EXIF, so an imported or exported copy of a
// sample shows what the sample does.
function exifFields(entry) {
  const set = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
  return {
    IFD0: set({ Make: entry.camera_make, Model: entry.camera_model }),
    IFD2: set({
      LensModel: entry.lens_model,
      FNumber: entry.aperture && rational(entry.aperture),
      ExposureTime: entry.shutter_speed && rational(entry.shutter_speed),
      ISOSpeedRatings: entry.iso && String(entry.iso),
      FocalLength: entry.focal_length && rational(entry.focal_length),
      ColorSpace: "1", // sRGB
      DateTimeOriginal: entry.capture_time?.replace(/-/g, ":").replace("T", " "),
    }),
  };
}

const photos = [];
for (const name of fs.readdirSync(source).filter((f) => /\.(jpe?g|png|tiff?)$/i.test(f) && !f.startsWith("."))) {
  const file = path.join(source, name);
  const exif = await readExif(file, { xmp: true });
  const { data, info } = await sharp(file).rotate()
    .resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true, kernel: "lanczos3" })
    .removeAlpha().toColorspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const entry = manifestEntry(exif, info);
  if (Number(exif.Rating) > 0) entry.rating = Number(exif.Rating);
  photos.push({ name: `${safeStem(name)}.jpg`, entry, data, info });
}
if (!photos.length) {
  console.error(`web-photos: no photos in ${source}`);
  process.exit(1);
}
const names = photos.map((photo) => photo.name.toLowerCase());
const twice = names.filter((name, i) => names.indexOf(name) !== i);
if (twice.length) {
  console.error(`web-photos: two photos named ${twice.join(", ")}`);
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "previews"), { recursive: true });
// Oldest first: the gallery's default order, latest added first, shows the
// newest photo at the top. A photo without a date is the oldest.
photos.sort((a, b) => (a.entry.capture_time || "").localeCompare(b.entry.capture_time || "") || a.name.localeCompare(b.name));
const raw = ({ data, info }) => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
for (const photo of photos) {
  await raw(photo).jpeg({ quality: 84, mozjpeg: true }).withExif(exifFields(photo.entry)).toFile(path.join(OUT, photo.name));
  await raw(photo).resize(PREVIEW_EDGE, PREVIEW_EDGE, { fit: "inside" }).jpeg({ quality: 78, mozjpeg: true }).toFile(path.join(OUT, "previews", photo.name));
}
const manifest = Object.fromEntries(photos.map(({ name, entry }) => [name, entry]));
fs.writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`web-photos: ${photos.length} photos`);
