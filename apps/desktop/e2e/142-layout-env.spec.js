// A frame laid out from a document (useLayoutEnv) is the frame today's tools make. Every
// template is applied as the Frame tool applies it, and laid out on a document of the
// same photo (the backdoor's layoutOfTemplate): its words, logos and washes are where
// they are today, within 2 px of the preview, as large, in the same colours (a logo
// tinted for a margin made from the photo too), and its canvas is the same. What does
// not match yet is listed in KNOWN, with why.
//
// And what a layout is made with comes as it does for the user: widths are asked of the
// DOM a few times and then not again, also while a font no text is in loads (the Frame
// tool's previews load every frame font), a camera logo that comes late is laid out once
// it comes without being an edit, and the pixels under a frame's words are read off the
// GPU in a worker, once for each change, once the edit is still.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, lacks } = require("./helpers/app");

const W = 1800;
const H = 1200;
const DARK = [30, 34, 40];
const LIGHT = [228, 224, 216];
const EXPOSURE = { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" };
// The dark photo's camera has a logo in a colour of its own (Canon's red), which stays
// as it is. The light one's is plain black or white, which a light margin made from
// the photo turns dark.
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: EXPOSURE };
const NIKON = { IFD0: { Make: "NIKON CORPORATION", Model: "NIKON Z 6_2" }, IFD2: EXPOSURE };

// The built-in templates, as the Frame tool lists them (frameTemplates.js).
const TEMPLATES = [
  "bar-id", "bar-dark", "bar-inner-gold", "bar-exif", "bar-full",
  "camera-screen", "camera-screen-plain", "camera-screen-stack", "camera-screen-stack-plain",
  "blur-card", "palette-card", "blur-story", "palette-45",
  "margin-logo", "margin-gold", "border-stack", "gallery-split", "border-inner-white", "margin-tb", "text-margin", "mag-cover",
  "overlay-exif", "overlay-stack", "overlay-corners", "overlay-top", "overlay-min",
  "corner-logo", "dual-stack", "dual-bar", "vbar-right", "vbar-left", "corner-vert",
];
// Those whose margin is made from the photo: on a light photo as well, where what is
// in it is coloured for a light ground. (The templates with words on the photo are not:
// under their wash a light photo is near the line between a light and a dark ground.)
const FROM_THE_PHOTO = ["blur-card", "palette-card", "blur-story", "palette-45"];
// Of those, the ones with a camera logo, which is given another colour there.
const RECOLOURED = ["blur-card", "blur-story", "palette-45"];
// The templates that show nothing of the camera: a camera's picture and the photo.
const BARE = ["camera-screen-plain", "camera-screen-stack-plain"];

// What of a template is not laid out as today's tools lay it out, and why:
// "<template>/<presetKey>.<what>" (what: count, place, size, colour, …, or canvas.<key>)
// → the reason. One listed that matches after all fails as well: take it off the list.
// A wash's sourceLabel (its name in the layer list) is not compared.
const KNOWN = {};

// How far apart two of a kind may be.
const PLACE_PX = 2; // on the preview
const SIZE_REL = 0.01;
const INK = 12; // of 255, a channel
const NEAR = 1e-6;

let ctx;
let tmp;
const photos = {};
let current = null; // the photo the editor was opened on last

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const layoutOf = (id, options = {}) => call("layoutOfTemplate", id, options);
const layoutEnv = () => call("getLayoutEnv");

