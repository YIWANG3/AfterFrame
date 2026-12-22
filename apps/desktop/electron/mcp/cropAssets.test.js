// crop_assets, from the agent's arguments to the file on disk: the real JSON-RPC
// endpoint, tool and sharp pipeline (../ipc/saveFile.js), with a fake sidecar.
// What it must land on is the shared geometry (../../shared/editGeometry.mjs),
// the one the editor previews with — above all for what only an agent asks for:
// a free angle without a crop box, whose corners no photo covers. Which box the
// arguments mean is cropGeometry.test.js's; e2e 108-mcp-crop-heic runs the same
// tool in the app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");

const { createMcpServer } = require("./server");
const { fingerprintOf } = require("../editRecipes");
const { createRecipePreparer } = require("../ipc/editAssets");
const { fileIdentity } = require("../ipc/renditionInfo");
const saveFile = require("../ipc/saveFile");
const {
  cropFits, d4FromExif, d4Invert, d4ToSharp, geometryFromLegacy, makeFrames, rasterize, sharpLattice,
} = require("../../shared/editGeometry.mjs");
const { checkRecipe, readRecipe } = require("../../shared/editRecipe.mjs");
const { version: APP_VERSION } = require("../../package.json");

// A RAW's EXIF, read where a cut's pixels are another file's (metadataPath).
const RAW_METADATA = { camera_make: "Synthetic", camera_model: "Synthetic DNG" };
const { processAndSave } = saveFile.register({
  ipcMain: { handle() {} },
  dialogs: {},
  rootDir: os.tmpdir(),
  writeImageWithSourceMetadata: async () => {},
  media: { addAllowedMediaDir: () => {} },
  commands: { readImageMetadata: async () => RAW_METADATA },
  strictRounding: true,
});

const EXIF_TAGS = [1, 2, 3, 4, 5, 6, 7, 8];

