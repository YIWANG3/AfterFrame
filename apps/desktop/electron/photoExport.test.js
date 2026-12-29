const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const sharp = require("./sharp");
const { createPhotoExporter } = require("./photoExport");
const { encodeCopy } = require("./ipc/saveFile").register({ ipcMain: { handle() {} }, media: {} });

async function fixture(t, overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "af-photo-export-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = (name) => path.join(dir, name);
  const exporter = createPhotoExporter({
    isAllowed: async () => true, getCatalogState: () => ({ currentCatalogPath: dir }),
    getUserDataPath: () => dir, encodeCopy, fileLocation: async () => null, ...overrides,
  });
  async function request(name, options = {}) {
    const source = file(name);
    const [info] = await exporter.inspectBatch([source]);
    return { source, folder: dir, format: "jpeg", background: "#ffffff", version: info.version, ...options };
  }
  return { file, request, ...exporter };
}

const solid = (background) => sharp({ create: { width: 40, height: 24, channels: 4, background } });

test("JPEG fills alpha on upright pixels and preserves a name occupied after inspection", async (t) => {
  const { file, request, write } = await fixture(t);
  await solid("#ff000080").withMetadata({ orientation: 6 }).png().toFile(file("edge.png"));
  const opts = await request("edge.png", { background: "#0000ff" });
  await fs.writeFile(file("edge.jpg"), "existing");
  const first = await write(opts);
  assert.equal(first.path, file("edge 2.jpg"));
  assert.equal(first.bytes, (await fs.stat(first.path)).size);
  assert.equal(await fs.readFile(file("edge.jpg"), "utf8"), "existing");
  const meta = await sharp(first.path).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.orientation], ["jpeg", 24, 40, 1]);
  const [red, green, blue] = await sharp(first.path).raw().toBuffer();
  assert.ok(Math.abs(red - 128) <= 3 && green <= 3 && Math.abs(blue - 127) <= 3);
  for (const format of ["webp", "png"]) {
    const result = await write({ ...opts, format });
    const image = await sharp(result.path).metadata();
    assert.equal(image.format, format);
    assert.equal(image.hasAlpha, true);
    assert.equal((await sharp(result.path).raw().toBuffer())[3], 128);
  }
});

test("refuse malformed options, changed sources, broken files and a RAW without full pixels", async (t) => {
  const { file, request, inspectBatch, write } = await fixture(t, {
    rawEditSource: async () => ({ full: false, path: "preview.jpg" }),
    isAllowed: async (source) => !source.endsWith("forbidden.jpg"),
  });
  await solid("#3666df").jpeg().toFile(file("photo.jpg"));
  const opts = await request("photo.jpg");
  await assert.rejects(write({ ...opts, format: "gif" }), /Invalid/);
  await assert.rejects(write({ ...opts, quality: 0 }), /quality/);
  await assert.rejects(write({ ...opts, background: "red" }), /background/);
  await fs.writeFile(file("photo.jpg"), "changed", { flag: "a" });
  assert.deepEqual(await write(opts), { problem: "changed" });
  await fs.writeFile(file("bad.png"), "bad");
  await fs.writeFile(file("camera.dng"), "raw");
  assert.deepEqual(await inspectBatch(["bad.png", "offline.jpg", "forbidden.jpg"].map(file)), [
    { problem: "decode" }, { problem: "missing" }, { problem: "unavailable" },
  ]);
  assert.deepEqual(await write(await request("camera.dng")), { problem: "decode" });
  assert.deepEqual((await fs.readdir(path.dirname(opts.source))).sort(), ["bad.png", "camera.dng", "photo.jpg"]);
});

