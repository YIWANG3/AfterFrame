const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const exifr = require("exifr");

const { register } = require("./overwrite");
const saveFile = require("./saveFile");
const { createHeldOriginals } = require("../heldOriginals");
const { createImageMetadataWriter } = require("../imageMetadata");

const SOURCE_FIELDS = { camera_make: "TestMake", camera_model: "TestCam X1", iso: 200 };
const XMP = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
  + '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/>'
  + '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

// The app's own parts, but for the sidecar: what it is told is in `refreshed`,
// with the file as it was at that moment.
function setup(t, { readSourceMetadata = async () => SOURCE_FIELDS, refresh = async () => ({ status: "refreshed" }) } = {}) {
  t.mock.method(console, "warn", () => {});
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-overwrite-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const photos = path.join(root, "photos");
  fs.mkdirSync(photos);
  const held = createHeldOriginals({ dir: path.join(root, "edit-originals"), isAllowed: async () => true });
  const { encodeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata });
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const refreshed = [];
  register({
    ipcMain,
    heldOriginals: held,
    encodeImageWithSourceMetadata,
    commands: {
      refreshOverwritten: (file) => { refreshed.push({ file, bytes: fs.readFileSync(file) }); return refresh(); },
    },
    services: {
      saveFile: saveFile.register({ ipcMain: { handle() {} }, dialogs: {}, rootDir: root, media: {} }),
    },
  });
  const page = new EventEmitter();
  const call = (channel, ...args) => handlers.get(`workspace:${channel}`)({ sender: page }, ...args);
  return {
    photos, refreshed, page,
    hold: (file) => call("hold-original", file),
    release: (id) => call("release-original", id),
    overwrite: (id, edit) => call("overwrite-original", id, edit),
  };
}

// Three grey columns: turning and mirroring show.
const COLUMNS = Buffer.from([10, 120, 230, 10, 120, 230]);
const columns = () => sharp(COLUMNS, { raw: { width: 3, height: 2, channels: 1 } });

async function grey(file) {
  const { data, info } = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => data[(y * info.width + x) * info.channels];
  return Array.from({ length: info.height }, (_, y) => Array.from({ length: info.width }, (_, x) => at(x, y)));
}

const solid = (color, width = 8, height = 6) => sharp({ create: { width, height, channels: 3, background: color } });

test("a canvas save replaces the opened file: new pixels, the old one's EXIF and XMP, upright", async (t) => {
  const { photos, refreshed, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.jpg");
  fs.writeFileSync(photo, await solid("#404040").withXmp(XMP).withMetadata({ orientation: 6 }).jpeg().toBuffer());
  const held = await hold(photo);

  const bytes = await solid("#c0c0c0", 6, 8).jpeg().toBuffer();
  const answer = await overwrite(held.id, { bytes: new Uint8Array(bytes).buffer });

  assert.deepEqual(answer, { path: photo, catalog: { status: "refreshed" } });
  assert.deepEqual(fs.readdirSync(photos), ["a.jpg"]);
  assert.equal((await grey(photo))[0][0] > 180, true);
  const meta = await sharp(fs.readFileSync(photo)).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [6, 8, 1]);
  assert.match(meta.xmp.toString("utf8"), /xmp:Rating="4"/);
  const exif = await exifr.parse(photo);
  assert.deepEqual([exif.Make, exif.Model, exif.ISO], ["TestMake", "TestCam X1", 200]);
  // Told once, with the new file in place.
  assert.deepEqual(refreshed.map((call) => call.file), [photo]);
  assert.ok(refreshed[0].bytes.equals(fs.readFileSync(photo)));
});

