// What the editor decodes, as the main process answers it: the stored raster
// and its orientation from the one file Chromium opens, and a key that changes
// when the picture does and not when a cache is touched or rebuilt.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const sharp = require("sharp");
const { createTranscoder } = require("../media/protocol");
const { cacheName, writeRenderer } = require("../rawEditSource");
const { d4Dims, d4FromExif } = require("../../shared/editGeometry.mjs");
const {
  register, fileIdentity, renditionKey, imageHeader, orientationOf, TRANSCODER_VERSION, RAW_RENDER_VERSION,
} = require("./renditionInfo");

const HEIC = path.join(__dirname, "..", "..", "e2e", "fixtures", "heic", "iphone-style.heic");
const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8];

const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex");
const fill = (width, height) => sharp({ create: { width, height, channels: 3, background: "#336699" } });
const picture = (format, orientation, width = 60, height = 40) => {
  const image = fill(width, height).toFormat(format);
  return (orientation ? image.withMetadata({ orientation }) : image).toBuffer();
};
// The doc's identity of a file: realpath | size | floor(mtimeMs).
const identity = (file) => {
  const real = fs.realpathSync.native(file);
  const stat = fs.statSync(real);
  return `${real}|${stat.size}|${Math.floor(stat.mtimeMs)}`;
};
const setTime = (file, ms) => fs.utimesSync(file, new Date(ms), new Date(ms));

// A registered handler over a throwaway photo folder and userData; by default
// everything is allowed and nothing may be transcoded.
function setup(t, { transcodeToJpeg, isAllowed = async () => true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-rendition-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const userData = path.join(dir, "userData");
  fs.mkdirSync(userData);
  const handlers = new Map();
  const held = new Map(); // the editor's copies: path → identity of the original
  const service = register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    media: { isAllowedMediaPathLoaded: isAllowed },
    transcodeToJpeg: transcodeToJpeg || (async (file) => assert.fail(`transcoded ${file}`)),
    getUserDataPath: () => userData,
    heldOriginals: { identityOf: (file) => held.get(file) || null },
  });
  const file = (...segments) => {
    const full = path.join(dir, ...segments);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    return full;
  };
  const write = async (name, content) => {
    const full = file(...name.split("/"));
    fs.writeFileSync(full, await content);
    return full;
  };
  return { dir, userData, file, write, service, held, info: (options) => handlers.get("workspace:rendition-info")({}, options) };
}

test("a JPEG tag 6 answers its stored raster and its own tag; the key is the file's identity and the tag", async (t) => {
  const { write, info, service } = setup(t);
  const photo = await write("IMG_0001.JPG", picture("jpeg", 6));
  const answer = await info({ path: photo });
  assert.deepEqual(answer, {
    renditionKey: sha1(`${identity(photo)}|6`),
    orientation: 6, W0: 60, H0: 40, decodedPath: photo,
  });
  assert.deepEqual(await info({ path: photo }), answer, "the same on a second call");
  assert.deepEqual(await service({ path: photo }), answer, "the same to the main process (host.services)");
});

test("the key follows the file: its mtime, its bytes, or its tag alone", async (t) => {
  const { write, info } = setup(t);
  const at = Date.now() - 60_000;
  const photo = await write("IMG_0001.jpg", picture("jpeg", 6));
  setTime(photo, at);
  const before = await info({ path: photo });

  setTime(photo, at + 2_000);
  assert.notEqual((await info({ path: photo })).renditionKey, before.renditionKey);

  // The tag rewritten in place by something that keeps the size and the time.
  const turned = await picture("jpeg", 8);
  assert.equal(turned.length, fs.statSync(photo).size);
  fs.writeFileSync(photo, turned);
  setTime(photo, at);
  const retagged = await info({ path: photo });
  assert.equal(retagged.orientation, 8);
  assert.notEqual(retagged.renditionKey, before.renditionKey);

  fs.writeFileSync(photo, await picture("jpeg", 6, 80, 40));
  setTime(photo, at);
  const replaced = await info({ path: photo });
  assert.deepEqual([replaced.W0, replaced.H0], [80, 40]);
  assert.notEqual(replaced.renditionKey, before.renditionKey);
});

