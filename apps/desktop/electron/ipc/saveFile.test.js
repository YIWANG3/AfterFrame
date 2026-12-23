// EXIF orientation regression tests for the sharp "fast path" export.
//
// The editor previews a photo on a canvas fed by a browser-decoded <img>, which
// is already EXIF-oriented. processAndSave must land on the same pixels, so the
// ground truth here is sharp's own auto-orient (`.rotate()` with no argument) —
// the identical transform every viewer applies.
//
// Orientations 5 and 7 used to come out 180° off because EXIF_MAP negated the
// angle for mirrored orientations, on the assumption that sharp rotates before
// it flops. It does not: within one pipeline flip/flop always runs BEFORE
// rotate, whatever order the calls appear in.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const sharp = require("sharp");

const { register, rotatedBounds, uprightSize } = require("./saveFile");
const { withExifText } = require("../exif");
const { fingerprintOf } = require("../editRecipes");
const { affine, geometryFromLegacy, makeFrames, rasterize, sharpLattice } = require("../../shared/editGeometry.mjs");

// register() only needs ipcMain.handle to exist; we call the returned functions
// directly rather than going through IPC, and a panel export through its
// handler. A panel reaches the writer as a lossless PNG: kept by path.
const handlers = new Map();
const writtenPanels = new Map();
const { processAndSave, encodeRegion } = register({
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  dialogs: {},
  rootDir: os.tmpdir(),
  writeImageWithSourceMetadata: async (target, buffer) => { writtenPanels.set(target, buffer); },
  media: { addAllowedMediaDir: () => {} },
  strictRounding: true,
});
const processAndSavePanels = (options) => handlers.get("workspace:process-and-save-panels")({}, options);

test("only the optional child of an available export folder can be created", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-export-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prepare = handlers.get("workspace:prepare-export-directory");
  assert.equal(await prepare(null, dir, ""), dir);
  assert.equal(await prepare(null, "relative", ""), null);
  for (const child of ["..", ".", "../other", "a/b", "a\\b", "C:"]) {
    assert.equal(await prepare(null, dir, child), null);
  }
  assert.equal(await prepare(null, path.join(dir, "gone"), "Exports"), null);
  assert.equal(fs.existsSync(path.join(dir, "gone")), false);
  const sub = path.join(dir, "导出");
  assert.equal(await prepare(null, dir, "导出"), sub);
  assert.equal(await prepare(null, dir, "导出"), sub);
  assert.ok(fs.statSync(sub).isDirectory());
});

// 2x3 grayscale ramp — asymmetric on both axes, so every one of the eight
// orientations produces a distinct result.
const RAW_PIXELS = Buffer.from([1, 2, 3, 4, 5, 6]);

async function writeOriented(dir, orientation, pixels = { data: RAW_PIXELS, width: 2, height: 3 }) {
  const file = path.join(dir, `o${orientation}.jpg`);
  const buffer = await sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: 1 } })
    .withMetadata({ orientation })
    .jpeg({ quality: 100 })
    .toBuffer();
  await fs.promises.writeFile(file, buffer);
  return file;
}

async function grayGrid(source) {
  const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
  const rows = [];
  for (let y = 0; y < info.height; y += 1) {
    const row = [];
    for (let x = 0; x < info.width; x += 1) row.push(data[(y * info.width + x) * info.channels]);
    rows.push(row);
  }
  return { width: info.width, height: info.height, rows };
}

test("processAndSave matches EXIF auto-orient for every orientation", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-savefile-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const source = await writeOriented(dir, orientation);
    const savePath = path.join(dir, `out${orientation}.png`);
    await processAndSave({ sourcePath: source, savePath });

    // What every viewer shows: sharp applying the file's own EXIF orientation.
    const expected = await grayGrid(await sharp(source).rotate().png().toBuffer());
    const actual = await grayGrid(savePath);

    assert.deepEqual(
      actual,
      expected,
      `orientation ${orientation}: export does not match EXIF auto-orient`,
    );
  }
});

// The canvas preview (canvasHelpers.buildTransformedCanvas) does
// `translate → rotate → scale → drawImage` on a browser-EXIF-oriented <img>,
// so the flips apply BEFORE the quarter turns. Reproduce that with explicit,
// separate sharp pipelines — one operation each, so nothing can be reordered.
async function previewReference(source, { quarterTurns, flipX, flipY }) {
  let buffer = await sharp(source).rotate().png().toBuffer(); // EXIF auto-orient
  if (flipX || flipY) {
    let mirrored = sharp(buffer);
    if (flipX) mirrored = mirrored.flop();
    if (flipY) mirrored = mirrored.flip();
    buffer = await mirrored.png().toBuffer();
  }
  if (quarterTurns % 4 !== 0) {
    buffer = await sharp(buffer).rotate(((quarterTurns % 4) + 4) % 4 * 90).png().toBuffer();
  }
  return grayGrid(buffer);
}

test("processAndSave matches the canvas preview for every orientation × turn × flip", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-savefile-combo-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const source = await writeOriented(dir, orientation);
    for (const quarterTurns of [0, 1, 2, 3]) {
      for (const flipX of [false, true]) {
        for (const flipY of [false, true]) {
          const label = `o${orientation}_q${quarterTurns}_x${flipX ? 1 : 0}_y${flipY ? 1 : 0}`;
          const savePath = path.join(dir, `${label}.png`);
          await processAndSave({ sourcePath: source, savePath, quarterTurns, flipX, flipY });

          assert.deepEqual(
            await grayGrid(savePath),
            await previewReference(source, { quarterTurns, flipX, flipY }),
            `${label}: export does not match the canvas preview`,
          );
        }
      }
    }
  }
});

// 7x5, every pixel its own value: odd sides make every crop edge round, and
// any other region of it, or the same one mirrored, differs.
const CROP_PIXELS = { data: Buffer.from(Array.from({ length: 35 }, (_, i) => i * 7)), width: 7, height: 5 };

// Off-centre on both axes, so a crop mirrored to the wrong side shows.
const OFF_CENTRE_CROPS = [
  { x: 0, y: 0, width: 0.5, height: 1 },
  { x: 0.1, y: 0.3, width: 0.55, height: 0.4 },
  { x: 0.6, y: 0.5, width: 0.4, height: 0.5 },
  { x: 0.15, y: 0, width: 0.2, height: 0.3 },
];

// The crop rect is stated in the picture the preview shows, and cut on whole pixels as
// its plan is (sharpLattice): the size and the corner each rounded, and a box that then
// passes the edge moved back, not cut short.
function cropGrid({ width, height, rows }, crop) {
  const w = Math.max(1, Math.round(crop.width * width));
  const h = Math.max(1, Math.round(crop.height * height));
  const left = Math.min(Math.round(crop.x * width), width - w);
  const top = Math.min(Math.round(crop.y * height), height - h);
  return { width: w, height: h, rows: rows.slice(top, top + h).map((row) => row.slice(left, left + w)) };
}

// With no rotation to do, sharp extracts before it flops, so a photo whose
// only turn is a mirror (a lone Flip H, EXIF orientation 2, or any mix that
// comes to the same) had its crop cut from the un-mirrored picture: the other
// side of the photo was saved.
test("a crop cuts the region the preview shows, for every orientation × turn × flip", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-savefile-crop-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const source = await writeOriented(dir, orientation, CROP_PIXELS);
    for (const quarterTurns of [0, 1, 2, 3]) {
      for (const flipX of [false, true]) {
        for (const flipY of [false, true]) {
          const preview = await previewReference(source, { quarterTurns, flipX, flipY });
          for (const [i, crop] of OFF_CENTRE_CROPS.entries()) {
            const label = `o${orientation}_q${quarterTurns}_x${flipX ? 1 : 0}_y${flipY ? 1 : 0}_c${i}`;
            const savePath = path.join(dir, `${label}.png`);
            const result = await processAndSave({ sourcePath: source, savePath, quarterTurns, flipX, flipY, crop });
            const expected = cropGrid(preview, crop);
            assert.deepEqual(await grayGrid(savePath), expected, `${label}: the saved crop is not the one the preview shows`);
            assert.deepEqual([result.width, result.height], [expected.width, expected.height], label);
          }
        }
      }
    }
  }
});

