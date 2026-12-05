// One photo's entry in a sample library's manifest.json: its size and the EXIF
// fields the Inspector shows, under the sidecar's image_metadata names
// (src/api/browser/files.js reads the same ones from imported files).

import exifr from "exifr";

// XMP's numbers are text, some as fractions ("1/320"). Ten digits are what
// ExifTool gives, and so what the desktop app's import stores.
function number(value) {
  if (value == null) return null;
  const [numerator, denominator = 1] = String(value).split("/").map(Number);
  const result = Number((numerator / denominator).toPrecision(10));
  return Number.isFinite(result) ? result : null;
}

// The camera's clock as written, without a zone: "2025:04:20 19:04:08" (EXIF)
// or "2025-04-20T19:04:08.20-08:00" (XMP) becomes "2025-04-20T19:04:08", the
// same in every viewer's time zone.
function captureTime(stamp) {
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(stamp || ""));
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}` : null;
}

// `exif`: what exifr.parse(file, { reviveValues: false, … }) read.
export function manifestEntry(exif, { width, height }) {
  const entry = {
    width,
    height,
    camera_make: exif.Make || null,
    camera_model: exif.Model || null,
    lens_model: exif.LensModel || null,
    aperture: number(exif.FNumber),
    shutter_speed: number(exif.ExposureTime) || null,
    iso: number(exif.ISO ?? exif.ISOSpeedRatings),
    focal_length: number(exif.FocalLength),
    capture_time: captureTime(exif.DateTimeOriginal || exif.CreateDate),
  };
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null));
}

// Where a photo was taken, to a tenth of a degree (about 11 km): the city or the
// stretch of coast, never the spot. For a public sample library's manifest, so
// its map has points. A phone without a fix writes 0, 0, which is nowhere.
export function coarsePlace(exif) {
  const latitude = Number(exif.latitude);
  const longitude = Number(exif.longitude);
  if (exif.latitude == null || exif.longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  const tenth = (value) => Math.round(value * 10) / 10 || 0; // never -0
  return { gps_latitude: tenth(latitude), gps_longitude: tenth(longitude) };
}

// `xmp: true` reads XMP too: where a PNG has its camera, and the stars of any
// photo.
export async function readExif(file, { xmp = false } = {}) {
  return (await exifr.parse(file, { reviveValues: false, xmp })) || {};
}
