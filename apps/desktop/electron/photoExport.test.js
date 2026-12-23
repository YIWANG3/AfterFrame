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
    getUserDataPath: () => dir, encodeCopy, ...overrides,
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