// A split cuts its region the same way, then slices it into panels.
// Overwrite's way of cutting the same picture: the orientation tag is sharp's
// to apply and take off, and not a part of the turn.
for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
  test(`keepSource cuts what a save cuts, for every turn and flip of orientation ${orientation}`, async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-keep-source-"));
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
    const sourcePath = await writeOriented(dir, orientation, CROP_PIXELS);
    const regions = [];
    for (const quarterTurns of [0, 1, 2, 3]) {
      for (const [flipX, flipY] of [[false, false], [true, false], [false, true]]) {
        for (const crop of [undefined, OFF_CENTRE_CROPS[1]]) regions.push({ quarterTurns, flipX, flipY, crop });
      }
    }
    regions.push({ freeAngle: 5, quarterTurns: 1, flipX: true, crop: OFF_CENTRE_CROPS[1] });
    for (const region of regions) {
      const [saved, kept] = await Promise.all([false, true].map(async (keepSource) => (
        (await encodeRegion({ sourcePath, ...region, keepSource }, "png")).toBuffer())));
      assert.deepEqual(await grayGrid(kept), await grayGrid(saved), JSON.stringify(region));
      assert.equal((await sharp(kept).metadata()).orientation, 1, JSON.stringify(region));
    }
  });
}

test("a split from before R3, without a count or a region, is refused", async () => {
  const old = { sourcePath: "/photos/a.jpg", savePaths: ["/out/a_1.jpg", "/out/a_2.jpg"], region: { x: 0, y: 0, width: 1, height: 1 } };
  await assert.rejects(processAndSavePanels(old), /before R3/);
  await assert.rejects(processAndSavePanels({ ...old, region: null, count: 2 }), /before R3/);
});

test("the saved file is upright for viewers too: no leftover orientation tag", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-tag-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  for (const orientation of [1, 3, 6, 8]) {
    const sourcePath = await writeOriented(dir, orientation);
    const savePath = path.join(dir, `saved-${orientation}.jpg`);
    await processAndSave({ sourcePath, savePath });
    // What a viewer shows = sharp's auto-orient of the SAVED file. It must equal
    // the auto-oriented source; with the tag left in place it is turned twice.
    const shown = await grayGrid(await sharp(savePath).rotate().toBuffer());
    const expected = await grayGrid(await sharp(sourcePath).rotate().toBuffer());
    assert.deepEqual([shown.width, shown.height], [expected.width, expected.height], `orientation ${orientation}`);
    assert.equal((await sharp(savePath).metadata()).orientation ?? 1, 1, `orientation ${orientation}`);
  }
});

// crop_assets cuts a HEIC from its render and passes the original's EXIF
// (../mcp/saveGeometry.js): its fields are merged over the render's own, its block
// (../exif.js) replaces it, and the orientation either states never survives — the pixels
// are upright.
test("another file's EXIF goes before the source's, and the saved file stays upright", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-exif-merge-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "render.jpg");
  await sharp(RAW_PIXELS, { raw: { width: 2, height: 3, channels: 1 } })
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { Software: "sips" } })
    .jpeg({ quality: 100 })
    .toFile(sourcePath);
  const savePath = path.join(dir, "cut.jpg");
  await processAndSave({
    sourcePath,
    savePath,
    exif: {
      block: null, text: null,
      fields: { IFD0: { Orientation: "6", Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { DateTimeOriginal: "2025:10:04 17:34:08" } },
    },
  });
  const meta = await sharp(savePath).metadata();
  assert.equal(meta.orientation ?? 1, 1);
  assert.deepEqual([meta.width, meta.height], [3, 2]); // turned by the render's own tag
  const exif = meta.exif.toString("latin1");
  for (const value of ["Canon EOS R6m2", "2025:10:04 17:34:08", "sips"]) assert.ok(exif.includes(value), value);

  // The original's block, straightened too (a second pipeline): turned by the render's tag
  // still, and in a RAW's case (no block) the author beside what the render has.
  const block = withExifText((await sharp(await sharp(sourcePath).withExif({ IFD0: { Make: "Canon" }, IFD2: { BodySerialNumber: "SN12345" } }).jpeg().toBuffer()).metadata()).exif, { artist: "林晓" });
  for (const freeAngle of [0, 5]) {
    const whole = path.join(dir, `block-${freeAngle}.jpg`);
    await processAndSave({ sourcePath, savePath: whole, freeAngle, exif: { block, text: null, fields: { IFD2: { LensModel: "RF 35mm" } } } });
    const saved = await sharp(whole).metadata();
    assert.equal(saved.orientation ?? 1, 1);
    if (!freeAngle) assert.deepEqual([saved.width, saved.height], [3, 2]);
    for (const value of ["SN12345", "RF 35mm", "林晓\0"]) assert.ok(saved.exif.includes(Buffer.from(value)), `${freeAngle}: ${value}`);
    assert.ok(!saved.exif.includes("sips"), "the render's own is replaced");
  }
  const signed = path.join(dir, "signed.png");
  await processAndSave({ sourcePath, savePath: signed, exif: { block: null, text: { artist: "林晓", copyright: null }, fields: { IFD0: { Make: "Canon" } } } });
  const png = await sharp(signed).metadata();
  assert.deepEqual([png.width, png.height, png.orientation ?? 1], [3, 2, 1]);
  for (const value of ["sips", "Canon", "林晓\0"]) assert.ok(png.exif.includes(Buffer.from(value)), value);
});

// A straightened Save As (the editor's, edit_asset's and crop_assets' free_angle) goes
// through a second pipeline: its EXIF and XMP are the source's, as an upright save's are,
// and its colours are turned into sRGB from the source's own profile as theirs are.
test("a straightened copy keeps the source's EXIF, XMP and colours, as an upright one does", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-straightened-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/></rdf:RDF></x:xmpmeta>';
  const flat = { create: { width: 60, height: 40, channels: 3, background: { r: 30, g: 200, b: 90 } } };
  for (const format of ["jpeg", "png", "webp"]) {
    const sourcePath = path.join(dir, `source.${format}`);
    await sharp(flat).withIccProfile("p3").withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Make: "TestMake" } })
      .withXmp(xmp)[format]({ quality: 100, lossless: format === "webp" }).toFile(sourcePath);
    const centre = async (file) => {
      const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
      const i = ((info.height >> 1) * info.width + (info.width >> 1)) * info.channels;
      return [...data.subarray(i, i + 3)];
    };
    const upright = path.join(dir, `upright.${format}`);
    await processAndSave({ sourcePath, savePath: upright, crop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } });
    const straightened = path.join(dir, `straightened.${format}`);
    await processAndSave({ sourcePath, savePath: straightened, freeAngle: 5, crop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } });
    const meta = await sharp(straightened).metadata();
    assert.ok(meta.exif?.toString("latin1").includes("TestMake"), `${format}: the EXIF`);
    assert.match(meta.xmp?.toString("utf8") ?? "", /xmp:Rating="4"/, `${format}: the XMP`);
    assert.equal(meta.orientation ?? 1, 1, `${format}: upright`);
    const [a, b] = [await centre(upright), await centre(straightened)];
    assert.ok(a.every((v, c) => Math.abs(v - b[c]) <= 3), `${format}: ${b} for ${a}`);
  }
});

// An agent's crop of a RAW is cut from the RAW's rendition, a version of the
// RAW all the same (R2's C7): the EXIF is the RAW's, read from `metadataPath`.
test("metadataPath: the EXIF is that file's, merged over the pixels' file's; without it nothing is read", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-exif-path-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const read = [];
  const { processAndSave: save } = register({
    ipcMain: { handle: () => {} },
    dialogs: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: async () => {},
    media: { addAllowedMediaDir: () => {} },
    commands: {
      async readImageMetadata(file) {
        read.push(file);
        if (file.endsWith("broken.dng")) throw new Error("sidecar down");
        return { camera_make: "Synthetic", camera_model: "Synthetic DNG", capture_time: "2025-10-04T17:34:08" };
      },
    },
  });
  const sourcePath = path.join(dir, "render.jpg");
  await sharp(RAW_PIXELS, { raw: { width: 2, height: 3, channels: 1 } })
    .withExifMerge({ IFD0: { Software: "sips" } })
    .jpeg({ quality: 100 })
    .toFile(sourcePath);
  const exifOf = async (savePath) => (await sharp(savePath).metadata()).exif?.toString("latin1") || "";

  await save({ sourcePath, savePath: path.join(dir, "raw.jpg"), metadataPath: path.join(dir, "a.dng") });
  const merged = await exifOf(path.join(dir, "raw.jpg"));
  for (const value of ["Synthetic DNG", "2025:10:04 17:34:08", "sips"]) assert.ok(merged.includes(value), value);

  // The pixels' own file, or none: as before, nothing read.
  await save({ sourcePath, savePath: path.join(dir, "same.jpg"), metadataPath: sourcePath });
  await save({ sourcePath, savePath: path.join(dir, "none.jpg") });
  assert.deepEqual(read, [path.join(dir, "a.dng")]);
  assert.deepEqual(
    await fs.promises.readFile(path.join(dir, "same.jpg")),
    await fs.promises.readFile(path.join(dir, "none.jpg")),
  );
  assert.ok(!(await exifOf(path.join(dir, "none.jpg"))).includes("Synthetic DNG"));

  // A RAW the sidecar cannot read is saved all the same, with the rendition's EXIF.
  await save({ sourcePath, savePath: path.join(dir, "broken.jpg"), metadataPath: path.join(dir, "broken.dng") });
  assert.ok((await exifOf(path.join(dir, "broken.jpg"))).includes("sips"));
});

