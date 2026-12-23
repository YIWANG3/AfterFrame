const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const exifr = require("exifr");

const { createImageMetadataWriter } = require("./imageMetadata");
const { buildExifPayload, withExifBlock, withExifText } = require("./exif");
const { openExif } = require("./exifBlock");
const { MARKER, readJpegHeader } = require("./jpegSegments");

const XMP = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
  + '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/>'
  + '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

const SOURCE_FIELDS = { camera_make: "TestMake", camera_model: "TestCam X1", iso: 200, aperture: 2.8 };

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-image-metadata-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function editedPixels() {
  return sharp({ create: { width: 8, height: 6, channels: 3, background: "#808080" } }).png().toBuffer();
}

async function sourceWithXmp(dir) {
  const sourcePath = path.join(dir, "source.jpg");
  await sharp({ create: { width: 8, height: 6, channels: 3, background: "#404040" } })
    .withXmp(XMP).jpeg().toFile(sourcePath);
  return sourcePath;
}

test("an edited export carries the source's EXIF (from the sidecar) and XMP", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const asked = [];
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({
    readSourceMetadata: async (p) => { asked.push(p); return SOURCE_FIELDS; },
  });

  const target = path.join(dir, "out", "edited.jpg");
  await writeImageWithSourceMetadata(target, await editedPixels(), sourcePath);

  assert.deepEqual(asked, [sourcePath]);
  const exif = await exifr.parse(target);
  assert.equal(exif.Make, "TestMake");
  assert.equal(exif.Model, "TestCam X1");
  assert.equal(exif.ISO, 200);
  assert.equal(exif.FNumber, 2.8);
  const { xmp } = await sharp(target).metadata();
  assert.match(xmp.toString("utf8"), /xmp:Rating="4"/);
});

const AUTHOR = { artist: "林晓", copyright: "© 2026 林晓" };

// A photo as a camera and its owner leave it: turned, a thumbnail's worth of fields the
// sidecar does not read, an author in Chinese.
async function photographed(file, format = "jpeg") {
  const exif = {
    IFD0: { Make: "TestMake", ImageDescription: "Street", ImageWidth: "6000", ImageLength: "4000" },
    IFD2: { BodySerialNumber: "0123456789", OffsetTimeOriginal: "-05:00", SubSecTimeOriginal: "123", ExposureBiasValue: "-2/3", MeteringMode: "5", FocalLengthIn35mmFilm: "35" },
  };
  const plain = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#404040" } })
    .withMetadata({ orientation: 6 }).withExifMerge(exif).withXmp(XMP).jpeg().toBuffer();
  const signed = await withExifBlock(plain, withExifText((await sharp(plain).metadata()).exif, AUTHOR));
  await sharp(signed).keepMetadata()[format]().toFile(file);
}

// What the file at `file` (or its bytes) has of it: the words in its EXIF, and what a
// viewer goes by.
async function expectPhotographed(file, name) {
  const { exif, orientation, width, height } = await sharp(Buffer.isBuffer(file) ? file : fs.readFileSync(file)).metadata();
  for (const words of ["TestMake", "Street", "0123456789", "-05:00", "123", `${AUTHOR.artist}\0`, `${AUTHOR.copyright}\0`]) {
    assert.ok(exif.includes(Buffer.from(words)), `${name}: ${words}`);
  }
  assert.equal(orientation, 1, name);
  // The TIFF by itself: exifr reads no PNG's or WebP's chunk.
  const read = await exifr.parse(openExif(exif).tiff, { translateValues: false });
  assert.deepEqual([read.ExposureCompensation, read.MeteringMode, read.FocalLengthIn35mmFormat], [-2 / 3, 5, 35], name);
  assert.deepEqual([read.ExifImageWidth, read.ExifImageHeight, read.ImageWidth, read.ImageHeight], [width, height, undefined, undefined], name);
}

