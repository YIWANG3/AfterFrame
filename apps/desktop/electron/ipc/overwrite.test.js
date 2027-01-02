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
const { fingerprintOf, writtenAs } = require("../editRecipes");
const { withExifBlock, withExifText } = require("../exif");

const SOURCE_FIELDS = { camera_make: "TestMake", camera_model: "TestCam X1", iso: 200 };
const XMP = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
  + '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/>'
  + '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

// The app's own parts, but for the sidecar: what it is told is in `refreshed`,
// with the file as it was at that moment. `refresh` gets the number of the call.
function setup(t, {
  readSourceMetadata = async () => SOURCE_FIELDS, refresh = async () => ({ status: "refreshed" }),
  refreshPausesMs = [], answerAfterMs = 5_000, openCatalog = () => "library", isAllowed = async () => true,
} = {}) {
  t.mock.method(console, "warn", () => {});
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-overwrite-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const photos = path.join(root, "photos");
  fs.mkdirSync(photos);
  const held = createHeldOriginals({ dir: path.join(root, "edit-originals"), isAllowed });
  const { encodeImageWithSourceMetadata, writeImageWithSourceMetadata } = createImageMetadataWriter({ readSourceMetadata });
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const refreshed = [];
  const broadcasts = [];
  const saves = saveFile.register({
    ipcMain, dialogs: {}, rootDir: root, media: {}, writeImageWithSourceMetadata, commands: { readImageMetadata: readSourceMetadata },
  });
  register({
    ipcMain,
    heldOriginals: held,
    encodeImageWithSourceMetadata,
    commands: {
      refreshOverwritten: (file, options) => {
        refreshed.push({ file, bytes: fs.readFileSync(file), ...options, asWasBytes: options.asWas && fs.readFileSync(options.asWas) });
        return refresh(refreshed.length);
      },
    },
    catalog: { path: openCatalog },
    agentBridge: { broadcastCatalogChanged: (...args) => broadcasts.push(args) },
    refreshPausesMs,
    answerAfterMs,
    services: { saveFile: saves },
  });
  const page = new EventEmitter();
  const call = (channel, ...args) => handlers.get(`workspace:${channel}`)({ sender: page }, ...args);
  return {
    photos, refreshed, broadcasts, page, heldOriginals: held, call, processAndSave: saves.processAndSave,
    hold: async (file) => call("hold-original", file, await call("file-version", file)),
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

  assert.deepEqual(answer, { path: photo, catalog: { status: "refreshed" }, fingerprint: await fingerprintOf(photo), width: 6, height: 8 });
  assert.deepEqual(fs.readdirSync(photos), ["a.jpg"]);
  assert.equal((await grey(photo))[0][0] > 180, true);
  const meta = await sharp(fs.readFileSync(photo)).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [6, 8, 1]);
  assert.match(meta.xmp.toString("utf8"), /xmp:Rating="4"/);
  const exif = await exifr.parse(photo);
  assert.deepEqual([exif.Make, exif.Model, exif.ISO], ["TestMake", "TestCam X1", 200]);
  // Told once, with the new file in place.
  assert.deepEqual(refreshed.map((call) => [call.file, call.patient]), [[photo, false]]);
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

// The canvas hands a WebP over as a PNG (render/encodeOutput.js): encoded here, once, at
// the quality the save asks for, as the fast path's is; 92 where it asks for none.
test("a WebP is encoded at the quality the save asks for, from the canvas's PNG and by the fast path", async (t) => {
  const { photos, hold, overwrite } = setup(t);
  const photo = path.join(photos, "a.webp");
  const noise = (w, h) => sharp(Buffer.from(Array.from({ length: w * h * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: w, height: h, channels: 3 } });
  fs.writeFileSync(photo, await noise(40, 30).webp({ lossless: true }).toBuffer());
  const held = await hold(photo);
  const decoded = async (input) => (await sharp(input).raw().toBuffer({ resolveWithObject: true })).data;
  const png = await noise(30, 40).png().toBuffer();

  const written = async (edit) => {
    await overwrite(held.id, edit);
    assert.equal((await sharp(fs.readFileSync(photo)).metadata()).format, "webp");
    return decoded(fs.readFileSync(photo));
  };
  const bytes = new Uint8Array(png).buffer;
  const at40 = await written({ bytes, quality: 40 });
  assert.ok(at40.equals(await decoded(await sharp(png).webp({ quality: 40 }).toBuffer())), "not one WebP pass at 40");
  assert.ok((await written({ bytes })).equals(await decoded(await sharp(png).webp({ quality: 92 }).toBuffer())), "not 92 where none is asked for");
  const turned40 = await written({ transform: { quarterTurns: 1 }, quality: 40 });
  const turned92 = await written({ transform: { quarterTurns: 1 } });
  assert.ok(!turned40.equals(turned92), "the fast path's quality is not the one asked for");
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
  await assert.rejects(overwrite(held.id, { transform: { crop: { x: 0, y: 0, width: NaN, height: 1 } } }));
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

// Either way through: straightening reads the photo twice, the first time into
// pixels that hold no metadata of their own.
const TURNS = [
  ["a turn", { quarterTurns: 1 }],
  ["straightening", { freeAngle: 3 }],
  ["straightening and a crop", { freeAngle: -4, flipX: true, crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } }],
];
for (const format of ["jpeg", "png", "webp"]) {
  for (const [what, transform] of TURNS) {
    test(`${what} of a ${format} keeps the EXIF, the XMP and the colours' own profile, and is upright`, async (t) => {
      const { photos, hold, overwrite } = setup(t);
      const photo = path.join(photos, `a.${format}`);
      fs.writeFileSync(photo, await solid("#e03020", 40, 30)
        .withMetadata({ orientation: 6, icc: "p3", exif: { IFD0: { Make: "TestMake" }, IFD2: { BodySerialNumber: "SN12345" } } })
        .withXmp(XMP).toFormat(format, { quality: 100, lossless: true }).toBuffer());
      const before = await sharp(fs.readFileSync(photo)).metadata();
      // The numbers in the file, not what they come to in sRGB.
      const middle = async () => {
        const { data, info } = await sharp(fs.readFileSync(photo), { ignoreIcc: true }).raw().toBuffer({ resolveWithObject: true });
        const at = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
        return [...data.subarray(at, at + 3)];
      };
      const colour = await middle();
      const held = await hold(photo);
      await overwrite(held.id, { transform });

      const after = await sharp(fs.readFileSync(photo)).metadata();
      assert.deepEqual([after.format, after.orientation], [format, 1]);
      assert.ok(after.icc.equals(before.icc), "another profile, or none");
      assert.match(after.xmp.toString("utf8"), /xmp:Rating="4"/);
      for (const value of ["TestMake", "SN12345"]) assert.ok(after.exif.includes(value), value);
      (await middle()).forEach((value, i) => assert.ok(Math.abs(value - colour[i]) <= 4, `${value} for ${colour[i]}`));
    });
  }
}

// Its profile says grey, with a gamma of its own, and what is written is RGB:
// a file with both would be read in other shades.
const GREY_PROFILE = "/System/Library/ColorSync/Profiles/Generic Gray Profile.icc";
test("a grey photo with a profile of its own keeps its shades", { skip: !fs.existsSync(GREY_PROFILE) }, async (t) => {
  const { photos, hold, overwrite } = setup(t);
  for (const transform of [{ quarterTurns: 1 }, { freeAngle: 3 }]) {
    const photo = path.join(photos, `a${transform.freeAngle ?? 0}.jpg`);
    fs.writeFileSync(photo, await solid("#606060", 40, 30).toColourspace("b-w").withIccProfile(GREY_PROFILE, { attach: true }).jpeg().toBuffer());
    const shown = async () => (await sharp(fs.readFileSync(photo)).extract({ left: 15, top: 15, width: 1, height: 1 })
      .toColourspace("srgb").raw().toBuffer())[0];
    const before = await shown();
    const held = await hold(photo);
    await overwrite(held.id, { transform });
    const { icc } = await sharp(fs.readFileSync(photo)).metadata();
    assert.notEqual(icc?.toString("latin1", 16, 20), "GRAY");
    assert.ok(Math.abs((await shown()) - before) <= 3, `${await shown()} for ${before}`);
  }
});

test("the photo as it was opened comes back byte for byte", async (t) => {
  const { photos, hold, overwrite, refreshed } = setup(t);
  const photo = path.join(photos, "a.jpg");
  const before = await solid("#404040").withXmp(XMP).withMetadata({ orientation: 6 }).jpeg({ quality: 71 }).toBuffer();
  fs.writeFileSync(photo, before);
  const held = await hold(photo);
  await overwrite(held.id, { transform: { flipX: true } });
  assert.ok(!fs.readFileSync(photo).equals(before));
  await overwrite(held.id, { original: true });
  assert.ok(fs.readFileSync(photo).equals(before));
  assert.equal(refreshed.length, 2);
});

test("a photo another program wrote meanwhile is not overwritten", async (t) => {
  const { photos, refreshed, hold, overwrite, call } = setup(t);
  const photo = path.join(photos, "a.png");
  const edit = { transform: { flipX: true } };
  const theirs = await solid("#00ff00", 20, 10).png().toBuffer();

  // Between the editor's load and its first overwrite.
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const version = await call("file-version", photo);
  fs.writeFileSync(photo, theirs);
  assert.deepEqual(await call("hold-original", photo, version), { refused: "changed" });

  // Between two overwrites of one editor.
  const held = await hold(photo);
  assert.ok((await overwrite(held.id, edit)).path);
  fs.writeFileSync(photo, await columns().png().toBuffer());
  assert.deepEqual(await overwrite(held.id, edit), { refused: "changed" });
  assert.deepEqual((await grey(photo))[0], [10, 120, 230]);
  assert.equal(refreshed.length, 1);
  assert.deepEqual(fs.readdirSync(photos), ["a.png"]);
});

test("a photo that is written while the overwrite of it is rendered is not overwritten", async (t) => {
  const { photos, heldOriginals, hold, overwrite } = setup(t, {
    readSourceMetadata: async () => {
      fs.writeFileSync(path.join(photos, "a.jpg"), theirs);
      return SOURCE_FIELDS;
    },
  });
  const photo = path.join(photos, "a.jpg");
  fs.writeFileSync(photo, await solid("#404040").jpeg().toBuffer());
  const theirs = await solid("#00ff00", 20, 10).jpeg().toBuffer();
  const held = await hold(photo);
  assert.deepEqual(await overwrite(held.id, { bytes: await solid("#c0c0c0").jpeg().toBuffer() }), { refused: "changed" });
  assert.ok(fs.readFileSync(photo).equals(theirs));
  assert.deepEqual(fs.readdirSync(photos), ["a.jpg"]);
  assert.equal(heldOriginals.isTakingIn(photo), false);
});

test("opened again while it is overwritten: that editor has the old picture, and is refused", async (t) => {
  const { photos, hold, overwrite, call } = setup(t);
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  const version = await call("file-version", photo); // the second editor loads
  const overwriting = overwrite(held.id, { transform: { flipX: true } });
  assert.deepEqual(await call("hold-original", photo, version), { refused: "changed" });
  await overwriting;
  assert.ok((await hold(photo)).id);
});

test("a picture that would come back as another kind is refused, by name", async (t) => {
  const { photos, hold } = setup(t);
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await solid("#404040").toColourspace("rgb16").png().toBuffer());
  assert.deepEqual(await hold(photo), { refused: "depth" });
});

test("while the catalog takes a photo in, what reads changed files leaves it alone", async (t) => {
  let finish;
  const { photos, heldOriginals, hold, overwrite } = setup(t, {
    refresh: () => new Promise((resolve) => { finish = resolve; }),
  });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  assert.equal(heldOriginals.isTakingIn(photo), false);
  const overwriting = overwrite(held.id, { transform: { flipX: true } });
  while (!finish) await new Promise(setImmediate);
  assert.equal(heldOriginals.isTakingIn(photo), true);
  finish({ status: "refreshed" });
  await overwriting;
  assert.equal(heldOriginals.isTakingIn(photo), false);
});

test("the catalog gets the file as it was with the first overwrite it takes in, and not after", async (t) => {
  const { photos, refreshed, hold, overwrite } = setup(t, {
    refresh: async (call) => { if (call === 1) throw new Error("database is locked"); return { status: "refreshed" }; },
  });
  const photo = path.join(photos, "a.png");
  const before = await columns().png().toBuffer();
  fs.writeFileSync(photo, before);
  const held = await hold(photo);
  for (let i = 0; i < 3; i += 1) await overwrite(held.id, { transform: { quarterTurns: i } });
  assert.deepEqual(refreshed.map((call) => call.asWas), [held.path, held.path, null]);
  assert.ok(refreshed.every((call) => !call.asWas || call.asWasBytes.equals(before)));
});

test("a busy catalog is asked again, by a process that waits, and is up to date after all", async (t) => {
  const { photos, refreshed, broadcasts, hold, overwrite } = setup(t, {
    refreshPausesMs: [1, 1, 1],
    refresh: async (call) => {
      if (call < 3) throw new Error("database is locked");
      return { status: "refreshed", asset_id: "image_1" };
    },
  });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  const answer = await overwrite(held.id, { transform: { flipX: true } });
  assert.deepEqual(answer.catalog, { status: "refreshed", asset_id: "image_1" });
  assert.deepEqual(refreshed.map((call) => call.patient), [false, true, true]);
  assert.deepEqual(broadcasts, [], "the answer says it");
});

test("one that stays busy past the answer is told of when it is up to date", async (t) => {
  let unlock;
  const { photos, heldOriginals, broadcasts, hold, release, overwrite } = setup(t, {
    refreshPausesMs: [1], answerAfterMs: 20,
    refresh: async (call) => {
      if (call === 1) throw new Error("database is locked");
      await new Promise((resolve) => { unlock = resolve; });
      return { status: "refreshed", asset_id: "image_1" };
    },
  });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  assert.deepEqual(await overwrite(held.id, { transform: { flipX: true } }), { path: photo, catalog: null, ...(await writtenAs(photo)) });
  assert.equal(heldOriginals.isTakingIn(photo), true);
  // The editor closes: its copy is what the catalog is still to read from.
  const released = release(held.id);
  while (!unlock) await new Promise(setImmediate);
  assert.equal(fs.existsSync(held.path), true);
  unlock();
  await released;
  assert.equal(fs.existsSync(held.path), false);
  assert.deepEqual(broadcasts, [["assets", { reason: "overwrite", ids: ["image_1"] }]]);
  assert.equal(heldOriginals.isTakingIn(photo), false);
});

test("another library opened meanwhile is not asked about the photo", async (t) => {
  let library = "library";
  const { photos, refreshed, hold, overwrite } = setup(t, {
    refreshPausesMs: [1, 1], openCatalog: () => library,
    refresh: async () => { library = "another"; throw new Error("database is locked"); },
  });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  assert.equal((await overwrite(held.id, { transform: { flipX: true } })).catalog, null);
  assert.equal(refreshed.length, 1);
});

// ── A saved file, edited again from its photo ────────────────────────────────

// A Display P3 photo with an orientation tag, a file cut from it, and that one opened with
// the photo as what it is read from. `author`: the photo's, in its EXIF.
const AUTHOR = "林晓";
async function editedAgain(t, options, format = "jpeg", author = AUTHOR) {
  // Each file has metadata of its own, as the copy of the saved one would be read too.
  const app = setup(t, { readSourceMetadata: async (file) => ({ ...SOURCE_FIELDS, camera_model: path.basename(file) }), ...options });
  const photo = path.join(app.photos, "photo.jpg");
  const output = path.join(app.photos, `photo edited.${format}`);
  const pixels = Buffer.from(Array.from({ length: 60 * 40 * 3 }, (_, i) => (i * 7919) % 251));
  const taken = await sharp(pixels, { raw: { width: 60, height: 40, channels: 3 } })
    .withMetadata({ orientation: 6, icc: "p3", exif: { IFD0: { Make: "TestMake" } } }).withXmp(XMP).jpeg({ quality: 100 }).toBuffer();
  fs.writeFileSync(photo, await withExifBlock(taken, withExifText((await sharp(taken).metadata()).exif, { artist: author })));
  await app.processAndSave({ sourcePath: photo, savePath: output, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } });
  const held = await app.hold(output);
  return { ...app, photo, output, held, from: { path: photo, version: await app.call("file-version", photo), metadataPath: null, metadataVersion: null } };
}

const hasAuthor = async (file) => (await sharp(fs.readFileSync(file)).metadata()).exif.includes(Buffer.from(`${AUTHOR}\0`));

for (const format of ["jpeg", "png", "webp"]) {
  test(`a ${format} edited again from its photo is what a Save As of the edit is, byte for byte, either way it is rendered`, async (t) => {
    const { photos, output, held, from, overwrite, processAndSave, call } = await editedAgain(t, {}, format);
    const saveAs = path.join(photos, `save as.${format}`);
    for (const transform of [{ quarterTurns: 1 }, { freeAngle: 3, crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } }]) {
      await processAndSave({ sourcePath: from.path, savePath: saveAs, ...transform, quality: 81 });
      const answer = await overwrite(held.id, { transform, quality: 81, from });
      assert.ok(fs.readFileSync(output).equals(fs.readFileSync(saveAs)), JSON.stringify(transform));
      assert.ok(await hasAuthor(output), JSON.stringify(transform));
      assert.deepEqual([answer.width, answer.height], Object.values(await sharp(fs.readFileSync(saveAs)).metadata().then(({ width, height }) => ({ width, height }))));
    }
    const drawn = await solid("#c0c0c0", 30, 20)[format === "jpeg" ? "jpeg" : "png"]().toBuffer();
    const bytes = new Uint8Array(drawn).buffer;
    await call("save-image", saveAs, bytes, from.path, { quality: 81 });
    await overwrite(held.id, { bytes, quality: 81, from });
    assert.ok(fs.readFileSync(output).equals(fs.readFileSync(saveAs)), "drawn on a canvas");
    assert.ok(await hasAuthor(output), "drawn on a canvas");
  });
}