test("save-image asks for quality 92, never sharp's default 80", async () => {
  const handlers = new Map();
  const calls = [];
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: async (...args) => { calls.push(args); },
    media: { addAllowedMediaDir: () => {} },
  });
  const pixels = new Uint8Array([1, 2, 3]).buffer;
  await handlers.get("workspace:save-image")({}, "/tmp/out/collage.jpg", pixels, "/photos/a.jpg");
  assert.equal(calls.length, 1);
  const [target, buffer, source, options] = calls[0];
  assert.deepEqual([target, [...buffer], source, options], ["/tmp/out/collage.jpg", [1, 2, 3], "/photos/a.jpg", { quality: 92, exifPath: null }]);
  // A RAW's edit: the EXIF the RAW's, the XMP the picture's it was drawn from (imageMetadata).
  await handlers.get("workspace:save-image")({}, "/tmp/out/IMG_1_edit.jpg", pixels, "/cache/raw-edit-cache/a.jpg", { quality: 80, exifPath: "/photos/IMG_1.dng" });
  assert.deepEqual(calls[1].slice(2), ["/cache/raw-edit-cache/a.jpg", { quality: 80, exifPath: "/photos/IMG_1.dng" }]);
});

// The quality a save asks for gets through the channel (shared/ipcChannels.mjs forwards
// four arguments) and the registered handler to the file: a WebP the page handed over as
// a PNG is encoded once, at it (R2 C5).
test("save-image writes a WebP at the quality asked for, 92 where none is, and refuses one that is no quality", async () => {
  const { createImageMetadataWriter } = require("../imageMetadata");
  const { writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata: async () => null });
  const handlers = new Map();
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata,
    media: { addAllowedMediaDir: () => {} },
  });
  const saveImage = handlers.get("workspace:save-image");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-save-image-"));
  try {
    const raw = { width: 48, height: 32, channels: 3 };
    const pixels = Buffer.from(Array.from({ length: 48 * 32 * 3 }, (_, i) => (i * 7919) % 251));
    const png = await sharp(pixels, { raw }).png().toBuffer();
    const decoded = async (input) => (await sharp(input).raw().toBuffer({ resolveWithObject: true })).data;
    const written = {};
    for (const [name, options] of [["q40", { quality: 40 }], ["q92", { quality: 92 }], ["none", undefined]]) {
      const target = path.join(dir, `${name}.webp`);
      await saveImage({}, target, png.buffer.slice(png.byteOffset, png.byteOffset + png.length), null, options);
      assert.equal((await sharp(target).metadata()).format, "webp");
      written[name] = await decoded(target);
    }
    assert.ok(written.q40.equals(await decoded(await sharp(png).webp({ quality: 40 }).toBuffer())), "not one WebP pass at 40");
    assert.ok(written.q92.equals(await decoded(await sharp(png).webp({ quality: 92 }).toBuffer())), "not one WebP pass at 92");
    assert.ok(!written.q40.equals(written.q92));
    assert.ok(written.none.equals(written.q92), "no quality is not 92");
    for (const quality of [0, 101, 92.5, "92"]) {
      await assert.rejects(saveImage({}, path.join(dir, "bad.webp"), png, null, { quality }), /quality is a whole number from 1 to 100/);
    }
    assert.equal(fs.existsSync(path.join(dir, "bad.webp")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A free angle: sharp turns the photo into its bounding box and the crop is
// cut from that box. metadata() on the rotating pipeline reports the size
// BEFORE the turn, so the box has to be computed, rounded like libvips.
test("rotatedBounds is the box sharp really turns a photo into", async () => {
  for (const [width, height] of [[600, 400], [601, 399], [333, 777], [4032, 3024], [37, 53], [1000, 1]]) {
    for (const angle of [0.1, 0.5, 2.37, 5, -5, 12.5, -12.5, 30, 44.9, 45, -45]) {
      const raw = Buffer.alloc(width * height, 128);
      const { info } = await sharp(raw, { raw: { width, height, channels: 1 } })
        .rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .raw()
        .toBuffer({ resolveWithObject: true });
      assert.deepEqual(rotatedBounds(width, height, angle), { width: info.width, height: info.height }, `${width}x${height} at ${angle}°`);
    }
  }
});

// The editor turns the photo under the crop box about the box's centre, so a
// mark at the box's centre stays at the centre of the saved file, and a box
// inside the turned photo has no empty corner. The save used to cut the box
// from a bounding box the size of the unturned photo: off by half the
// growth, with an empty wedge in one corner.
test("a straightened save keeps the crop centred and has no empty corner", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-straighten-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const W = 600;
  const H = 400;
  // Each box with the angles it still fits inside the turned photo at (the
  // editor keeps it so: clampImagePlacement).
  const cases = [
    { crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, angles: [5, -5] },
    { crop: { x: 0.3, y: 0.25, width: 0.5, height: 0.5 }, angles: [5, -5, 12.5] },
  ];
  for (const [i, { crop, angles }] of cases.entries()) {
    // Grey photo, red mark at the crop box's centre.
    const mx = Math.round((crop.x + crop.width / 2) * W);
    const my = Math.round((crop.y + crop.height / 2) * H);
    const pixels = Buffer.alloc(W * H * 3, 120);
    for (let y = my - 6; y < my + 6; y++) {
      for (let x = mx - 6; x < mx + 6; x++) {
        const p = (y * W + x) * 3;
        pixels[p] = 255; pixels[p + 1] = 0; pixels[p + 2] = 0;
      }
    }
    const sourcePath = path.join(dir, `mark${i}.png`);
    await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).png().toFile(sourcePath);

    for (const freeAngle of angles) {
      const label = `crop ${i} at ${freeAngle}°`;
      const savePath = path.join(dir, `out${i}_${freeAngle}.png`);
      const result = await processAndSave({ sourcePath, savePath, freeAngle, crop });
      assert.deepEqual([result.width, result.height], [Math.round(crop.width * W), Math.round(crop.height * H)], label);

      const { data, info } = await sharp(savePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let sx = 0, sy = 0, n = 0, empty = 0;
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          const p = (y * info.width + x) * 4;
          if (data[p + 3] < 255 || data[p] + data[p + 1] + data[p + 2] < 100) empty++;
          if (data[p] > 200 && data[p + 1] < 80 && data[p + 2] < 80) { sx += x; sy += y; n++; }
        }
      }
      assert.equal(empty, 0, `${label}: ${empty} empty pixels`);
      assert.ok(n > 50, `${label}: the mark is missing`);
      assert.ok(Math.abs(sx / n + 0.5 - info.width / 2) <= 1.5, `${label}: mark at x ${(sx / n).toFixed(1)} of ${info.width}`);
      assert.ok(Math.abs(sy / n + 0.5 - info.height / 2) <= 1.5, `${label}: mark at y ${(sy / n).toFixed(1)} of ${info.height}`);
    }
  }
});

