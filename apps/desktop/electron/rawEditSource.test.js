const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CACHE_GRACE_MS, cacheName, createRawEditSource, fullRenderNeeded, pruneCache, readRenderer, rendererOf, writeRenderer } = require("./rawEditSource");

test("a RAW whose HD is the camera's smaller embedded JPEG gets a full render", () => {
  // Fuji GFX 100S: 4000×3000 embedded in 11648×8735.
  assert.equal(fullRenderNeeded({ width: 4000, height: 3000 }, { width: 11648, height: 8735 }), true);
  // Canon: the embedded JPEG is the full size, so the HD is enough.
  assert.equal(fullRenderNeeded({ width: 6720, height: 4480 }, { width: 6720, height: 4480 }), false);
  // Orientation and a renderer's extra row don't count.
  assert.equal(fullRenderNeeded({ width: 4480, height: 6720 }, { width: 6720, height: 4480 }), false);
  assert.equal(fullRenderNeeded({ width: 11648, height: 8736 }, { width: 11648, height: 8735 }), false);
  // Without the RAW's size there is nothing to compare: keep the HD.
  assert.equal(fullRenderNeeded({ width: 4000, height: 3000 }, {}), false);
});

test("a render belongs to one version of one file", () => {
  const name = cacheName("/p/a.RAF", { size: 10, mtimeMs: 1 });
  assert.match(name, /^[0-9a-f]{24}\.jpg$/);
  assert.equal(cacheName("/p/a.RAF", { size: 10, mtimeMs: 1 }), name);
  assert.notEqual(cacheName("/p/a.RAF", { size: 10, mtimeMs: 2 }), name);
  assert.notEqual(cacheName("/p/b.RAF", { size: 10, mtimeMs: 1 }), name);
  // Made another way: Windows' renders since the camera's tones, while a Mac's keep their names.
  const before = cacheName("/p/a.RAF", { size: 10, mtimeMs: 1 }, 1);
  assert.equal(before, "d2527142ee90dddeb8812acc.jpg");
  assert.equal(name === before, process.platform !== "win32");
});