test("a RAW's edit has the RAW's EXIF when it is edited again, as its Save As has", async (t) => {
  const { photos, output, held, from, overwrite, processAndSave, call } = await editedAgain(t, {
    readSourceMetadata: async (file) => ({
      ...SOURCE_FIELDS, ...(path.extname(file) === ".dng" ? { camera_model: "The RAW's", artist: AUTHOR } : { camera_model: "The render's" }),
    }),
  }, "jpeg", null);
  const metadataPath = path.join(photos, "photo.dng");
  fs.writeFileSync(metadataPath, "a RAW");
  const saveAs = path.join(photos, "save as.jpeg");
  const ofTheRaw = { ...from, version: null, metadataPath, metadataVersion: await call("file-version", metadataPath) };
  const sameAsSaveAs = async (edit) => {
    assert.equal((await overwrite(held.id, { ...edit, quality: 81, from: ofTheRaw })).path, output);
    assert.ok(fs.readFileSync(output).equals(fs.readFileSync(saveAs)));
    assert.equal((await exifr.parse(output)).Model, "The RAW's");
    assert.ok(await hasAuthor(output));
  };
  await processAndSave({ sourcePath: from.path, savePath: saveAs, metadataPath, quarterTurns: 1, quality: 81 });
  await sameAsSaveAs({ transform: { quarterTurns: 1 } });
  const bytes = await solid("#c0c0c0", 30, 20).jpeg().toBuffer();
  await call("save-image", saveAs, bytes, from.path, { quality: 81, exifPath: metadataPath });
  await sameAsSaveAs({ bytes });
  // A render that is asked for has another date, and nothing is said of its version.
  fs.utimesSync(from.path, 1, 1);
  assert.equal((await overwrite(held.id, { bytes, from: ofTheRaw })).refused, undefined);
  fs.writeFileSync(metadataPath, "another RAW");
  assert.deepEqual(await overwrite(held.id, { bytes, from: ofTheRaw }), { refused: "changed" });
});