// A narrow box on a straightened photo is longer than the photo is high: what
// has to fit inside the photo is the box as the photo sees it, turned. This is
// the box the editor makes of a 3:1 photo at 45° cropped full height × 1:5 (the
// same numbers as in src/components/editor/imageMath.test.js).
test("a straightened save cuts the whole of a box longer than the photo", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-straighten-narrow-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const W = 3000;
  const H = 1000;
  const crop = { x: 0.273338, y: -0.087488, width: 0.078332, height: 1.174976 };
  // Where a pixel is from shows in its colour, a level every two pixels: red
  // goes up and down across the photo, green down it.
  const wave = (v, period) => 28 + Math.abs(((v / period) % 1) * 2 - 1) * (period / 4);
  const red = (x) => wave(x, 800);
  const green = (y) => wave(y, 600);
  const pixels = Buffer.alloc(W * H * 3, 120);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 3;
      pixels[p] = Math.round(red(x + 0.5));
      pixels[p + 1] = Math.round(green(y + 0.5));
    }
  }
  const sourcePath = path.join(dir, "long.png");
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).png().toFile(sourcePath);

  for (const freeAngle of [45, -45]) {
    const savePath = path.join(dir, `out${freeAngle}.png`);
    const result = await processAndSave({ sourcePath, savePath, freeAngle, crop });
    assert.deepEqual([result.width, result.height], [235, 1175], `${freeAngle}°`);

    const { data, info } = await sharp(savePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const rad = (freeAngle * Math.PI) / 180;
    for (const fy of [0.01, 0.04, 0.08, 0.27, 0.5, 0.73, 0.92, 0.96, 0.99]) {
      for (const fx of [0.1, 0.5, 0.9]) {
        const i = Math.round(fx * info.width);
        const j = Math.round(fy * info.height);
        // The photo turned under the box about the box's centre, undone.
        const u = i + 0.5 - info.width / 2;
        const v = j + 0.5 - info.height / 2;
        const x = (crop.x + crop.width / 2) * W + u * Math.cos(rad) + v * Math.sin(rad);
        const y = (crop.y + crop.height / 2) * H - u * Math.sin(rad) + v * Math.cos(rad);
        const [r, g, , alpha] = data.subarray((j * info.width + i) * 4);
        const label = `${freeAngle}° at (${i}, ${j}): ${r}, ${g} for the photo's (${x.toFixed(1)}, ${y.toFixed(1)})`;
        assert.equal(alpha, 255, label);
        assert.ok(Math.abs(r - red(x)) <= 2 && Math.abs(g - green(y)) <= 2, label);
      }
    }
  }
});

// The editor's save gives `lattice: { expected }`, the whole pixels its plan
// cuts (render/renderPlan.js): the main process works them out of the file
// (sharpLattice) and only checks the plan's against them. A save that has no
// plan (crop_assets) is cut on the same ones: a box on an exact half pixel
// against the right edge is cut whole, not a column short.
test("the right half of an odd-width photo is cut whole, with a plan's pixels or without", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-lattice-half-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const warn = t.mock.method(console, "warn", () => {});
  const sourcePath = path.join(dir, "odd.png");
  await sharp(CROP_PIXELS.data, { raw: { width: 7, height: 5, channels: 1 } }).png().toFile(sourcePath);
  const crop = { x: 0.5, y: 0, width: 0.5, height: 1 };
  const plan = latticeOf({ crop }, { w: 7, h: 5 });
  assert.deepEqual(plan.extract, { left: 3, top: 0, width: 4, height: 5 });

  const whole = await processAndSave({ sourcePath, savePath: path.join(dir, "whole.png"), crop, lattice: { expected: plan } });
  const unplanned = await processAndSave({ sourcePath, savePath: path.join(dir, "unplanned.png"), crop });
  const source = await grayGrid(sourcePath);
  assert.deepEqual([whole.width, whole.height], [4, 5]);
  assert.deepEqual((await grayGrid(path.join(dir, "whole.png"))).rows, source.rows.map((row) => row.slice(3)));
  assert.deepEqual([unplanned.width, unplanned.height], [4, 5]);
  assert.deepEqual(await grayGrid(path.join(dir, "unplanned.png")), cropGrid(source, crop));
  assert.equal(warn.mock.callCount(), 0);
});

// The upright size of a stored w × h with this tag, and the plan's integers
// for a transform of it (what render/renderPlan.js gives as `expected`).
function latticeOf({ quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0, crop = null }, s1) {
  const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop }), { s1 });
  const { extract, bounds } = sharpLattice(frames);
  return { extract, bounds, frames, saved: rasterize(frames, 1) };
}

// Grey, with dark 3 × 3 marks every 12 px: where each lands in the saved file is
// where the plan's matrix (the canvas's: centreS2) puts it.
const GRID_W = 119;
const GRID_H = 79;
const MARKS = [];
for (let y = 7; y < GRID_H - 4; y += 12) for (let x = 7; x < GRID_W - 4; x += 12) MARKS.push([x + 0.5, y + 0.5]);
function markedPixels() {
  const pixels = Buffer.alloc(GRID_W * GRID_H, 160);
  for (const [cx, cy] of MARKS) {
    for (let y = cy - 1.5; y < cy + 1.5; y++) for (let x = cx - 1.5; x < cx + 1.5; x++) pixels[y * GRID_W + x] = 20;
  }
  return pixels;
}

// The box of `size` (px of the turned photo, odd margins: its corner on a half
// pixel) in the middle, and slid right to the last place it still fits the
// photo at (sharp only cuts a box inside it).
function gridBoxes(s2, angle, turns) {
  const fits = (crop) => latticeOf({ ...turns, freeAngle: angle, crop }, { w: GRID_W, h: GRID_H }).saved.sharp;
  const odd = (n, of) => ((of - n) % 2 ? n : n - 1);
  const w = odd(Math.round(s2.w * 0.45), s2.w);
  const h = odd(Math.round(s2.h * 0.45), s2.h);
  const centred = { x: (s2.w - w) / 2 / s2.w, y: (s2.h - h) / 2 / s2.h, width: w / s2.w, height: h / s2.h };
  const boxes = [["centred", centred]];
  if (!angle) {
    boxes.push(["right half", { x: 0.5, y: 0, width: 0.5, height: 1 }], ["bottom half", { x: 0, y: 0.5, width: 1, height: 0.5 }]);
  } else {
    let [lo, hi] = [centred.x, 1 - centred.width];
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (fits({ ...centred, x: mid })) lo = mid;
      else hi = mid;
    }
    boxes.push(["at the edge", { ...centred, x: lo }]);
  }
  return boxes;
}