// libvips keeps a WebP it opened by path: it goes on answering the old size, and
// on Windows the file could not be replaced, or the folder deleted after the
// test. The last is WebP bytes under another name.
for (const [name, format] of [
  ["a.jpg", "jpeg"], ["a.png", "png"], ["a.gif", "gif"], ["a.avif", "avif"], ["a.webp", "webp"], ["b.jpg", "webp"],
]) {
  test(`a ${format} (${name}) replaced by another answers the new one's size`, async (t) => {
    const { write, info } = setup(t);
    const keys = new Set();
    const photo = await write(name, picture(format, null, 60, 40));
    for (const [i, [width, height]] of [[60, 40], [80, 30], [33, 44]].entries()) {
      const bytes = await picture(format, null, width, height);
      if (i === 1) fs.writeFileSync(photo, bytes); // in place
      if (i === 2) fs.renameSync(await write("next", bytes), photo); // another file moved over it
      setTime(photo, Date.now() - 60_000 + i * 2_000);
      const answer = await info({ path: photo });
      assert.deepEqual([answer.W0, answer.H0], [width, height]);
      keys.add(answer.renditionKey);
    }
    assert.equal(keys.size, 3);
  });
}

test("the editor's copy of a photo it is overwriting is the same picture, whatever becomes of the photo", async (t) => {
  const { write, info, held } = setup(t);
  const photo = await write("a.jpg", picture("jpeg", 6));
  const before = await info({ path: photo });
  const copy = await write("held/a.jpg", picture("jpeg", 6));
  held.set(copy, await fileIdentity(photo));
  assert.deepEqual(await info({ path: copy }), { ...before, decodedPath: copy });

  fs.writeFileSync(photo, await picture("jpeg", null, 80, 40));
  assert.equal((await info({ path: copy })).renditionKey, before.renditionKey);
  assert.notEqual((await info({ path: photo })).renditionKey, before.renditionKey);
});

test("two paths to one file are one picture", async (t) => {
  const { dir, write, info } = setup(t);
  const photo = await write("real/a.jpg", picture("jpeg", 6));
  fs.symlinkSync(path.join(dir, "real"), path.join(dir, "link"), "junction");
  const linked = path.join(dir, "link", "a.jpg");
  const answer = await info({ path: linked });
  assert.equal(answer.renditionKey, (await info({ path: photo })).renditionKey);
  assert.equal(answer.decodedPath, linked, "the path media:// serves is the one it was asked about");
});

for (const format of ["jpeg", "png"]) {
  test(`every EXIF orientation of a ${format}: its tag turns the stored raster into the upright one`, async (t) => {
    const { write, info } = setup(t);
    for (const orientation of ORIENTATIONS) {
      const photo = await write(`o${orientation}.${format}`, picture(format, orientation));
      const answer = await info({ path: photo });
      assert.deepEqual([answer.orientation, answer.W0, answer.H0], [orientation, 60, 40], `tag ${orientation}`);
      const { info: upright } = await sharp(photo).rotate().toBuffer({ resolveWithObject: true });
      assert.deepEqual(
        d4Dims(d4FromExif(answer.orientation), answer.W0, answer.H0),
        { w: upright.width, h: upright.height }, `tag ${orientation}`,
      );
    }
  });
}

test("a photo with no tag, or one that means nothing, is upright", async (t) => {
  const { write, info } = setup(t);
  assert.equal((await info({ path: await write("plain.jpg", picture("jpeg")) })).orientation, 1);
  assert.equal((await info({ path: await write("plain.gif", picture("gif")) })).orientation, 1);
  const bytes = await picture("jpeg", 6);
  const entry = bytes.indexOf(Buffer.from([0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00])); // Orientation, one SHORT: 6
  assert.ok(entry > 0);
  for (const tag of [0, 9, 255]) {
    bytes[entry + 8] = tag;
    assert.equal((await info({ path: await write(`tag${tag}.jpg`, bytes) })).orientation, 1, `tag ${tag}`);
  }
});