test("a failed write never runs the HEIC decoder twice or leaves a lossless temporary file", async (t) => {
  let calls = 0;
  const { file, request, write } = await fixture(t, {
    transcodeImage: async (_source, pixels, options) => {
      calls++;
      assert.equal(options.exportPng, true);
      await solid("#eeaa44").png().toFile(pixels);
    },
  });
  await fs.writeFile(file("photo.heic"), "unreadable header");
  const opts = await request("photo.heic", { folder: file("offline") });
  assert.deepEqual(await write(opts), { problem: "write" });
  assert.equal(calls, 1);
  assert.deepEqual(await fs.readdir(path.dirname(opts.source)), ["photo.heic"]);
});

const { photoSize, validSize } = require("../shared/photoSize.mjs");
const edge = (px) => ({ mode: "edge", edge: px });
const box = (width, height) => ({ mode: "box", width, height });
const percent = (value) => ({ mode: "percent", percent: value });

test("size rules round once from upright pixels, never enlarging or rounding below one", async (t) => {
  const { file, request, write } = await fixture(t);
  for (const [i, [width, height, size, w, h]] of [
    [6000, 4000, edge(2048), 2048, 1365], [4000, 6000, edge(2048), 1365, 2048],
    [6000, 4000, box(1080, 1350), 1080, 720], [800, 600, edge(1280), 800, 600],
    [4033, 3025, percent(50), 2017, 1513], [1, 200, percent(10), 1, 20], [50, 50, percent(29), 15, 15],
  ].entries()) {
    assert.deepEqual(photoSize({ width, height }, size), { width: w, height: h });
    const name = i + ".jpg";
    await sharp({ create: { width, height, channels: 3, background: "#3860aa" } }).jpeg().toFile(file(name));
    const result = await write(await request(name, { size }));
    const output = await sharp(result.path).metadata();
    assert.deepEqual([output.width, output.height], [w, h]);
  }
});

test("reject invalid size rules before decoding, including extraneous forms sent over IPC", async (t) => {
  const { request, write } = await fixture(t);
  for (const size of [null, {}, { mode: "fill" }, edge(0), edge(-10), edge(Infinity), edge(2 ** 53), edge(2.1),
    box(1), box("1", 2), percent(0), percent(101), percent(NaN)]) {
    assert.equal(validSize(size), false);
    await assert.rejects(write(await request("missing.jpg", { size })), /Invalid photo size/);
  }
});

test("fit an upright portrait in a box with its alpha and orientation intact", async (t) => {
  const { file, request, write, inspectBatch } = await fixture(t);
  for (const orientation of [6, 8]) {
    const name = orientation + ".png";
    await solid("#ff331180").withMetadata({ orientation }).png().toFile(file(name));
    const [row] = await inspectBatch([file(name)]);
    assert.deepEqual([row.width, row.height], [24, 40]);
    for (const format of ["jpeg", "png", "webp"]) {
      const result = await write(await request(name, { format, size: box(10, 30) }));
      const output = await sharp(result.path).metadata();
      assert.deepEqual([output.width, output.height, output.orientation, output.hasAlpha], [10, 17, 1, format !== "jpeg"]);
    }
  }
});

const { fitPhoto } = require("./photoCompression");
const { limitBytes, validCompression } = require("../shared/photoCompression.mjs");
const limit = (bytes, floor = 70, shrink = false) => ({ mode: "limit", bytes, floor, shrink });
const real = path.join(__dirname, "../e2e/fixtures/real-images/0Y1A6707-9.jpg");

test("decimal limits use whole bytes, rejecting invalid combinations at the IPC boundary", async (t) => {
  assert.equal(limitBytes("500", "KB"), 500000);
  assert.equal(limitBytes(".5000019", "MB"), 500001);
  assert.equal(limitBytes("1.001", "KB"), 1001);
  for (const text of ["", "-2", "0", "1e5", "Infinity", ".0001", "9007199254741"]) assert.equal(limitBytes(text, "KB"), null);
  assert.equal(validCompression("png", limit(500)), false);
  assert.equal(validCompression("jpeg", { mode: "quality", quality: 80, optimize: true }), false);
  assert.equal(validCompression("png", { mode: "png", optimize: true, quality: 80 }), false);
  const { request, write } = await fixture(t);
  for (const compression of [limit(0), limit(5, 101), limit(5, 55, 1), { mode: "png", optimize: true }, { mode: "quality", quality: 1.2 }]) {
    await assert.rejects(write(await request("bad.jpg", { compression })), /compression/);
  }
});