for (const freeAngle of [0, 0.5, 7, -13]) {
  for (const turns of [{}, { quarterTurns: 1 }, { flipX: true }, { quarterTurns: 3, flipY: true }]) {
    test(`with lattice, ${freeAngle}° ${JSON.stringify(turns)}: the file is the plan's size and its marks where the plan has them`, async (t) => {
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-lattice-grid-"));
      t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
      const warn = t.mock.method(console, "warn", () => {});
      const sourcePath = path.join(dir, "marks.png");
      await sharp(markedPixels(), { raw: { width: GRID_W, height: GRID_H, channels: 1 } }).png().toFile(sourcePath);
      const s1 = { w: GRID_W, h: GRID_H };
      const { frames: whole } = latticeOf({ ...turns, freeAngle }, s1);
      for (const [name, crop] of gridBoxes(whole.s2, freeAngle, turns)) {
        const transform = { ...turns, freeAngle, crop };
        const plan = latticeOf(transform, s1);
        assert.ok(plan.saved.sharp, `${name}: a box the editor can make`);
        const savePath = path.join(dir, `${name}.png`);
        const result = await processAndSave({ sourcePath, savePath, ...transform, lattice: { expected: { extract: plan.extract, bounds: plan.bounds } } });
        assert.deepEqual([result.width, result.height], [plan.saved.size.w, plan.saved.size.h], name);

        const { data, info } = await sharp(savePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        // A box at the edge of the turned photo may be out past it by less than a
        // pixel once it is on whole pixels: its outermost pixels part empty, no more.
        let empty = 0;
        for (let y = 1; y < info.height - 1; y++) for (let x = 1; x < info.width - 1; x++) if (data[(y * info.width + x) * 4 + 3] < 255) empty++;
        for (let i = 3; i < data.length; i += 4) if (data[i] === 0) empty++;
        assert.equal(empty, 0, `${name}: ${empty} empty pixels`);
        // S1 → the file: S2, then the canvas's turn about centreS2.
        const { centreS2 } = sharpLattice(plan.frames);
        const toFile = affine.mul(
          affine.translate(info.width / 2, info.height / 2),
          affine.rotateDeg(freeAngle),
          affine.translate(-centreS2.x, -centreS2.y),
          plan.frames.M("S1", "S2"),
        );
        let seen = 0;
        for (const mark of MARKS) {
          const [ex, ey] = affine.apply(toFile, mark);
          if (ex < 5 || ey < 5 || ex > info.width - 5 || ey > info.height - 5) continue;
          let sx = 0, sy = 0, n = 0;
          for (let y = Math.floor(ey) - 4; y <= Math.floor(ey) + 4; y++) {
            for (let x = Math.floor(ex) - 4; x <= Math.floor(ex) + 4; x++) {
              const dark = Math.max(0, 160 - data[(y * info.width + x) * 4]);
              sx += dark * (x + 0.5); sy += dark * (y + 0.5); n += dark;
            }
          }
          const label = `${name}: the mark at (${mark}) is at (${(sx / n).toFixed(2)}, ${(sy / n).toFixed(2)}), the plan's (${ex.toFixed(2)}, ${ey.toFixed(2)})`;
          assert.ok(n > 0 && Math.hypot(sx / n - ex, sy / n - ey) <= 0.25, label);
          seen++;
        }
        assert.ok(seen >= 2, `${name}: ${seen} marks inside`);
      }
      assert.equal(warn.mock.callCount(), 0);
    });
  }
}

test("a plan's integers that are not the file's are said, and the file's are cut", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-lattice-mismatch-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const warn = t.mock.method(console, "warn", () => {});
  const sourcePath = path.join(dir, "odd.png");
  await sharp(CROP_PIXELS.data, { raw: { width: 7, height: 5, channels: 1 } }).png().toFile(sourcePath);
  const crop = { x: 0.5, y: 0, width: 0.5, height: 1 };
  const { extract, bounds } = latticeOf({ crop }, { w: 7, h: 5 });
  const cases = [
    // A picture decoded at another size: its integers are not the file's.
    [{ extract: { left: 2, top: 0, width: 2, height: 3 }, bounds: { width: 4, height: 3 } }, 1],
    [{ extract: { ...extract, left: 4 }, bounds }, 1],
    // A picture decoded smaller: no integers to hold the file's to.
    [null, 0],
  ];
  for (const [i, [expected, warned]] of cases.entries()) {
    warn.mock.resetCalls();
    const savePath = path.join(dir, `cut${i}.png`);
    const result = await processAndSave({ sourcePath, savePath, crop, lattice: { expected } });
    assert.deepEqual([result.width, result.height], [4, 5], `case ${i}`);
    assert.deepEqual((await grayGrid(savePath)).rows, (await grayGrid(sourcePath)).rows.map((row) => row.slice(3)), `case ${i}`);
    assert.equal(warn.mock.callCount(), warned, `case ${i}`);
    if (warned) assert.match(warn.mock.calls[0].arguments[0], /^\[process-and-save\] lattice mismatch/);
  }
});

// The rounding from before the lattice is left for one thing: a straightened photo that
// is not the size its header said. Nothing is known to come to it, so it is counted, and
// is an error wherever tests run (strictRounding).
test("a straightened photo of another size than its header's is rounded as before, and counted; a test fails on it", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-old-rounding-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const warn = t.mock.method(console, "warn", () => {});
  const sourcePath = path.join(dir, "marks.png");
  await sharp(markedPixels(), { raw: { width: GRID_W, height: GRID_H, channels: 1 } }).png().toFile(sourcePath);
  const saves = (strictRounding) => register({
    ipcMain: { handle: () => {} }, dialogs: {}, rootDir: dir, writeImageWithSourceMetadata: async () => {},
    media: { addAllowedMediaDir: () => {} }, strictRounding,
  });
  const [lenient, strict] = [saves(false), saves(true)];
  const edit = { sourcePath, freeAngle: 7, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } };
  const usual = await lenient.processAndSave({ ...edit, savePath: path.join(dir, "usual.png") });
  assert.equal(lenient.oldRoundings(), 0);

  // The header read, then the file written anew a column narrower.
  const metadata = sharp.prototype.metadata;
  t.mock.method(sharp.prototype, "metadata", async function header(...args) {
    const meta = await metadata.apply(this, args);
    return { ...meta, width: meta.width + 1 };
  });
  const rounded = await lenient.processAndSave({ ...edit, savePath: path.join(dir, "rounded.png") });
  assert.deepEqual([rounded.width, rounded.height], [usual.width, usual.height]);
  assert.deepEqual(await grayGrid(path.join(dir, "rounded.png")), await grayGrid(path.join(dir, "usual.png")));
  assert.equal(lenient.oldRoundings(), 1);
  assert.match(warn.mock.calls.at(-1).arguments[0], /lattice mismatch: the file turns to .* → rounding as before/);
  await assert.rejects(strict.processAndSave({ ...edit, savePath: path.join(dir, "strict.png") }), /^Error: lattice-mismatch: the file turns to/);
  assert.equal(strict.oldRoundings(), 1);
  assert.equal(fs.existsSync(path.join(dir, "strict.png")), false);
});

// Chromium ignores a WebP's orientation tag (./renditionInfo.js orientationOf),
// so the editor shows its stored raster as it is: every save cuts that, and
// Overwrite (keepSource) as well, though sharp's autoOrient turns it by the tag.
test("a WebP's orientation tag is not turned by: a save and Overwrite cut the picture the editor shows", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-webp-tag-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const raw = () => sharp(CROP_PIXELS.data, { raw: { width: 7, height: 5, channels: 1 } });
  const webp = path.join(dir, "tagged.webp");
  const png = path.join(dir, "untagged.png");
  await raw().withMetadata({ orientation: 6 }).webp({ lossless: true }).toFile(webp);
  await raw().png().toFile(png);
  assert.equal((await sharp(webp).metadata()).orientation, 6);
  for (const transform of [{}, { quarterTurns: 1, crop: OFF_CENTRE_CROPS[1] }, { flipX: true, crop: OFF_CENTRE_CROPS[2] }, { freeAngle: 5, crop: OFF_CENTRE_CROPS[1] }]) {
    const label = JSON.stringify(transform);
    const lattice = { expected: null };
    const [shown, saved, kept] = await Promise.all([
      encodeRegion({ sourcePath: png, ...transform, lattice }, "png"),
      encodeRegion({ sourcePath: webp, ...transform, lattice }, "png"),
      encodeRegion({ sourcePath: webp, ...transform, lattice, keepSource: true }, "png"),
    ].map(async (pipeline) => (await pipeline).toBuffer()));
    assert.deepEqual(await grayGrid(saved), await grayGrid(shown), `${label}: a save`);
    assert.deepEqual(await grayGrid(kept), await grayGrid(shown), `${label}: Overwrite`);
    assert.equal((await sharp(kept).metadata()).orientation ?? 1, 1, label);
  }
  // Without a plan too, and crop_assets has the size it works its box out of from here.
  const cut = await processAndSave({ sourcePath: webp, savePath: path.join(dir, "cut.png"), quarterTurns: 1 });
  assert.deepEqual([cut.width, cut.height], [5, 7]);
  assert.deepEqual(await uprightSize(webp), { w: 7, h: 5 });
  assert.deepEqual(await uprightSize(await writeOriented(dir, 6, CROP_PIXELS)), { w: 5, h: 7 });
});

// The save and folder dialogs speak the app's language: a caller may name its
// own title or button (the collage's "Save Collage"), and the rest come from
// the main-process dictionary (../i18n), not English literals.
test("pick-save-path and pick-directory label their dialogs in the app's language", async () => {
  const handlers = {};
  const shown = [];
  register({
    ipcMain: { handle(name, fn) { handlers[name] = fn; } },
    dialogs: {
      showSaveDialogFor: async (_event, options) => { shown.push(options); return { canceled: true }; },
      showOpenDialogFor: async (_event, options) => { shown.push(options); return { canceled: true }; },
    },
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: async () => {},
    media: { addAllowedMediaDir: () => {} },
    t: () => (key) => `zh:${key}`,
  });

  await handlers["workspace:pick-save-path"]({}, { defaultPath: "a.jpg" });
  await handlers["workspace:pick-save-path"]({}, { defaultPath: "b.jpg", title: "保存拼图" });
  await handlers["workspace:pick-directory"]({}, {});
  assert.deepEqual(shown.map(({ title, buttonLabel }) => [title, buttonLabel]), [
    ["zh:dialog.saveImageTitle", "zh:dialog.saveImageButton"],
    ["保存拼图", "zh:dialog.saveImageButton"],
    ["zh:dialog.exportFolderTitle", "zh:dialog.exportFolderButton"],
  ]);
});