// A template laid out while a font no text is in loads, as when the Frame tool's previews
// load every frame font. A new face each time (one of the page's font files under another
// name), so that one loads every time; settle() waits for it (document.fonts.ready).
// → layoutOfTemplate's, and `during`: the face had loaded before the layout was done.
const layoutOfWhileAFontLoads = (id) => ctx.window.evaluate(async (tid) => {
  let done = false;
  const laidOut = window.__afterframeTest.layoutOfTemplate(tid).then((out) => {
    done = true;
    return out;
  });
  let src = null;
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = [...sheet.cssRules];
    } catch {
      continue; // another origin's (Google's)
    }
    for (const rule of rules) {
      const url = rule instanceof CSSFontFaceRule && rule.style.getPropertyValue("src").match(/url\(\s*(["']?)([^"')]+)\1\s*\)/)?.[2];
      const at = url ? new URL(url, sheet.href ?? document.baseURI) : null;
      if (at?.protocol === location.protocol) {
        src = at.href;
        break;
      }
    }
    if (src) break;
  }
  if (!src) throw new Error("the page has no font file of its own");
  const face = new FontFace("Not In Any Text", `url("${src}")`);
  document.fonts.add(face);
  await face.load();
  const during = !done;
  return { ...(await laidOut), during };
}, id);

async function rendered() {
  await call("waitForRender");
  return state();
}

// The photo's row in the catalog.
const rowOf = (name) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos[name]);

async function writePhoto(name, colour, camera) {
  const pixels = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) pixels.set(colour, i * 3);
  photos[name] = path.join(tmp, `${name}.jpg`);
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } })
    .toColourspace("srgb").withExif(camera).jpeg({ quality: 95 }).toFile(photos[name]);
  // In the catalog with its camera: the editor is opened on its row (on()), and a frame
  // is made of the EXIF there. Opened by its path it would have none.
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
  await expect.poll(async () => {
    const { camera_model: model, aperture } = (await rowOf(name))?.image_metadata ?? {};
    return model === camera.IFD0.Model && Number(aperture) === 2.8;
  }, { timeout: 20_000 }).toBe(true);
}

async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click();
  }
}

// The editor on the photo; `afresh`, opened again even where it is open on it.
async function on(name, { afresh = false } = {}) {
  const open = await call("getEditorOpen");
  if (open && current === name && !afresh) return;
  if (open) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
  await clearToasts();
  await openEditorOn(ctx.window, await rowOf(name));
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  current = name;
  await rendered();
}

async function setTool(tool) {
  await call("setTool", tool);
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

async function pickTool(tool) {
  await ctx.window.getByTestId(`tool-${tool}`).click();
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

// ── Comparing two frames ─────────────────────────────────────────────────────

// A colour written one way: #abc and #AABBCC are #aabbcc.
function hex(value) {
  if (typeof value !== "string" || !/^#[0-9a-f]{3,8}$/i.test(value)) return value;
  const v = value.toLowerCase();
  return v.length === 4 ? `#${[...v.slice(1)].map((c) => c + c).join("")}` : v;
}

// The same, numbers within `tol`, colours however they are written.
function same(a, b, tol = NEAR) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tol;
  if (typeof a === "string" && typeof b === "string") return hex(a) === hex(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => same(a[key] ?? null, b[key] ?? null, tol));
}

const relative = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9);

// A background as both sides write it: the kind under one name.
function bgOf(bg) {
  if (!bg) return null;
  const { type, ...rest } = bg;
  return { ...rest, mode: rest.mode ?? (type === "gradient" ? "gradient" : "solid") };
}

// What of `laid` is not as `today`, each "<presetKey>.<what>: today vs laid".
// `preview`: the photo as it is turned, in px of the preview; `short`: its short edge
// as it is seen, in px (the unit of the margins).
function differences(today, laid, { preview, short }) {
  const found = new Map();
  const note = (key, what, a, b) => found.set(`${key}.${what}`, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);

  const byKey = (layers) => {
    const groups = new Map();
    for (const layer of layers) groups.set(layer.presetKey, [...(groups.get(layer.presetKey) ?? []), layer]);
    return groups;
  };
  const before = byKey(today.layers);
  const after = byKey(laid.layers);
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key) ?? [];
    const b = after.get(key) ?? [];
    if (a.length !== b.length) note(key, "count", a.map((l) => l.type), b.map((l) => l.type));
    for (let i = 0; i < Math.min(a.length, b.length); i++) compareLayers(`${key}`, a[i], b[i], { preview, note });
  }

  for (const edge of ["top", "right", "bottom", "left"]) {
    const a = today.canvas.pad?.[edge] ?? 0;
    const b = laid.canvas.pad?.[edge] ?? 0;
    if (Math.abs(a - b) * short > PLACE_PX) note("canvas", `pad.${edge}`, a, b);
  }
  if (!same(bgOf(today.canvas.bg), bgOf(laid.canvas.bg))) note("canvas", "bg", today.canvas.bg, laid.canvas.bg);
  for (const key of ["aspect", "photo", "mockup"]) {
    if (!same(today.canvas[key] ?? null, laid.canvas[key] ?? null)) note("canvas", key, today.canvas[key] ?? null, laid.canvas[key] ?? null);
  }
  return found;
}