test("a second overwrite starts from the original's pixels, not the first one's", async (t) => {
  const { photos, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  const turned = [[10, 10], [120, 120], [230, 230]];

  await overwrite(held.id, { transform: { quarterTurns: 1 } });
  assert.deepEqual(await grey(photo), turned);
  await overwrite(held.id, { transform: { quarterTurns: 1 } });
  assert.deepEqual(await grey(photo), turned);
  await overwrite(held.id, { transform: { flipX: true, crop: { x: 0, y: 0, width: 2 / 3, height: 0.5 } } });
  assert.deepEqual(await grey(photo), [[230, 120]]);
});

test("a transform turns by the opened file's tag and writes none", async (t) => {
  const { photos, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().withMetadata({ orientation: 6 }).png().toBuffer());
  const held = await hold(photo);
  await overwrite(held.id, { transform: {} });
  assert.deepEqual(await grey(photo), [[10, 10], [120, 120], [230, 230]]);
  assert.equal((await sharp(fs.readFileSync(photo)).metadata()).orientation, 1);
});

for (const [name, format] of [["a.jpeg", "jpeg"], ["a.png", "png"], ["a.WEBP", "webp"]]) {
  test(`${name} stays a ${format}, either way it is rendered`, async (t) => {
    const { photos, hold, overwrite } = setup(t);
    const photo = path.join(photos, name);
    fs.writeFileSync(photo, await solid("#404040").toFormat(format).toBuffer());
    const held = await hold(photo);
    const formatNow = async () => (await sharp(fs.readFileSync(photo)).metadata()).format;
    await overwrite(held.id, { bytes: await solid("#c0c0c0").png().toBuffer() });
    assert.equal(await formatNow(), format);
    await overwrite(held.id, { transform: { flipX: true } });
    assert.equal(await formatNow(), format);
  });
}

test("a render that fails, or an old file whose metadata can't be read, changes nothing", async (t) => {
  const { photos, refreshed, hold, overwrite } = setup(t, {
    readSourceMetadata: async () => { throw new Error("the sidecar stopped"); },
  });
  const photo = path.join(photos, "a.jpg");
  const before = await solid("#404040").jpeg().toBuffer();
  fs.writeFileSync(photo, before);
  const held = await hold(photo);

  await assert.rejects(overwrite(held.id, { bytes: await solid("#c0c0c0").jpeg().toBuffer() }), /the sidecar stopped/);
  await assert.rejects(overwrite(held.id, { transform: { crop: { x: 2, y: 2, width: 1, height: 1 } } }));
  await assert.rejects(overwrite(held.id, {}), /Nothing to write/);
  assert.ok(fs.readFileSync(photo).equals(before));
  assert.deepEqual(fs.readdirSync(photos), ["a.jpg"]);
  assert.deepEqual(refreshed, []);
});

test("bytes that are no picture change nothing", async (t) => {
  const { photos, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.jpg");
  const before = await solid("#404040").jpeg().toBuffer();
  fs.writeFileSync(photo, before);
  const held = await hold(photo);
  await assert.rejects(overwrite(held.id, { bytes: Buffer.from("not a picture") }));
  assert.ok(fs.readFileSync(photo).equals(before));
});

test("a photo that is gone by then is not created", async (t) => {
  const { photos, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.jpg");
  fs.writeFileSync(photo, await solid("#404040").jpeg().toBuffer());
  const held = await hold(photo);
  fs.rmSync(photo);
  await assert.rejects(overwrite(held.id, { transform: { flipX: true } }), { code: "ENOENT" });
  assert.deepEqual(fs.readdirSync(photos), []);
});

test("a catalog that can't be refreshed doesn't fail the save", async (t) => {
  const { photos, hold, overwrite } = setup(t, { refresh: async () => { throw new Error("database is locked"); } });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  assert.deepEqual(await overwrite(held.id, { transform: { flipX: true } }), { path: photo, catalog: null });
  assert.deepEqual((await grey(photo))[0], [230, 120, 10]);
});

test("only a held photo is written, until it is released or its page closes", async (t) => {
  const { photos, page, hold, release, overwrite } = setup(t);
  const photo = path.join(photos, "a.png");
  const before = await columns().png().toBuffer();
  fs.writeFileSync(photo, before);
  const edit = { transform: { flipX: true } };
  for (const id of [undefined, "1", photo]) {
    await assert.rejects(async () => overwrite(id, edit), /no longer open/);
  }

  const released = await hold(photo);
  await release(released.id);
  await assert.rejects(async () => overwrite(released.id, edit), /no longer open/);

  const held = [];
  for (let i = 0; i < 3; i += 1) held.push(await hold(photo));
  assert.equal(page.listenerCount("destroyed"), 1);
  page.emit("destroyed");
  for (const { id } of held) await assert.rejects(async () => overwrite(id, edit), /no longer open/);
  assert.ok(fs.readFileSync(photo).equals(before));
});
