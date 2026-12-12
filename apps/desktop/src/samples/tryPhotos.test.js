// The try page's sample library: the photos, the previews, the manifest and
// the tags name the same photos, and no photo carries more than it should.

import { Buffer } from "node:buffer";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import exifr from "exifr";
import { describe, expect, it, vi } from "vitest";
import VOCABULARY from "@sidecar-data/tag_vocabulary.json";

vi.mock("../api/browser/settings", () => ({ getInitialLocale: () => "zh-CN" }));

const DIR = fileURLToPath(new URL("../../web-photos", import.meta.url));
const { default: tryPhotos, TAGS } = await import("./tryPhotos");
const { sortAssets } = await import("../api/browser/query");

const onDisk = (dir) => readdirSync(dir).filter((name) => name.endsWith(".jpg")).sort();

// What a JPEG holds that is not its picture: every segment but the tables, the
// frame and the scans, in the whole file, and anything after its end. exifr
// reads neither comments nor APPn segments it does not know.
function extraSegments(bytes, { exif }) {
  const extra = [];
  let at = 2; // past SOI
  for (;;) {
    if (bytes[at] !== 0xff) return [...extra, `no marker at ${at}`];
    const marker = bytes[at + 1];
    if (marker === 0xd9) break; // EOI
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    const starts = (text) => bytes.subarray(at + 4, end).toString("latin1").startsWith(text);
    const allowed = [0xdb, 0xc0, 0xc1, 0xc2, 0xc4, 0xdd, 0xda].includes(marker) // DQT, SOF0-2, DHT, DRI, SOS
      || (marker === 0xe0 && starts("JFIF\0") && end - at === 18) // without a thumbnail
      || (marker === 0xe1 && exif && starts("Exif\0\0"));
    if (!allowed) extra.push(marker.toString(16).toUpperCase());
    at = end;
    // A scan's data runs to the next marker that is no stuffed byte or restart.
    if (marker === 0xda) {
      while (at < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at += 1;
    }
  }
  if (at + 2 !== bytes.length) extra.push(`${bytes.length - at - 2} bytes after the end`);
  return extra;
}

describe("the try page's photos", () => {
  it("has a photo, a preview, a manifest entry and tags for each", () => {
    const names = onDisk(DIR);
    expect(names).toHaveLength(57);
    expect(onDisk(path.join(DIR, "previews"))).toEqual(names);
    expect(tryPhotos().map((photo) => photo.name).sort()).toEqual(names);
    expect(Object.keys(TAGS).map((stem) => `${stem}.jpg`).sort()).toEqual(names);
    for (const photo of tryPhotos()) {
      expect(photo.url, photo.name).toBeTruthy();
      expect(photo.thumb, photo.name).toBeTruthy();
      expect(Math.max(photo.metadata.width, photo.metadata.height)).toBe(2400);
      expect(photo.metadata).not.toHaveProperty("rating");
    }
  });

  // The gallery's default order, latest added first, is the order turned
  // round: so the whole list is oldest first, a photo without a date before all.
  it("lists them in the order they were taken, so the newest comes first in the grid", () => {
    const time = (photo) => photo.metadata.capture_time || "";
    const taken = [...tryPhotos()].sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : a.name < b.name ? -1 : 1));
    expect(tryPhotos().map((photo) => photo.name)).toEqual(taken.map((photo) => photo.name));
    expect(taken.filter((photo) => !time(photo)).map((photo) => photo.name)).toEqual(["_E5A1630.jpg"]);
    for (const photo of taken.slice(1)) expect(time(photo), photo.name).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(sortAssets(tryPhotos()).map((photo) => photo.name)).toEqual(taken.map((photo) => photo.name).reverse());
  });

  it("tags them with the built-in vocabulary, in the page's language", () => {
    const english = new Set(VOCABULARY.concepts.map((concept) => concept.en));
    for (const tag of Object.values(TAGS).flat()) expect(english.has(tag), tag).toBe(true);
    const chinese = new Set(VOCABULARY.concepts.map((concept) => concept.zh));
    for (const tag of tryPhotos().flatMap((photo) => photo.tags)) expect(chinese.has(tag), tag).toBe(true);
  });

  // The map has points to show, and none closer than a tenth of a degree
  // (about 11 km): the city or the stretch of coast, never the spot. The
  // files themselves carry no place at all (the test below).
  it("places some of them, only to a tenth of a degree", () => {
    const placed = tryPhotos().filter((photo) => photo.metadata.gps_latitude != null || photo.metadata.gps_longitude != null);
    expect(placed.length).toBeGreaterThan(0);
    for (const { name, metadata } of placed) {
      for (const value of [metadata.gps_latitude, metadata.gps_longitude]) {
        expect(typeof value, name).toBe("number");
        expect(Math.abs(value * 10 - Math.round(value * 10)), name).toBeLessThan(1e-9);
      }
      expect(Math.abs(metadata.gps_latitude), name).toBeLessThanOrEqual(90);
      expect(Math.abs(metadata.gps_longitude), name).toBeLessThanOrEqual(180);
    }
  });

  // The repository and the site are public.
  it("keeps only the camera, the exposure and the time in the files", async () => {
    const allowed = new Set([
      "Make", "Model", "LensModel", "FNumber", "ExposureTime", "ISO", "FocalLength", "DateTimeOriginal",
      // What libvips writes into any EXIF.
      "Orientation", "XResolution", "YResolution", "ResolutionUnit", "YCbCrPositioning", "ExifVersion",
      "ComponentsConfiguration", "FlashpixVersion", "ColorSpace", "ExifImageWidth", "ExifImageHeight",
    ]);
    for (const name of onDisk(DIR)) {
      const bytes = readFileSync(path.join(DIR, name));
      const found = await exifr.parse(bytes, { gps: true, xmp: true, iptc: true, icc: true, makerNote: true, userComment: true, jfif: false });
      for (const key of Object.keys(found)) expect(allowed.has(key), `${name}: ${key}`).toBe(true);
      expect(extraSegments(bytes, { exif: true }), name).toEqual([]);
      const preview = readFileSync(path.join(DIR, "previews", name));
      expect(await exifr.parse(preview, { gps: true, xmp: true, iptc: true, icc: true })).toBeUndefined();
      expect(extraSegments(preview, { exif: false }), `previews/${name}`).toEqual([]);
    }
  });

  it("would notice a comment, another APPn segment or trailing bytes", () => {
    const photo = readFileSync(path.join(DIR, onDisk(DIR)[0]));
    const preview = readFileSync(path.join(DIR, "previews", onDisk(DIR)[0]));
    const segment = (marker, text) => {
      const body = Buffer.from(text, "latin1");
      return Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
    };
    const withSegment = (bytes, ...args) => Buffer.concat([bytes.subarray(0, 2), segment(...args), bytes.subarray(2)]);
    const photoExtras = (bytes) => extraSegments(bytes, { exif: true });
    expect(photoExtras(withSegment(photo, 0xfe, "a comment"))).toEqual(["FE"]);
    expect(photoExtras(withSegment(photo, 0xe1, "http://ns.adobe.com/xap/1.0/\0"))).toEqual(["E1"]);
    expect(photoExtras(withSegment(photo, 0xe0, "JFXX\0thumbnail"))).toEqual(["E0"]);
    for (let marker = 0xe2; marker <= 0xef; marker += 1) {
      expect(photoExtras(withSegment(photo, marker, "ICC_PROFILE\0"))).toEqual([marker.toString(16).toUpperCase()]);
    }
    expect(photoExtras(Buffer.concat([photo.subarray(0, -2), segment(0xfe, "late"), photo.subarray(-2)]))).toEqual(["FE"]);
    expect(photoExtras(Buffer.concat([photo, Buffer.from("more")]))).toEqual(["4 bytes after the end"]);
    expect(extraSegments(withSegment(preview, 0xe1, "Exif\0\0"), { exif: false })).toEqual(["E1"]);
  });
});