function compareLayers(key, a, b, { preview, note }) {
  if (a.type !== b.type) {
    note(key, "type", a.type, b.type);
    return;
  }
  for (const what of ["presetId", "text", "fontFamily", "fontWeight", "italic", "align", "logoRef", "picture"]) {
    if (!same(a[what], b[what])) note(key, what, a[what], b[what]);
  }
  if (a.type !== "overlay") {
    const off = Math.hypot((a.x - b.x) * preview.w, (a.y - b.y) * preview.h);
    if (!(off <= PLACE_PX)) note(key, "place", [a.x, a.y], [b.x, b.y]);
    if (!(Math.abs(a.rotation - b.rotation) <= 0.01)) note(key, "rotation", a.rotation, b.rotation);
  }
  if (a.type === "text") {
    if (!(relative(a.fontSize, b.fontSize) <= SIZE_REL)) note(key, "fontSize", a.fontSize, b.fontSize);
    if (!same(a.fillColor, b.fillColor)) note(key, "fillColor", a.fillColor, b.fillColor);
    if (a.shadow !== b.shadow) note(key, "shadow", a.shadow, b.shadow);
    else if (a.shadow && !same(a.shadowColor, b.shadowColor)) note(key, "shadowColor", a.shadowColor, b.shadowColor);
  }
  if (a.type === "sticker") {
    if (!(relative(a.scale, b.scale) <= SIZE_REL)) note(key, "scale", a.scale, b.scale);
    const aspect = (l) => l.naturalWidth / l.naturalHeight;
    if (!(relative(aspect(a), aspect(b)) <= SIZE_REL)) note(key, "aspect", [a.naturalWidth, a.naturalHeight], [b.naturalWidth, b.naturalHeight]);
    if (a.ink && b.ink && a.ink.some((v, i) => Math.abs(v - b.ink[i]) > INK)) note(key, "ink", a.ink, b.ink);
    if (!!a.ink !== !!b.ink) note(key, "ink", a.ink ?? null, b.ink ?? null);
  }
  if (a.type === "overlay") {
    for (const what of ["mode", "edge", "gradient"]) {
      if (!same(a[what] ?? null, b[what] ?? null, 1e-3)) note(key, what, a[what] ?? null, b[what] ?? null);
    }
    for (const what of ["opacity", "coverage"]) {
      if (!same(a[what] ?? null, b[what] ?? null, 1e-3)) note(key, what, a[what] ?? null, b[what] ?? null);
    }
  }
}

// The template applied as the Frame tool applies it, and laid out on a document of the
// photo; `name`: what KNOWN calls it.
async function expectLaidOutAsToday(id, name = id) {
  await call("layOutTheEdit");
  await setTool("frame");
  await call("applyFramePreset", id);
  const s = await rendered();
  const today = {
    layers: await call("getFrameLayers", { ink: true }),
    canvas: { pad: s.canvasPad, bg: s.canvasBg, aspect: s.canvasAspect, photo: s.canvasPhoto, mockup: s.canvasMockup },
  };
  expect(today.layers.every((layer) => layer.presetId === id), "today's frame is of the template").toBe(true);
  // Without the camera's EXIF there would be nothing to compare but the canvas.
  if (!BARE.includes(id)) {
    expect(today.layers.some((layer) => layer.type !== "overlay"), `${name}: today's frame has the camera's words or logo`).toBe(true);
  }

  const laid = await layoutOf(id, { ink: true });
  expect(laid.settled, "everything it needs came").toBe(true);
  expect(laid.measured, "widths asked of the DOM").toBeLessThanOrEqual(30);
  // Every width is known by then, and a font no text is in changes none of them.
  const again = await layoutOfWhileAFontLoads(id);
  expect(again.during, "a font loaded while it was laid out again").toBe(true);
  expect(again.measured, "widths asked of the DOM a second time").toBe(0);

  const preview = await ctx.window.evaluate(() => window.__afterframeTest.getFrames("preview").s2);
  const { sampled } = await layoutEnv();
  const found = differences(today, laid, { preview, short: Math.min(...sampled.content) });
  const prefix = `${name}/`;
  const known = Object.keys(KNOWN).filter((key) => key.startsWith(prefix));
  const unexpected = [...found].filter(([what]) => !known.includes(prefix + what)).map(([what, how]) => `${what}: ${how}`);
  const gone = known.filter((key) => !found.has(key.slice(prefix.length)));
  expect(unexpected, `${name}: not as today`).toEqual([]);
  expect(gone, `${name}: listed in KNOWN, and as today after all`).toEqual([]);
  await call("layOutTheEdit");
  return { today, laid };
}

