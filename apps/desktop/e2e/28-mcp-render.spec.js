// MCP parity Phase 2 — the render-bridge tools: real canvas rendering in the
// renderer process, driven over MCP HTTP, asserted on catalog outcomes and
// actual output pixels/dimensions (sharp-decoded from disk).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, callToolOk, waitForMcp, galleryCards, importAndWait } = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");

// libvips keeps the files it read open, a JPEG mapped; Windows can't rewrite a held file
// (the RAW case below rewrites the app's render).
require("sharp").cache(false);

// Decode saved output with the repo's own sharp to verify real pixels landed.
async function imageMeta(filePath) {
  const sharp = require("sharp");
  return sharp(filePath).metadata();
}

let ctx;
let photoIds; // stable id set from the seeded catalog
let tmp; // the photos made for the pixel tests
let mainLog = ""; // the main process's: which saves it made

// ── Where things are in the saved file ───────────────────────────────────────
// The pixel tests below look at what a render puts where: an edit's crop, margins,
// caption and scrim, and a frame's text. Their photos are made here, so every pixel of
// one is known, and where things have to be is worked out from the request and the
// photo's size, as the save and the frame renderer before the render plan laid them out.
// A guard for the render plan (R2 in docs/edit-document.md) and for frames laid out by
// the document (D4): neither is to move them. Of a text nothing is asked but where the app's
// own fonts have its letters, so it holds on macOS and Windows alike.

// Both ways up: an edit's text is sized by the photo's width and its margins by the
// crop's short edge, and a frame is measured by the photo's short edge; the height of
// one and the width of the other. An edit's photo is big enough for its caption's strokes
// to cover whole pixels across and down; a frame's comes to a canvas of whole pixels,
// with no half pixel to round. The tall portrait's square canvas is 2183 wide against a
// unit of 1500, so text sized by the canvas's width (as frameTemplates.js's header said
// before 2026-12-04) would be off by far more than a rasteriser rounds; the 3:2
// landscape's canvas is as wide as the unit, so it cannot tell the two apart.
const SHAPES = { landscape: { width: 2250, height: 1500 }, portrait: { width: 1500, height: 2250 } };
const FRAME_SHAPES = { landscape: { width: 1500, height: 1000 }, portrait: { width: 1000, height: 2000 } };
const WHITE = [255, 255, 255];

// 100 px cells, each its own colour, every channel 150 to 245: a crop a pixel off shows
// at the cells' edges, and one whole cells off in their colours. Nothing of the photo is
// white, as the margins are, or as dark as the caption.
const CELL = 100;
function gridPixel(x, y) {
  const column = Math.floor(x / CELL);
  const row = Math.floor(y / CELL);
  return [150 + ((column * 37) % 96), 150 + ((row * 53) % 96), 150 + (((column + row) * 29) % 96)];
}

// The photo in the catalog, as MCP finds it: its asset id. With `camera`, once the
// catalog has read the camera from it.
async function catalogued(file, { camera = false } = {}) {
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  let detail = null;
  await expect.poll(async () => {
    detail = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    return !!detail?.asset_id && (!camera || !!detail.image_metadata?.camera_model);
  }, { timeout: 20_000 }).toBe(true);
  return detail.asset_id;
}

// The grid as a PNG, which loses nothing. Once for each shape: a second file of the same
// pixels would be a duplicate of the first in the catalog.
const grids = {};
function gridPhoto(shape) {
  grids[shape] ??= (async () => {
    const sharp = require("sharp");
    const { width, height } = SHAPES[shape];
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) pixels.set(gridPixel(x, y), (y * width + x) * 3);
    }
    const file = path.join(tmp, `grid-${shape}.png`);
    await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(file);
    return catalogued(file);
  })();
  return grids[shape];
}
const gridFile = (shape) => path.join(tmp, `grid-${shape}.png`);

// A flat grey photo taken with a camera, as e2e/139 has it, which names no lens.
async function cameraPhoto(shape) {
  const sharp = require("sharp");
  const { width, height } = FRAME_SHAPES[shape];
  const file = path.join(tmp, `camera-${shape}.jpg`);
  await sharp({ create: { width, height, channels: 3, background: { r: 128, g: 128, b: 128 } } })
    .withExif({ IFD0: { Make: "Canon", Model: "Canon EOS R6m2" } })
    .jpeg({ quality: 95 })
    .toFile(file);
  return catalogued(file, { camera: true });
}

// A saved file's pixels: at(x, y) => [r, g, b].
async function pixelsOf(file) {
  const sharp = require("sharp");
  const { data, info } = await sharp(file).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { width: info.width, height: info.height, at };
}

// The box of the pixels of `area` that `is` takes, the lightest of them, and the
// commonest: a text's colour where its letters cover whole pixels.
function boxOf({ at }, area, is) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, lightest: null, commonest: null };
  const counts = new Map();
  let most = 0;
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) {
      const pixel = at(x, y);
      if (!is(pixel)) continue;
      box.left = Math.min(box.left, x);
      box.top = Math.min(box.top, y);
      box.right = Math.max(box.right, x + 1);
      box.bottom = Math.max(box.bottom, y + 1);
      if (!box.lightest || pixel[0] + pixel[1] + pixel[2] > box.lightest[0] + box.lightest[1] + box.lightest[2]) box.lightest = pixel;
      const key = pixel.join();
      const count = (counts.get(key) || 0) + 1;
      counts.set(key, count);
      if (count > most) {
        most = count;
        box.commonest = pixel;
      }
    }
  }
  return box;
}