test("every dialog label the save IPC asks for is in both dictionaries", () => {
  const keys = ["saveImageTitle", "saveImageButton", "exportFolderTitle", "exportFolderButton"];
  for (const locale of ["en", "zh-CN"]) {
    const dictionary = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "i18n", "locales", locale, "dialog.json"), "utf-8"));
    for (const key of keys) assert.ok(dictionary[key], `${locale}/dialog.json lacks ${key}`);
  }
});

// Another program rewrites the photo, or renames a new one over it, while the
// app is open: the next save cuts from what is on disk now. A WebP's old
// pixels used to come out of libvips's cache instead (../sharp.js).
for (const how of ["rewrite", "rename"]) {
  test(`a photo replaced on disk (${how}) is saved as it is now`, async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-replaced-"));
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
    const picture = (format, width, height, background) =>
      sharp({ create: { width, height, channels: 3, background } }).toFormat(format).toBuffer();

    for (const format of ["webp", "jpeg", "png"]) {
      const sourcePath = path.join(dir, `photo.${format}`);
      fs.writeFileSync(sourcePath, await picture(format, 600, 400, "#ff0000"));
      const first = await processAndSave({ sourcePath, savePath: path.join(dir, `first-${format}.png`) });
      assert.deepEqual([first.width, first.height], [600, 400], format);

      const replacement = await picture(format, 400, 600, "#0000ff");
      if (how === "rewrite") {
        fs.writeFileSync(sourcePath, replacement);
      } else {
        fs.writeFileSync(`${sourcePath}.new`, replacement);
        fs.renameSync(`${sourcePath}.new`, sourcePath);
      }

      const savePath = path.join(dir, `second-${format}.png`);
      const second = await processAndSave({ sourcePath, savePath });
      assert.deepEqual([second.width, second.height], [400, 600], format);
      const [red, , blue] = await sharp(savePath).removeAlpha().raw().toBuffer();
      assert.ok(blue > 200 && red < 60, `${format}: still the old pixels (r ${red}, b ${blue})`);

      // Cropped and turned, too: the numbers come from metadata() of the file.
      const turned = await processAndSave({
        sourcePath, savePath: path.join(dir, `turned-${format}.png`), quarterTurns: 1, crop: { x: 0, y: 0, width: 0.5, height: 1 },
      });
      assert.deepEqual([turned.width, turned.height], [300, 400], format);
    }
  });
}

// Noise: a PNG of many reads and writes.
function noisePng() {
  const pixels = Buffer.alloc(600 * 400 * 3);
  for (let i = 0, x = 1; i < pixels.length; i += 1) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    pixels[i] = x >>> 16;
  }
  return sharp(pixels, { raw: { width: 600, height: 400, channels: 3 } }).png({ compressionLevel: 1 });
}

// Save As onto the file the pixels come from, under a name that doesn't show it:
// encoding straight into it would cut the photo off while it is being read.
// Mirrored, which is read and written row by row.
for (const how of ["symlink", "hard link"]) {
  test(`a save onto its own source by a ${how} reads the whole photo first`, async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-onto-itself-"));
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
    const sourcePath = path.join(dir, "photo.png");
    await noisePng().toFile(sourcePath);
    const savePath = path.join(dir, "other.png");
    try {
      if (how === "symlink") fs.symlinkSync(sourcePath, savePath);
      else fs.linkSync(sourcePath, savePath);
    } catch (err) {
      if (err.code === "EPERM") return t.skip("this account may not create links");
      throw err;
    }
    const expected = await sharp(sourcePath).flop().raw().toBuffer();
    await processAndSave({ sourcePath, savePath, flipX: true });
    assert.ok((await sharp(fs.readFileSync(savePath)).raw().toBuffer()).equals(expected), "not the photo mirrored");
    assert.deepEqual(fs.readdirSync(dir).sort(), ["other.png", "photo.png"]);
  });
}

test("a save that can't be encoded leaves the file it would replace", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-not-encoded-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "photo.png");
  const whole = await noisePng().toBuffer();
  fs.writeFileSync(sourcePath, whole.subarray(0, whole.length / 2)); // half its rows
  const savePath = path.join(dir, "kept.png");
  fs.writeFileSync(savePath, "an earlier save");
  await assert.rejects(processAndSave({ sourcePath, savePath, flipX: true }));
  assert.equal(fs.readFileSync(savePath, "utf8"), "an earlier save");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["kept.png", "photo.png"]);
});

// ── The editor's slices (R3) ─────────────────────────────────────────────────
// process-and-save-panels given a `count`: the artboard (the photo turned and cut) cut
// once as a Save As cuts it, then into panels by shared/splitGeometry.mjs's windowsOf on
// that cut. Each panel is the block of the Save As's file its window says, pixel for
// pixel (R3's M1).

const { boxToPx } = require("../../shared/editGeometry.mjs");
const { windowsOf } = require("../../shared/splitGeometry.mjs");
const { createImageMetadataWriter: metadataWriter } = require("../imageMetadata");

// Register with the real writer, the sidecar's read `read`, and readSourceParts counted
// (`reads`); `parts: false` registers without it, as before B6.
function slicer({ read = async () => null, parts = true } = {}) {
  const writer = metadataWriter({ readSourceMetadata: read });
  const reads = [];
  const channels = new Map();
  const { processAndSave: save } = register({
    ipcMain: { handle: (channel, fn) => channels.set(channel, fn) },
    dialogs: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: writer.writeImageWithSourceMetadata,
    ...(parts ? { readSourceParts: async (...args) => { reads.push(args); return writer.readSourceParts(...args); } } : null),
    media: { addAllowedMediaDir: () => {} },
  });
  return { save, cut: (options) => channels.get("workspace:process-and-save-panels")({}, options), reads };
}

// Noise, so that a pixel out of place shows; odd sides, so that edges round.
function noise(width, height, seed = 1) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0, x = seed; i < pixels.length; i += 1) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    pixels[i] = x >>> 16;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

const rgba = async (input) => sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const blockOf = (whole, { left, top, width, height }) => sharp(whole.data, { raw: whole.info }).extract({ left, top, width, height })
  .raw().toBuffer({ resolveWithObject: true });
const sameRaster = (a, b) => a.info.width === b.info.width && a.info.height === b.info.height && a.data.equals(b.data);

// A Save As of `transform` and the slices of `region` × `count`, both on the plan's whole
// pixels (latticeOf, of the upright size `s1`): each panel is its window of the Save As.
async function slicesAgainstSave(t, { sourcePath, s1, transform, region, count, dir, label }) {
  const plan = latticeOf(transform, s1);
  assert.ok(plan.saved.sharp, `${label}: a cut the editor can make`);
  const expected = { extract: plan.extract, bounds: plan.bounds };
  const { save, cut } = slicer();
  const wholePath = path.join(dir, `${label}-whole.png`);
  await save({ sourcePath, savePath: wholePath, ...transform, lattice: { expected } });
  const whole = await rgba(wholePath);
  const size = { w: plan.extract.width, h: plan.extract.height };
  assert.deepEqual([whole.info.width, whole.info.height], [size.w, size.h], label);
  const savePaths = Array.from({ length: count }, (_, i) => path.join(dir, `${label}-${i + 1}.png`));
  const result = await cut({ sourcePath, savePaths, ...transform, lattice: { expected }, region, count, size, quality: 92 });
  const windows = windowsOf(boxToPx(region, size.w, size.h), count);
  assert.deepEqual(result.size, size, label);
  const prints = await Promise.all(savePaths.map((file) => fingerprintOf(file)));
  assert.deepEqual(result.panels, windows.map((window, index) => ({ path: savePaths[index], width: window.width, height: window.height, fingerprint: prints[index], index, window })), label);
  for (const [i, window] of windows.entries()) {
    assert.ok(sameRaster(await rgba(savePaths[i]), await blockOf(whole, window)), `${label}: panel ${i + 1} is not its block of the Save As`);
  }
}