// The author was lost with every text and frame: only the fields the sidecar reads were written.
test("a save and an overwrite keep the author, the copyright and the fields the sidecar does not read", async (t) => {
  const dir = tempDir(t);
  const { writeImageWithSourceMetadata, encodeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  const canvas = await canvasJpeg();
  for (const from of ["jpeg", "png", "webp"]) {
    const source = path.join(dir, `source.${from}`);
    await photographed(source, from);
    for (const [to, render] of [["jpg", canvas], ["jpg", await editedPixels()], ["png", await editedPixels()], ["webp", await editedPixels()]]) {
      const target = path.join(dir, `${from}.${to}`);
      await writeImageWithSourceMetadata(target, render, source, { quality: 92 });
      await expectPhotographed(target, `${from} → ${to}`);
      await expectPhotographed(await encodeImageWithSourceMetadata(target, render, source, { quality: 92 }), `${from} overwritten as ${to}`);
    }
    // Still the renderer's own pixels: the metadata is spliced in front of them.
    await writeImageWithSourceMetadata(path.join(dir, "spliced.jpg"), canvas, source, { quality: 92 });
    assert.ok(pixelData(fs.readFileSync(path.join(dir, "spliced.jpg"))).equals(pixelData(canvas)), from);
  }
});

test("a RAW's author, which only the sidecar reads, keeps its letters", async (t) => {
  const dir = tempDir(t);
  const rendition = await sourceWithXmp(dir);
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => ({ ...SOURCE_FIELDS, ...AUTHOR }) });
  for (const to of ["jpg", "png", "webp"]) {
    const target = path.join(dir, `raw.${to}`);
    await writeImageWithSourceMetadata(target, await editedPixels(), rendition, { exifPath: path.join(dir, "IMG_0001.dng") });
    const { exif } = await sharp(fs.readFileSync(target)).metadata();
    for (const words of ["TestCam X1", `${AUTHOR.artist}\0`, `${AUTHOR.copyright}\0`]) assert.ok(exif.includes(Buffer.from(words)), `${to}: ${words}`);
  }
});

test("EXIF survives a source sharp cannot open (most RAW)", async (t) => {
  t.mock.method(console, "warn", () => {});
  const dir = tempDir(t);
  const sourcePath = path.join(dir, "IMG_0001.CR3");
  fs.writeFileSync(sourcePath, Buffer.from("not an image sharp can decode"));
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({
    readSourceMetadata: async () => SOURCE_FIELDS,
  });

  const target = path.join(dir, "edited.jpg");
  await writeImageWithSourceMetadata(target, await editedPixels(), sourcePath);

  assert.equal((await exifr.parse(target)).Make, "TestMake");
});

test("XMP survives a failed sidecar read, rejected or thrown", async (t) => {
  t.mock.method(console, "warn", () => {});
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const failures = [
    async () => { throw new Error("resident sidecar stopped"); },
    () => { throw new Error("No catalog is open"); },
  ];
  for (const [i, readSourceMetadata] of failures.entries()) {
    const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata });
    const target = path.join(dir, `edited-${i}.jpg`);
    await writeImageWithSourceMetadata(target, await editedPixels(), sourcePath);
    const { xmp } = await sharp(target).metadata();
    assert.match(xmp.toString("utf8"), /xmp:Rating="4"/);
  }
});

test("an overwrite's bytes are the file a save would write", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const writer = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  const canvasJpeg = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#808080" } }).jpeg().toBuffer();
  for (const [name, render] of [["a.jpg", canvasJpeg], ["b.png", await editedPixels()], ["c.webp", await editedPixels()]]) {
    const target = path.join(dir, name);
    await writer.writeImageWithSourceMetadata(target, render, sourcePath, { quality: 92 });
    const bytes = await writer.encodeImageWithSourceMetadata(target, render, sourcePath, { quality: 92 });
    assert.ok(bytes.equals(fs.readFileSync(target)), name);
  }
});

test("an overwrite gives up when the old file's metadata can't be read", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const down = createImageMetadataWriter({ readSourceMetadata: () => { throw new Error("No catalog is open"); } });
  await assert.rejects(down.encodeImageWithSourceMetadata("a.jpg", await editedPixels(), sourcePath), /No catalog is open/);

  const up = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  await assert.rejects(up.encodeImageWithSourceMetadata("a.jpg", await editedPixels(), path.join(dir, "gone.jpg")), /missing/);
});