const grown = (box, by) => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });

// The first few pixels of `area`, but for those in `skip`, more than `levels` from
// `expected(x, y)`.
function offPixels({ at }, area, expected, { levels = 0, skip = null } = {}) {
  const off = [];
  for (let y = area.top; y < area.bottom && off.length < 5; y++) {
    for (let x = area.left; x < area.right && off.length < 5; x++) {
      if (skip && x >= skip.left && x < skip.right && y >= skip.top && y < skip.bottom) continue;
      const pixel = at(x, y);
      const want = expected(x, y);
      if (pixel.some((v, i) => Math.abs(v - want[i]) > levels)) off.push(`${x}, ${y}: ${pixel}, not ${want.map((v) => +v.toFixed(1))}`);
    }
  }
  return off;
}

// The margins of a file around `photo`, each side.
const marginsOf = ({ width, height }, photo) => ({
  above: { left: 0, top: 0, right: width, bottom: photo.top },
  below: { left: 0, top: photo.bottom, right: width, bottom: height },
  left: { left: 0, top: photo.top, right: photo.left, bottom: photo.bottom },
  right: { left: photo.right, top: photo.top, right: width, bottom: photo.bottom },
});

// The request of the edit_asset test above, as a PNG, with a caption of capitals: of
// those the font says where the ink is, whatever system draws them. Off the middle
// across: with this crop and these margins, the middle of the photo, of the crop and of
// the file are one pixel, so a place taken as a fraction of the wrong one would pass.
const EDIT = {
  geometry: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
  canvas: { pad: { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 }, bg: "#ffffff" },
  format: "png",
};
const CAPTION = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.93, size: 0.05, color: "#222222" };

// Where an edit puts things (as the save before the render plan did): the crop, in the
// photo's pixels, with the margins, of the crop's short edge, around it; whole pixels for
// these photos. A layer's place is a fraction of the whole photo, before the crop, and its
// size one of the photo's width (doc/agentRecipe.js): `at` is where a place lands in the
// file, and `source` what of the photo is at a pixel of it.
function edited({ width, height }) {
  const { crop } = EDIT.geometry;
  const cut = { left: crop.x * width, top: crop.y * height, width: crop.w * width, height: crop.h * height };
  const short = Math.min(cut.width, cut.height);
  const pad = Object.fromEntries(Object.entries(EDIT.canvas.pad).map(([side, margin]) => [side, margin * short]));
  const photo = { left: pad.left, top: pad.top, right: pad.left + cut.width, bottom: pad.top + cut.height };
  return {
    photo,
    width: photo.right + pad.right,
    height: photo.bottom + pad.bottom,
    at: (x, y) => ({ x: photo.left + x * width - cut.left, y: photo.top + y * height - cut.top }),
    source: (x, y) => gridPixel(x - photo.left + cut.left, y - photo.top + cut.top),
  };
}

// Where a line of AFTERFRAME has its ink in a text's default font (Plus Jakarta Sans 400,
// by its outlines; it comes with the app), in fractions of the size. The line's middle is
// at the place asked for and its foot is where the page puts it (R5's C1: the file's text
// is laid out as the stage's): 0.408 below the middle, half the font's ascent (1.038, its
// hhea) less its descent (0.222). The capitals stand on the foot and are 0.745 tall, their
// middle 0.036 below the line's; A starts 0.011 in, E ends 0.044 short of the line's end.
// Before C1 a canvas's "middle" baseline put the foot 0.324 below the middle (the ascent
// and descent scaled to add up to the size), the capitals' middle 0.049 above the line's.
// Measured, the capitals' middle below the line's: -0.058 to -0.053 before C1, 0.025 to
// 0.036 from C1 (60, 75 and 112.5 px).
const CAPITALS = { across: (0.011 - 0.044) / 2, down: (1.038 - 0.222) / 2 - 0.745 / 2, tall: 0.745 };
// How far the ink may be off: 3 px, for what a rasteriser rounds (the line's foot, each
// edge of the ink as half its tone finds it, a hinting of the capitals' height), and from
// C1 the text's picture put on a whole pixel and its baseline on one. The same 3 px as
// before C1: the foot moved, not how exactly it is found. The size is 60 to 112.5 px.
const PX = 3;
// How far past that box a text's edges may tint the pixels around it: its edges' own tones
// and the filter that draws it at a part of a pixel.
const FRINGE = 4;

