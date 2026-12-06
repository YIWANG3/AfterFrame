// edit_asset and apply_frame ask the renderer for an edit of two files (R2's C7): the one
// the pixels are read from (a RAW's rendition, ../rawEditSource.js editSourceFor) and the
// asset's own, which the result is a version of, with its EXIF; and say which picture it
// was. Their quality is a whole number from 1 to 100, 92 where none is given, checked
// before the renderer is asked. Driven through the real JSON-RPC endpoint with a
// fake renderer; e2e 28-mcp-render saves them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { createMcpServer } = require("./server");

// A server with a photo and a RAW whose HD preview is its own size, and the edits its
// renderer is asked for.
async function server(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-edit-source-"));
  const photo = path.join(dir, "photo.jpg");
  const raw = path.join(dir, "IMG_1.dng");
  const hd = path.join(dir, "IMG_1_hd.jpg");
  fs.writeFileSync(photo, "a photo");
  fs.writeFileSync(raw, "a RAW");
  await sharp({ create: { width: 64, height: 48, channels: 3, background: "#808080" } }).jpeg().toFile(hd);
  const assets = {
    photo: { asset_id: "photo", asset_type: "image", image_path: photo },
    raw: { asset_id: "raw", asset_type: "raw", image_path: raw, image_preview_hd_path: hd, image_metadata: { width: 64, height: 48 } },
  };
  const asked = [];
  const mcp = createMcpServer({
    catalog: { state: () => ({ currentCatalogPath: dir, catalogHasDb: () => true }) },
    commands: { async assetDetail({ assetId }) { return assets[assetId]; } },
    tasks: {},
    services: {},
    agentBridge: {
      async askRenderer(kind, payload) {
        asked.push({ kind, payload });
        return { asset: { asset_id: `new${asked.length}` }, saved_path: payload.savePath, width: 64, height: 48 };
      },
    },
  }, { port: 0 });
  await mcp.start();
  t.after(async () => {
    await new Promise((resolve) => mcp.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function call(name, args) {
    const res = await fetch(`http://127.0.0.1:${mcp.server.address().port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    const text = result.content[0].text;
    return result.isError ? { error: text } : JSON.parse(text);
  }
  return { assets, asked, call, hd };
}

const CROP = { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };

test("edit_asset: a RAW's pixels from its HD, a version of the RAW, and the result says so", async (t) => {
  const { assets, asked, call, hd } = await server(t);
  const out = await call("edit_asset", { asset_id: "raw", geometry: CROP });
  assert.equal(out.error, undefined);
  assert.equal(out.source, "hd");
  assert.equal(out.new_asset_id, "new1");
  const { kind, payload } = asked[0];
  assert.equal(kind, "edit");
  assert.deepEqual(
    { pixelPath: payload.pixelPath, originPath: payload.originPath, assetId: payload.assetId, quality: payload.quality },
    { pixelPath: hd, originPath: assets.raw.image_path, assetId: "raw", quality: 92 },
  );
  assert.equal(path.extname(payload.savePath), ".jpg");
  assert.ok(path.basename(payload.savePath).startsWith("IMG_1_edit_"));

  const photo = await call("edit_asset", { asset_id: "photo", geometry: CROP, quality: 40 });
  assert.equal(photo.source, "original");
  assert.deepEqual([asked[1].payload.pixelPath, asked[1].payload.originPath, asked[1].payload.quality], [assets.photo.image_path, assets.photo.image_path, 40]);
});

test("edit_asset's quality: a whole number from 1 to 100, refused before the renderer is asked", async (t) => {
  const { asked, call } = await server(t);
  for (const quality of [0, 101, 92.5, "92", -1]) {
    const { error } = await call("edit_asset", { asset_id: "photo", geometry: CROP, quality });
    assert.match(error ?? "", /quality is a whole number from 1 to 100/, JSON.stringify(quality));
  }
  assert.equal(asked.length, 0);
  for (const quality of [1, 100]) assert.equal((await call("edit_asset", { asset_id: "photo", geometry: CROP, quality })).error, undefined);
  assert.deepEqual(asked.map(({ payload }) => payload.quality), [1, 100]);
});

test("apply_frame: a RAW framed from its HD, a version of the RAW", async (t) => {
  const { assets, asked, call, hd } = await server(t);
  const { results } = await call("apply_frame", { asset_ids: ["raw", "photo"], template: "bar-id" });
  assert.deepEqual(results.map((result) => result.source), ["hd", "original"]);
  assert.deepEqual(asked.map(({ kind, payload }) => [kind, payload.pixelPath, payload.originPath]), [
    ["frame", hd, assets.raw.image_path],
    ["frame", assets.photo.image_path, assets.photo.image_path],
  ]);
});

test("apply_frame's quality: as edit_asset's, refused before the renderer is asked", async (t) => {
  const { asked, call } = await server(t);
  for (const quality of [0, 101, 92.5, "92"]) {
    const { error } = await call("apply_frame", { asset_ids: ["photo"], template: "bar-id", quality });
    assert.match(error ?? "", /quality is a whole number from 1 to 100/, JSON.stringify(quality));
  }
  assert.equal(asked.length, 0);
  await call("apply_frame", { asset_ids: ["photo"], template: "bar-id" });
  await call("apply_frame", { asset_ids: ["photo", "raw"], template: "bar-id", quality: 40 });
  assert.deepEqual(asked.map(({ payload }) => payload.quality), [92, 40, 40]);
});