// A RAW's edit (edit_asset, apply_frame, the editor's Save As of a RAW) is drawn from a
// picture of the RAW and written with the RAW's EXIF. A DNG is a TIFF sharp opens: its
// XMP holds Camera Raw's develop settings and crop, and an orientation the pixels no
// longer have, which another program would apply again to the result.
test("with an EXIF file of its own: that file's EXIF, the pixels' file's XMP", async (t) => {
  const dir = tempDir(t);
  const dng = path.join(dir, "IMG_0001.dng");
  const developed = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/"'
    + ' crs:Exposure2012="+1.50" crs:HasCrop="True" crs:CropLeft="0.25" tiff:Orientation="6"/></rdf:RDF></x:xmpmeta>';
  await sharp({ create: { width: 8, height: 6, channels: 3, background: "#808080" } }).withXmp(developed).tiff().toFile(dng);
  const rendition = await sourceWithXmp(dir);
  const asked = [];
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({
    readSourceMetadata: async (p) => { asked.push(p); return SOURCE_FIELDS; },
  });

  const target = path.join(dir, "IMG_0001_edit.jpg");
  await writeImageWithSourceMetadata(target, await editedPixels(), rendition, { quality: 92, exifPath: dng });
  assert.deepEqual(asked, [dng]);
  assert.equal((await exifr.parse(target)).Make, "TestMake");
  const xmp = (await sharp(target).metadata()).xmp.toString("utf8");
  assert.doesNotMatch(xmp, /crs:|tiff:Orientation/);
  assert.match(xmp, /xmp:Rating="4"/);

  // No pixels' file to take an XMP from: the EXIF all the same, and no XMP.
  const bare = path.join(dir, "bare.jpg");
  await writeImageWithSourceMetadata(bare, await editedPixels(), null, { exifPath: dng });
  assert.equal((await exifr.parse(bare)).Make, "TestMake");
  assert.equal((await sharp(bare).metadata()).xmp, undefined);
});

// The split's panels (saveFile.js cutSlices): the source's EXIF and XMP read once, and
// handed to the write of each panel, which then reads nothing.
test("read once, the source's parts are written to each file without reading the source again", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const dng = path.join(dir, "IMG_0001.dng");
  const asked = [];
  const { writeImageWithSourceMetadata, readSourceParts } = createImageMetadataWriter({
    readSourceMetadata: async (p) => { asked.push(p); return SOURCE_FIELDS; },
  });
  const parts = await readSourceParts(sourcePath, { exifPath: dng });
  assert.deepEqual(asked, [dng]);
  assert.match(parts.xmp, /xmp:Rating="4"/);
  fs.rmSync(sourcePath);
  for (const name of ["a.jpg", "b.png"]) {
    const target = path.join(dir, name);
    await writeImageWithSourceMetadata(target, await editedPixels(), sourcePath, { quality: 92, parts });
    assert.equal((await exifr.parse(target)).Make, "TestMake", name);
    assert.match((await sharp(target).metadata()).xmp.toString("utf8"), /xmp:Rating="4"/, name);
  }
  assert.deepEqual(asked, [dng]);
  // Of no file: nothing.
  assert.deepEqual(await readSourceParts(null), { exif: null, xmp: null });
});

test("no source path: nothing is read, the pixels are still written", async (t) => {
  const dir = tempDir(t);
  let called = false;
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({
    readSourceMetadata: async () => { called = true; return SOURCE_FIELDS; },
  });

  const target = path.join(dir, "edited.png");
  const result = await writeImageWithSourceMetadata(target, await editedPixels(), null);

  assert.equal(called, false);
  assert.equal(result.path, target);
  assert.equal((await sharp(target).metadata()).format, "png");
});

// A collage renders to a lossless PNG and leaves the one encode to this save:
// a .png target keeps every pixel, a .jpg is a single pass at the quality asked
// for. It used to arrive as a 0.92 JPEG, so both were a JPEG of a JPEG.
test("a lossless render is encoded once: exact pixels as PNG, one JPEG pass at the given quality", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  // Noise: any lossy step anywhere changes it.
  const raw = { width: 64, height: 48, channels: 3 };
  const pixels = Buffer.from(Array.from({ length: 64 * 48 * 3 }, (_, i) => (i * 7919) % 251));
  const render = await sharp(pixels, { raw }).png().toBuffer();
  const decode = async (input) => (await sharp(input).raw().toBuffer({ resolveWithObject: true })).data;

  const png = path.join(dir, "collage.png");
  await writeImageWithSourceMetadata(png, render, sourcePath, { quality: 92 });
  assert.equal((await sharp(png).metadata()).format, "png");
  assert.ok((await decode(png)).equals(pixels), "a PNG save changed the pixels");

  const jpg = path.join(dir, "collage.jpg");
  await writeImageWithSourceMetadata(jpg, render, sourcePath, { quality: 92 });
  const oncePass = await sharp(render).jpeg({ quality: 92 }).toBuffer();
  assert.ok((await decode(jpg)).equals(await decode(oncePass)), "not a single JPEG pass at quality 92");
  assert.equal((await exifr.parse(jpg)).Make, "TestMake");
});