// Edited again on a repaint of its photo, or on another picture that was made of it: that
// one's pixels, upright as they are, and the photo's own EXIF, whose turn is not theirs.
test("an edit on a picture that was made of the photo has its pixels and the photo's EXIF, as its Save As has", async (t) => {
  const { photos, photo, output, held, from, overwrite, processAndSave, call } = await editedAgain(t);
  const repaint = path.join(photos, "photo_repaint.png");
  const drawn = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#208040" } }).png().toBuffer();
  fs.writeFileSync(repaint, drawn);
  const onRepaint = { path: repaint, version: await call("file-version", repaint), metadataPath: photo, metadataVersion: from.version };
  const saveAs = path.join(photos, "save as.jpeg");
  const looksRight = async (width, height) => {
    assert.ok(fs.readFileSync(output).equals(fs.readFileSync(saveAs)));
    const meta = await sharp(fs.readFileSync(output)).metadata();
    assert.deepEqual([meta.width, meta.height, meta.orientation ?? 1], [width, height, 1]);
    assert.ok(await hasAuthor(output));
    const [r, g, b] = await sharp(fs.readFileSync(output)).raw().toBuffer();
    for (const [is, was] of [[r, 0x20], [g, 0x80], [b, 0x40]]) assert.ok(Math.abs(is - was) <= 2, `${[r, g, b]}`);
  };
  const crop = { x: 0, y: 0, width: 1, height: 0.5 };
  await processAndSave({ sourcePath: repaint, savePath: saveAs, metadataPath: photo, crop, quality: 81 });
  await overwrite(held.id, { transform: { crop }, quality: 81, from: onRepaint });
  await looksRight(30, 20);
  await call("save-image", saveAs, drawn, repaint, { quality: 81, exifPath: photo });
  await overwrite(held.id, { bytes: drawn, quality: 81, from: onRepaint });
  await looksRight(30, 40);

  // The photo's file gone, the file as it was opened has the same, by its copy.
  const copy = { ...onRepaint, metadataPath: held.path, metadataVersion: await call("file-version", held.path) };
  fs.renameSync(photo, `${photo}.moved`);
  assert.deepEqual(await overwrite(held.id, { bytes: drawn, quality: 81, from: onRepaint }), { refused: "changed" });
  await overwrite(held.id, { bytes: drawn, quality: 81, from: copy });
  assert.ok(await hasAuthor(output));
  fs.renameSync(`${photo}.moved`, photo);

  // Each is held to its own version.
  const before = fs.readFileSync(output);
  fs.writeFileSync(repaint, await solid("#ff0000", 30, 40).png().toBuffer());
  for (const known of [onRepaint, copy]) assert.deepEqual(await overwrite(held.id, { transform: { crop }, from: known }), { refused: "changed" });
  assert.ok(fs.readFileSync(output).equals(before));
});