// A recipe is only of the file that was written: what it was is asked for here, not later.
test("every save says what it wrote: the size it is seen in and the fingerprint of the file it left there", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-written-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "noise.png");
  await noise(60, 40).png().toFile(sourcePath);
  const writer = metadataWriter({ readSourceMetadata: async () => null });
  const channels = new Map();
  register({
    ipcMain: { handle: (channel, fn) => channels.set(channel, fn) }, dialogs: {}, rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: writer.writeImageWithSourceMetadata, media: { addAllowedMediaDir: () => {} },
  });
  const cut = { sourcePath, quarterTurns: 1, crop: { x: 0, y: 0, width: 0.5, height: 1 } };
  const png = await noise(30, 20).png().toBuffer();
  for (const [name, channel, args, size] of [
    ["cut.jpg", "process-and-save", (savePath) => [{ ...cut, savePath }], [20, 60]],
    ["cut.webp", "process-and-save", (savePath) => [{ ...cut, savePath, unique: true }], [20, 60]],
    ["canvas.jpg", "save-image", (savePath) => [savePath, png, sourcePath], [30, 20]],
    ["canvas.webp", "save-image", (savePath) => [savePath, png, sourcePath, { unique: true }], [30, 20]],
  ]) {
    const savePath = path.join(dir, name);
    const saved = await channels.get(`workspace:${channel}`)({}, ...args(savePath));
    assert.equal(saved.path, savePath);
    assert.deepEqual([saved.width, saved.height], size, name);
    assert.deepEqual(saved.fingerprint, await fingerprintOf(savePath), name);
    assert.equal(saved.fingerprint.size, fs.statSync(savePath).size);
  }
});

test("the slices are the Save As's blocks, pixel for pixel: as is, turned, mirrored and turned, straightened and cropped", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "noise.png");
  await noise(61, 43).png().toFile(sourcePath);
  const s1 = { w: 61, h: 43 };
  const cases = [
    ["as-is", {}, { x: 0, y: 0, w: 1, h: 1 }, 2],
    ["turned", { quarterTurns: 1 }, { x: 0.1, y: 0.05, w: 0.8, h: 0.6 }, 3],
    ["mirrored-turned", { quarterTurns: 1, flipX: true, crop: { x: 0.2, y: 0.1, width: 0.7, height: 0.8 } }, { x: 0.05, y: 0.2, w: 0.9, h: 0.5 }, 3],
    ["straightened", { freeAngle: 7, crop: { x: 0.2, y: 0.22, width: 0.55, height: 0.5 } }, { x: 0, y: 0.1, w: 1, h: 0.8 }, 2],
  ];
  for (const [label, transform, region, count] of cases) {
    await slicesAgainstSave(t, { sourcePath, s1, transform: { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: null, ...transform }, region, count, dir, label });
  }
});

// The six of "the panels of a mirrored, cropped split" (above), as the editor's slices.
test("the slices are the Save As's blocks for each EXIF orientation with a mirror and a turn", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-exif-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const crop = { x: 0.1, y: 0.2, width: 0.55, height: 0.6 };
  const cases = [
    { orientation: 1, flipX: true },
    { orientation: 2, flipX: false },
    { orientation: 4, flipX: false, quarterTurns: 2 },
    { orientation: 6, flipX: true, quarterTurns: 1 },
    { orientation: 2, flipX: true },
    { orientation: 6, flipX: true },
  ];
  // Each source written once: on Windows sharp still holds a file it has read.
  const sources = new Map();
  for (const orientation of new Set(cases.map((c) => c.orientation))) {
    const file = path.join(dir, `o${orientation}.jpg`);
    await noise(47, 31, orientation).withMetadata({ orientation }).jpeg({ quality: 100 }).toFile(file);
    sources.set(orientation, file);
  }
  for (const { orientation, quarterTurns = 0, flipX } of cases) {
    const s1 = orientation >= 5 ? { w: 31, h: 47 } : { w: 47, h: 31 };
    await slicesAgainstSave(t, {
      sourcePath: sources.get(orientation), s1, dir, label: `o${orientation}_q${quarterTurns}_x${flipX ? 1 : 0}`,
      transform: { quarterTurns, freeAngle: 0, flipX, flipY: false, crop }, region: { x: 0.05, y: 0.1, w: 0.85, h: 0.8 }, count: 2,
    });
  }
});

test("slices on other whole pixels than the file's are refused, where a Save As says so and cuts the file's", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-lattice-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const warn = t.mock.method(console, "warn", () => {});
  const sourcePath = path.join(dir, "odd.png");
  await noise(61, 43).png().toFile(sourcePath);
  const transform = { quarterTurns: 1, freeAngle: 0, flipX: false, flipY: false, crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.7 } };
  const { extract, bounds } = latticeOf(transform, { w: 61, h: 43 });
  const size = { w: extract.width, h: extract.height };
  const { save, cut } = slicer();
  const savePaths = [1, 2].map((n) => path.join(dir, `panel-${n}.png`));
  const slices = (more) => cut({ sourcePath, savePaths, ...transform, region: { x: 0, y: 0, w: 1, h: 1 }, count: 2, ...more });
  // A plan of another size; the plan's cut a pixel over, of the same size.
  await assert.rejects(slices({ lattice: { expected: { extract, bounds } }, size: { w: size.w + 1, h: size.h } }), /^Error: lattice-mismatch: the plan's artboard is/);
  const moved = { extract: { ...extract, left: extract.left + 1 }, bounds };
  await assert.rejects(slices({ lattice: { expected: moved }, size }), /^Error: lattice-mismatch: the plan's/);
  assert.deepEqual(fs.readdirSync(dir), ["odd.png"]);
  assert.equal(warn.mock.callCount(), 0);
  // The Save As of the same says so, and cuts the file's.
  const saved = await save({ sourcePath, savePath: path.join(dir, "whole.png"), ...transform, lattice: { expected: moved } });
  assert.deepEqual([saved.width, saved.height], [size.w, size.h]);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /^\[process-and-save\] lattice mismatch: the plan's .* → cutting the file's/);
});

// The editor's picture of the photo is smaller than the file (its decode failed): the plan
// has no whole pixels of the file to hold the main process to, and the panels are the
// file's, as large as it is.
test("slices without the plan's whole pixels are cut of the file at its own size", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-file-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "photo.png");
  await noise(61, 43).png().toFile(sourcePath);
  const { cut } = slicer();
  const savePaths = [1, 2, 3].map((n) => path.join(dir, `panel-${n}.png`));
  const result = await cut({ sourcePath, savePaths, quarterTurns: 1, region: { x: 0, y: 0.1, w: 1, h: 0.5 }, count: 3, lattice: { expected: null } });
  assert.deepEqual(result.size, { w: 43, h: 61 });
  assert.deepEqual(result.panels.map(({ window }) => window), windowsOf(boxToPx({ x: 0, y: 0.1, w: 1, h: 0.5 }, 43, 61), 3));
  assert.deepEqual(result.panels.map(({ width, height }) => [width, height]), [[14, 31], [15, 31], [14, 31]]);
  for (const [i, file] of savePaths.entries()) {
    const { width, height } = await sharp(file).metadata();
    assert.deepEqual([width, height], [result.panels[i].width, result.panels[i].height]);
  }
});

test("slices narrower than a pixel a panel, or as many paths as there are not panels, are refused", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-narrow-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "photo.png");
  await noise(61, 43).png().toFile(sourcePath);
  const { cut } = slicer();
  const savePaths = [1, 2].map((n) => path.join(dir, `panel-${n}.png`));
  await assert.rejects(cut({ sourcePath, savePaths, region: { x: 0.5, y: 0, w: 0.01, h: 1 }, count: 2 }), /is not 2 panels a pixel wide or more/);
  await assert.rejects(cut({ sourcePath, savePaths, region: { x: 0, y: 0, w: 1, h: 1 }, count: 3 }), /2 save paths for 3 panels/);
  assert.deepEqual(fs.readdirSync(dir), ["photo.png"]);
});

// B6: the source's EXIF (here a RAW's, `metadataPath`) and XMP read once for every panel,
// not once a panel.
test("the slices' metadata is read once for all of them, a RAW's EXIF where it is given", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-metadata-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "render.png");
  await noise(61, 43).png().toFile(sourcePath);
  const asked = [];
  const read = async (file) => { asked.push(file); return { camera_make: "Synthetic", camera_model: "Synthetic DNG" }; };
  const savePaths = [1, 2, 3].map((n) => path.join(dir, `panel-${n}.jpg`));
  const options = { sourcePath, savePaths, region: { x: 0, y: 0, w: 1, h: 1 }, count: 3, metadataPath: path.join(dir, "IMG_1.dng") };
  const once = slicer({ read });
  await once.cut(options);
  assert.deepEqual(once.reads, [[sourcePath, { exifPath: options.metadataPath }]]);
  assert.deepEqual(asked, [options.metadataPath]);
  for (const file of savePaths) assert.ok((await sharp(file).metadata()).exif.toString("latin1").includes("Synthetic DNG"), file);
  // Without readSourceParts (before B6), once a panel.
  asked.length = 0;
  await slicer({ read, parts: false }).cut({ ...options, savePaths: savePaths.map((file) => file.replace(".jpg", "-b.jpg")) });
  assert.deepEqual(asked, savePaths.map(() => options.metadataPath));
});