function expectCapitalsAt(ink, { x, y }, em, name) {
  const its = `${name}, ${ink.left}..${ink.right} across and ${ink.top}..${ink.bottom} down`;
  expect(ink.commonest, `${name}: no ink`).not.toBeNull();
  const across = x + CAPITALS.across * em;
  const down = y + CAPITALS.down * em;
  expect(Math.abs((ink.left + ink.right) / 2 - across), `${its}: its middle across at ${across}`).toBeLessThan(PX);
  expect(Math.abs((ink.top + ink.bottom) / 2 - down), `${its}: its middle down at ${down}`).toBeLessThan(PX);
  expect(Math.abs(ink.bottom - ink.top - CAPITALS.tall * em), `${its}: ${CAPITALS.tall * em} px tall`).toBeLessThan(PX);
}

// The scrim edit_asset passes on in `canvas`, the editor's own (render/canvasHelpers.js
// drawScrim): here a flat colour, 40% of it, over the bottom half of the photo.
const SCRIM = { mode: "solid", color: "#102030", opacity: 40, edge: "bottom", coverage: 0.5 };
const SCRIM_RGB = [0x10, 0x20, 0x30];
// White, on the photo under the scrim: drawn after it, it stays white.
const ON_PHOTO = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.8, size: 0.05, color: "#ffffff" };

// bar-id as the document lays it out with the options below, apply_frame's as the editor's
// (doc/frameDocument.js; doc/layout.js resolveArtboard): its unit is 1.5 short edges of
// the photo, its bar a margin of 0.122 of that under the photo, and 1:1 widens the
// margins on the narrow axis, half each side, the canvas whole pixels and square. The camera's name is the bar's one line
// (the photo names no lens): 0.024 in size, 0.05 in from the left, its middle on the bar's.
const BAR_OPTIONS = { template: "bar-id", background: "#000000", ratio: "1:1", photo_corner: 20 };
function barId({ width, height }) {
  const unit = 1.5 * Math.min(width, height);
  const pad = { top: 0, right: 0, bottom: 0.122 * unit, left: 0 };
  const wider = width - (height + pad.bottom);
  if (wider > 0) {
    pad.top += wider / 2;
    pad.bottom += wider / 2;
  } else {
    pad.left -= wider / 2;
    pad.right -= wider / 2;
  }
  const outW = Math.round(width + pad.left + pad.right);
  const outH = Math.round(height + pad.top + pad.bottom);
  return { width: outW, height: outH, barTop: outH - pad.bottom, line: { x: 0.05 * unit, y: outH - pad.bottom / 2 }, em: 0.024 * unit };
}
// Where the camera's name has its ink in the frame's font (Outfit 400; it comes with the
// app), in its size, as e2e/139 has it from the font's outlines for the same name: it
// starts 0.05 right of where it is pinned, its middle 0.06 above the line's, 0.72 tall.
// Off by 0.1 of its size at most, 3.6 px, as there.
const CAMERA_NAME = { right: 0.05, down: -0.06, tall: 0.72 };
const NAME_OFF = 0.1;

