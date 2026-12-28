// Where the user put a photo goes into the copies made of it, and never into the photo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const sharp = require("./sharp");
const { exifTags, openExif } = require("./exifBlock");
const { readChunks } = require("./ipc/pngText");
const { createPhotoExporter } = require("./photoExport");
const { register } = require("./ipc/saveFile");

const PARIS = { GPSLatitudeRef: "N", GPSLatitude: "48/1 51/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "2/1 21/1 0/1", GPSAltitude: "35/1", GPSImgDirection: "90/1" };
const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4" exif:GPSLatitude="48,51N">' +
  "<exif:GPSLongitude>2,21E</exif:GPSLongitude></rdf:Description></rdf:RDF></x:xmpmeta>";
const SYDNEY = { latitude: -33.8688, longitude: 151.2093 };

// The GPS directory of a block, read here and not by what wrote it.
function gpsOf(block) {
  const exif = openExif(block);
  const pointer = exif?.entries(exif.ifd0).find((entry) => exif.u16(entry) === 0x8825);
  if (pointer == null) return null;
  const out = {};
  for (const entry of exif.entries(exif.u32(pointer + 8))) {
    const [tag, count] = [exif.u16(entry), exif.u32(entry + 4)];
    if (tag === 1 || tag === 3) out[tag] = exif.tiff.toString("latin1", entry + 8, entry + 9);
    else if (count === 3) {
      const at = exif.u32(entry + 8);
      const [d, m, s] = [0, 8, 16].map((k) => exif.u32(at + k) / exif.u32(at + k + 4));
      out[tag] = d + m / 60 + s / 3600;
    } else out[tag] = true;
  }
  return out;
}

function assertAt(block, { latitude, longitude }) {
  const gps = gpsOf(block);
  assert.equal(gps[1], latitude < 0 ? "S" : "N");
  assert.equal(gps[3], longitude < 0 ? "W" : "E");
  assert.ok(Math.abs(gps[2] - Math.abs(latitude)) < 1e-6 && Math.abs(gps[4] - Math.abs(longitude)) < 1e-6, JSON.stringify(gps));
}

async function fixture(t, { location = SYDNEY, ...overrides } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "af-export-location-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const asked = [];
  const state = { location };
  const { encodeCopy } = register({
    ipcMain: { handle() {} }, media: {},
    commands: { readImageMetadata: async () => ({ camera_model: "Synthetic RAW", gps_latitude: 48.85, gps_longitude: 2.35 }) },
  });
  const exporter = createPhotoExporter({
    isAllowed: async () => true, getCatalogState: () => ({ currentCatalogPath: dir }), getUserDataPath: () => dir, encodeCopy,
    readSharingFields: async () => ({ camera_model: "X100VI", artist: "林晓" }),
    fileLocation: async (file) => { asked.push(file); return state.location; }, ...overrides,
  });
  const out = path.join(dir, "out");
  await fs.mkdir(out);
  const source = async (name, { gps = null, xmp = null } = {}) => {
    const file = path.join(dir, name);
    let image = sharp({ create: { width: 40, height: 24, channels: 3, background: "#3666df" } })
      .withExif({ IFD0: { Model: "X100VI", Software: "Kept" }, ...(gps ? { IFD3: gps } : {}) });
    if (xmp) image = image.withXmp(xmp);
    await image.toFile(file);
    return file;
  };
  const write = async (file, options = {}) => {
    const [{ version }] = await exporter.inspectBatch([file]);
    const result = await exporter.write({ source: file, folder: out, format: "jpeg", background: "#ffffff", version, ...options });
    assert.equal(result.problem, undefined);
    return { ...result, meta: await sharp(result.path).metadata() };
  };
  return { dir, asked, state, source, write, exporter };
}

test("a copy in every format says where the user put the photo; the photo stays as it is", async (t) => {
  const { source, write } = await fixture(t);
  for (const name of ["plain.jpg", "plain.png", "plain.webp"]) {
    for (const gps of [null, PARIS]) {
      const file = await source(name, { gps });
      const before = await fs.readFile(file);
      for (const format of ["jpeg", "png", "webp"]) {
        const { meta, path: saved } = await write(file, { format });
        assertAt(meta.exif, SYDNEY);
        // The altitude and the bearing the camera wrote were of the other place.
        assert.deepEqual([...exifTags(meta.exif).IFD3].sort(), [1, 2, 3, 4], `${name} → ${format}`);
        assert.match(meta.exif.toString("latin1"), /X100VI[\s\S]*Kept|Kept[\s\S]*X100VI/);
        await sharp(saved).raw().toBuffer();
        if (format === "png") assert.equal(readChunks(await fs.readFile(saved)).filter(({ type }) => type === "eXIf").length, 1);
      }
      assert.deepEqual(await fs.readFile(file), before);
    }
  }
});

test("the old place is gone from the copy's XMP and its bytes too", async (t) => {
  const { source, write } = await fixture(t);
  const { meta } = await write(await source("moved.jpg", { gps: PARIS, xmp: XMP }));
  assertAt(meta.exif, SYDNEY);
  assert.match(meta.xmp.toString(), /xmp:Rating="4"/);
  assert.doesNotMatch(meta.xmp.toString(), /GPS/);
});

test("no location set by hand: the copy says what the photo says", async (t) => {
  const { source, write } = await fixture(t, { location: null });
  assertAt((await write(await source("gps.jpg", { gps: PARIS }))).meta.exif, { latitude: 48.85, longitude: 2.35 });
  assert.equal(gpsOf((await write(await source("none.jpg"))).meta.exif), null);
});

test("Remove location, Credit only and Remove all leave it out, and don't ask for it", async (t) => {
  const { source, write, asked } = await fixture(t);
  const file = await source("private.jpg");
  for (const metadata of ["location", "credit", "strip"]) {
    const { meta } = await write(file, { metadata });
    assert.equal(meta.exif ? gpsOf(meta.exif) : null, null, metadata);
  }
  assert.deepEqual(asked, []);
});

test("a photo that would be copied byte for byte is written with the location", async (t) => {
  const { source, write, state } = await fixture(t);
  const file = await source("small.jpg");
  const options = { compression: { mode: "limit", bytes: 1e6, floor: 60, shrink: false } };
  const placed = await write(file, options);
  assertAt(placed.meta.exif, SYDNEY);
  state.location = null;
  assert.deepEqual(await fs.readFile((await write(file, options)).path), await fs.readFile(file));
});

test("a RAW's copy takes it over the RAW's own GPS", async (t) => {
  let render;
  const { dir, source, write } = await fixture(t, { rawEditSource: async () => ({ full: true, path: render }) });
  render = await source("render.jpg", { gps: PARIS });
  const raw = path.join(dir, "IMG_1.dng");
  await fs.writeFile(raw, "raw");
  const { meta } = await write(raw);
  assertAt(meta.exif, SYDNEY);
  assert.deepEqual([...exifTags(meta.exif).IFD3].sort(), [1, 2, 3, 4]);
  assert.match(meta.exif.toString("latin1"), /Synthetic RAW/);
});

test("a preview made before the photo was put somewhere else is not what gets saved", async (t) => {
  const { source, exporter, state, dir } = await fixture(t, { location: null });
  const file = await source("late.jpg");
  const [{ version }] = await exporter.inspectBatch([file]);
  const options = { source: file, folder: path.join(dir, "out"), format: "jpeg", background: "#ffffff", version };
  assert.equal((await exporter.preview({ ...options, id: "p1" }, 1)).problem, undefined);
  state.location = SYDNEY;
  const { path: saved } = await exporter.write({ ...options, id: "w1", previewId: "p1" }, 1);
  assertAt((await sharp(saved).metadata()).exif, SYDNEY);
});

test("ExifTool reads the place", async (t) => {
  const tool = path.join(__dirname, "../native/exiftool/exiftool");
  if (process.platform === "win32" || !await fs.stat(tool).catch(() => null)) return t.skip("no ExifTool here");
  const { source, write } = await fixture(t);
  const file = await source("tool.jpg", { gps: PARIS, xmp: XMP });
  for (const format of ["jpeg", "png", "webp"]) {
    const { path: saved } = await write(file, { format });
    const { stdout } = await promisify(execFile)(tool, ["-json", "-n", "-GPSLatitude", "-GPSLongitude", "-GPSAltitude", saved]);
    const [read] = JSON.parse(stdout);
    assert.ok(Math.abs(read.GPSLatitude - SYDNEY.latitude) < 1e-6 && Math.abs(read.GPSLongitude - SYDNEY.longitude) < 1e-6, stdout);
    assert.equal(read.GPSAltitude, undefined);
  }
});