test("a photo past sharp's pixel limit is measured all the same", async (t) => {
  const { write, info } = setup(t);
  // 400 MP on paper: a small PNG whose IHDR says so (only the header is read).
  const bytes = await picture("png");
  bytes.writeUInt32BE(20_000, 16);
  bytes.writeUInt32BE(20_000, 20);
  bytes.writeUInt32BE(zlib.crc32(bytes.subarray(12, 29)), 29);
  const answer = await info({ path: await write("huge.png", bytes) });
  assert.deepEqual([answer?.W0, answer?.H0], [20_000, 20_000]);
});

test("a WebP's tag is not reported: Chromium does not apply it", async (t) => {
  const { write, info } = setup(t);
  const photo = await write("a.webp", picture("webp", 6));
  assert.equal((await sharp(fs.readFileSync(photo)).metadata()).orientation, 6, "the file has one"); // from memory: see imageHeader
  const answer = await info({ path: photo });
  assert.deepEqual([answer.orientation, answer.W0, answer.H0], [1, 60, 40]);
  assert.equal(answer.renditionKey, sha1(`${identity(photo)}|1`));
});

// The one rule: the main process's saves turn a photo by it too (./saveFile.js).
test("orientationOf is the tag, but none for a WebP and none that means nothing", () => {
  assert.equal(orientationOf({ format: "jpeg", orientation: 6 }), 6);
  assert.equal(orientationOf({ format: "png", orientation: 8 }), 8);
  assert.equal(orientationOf({ format: "webp", orientation: 6 }), 1);
  assert.equal(orientationOf({ format: "jpeg" }), 1);
});

test("an AVIF's container transform is already in W0 × H0", async (t) => {
  const { write, info } = setup(t);
  const answer = await info({ path: await write("a.avif", picture("avif", 6)) });
  assert.deepEqual([answer.orientation, answer.W0, answer.H0], [1, 40, 60]);
});

test("a BMP, which sharp cannot open, is measured from its header", async (t) => {
  const { write, info } = setup(t);
  const bmp = (dibSize, put) => {
    const bytes = Buffer.alloc(64);
    bytes.write("BM", 0, "latin1");
    bytes.writeUInt32LE(dibSize, 14);
    put(bytes);
    return bytes;
  };
  const cases = {
    "bottom-up.bmp": bmp(40, (b) => { b.writeInt32LE(60, 18); b.writeInt32LE(40, 22); }),
    "top-down.bmp": bmp(40, (b) => { b.writeInt32LE(60, 18); b.writeInt32LE(-40, 22); }),
    "os2.bmp": bmp(12, (b) => { b.writeUInt16LE(60, 18); b.writeUInt16LE(40, 20); }),
  };
  for (const [name, bytes] of Object.entries(cases)) {
    const photo = await write(name, bytes);
    assert.deepEqual(await info({ path: photo }), {
      renditionKey: sha1(`${identity(photo)}|1`), orientation: 1, W0: 60, H0: 40, decodedPath: photo,
    }, name);
  }
  assert.equal(await info({ path: await write("short.bmp", "BM") }), null);
  assert.equal(await info({ path: await write("empty.bmp", Buffer.concat([Buffer.from("BM"), Buffer.alloc(62)])) }), null);
});

// A HEIC turned by its container: the fixture's irot box says "no turn", and 3
// is three quarter turns anticlockwise, which Image I/O writes as EXIF tag 6.
function turnedHeic() {
  const bytes = fs.readFileSync(HEIC);
  const irot = bytes.indexOf("irot");
  assert.ok(irot > 0 && bytes.indexOf("irot", irot + 1) < 0, "one irot box");
  assert.equal(bytes[irot + 4], 0);
  bytes[irot + 4] = 3;
  return bytes;
}