// The editor's canvas save hands a WebP target over as a PNG (R2 C5): one lossy pass, here,
// at the quality it asks for.
test("a lossless render for a WebP target is encoded once, at the quality given", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  const raw = { width: 64, height: 48, channels: 3 };
  const pixels = Buffer.from(Array.from({ length: 64 * 48 * 3 }, (_, i) => (i * 7919) % 251));
  const render = await sharp(pixels, { raw }).png().toBuffer();
  const decode = async (input) => (await sharp(input).raw().toBuffer({ resolveWithObject: true })).data;

  const at = {};
  for (const quality of [40, 92]) {
    const file = path.join(dir, `edited-${quality}.webp`);
    await writeImageWithSourceMetadata(file, render, sourcePath, { quality });
    assert.equal((await sharp(file).metadata()).format, "webp");
    at[quality] = await decode(file);
    const oncePass = await sharp(render).webp({ quality }).toBuffer();
    assert.ok(at[quality].equals(await decode(oncePass)), `not a single WebP pass at quality ${quality}`);
  }
  assert.ok(!at[40].equals(at[92]), "the quality asked for is not the one written");
  assert.ok((await sharp(path.join(dir, "edited-92.webp")).metadata()).exif.toString("latin1").includes("TestMake"));
});

// ── A canvas JPEG for a JPEG target: spliced, not re-encoded ────────────────

const FULL_FIELDS = {
  ...SOURCE_FIELDS,
  camera_model: "TestCam X1 Mark II",
  lens_model: "50mm F1.8",
  capture_time: "2026-11-01T10:20:30",
  gps_latitude: 40.7484,
  gps_longitude: -73.9857,
};

function noise(width, height) {
  return Buffer.from(Array.from({ length: width * height * 3 }, (_, i) => (i * 7919 + (i >> 5) * 31) % 251));
}

// What the editor's canvas hands over for a JPEG target. Chrome writes a JFIF
// header (1:1 and no units, unless `jfif` says otherwise) and its sRGB profile
// in front of the pixels; sharp writes no JFIF, so one is put in.
async function canvasJpeg({ width = 64, height = 48, icc = "srgb", jfif = [0, 1, 1], extra = (p) => p } = {}) {
  let pipeline = sharp(noise(width, height), { raw: { width, height, channels: 3 } });
  if (icc) pipeline = pipeline.withIccProfile(icc);
  const jpeg = await extra(pipeline).jpeg({ quality: 92 }).toBuffer();
  const [units, x, y] = jfif;
  const app0 = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, units, x >> 8, x & 255, y >> 8, y & 255, 0, 0]);
  return Buffer.concat([jpeg.subarray(0, 2), app0, jpeg.subarray(2)]);
}

// The save as it was before the splice, and still is for everything else.
function reencodeAsBefore(input, { exif, xmp }, format = "jpeg") {
  let pipeline = sharp(input).withMetadata({ orientation: 1 });
  if (exif) pipeline = pipeline.withExif(exif);
  if (xmp) pipeline = pipeline.withXmp(xmp);
  // A PNG has no quality: given one, sharp would quantise it to a palette.
  return pipeline[format](format === "png" ? undefined : { quality: 92 }).toBuffer();
}

const isApp = (marker) => marker >= MARKER.APP0 && marker <= MARKER.APP15;
const appSegments = (jpeg) => readJpegHeader(jpeg).segments.filter((s) => isApp(s.marker)).map((s) => s.bytes.toString("hex"));
// Everything but the APPn segments: the tables, the frame header and the scan.
function pixelData(jpeg) {
  const header = readJpegHeader(jpeg);
  return Buffer.concat([...header.segments.filter((s) => !isApp(s.marker)).map((s) => s.bytes), jpeg.subarray(header.scanStart)]);
}
const decode = async (input) => (await sharp(input).raw().toBuffer({ resolveWithObject: true })).data;

