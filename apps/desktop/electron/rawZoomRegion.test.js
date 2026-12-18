const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRawZoomRegion } = require("./rawZoomRegion");
const { cacheName } = require("./rawEditSource");

test("a RAW patch needs the catalog path, fits a bounded window and yields to a cached render", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-region-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const raw = path.join(dir, "a.3fr");
  fs.writeFileSync(raw, "stand-in");
  const options = { assetId: "one", path: raw, width: 11664, height: 8750, x: 1200, y: 900, w: 1900, h: 1300 };
  let calls = 0;
  const region = createRawZoomRegion({
    platform: "darwin", nativeBin: dir, getUserDataPath: () => dir,
    commands: { assetDetail: async () => ({ asset_type: "raw", image_path: raw }) },
    run: async () => { calls++; return { stdout: Buffer.from([255, 216, 255, 217]) }; },
  });
  for (const override of [{ x: -1 }, { w: 0 }, { y: 8000 }, { h: 5000, w: 6000 }, { path: "other" }]) {
    assert.equal(await region({ ...options, ...override }), null);
  }
  const pending = region(options);
  assert.equal(await region(options), null);
  assert.match(await pending, /^data:image\/jpeg;base64,/);
  const cancel = createRawZoomRegion({
    platform: "darwin", nativeBin: dir, getUserDataPath: () => dir,
    commands: { assetDetail: async () => ({ asset_type: "raw", image_path: raw }) },
    run: async () => { calls++; throw new Error("should not run after cancellation"); },
  });
  const stopped = cancel({ ...options, requestId: "old" });
  await cancel({ cancel: "old" });
  assert.equal(await stopped, null);
  fs.mkdirSync(path.join(dir, "raw-edit-cache"));
  fs.writeFileSync(path.join(dir, "raw-edit-cache", cacheName(raw, fs.statSync(raw))), "cached");
  assert.equal(await region(options), null);
  assert.equal(calls, 1);
});