test("a photo whose metadata can't be read is no reason not to save, where another file is replaced", async (t) => {
  const { output, held, from, overwrite } = await editedAgain(t, { readSourceMetadata: async () => { throw new Error("the sidecar stopped"); } });
  assert.equal((await overwrite(held.id, { bytes: await solid("#c0c0c0").jpeg().toBuffer(), from })).path, output);
});

test("nothing is written where the photo is another by now, whenever that was", async (t) => {
  const theirs = await solid("#00ff00", 20, 10).jpeg().toBuffer();
  const { photo, output, held, from, overwrite, call, refreshed, heldOriginals } = await editedAgain(t);
  const before = fs.readFileSync(output);
  const edit = { bytes: await solid("#c0c0c0").jpeg().toBuffer(), from };
  // Between its reading and the file's writing. Not while it is read: libvips has it mapped
  // then, and one that is cut short under it ends the process.
  const { startTakingIn } = heldOriginals;
  t.mock.method(heldOriginals, "startTakingIn", (hold) => {
    fs.writeFileSync(photo, theirs);
    return startTakingIn(hold);
  }, { times: 1 });
  assert.deepEqual(await overwrite(held.id, edit), { refused: "changed" });
  assert.deepEqual(await overwrite(held.id, edit), { refused: "changed" });
  // Without its version nothing says that it is the one, of itself or by another's.
  for (const version of [undefined, null]) assert.deepEqual(await overwrite(held.id, { ...edit, from: { path: photo, version } }), { refused: "changed" });
  const other = path.join(path.dirname(photo), "other.jpg");
  fs.writeFileSync(other, theirs);
  const metadata = { metadataPath: other, metadataVersion: await call("file-version", other) };
  assert.deepEqual(await overwrite(held.id, { ...edit, from: { path: photo, ...metadata } }), { refused: "changed" });
  assert.ok(fs.readFileSync(photo).equals(theirs));
  fs.rmSync(photo);
  for (const gone of [edit, { transform: { flipX: true }, from }]) assert.deepEqual(await overwrite(held.id, gone), { refused: "changed" });
  assert.ok(fs.readFileSync(output).equals(before));
  assert.deepEqual(refreshed, []);
  assert.equal(heldOriginals.isTakingIn(output), false);
});