test("a HEIC's orientation is its render's (its irot), with the render's raster", async (t) => {
  const { file, write, info } = setup(t, {
    transcodeToJpeg: async (source) => {
      assert.equal(source, heic);
      return render;
    },
  });
  const heic = await write("IMG_0002.HEIC", turnedHeic());
  const render = file("cache", "render.jpg");
  fs.writeFileSync(render, await picture("jpeg", 6, 800, 533));
  assert.deepEqual(await info({ path: heic }), {
    renditionKey: sha1(`${identity(heic)}|6|transcode|${TRANSCODER_VERSION}`),
    orientation: 6, W0: 800, H0: 533, decodedPath: render,
  });
  // What asking sharp about the HEIC would have said: the turn applied, no tag.
  const header = await imageHeader(heic);
  assert.notDeepEqual([header.orientation, header.width, header.height], [6, 800, 533]);
});

test("a HEIC turned by irot, through sips", { skip: process.platform !== "darwin" && "sips is macOS-only" }, async (t) => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "af-rendition-sips-"));
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  const { write, info } = setup(t, { transcodeToJpeg: createTranscoder({ cacheDir }) });
  const heic = await write("IMG_0003.HEIC", turnedHeic());
  const answer = await info({ path: heic });
  assert.equal(path.dirname(answer.decodedPath), cacheDir);
  assert.deepEqual([answer.orientation, answer.W0, answer.H0], [6, 800, 533]);
  assert.equal(answer.renditionKey, sha1(`${identity(heic)}|6|transcode|${TRANSCODER_VERSION}`));
});

test("the transcode cache regenerated, or served again, keeps the key; another original does not", async (t) => {
  const conversions = [];
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "af-rendition-cache-"));
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  const render = await picture("jpeg", 6, 800, 533);
  const transcodeToJpeg = createTranscoder({
    cacheDir,
    convert: async (source, out) => { conversions.push(source); fs.writeFileSync(out, render); },
  });
  const { write, info } = setup(t, { transcodeToJpeg });
  const heic = await write("IMG_0004.HEIC", turnedHeic());
  const first = await info({ path: heic });

  // Served from the cache: the hit rewrites the render's mtime.
  setTime(first.decodedPath, Date.now() - 3_600_000);
  assert.deepEqual(await info({ path: heic }), first);
  assert.ok(Date.now() - fs.statSync(first.decodedPath).mtimeMs < 1_800_000, "the hit touched it");
  assert.equal(conversions.length, 1);

  // Pruned and made again.
  fs.rmSync(cacheDir, { recursive: true, force: true });
  assert.deepEqual(await info({ path: heic }), first);
  assert.equal(conversions.length, 2);

  // Another version of the original, and the same one through another converter.
  setTime(heic, Date.now() - 7_200_000);
  assert.notEqual((await info({ path: heic })).renditionKey, first.renditionKey);
  const made = { identity: "same", orientation: 6, kind: "transcode" };
  assert.notEqual(
    renditionKey({ ...made, version: TRANSCODER_VERSION + 1 }),
    renditionKey({ ...made, version: TRANSCODER_VERSION }),
  );
});

test("a HEIC the editor and media:// ask for at once is converted once", async (t) => {
  let conversions = 0;
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "af-rendition-race-"));
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  const render = await picture("jpeg", 6, 800, 533);
  const transcodeToJpeg = createTranscoder({
    cacheDir,
    convert: async (_source, out) => {
      conversions += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      fs.writeFileSync(out, render);
    },
  });
  const { write, info } = setup(t, { transcodeToJpeg });
  const heic = await write("IMG_0005.HEIC", turnedHeic());
  const [answer, shown] = await Promise.all([info({ path: heic }), transcodeToJpeg(heic)]);
  assert.equal(answer.decodedPath, shown);
  assert.equal(conversions, 1);
});

test("a failed transcode answers null", async (t) => {
  const { write, info } = setup(t, { transcodeToJpeg: async () => null });
  assert.equal(await info({ path: await write("broken.heic", "not a heic") }), null);
});