test("search trusts actual bytes at the boundary and honours the floor, size and cancellation limits", async () => {
  const original = { width: 2000, height: 1250 };
  const run = (render, compression = limit(500000), cancelled = () => false) =>
    fitPhoto({ original, target: original, compression, render, cancelled });
  for (const bytes of [499999, 500000, 500001]) {
    const result = await run(() => Buffer.alloc(bytes));
    assert.equal(result.bytes, bytes);
    assert.equal(result.problem, bytes <= 500000 ? undefined : "limit");
    if (result.problem) assert.equal(result.data, undefined);
  }
  const tried = [];
  const result = await run((dim, q) => {
    tried.push(q);
    return Buffer.alloc(q === 85 || q <= 80 ? 499 : 501);
  }, limit(500, 70));
  assert.equal(result.quality, 85);
  assert.equal(result.data.length, 499);
  assert.ok(tried.length <= 9 && Math.min(...tried) >= 70);
  const edges = [];
  const miss = await run((dim) => {
    edges.push(dim.width);
    return Buffer.alloc(501);
  }, limit(500, 1, true));
  assert.equal(miss.problem, "limit");
  assert.equal(edges.at(-1), 320);
  assert.equal(new Set(edges).size, 4);
  assert.ok(edges.length <= 36);
  let encodes = 0;
  const cancelled = await run(() => { encodes++; return Buffer.alloc(501); }, limit(500), () => encodes > 0);
  assert.deepEqual(cancelled, { problem: "cancelled" });
  assert.equal(encodes, 1);
});

test("a copy must match the request, and the cap includes all metadata on the final file", async (t) => {
  const { file, request, write } = await fixture(t);
  const source = file("input.jpg");
  await sharp(real).resize(680).withMetadata().withExifMerge({ IFD0: { Artist: "Test Author" } }).jpeg({ quality: 93 }).toFile(source);
  const before = await fs.readFile(source);
  const copy = await write(await request("input.jpg", { compression: limit(before.length) }));
  assert.equal(copy.copied, true);
  assert.deepEqual(await fs.readFile(copy.path), before);
  const fixed = await write(await request("input.jpg", { compression: { mode: "quality", quality: 50 } }));
  assert.ok(fixed.bytes < before.length);
  const options = await request("input.jpg", { format: "webp", size: edge(350) });
  const q100 = await write({ ...options, compression: { mode: "quality", quality: 100 } });
  const exact = await write({ ...options, compression: limit(q100.bytes, 100) });
  assert.equal(exact.bytes, q100.bytes);
  assert.equal(exact.width, 350);
  assert.deepEqual((await sharp(exact.path).metadata()).format, "webp");
  const miss = await write({ ...options, compression: limit(q100.bytes - 1, 100) });
  assert.equal(miss.problem, "limit");
  assert.equal(miss.bytes, q100.bytes);
  assert.equal(miss.path, undefined);
  const minimum = await write(await request("input.jpg", { size: edge(320), quality: 50 }));
  assert.ok(minimum.bytes < fixed.bytes);
  const smaller = await write(await request("input.jpg", { compression: limit(minimum.bytes, 50, true) }));
  assert.ok(smaller.path && smaller.width < 680 && smaller.bytes <= minimum.bytes);
  assert.deepEqual(await fs.readFile(source), before);
});