test("a canvas JPEG keeps its pixels; its metadata segments are byte for byte the re-encode's", async (t) => {
  const dir = tempDir(t);
  t.mock.method(console, "warn", () => {});
  const withXmp = await sourceWithXmp(dir);
  const withoutXmp = path.join(dir, "plain-source.jpg");
  await sharp({ create: { width: 8, height: 6, channels: 3, background: "#404040" } }).jpeg().toFile(withoutXmp);
  const cases = [
    { name: "EXIF with GPS, and XMP", source: withXmp, read: async () => FULL_FIELDS, exif: buildExifPayload(FULL_FIELDS), xmp: XMP },
    { name: "EXIF, no XMP", source: withoutXmp, read: async () => SOURCE_FIELDS, exif: buildExifPayload(SOURCE_FIELDS), xmp: null },
    { name: "sidecar failed: XMP only", source: withXmp, read: async () => { throw new Error("stopped"); }, exif: null, xmp: XMP },
    { name: "no source: Orientation only", source: null, read: async () => FULL_FIELDS, exif: null, xmp: null },
    { name: "a 300 dpi JFIF", source: withXmp, read: async () => FULL_FIELDS, exif: buildExifPayload(FULL_FIELDS), xmp: XMP, jfif: [1, 300, 300] },
    { name: "no ICC profile", source: withXmp, read: async () => FULL_FIELDS, exif: buildExifPayload(FULL_FIELDS), xmp: XMP, icc: null },
  ];
  for (const [i, c] of cases.entries()) {
    const input = await canvasJpeg({ width: 70 + i, height: 50, jfif: c.jfif, icc: c.icc === undefined ? "srgb" : c.icc });
    const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: c.read });
    const target = path.join(dir, `canvas-${i}.jpg`);
    await writeImageWithSourceMetadata(target, input, c.source, { quality: 92 });
    const saved = fs.readFileSync(target);

    assert.ok(pixelData(saved).equals(pixelData(input)), `${c.name}: the pixels were re-encoded`);
    assert.ok((await decode(saved)).equals(await decode(input)), c.name);
    const before = await reencodeAsBefore(input, c);
    assert.deepEqual(appSegments(saved), appSegments(before), `${c.name}: metadata differs from the re-encode's`);
    const exif = await exifr.parse(saved, { translateValues: false });
    assert.equal(exif.Orientation, 1, c.name);
    assert.equal(exif.ExifImageWidth, 70 + i, c.name);
    assert.equal(exif.ExifImageHeight, 50, c.name);
    assert.ok((await sharp(saved).metadata()).icc, `${c.name}: no ICC profile`);
  }
  const full = await exifr.parse(path.join(dir, "canvas-0.jpg"));
  assert.equal(full.Model, "TestCam X1 Mark II");
  assert.equal(full.LensModel, "50mm F1.8");
  assert.ok(Math.abs(full.latitude - 40.7484) < 1e-4);
  assert.match((await sharp(fs.readFileSync(path.join(dir, "canvas-0.jpg"))).metadata()).xmp.toString("utf8"), /xmp:Rating="4"/);
});

test("anything but a plain sRGB canvas JPEG for a JPEG target is re-encoded as before", async (t) => {
  const dir = tempDir(t);
  const sourcePath = await sourceWithXmp(dir);
  const parts = { exif: buildExifPayload(SOURCE_FIELDS), xmp: XMP };
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => SOURCE_FIELDS });
  const jpegCases = {
    "its own EXIF": await canvasJpeg({ extra: (p) => p.withExif({ IFD0: { Make: "Renderer" } }) }),
    "its own XMP": await canvasJpeg({ extra: (p) => p.withXmp(XMP) }),
    "a Display P3 profile": await canvasJpeg({ icc: "p3" }),
    "CMYK": await canvasJpeg({ icc: null, extra: (p) => p.toColourspace("cmyk") }),
    "a JFIF density in dots per cm": await canvasJpeg({ jfif: [2, 118, 118] }),
  };
  for (const [name, input] of Object.entries(jpegCases)) {
    const target = path.join(dir, `${name}.jpg`);
    await writeImageWithSourceMetadata(target, input, sourcePath, { quality: 92 });
    assert.ok(fs.readFileSync(target).equals(await reencodeAsBefore(input, parts)), `${name}: not the re-encode`);
  }
  const canvas = await canvasJpeg();
  for (const format of ["png", "webp"]) {
    const target = path.join(dir, `canvas.${format}`);
    await writeImageWithSourceMetadata(target, canvas, sourcePath, { quality: 92 });
    // From a buffer: on Windows, sharp holding a WebP file open stops the cleanup deleting it.
    assert.equal((await sharp(fs.readFileSync(target)).metadata()).format, format);
    assert.ok(fs.readFileSync(target).equals(await reencodeAsBefore(canvas, parts, format)), `${format}: not the re-encode`);
  }
});