test("a RAW's full render is keyed by its name, which is one version of the RAW, how it was made and that maker's version", async (t) => {
  const { write, userData, info } = setup(t);
  const raw = await write("DSC_0001.dng", "raw bytes");
  const renderOf = async (orientation, width, height) => {
    const render = path.join(userData, "raw-edit-cache", cacheName(raw, fs.statSync(raw)));
    fs.mkdirSync(path.dirname(render), { recursive: true });
    fs.writeFileSync(render, await picture("jpeg", orientation, width, height));
    return render;
  };
  const render = await renderOf(6, 120, 80);
  const name = path.basename(render);
  assert.equal((await info({ path: render })).renditionKey, sha1(`${name}|6|raw-render:unknown|${RAW_RENDER_VERSION}`));
  const keys = [];
  for (const renderer of ["image-io", "libraw"]) {
    writeRenderer(render, renderer);
    const answer = await info({ path: render });
    assert.deepEqual(answer, {
      renditionKey: sha1(`${name}|6|raw-render:${renderer}|${RAW_RENDER_VERSION}`),
      orientation: 6, W0: 120, H0: 80, decodedPath: render,
    });
    keys.push(answer.renditionKey);
  }
  const before = await info({ path: render });
  assert.equal(before.renditionKey, keys[1]);

  // workspace:raw-edit-source marks a render as used by its mtime; a render
  // pruned and made again is the same picture.
  setTime(render, Date.now() - 3_600_000);
  assert.deepEqual(await info({ path: render }), before);
  fs.rmSync(render);
  assert.equal(await info({ path: render }), null);
  await renderOf(6, 120, 80);
  assert.deepEqual(await info({ path: render }), before);

  // The RAW changes. Its old render, still the one shown, is the picture it was,
  // and the new render another, asked about in either order.
  setTime(raw, Date.now() - 7_200_000);
  assert.deepEqual(await info({ path: render }), before);
  const next = await renderOf(6, 80, 120);
  writeRenderer(next, "libraw");
  const after = await info({ path: next });
  assert.deepEqual([after.W0, after.H0], [80, 120]);
  assert.notEqual(after.renditionKey, before.renditionKey);
  assert.deepEqual(await info({ path: render }), before);
});

test("a RAW's HD preview and thumbnail are identified by themselves, as they are remade in place and later than the RAW", async (t) => {
  const { write, info } = setup(t);
  for (const shelf of ["previews-hd", "previews"]) {
    const jpeg = await write(`a.afcatalog/${shelf}/ab/abcd.jpg`, picture("jpeg", 8, 90, 60));
    setTime(jpeg, Date.now() - 60_000);
    const before = await info({ path: jpeg });
    assert.deepEqual(before, {
      renditionKey: sha1(`${identity(jpeg)}|8`), orientation: 8, W0: 90, H0: 60, decodedPath: jpeg,
    }, shelf);
    // Remade, of a new version of the RAW or of the same one by another decoder.
    fs.writeFileSync(jpeg, await picture("jpeg", 8, 60, 90));
    const after = await info({ path: jpeg });
    assert.deepEqual([after.W0, after.H0], [60, 90], shelf);
    assert.notEqual(after.renditionKey, before.renditionKey, shelf);
  }
});

test("a RAW on its own, a video, a file that is missing or no picture, and no path at all answer null", async (t) => {
  const { dir, write, info } = setup(t);
  const raw = await write("DSC_0001.dng", picture("tiff", 6)); // sharp would open it
  assert.equal(await info({ path: raw }), null);
  assert.equal(await info({ path: await write("clip.mov", picture("jpeg")) }), null);
  assert.equal(await info({ path: path.join(dir, "missing.jpg") }), null);
  assert.equal(await info({ path: path.join(dir, "missing.heic") }), null, "and nothing is transcoded");
  assert.equal(await info({ path: await write("notes.jpg", "not a picture") }), null);
  assert.equal(await info({ path: "" }), null);
  assert.equal(await info(undefined), null);
});

test("a path media:// refuses is neither read nor transcoded", async (t) => {
  const asked = [];
  const { write, info } = setup(t, { isAllowed: async (file) => { asked.push(file); return false; } });
  const heic = await write("private/IMG_0006.HEIC", turnedHeic());
  const photo = await write("private/a.jpg", picture("jpeg", 6));
  assert.equal(await info({ path: heic }), null); // setup's transcoder fails the test if called
  assert.equal(await info({ path: photo }), null);
  assert.deepEqual(asked, [heic, photo]);
});