test("PNG optimization keeps transparent RGB, alpha and the profile and never increases file size", async (t) => {
  const { file, request, write } = await fixture(t);
  const source = file("alpha.png");
  const samples = Buffer.from([72, 16, 185, 0, 15, 228, 63, 128, 39, 35, 185, 255]);
  await sharp(Buffer.concat(Array(4096).fill(samples)), { raw: { width: 192, height: 64, channels: 4 } })
    .withMetadata().png({ compressionLevel: 0 }).toFile(source);
  const compression = { mode: "png", optimize: true };
  const output = await write(await request("alpha.png", { format: "png", compression }));
  assert.ok(output.bytes < (await fs.stat(source)).size);
  const a = sharp(source);
  const b = sharp(output.path);
  assert.deepEqual((await a.metadata()).icc, (await b.metadata()).icc);
  assert.deepEqual(await a.raw().toBuffer(), await b.raw().toBuffer());
  const again = await write(await request(path.basename(output.path), { format: "png", compression }));
  assert.ok(again.bytes <= output.bytes);
});

test("cancelling the active export prevents publishing even the first candidate", async (t) => {
  const { file, request, write, cancel } = await fixture(t, {
    encodeCopy: async (...args) => {
      const pipeline = await encodeCopy(...args);
      cancel("test");
      return pipeline;
    },
  });
  await solid("#dd6611").png().toFile(file("cancel.png"));
  const opts = await request("cancel.png", { id: "test", compression: limit(1000) });
  assert.deepEqual(await write(opts), { problem: "cancelled" });
  assert.deepEqual(await fs.readdir(opts.folder), ["cancel.png"]);
});

test("the one preview is the delivered buffer for all three formats, with no staging in the destination", async (t) => {
  let encodes = 0;
  const { file, request, preview, write } = await fixture(t, {
    encodeCopy: (...args) => { encodes++; return encodeCopy(...args); },
  });
  await solid("#ff331180").png().toFile(file("sample.png"));
  const folder = file("delivery");
  await fs.mkdir(folder);
  for (const format of ["jpeg", "webp", "png"]) {
    const options = await request("sample.png", { format, id: "show-" + format });
    const sample = await preview(options, 1);
    assert.equal(sample.before.bytes, (await fs.stat(file("sample.png"))).size);
    assert.equal(sample.after.bytes, sample.after.data.length);
    assert.equal((await sharp(sample.after.data).metadata()).hasAlpha, format !== "jpeg");
    const calls = encodes;
    const pathOut = file("delivery/sample." + (format === "jpeg" ? "jpg" : format));
    await assert.rejects(fs.stat(pathOut), { code: "ENOENT" });
    const saved = await write({ ...options, folder, id: "save", previewId: options.id }, 1);
    assert.equal(saved.path, pathOut);
    assert.deepEqual(await fs.readFile(saved.path), sample.after.data);
    assert.equal(encodes, calls);
  }
  assert.equal(encodes, 3);
});

test("different settings, windows, libraries, cancellation and a replaced original invalidate the sample", async (t) => {
  let encodes = 0;
  let catalog = "one";
  const { file, request, preview, write, cancel, clearPreview, isCurrent } = await fixture(t, {
    getCatalogState: () => ({ currentCatalogPath: catalog }),
    encodeCopy: (...args) => { encodes++; return encodeCopy(...args); },
  });
  await solid("#4499ff").png().toFile(file("a.png"));
  const options = await request("a.png", { id: "sample" });
  const save = { ...options, id: "write", previewId: options.id };
  for (const [change, owner, extra] of [
    [() => {}, 2, {}], [() => {}, 1, { quality: 36 }], [() => cancel("sample"), 1, {}],
    [() => clearPreview(1), 1, {}], [() => { catalog = "two"; }, 1, {}],
  ]) {
    await preview(options, 1);
    const count = encodes;
    change();
    assert.ok((await write({ ...save, ...extra }, owner)).path);
    assert.equal(encodes, count + 1);
  }
  await preview(options, 1);
  const before = await fs.readFile(file("a.png"));
  assert.equal(await isCurrent("sample", 1), true);
  assert.equal(await isCurrent("sample", 2), false);
  await fs.writeFile(file("other.png"), before);
  await fs.rename(file("other.png"), file("a.png"));
  assert.equal(await isCurrent("sample", 1), false);
  assert.deepEqual(await write(save, 1), { problem: "changed" });
});