// The cut and the Save As keep a Display P3 photo's colours alike (both in sRGB, by its
// profile): a panel is the colour of its block of the Save As.
test("the slices of a Display P3 photo are the colours of its Save As", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-p3-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  for (const format of ["png", "jpeg"]) {
    const sourcePath = path.join(dir, `p3.${format}`);
    await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 30, g: 200, b: 90 } } })
      .withIccProfile("p3")[format]({ quality: 100 }).toFile(sourcePath);
    await slicesAgainstSave(t, {
      sourcePath, s1: { w: 60, h: 40 }, dir, label: `p3-${format}`,
      transform: { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: null }, region: { x: 0, y: 0, w: 1, h: 1 }, count: 2,
    });
  }
});

// A 16-bit PNG of `noise(61, 43)` (each 8-bit value v as v × 257), with an iCCP chunk of
// sRGB's profile after its header (IHDR ends at byte 33) where `profile` is asked for: a
// 16-bit PNG or TIFF export carries one.
async function deepNoise(file, { profile }) {
  const png = await noise(61, 43).toColourspace("rgb16").png().toBuffer();
  let bytes = png;
  if (profile) {
    const { icc } = await sharp(await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000" } }).withIccProfile("srgb").png().toBuffer()).metadata();
    const data = Buffer.concat([Buffer.from("icc\0\0", "latin1"), zlib.deflateSync(icc)]);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write("iCCP", 4, "latin1");
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])));
    bytes = Buffer.concat([png.subarray(0, 33), head, data, sum, png.subarray(33)]);
  }
  await fs.promises.writeFile(file, bytes);
  const { depth, icc } = await sharp(file).metadata();
  assert.deepEqual([depth, !!icc], ["ushort", profile]);
}

// The slices are read out in the colours Save As encodes, not in libvips's bare read of
// the 16 bits; and those are the photo's as the editor shows it (an 8-bit decode of it,
// here the noise itself): a 16-bit photo with no profile is sRGB too, not another space.
test("the slices and the Save As of a 16-bit photo, with a profile or none, are the photo's colours", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-16-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const shown = await noise(61, 43).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const profile of [true, false]) {
    const label = profile ? "deep" : "deep-bare";
    const sourcePath = path.join(dir, `${label}.png`);
    await deepNoise(sourcePath, { profile });
    await slicesAgainstSave(t, {
      sourcePath, s1: { w: 61, h: 43 }, dir, label,
      transform: { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: null }, region: { x: 0, y: 0, w: 1, h: 1 }, count: 2,
    });
    const whole = await rgba(path.join(dir, `${label}-whole.png`));
    let off = 0;
    for (let i = 0; i < whole.data.length; i += 1) off = Math.max(off, Math.abs(whole.data[i] - shown.data[i]));
    // sRGB's profile read in 16 bits and written in 8 is a few levels off at most.
    assert.ok(off <= (profile ? 8 : 0), `${label}: the Save As is up to ${off} levels off the photo`);
  }
});

// The folder by another spelling than its name on disk, where the volume answers to one
// (a Mac's and Windows' do, Linux's doesn't): the case of its letters turned. On Windows
// the temporary folder is one already, an 8.3 short name on CI (C:\Users\RUNNER~1\…).
// Node's fs.realpathSync keeps such a spelling; fs.promises.realpath (realpath.native),
// which export-set-targets gives Replace's folder by and the write checks it by, spells
// it as it is on disk.
function otherSpelling(dir) {
  const name = path.basename(dir);
  const turned = path.join(path.dirname(dir), [...name].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join(""));
  return turned !== dir && fs.existsSync(turned) ? turned : dir;
}

// A cut that fails half way (#615's M1): the canvas writes the set then (saveDocument's
// saveSlices), and the panels this cut made where there was no file are gone again, so
// that it writes them at their names, not " 2" beside each. One written over (Replace)
// stays written over: the canvas writes over it again.
test("slices that fail half way leave none of the files they made, and those they wrote over as they are", async (t) => {
  const dir = otherSpelling(await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-fail-")));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "noise.png");
  await noise(61, 43).png().toFile(sourcePath);
  const writer = metadataWriter({ readSourceMetadata: async () => null });
  let writes = 0;
  const channels = new Map();
  register({
    ipcMain: { handle: (channel, fn) => channels.set(channel, fn) },
    dialogs: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: async (...args) => {
      writes += 1;
      if (writes % 3 === 0) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      return writer.writeImageWithSourceMetadata(...args);
    },
    media: { addAllowedMediaDir: () => {} },
  });
  const cut = (options) => channels.get("workspace:process-and-save-panels")({}, options);
  const home = path.join(dir, "noise_split");
  const savePaths = [1, 2, 3].map((i) => path.join(home, `noise_split_0${i}.png`));
  const slices = { sourcePath, savePaths, region: { x: 0, y: 0, w: 1, h: 1 }, count: 3, quality: 92 };

  await assert.rejects(cut({ ...slices, unique: true, create: true }), /disk full/);
  assert.deepEqual(fs.readdirSync(home), []);

  // Replace of panel 1, the only one there: it stays the new panel; panel 2 was made.
  // What to write over and in which folder, as the dialog has them (claimExportSet):
  // from export-set-targets, not fs.realpathSync's spelling of the folder (see above).
  writes = 0;
  await sharp({ create: { width: 3, height: 2, channels: 3, background: "#ff00ff" } }).png().toFile(savePaths[0]);
  const found = await channels.get("workspace:export-set-targets")({}, { dir, folder: "noise_split", names: savePaths.map((file) => path.basename(file)) });
  assert.deepEqual([found.paths, found.existing, found.unreplaceable], [savePaths, [savePaths[0]], []]);
  await assert.rejects(cut({ ...slices, replace: found.existing, replaceIn: found.home, create: true }), /disk full/);
  assert.deepEqual(fs.readdirSync(home), ["noise_split_01.png"]);
  assert.notEqual((await sharp(savePaths[0]).metadata()).width, 3);

  // A save panel's in-place write is as it was: what it wrote stays.
  writes = 0;
  await assert.rejects(cut(slices), /disk full/);
  assert.deepEqual(fs.readdirSync(home).sort(), ["noise_split_01.png", "noise_split_02.png"]);
});

// What the cut removes is the file it made, not whatever is at its name by then: another
// program's saved there meanwhile (a temporary file renamed over it, as an atomic save
// does) stays.
test("slices that fail half way leave a file another program put at a panel's name meanwhile", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-slices-theirs-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "noise.png");
  await noise(61, 43).png().toFile(sourcePath);
  const writer = metadataWriter({ readSourceMetadata: async () => null });
  const home = path.join(dir, "noise_split");
  const savePaths = [1, 2, 3].map((i) => path.join(home, `noise_split_0${i}.png`));
  let writes = 0;
  const channels = new Map();
  register({
    ipcMain: { handle: (channel, fn) => channels.set(channel, fn) },
    dialogs: {},
    rootDir: os.tmpdir(),
    writeImageWithSourceMetadata: async (...args) => {
      writes += 1;
      if (writes === 3) {
        const theirs = path.join(dir, "theirs.png");
        await sharp({ create: { width: 5, height: 4, channels: 3, background: "#00ff00" } }).png().toFile(theirs);
        await fs.promises.rename(theirs, savePaths[0]);
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      return writer.writeImageWithSourceMetadata(...args);
    },
    media: { addAllowedMediaDir: () => {} },
  });
  const cut = (options) => channels.get("workspace:process-and-save-panels")({}, options);
  const slices = { sourcePath, savePaths, region: { x: 0, y: 0, w: 1, h: 1 }, count: 3, quality: 92 };
  await assert.rejects(cut({ ...slices, unique: true, create: true }), /disk full/);
  assert.deepEqual(fs.readdirSync(home), ["noise_split_01.png"]);
  assert.equal((await sharp(savePaths[0]).metadata()).width, 5);
});