// ── Setting up ───────────────────────────────────────────────────────────────

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-layout-env-")));
  ctx = await launchApp({ testName: "layout-env" });
  await writePhoto("dark", DARK, CANON);
  await writePhoto("light", LIGHT, NIKON);
  if (!lacks("lut")) {
    // A LUT that swaps red and blue, in a pack of its own.
    const pack = path.join(tmp, "Layout Env Pack");
    fs.mkdirSync(pack);
    const rows = [];
    for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) rows.push(`${b} ${g} ${r}`);
    fs.writeFileSync(path.join(pack, "Swap RB.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
    const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported).toHaveLength(1);
  }
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(ctx.window);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── Every template ───────────────────────────────────────────────────────────

test("the templates compared are the ones the Frame tool has", async () => {
  await on("dark");
  await setTool("frame");
  const cells = ctx.window.locator("[data-frame-template]");
  await expect(cells.first()).toBeVisible();
  const ids = await cells.evaluateAll((all) => all.map((cell) => cell.dataset.frameTemplate));
  expect([...new Set(ids)].filter((id) => !id.startsWith("user:")).sort()).toEqual([...TEMPLATES].sort());
});

for (const id of TEMPLATES) {
  test(`${id} is laid out from a document as today's tools lay it out`, async () => {
    await on("dark");
    const { today } = await expectLaidOutAsToday(id);
    if (id === "bar-id") {
      expect(today.layers.some((layer) => layer.type === "sticker" && layer.picture), "the camera's logo is drawn").toBe(true);
    }
  });
}

for (const id of FROM_THE_PHOTO) {
  test(`${id} on a light photo is laid out from a document as today's tools lay it out`, async () => {
    await on("light");
    const { today } = await expectLaidOutAsToday(id, `${id}@light`);
    if (RECOLOURED.includes(id)) {
      const logo = today.layers.find((layer) => layer.presetKey === "logo");
      expect(logo?.ink?.every((v) => v < 64), "the logo is darkened for a light margin").toBe(true);
    }
  });
}

test("a template of the user's own is laid out from a document as today's tools lay it out", async () => {
  await on("dark");
  await setTool("frame");
  await call("applyFramePreset", "bar-id");
  await rendered();
  await ctx.window.locator("[data-save-frame-template]").click();
  const name = ctx.window.locator("[data-frame-template-name] input");
  await name.fill("Mine");
  await name.press("Enter");
  const saved = () => ctx.window.evaluate(() => window.mediaWorkspace.listFrameTemplates());
  await expect.poll(async () => (await saved()).length).toBe(1);
  const [mine] = await saved();
  await expect(ctx.window.locator(`[data-frame-template="${mine.id}"]`).first()).toBeVisible();
  await expectLaidOutAsToday(mine.id, "user");
});

// ── What it is made with ─────────────────────────────────────────────────────

test("a camera logo that comes late is laid out when it comes, and that is no edit", async () => {
  await on("dark", { afresh: true });
  await call("holdResource", "logos", 2000);
  try {
    const started = Date.now();
    const { historyIndex, historyLength } = await state();
    const doc = await call("getDocument");

    const early = await layoutOf("bar-id", { wait: false });
    const pictures = (layout) => layout.layers.filter((layer) => layer.type === "sticker" && layer.picture);
    expect(pictures(early)).toEqual([]);

    const late = await layoutOf("bar-id");
    await rendered();
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(late.settled).toBe(true);
    expect(late.version).toBeGreaterThan(early.version);
    const stickers = late.layers.filter((layer) => layer.type === "sticker");
    expect(stickers.length).toBeGreaterThan(0);
    expect(stickers.every((layer) => layer.picture)).toBe(true);

    const after = await state();
    expect([after.historyIndex, after.historyLength]).toEqual([historyIndex, historyLength]);
    expect(await call("getDocument")).toEqual(doc);
  } finally {
    await call("holdResource", "logos", null);
    await call("layOutTheEdit");
  }
});