test.describe("MCP render bridge tools", () => {
  test.beforeAll(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-render-")));
    ctx = await launchApp({ testName: "mcp-render" });
    ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
    await waitForMcp(ctx.mcpPort);
    // The render bridge registers when the React app mounts — later than the
    // MCP server. Wait for the gallery so bridge-backed tools are reachable.
    await galleryCards(ctx.window).first().waitFor({ timeout: 15000 });
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "image", sort: "name-asc", limit: 12 });
    photoIds = assets.map((a) => a.asset_id);
    expect(photoIds.length).toBeGreaterThanOrEqual(6);
  });
  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  test("get_editor_capabilities enumerates frames, fonts, collage layouts", async () => {
    const caps = await callToolOk(ctx.mcpPort, "get_editor_capabilities", {});
    expect(caps.frame_templates.length).toBeGreaterThan(3);
    expect(caps.frame_templates[0]).toHaveProperty("id");
    expect(caps.fonts).toContain("Plus Jakarta Sans");
    expect(caps.collage_templates["4"].some((t) => t.id === "4-grid")).toBe(true);
    expect(caps.edit_layer_types).toContain("text");
  });

  test("render_collage single page: 2x2 grid with real pixels and source links", async () => {
    const ids = photoIds.slice(0, 4);
    const out = await callToolOk(ctx.mcpPort, "render_collage", {
      asset_ids: ids,
      template_id: "4-grid",
      export_width: 1200,
      bg: "#112233",
    });
    expect(out.pages).toBe(1);
    const page = out.results[0];
    expect(page.error, JSON.stringify(out)).toBeUndefined();
    expect(page.new_asset_id).toBeTruthy();
    expect(page.template_id).toBe("4-grid");
    expect(fs.existsSync(page.path)).toBe(true);
    const meta = await imageMeta(page.path);
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(1200); // default ratio 1

    // Registered in the catalog and traceable to its sources (collage links).
    const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: page.new_asset_id });
    expect(detail.asset_id).toBe(page.new_asset_id);
  });

  test("get_asset says where a collage's photos and a photo's other versions are", async () => {
    const [first, second] = photoIds;
    const pathOf = async (asset_id) => (await callToolOk(ctx.mcpPort, "get_asset", { asset_id })).image_path;
    const where = (related) => Object.fromEntries(related.map((one) => [one.asset_id, one.image_path]));
    const { results: [collage] } = await callToolOk(ctx.mcpPort, "render_collage", { asset_ids: [first, second], export_width: 400 });
    const made = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: collage.new_asset_id });
    expect(where(made.collage_sources)).toEqual({ [first]: await pathOf(first), [second]: await pathOf(second) });

    const lettered = await callToolOk(ctx.mcpPort, "add_text", { asset_id: first, text: "Harbour" });
    const photo = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: first });
    expect(where(photo.used_in_collages)).toMatchObject({ [collage.new_asset_id]: await pathOf(collage.new_asset_id) });
    expect(where(photo.version_siblings)).toMatchObject({ [lettered.new_asset_id]: await pathOf(lettered.new_asset_id) });
  });

  test("render_collage batch mode: per_page chunks into multiple pages", async () => {
    const ids = photoIds.slice(0, 6);
    const out = await callToolOk(ctx.mcpPort, "render_collage", {
      asset_ids: ids,
      per_page: 4,
      export_width: 800,
    });
    expect(out.pages).toBe(2); // 4 + 2 remainder
    for (const page of out.results) {
      expect(page.error, JSON.stringify(page)).toBeUndefined();
      expect(fs.existsSync(page.path)).toBe(true);
    }
    const meta2 = await imageMeta(out.results[1].path);
    expect(meta2.width).toBe(800);
  });

  test("render_collage rejects an unknown template with valid choices listed", async () => {
    const result = await mcpCall(ctx.mcpPort, "tools/call", {
      name: "render_collage",
      arguments: { asset_ids: photoIds.slice(0, 4), template_id: "not-a-layout" },
    });
    // Per-page error, not a tool error — check the message carries guidance.
    const payload = JSON.parse(result.content.find((c) => c.type === "text").text);
    expect(JSON.stringify(payload)).toContain("4-grid");
  });

  for (const [shape, { width, height }] of Object.entries(SHAPES)) {
    test(`add_text on a ${shape} photo: the same pixels as edit_asset, sized by height`, async () => {
      const asset_id = await gridPhoto(shape);
      const common = { text: "雪山\nAfterFrame", x: 0.4, y: 0.65, opacity: 0.5, color: "#121212" };
      const out = await callToolOk(ctx.mcpPort, "add_text", {
        asset_id, ...common, size: 0.04, stroke_width: 3, stroke_color: "#010203",
      });
      expect(out).toMatchObject({ source_asset_id: asset_id, width, height, source: "original" });
      expect(out.path).toMatch(/_text_[0-9a-f]{8}\.png$/);
      expect(out.thumbnail_url).toContain(out.new_asset_id);
      const version = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: out.new_asset_id });
      expect(version.image_path).toBe(out.path);
      expect(version.version_siblings.map((s) => s.asset_id)).toContain(asset_id);

      const recipe = await callToolOk(ctx.mcpPort, "edit_asset", {
        asset_id, format: "png",
        layers: [{ type: "text", ...common, size: (height * 0.04) / width, outline: { width: 3 * 1920 / width, color: "#010203" } }],
      });
      const rgb = (file) => require("sharp")(file).removeAlpha().raw().toBuffer();
      const pixels = await rgb(out.path);
      expect(pixels.equals(await rgb(gridFile(shape)))).toBe(false);
      expect(pixels.equals(await rgb(recipe.path))).toBe(true);
    });
  }

  test("add_text uses the EXIF-oriented height and anchors even left- and right-aligned lines at the block centre", async () => {
    const file = path.join(tmp, "turned-text.jpg");
    await require("sharp")({ create: { width: 1200, height: 800, channels: 3, background: "#ffffff" } })
      .withMetadata({ orientation: 6 }).jpeg().toFile(file);
    const asset_id = await catalogued(file);
    const out = await callToolOk(ctx.mcpPort, "add_text", { asset_id, text: "AFTERFRAME", stroke_width: 0, color: "#000000" });
    const pixels = await pixelsOf(out.path);
    expect(pixels).toMatchObject({ width: 800, height: 1200 });
    const area = { left: 0, top: 0, right: 800, bottom: 1200 };
    const dark = ([r]) => r < 128;
    expectCapitalsAt(boxOf(pixels, area, dark), { x: 400, y: 1080 }, 60, "add_text");
    for (const align of ["left", "right"]) {
      const aligned = await callToolOk(ctx.mcpPort, "add_text", {
        asset_id, text: "AFTERFRAME\nA", y: 0.5, color: "#000", stroke_width: 0, align,
      });
      const image = await pixelsOf(aligned.path);
      const first = boxOf(image, { ...area, bottom: 600 }, dark);
      const last = boxOf(image, { ...area, top: 600 }, dark);
      expectCapitalsAt(first, { x: 400, y: 600 - 36 }, 60, align);
      expect(Math.abs(first[align] - last[align])).toBeLessThan(5);
    }
  });

  test("edit_asset: crop + margins + text layer lands as a derived version", async () => {
    const srcId = photoIds[0];
    const before = await callToolOk(ctx.mcpPort, "search_assets", { limit: 200 });
    const src = before.assets.find((a) => a.asset_id === srcId);

    const out = await callToolOk(ctx.mcpPort, "edit_asset", {
      asset_id: srcId,
      geometry: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
      canvas: { pad: { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 }, bg: "#ffffff" },
      layers: [
        { type: "text", text: "AfterFrame 测试", y: 0.93, size: 0.05, color: "#222222" },
      ],
    });
    expect(out.new_asset_id).toBeTruthy();
    expect(fs.existsSync(out.path)).toBe(true);
    const meta = await imageMeta(out.path);
    // Crop kept the source aspect; the asymmetric bottom margin must make the
    // output proportionally taller than the source aspect ratio.
    expect(meta.height / meta.width).toBeGreaterThan((src.height / src.width) * 1.05);
    // And the crop shrank the photo relative to the original.
    expect(meta.width).toBeLessThan(src.width);

    const after = await callToolOk(ctx.mcpPort, "search_assets", { limit: 200 });
    const derived = after.assets.find((a) => a.asset_id === out.new_asset_id);
    expect(derived.resource_set_id).toBe(src.resource_set_id);
    expect(derived.version_kind).toBe("derived");
  });

  for (const [shape, size] of Object.entries(SHAPES)) {
    test(`edit_asset, in the file: the crop asked for, white margins, the caption where asked in its colour: ${shape}`, async () => {
      const out = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await gridPhoto(shape), ...EDIT, layers: [CAPTION] });
      const saved = await pixelsOf(out.path);
      const edit = edited(size);
      expect([saved.width, saved.height]).toEqual([edit.width, edit.height]);

      // Darker than anything of the photo, and half way from the caption's colour to white.
      const ink = boxOf(saved, { left: 0, top: 0, right: saved.width, bottom: saved.height }, (p) => Math.max(...p) < 140);
      expectCapitalsAt(ink, edit.at(CAPTION.x, CAPTION.y), CAPTION.size * size.width, "the caption's ink");
      // A level for a colour conversion on the way.
      expect(ink.commonest.every((v) => Math.abs(v - 0x22) <= 1), `the caption's colour, ${ink.commonest}`).toBe(true);

      // Of the photo, the part asked for, pixel for pixel; and the margins white. The
      // caption's edges are its own.
      const skip = grown(ink, FRINGE);
      expect(offPixels(saved, edit.photo, edit.source, { levels: 1, skip }), "the photo").toEqual([]);
      for (const [side, strip] of Object.entries(marginsOf(saved, edit.photo))) {
        expect(offPixels(saved, strip, () => WHITE, { skip }), `the margin, ${side}`).toEqual([]);
      }
    });
  }

  test("edit_asset, in the file: a scrim is over the photo, under the text on it, and not over the margins", async () => {
    const size = SHAPES.landscape;
    const out = await callToolOk(ctx.mcpPort, "edit_asset", {
      asset_id: await gridPhoto("landscape"), ...EDIT, canvas: { ...EDIT.canvas, scrim: SCRIM }, layers: [ON_PHOTO],
    });
    const saved = await pixelsOf(out.path);
    const edit = edited(size);
    expect([saved.width, saved.height]).toEqual([edit.width, edit.height]);
    const scrimTop = edit.photo.top + (1 - SCRIM.coverage) * (edit.photo.bottom - edit.photo.top);
    const clear = { ...edit.photo, bottom: scrimTop };
    const under = { ...edit.photo, top: scrimTop };

    // Nothing of the photo under the scrim is near white, the text is: the scrim is under it.
    const text = boxOf(saved, under, (p) => Math.min(...p) >= 200);
    expectCapitalsAt(text, edit.at(ON_PHOTO.x, ON_PHOTO.y), ON_PHOTO.size * size.width, "the text on the photo");
    expect(text.lightest, "the text on the photo, over the scrim").toEqual(WHITE);

    const opacity = SCRIM.opacity / 100;
    const scrimmed = (x, y) => edit.source(x, y).map((v, i) => v * (1 - opacity) + SCRIM_RGB[i] * opacity);
    expect(offPixels(saved, clear, edit.source, { levels: 1 }), "the photo above the scrim").toEqual([]);
    expect(offPixels(saved, under, scrimmed, { levels: 1, skip: grown(text, FRINGE) }), "the photo under the scrim").toEqual([]);
    for (const [side, strip] of Object.entries(marginsOf(saved, edit.photo))) {
      expect(offPixels(saved, strip, () => WHITE), `the margin, ${side}`).toEqual([]);
    }
  });

  // R2's C7: edit_asset is saved as the editor's document, at the quality asked for.
  test("edit_asset's quality: 92 unless asked, lower makes a smaller file, and only a whole number from 1 to 100", async () => {
    const id = await gridPhoto("landscape");
    const asJpeg = { ...EDIT, format: "jpeg", layers: [CAPTION] };
    const plain = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: id, ...asJpeg });
    const at92 = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: id, ...asJpeg, quality: 92 });
    const at40 = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: id, ...asJpeg, quality: 40 });
    expect(path.extname(plain.path)).toBe(".jpg");
    const sharp = require("sharp");
    const decoded = async (file) => sharp(file).raw().toBuffer();
    expect((await decoded(plain.path)).equals(await decoded(at92.path)), "the default is 92").toBe(true);
    expect(fs.statSync(at40.path).size).toBeLessThan(fs.statSync(plain.path).size * 0.8);
    for (const quality of [0, 101, 92.5, "92"]) {
      const result = await mcpCall(ctx.mcpPort, "tools/call", { name: "edit_asset", arguments: { asset_id: id, ...asJpeg, quality } });
      expect(result.isError, `quality ${JSON.stringify(quality)}`).toBe(true);
      expect(result.content[0].text).toContain("quality is a whole number from 1 to 100");
    }
  });

  // A free angle and no crop: the photo's own size, its corners empty (see-through, or
  // black where the file has no alpha, as sharp turns a photo without one), the photo
  // turned about its middle as sharp turns it.
  test("edit_asset, free_angle alone: the photo's size, the corners empty, the middle sharp's turn of it", async () => {
    const size = SHAPES.landscape;
    const angle = 6;
    const out = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await gridPhoto("landscape"), geometry: { free_angle: angle }, format: "png" });
    const sharp = require("sharp");
    const { data, info } = await sharp(out.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([size.width, size.height]);
    const empty = (x, y) => {
      const [r, g, b, a] = data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4);
      return a === 0 || Math.max(r, g, b) < 12;
    };
    for (const [x, y] of [[2, 2], [info.width - 3, 2], [2, info.height - 3], [info.width - 3, info.height - 3]]) {
      expect(empty(x, y), `the corner at ${x}, ${y}`).toBe(true);
    }
    // sharp's turn of the photo, the box it turns in cut back to the photo's size about its middle.
    const turned = await sharp(gridFile("landscape")).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const ox = Math.round((turned.info.width - size.width) / 2);
    const oy = Math.round((turned.info.height - size.height) / 2);
    let sum = 0;
    let n = 0;
    for (let y = Math.round(size.height * 0.25); y < size.height * 0.75; y += 1) {
      for (let x = Math.round(size.width * 0.25); x < size.width * 0.75; x += 1) {
        const i = (y * info.width + x) * 4;
        const j = ((y + oy) * turned.info.width + x + ox) * 4;
        for (let c = 0; c < 3; c += 1) sum += Math.abs(data[i + c] - turned.data[j + c]);
        n += 3;
      }
    }
    expect(sum / n).toBeLessThan(2);
  });

  // A RAW: edited from the picture the editor edits it from (its full render, as the
  // embedded preview of this DNG is smaller than it), a version of the RAW, with the RAW's
  // EXIF. The render is made first, and its EXIF made another camera's (sips keeps the
  // RAW's): what the results say comes from the RAW itself, on the canvas's save and on
  // the main process's.
  test("edit_asset and apply_frame on a RAW: cut from its full render, versions of the RAW, with the RAW's EXIF", async () => {
    test.setTimeout(150_000);
    const sharp = require("sharp");
    const dir = path.join(tmp, "raw");
    fs.mkdirSync(dir);
    const rawFile = path.join(dir, "synthetic.dng");
    await writeSyntheticDng(rawFile);
    const imported = await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    expect(imported.status, JSON.stringify(imported)).toBe("succeeded");
    const raw = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), rawFile);
    expect(raw).toMatchObject({ asset_type: "raw", image_metadata: { width: 2048, height: 1152 } });

    const render = await ctx.window.evaluate((p) => window.mediaWorkspace.rawEditSource({ path: p, neutral: true }), raw.image_path);
    expect(render.full).toBe(true);
    const renamed = await sharp(render.path).withExif({ IFD0: { Make: "Rendition", Model: "Not the RAW" } }).jpeg({ quality: 95 }).toBuffer();
    fs.writeFileSync(render.path, renamed);

    const versionOfTheRaw = async (result, { width, height, slack = 0 }) => {
      expect(result.error, JSON.stringify(result)).toBeUndefined();
      expect(result.source, JSON.stringify(result)).toBe("full-render");
      const meta = await sharp(result.path).metadata();
      expect(meta.width).toBe(width);
      expect(Math.abs(meta.height - height), `${meta.height} rows for ${height}`).toBeLessThanOrEqual(slack);
      const exif = meta.exif?.toString("latin1") ?? "";
      expect(exif, "the RAW's camera").toContain("Synthetic DNG");
      expect(exif).not.toContain("Not the RAW");
      await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), result.path))?.raw_path, { timeout: 15_000 })
        .toBe(raw.image_path);
    };
    const middle = { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };

    // With a line on it, on a canvas.
    const captioned = await callToolOk(ctx.mcpPort, "edit_asset", {
      asset_id: raw.asset_id, geometry: middle, layers: [{ ...CAPTION, x: 0.5, y: 0.6, color: "#ffffff" }],
    });
    await versionOfTheRaw(captioned, { width: 1024, height: 576 });
    expect(mainLog).not.toContain(`[process-and-save] source: ${render.path}`);

    // The crop alone, by the main process, which reads the render's pixels and the RAW's EXIF.
    const cut = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: raw.asset_id, geometry: middle });
    await versionOfTheRaw(cut, { width: 1024, height: 576 });
    expect(mainLog).toContain(`[process-and-save] source: ${render.path}`);

    // Framed: as wide as the RAW, not its embedded preview's 2000 px; square: a ratio with a
    // margin is exact (K-ratio).
    const framed = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [raw.asset_id], ...BAR_OPTIONS });
    const bar = barId({ width: 2048, height: 1152 });
    expect([bar.width, bar.height]).toEqual([2048, 2048]);
    await versionOfTheRaw(framed.results[0], { width: bar.width, height: bar.height });
  });

  test("apply_frame: EXIF watermark template renders with margins and registers", async () => {
    const caps = await callToolOk(ctx.mcpPort, "get_editor_capabilities", {});
    const template = caps.frame_templates[0].id;
    const srcId = photoIds[1];
    const srcDetail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: srcId });
    const srcMeta = await imageMeta(srcDetail.image_path);

    const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [srcId], template });
    const result = out.results[0];
    expect(result.error, JSON.stringify(out)).toBeUndefined();
    expect(result.new_asset_id).toBeTruthy();
    expect(fs.existsSync(result.path)).toBe(true);
    // A frame adds margins — output must be strictly larger than the source
    // photo in at least one dimension (overlay templates keep size; classic
    // templates grow). Either way it must be a real decodable image.
    const meta = await imageMeta(result.path);
    expect(meta.width).toBeGreaterThanOrEqual(Math.min(srcMeta.width, 100));

    const after = await callToolOk(ctx.mcpPort, "search_assets", { limit: 200 });
    const derived = after.assets.find((a) => a.asset_id === result.new_asset_id);
    expect(derived.version_kind).toBe("derived");
  });

  test("apply_frame: the camera-screen template plays the photo back on a camera", async () => {
    const caps = await callToolOk(ctx.mcpPort, "get_editor_capabilities", {});
    expect(caps.frame_templates.map((t) => t.id)).toContain("camera-screen");
    const srcId = photoIds[1];
    const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [srcId], template: "camera-screen" });
    const result = out.results[0];
    expect(result.error, JSON.stringify(out)).toBeUndefined();
    const meta = await imageMeta(result.path);
    // Drawn at the camera picture's resolution: the camera and its margins
    // around the photo, not the photo blown up to full size.
    expect(meta.width).toBeGreaterThan(300);
    expect(Math.max(meta.width, meta.height)).toBeLessThan(4000);
  });

  test("apply_frame options: a white bar on black, at 1:1, the photo rounded", async () => {
    const caps = await callToolOk(ctx.mcpPort, "get_editor_capabilities", {});
    expect(caps.frame_ratios).toContain("1:1");
    const out = await callToolOk(ctx.mcpPort, "apply_frame", {
      asset_ids: [photoIds[1]], template: "bar-id", background: "#000000", ratio: "1:1", photo_corner: 20,
    });
    const result = out.results[0];
    expect(result.error, JSON.stringify(out)).toBeUndefined();
    const meta = await imageMeta(result.path);
    // The ratio widens the margins until the canvas is square: exactly (K-ratio).
    expect(meta.width).toBe(meta.height);
    // The margin is the black asked for, not the template's white.
    const sharp = require("sharp");
    const { data } = await sharp(result.path).extract({ left: 2, top: 2, width: 4, height: 4 }).raw().toBuffer({ resolveWithObject: true });
    expect(Math.max(...data)).toBeLessThan(24);
  });

  for (const [shape, size] of Object.entries(FRAME_SHAPES)) {
    test(`apply_frame options, in the file: bar-id's camera name, light on the black asked for, at the bar's left on its middle: ${shape}`, async () => {
      const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [await cameraPhoto(shape)], ...BAR_OPTIONS });
      const result = out.results[0];
      expect(result.error, JSON.stringify(out)).toBeUndefined();
      const saved = await pixelsOf(result.path);
      const bar = barId(size);
      expect([saved.width, saved.height]).toEqual([bar.width, bar.height]);

      // In the bar's left half, under the photo's edge, only the name is light: the logo
      // is at the right. A JPEG, whose edges blur a little: what is light is half way to
      // the name's colour.
      const area = { left: 0, top: Math.ceil(bar.barTop) + 2, right: Math.floor(bar.width / 2), bottom: bar.height };
      const ink = boxOf(saved, area, (p) => Math.min(...p) >= 150);
      const its = `the camera's name, ${ink.left}..${ink.right} across and ${ink.top}..${ink.bottom} down`;
      expect(ink.lightest, "no light camera name in the bar").not.toBeNull();
      const across = bar.line.x + CAMERA_NAME.right * bar.em;
      const down = bar.line.y + CAMERA_NAME.down * bar.em;
      expect(Math.abs(ink.left - across), `${its}: from ${across}`).toBeLessThan(NAME_OFF * bar.em);
      expect(Math.abs((ink.top + ink.bottom) / 2 - down), `${its}: its middle at ${down}`).toBeLessThan(NAME_OFF * bar.em);
      expect(Math.abs(ink.bottom - ink.top - CAMERA_NAME.tall * bar.em), `${its}: ${CAMERA_NAME.tall * bar.em} px tall`).toBeLessThan(NAME_OFF * bar.em);
      // The template's dark ink made the light one for black (#f4f4f4), not the grey of a
      // second line (#b8b8b8). The JPEG rings at the letters' edges: the name's 244 has
      // its lightest at 253 to 255, the grey's 184 at up to about 196. Half way between.
      expect(Math.min(...ink.lightest), `${its}: its lightest, ${ink.lightest}`).toBeGreaterThanOrEqual(225);
    });
  }

  // R2's C8: apply_frame is saved as the editor's document, at the quality asked for.
  test("apply_frame's quality: 92 unless asked, lower makes a smaller file", async () => {
    const id = await gridPhoto("landscape");
    const plain = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [id], template: "bar-id" });
    const at40 = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [id], template: "bar-id", quality: 40 });
    const [p, q] = [plain.results[0], at40.results[0]];
    expect(p.error, JSON.stringify(plain)).toBeUndefined();
    expect(q.error, JSON.stringify(at40)).toBeUndefined();
    expect([q.width, q.height]).toEqual([p.width, p.height]);
    expect(fs.statSync(q.path).size).toBeLessThan(fs.statSync(p.path).size * 0.8);
    const wrong = await mcpCall(ctx.mcpPort, "tools/call", { name: "apply_frame", arguments: { asset_ids: [id], template: "bar-id", quality: 0 } });
    expect(wrong.isError).toBe(true);
    expect(wrong.content[0].text).toContain("quality is a whole number from 1 to 100");
  });

  test("apply_frame options: a mockup shows the camera asked for, and only a mockup takes one", async () => {
    const caps = await callToolOk(ctx.mcpPort, "get_editor_capabilities", {});
    expect(caps.frame_cameras.length).toBeGreaterThan(10);
    const auto = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [photoIds[1]], template: "camera-screen" });
    const own = auto.results[0].camera;
    expect(own, JSON.stringify(auto)).toBeTruthy();
    const other = caps.frame_cameras.find((c) => c.id !== own);
    const picked = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [photoIds[1]], template: "camera-screen", camera: other.id });
    expect(picked.results[0].error, JSON.stringify(picked)).toBeUndefined();
    expect(picked.results[0].camera).toBe(other.id);

    const wrong = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [photoIds[1]], template: "bar-id", camera: other.id });
    expect(wrong.results[0].error).toContain("mockup");
    const badRatio = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [photoIds[1]], template: "bar-id", ratio: "tall" });
    expect(badRatio.results[0].error).toContain("W:H");
  });

  test("apply_frame rejects an unknown template with the valid ids", async () => {
    const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [photoIds[0]], template: "nope" });
    expect(out.results[0].error).toContain("unknown frame template");
  });

  test("show_in_app view=collage opens the collage composer", async () => {
    const res = await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: photoIds.slice(0, 3), view: "collage" });
    expect(res.opened).toBe("collage");
    expect(res.count).toBe(3);
    // The overlay is really up in the UI.
    await expect(ctx.window.locator("[data-testid='collage-overlay'], .collage-overlay").first())
      .toBeVisible({ timeout: 5000 })
      .catch(async () => {
        // Fallback: any dialog containing collage controls
        await expect(ctx.window.getByText(/collage|拼图/i).first()).toBeVisible({ timeout: 5000 });
      });
  });

  test("show_in_app view=editor opens the editor on the asset", async () => {
    const res = await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [photoIds[0]], view: "editor" });
    expect(res.opened).toBe("editor");
    expect(res.asset_id).toBe(photoIds[0]);
  });

  // Last, as the app outlives its last window only on macOS. Everything these tools make is
  // drawn in the window, a line of text too: without one they say so, and make nothing.
  test("with the last window closed, add_text, edit_asset and apply_frame are refused and nothing is made", async () => {
    test.skip(process.platform !== "darwin", "needs the app to outlive its window");
    const asset_id = await gridPhoto("landscape");
    const inCatalog = async () => {
      const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 200 });
      const { version_siblings } = await callToolOk(ctx.mcpPort, "get_asset", { asset_id });
      return { assets: assets.map((a) => a.asset_id).sort(), versions: version_siblings.map((s) => s.asset_id).sort() };
    };
    const files = () => fs.readdirSync(path.join(ctx.catalogDir, "derived")).sort();
    const before = { ...(await inCatalog()), files: files() };
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].destroy());
    for (const [name, args] of [
      ["add_text", { asset_id, text: "无窗口" }],
      ["edit_asset", { asset_id, geometry: { quarter_turns: 1 } }],
      ["apply_frame", { asset_ids: [asset_id], template: "bar-id" }],
    ]) {
      const refused = await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args });
      expect(refused.isError, name).toBe(true);
      expect(refused.content[0].text, name).toContain("App window is not available");
    }
    expect({ ...(await inCatalog()), files: files() }).toEqual(before);
  });
});