test("a superseded preview never wins and a failed size limit stays preview-only", async (t) => {
  let encodes = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  const { file, request, preview, write } = await fixture(t, {
    encodeCopy: async (...args) => {
      if (++encodes === 1) { started(); await held; }
      return encodeCopy(...args);
    },
  });
  await solid("#112233").png().toFile(file("a.png"));
  const options = await request("a.png");
  const first = preview({ ...options, id: "old", quality: 30 });
  await entered;
  const middle = preview({ ...options, id: "middle", quality: 90 });
  const latest = preview({ ...options, id: "latest", quality: 77 });
  release();
  assert.equal((await first).problem, "cancelled");
  assert.equal((await middle).problem, "cancelled");
  assert.equal((await latest).after.quality, 77);
  assert.equal(encodes, 2);
  const capped = { ...options, compression: limit(1) };
  const miss = await preview({ ...capped, id: "over" });
  assert.equal(miss.after.problem, "limit");
  assert.equal(miss.after.data.length, miss.after.bytes);
  const refused = await write({ ...capped, previewId: "over" });
  assert.equal(refused.problem, "limit");
  assert.equal(refused.data, undefined);
  assert.deepEqual(await fs.readdir(options.folder), ["a.png"]);
});

const { verify, sharingPolicy } = require("./photoMetadata");
const { withPngText } = require("./ipc/pngText");
const credits = { artist: "林晓", copyright: "© 2026 林晓" };
const sharing = async () => ({
  ...credits, camera_model: "Photo Camera", capture_time: "2020-08-01T08:35:19",
  gps_latitude: 32.16, gps_longitude: -110.93, software: "private software",
});

test("private exports rebuild allowed fields and the actual bytes include no original blocks", async (t) => {
  const { file, request, write, preview } = await fixture(t, { readSharingFields: sharing });
  const source = file("source.jpg");
  await solid("#442288").withIccProfile("p3").withMetadata({ orientation: 6 }).withExifMerge({
    IFD0: { ImageDescription: "private", Artist: "private" },
    IFD3: { GPSLatitudeRef: "N", GPSLatitude: "32/1 9/1 36/1" },
  }).withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">private</x:xmpmeta>').jpeg().toFile(source);
  const initial = await fs.readFile(source);
  const { exifTags } = require("./exifBlock");
  const full = await request("source.jpg", { id: "before", compression: limit(500000) });
  const earlier = await preview(full);
  assert.ok(earlier.after.data.includes(Buffer.from("private")));
  for (const format of ["jpeg", "png", "webp"]) {
    for (const metadata of ["location", "credit", "strip"]) {
      const compression = format === "png" ? { mode: "png", optimize: true } : limit(500000);
      const options = { ...full, format, metadata, compression, id: "after", previewId: "before" };
      const saved = await write(options);
      assert.ok(saved.path, JSON.stringify(saved));
      const data = await fs.readFile(saved.path);
      assert.equal(data.includes(Buffer.from("private")), false);
      const meta = await sharp(data).metadata();
      assert.deepEqual([meta.width, meta.height, !!meta.iptc, !!meta.xmp], [24, 40, false, false]);
      assert.equal(meta.icc.equals((await sharingPolicy(source, "strip")).icc), true);
      if (metadata === "strip") assert.equal(meta.exif, undefined);
      else {
        const tags = exifTags(meta.exif);
        assert.equal(tags.IFD3.size, 0);
        assert.ok(meta.exif.includes(Buffer.from(credits.artist)) && meta.exif.includes(Buffer.from(credits.copyright)));
        assert.equal(meta.exif.includes(Buffer.from("Photo Camera")), metadata === "location");
        assert.equal(tags.IFD2.has(0x9003), metadata === "location");
      }
    }
  }
  assert.deepEqual(await fs.readFile(source), initial);
});