// Logs what is read off a canvas on the GPU on the main thread, as spec 125 does. What a
// worker read is counted by the page (getWorkerReads).
async function logReads() {
  await ctx.window.evaluate(() => {
    const log = { reads: [], copies: [] };
    window.__readLog = log;
    const inMemory = (canvas) => !!canvas.getContext("2d")?.getContextAttributes().willReadFrequently;
    const sizeOf = (c) => [c.width, c.height];
    const toDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      if (!inMemory(this)) log.reads.push({ how: "toDataURL", size: sizeOf(this) });
      return toDataURL.apply(this, args);
    };
    const getImageData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      if (!inMemory(this.canvas)) log.reads.push({ how: "getImageData", size: sizeOf(this.canvas) });
      return getImageData.apply(this, args);
    };
    // A canvas on the GPU drawn on one in memory is a read, too.
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
      if (source instanceof HTMLCanvasElement && inMemory(this.canvas) && !inMemory(source)) {
        log.copies.push({ source: sizeOf(source), onto: sizeOf(this.canvas) });
      }
      return drawImage.call(this, source, ...rest);
    };
  });
}

// The version, once nothing has moved it for a while.
async function stillVersion() {
  const deadline = Date.now() + 20_000;
  let last = (await layoutEnv()).version;
  let since = Date.now();
  while (Date.now() - since < 800) {
    if (Date.now() > deadline) throw new Error("what the frame is laid out with never stood still");
    await ctx.window.waitForTimeout(100);
    const { version } = await layoutEnv();
    if (version !== last) [last, since] = [version, Date.now()];
  }
  return last;
}

// What was logged since `since` of a canvas of one of `sizes`, [w, h] each: read on the
// main thread, or copied there into a canvas in memory of any size (inMemoryCopy without
// its worker, or a small sample of the photo or the artboard taken on the GPU). Other
// tools read canvases of the preview's size (a LUT's grade), so a step is held only
// against the sizes of its own.
async function readOnTheMainThread(since, sizes) {
  const log = await ctx.window.evaluate(() => window.__readLog);
  const ours = (size) => sizes.some(([w, h]) => Math.abs(size[0] - w) <= 1 && Math.abs(size[1] - h) <= 1);
  return [
    ...log.reads.slice(since.reads).filter((read) => ours(read.size)),
    ...log.copies.slice(since.copies).filter((copy) => ours(copy.source)),
  ];
}
const logged = () => ctx.window.evaluate(() => ({ reads: window.__readLog.reads.length, copies: window.__readLog.copies.length }));
const sampledSizes = async () => {
  const { sampled } = await layoutEnv();
  return sampled ? [sampled.content, sampled.board] : [];
};

for (const id of ["overlay-exif", "palette-card", "blur-card"]) {
  test(`${id}: what is under its words is read in a worker, once for a change, once the edit is still`, async () => {
    await on("dark", { afresh: true });
    await logReads();
    const readsBefore = await call("getWorkerReads", "layout-samples");
    await setTool("crop");
    let since = await logged();
    expect((await layoutOf(id)).settled).toBe(true);
    let sizes = await sampledSizes();
    expect(sizes.length, "something is read").toBeGreaterThan(0);
    expect(await readOnTheMainThread(since, sizes), "laid out").toEqual([]);

    // How many times it was read again for `change`: once where what is read changed
    // (`reads`), and at most once otherwise.
    let total = 0;
    const once = async (what, change, { reads }) => {
      const before = await stillVersion();
      since = await logged();
      await change();
      await rendered();
      const moved = (await stillVersion()) - before;
      if (reads) expect(moved, what).toBe(1);
      else expect(moved, what).toBeLessThanOrEqual(1);
      total += moved;
      const now = await sampledSizes();
      expect(await readOnTheMainThread(since, [...sizes, ...now]), what).toEqual([]);
      sizes = now;
    };

    try {
      await once("a margin", () => layoutOf(id, { canvas: { pad: { bottom: 0.4 } }, wait: false }), { reads: false });
      await once("a crop", () => call("setAspect", "1:1"), { reads: true });
      if (!lacks("lut")) {
        const lutState = () => call("getLutState");
        await once("a LUT", async () => {
          await pickTool("lut");
          await call("refreshLuts");
          const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap RB']");
          await expect(cell).toHaveCount(1, { timeout: 10_000 });
          await cell.click();
          await expect.poll(async () => (await lutState()).lut?.name).toBe("Swap RB");
          await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
        }, { reads: true });
        await once("its strength", () => ctx.window.getByTestId("lut-strength").fill("50"), { reads: true });
      }
      // Each read went to a worker: the pixel workers are kept and reused (inMemoryCopy), so
      // the reads they answered are counted, not the workers made; the samples' own only.
      const reads = (await call("getWorkerReads", "layout-samples")) - readsBefore;
      expect(reads, "copies a worker read").toBeGreaterThanOrEqual(1 + total);
    } finally {
      await call("layOutTheEdit");
    }
  });
}
