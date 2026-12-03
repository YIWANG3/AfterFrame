#!/usr/bin/env node
// Write sample-photos/manifest.json from the sample photos themselves: each
// original's size and the EXIF fields the Inspector shows, under the
// sidecar's image_metadata names (src/api/browser/files.js reads the same
// ones from imported files). The desktop app reads only the file names; the
// web build's sample library and the site's demo read the rest.
//
//   node scripts/sample-manifest.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import exifr from "exifr";
import sharp from "sharp";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sample-photos");

const manifest = {};
for (const name of fs.readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f)).sort()) {
  const file = path.join(DIR, name);
  const { width, height } = await sharp(file).metadata();
  const exif = (await exifr.parse(file)) || {};
  // The camera's clock as written, without a zone: "2025:04:20 19:04:08"
  // becomes "2025-04-20T19:04:08", the same in every viewer's time zone.
  const raw = (await exifr.parse(file, { pick: ["DateTimeOriginal", "CreateDate"], reviveValues: false })) || {};
  const stamp = raw.DateTimeOriginal || raw.CreateDate || null;
  const capture = stamp ? stamp.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T") : null;
  const entry = {
    width,
    height,
    camera_make: exif.Make || null,
    camera_model: exif.Model || null,
    lens_model: exif.LensModel || null,
    aperture: exif.FNumber ?? null,
    // ExifTool's ten digits, what the desktop app's import stores.
    shutter_speed: exif.ExposureTime ? Number(exif.ExposureTime.toPrecision(10)) : null,
    iso: exif.ISO ?? null,
    focal_length: exif.FocalLength ?? null,
    capture_time: capture,
  };
  manifest[name] = Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null));
}
fs.writeFileSync(path.join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`sample-manifest: ${Object.keys(manifest).length} photos`);
