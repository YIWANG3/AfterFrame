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
const { createAgentBridge } = require("../agentBridge");
const { createMcpServer } = require("./server");

// A server with a photo, a HEIC, a RAW whose HD preview is its own size and a RAW on a
// drive that is not there, and the edits its renderer is asked for. `reply(kind,
// payload)`: the renderer's answer, by default a file saved and registered; `agentBridge`:
// another bridge to the window than one that asks it. `looked`: the photos looked up, which
// comes before their pixels are read. `heldOriginals`: the app's, for a file's version.
async function server(t, { reply = null, agentBridge = null, heldOriginals = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-edit-source-"));
  const photo = path.join(dir, "photo.jpg");
  const raw = path.join(dir, "IMG_1.dng");
  const hd = path.join(dir, "IMG_1_hd.jpg");
  fs.writeFileSync(photo, "a photo");
  fs.writeFileSync(raw, "a RAW");
  await sharp({ create: { width: 64, height: 48, channels: 3, background: "#808080" } }).jpeg().toFile(hd);
  const assets = {
    audio: { asset_id: "audio", asset_type: "audio", image_path: path.join(dir, "song.wav") },
    photo: { asset_id: "photo", asset_type: "image", image_path: photo },
    raw: { asset_id: "raw", asset_type: "raw", image_path: raw, image_preview_hd_path: hd, image_metadata: { width: 64, height: 48 } },
    heic: { asset_id: "heic", asset_type: "image", image_path: path.join(dir, "IMG_2.HEIC") },
    gone: { asset_id: "gone", asset_type: "raw", image_path: path.join(dir, "Gone", "IMG_3.RAF"), image_preview_hd_path: path.join(dir, "none.jpg") },
  };
  const asked = [];
  const looked = [];
  const mcp = createMcpServer({
    catalog: { state: () => ({ currentCatalogPath: dir, catalogHasDb: () => true }) },
    commands: { async assetDetail({ assetId }) { looked.push(assetId); return assets[assetId]; } },
    tasks: {},
    services: {},
    heldOriginals,
    agentBridge: agentBridge ?? {
      requireWindow() {},
      async askRenderer(kind, payload) {
        asked.push({ kind, payload });
        if (reply) return reply(kind, payload);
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
    // A tool's error as the server words it: "Error: " and the message.
    return result.isError ? { error: text.replace(/^Error: /, "") } : JSON.parse(text);
  }
  return { assets, asked, looked, call, hd, dir };
}

// What the renderer was asked to draw: not apply_frame's check of its template.
const drawn = (asked) => asked.filter(({ kind }) => kind !== "frameCheck");

const CROP = { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };

test("audio stays out of image edits and collages", async (t) => {
  const { asked, call } = await server(t);
  const edit = await call("edit_asset", { asset_id: "audio", geometry: CROP });
  assert.match(edit.error, /audio track/);
  const collage = await call("render_collage", { asset_ids: ["photo", "audio"] });
  assert.match(collage.error, /audio track/);
  assert.deepEqual(asked, []);
});

test("add_text sends the original units to the editor and returns a derived version", async (t) => {
  const { asked, call, assets } = await server(t);
  const out = await call("add_text", {
    asset_id: "photo", text: "雪\nSnow", x: 0, y: 0.3, size: 0.1, align: "left",
    color: "#123456", stroke_color: "#abcdef", stroke_width: 0, opacity: 0,
  });
  assert.equal(out.error, undefined);
  assert.equal(asked.length, 1);
  const [{ kind, payload }] = asked;
  assert.equal(kind, "edit");
  assert.equal(payload.pixelPath, assets.photo.image_path);
  assert.equal(payload.quality, 95);
  assert.deepEqual(payload.textOverlay, {
    text: "雪\nSnow", x: 0, y: 0.3, size: 0.1, align: "left",
    color: "#123456", strokeColor: "#abcdef", strokeWidth: 0, opacity: 0,
  });
  assert.match(path.basename(out.path), /^photo_text_[0-9a-f]{8}\.jpg$/);
  assert.equal(out.path, payload.savePath);
  assert.deepEqual([out.source_asset_id, out.new_asset_id], ["photo", "new1"]);
  assert.ok(out.thumbnail_url.includes("new1"));
  assert.equal((await call("add_text", { asset_id: "photo", text: " " })).error, "text is empty");
  assert.match((await call("add_text", { asset_id: "photo", text: "x", align: "bad" })).error, /align must/);
  assert.match((await call("add_text", { asset_id: "photo", text: "x", stroke_width: 1.5 })).error, /stroke_width must/);
  assert.equal(asked.length, 1);
});

// A renderer that did not answer in time may still put its version in the catalog: the
// call ends with its error, and nothing draws the text another way.
test("a renderer that does not answer is not followed by another drawing", async (t) => {
  const { asked, call } = await server(t, {
    reply() { throw new Error("The renderer did not answer in 120 s"); },
  });
  assert.equal((await call("add_text", { asset_id: "photo", text: "雪", stroke_width: 0, opacity: 0.35 })).error, "The renderer did not answer in 120 s");
  assert.deepEqual(asked.map(({ kind }) => kind), ["edit"]);
});

// On macOS the app, and this server, outlive the last window. A RAW's first render takes
// seconds: it is not made to say afterwards that there is no window to draw in.
test("without a window every tool that draws in it is refused before a photo is looked at", async (t) => {
  const bridge = createAgentBridge({ BrowserWindow: { getAllWindows: () => [] }, ipcMain: { on() {} } });
  const { looked, call, dir } = await server(t, { agentBridge: bridge });
  for (const [tool, args] of [
    ["add_text", { asset_id: "raw", text: "雪" }],
    ["edit_asset", { asset_id: "raw", geometry: CROP }],
    ["apply_frame", { asset_ids: ["raw", "photo"], template: "bar-id" }],
    ["render_collage", { asset_ids: ["raw", "photo"] }],
    ["get_editor_capabilities", {}],
  ]) {
    assert.deepEqual(await call(tool, args), { error: "App window is not available — rendering tools need the AfterFrame window open." }, tool);
  }
  assert.deepEqual(looked, []);
  assert.equal(fs.existsSync(path.join(dir, "derived")), false);
});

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

// By the clock two calls in one millisecond had one name, and the second wrote over the
// first. Digits, as the clock's were: tests/test_metadata.py has why.
test("what is made of one photo in one millisecond has names of its own", async (t) => {
  const { call } = await server(t);
  t.mock.method(Date, "now", () => 1_766_361_600_000);
  const edit = () => call("edit_asset", { asset_id: "photo", geometry: CROP });
  const collage = () => call("render_collage", { asset_ids: ["photo", "heic", "raw"], per_page: 2 });
  const [a, b, framed, first, second] = await Promise.all([
    edit(), edit(), call("apply_frame", { asset_ids: ["photo", "photo"], template: "bar-id" }), collage(), collage(),
  ]);
  const names = (rows) => rows.map((row) => path.basename(row.path));
  const all = [names([a, b]), names(framed.results), names(first.results), names(second.results)];
  for (const name of all[0]) assert.match(name, /^photo_edit(_\d{2}){9}\.jpg$/);
  for (const name of all[1]) assert.match(name, /^photo_frame(_\d{2}){9}\.jpg$/);
  // The pages of a call are one set: the same number, each its own page.
  for (const [one, two] of [all[2], all[3]]) {
    assert.match(one, /^collage(_\d{2}){9}_p1\.jpg$/);
    assert.equal(two, one.replace("_p1", "_p2"));
  }
  assert.equal(new Set(all.flat()).size, 8);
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

test("what a recipe says of its photo: the asset, which picture of it, and the version of its own file", async (t) => {
  const { asked, call } = await server(t, { heldOriginals: { versionOf: async (file) => `version of ${path.basename(file)}` } });
  await call("edit_asset", { asset_id: "raw", geometry: CROP });
  await call("apply_frame", { asset_ids: ["raw", "heic"], template: "polaroid" });
  assert.deepEqual(
    drawn(asked).map(({ kind, payload: { assetId, source, version } }) => [kind, assetId, source, version]),
    [["edit", "raw", "hd", "version of IMG_1.dng"], ["frame", "raw", "hd", "version of IMG_1.dng"], ["frame", "heic", "original", "version of IMG_2.HEIC"]],
  );
});

test("a version saved without its recipe says why; one with it has no word of it", async (t) => {
  const recipes = [{ stored: false, reason: "too_large" }, { stored: true }, { stored: false, reason: "source_not_in_library" }];
  const { call } = await server(t, {
    reply: (kind, { savePath }) => (kind === "frameCheck" ? {} : { asset: { asset_id: "new" }, saved_path: savePath, width: 64, height: 48, recipe: recipes.shift() }),
  });
  assert.equal((await call("edit_asset", { asset_id: "photo", geometry: CROP })).recipe_error, "too_large");
  const { results } = await call("apply_frame", { asset_ids: ["photo", "photo"], template: "polaroid" });
  assert.deepEqual(results.map((row) => [row.error, row.recipe_error]), [[undefined, undefined], [undefined, "source_not_in_library"]]);
});

test("apply_frame: a RAW framed from its HD, a version of the RAW", async (t) => {
  const { assets, asked, call, hd } = await server(t);
  const { results } = await call("apply_frame", { asset_ids: ["raw", "photo"], template: "bar-id" });
  assert.deepEqual(results.map((result) => result.source), ["hd", "original"]);
  assert.deepEqual(drawn(asked).map(({ kind, payload }) => [kind, payload.pixelPath, payload.originPath]), [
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
  assert.deepEqual(drawn(asked).map(({ payload }) => payload.quality), [92, 40, 40]);
});

// What the renderer refuses is refused before the pixels are read: a RAW's first render
// takes seconds, and a RAW not on disk with no HD preview is an error of its own.
test("edit_asset refuses half a quarter turn and a layer that is no layer before it reads the photo", async (t) => {
  const { asked, call } = await server(t);
  assert.equal((await call("edit_asset", { asset_id: "gone", geometry: { quarter_turns: 0.5 } })).error, "quarter_turns must be a whole number: 0.5");
  assert.match((await call("edit_asset", { asset_id: "gone", layers: [{ type: "video" }] })).error, /^unsupported layer type: video \(supported: text, sticker\)/);
  assert.equal((await call("edit_asset", { asset_id: "gone", layers: [{ type: "text" }] })).error, "text layer requires text");
  assert.match((await call("edit_asset", { asset_id: "gone", layers: [{ type: "sticker" }] })).error, /^sticker layer requires path/);
  assert.equal(asked.length, 0);
  // What it takes goes on to the photo: this one is not on disk, and has no HD preview.
  assert.match((await call("edit_asset", { asset_id: "gone", geometry: { quarter_turns: 1 }, layers: [{ type: "text", text: "x" }] })).error,
    /IMG_3\.RAF: the RAW file is not on disk, and it has no HD preview/);
});

test("apply_frame checks its template once, before it reads any photo; refused, it is refused for each", async (t) => {
  const { asked, call } = await server(t, {
    reply: (kind, payload) => {
      if (kind === "frameCheck" && payload.templateId === "bar-idd") throw new Error("unknown frame template 'bar-idd' — valid: bar-id");
      return { asset: { asset_id: "new" }, saved_path: payload.savePath, width: 64, height: 48 };
    },
  });
  const { results } = await call("apply_frame", { asset_ids: ["gone", "raw", "photo"], template: "bar-idd", background: "blur" });
  assert.deepEqual(results, ["gone", "raw", "photo"].map((id) => ({ source_asset_id: id, error: "unknown frame template 'bar-idd' — valid: bar-id" })));
  assert.deepEqual(asked.map(({ kind, payload }) => [kind, payload.templateId, payload.options.background]), [["frameCheck", "bar-idd", "blur"]]);
  // Taken: each photo framed, the check asked once.
  asked.length = 0;
  const framed = await call("apply_frame", { asset_ids: ["raw", "photo"], template: "bar-id" });
  assert.deepEqual(framed.results.map(({ error }) => error), [undefined, undefined]);
  assert.deepEqual(asked.map(({ kind }) => kind), ["frameCheck", "frame", "frame"]);
});

// R2's C6: past what a canvas draws the renderer saves as large as one draws; the agent
// is told, as the editor's user is.
test("edit_asset and apply_frame say the size of what they saved, and that it is smaller than the edit", async (t) => {
  const { call } = await server(t, {
    reply: (kind, payload) => (kind === "frameCheck" ? {} : {
      asset: { asset_id: "new" }, saved_path: payload.savePath, width: 65535, height: 646, route: "canvas", smaller: { w: 65535, h: 646 },
    }),
  });
  const edited = await call("edit_asset", { asset_id: "photo", canvas: { pad: { left: 50, right: 50 } } });
  assert.deepEqual([edited.width, edited.height, edited.smaller], [65535, 646, { width: 65535, height: 646 }]);
  const { results: [framed] } = await call("apply_frame", { asset_ids: ["photo"], template: "bar-id", ratio: "1:100" });
  assert.deepEqual(framed.smaller, { width: 65535, height: 646 });
});

test("at the photo's size there is no word of smaller", async (t) => {
  const { call } = await server(t);
  const edited = await call("edit_asset", { asset_id: "photo", geometry: CROP });
  assert.deepEqual([edited.width, edited.height, "smaller" in edited], [64, 48, false]);
  const { results: [framed] } = await call("apply_frame", { asset_ids: ["photo"], template: "bar-id" });
  assert.equal("smaller" in framed, false);
});

// A HEIC (PSD, TIFF) drawn on a canvas is drawn from the JPEG the app makes of it, as
// crop_assets says of its own cut; the main process's save reads the file itself.
test("a HEIC drawn on a canvas was drawn from its transcode, and the result says so", async (t) => {
  let route = "canvas";
  const { call } = await server(t, {
    reply: (kind, payload) => (kind === "frameCheck" ? {} : { asset: { asset_id: "new" }, saved_path: payload.savePath, width: 64, height: 48, route }),
  });
  assert.equal((await call("edit_asset", { asset_id: "heic", layers: [{ type: "text", text: "x" }] })).source, "transcode");
  assert.equal((await call("apply_frame", { asset_ids: ["heic"], template: "bar-id" })).results[0].source, "transcode");
  assert.equal((await call("edit_asset", { asset_id: "photo", layers: [{ type: "text", text: "x" }] })).source, "original");
  route = "sharp";
  assert.equal((await call("edit_asset", { asset_id: "heic", geometry: CROP })).source, "original");
});

// A file written and not in the catalog is no version of anything, and nothing reaches it
// in derived/ (delete_assets, the derived files' trash): it is removed. A renderer that
// did not answer in time may still register its file: that one stays.
test("a file written but not in the catalog is removed, and the error says so", async (t) => {
  let failure = "sidecar down";
  const written = [];
  const { call } = await server(t, {
    reply: (kind, payload) => {
      if (kind === "frameCheck") return {};
      fs.mkdirSync(path.dirname(payload.savePath), { recursive: true });
      fs.writeFileSync(payload.savePath, "a JPEG");
      written.push(payload.savePath);
      if (failure === "timeout") throw new Error("The renderer did not answer in 120 s");
      throw new Error(`${payload.savePath} was written but is not in the catalog: ${failure}`);
    },
  });
  const edited = await call("edit_asset", { asset_id: "photo", geometry: CROP });
  assert.equal(edited.error, `${written[0]} was written but is not in the catalog: sidecar down; the file was removed`);
  assert.equal(fs.existsSync(written[0]), false);
  const { results: [framed] } = await call("apply_frame", { asset_ids: ["photo"], template: "bar-id" });
  assert.equal(framed.error, `${written[1]} was written but is not in the catalog: sidecar down; the file was removed`);
  assert.equal(fs.existsSync(written[1]), false);
  failure = "timeout";
  assert.equal((await call("edit_asset", { asset_id: "photo", geometry: CROP })).error, "The renderer did not answer in 120 s");
  assert.equal(fs.existsSync(written[2]), true);
});