test("a photo is read only where the library may show it", async (t) => {
  const { photos, output, held, from, overwrite, call } = await editedAgain(t, { isAllowed: async (file) => path.basename(file) !== "secret.jpg" });
  const secret = path.join(photos, "secret.jpg");
  fs.copyFileSync(from.path, secret);
  const version = [secret, fs.statSync(secret).size, Math.floor(fs.statSync(secret).mtimeMs)].join("|");
  assert.equal(await call("file-version", secret), null);
  const before = fs.readFileSync(output);
  assert.deepEqual(await overwrite(held.id, { transform: { flipX: true }, from: { path: secret, version } }), { refused: "changed" });
  await assert.rejects(overwrite(held.id, { transform: { flipX: true }, from: { path: secret, version: null, metadataPath: from.path, metadataVersion: from.version } }), /Not a picture of this library/);
  assert.ok(fs.readFileSync(output).equals(before));
});

test("a saved file another program wrote after it was looked at is not overwritten from its photo either", async (t) => {
  const { output, from, overwrite, call, hold } = await editedAgain(t);
  const version = await call("file-version", output); // getEditRecipe's, of before it compared
  fs.writeFileSync(output, await solid("#00ff00", 20, 10).jpeg().toBuffer());
  assert.deepEqual(await call("hold-original", output, version), { refused: "changed" });
  const held = await hold(output);
  fs.writeFileSync(output, await solid("#0000ff", 20, 10).jpeg().toBuffer());
  assert.deepEqual(await overwrite(held.id, { transform: { flipX: true }, from }), { refused: "changed" });
});