// Split's and a batch collage's Replace: the files the dialog counted written over, never
// through a link, and no other; `unique` (no clash, Keep Both) never over a file.
test("replace writes over the files it counted, not through a link; any other name, and unique, never over one", { skip: process.platform === "win32" && "links need privileges on Windows" }, async (t) => {
  const dir = tempDir(t);
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => null });
  const magenta = (file) => sharp({ create: { width: 3, height: 2, channels: 3, background: "#ff00ff" } }).png().toFile(file);
  const target = path.join(dir, "pano_split_01.png");
  const later = path.join(dir, "pano_split_03.png");
  await magenta(target);
  // The folder's real path as export-set-targets gives it (fs.promises.realpath): not
  // fs.realpathSync's, which keeps an 8.3 name on Windows and a turned case on a Mac.
  const replace = { replace: [target, path.join(dir, "pano_split_02.png")], replaceIn: await fs.promises.realpath(dir) };
  assert.deepEqual(await writeImageWithSourceMetadata(target, await editedPixels(), null, replace), { path: target });
  assert.equal((await sharp(target).metadata()).width, 8);
  // A file at a name the dialog did not count (it came while the dialog was open) stays.
  await magenta(later);
  assert.deepEqual(await writeImageWithSourceMetadata(later, await editedPixels(), null, replace), {
    path: path.join(dir, "pano_split_03 2.png"), created: true,
  });
  assert.equal((await sharp(later).metadata()).width, 3);

  const outside = path.join(dir, "victim.png");
  fs.copyFileSync(later, outside);
  const link = path.join(dir, "pano_split_02.png");
  fs.symlinkSync(outside, link);
  await assert.rejects(writeImageWithSourceMetadata(link, await editedPixels(), null, replace), { code: "ELINK" });
  assert.ok(fs.lstatSync(link).isSymbolicLink());

  const unique = await writeImageWithSourceMetadata(target, await editedPixels(), null, { unique: true });
  assert.equal(unique.path, path.join(dir, "pano_split_01 2.png"));
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    "pano_split_01 2.png", "pano_split_01.png", "pano_split_02.png", "pano_split_03 2.png", "pano_split_03.png", "victim.png",
  ]);
});

// An export without a preset makes its folder, as it always did; a preset's is there
// (prepare-export-directory), or is a drive that is not, and is not made.
test("create makes the folder of an exclusive write; without it a missing folder is an error", async (t) => {
  const dir = tempDir(t);
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => null });
  const deep = path.join(dir, "out", "pano_split", "pano_split_01.png");
  await assert.rejects(writeImageWithSourceMetadata(deep, await editedPixels(), null, { unique: true }), /ENOENT|No such file/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(await writeImageWithSourceMetadata(deep, await editedPixels(), null, { unique: true, create: true }), { path: deep, created: true });
  const other = path.join(dir, "kept", "pano_split_01.png");
  assert.deepEqual(await writeImageWithSourceMetadata(other, await editedPixels(), null, { replace: [], create: true }), { path: other, created: true });
});

// The set's folder made a link to another while the dialog was open (#615's escape a
// step later): Replace's file of that name there is someone else's, and stays.
test("replace into a set folder that became a link after the look writes over nothing there", { skip: process.platform === "win32" && "links need privileges on Windows" }, async (t) => {
  const dir = fs.realpathSync(tempDir(t));
  const { exportSetTargets } = require("./exportSet");
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => null });
  const magenta = (file) => sharp({ create: { width: 3, height: 2, channels: 3, background: "#ff00ff" } }).png().toFile(file);
  const home = path.join(dir, "pano_split");
  fs.mkdirSync(home);
  await magenta(path.join(home, "pano_split_01.png"));
  const found = await exportSetTargets({ dir, folder: "pano_split", names: ["pano_split_01.png", "pano_split_02.png"] });
  assert.deepEqual(found.unreplaceable, []);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  await magenta(path.join(elsewhere, "pano_split_01.png"));
  fs.renameSync(home, path.join(dir, "moved"));
  fs.symlinkSync(elsewhere, home);
  const options = { replace: found.existing, replaceIn: found.home, create: true };
  const saved = await writeImageWithSourceMetadata(found.paths[0], await editedPixels(), null, options);
  assert.deepEqual(saved, { path: path.join(home, "pano_split_01 2.png"), created: true });
  assert.equal((await sharp(path.join(elsewhere, "pano_split_01.png")).metadata()).width, 3);
  assert.equal((await sharp(path.join(dir, "moved", "pano_split_01.png")).metadata()).width, 3);
});