// One catalog of photos, `{ id: image path }` (or the asset's row, for a RAW),
// served by a running MCP server. A RAW is rendered by renderRawFull. `stored`: what
// quickRegister says of a recipe.
async function library(t, photos, { transcodeToJpeg, imageMetadata, renderRawFull, stored = { stored: true }, prepareEditRecipe } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-crop-"));
  const calls = { saves: [], registered: [], recipes: [] };
  const mcp = createMcpServer({
    catalog: { state: () => ({ currentCatalogPath: dir, catalogHasDb: () => true }) },
    getUserDataPath: () => path.join(dir, "userData"),
    commands: {
      async assetDetail({ assetId }) {
        if (!photos[assetId]) throw new Error(`unknown export asset ${assetId}`);
        const photo = photos[assetId];
        return typeof photo === "string" ? { asset_id: assetId, image_path: photo } : { asset_id: assetId, ...photo };
      },
      renderRawFull,
      async quickRegister({ editRecipe, ...options }) {
        calls.registered.push(options);
        calls.recipes.push(editRecipe);
        return { asset_id: `new${calls.registered.length}`, image_path: options.imagePath, edit_recipe: editRecipe ? stored : { dropped: false } };
      },
      async readImageMetadata() {
        return imageMetadata || null;
      },
    },
    tasks: {},
    services: {
      saveFile: {
        processAndSave(options) {
          calls.saves.push(options);
          return processAndSave(options);
        },
      },
      editRecipes: {
        prepareEditRecipe: prepareEditRecipe ?? createRecipePreparer({
          catalogPath: () => dir, isAllowed: async () => true, versionOf: fileIdentity, personalLogos: () => [],
          renditionInfo: async ({ path: file }) => ({ orientation: (await sharp(file).metadata()).orientation }),
        }),
      },
    },
    heldOriginals: { versionOf: fileIdentity },
    agentBridge: {},
    transcodeToJpeg,
  }, { port: 0 });
  await mcp.start();
  t.after(async () => {
    await new Promise((resolve) => mcp.server.close(resolve));
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  async function crop(args) {
    const res = await fetch(`http://127.0.0.1:${mcp.server.address().port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crop_assets", arguments: args } }),
    });
    const { result } = await res.json();
    const text = result.content[0].text;
    return result.isError ? { error: text } : JSON.parse(text);
  }

  // The recipe stored with every file says how to cut it again: the whole pixels it was cut on.
  async function assertRecut(recipe, { sourcePath, crop: box, ...turns }, { width, height }) {
    assert.equal(checkRecipe(recipe), null);
    const { doc, readOnly } = readRecipe(JSON.stringify(recipe));
    assert.equal(readOnly, null);
    const s1 = await saveFile.uprightSize(sourcePath);
    const cutBy = (geometry) => {
      const { extract, bounds } = sharpLattice(makeFrames(geometry, { s1 }));
      return { extract, bounds };
    };
    const [photo] = doc.artboards[0].children;
    assert.deepEqual(cutBy(photo.geometry), cutBy(geometryFromLegacy({ ...turns, normalizedCrop: box })));
    assert.deepEqual([recipe.file.width, recipe.file.height], [width, height]);
    assert.equal(doc.sources.s1.s1Aspect, s1.w / s1.h);
  }

  // One photo, which must work: the result row. In every mode it has the file's size.
  async function cropOne(id, args) {
    const { error, results } = await crop({ asset_ids: [id], ...args });
    assert.equal(error, undefined);
    assert.equal(results.length, 1);
    assert.equal(results[0].error, undefined);
    const { width, height } = await sharp(results[0].path).metadata();
    assert.deepEqual([results[0].width, results[0].height], [width, height]);
    const recipe = calls.recipes[calls.registered.findIndex(({ imagePath }) => imagePath === results[0].path)];
    if (recipe) await assertRecut(recipe, calls.saves.findLast(({ savePath }) => savePath === results[0].path), { width, height });
    return results[0];
  }

  return { dir, calls, crop, cropOne };
}

// ── Photos ───────────────────────────────────────────────────────────────────

const RED = [220, 30, 30];
const GREEN = [30, 200, 30];
const BLUE = [40, 40, 220];
const YELLOW = [220, 220, 40];
const GREY = [120, 120, 120];

// `pixel(x, y)` drawn upright at width × height, and stored the way a camera
// held at that EXIF orientation stores it.
async function writePhoto(file, { width, height, tag = 1, pixel }) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(pixel(x, y), (y * width + x) * 3);
  }
  const { angle, flop } = d4ToSharp(d4Invert(d4FromExif(tag)));
  let pipeline = sharp(data, { raw: { width, height, channels: 3 } }).rotate(angle);
  if (flop) pipeline = pipeline.flop();
  pipeline = pipeline.withMetadata({ orientation: tag });
  if (file.endsWith(".png")) pipeline = pipeline.png();
  else pipeline = pipeline.jpeg({ quality: 100, chromaSubsampling: "4:4:4" });
  await pipeline.toFile(file);
  return file;
}

// Red, green / blue, yellow.
const quarters = (width, height) => (x, y) => {
  if (y < height / 2) return x < width / 2 ? RED : GREEN;
  return x < width / 2 ? BLUE : YELLOW;
};

// Grey, with a red mark centred on (cx, cy).
const marked = (cx, cy) => (x, y) => (Math.abs(x + 0.5 - cx) <= 6 && Math.abs(y + 0.5 - cy) <= 6 ? RED : GREY);

async function readPixels(file) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  return {
    width,
    height,
    channels,
    at(x, y) {
      assert.ok(x >= 0 && x < width && y >= 0 && y < height, `${x},${y} is not on the ${width}×${height} image`);
      return [...data.subarray((y * width + x) * channels, (y * width + x + 1) * channels)];
    },
  };
}

// The middle of the red mark.
function markCentre(image) {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [r, g, b] = image.at(x, y);
      if (r < 190 || g > 80 || b > 80) continue;
      sx += x + 0.5;
      sy += y + 0.5;
      n += 1;
    }
  }
  assert.ok(n > 50, "the mark is missing");
  return [sx / n, sy / n];
}

function countEmpty(image) {
  let empty = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [r, g, b, alpha = 255] = image.at(x, y);
      if (alpha < 255 || r + g + b < 100) empty += 1;
    }
  }
  return empty;
}

function assertNear(actual, expected, eps, message) {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, i) => {
    assert.ok(Math.abs(value - expected[i]) <= eps, `${message}: ${actual} is not ${expected}`);
  });
}

// What the arguments mean to the shared geometry, for a photo upright at s1.
function framesFor(args, s1) {
  const geometry = geometryFromLegacy({
    quarterTurns: args.quarter_turns,
    flipX: args.flip_x,
    flipY: args.flip_y,
    freeAngle: args.free_angle,
    crop: args.rect && { x: args.rect.x, y: args.rect.y, width: args.rect.w, height: args.rect.h },
  });
  return { geometry, frames: makeFrames(geometry, { s1 }) };
}

// ── Tests ────────────────────────────────────────────────────────────────────

test("free_angle without a rect: the photo's own size, turned about its centre, the corners empty", async (t) => {
  const s1 = { w: 399, h: 601 };
  const mark = [110, 190];
  const photos = {};
  const { dir, calls, cropOne } = await library(t, photos);
  // A portrait phone shot, stored on its side.
  photos.jpg = await writePhoto(path.join(dir, "portrait.jpg"), { width: s1.w, height: s1.h, tag: 6, pixel: marked(...mark) });
  photos.png = await writePhoto(path.join(dir, "portrait.png"), { width: s1.w, height: s1.h, pixel: marked(...mark) });

  for (const id of ["jpg", "png"]) {
    for (const angle of [6, -6, 45]) {
      const label = `${id} at ${angle}°`;
      const result = await cropOne(id, { free_angle: angle });
      const saved = calls.saves.at(-1);
      assert.deepEqual(saved, {
        sourcePath: photos[id],
        savePath: result.path,
        quarterTurns: 0,
        freeAngle: angle,
        flipX: false,
        flipY: false,
        crop: null,
      }, label);

      const image = await readPixels(result.path);
      assert.deepEqual([image.width, image.height], [399, 601], label);
      // The whole photo is a box the turned photo does not fill: the saved
      // size is the geometry's, the part sharp cuts is the lattice's.
      const { geometry, frames } = framesFor({ free_angle: angle }, s1);
      assert.equal(cropFits(geometry, frames.s2), false, label);
      assert.deepEqual(rasterize(frames).size, { w: 399, h: 601 }, label);
      const { extract } = sharpLattice(frames);
      assert.deepEqual([extract.width, extract.height], [399, 601], label);
      assertNear(markCentre(image), frames.P("S1", "S3")(mark), 1.5, `${label}: the mark`);
      // Transparent where the format has it, black where it does not.
      for (const [x, y] of [[1, 1], [397, 1], [1, 599], [397, 599]]) {
        const pixel = image.at(x, y);
        if (id === "png") assert.equal(pixel[3], 0, `${label}: corner ${x},${y} is ${pixel}`);
        else assert.ok(pixel.every((value) => value < 40), `${label}: corner ${x},${y} is ${pixel}`);
      }
    }
  }
});

test("free_angle with a rect: the photo turns under the box, and a box inside it has no empty corner", async (t) => {
  const s1 = { w: 399, h: 601 };
  const rect = { x: 0.2, y: 0.3, w: 0.5, h: 0.5 };
  const mark = [140, 280]; // in the box, off its centre (179.55, 330.55)
  const photos = {};
  const { dir, calls, cropOne } = await library(t, photos);
  photos.a = await writePhoto(path.join(dir, "a.jpg"), { width: s1.w, height: s1.h, tag: 6, pixel: marked(...mark) });

  for (const angle of [6, -6, 12.5]) {
    const args = { rect, free_angle: angle };
    const result = await cropOne("a", args);
    assert.deepEqual(calls.saves.at(-1).crop, { x: 0.2, y: 0.3, width: 0.5, height: 0.5 });
    const image = await readPixels(result.path);
    assert.deepEqual([image.width, image.height], [200, 301], `${angle}°`);
    const { geometry, frames } = framesFor(args, s1);
    assert.equal(cropFits(geometry, frames.s2), true);
    assert.deepEqual(rasterize(frames).size, { w: 200, h: 301 });
    assertNear(markCentre(image), frames.P("S1", "S3")(mark), 1.5, `${angle}°: the mark`);
    assert.equal(countEmpty(image), 0, `${angle}°`);
  }
});

// The angle comes after the turns and the flips, so a flip never changes the
// way it turns, and a photo's EXIF orientation never changes anything.
test("without a rect, every EXIF orientation × turn × flip × angle is the whole photo, as the geometry places it", async (t) => {
  const s1 = { w: 120, h: 80 };
  const photos = {};
  const { dir, cropOne } = await library(t, photos);
  const edits = [
    { quarter_turns: 1 },
    { flip_x: true },
    { quarter_turns: 3, flip_y: true },
    { quarter_turns: 2, flip_x: true, flip_y: true, free_angle: 10 },
    { quarter_turns: 1, flip_x: true, free_angle: -20 },
    { flip_y: true, free_angle: 10 },
  ];
  for (const tag of EXIF_TAGS) {
    const id = `tag${tag}`;
    photos[id] = await writePhoto(path.join(dir, `${id}.jpg`), { width: s1.w, height: s1.h, tag, pixel: quarters(s1.w, s1.h) });
    // As every viewer shows it: the photo really is stored at that orientation.
    const upright = await readPixels(await sharp(photos[id]).rotate().png().toBuffer());
    assert.deepEqual([upright.width, upright.height], [s1.w, s1.h]);
    for (const [x, y, colour] of [[8, 8, RED], [112, 8, GREEN], [8, 72, BLUE], [112, 72, YELLOW]]) {
      assertNear(upright.at(x, y), colour, 45, `tag ${tag}: ${x},${y} upright`);
    }
    for (const args of edits) {
      const label = `tag ${tag} ${JSON.stringify(args)}`;
      const image = await readPixels((await cropOne(id, args)).path);
      const { frames } = framesFor(args, s1);
      assert.deepEqual({ w: image.width, h: image.height }, rasterize(frames).size, label);
      const toContent = frames.P("S1n", "S3");
      for (const [u, v, colour] of [
        [0.25, 0.25, RED], [0.75, 0.25, GREEN], [0.25, 0.75, BLUE], [0.75, 0.75, YELLOW],
        [0.45, 0.42, RED], [0.55, 0.42, GREEN], [0.45, 0.58, BLUE], [0.55, 0.58, YELLOW],
      ]) {
        const [x, y] = toContent([u, v]);
        assertNear(image.at(Math.floor(x), Math.floor(y)).slice(0, 3), colour, 45, `${label}: ${u},${v}`);
      }
    }
  }
});

test("the rect is of the turned photo; a turn goes round the circle", async (t) => {
  const s1 = { w: 399, h: 601 };
  const photos = {};
  const { dir, cropOne } = await library(t, photos);
  photos.a = await writePhoto(path.join(dir, "a.jpg"), { width: s1.w, height: s1.h, tag: 6, pixel: quarters(s1.w, s1.h) });
  for (const [args, size, corner] of [
    [{ quarter_turns: 1 }, [601, 399], BLUE],
    [{ quarter_turns: -1 }, [601, 399], GREEN],
    [{ quarter_turns: 4 }, [399, 601], RED],
    // Halves of an odd side: 199.5 × 300.5 is 200 × 301, up to the far edges.
    [{ rect: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }, [200, 301], YELLOW],
    [{ rect: { x: 0, y: 0.5, w: 0.25, h: 0.5 }, quarter_turns: 1 }, [150, 200], YELLOW],
    [{ rect: { x: 0.8, y: 0.8, w: 0.5, h: 0.5 } }, [80, 120], YELLOW], // past the edge: cut short
  ]) {
    const label = JSON.stringify(args);
    const image = await readPixels((await cropOne("a", args)).path);
    assert.deepEqual([image.width, image.height], size, label);
    assertNear(image.at(8, 8), corner, 45, label);
  }
});

test("a HEIC's free_angle turns the render the editor shows, by the render's own tag", async (t) => {
  const s1 = { w: 399, h: 601 };
  const mark = [110, 190];
  const photos = {};
  const asked = [];
  let render;
  const { dir, calls, cropOne } = await library(t, photos, {
    transcodeToJpeg: async (file) => {
      asked.push(file);
      return render;
    },
    imageMetadata: { camera_make: "Canon", camera_model: "Canon EOS R6m2" },
  });
  render = await writePhoto(path.join(dir, "render.jpg"), { width: s1.w, height: s1.h, tag: 6, pixel: marked(...mark) });
  photos.heic = path.join(dir, "IMG_1.HEIC");
  fs.writeFileSync(photos.heic, "not something sharp reads");

  const result = await cropOne("heic", { free_angle: 6 });
  assert.deepEqual(asked, [photos.heic]);
  assert.equal(path.extname(result.path), ".jpg");
  assert.equal(path.dirname(result.path), path.join(dir, "derived"));
  // Registered as a version of the HEIC, not of its render.
  assert.deepEqual(calls.registered, [{ imagePath: result.path, originPath: photos.heic }]);
  // This one's header can't be read either, so only the render is cut (one whose pixels
  // alone can't, which is tried first, is saveGeometry.test.js's).
  assert.equal(result.source, "transcode");
  assert.equal(calls.saves.length, 1);
  assert.deepEqual({ ...calls.saves[0], exif: undefined }, {
    sourcePath: render, savePath: result.path, quarterTurns: 0, freeAngle: 6, flipX: false, flipY: false, crop: null, exif: undefined,
  });

  const image = await readPixels(result.path);
  assert.deepEqual([image.width, image.height], [399, 601]);
  const { frames } = framesFor({ free_angle: 6 }, s1);
  assertNear(markCentre(image), frames.P("S1", "S3")(mark), 1.5, "the mark");
  const meta = await sharp(result.path).metadata();
  assert.equal(meta.orientation, 1);
  assert.ok(meta.exif.includes("Canon EOS R6m2"), "the original's EXIF");
});

// A RAW is cut from the picture the editor edits it from (../rawEditSource.js
// editSourceFor), a version of the RAW, with the RAW's EXIF: its HD where that
// is the RAW's size, else the RAW rendered at full size.
test("a RAW is cut from its HD, or its full render, and is a version of the RAW", async (t) => {
  const photos = {};
  const rendered = [];
  const { dir, calls, cropOne } = await library(t, photos, {
    async renderRawFull(raw, target) {
      rendered.push(raw);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      await writePhoto(target, { width: 400, height: 300, pixel: quarters(400, 300) });
      return { renderer: "image-io" };
    },
  });
  const raw = (name, hd) => {
    const file = path.join(dir, `${name}.dng`);
    fs.writeFileSync(file, "a RAW sharp never reads");
    return { asset_type: "raw", image_path: file, image_preview_hd_path: hd, image_metadata: { width: 400, height: 300 } };
  };
  photos.full = raw("full", await writePhoto(path.join(dir, "full_hd.jpg"), { width: 400, height: 300, pixel: quarters(400, 300) }));
  photos.small = raw("small", await writePhoto(path.join(dir, "small_hd.jpg"), { width: 200, height: 150, pixel: quarters(200, 150) }));
  const rect = { x: 0.5, y: 0, w: 0.5, h: 0.5 }; // the green quarter

  for (const [id, source] of [["full", "hd"], ["small", "full-render"]]) {
    const result = await cropOne(id, { rect });
    assert.equal(result.source, source, id);
    assert.equal(path.extname(result.path), ".jpg");
    const save = calls.saves.at(-1);
    assert.equal(save.metadataPath, photos[id].image_path, id);
    assert.equal(calls.registered.at(-1).originPath, photos[id].image_path, id);
    const image = await readPixels(result.path);
    assert.deepEqual([image.width, image.height], [200, 150], id);
    assertNear(image.at(100, 75), GREEN, 12, id);
    assert.ok((await sharp(result.path).metadata()).exif.includes("Synthetic DNG"), `${id}: the RAW's EXIF`);
  }
  assert.equal(calls.saves[0].sourcePath, photos.full.image_preview_hd_path);
  assert.equal(path.dirname(calls.saves[1].sourcePath), path.join(dir, "userData", "raw-edit-cache"));
  assert.deepEqual(rendered, [photos.small.image_path]);
});

test("a photo that cannot be cut is its own error; the others go on", async (t) => {
  const photos = {};
  const { dir, calls, crop } = await library(t, photos);
  photos.good = await writePhoto(path.join(dir, "good.jpg"), { width: 60, height: 40, pixel: quarters(60, 40) });
  photos.gone = path.join(dir, "gone.jpg");
  const { results } = await crop({ asset_ids: ["gone", "unknown", "good"], free_angle: 5 });
  assert.deepEqual(results.map((row) => [row.source_asset_id, !!row.error]), [["gone", true], ["unknown", true], ["good", false]]);
  assert.match(results[1].error, /unknown export asset/);
  assert.equal(calls.registered.length, 1);
  assert.ok(fs.existsSync(results[2].path));
});

// The ratio mode was the sidecar's (Pillow): the same pixels, at the same quality.
test("a ratio is cut as a rect is, the way up the photo shows, at quality 95", async (t) => {
  const s1 = { w: 399, h: 601 };
  const photos = {};
  const { dir, calls, cropOne } = await library(t, photos);
  photos.jpg = await writePhoto(path.join(dir, "portrait.jpg"), { width: s1.w, height: s1.h, tag: 6, pixel: quarters(s1.w, s1.h) });
  photos.png = await writePhoto(path.join(dir, "portrait.png"), { width: s1.w, height: s1.h, pixel: quarters(s1.w, s1.h) });

  // 399 × 399 of it; from the top 300.5 rows are red and green, from the bottom blue and yellow.
  for (const [id, gravity, corner] of [["jpg", "top", RED], ["jpg", "bottom", BLUE], ["png", undefined, RED]]) {
    const label = `${id} ${gravity}`;
    const result = await cropOne(id, { ratio: "1:1", gravity });
    assert.deepEqual([result.width, result.height, result.source], [399, 399, "original"], label);
    // "_crop" is what the sidecar knows a ratio's by (tests/test_derived.py).
    assert.match(path.basename(result.path), new RegExp(`_crop(_\\d{2}){9}\\.${id}$`), label);
    assert.equal(calls.saves.at(-1).quality, 95);
    assert.deepEqual(calls.registered.at(-1), { imagePath: result.path, originPath: photos[id] });
    const image = await readPixels(result.path);
    assertNear(image.at(8, gravity === "bottom" ? 390 : 8).slice(0, 3), corner, 45, label);
  }
  // Centred: the 202 rows to spare are 101 above and 101 below, so blue begins at 300.5 - 101.
  const centred = await readPixels(calls.registered.at(-1).imagePath);
  assert.deepEqual(centred.at(8, 198).slice(0, 3), RED);
  assert.deepEqual(centred.at(8, 201).slice(0, 3), BLUE);
  // The other modes keep the save's own quality.
  await cropOne("jpg", { flip_x: true });
  assert.equal(calls.saves.at(-1).quality, undefined);
});

// By the clock two crops in one millisecond had one name, and the second wrote over the first.
test("two crops of a photo in one millisecond are two files", async (t) => {
  const photos = {};
  const { dir, cropOne } = await library(t, photos);
  photos.a = await writePhoto(path.join(dir, "IMG_1.jpg"), { width: 60, height: 40, pixel: quarters(60, 40) });
  t.mock.method(Date, "now", () => 1_766_361_600_000);
  const [left, all] = await Promise.all([cropOne("a", { rect: { x: 0, y: 0, w: 0.5, h: 1 } }), cropOne("a", { quarter_turns: 1 })]);
  for (const { path: file } of [left, all]) assert.match(path.basename(file), /^IMG_1_edit(_\d{2}){9}\.jpg$/);
  assert.notEqual(left.path, all.path);
  assert.deepEqual([left.width, left.height, all.width, all.height], [30, 40, 40, 60]);
});

test("a ratio of a RAW is of the picture the editor edits it from", async (t) => {
  const photos = {};
  const { dir, calls, cropOne } = await library(t, photos);
  const file = path.join(dir, "a.dng");
  fs.writeFileSync(file, "a RAW sharp never reads");
  const hd = await writePhoto(path.join(dir, "a_hd.jpg"), { width: 400, height: 300, pixel: quarters(400, 300) });
  photos.raw = { asset_type: "raw", image_path: file, image_preview_hd_path: hd, image_metadata: { width: 400, height: 300 } };
  const result = await cropOne("raw", { ratio: "2:1", gravity: "bottom" });
  assert.deepEqual([result.width, result.height, result.source], [400, 200, "hd"]);
  assert.equal(calls.registered[0].originPath, file);
  // Not "_crop": the sidecar would put it under any JPEG of the RAW's name (repair_resource_sets).
  assert.match(path.basename(result.path), /^a_edit(_\d{2}){9}\.jpg$/);
});

test("arguments that are wrong for every photo are refused before one is read; a rect may miss one photo", async (t) => {
  const photos = {};
  const { dir, calls, crop } = await library(t, photos);
  photos.a = await writePhoto(path.join(dir, "a.jpg"), { width: 60, height: 40, pixel: quarters(60, 40) });
  const refusal = async (args) => (await crop({ asset_ids: ["a"], ...args })).error;
  assert.match(await refusal({ ratio: "4:3", free_angle: 3 }), /mutually exclusive/);
  assert.match(await refusal({ free_angle: 0, quarter_turns: 0 }), /Pass ratio, or rect/);
  assert.match(await refusal({ quarter_turns: 0.5 }), /quarter_turns must be a whole number: 0\.5$/);
  assert.match(await refusal({ ratio: "wide" }), /invalid ratio "wide"; expected like '4:3'/);
  assert.match(await refusal({ rect: { x: 0.1, y: 0.1 } }), /rect needs a w and an h above 0/);
  const { results } = await crop({ asset_ids: ["a"], rect: { x: 1.1, y: 0, w: 0.5, h: 1 } });
  assert.deepEqual(results, [{ source_asset_id: "a", error: 'rect is outside the photo: {"x":1.1,"y":0,"w":0.5,"h":1}' }]);
  assert.deepEqual([calls.saves, calls.registered], [[], []]);
  assert.deepEqual(fs.existsSync(path.join(dir, "derived")) ? fs.readdirSync(path.join(dir, "derived")) : [], []);
});

test("every crop is stored with its recipe: of the photo it was cut from, by the main process, at its quality", async (t) => {
  const photos = {};
  const { dir, calls, cropOne } = await library(t, photos);
  photos.jpg = await writePhoto(path.join(dir, "portrait.jpg"), { width: 40, height: 60, tag: 6, pixel: quarters(40, 60) });
  const result = await cropOne("jpg", { ratio: "1:1", gravity: "top" });
  await cropOne("jpg", { free_angle: 5, rect: { x: 0.8, y: 0.8, w: 0.5, h: 0.5 } });
  assert.equal(result.recipe_error, undefined);

  const [square, turned] = calls.recipes;
  assert.deepEqual(square.file, { format: "jpeg", quality: 95, width: 40, height: 40, fingerprint: await fingerprintOf(result.path), slice: null });
  assert.deepEqual(square.render, { route: "sharp", app: APP_VERSION, maskKeys: null });
  assert.deepEqual({ ...square.provenance, at: null }, { via: "crop", batchId: null, derivedFrom: null, at: null });
  assert.deepEqual(square.doc.sources.s1, {
    assetId: "jpg", path: photos.jpg, rendition: "original", fingerprint: await fingerprintOf(photos.jpg), orientation: 6, s1Aspect: 40 / 60,
  });
  assert.equal(square.doc.artboards[0].name, "portrait.jpg");
  assert.deepEqual(square.doc.artboards[0].children[0].geometry.crop, { cx: 0.5, cy: 20 / 60, w: 1, h: 40 / 60 });
  // The box past the turned photo's edge is where it was moved to, not where it was asked for.
  assert.equal(turned.file.quality, 92);
  const { crop, overflow } = turned.doc.artboards[0].children[0].geometry;
  assert.equal(overflow, true);
  assert.ok(crop.cx < 1.05 && crop.cy < 1.05, `${crop.cx}, ${crop.cy}`);
});

test("the recipe of a HEIC and of a RAW names the picture that was cut, and is of the photo's own file", async (t) => {
  const photos = {};
  let render;
  const { dir, calls, cropOne } = await library(t, photos, { transcodeToJpeg: async () => render });
  render = await writePhoto(path.join(dir, "render.jpg"), { width: 40, height: 60, tag: 6, pixel: quarters(40, 60) });
  photos.heic = path.join(dir, "IMG_1.HEIC");
  const raw = path.join(dir, "a.dng");
  fs.writeFileSync(photos.heic, "not something sharp reads");
  fs.writeFileSync(raw, "raw");
  photos.raw = { asset_type: "raw", image_path: raw, image_preview_hd_path: render, image_metadata: { width: 60, height: 40 } };
  await cropOne("heic", { flip_x: true });
  await cropOne("raw", { flip_x: true });
  assert.deepEqual(calls.recipes.map(({ doc: { sources: { s1 } } }) => [s1.path, s1.rendition, s1.fingerprint.gone]), [
    [photos.heic, "transcode", undefined], [raw, "raw-hd", undefined],
  ]);
});

test("a crop whose recipe is not stored is a crop all the same, and says so", async (t) => {
  const shot = (dir) => writePhoto(path.join(dir, "a.jpg"), { width: 40, height: 60, pixel: quarters(40, 60) });
  const answers = [];
  for (const options of [
    { prepareEditRecipe: async () => ({ doc: null, reason: "assets", at: "" }) },
    { prepareEditRecipe: async () => { throw new Error("disk full"); } },
    { stored: { stored: false, reason: "source_not_in_library" } },
  ]) {
    const photos = {};
    const { dir, calls, cropOne } = await library(t, photos, options);
    photos.a = await shot(dir);
    const { new_asset_id: id, recipe_error: reason } = await cropOne("a", { quarter_turns: 1 });
    answers.push([id, reason, calls.recipes[0] === null]);
  }
  assert.deepEqual(answers, [["new1", "assets", true], ["new1", "invalid", true], ["new1", "source_not_in_library", false]]);
});