test("the saved file as it was opened is not what its photo is without the edit", async (t) => {
  const { output, held, from, overwrite } = await editedAgain(t);
  const before = fs.readFileSync(output);
  await assert.rejects(overwrite(held.id, { original: true, from }), /can't be put back/);
  assert.ok(fs.readFileSync(output).equals(before));
});

// ── The recipe goes with the refresh ─────────────────────────────────────────

const recipe = (doc) => ({ kind: "afterframe.edit-recipe", v: 1, doc, file: { format: "png", quality: 92, slice: null } });

test("the catalog gets the recipe with what was written in it, each time it is asked", async (t) => {
  const { photos, refreshed, hold, overwrite } = setup(t, {
    refreshPausesMs: [1, 1],
    refresh: async (call) => { if (call < 3) throw new Error("database is locked"); return { status: "refreshed", edit_recipe: { stored: true } }; },
  });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  const answer = await overwrite(held.id, { transform: { quarterTurns: 1 }, recipe: recipe("one") });
  const file = { format: "png", quality: 92, slice: null, fingerprint: await fingerprintOf(photo), width: 2, height: 3 };
  assert.deepEqual(refreshed.map(({ editRecipe }) => editRecipe), Array(3).fill({ ...recipe("one"), file }));
  assert.deepEqual(answer.catalog.edit_recipe, { stored: true });
  await overwrite(held.id, { transform: { quarterTurns: 1 } });
  assert.equal(refreshed[3].editRecipe, null, "one without a recipe has none");
});

test("a refresh that is still waiting gives way to a newer overwrite's, and never comes after it", async (t) => {
  // The first one's pause is over when the test says so, however slow the machine is.
  const PAUSE_MS = 30;
  let endPause;
  const { setTimeout: later } = globalThis;
  t.mock.method(globalThis, "setTimeout", (run, ms, ...rest) => (ms === PAUSE_MS ? void (endPause = run) : later(run, ms, ...rest)));
  let turnAway;
  const { photos, refreshed, hold, release, overwrite } = setup(t, {
    refreshPausesMs: [PAUSE_MS, PAUSE_MS],
    refresh: (call) => (call === 1 ? new Promise((_resolve, reject) => { turnAway = () => reject(new Error("database is locked")); })
      : Promise.resolve({ status: "refreshed", asset_id: "image_1", call })),
  });
  const photo = path.join(photos, "a.png");
  const before = await columns().png().toBuffer();
  fs.writeFileSync(photo, before);
  const first = await hold(photo);
  const overwriting = overwrite(first.id, { transform: { quarterTurns: 1 }, recipe: recipe("older") });
  while (!turnAway) await new Promise(setImmediate);
  // Another window's, which closes while the first one's is still to be asked again.
  turnAway();
  while (!endPause) await new Promise(setImmediate);
  const released = release(first.id);
  const second = await hold(photo);
  const newer = await overwrite(second.id, { transform: { flipX: true }, recipe: recipe("newer") });
  endPause();
  const older = await overwriting;
  await released;
  assert.deepEqual(refreshed.map(({ editRecipe }) => editRecipe.doc), ["older", "newer"]);
  assert.deepEqual([older.catalog, newer.catalog], [newer.catalog, { status: "refreshed", asset_id: "image_1", call: 2 }], "one answer for both");
  // The catalog has read neither: what the photo was is the first one's copy.
  assert.equal(refreshed[1].asWas, first.path);
  assert.ok(refreshed[1].asWasBytes.equals(before));
});

test("one file under two names", async (t) => {
  const { photos, call } = setup(t);
  const photo = path.join(photos, "a.png");
  const other = path.join(photos, "b.png");
  fs.writeFileSync(photo, "a");
  fs.writeFileSync(other, "a");
  const same = (name) => call("is-same-file", path.join(photos, name), photo);
  assert.equal(await same("a.png"), true);
  assert.equal(await same(path.join("..", "photos", "a.png")), true);
  assert.equal(await same("b.png"), false);
  assert.equal(await same("gone.png"), false);
  fs.linkSync(photo, path.join(photos, "hard.png"));
  assert.equal(await same("hard.png"), true);
  fs.symlinkSync(photos, path.join(photos, "folder"), "junction");
  assert.equal(await same(path.join("folder", "a.png")), true);
  assert.equal(await same(path.join("folder", "b.png")), false);
});

test("a catalog that can't be refreshed doesn't fail the save", async (t) => {
  const { photos, hold, overwrite } = setup(t, { refresh: async () => { throw new Error("database is locked"); } });
  const photo = path.join(photos, "a.png");
  fs.writeFileSync(photo, await columns().png().toBuffer());
  const held = await hold(photo);
  assert.deepEqual(await overwrite(held.id, { transform: { flipX: true } }), { path: photo, catalog: null, ...(await writtenAs(photo)) });
  assert.deepEqual((await grey(photo))[0], [230, 120, 10]);
});

test("only a held photo is written, until it is released or its page closes or is loaded again", async (t) => {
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

  for (const [name, ...args] of [["did-start-navigation", {}, "file:///index.html", false, true], ["render-process-gone"], ["destroyed"]]) {
    const held = [];
    for (let i = 0; i < 3; i += 1) held.push(await hold(photo));
    assert.equal(page.listenerCount(name), 1);
    page.emit(name, ...args);
    for (const { id } of held) await assert.rejects(async () => overwrite(id, edit), /no longer open/, name);
  }
  assert.ok(fs.readFileSync(photo).equals(before));
});
