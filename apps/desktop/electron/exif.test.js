const test = require("node:test");
const assert = require("node:assert/strict");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const exifr = require("exifr");

const {
  buildExifPayload, composeExif, readSourceExif, withExifBlock, withExifText, toExifRational, toExifGpsCoordinate, formatExifDateTime,
} = require("./exif");

test("toExifRational reduces to lowest terms and keeps the sign", () => {
  assert.equal(toExifRational(2.8, 1000), "14/5");          // f/2.8
  assert.equal(toExifRational(1 / 250, 1000000), "1/250");  // shutter
  assert.equal(toExifRational(0, 1000), "0/1");
  assert.equal(toExifRational(-1.5, 1000), "-3/2");
  assert.equal(toExifRational("not a number"), null);
});

test("toExifGpsCoordinate yields degrees/minutes/seconds with a rational seconds term", () => {
  // 40.7128° → 40° 42' 46.08"
  assert.equal(toExifGpsCoordinate(40.7128), "40/1 42/1 1152/25");
  assert.equal(toExifGpsCoordinate(-74.0060), "74/1 0/1 108/5"); // sign lives in the Ref, not here
  assert.equal(toExifGpsCoordinate(""), null);
  assert.equal(toExifGpsCoordinate(null), null);
});

test("a capture time is written back as the camera's clock showed it, wherever the viewer is", () => {
  // Capture times are stored without an offset (the camera's clock). Read as
  // local, they come back with the same digits in any time zone; the old
  // +00:00 label moved them by the viewer's offset, here 8 hours.
  const zone = process.env.TZ;
  try {
    process.env.TZ = "Asia/Shanghai";
    assert.equal(formatExifDateTime("2024-07-13T18:05:00"), "2024:07:13 18:05:00");
    process.env.TZ = "America/Los_Angeles";
    assert.equal(formatExifDateTime("2024-07-13T18:05:00"), "2024:07:13 18:05:00");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("an hour the viewer's clocks skip in spring is still the camera's", () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    assert.equal(formatExifDateTime("2026-03-08T02:30:00"), "2026:03:08 02:30:00");
    assert.equal(formatExifDateTime("2026-03-08T02:30:00.250"), "2026:03:08 02:30:00");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("formatExifDateTime uses the EXIF colon-date form and rejects junk", () => {
  assert.match(formatExifDateTime("2026-09-16T10:20:30"), /^2026:09:16 \d\d:20:30$/);
  assert.equal(formatExifDateTime("yesterday"), null);
  assert.equal(formatExifDateTime(null), null);
});

test("buildExifPayload maps sidecar metadata onto sharp's IFD layout", () => {
  const exif = buildExifPayload({
    camera_make: "Canon", camera_model: "EOS R5m2", lens_model: "RF 24-70",
    iso: 400, aperture: 2.8, shutter_speed: 0.004, focal_length: 50,
    gps_latitude: 40.7128, gps_longitude: -74.006,
  });
  assert.equal(exif.IFD0.Make, "Canon");
  assert.equal(exif.IFD0.Orientation, "1");         // pixels are already upright after export
  assert.equal(exif.IFD2.ISOSpeedRatings, "400");
  assert.equal(exif.IFD2.FNumber, "14/5");
  assert.equal(exif.IFD2.ExposureTime, "1/250");
  assert.equal(exif.IFD2.FocalLength, "50/1");
  assert.equal(exif.IFD3.GPSLatitudeRef, "N");
  assert.equal(exif.IFD3.GPSLongitudeRef, "W");
  assert.equal(exif.IFD3.GPSLongitude, "74/1 0/1 108/5");
});

test("a framed copy keeps the lens maker: LensMake is written and reads back", async () => {
  const exif = buildExifPayload({ camera_make: "SONY", camera_model: "ILCE-7M4", lens_make: "TAMRON", lens_model: "E 70-180mm F2.8 A056" });
  assert.equal(exif.IFD2.LensMake, "TAMRON");
  assert.equal(buildExifPayload({ camera_model: "X", lens_make: null }).IFD2, undefined);
  // libvips writes only the tags it knows by name: check this one survives.
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).withExif(exif).jpeg().toBuffer();
  const read = await exifr.parse(jpeg);
  assert.equal(read.LensMake, "TAMRON");
  assert.equal(read.LensModel, "E 70-180mm F2.8 A056");
});

test("buildExifPayload drops empty directories and returns null for nothing", () => {
  const exif = buildExifPayload({ camera_model: "X" });
  assert.deepEqual(Object.keys(exif), ["IFD0"]);  // no exposure data → no IFD2, no GPS → no IFD3
  assert.equal(buildExifPayload(null), null);
});

// ── The source's own block, and what it lacks ───────────────────────────────

const grey = () => sharp({ create: { width: 90, height: 50, channels: 3, background: "#888" } });

// A photo's file with EXIF of its own, an author in Chinese in it.
async function photo(exif, text = { artist: "林晓", copyright: "© 2026 林晓" }) {
  const plain = await grey().withExif(exif).jpeg().toBuffer();
  return withExifBlock(plain, withExifText((await sharp(plain).metadata()).exif, text));
}

test("composeExif: the file's own block, and only the fields it lacks", async () => {
  const source = await photo({ IFD0: { Make: "Canon", Model: "EOS R5m2" }, IFD2: { ExposureTime: "1/6400", BodySerialNumber: "0123456789" } });
  const metadata = { camera_make: "Canon", camera_model: "EOS R5m2", shutter_speed: 1 / 6400, lens_model: "a lens the maker note names", iso: 400, artist: "林晓" };
  const { block, fields, text } = await composeExif(metadata, (await sharp(source).metadata()).exif);
  assert.deepEqual(fields, { IFD2: { LensModel: "a lens the maker note names", ISOSpeedRatings: "400" } });
  assert.equal(text, null);
  const saved = await sharp(await withExifBlock(await grey().jpeg().toBuffer(), block)).withMetadata({ orientation: 1 }).withExifMerge(fields).jpeg().toBuffer();
  const read = await exifr.parse(saved);
  // The fields alone say 39/250000 for it.
  assert.equal(read.ExposureTime, 1 / 6400);
  assert.deepEqual([read.LensModel, read.ISO, read.Make], ["a lens the maker note names", 400, "Canon"]);
  for (const words of ["0123456789", "林晓\0", "© 2026 林晓\0"]) assert.ok((await sharp(saved).metadata()).exif.includes(Buffer.from(words)), words);
});

// libvips writes a ColorSpace into every block, "uncalibrated" where the source has none:
// what the sidecar read in a maker note still goes in.
test("composeExif: a tag libvips made up is one the source lacks", async () => {
  const bare = withExifText(null, { artist: "林晓" });
  const { fields } = await composeExif({ color_space: 1 }, bare);
  assert.equal(fields.IFD2.ColorSpace, "1");
});

test("composeExif without a block that can be read: every field, and the author apart from them", async (t) => {
  t.mock.method(console, "warn", () => {});
  const metadata = { camera_make: "Canon", artist: "林晓", copyright: null };
  for (const own of [null, Buffer.from("Exif\0\0 not a TIFF")]) {
    assert.deepEqual(await composeExif(metadata, own), {
      block: null, fields: buildExifPayload(metadata), text: { artist: "林晓", copyright: null },
    });
  }
  assert.equal((await composeExif({ camera_make: "Canon" }, null)).text, null);
  assert.equal(await composeExif(null, null), null);
});

test("readSourceExif: the block is enough where the sidecar can't be asked; without one it is an error", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-read-exif-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const down = async () => { throw new Error("sidecar down"); };
  const jpeg = path.join(dir, "a.jpg");
  fs.writeFileSync(jpeg, await photo({ IFD0: { Make: "Canon" } }));
  const { block } = await readSourceExif(down, jpeg);
  assert.ok(block.includes(Buffer.from("林晓\0")));
  const raw = path.join(dir, "a.dng");
  fs.writeFileSync(raw, "nothing sharp opens");
  await assert.rejects(readSourceExif(down, raw), /sidecar down/);
  assert.deepEqual((await readSourceExif(async () => ({ artist: "林晓" }), raw)).text, { artist: "林晓", copyright: undefined });
});

test("withExifBlock: a picture that is neither a JPEG nor a PNG carries it as a PNG, its pixels as they were", async () => {
  const webp = await grey().webp({ lossless: true }).toBuffer();
  const carrying = await withExifBlock(webp, withExifText(null, { artist: "林晓" }));
  const meta = await sharp(carrying).metadata();
  assert.equal(meta.format, "png");
  assert.ok(meta.exif.includes(Buffer.from("林晓\0")));
  assert.ok((await sharp(carrying).raw().toBuffer()).equals(await sharp(webp).raw().toBuffer()));
});