test("a render remembers its renderer, and pruning drops the note with it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "raw-edit-cache-"));
  try {
    const old = path.join(dir, "old.jpg");
    const fresh = path.join(dir, "fresh.jpg");
    for (const [file, i] of [[old, 0], [fresh, 1]]) {
      fs.writeFileSync(file, "x");
      const when = new Date(1_700_000_000_000 + i * 1000);
      fs.utimesSync(file, when, when);
    }
    writeRenderer(old, "libraw");
    writeRenderer(fresh, "image-io");
    assert.equal(readRenderer(fresh), "image-io");
    assert.equal(readRenderer(path.join(dir, "none.jpg")), null);
    // A recipe says whose render its edit is on: of one without a note, what there is here.
    assert.deepEqual([old, fresh, path.join(dir, "none.jpg")].map(rendererOf), ["libraw", "image-io", process.platform === "darwin" ? "image-io" : "libraw"]);
    pruneCache(dir, 1);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["fresh.jpg", "fresh.json"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the cache keeps the most recently used renders", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "raw-edit-cache-"));
  try {
    for (let i = 0; i < 8; i += 1) {
      const file = path.join(dir, `r${i}.jpg`);
      fs.writeFileSync(file, "x");
      const when = new Date(1_700_000_000_000 + i * 1000);
      fs.utimesSync(file, when, when);
    }
    fs.writeFileSync(path.join(dir, ".r9.partial.jpg"), "x"); // a render in progress
    const removed = pruneCache(dir, 6).map((file) => path.basename(file)).sort();
    assert.deepEqual(removed, ["r0.jpg", "r1.jpg"]);
    assert.equal(fs.readdirSync(dir).length, 7);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The editor and agents' calls, which run side by side, share the cache: a render used in
// the last minutes is kept, however many there are; the rest go as before.
test("the cache keeps every render used in the last ten minutes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "raw-edit-cache-"));
  try {
    const now = 1_700_000_000_000;
    const ages = [0, 1, 2, 3, 4, 5, 6, 9.5, 10.5, 60].map((minutes) => minutes * 60_000);
    ages.forEach((age, i) => {
      const file = path.join(dir, `r${i}.jpg`);
      fs.writeFileSync(file, "x");
      const when = new Date(now - age);
      fs.utimesSync(file, when, when);
    });
    assert.equal(CACHE_GRACE_MS, 10 * 60_000);
    const removed = pruneCache(dir, 6, { now }).map((file) => path.basename(file)).sort();
    assert.deepEqual(removed, ["r8.jpg", "r9.jpg"]);
    assert.equal(fs.readdirSync(dir).length, 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A RAW on disk with an HD preview beside it, a userData, and a sidecar whose
// renders are counted: what editSourceFor is asked about.
function rawFixture({ hdSize = { width: 2000, height: 1125 }, render = "ok" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "raw-edit-source-"));
  const raw = path.join(dir, "a.dng");
  const hd = path.join(dir, "a_hd.jpg");
  fs.writeFileSync(raw, "raw");
  fs.writeFileSync(hd, "hd");
  const calls = { render: 0, ensured: [], allowed: [] };
  const commands = {
    async renderRawFull(_raw, target) {
      calls.render += 1;
      if (render !== "ok") throw new Error(render);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "render");
      return { renderer: "image-io" };
    },
    async ensureHdPreviews(paths) { calls.ensured.push(...paths); },
    async assetDetail() { return { ...detail, image_preview_hd_path: hd }; },
  };
  const detail = { asset_id: "7", asset_type: "raw", image_path: raw, image_metadata: { width: 2048, height: 1152 } };
  const source = createRawEditSource({
    commands,
    getUserDataPath: () => path.join(dir, "userData"),
    addAllowedMediaDir: (allowed) => calls.allowed.push(allowed),
    sizeOf: async () => hdSize,
  });
  return { dir, raw, hd, detail, calls, source, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("an agent edits a photo from its own file, and a RAW from what the editor edits it from", async () => {
  const f = rawFixture();
  try {
    assert.deepEqual(await f.source.editSourceFor({ asset_type: "photo", image_path: "/p/a.jpg" }),
      { path: "/p/a.jpg", source: "original" });
    // The HD preview is made where it is missing, and falls short of the RAW: a render.
    const first = await f.source.editSourceFor(f.detail);
    assert.deepEqual(f.calls.ensured, [f.raw]);
    assert.equal(first.source, "full-render");
    assert.equal(path.dirname(first.path), path.join(f.dir, "userData", "raw-edit-cache"));
    assert.equal(path.basename(first.path), cacheName(f.raw, fs.statSync(f.raw)));
    assert.deepEqual(f.calls.allowed, [path.dirname(first.path)]);
    // Once: the second edit reads the cached render.
    assert.deepEqual(await f.source.editSourceFor(f.detail), first);
    assert.equal(f.calls.render, 1);
  } finally {
    f.done();
  }
});

test("a zoom and an edit share the same render, but zoom rejects a short decoder result", async () => {
  const f = rawFixture();
  try {
    const options = { path: f.raw, hdPath: f.hd, ...f.detail.image_metadata };
    const [zoom, edit] = await Promise.all([
      f.source.rawEditSource({ ...options, forZoom: true }),
      f.source.rawEditSource(options),
    ]);
    assert.deepEqual(zoom, { path: f.hd, full: false });
    assert.equal(edit.full, true);
    assert.equal(f.calls.render, 1);
  } finally {
    f.done();
  }
});

test("a RAW whose HD is its own size is edited from the HD, never rendered", async () => {
  const f = rawFixture({ hdSize: { width: 2048, height: 1152 } });
  try {
    const answer = await f.source.editSourceFor({ ...f.detail, image_preview_hd_path: f.hd });
    assert.deepEqual(answer, { path: f.hd, source: "hd" });
    assert.equal(f.calls.render, 0);
    assert.deepEqual(f.calls.ensured, []);
  } finally {
    f.done();
  }
});

test("a RAW whose render fails is edited from its HD, and says why", async () => {
  const f = rawFixture({ render: "no JPEG XL decoder" });
  try {
    const answer = await f.source.editSourceFor({ ...f.detail, image_preview_hd_path: f.hd });
    assert.deepEqual(answer, { path: f.hd, source: "hd", error: "no JPEG XL decoder" });
    // The editor's answer is the same, with the size its save will have.
    assert.deepEqual(await f.source.rawEditSource({ path: f.raw, hdPath: f.hd, width: 2048, height: 1152 }), {
      path: f.hd, full: false, renderer: null, error: "no JPEG XL decoder", width: 2000, height: 1125,
    });
  } finally {
    f.done();
  }
});

// On disk, with no HD preview, and its render fails. (A RAW not on disk is the next test's.)
test("a RAW with no picture at all is an error, not an edit of nothing", async () => {
  const f = rawFixture({ render: "decoder crashed" });
  try {
    await assert.rejects(
      f.source.editSourceFor(f.detail, { withHd: async (raw) => raw }),
      /a\.dng: the RAW has no picture to edit/,
    );
    assert.equal(f.calls.render, 1);
  } finally {
    f.done();
  }
});

// Eight agents' calls at once (the MCP server runs each on its own), each a RAW whose HD
// falls short: every render handed out is there when its turn to be drawn comes.
test("renders handed out at once are all there afterwards", async () => {
  const f = rawFixture();
  try {
    const details = Array.from({ length: 8 }, (_, i) => {
      const raw = path.join(f.dir, `r${i}.dng`);
      fs.writeFileSync(raw, `raw ${i}`);
      return { ...f.detail, asset_id: String(i), image_path: raw, image_preview_hd_path: f.hd };
    });
    const answers = await Promise.all(details.map((detail) => f.source.editSourceFor(detail)));
    assert.equal(f.calls.render, 8);
    assert.deepEqual(answers.map(({ source }) => source), Array(8).fill("full-render"));
    assert.equal(new Set(answers.map(({ path: p }) => p)).size, 8);
    for (const { path: p } of answers) assert.ok(fs.existsSync(p), `${p} was deleted`);
  } finally {
    f.done();
  }
});

// The editor edits a RAW on a drive that is not there from its HD preview
// (useRawEditSource); an agent's edit does too, and says why.
test("a RAW not on disk is edited from its HD preview, and an error without one", async () => {
  const f = rawFixture();
  try {
    const gone = { ...f.detail, image_path: path.join(f.dir, "Gone", "IMG_1.RAF"), image_preview_hd_path: f.hd };
    assert.deepEqual(await f.source.editSourceFor(gone), { path: f.hd, source: "hd", error: "the RAW file is not on disk" });
    assert.equal(f.calls.render, 0);
    const bare = { ...gone, image_preview_hd_path: path.join(f.dir, "no_hd.jpg") };
    await assert.rejects(
      f.source.editSourceFor(bare, { withHd: async (raw) => raw }),
      new RegExp(`IMG_1\\.RAF: the RAW file is not on disk, and it has no HD preview`),
    );
  } finally {
    f.done();
  }
});
