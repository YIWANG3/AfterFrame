// The try page's sample library: the photos, the previews, the manifest and
// the tags name the same photos, and no photo carries more than it should.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import exifr from "exifr";
import { describe, expect, it, vi } from "vitest";
import VOCABULARY from "@sidecar-data/tag_vocabulary.json";

vi.mock("../api/browser/settings", () => ({ getInitialLocale: () => "zh-CN" }));

const DIR = fileURLToPath(new URL("../../web-photos", import.meta.url));
const { default: tryPhotos, TAGS } = await import("./tryPhotos");

const onDisk = (dir) => readdirSync(dir).filter((name) => name.endsWith(".jpg")).sort();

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

  it("tags them with the built-in vocabulary, in the page's language", () => {
    const english = new Set(VOCABULARY.concepts.map((concept) => concept.en));
    for (const tag of Object.values(TAGS).flat()) expect(english.has(tag), tag).toBe(true);
    const chinese = new Set(VOCABULARY.concepts.map((concept) => concept.zh));
    for (const tag of tryPhotos().flatMap((photo) => photo.tags)) expect(chinese.has(tag), tag).toBe(true);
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
      expect(await exifr.parse(readFileSync(path.join(DIR, "previews", name)), { gps: true, xmp: true, iptc: true, icc: true })).toBeUndefined();
    }
  });
});