test("no raw copy bypass for a fitting JPEG or a PNG carrying a text location", async (t) => {
  const { file, request, preview, write } = await fixture(t, { readSharingFields: sharing });
  await solid("#9966dd").withMetadata().withExifMerge({ IFD0: { ImageDescription: "private" } }).jpeg().toFile(file("a.jpg"));
  const opts = await request("a.jpg", { compression: limit(500000), id: "original" });
  const normal = await preview(opts);
  assert.equal(normal.after.copied, true);
  const filtered = await write({ ...opts, metadata: "strip", id: "filtered", previewId: "original" });
  assert.equal((await sharp(filtered.path).metadata()).exif, undefined);
  const png = withPngText(await solid("#33ccaa88").png().toBuffer(), "Location", "private");
  await fs.writeFile(file("b.png"), png);
  const clean = await write(await request("b.png", { format: "png", metadata: "strip", compression: { mode: "png", optimize: true } }));
  assert.ok(clean.path);
  const buffer = await fs.readFile(clean.path);
  assert.equal(buffer.includes(Buffer.from("private")), false);
  assert.deepEqual(await sharp(buffer).raw().toBuffer(), await sharp(png).raw().toBuffer());
  const policy = await sharingPolicy("b.png", "strip");
  await assert.rejects(verify(withPngText(buffer, "City", "private"), "png", policy, null), /Unverified/);
});

test("failed or unreadable credits never become empty or unfiltered copies or raw error messages", async (t) => {
  const { file, request, preview, write } = await fixture(t, {
    readSharingFields: async (source) => {
      if (source.endsWith("bad.jpg")) throw new Error("sensitive value");
      return null;
    },
  });
  for (const name of ["bad.jpg", "unknown.jpg"]) {
    await solid("#cc3311").jpeg().toFile(file(name));
    const ask = await request(name, { metadata: "credit", id: "private" });
    assert.deepEqual(await write(ask), { problem: "unverified" });
    assert.deepEqual(await preview(ask), { problem: "unverified" });
    await assert.rejects(write({ ...ask, metadata: "unknown" }), /metadata/);
  }
  assert.deepEqual((await fs.readdir(path.dirname(file("bad.jpg")))).sort(), ["bad.jpg", "unknown.jpg"]);
});

test("small images use the selected file, upright pixels, transparency and no source metadata", async (t) => {
  const { file, smallImage } = await fixture(t, { isAllowed: async (p) => !p.endsWith("denied.png") });
  const catalog = file(".");
  const source = file("wide.jpg");
  await sharp({ create: { width: 6000, height: 4000, channels: 3, background: "#199447" } })
    .withMetadata().jpeg().toFile(source);
  const small = await smallImage({ source, catalog });
  assert.deepEqual([small.width, small.height], [1600, 1067]);
  const meta = await sharp(small.data).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["png", 1600, 1067]);
  assert.ok(!meta.exif && !meta.iptc && !meta.xmp);

  const edited = file("wide_edited.png");
  await solid("#ff000080").withMetadata({ orientation: 6 }).png().toFile(edited);
  const result = await smallImage({ source: edited, catalog });
  assert.deepEqual([result.width, result.height], [24, 40]);
  const pixels = await sharp(result.data).raw().toBuffer();
  assert.deepEqual([...pixels.subarray(0, 4)], [255, 0, 0, 128]);
  assert.deepEqual(await smallImage({ source, catalog: "stale" }), { problem: "cancelled" });
  assert.deepEqual(await smallImage({ source, catalog }, () => true), { problem: "cancelled" });
  assert.deepEqual(await smallImage({ source: file("denied.png"), catalog }), { problem: "unavailable" });
  assert.deepEqual(await smallImage({ source: file("gone.jpg"), catalog }), { problem: "missing" });
  assert.deepEqual((await fs.readdir(catalog)).sort(), ["wide.jpg", "wide_edited.png"]);
});
