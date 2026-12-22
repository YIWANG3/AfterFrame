// Saves of a fixed corpus of edits (testing/saveCorpus.js), each made on canvases that
// write down every call (testing/recordingContext.js), held one against another: what
// the save does is the calls it makes to the canvas and to the main process.
//
// The left side is the frozen copy of the save before the render plan
// (testing/legacySave.js), given what the editor gave it (the frozen saveArgs). Until R2's
// C10 it was held to the live saveEditedImage too, which made the same calls (the copy is
// right). It is held to saveDocument (R2), which must make them too: the same route, the
// same arguments to the main process, the same canvases of the same sizes and every call
// on them, numbers to 1e-6. Where saveDocument is meant to differ, a commit says so in
// KNOWN, below.
//
// The frozen side's calls over the fixed corpus are kept as hashes
// (testing/saveCorpus.calls.json): what it draws with is the live code's, and a change
// there that moves it fails here. R2_PARITY_UPDATE=1 writes them anew; R2_PARITY_RUNS=n
// saves n long random edits more, and R2_PARITY_READINGS=1 says how near each row of KNOWN
// came to the most it allows.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { env, stderr } from "node:process";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "./testing/recordingContext";

const io = vi.hoisted(() => ({ log: null, entry: null, camera: null, nameOf: null, qualities: null }));
vi.mock("../../../api", () => ({
  default: {
    // No recipe was stored before (saveRecipe.test.js has those).
    has: (name) => name !== "prepareEditRecipe" && !(io.entry.source === "web" && name === "processAndSave"),
    fileVersion: async () => (io.entry.source === "changed" ? "written since" : "as loaded"),
    processAndSave: async (args) => {
      io.log.push(["api", "processAndSave", args]);
      if (io.entry.source === "sharp-fails") throw new Error("unsupported image format");
    },
    saveImage: async (...args) => { io.log.push(["api", "saveImage", ...args]); },
    quickRegister: async (...args) => {
      io.log.push(["api", "quickRegister", ...args]);
      return { asset_id: "saved" };
    },
    overwriteOriginal: async (id, edit) => {
      io.log.push(["api", "overwriteOriginal", id, edit]);
      return { catalog: { asset_id: "photo" } };
    },
  },
}));
// The file's bytes: which canvas, encoded as what. The quality it is encoded at is kept
// beside the calls (`qualities`), the editor's where none is given, as encodeCanvas has it:
// the kept hashes are of saves that gave none.
vi.mock("./encodeCanvas", async () => {
  const { encodeQuality } = await import("./canvasHelpers");
  return {
    encodeCanvas: async (canvas, mime, ...quality) => {
      io.log.push(["encode", io.nameOf(canvas), mime]);
      io.qualities.push(quality.length ? quality[0] : encodeQuality(mime));
      return `bytes of ${io.nameOf(canvas)}`;
    },
  };
});
vi.mock("../mockups", async (original) => ({
  ...(await original()),
  loadMockupImage: async () => io.camera,
  mockupImageIfLoaded: () => io.camera,
}));

const { saveDocument } = await import("./saveDocument");
const { layerDrawer } = await import("./drawLayers");
const { differences } = await import("./testing/nearly");
const { photoOf: photoNodeOf } = await import("../doc/commands");
const { deleteNodes } = await import("../doc/layerCommands");
const { legacyEditArgs, legacyEditorArgs, legacyLattice, legacySaveArgs, legacySaveEditedImage } = await import("./testing/legacySave");
const { agentEntries, corpusEnv, corpusGroups, marginGroups } = await import("./testing/saveCorpus");
const { createTransition } = await import("../doc/transition");
const { validateDoc } = await import("../../../../shared/editDocument.mjs");
const { canvasMockupAsset } = await import("../imageMath");
const { mockupLayout } = await import("./mockupLayout");
const { cameraOf } = await import("../doc/layout");
const { FONT_OPTIONS, applyTextCase, isStickerLayer } = await import("../textState");
const { fontHasGlyph } = await import("./frameGlyphs");
const { isTextLayer } = await import("../layerStack");
const { runEdit, newReport } = await import("../doc/testing/editOperations");
const { imageOf, planDocument } = await import("./renderPlan");
const { contentRect } = await import("./testing/legacyCuts");
const { CANVAS_LIMIT, fitsCanvas } = await import("./canvasLimit");
const { MAIN_ENCODES_MAX_PIXELS } = await import("./encodeOutput");
const { boardOf, patchBoard } = await import("../doc/commands");
const { isNativeScale } = await import("../doc/layout");
const { affine, geometryFromLegacy, makeFrames, rasterize, sharpLattice } = await import("../../../../shared/editGeometry.mjs");
const { depthPlacement } = await import("./depthProjection");
const { recipeDocument, saveRecipe } = await import("../../../agent/editRecipe");
const { testHooksInPlace } = await import("../../../testing/testHooksInPlace");

const hooks = testHooksInPlace();

const CALLS = new URL("./testing/saveCorpus.calls.json", import.meta.url);
const UPDATE = env.R2_PARITY_UPDATE === "1";
const RUNS = Number(env.R2_PARITY_RUNS) || 1;
const READINGS = env.R2_PARITY_READINGS === "1" ? new Map() : null;
const kept = UPDATE ? {} : JSON.parse(readFileSync(CALLS, "utf8"));
const seen = {};

// Whether a font has an α of its own is asked of a canvas once a family and kept
// (frameGlyphs): asked here, it is in no save's calls, whichever test runs first or alone.
beforeAll(() => {
  vi.stubGlobal("document", recorder().document);
  // The text panel's, and the templates' own.
  for (const family of [...FONT_OPTIONS.map((font) => font.family), "Outfit"]) fontHasGlyph(family, "α");
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation((...args) => io.log?.push(["console.error", String(args[0])]));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => {
  if (UPDATE) writeFileSync(CALLS, `${JSON.stringify(Object.fromEntries(Object.entries(seen).sort()), null, 2)}\n`);
  for (const [id, { d, most, at }] of READINGS ?? []) stderr.write(`${id}: ${d.toFixed(3)} of ${most.toFixed(3)} px, ${at}\n`);
});

// ── One save, on canvases of its own ─────────────────────────────────────────

const PATHS = { savePath: "/out/saved.png", sourcePath: "/photos/photo.jpg", saveBasePath: "/photos/photo.jpg", sourceVersion: "as loaded" };
const pathsOf = (entry) => ({ ...PATHS, savePath: entry.overwrite ? PATHS.saveBasePath : `/out/saved.${entry.format}` });

// The size of the photo's depth field.
const FIELD = { fw: 48, fh: 32 };

// What the editor has of the photo, as pictures of this recorder's. `entry.stickers`: the
// layers whose pictures there are, where the entry is another's without some of it
// (referenceOf): a random edit has a logo of two shapes at one path, and one picture of it.
function photoOf(r, entry, layers) {
  const sourceImage = r.picture("photo", entry.s1.w, entry.s1.h);
  if (entry.source === "downsampled") sourceImage.downsampled = true;
  const stickerImageCache = new Map((entry.stickers ?? layers).filter(isStickerLayer).map((layer) => [layer.stickerPath, r.picture(layer.stickerPath, layer.naturalWidth, layer.naturalHeight)]));
  let depthField = null;
  if (entry.depth) {
    const canvas = r.document.createElement("canvas");
    canvas.width = FIELD.fw;
    canvas.height = FIELD.fh;
    depthField = { canvas, ...FIELD };
  }
  // A LUT's grade: a copy of the cut, as gradeCanvas makes one.
  const grader = (lut) => lut && (async (canvas) => {
    const graded = document.createElement("canvas");
    graded.width = canvas.width;
    graded.height = canvas.height;
    graded.getContext("2d").drawImage(canvas, 0, 0);
    return graded;
  });
  return { sourceImage, transformedPreview: r.picture("preview", 600, 400), depthField, stickerImageCache, grader };
}

// `save(r)` on fresh recording canvases: what it called, and what it came to.
async function recorded(entry, save) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  io.entry = entry;
  io.log = r.log;
  io.nameOf = r.nameOf;
  io.camera = entry.camera === "missing" ? null : r.picture("camera", 1143, 849);
  io.qualities = [];
  let result;
  try {
    result = { saved: await save(r) };
  } catch (error) {
    result = { error: error.message };
  }
  return { log: r.log, qualities: io.qualities, ...result };
}

// Overwrite's copy of the photo (useHeldOriginal), which is what it is read from.
const heldOf = (entry) => entry.overwrite && { id: "held-1", heldPath: "/held/1/photo.jpg", restore: entry.overwrite.restore, label: "too large" };

/** An entry of the corpus saved by the editor before the render plan, frozen. */
function editorSave(entry, transition) {
  return async (r) => {
    const layers = transition.layers(entry.doc);
    const overwrite = heldOf(entry);
    const args = legacyEditorArgs(
      { doc: entry.doc, transition, photo: photoOf(r, entry, layers), paths: pathsOf(entry), overwrite },
      { saveArgs: legacySaveArgs },
    );
    return legacySaveEditedImage(args);
  };
}

/** The same entry saved as a document (saveDocument.js), with what the editor has of it:
 *  the same pictures, files, layout and LUT. */
function documentSave(entry, transition, { blobs = entry.blobs, env: given = corpusEnv(entry.exif) } = {}) {
  return (r) => {
    const photo = photoOf(r, entry, transition.layers(entry.doc));
    const paths = pathsOf(entry);
    const held = heldOf(entry);
    const { sid } = photoNodeOf(entry.doc).source;
    const env = {
      layout: transition.layoutOf(entry.doc),
      sources: { [sid]: { picture: photo.sourceImage, pixelPath: held ? held.heldPath : paths.sourcePath, version: held ? null : paths.sourceVersion } },
      depth: { [sid]: photo.depthField },
      blobs,
      pictures: layerDrawer(photo.stickerImageCache),
      grade: photo.grader,
      measure: given.measure,
    };
    const overwrite = held && { id: held.id, restore: held.restore, tooLargeLabel: held.label };
    if (entry.canvasArea) hooks().setCanvasAreaLimit(entry.canvasArea);
    return saveDocument(entry.doc, env, { savePath: paths.savePath, originPath: paths.saveBasePath, register: "best-effort", overwrite });
  };
}

const transitionOf = (entry, { blobs = entry.blobs, env: given = corpusEnv(entry.exif) } = {}) => (
  createTransition({ s1: entry.s1, blobs, env: () => given })
);

// What the user moved wholly off the artboard: the save before drew it (its savedEdit's
// `offBoard` is only what Overwrite compares without), the plan does not (R2's C6).
// What the plan leaves out of a document as wholly off the artboard, attached to the photo or
// not (boardLayers.offBoardIds).
const offBoardOf = (transition, doc) => transition.offBoardOf(doc);

/**
 * The frozen save the document's is held to, and the layers it must have drawn: the
 * entry's (`frozen`), or where the user moved something wholly off the artboard, the
 * frozen save of the entry without it (deleteNodes), and a delta of its own ("off-board")
 * for K8 to explain. `made`: transitionOf's options, the entry's own where not given.
 */
async function referenceOf(entry, transition, frozen, made = {}) {
  const offBoard = offBoardOf(transition, entry.doc);
  if (!offBoard.length) return { reference: frozen, layers: transition.layers(entry.doc), extra: [] };
  const without = { ...entry, doc: deleteNodes(entry.doc, offBoard), stickers: transition.layers(entry.doc) };
  const other = transitionOf(without, made);
  return {
    reference: await recorded(without, editorSave(without, other)),
    layers: other.layers(without.doc),
    extra: [{ kind: "off-board", ids: offBoard, text: `drawn off the artboard: ${offBoard.join(", ")}` }],
  };
}

// ── What a save is held to ───────────────────────────────────────────────────

// A number as far as the calls say it: what the last bits of a sum do is no difference.
const settled = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : String(value);
  if (Array.isArray(value)) return value.map(settled);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, settled(v)]));
  return value;
};
const hashOf = (run) => createHash("sha256").update(JSON.stringify(settled([run.log, run.saved ?? null, run.error ?? null]))).digest("hex").slice(0, 16);

const isCanvas = (name) => /^c\d+$/.test(name);
const routeOf = ({ log }) => {
  if (log.some(([what]) => what === "encode")) return "canvas";
  if (log.some(([, call, , edit]) => call === "overwriteOriginal" && edit?.original)) return "original";
  return log.some(([, call]) => call === "processAndSave" || call === "overwriteOriginal") ? "sharp" : "none";
};

/**
 * What a save of these layers must have drawn, whichever way it is made: the photo, the
 * camera, every sticker and logo, every line of text. A save that draws none of it, or
 * fails, is no save to hold another against.
 */
function expectDrawn(run, { layers, mockup, throws, camera: picture = "loaded" }) {
  if (throws) {
    expect(run.error).toMatch(throws);
    return;
  }
  expect(run.error).toBeUndefined();
  const route = routeOf(run);
  if (route !== "canvas") {
    expect(["sharp", "original"]).toContain(route);
    expect(layers.filter((layer) => isTextLayer(layer) || isStickerLayer(layer))).toEqual([]);
    return;
  }
  // A logo with no path is a picture of the layout's own, which the recorder has no name for.
  const pictures = new Set(run.log.filter(([, call]) => call === "drawImage").map(([, , picture]) => (picture.startsWith("{") ? "a logo" : picture)).filter((name) => !isCanvas(name)));
  const camera = canvasMockupAsset({ mockup }) && picture === "loaded" ? ["camera"] : [];
  expect([...pictures].sort()).toEqual([...new Set(["photo", ...camera, ...layers.filter(isStickerLayer).map((l) => l.stickerPath ?? "a logo")])].sort());
  const lines = layers.filter(isTextLayer).flatMap((layer) => (applyTextCase(layer.text, layer.textCase) || " ").split("\n").filter(Boolean));
  expect(run.log.filter(([, call]) => call === "fillText").length).toBe(lines.length);
}

// The size of the canvas a save encoded, as its calls set it.
function encodedSize({ log }) {
  const at = log.findIndex(([what]) => what === "encode");
  if (at < 0) return null;
  const [, canvas] = log[at];
  const last = (side) => log.slice(0, at).findLast(([on, key]) => on === canvas && key === side)?.[2];
  return { width: last("width"), height: last("height") };
}


// ── What saveDocument is meant to do otherwise ───────────────────────────────

// Whether call `at` of a log is made where it takes away what the depth hides of a layer
// (depthProjection.applyDepthOcclusion): its context's compositing set to "destination-out"
// since it was last saved or restored.
function masking(log, at) {
  const [on] = log[at];
  for (let i = at - 1; i >= 0; i -= 1) {
    const [name, key, value] = log[i];
    if (name !== on) continue;
    if (key === "save" || key === "restore") return false;
    if (key === "globalCompositeOperation") return value === "destination-out";
  }
  return false;
}

// Whether call `at` of a log, a drawImage, puts its picture's corner on a whole pixel of its
// canvas, its context moved (translate, setTransform) and not turned or scaled: a text's
// picture does (drawLayers.js, R5's C1).
function onWholePixels(log, at) {
  const [on, , , ...args] = log[at];
  const [x, y] = args.length === 8 ? args.slice(4, 6) : args.slice(0, 2);
  let state = { x: 0, y: 0, plain: true };
  const saved = [];
  for (let i = 0; i < at; i += 1) {
    const [name, key, ...v] = log[i];
    if (name !== on) continue;
    if (key === "save") saved.push(state);
    else if (key === "restore") state = saved.pop() ?? state;
    else if (key === "translate") state = { ...state, x: state.x + v[0], y: state.y + v[1] };
    else if (key === "setTransform") state = { x: v[4], y: v[5], plain: v[0] === 1 && v[1] === 0 && v[2] === 0 && v[3] === 1 };
    else if ((key === "rotate" && v[0] !== 0) || key === "scale") state = { ...state, plain: false };
  }
  const whole = (v) => Math.abs(v - Math.round(v)) < 1e-6;
  return state.plain && whole(state.x + x) && whole(state.y + y);
}

// Whether call `at` of a log, a drawImage, draws a text's picture (layerRaster's offscreen of
// a text, R5's C1): a canvas made of words only, before it. Words put on it (fillText,
// strokeText), or such a canvas drawn on it (its glow's and its shadow's passes), and no
// other picture: not a photo's, a sticker's, nor the output's.
function textPicture(log, at) {
  const words = new Set();
  const other = new Set();
  for (let i = 0; i < at; i += 1) {
    const [name, key, what] = log[i];
    const canvas = name.endsWith(".ctx") ? name.slice(0, -4) : null;
    if (!canvas) continue;
    if (key === "fillText" || key === "strokeText") words.add(canvas);
    else if (key === "drawImage") (words.has(what) && !other.has(what) ? words : other).add(canvas);
  }
  const [, , source] = log[at];
  return words.has(source) && !other.has(source);
}

// Whether call `at` of a log draws a picture so that it covers its canvas, about the middle
// (frameBackdrop.drawBlurredCover's copy): its place and size follow from the canvas's size.
function coversCanvas(log, at) {
  const [on, call, , ...args] = log[at];
  if (call !== "drawImage" || args.length !== 8) return false;
  const [, , sw, sh, ...drawn] = args;
  const canvas = on.replace(/\.ctx$/, "");
  const side = (name) => log.slice(0, at).findLast(([what, key]) => what === canvas && key === name)?.[2];
  const [W, H] = [side("width"), side("height")];
  const s = Math.max(W / sw, H / sh);
  return !differences(drawn, [(W - sw * s) / 2, (H - sh * s) / 2, sw * s, sh * s], { eps: 1e-6 }).length;
}

/**
 * Each way the document's save differs from the frozen one, [] for none: a `delta` each,
 * { kind, text, … }, for KNOWN's rows to explain one by one. Where both make the same calls
 * of the same canvases with the same words, a number of a call ("number") or a canvas's
 * size ("size") is a delta of its own, `d` the document's less the frozen one's, `was` the
 * frozen one's, `at` which of the call's arguments it is, `masking` whether the call draws
 * the depth's mask (masking, above), `to` which of the four numbers a part of a picture is
 * drawn to it is (0 to 3, x, y, width and height; none of any other number, the part's own
 * four among them), and of those `covers`, whether the picture covers its canvas in both; the
 * main process given the plan's whole pixels besides ("lattice"), the whole photo for no crop
 * ("whole"), or the quality it is to encode at ("quality"); a WebP handed to it as a PNG
 * ("webp"); anything else ("other") no row explains. What the user moved off the artboard is referenceOf's ("off-board").
 */
const WHOLE_PHOTO = { x: 0, y: 0, width: 1, height: 1 };
function deltasOf(planned, frozen) {
  const deltas = [];
  const other = (text) => deltas.push({ kind: "other", text });
  // The encodes (qualities' indices) that are a PNG for the frozen save's WebP.
  const asPng = new Set();
  if (planned.log.length !== frozen.log.length) other(`${planned.log.length} calls for ${frozen.log.length}`);
  else {
    let encodes = 0;
    for (let [i, call] of planned.log.entries()) {
      const was = frozen.log[i];
      const text = `call ${i}: ${JSON.stringify(call)} for ${JSON.stringify(was)}`;
      if (call[0] === "encode" && was[0] === "encode") {
        encodes += 1;
        if (call[1] === was[1] && call[2] === "image/png" && was[2] === "image/webp") {
          asPng.add(encodes - 1);
          deltas.push({ kind: "webp", text });
          continue;
        }
      }
      // The quality the main process encodes at, which the save before gave none of.
      if (call[0] === "api" && call[1] === "saveImage" && was[1] === "saveImage" && call.length === was.length + 1) {
        if (differences(call.slice(0, -1), was, { eps: 1e-6 }).length) other(text);
        else deltas.push({ kind: "quality", quality: call.at(-1)?.quality, text });
        continue;
      }
      if (call[0] === "api" && call[1] === "overwriteOriginal" && call[3]?.quality !== undefined && was[3]?.quality === undefined) {
        const { quality, ...edit } = call[3];
        deltas.push({ kind: "quality", quality, text });
        call = [...call.slice(0, 3), edit];
      }
      if (call[0] !== was[0] || call[1] !== was[1] || call.length !== was.length) {
        other(text);
        continue;
      }
      const [args, given] = call[1] === "processAndSave" ? [call[2], was[2]] : [call[3]?.transform, was[3]?.transform];
      if (call[0] === "api" && (call[1] === "processAndSave" || call[1] === "overwriteOriginal") && args) {
        const { lattice, ...asked } = args;
        // The whole photo as a box, where the save before gave none.
        const isWhole = given?.crop === null && !!asked.crop && !differences(asked.crop, WHOLE_PHOTO).length;
        const rest = isWhole ? { ...asked, crop: null } : asked;
        const restCall = call[1] === "processAndSave" ? [...call.slice(0, 2), rest] : [...call.slice(0, 3), { ...call[3], transform: rest }];
        if (differences(restCall, was, { eps: 1e-6 }).length) other(text);
        else if (lattice && !given?.lattice) deltas.push({ kind: "lattice", lattice, transform: rest, text });
        if (isWhole) deltas.push({ kind: "whole", text });
        continue;
      }
      for (let k = 2; k < call.length; k += 1) {
        if (typeof call[k] === "number" && typeof was[k] === "number") {
          if (!differences(call[k], was[k], { eps: 1e-6 }).length) continue;
          const size = (call[1] === "width" || call[1] === "height") && k === 2;
          // [on, "drawImage", picture, sx, sy, sw, sh, x, y, w, h]
          const to = call[1] === "drawImage" && call.length === 11 && k >= 7 ? k - 7 : null;
          const wholeText = call[1] === "drawImage" && [planned.log, frozen.log].every((log) => textPicture(log, i) && onWholePixels(log, i));
          deltas.push({
            kind: size ? "size" : "number", call: call[1], at: k - 2, was: was[k], d: call[k] - was[k], masking: masking(planned.log, i), wholeText, text,
            to, covers: to !== null && [planned.log, frozen.log].every((log) => coversCanvas(log, i)),
          });
        } else if (differences(call[k], was[k], { eps: 1e-6 }).length) other(text);
      }
    }
  }
  // A PNG has no quality.
  const qualities = (run, png) => run.qualities.map((quality, i) => (asPng.has(i) ? (png ? quality : undefined) : quality));
  for (const text of differences(qualities(planned, true), qualities(frozen, false), { at: "quality" })) other(text);
  if (planned.error !== frozen.error) other(`error: ${planned.error} for ${frozen.error}`);
  if (frozen.saved) {
    const { route, width, height, ...saved } = planned.saved ?? {};
    const given = Object.fromEntries(Object.keys(frozen.saved).map((key) => [key, saved[key]]));
    for (const text of differences(given, frozen.saved, { at: "saved" })) other(text);
    if (route !== routeOf(frozen)) other(`route: ${route} for ${routeOf(frozen)}`);
    const size = (route === "canvas" && encodedSize(frozen)) || { width: null, height: null };
    for (const side of ["width", "height"]) {
      const was = size[side];
      const is = side === "width" ? width : height;
      if (is === was) continue;
      if (typeof is === "number" && typeof was === "number") deltas.push({ kind: "size", call: `saved ${side}`, d: is - was, saved: { w: width, h: height }, text: `size.${side}: ${is} ≠ ${was}` });
      else other(`size.${side}: ${is} ≠ ${was}`);
    }
  }
  return deltas;
}

const ratioOf = (aspect) => {
  if (!aspect) return null;
  const [a, b] = typeof aspect === "object" ? [aspect.w, aspect.h] : String(aspect).split(":").map(Number);
  return { a, b };
};

// How far a straightened photo is moved from the save before's, which turned it about the
// middle of its whole-pixel cut `was`: now it is about the point sharp samples the same pixels
// about, or where the main process cannot cut it (`uncut`), the crop's own middle. In px, each
// way: the photo's own as it is before it is turned; and what is on it on the file, which the
// save before put by the cut's corner and not through the turn.
function turnedBy(frames, was, uncut) {
  const { angle, crop } = frames;
  const at = uncut ? { x: crop.cx, y: crop.cy } : sharpLattice(frames).centreS2;
  const before = { x: was.x + was.width / 2, y: was.y + was.height / 2 };
  const [x, y] = affine.apply(affine.rotateDeg(angle), [crop.cx - at.x, crop.cy - at.y]);
  return [before.x - at.x, before.y - at.y, x + before.x - crop.cx, y + before.y - crop.cy];
}

// How far each number of the depth mask's transform is from the save before's, which put the
// depth on the photo's box `was` by the crop's own corner (depthMatrixForOutput) and not on
// the whole pixels cut.
function maskedBy({ s1, masks }, frames, was) {
  const before = affine.mul(affine.translate(was.x, was.y), affine.scale(was.w / frames.s3.w, was.h / frames.s3.h), frames.M("S1", "S3"));
  const [now, then] = [masks.depth.matrix, before].map((matrix) => affine.toCanvas(affine.mul(matrix, depthPlacement(FIELD, s1))));
  return now.map((value, i) => value - then[i]);
}

// Where a camera above the photo shows it: the box it is drawn to on the display, of the
// photo's own box on the output.
function displayed(mockup, { x, y, w, h }) {
  const { photo } = mockupLayout(canvasMockupAsset({ mockup }), mockup, { x, y, width: w, height: h });
  return [photo.x, photo.y, photo.width, photo.height];
}

/** What the rows ask of an entry's edit: its plan's photo and output, and the save before
 *  it's cut of the photo and the size it encoded (`encoded`, encodedSize's; none where the
 *  main process saved it). */
function featuresOf(entry, transition, encoded) {
  const layout = transition.layoutOf(entry.doc);
  const { sid } = photoNodeOf(entry.doc).source;
  const downsampled = entry.source === "downsampled";
  const sources = { [sid]: { ...entry.s1, downsampled } };
  const plan = planDocument(entry.doc, layout, { kind: "export" }, { sources });
  const image = imageOf(plan);
  const { quarterTurns, normalizedCrop } = image.source.edit;
  const [fullW, fullH] = quarterTurns % 2 ? [entry.s1.h, entry.s1.w] : [entry.s1.w, entry.s1.h];
  const was = contentRect(normalizedCrop, fullW, fullH);
  const { cut } = image.source;
  const frames = makeFrames(image.geometry, { s1: entry.s1 });
  const angle = frames.angle !== 0;
  const { pad, aspect } = boardOf(entry.doc).size;
  const canvas = { pad: { ...pad }, aspect: aspect && typeof aspect === "object" ? `${aspect.w}:${aspect.h}` : aspect, mockup: layout.camera ?? null };
  const { photo, toTarget, cut: before } = legacyLattice(frames, layout, { normalizedCrop, canvas });
  return {
    s1: entry.s1,
    offBoard: offBoardOf(transition, entry.doc).length,
    format: entry.format,
    web: entry.source === "web",
    pixels: plan.size ? plan.size.w * plan.size.h : 0,
    downsampled,
    angle,
    camera: plan.ops.some(({ op }) => op === "camera"),
    turnedBy: angle ? turnedBy(frames, before, image.source.lattice === null) : [],
    // An agent's straightened photo not cropped, its corners empty: no crop inside the photo.
    uncropped: angle && !rasterize(frames, 1).sharp && image.source.lattice !== null,
    maskedBy: image.masks?.depth ? maskedBy(image, frames, photo) : [],
    // Of a camera above the photo whose display the photo covers: the box it is drawn to there,
    // now and by the save before.
    display: layout.camera?.layout === "stack" && layout.camera.fit === "fill" && image.place
      ? { is: displayed(layout.camera, image.place), was: displayed(layout.camera, photo) } : null,
    // The photo's box on the save before's output, and what takes a point of that output to
    // where it is now, going with the photo.
    photo,
    moved: image.toTarget ? affine.mul(image.toTarget, affine.invert(toTarget)) : null,
    blurred: boardOf(entry.doc).fill?.mode === "blur",
    margins: Object.values(layout.pad).some((side) => side > 0),
    // A depth field, with which what is behind the subject is masked.
    depth: !!entry.depth,
    ratio: ratioOf(boardOf(entry.doc).size.aspect),
    // How much the output grew or shrank, on the side it did most.
    grown: plan.size && encoded ? Math.max(Math.abs(plan.size.w - encoded.width), Math.abs(plan.size.h - encoded.height)) : 0,
    // How far the cut was moved back inside the photo, where it was cut past its edge.
    movedBack: !angle && cut && cut.width === was.width && cut.height === was.height ? Math.max(Math.abs(cut.x - was.x), Math.abs(cut.y - was.y)) : 0,
    // edit_asset's recipe; a cut of it the main process cannot make (out past the photo),
    // and the size it is then drawn at.
    agent: !!entry.agent,
    uncut: image.source.lattice === null,
    asked: rasterize(frames, 1).size,
    // The plan's output, whether a canvas draws one so large or not.
    size: plan.size,
    // The most pixels a canvas of the save has: Chromium's, or the entry's own (canvasArea).
    limit: { ...CANVAS_LIMIT, ...(entry.canvasArea ? { area: entry.canvasArea } : null) },
  };
}

// The whole pixels the main process cuts of the photo's file, of the size the editor has
// it (electron/ipc/saveFile.js, latticeOfFile); none for a smaller picture of it.
const fileLatticeOf = ({ quarterTurns, freeAngle, flipX, flipY, crop }, { s1, downsampled }) => {
  if (downsampled) return null;
  const { extract, bounds } = sharpLattice(makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop }), { s1 }));
  return { extract, bounds };
};
const within = (delta, px) => Math.abs(delta.d) <= px + 1e-6;

// How far a number of a call may be from the save before's, in px, by what makes it differ
// (review MH-21): the roundings to whole pixels, each half a pixel at most, that latticeOf
// makes and the save before did not, or the other way round. A row holds a number to its
// `most`; "Seen" beside a row in KNOWN is the nearest a number came to it, over the corpus
// and 1,000 random edits (R2_PARITY_READINGS=1).
const HALF = 0.5;
const MOST = {
  // The near margin.
  "K3": () => HALF,
  // The photo's side, its two margins as one, the near margin, and the save before's output.
  "K4": () => 4 * HALF,
  // The near margin (½); the two margins as one, which the ratio halves (¼); the odd pixel of
  // what the ratio adds (½); half of what the side is longer or shorter, itself rounded (½).
  "K-ratio-margins": ({ grown }) => HALF + HALF / 2 + HALF + (grown + HALF) / 2,
};

const exactRatio = ({ w, h }, { a, b }) => w === Math.round((h * a) / b) || h === Math.round((w * b) / a);

// What saveDocument is meant to do otherwise than the save before it, a row a commit adds
// (R2's plan, 17.2): { id, commit, witness, applies(features), explains(delta, features),
// shifts?(features, d), why }; a row of numbers has in place of `explains` the `most` they
// may be off by (features, delta), and `of(delta)` where it is of some only. Each delta of an
// entry has to be explained by a row that applies to it, or be one of a row's `shifts`
// (features, d) to the digit, alone or with what another row explains of the rest.
// `witness`: the name of a document of the fixed corpus it is seen on. A delta no row
// explains fails, and so does a row that explains none on its witness.
const KNOWN = [
  {
    id: "K-lattice", commit: "C4", witness: "edge/4032x3024/crop",
    applies: () => true,
    explains: (delta, features) => delta.kind === "lattice" && !differences(delta.lattice, { expected: fileLatticeOf(delta.transform, features) }).length,
    why: "The main process is given the plan's whole pixels to hold the file's to (lattice.expected): the file's own, or none for a smaller picture of it.",
  },
  {
    // The editor's own has none only upright; straightened, its crop fits the photo.
    id: "K-whole", commit: "RC1", witness: "agent/straight",
    applies: ({ agent }) => agent,
    explains: (delta) => delta.kind === "whole",
    why: "A photo an agent straightens and does not crop is given to the main process with the whole photo as its crop, which is what that cuts where it is given none (saveFile.js, the free angle's box).",
  },
  {
    // A long random edit also makes a box further out than rounding does (the crop not
    // held inside the photo): it is moved back as far, as the preview shows it.
    // Most: exactly the whole pixels it is moved back by, worked out of each document.
    id: "K2", commit: "C4", witness: "edge/odd-right/text",
    applies: ({ movedBack }) => movedBack > 0,
    explains: (delta, { movedBack }) => delta.kind === "number" && Math.abs(delta.d - Math.round(delta.d)) < 1e-6 && within(delta, movedBack),
    // Whole pixels the photo is moved by, which another row's difference may come on top of.
    shifts: ({ movedBack }, d) => [Math.max(-movedBack, Math.min(movedBack, Math.round(d)))],
    why: "A box on a half pixel against the right or bottom edge is cut a pixel back inside, whole, where the canvas left its last column empty.",
  },
  {
    // Most: the near margin's rounding. Seen: 0.500 of 0.5 px.
    id: "K3", commit: "C4", witness: "edge/4032x3024/pad",
    applies: ({ margins, camera }) => margins && !camera,
    most: MOST.K3,
    why: "The photo is on whole pixels in its margins: up to half a pixel from where it was.",
  },
  {
    // R5's C1 (ba651b6f, the owner's choice (a), widened K3 so); from C4b a row of its own,
    // of a text's picture only, and seen on the fixed corpus (audit R5H-8). A text's picture
    // goes on the whole pixel nearest its place (layerRaster.js): where its place moved with
    // the photo by a part of a pixel (K3), the two saves may round it to pixels next to each
    // other. Its witness has a text whose place does: 0.78 px.
    // Most: half a pixel each save rounds the picture's corner by, which is about the place
    // (`translate`): however far that moved. So of a straightened photo's texts too (K1).
    // Seen: 0.999 of 1 px.
    id: "K3-text", commit: "R5-C1", witness: "edge/4032x3024/pad-text",
    applies: ({ margins, angle, camera }) => (margins || angle) && !camera,
    of: ({ wholeText }) => wholeText,
    most: () => 2 * HALF,
    why: "A text on the photo moved so (K3) is put on the whole pixel nearest its place (R5's C1): up to a pixel from where it was.",
  },
  {
    // No threshold: how far the two points are apart is worked out of each document
    // (turnedBy), up to 1.39 px over the corpus and 1.65 px over 1,000 random edits. A number
    // is off by just that, and by what another row has of its own on top of it.
    id: "K1", commit: "C4", witness: "edge/5472x3648/straight-7-text",
    applies: ({ angle, uncropped }) => angle && !uncropped,
    shifts: ({ turnedBy: by }) => by.flatMap((d) => [d, -d]),
    why: "A straightened photo is turned about the point sharp samples the same pixels about (sharpLattice's centreS2).",
  },
  {
    // No threshold, as K1: up to 1.27 px over the corpus.
    id: "K1-whole", commit: "RC1", witness: "agent/straight-far-layers",
    applies: ({ uncropped }) => uncropped,
    shifts: ({ turnedBy: by }) => by.flatMap((d) => [d, -d]),
    why: "A photo an agent straightens and does not crop is turned about that point too, where words or margins have a canvas draw it: the file is then where the main process cuts it without them.",
  },
  {
    // Most: the four roundings of MOST. Seen: 2.000 of 2 px.
    id: "K4", commit: "C4", witness: "edge/3000x4500/camera-screen-stack",
    applies: ({ camera }) => camera,
    explains: (delta, features) => (delta.kind === "number" || delta.kind === "size") && within(delta, MOST.K4(features)),
    most: MOST.K4,
    why: "Around a camera the file is latticeOf's: up to 2 px each way from the save before, the photo moved with it.",
  },
  {
    // The photo's box is whole pixels, a part of a pixel off the crop's shape; drawn to cover
    // the display of a camera above it, it is as many times that off as it is larger there. A
    // long thin photo is several times the display's length: 6.3 px of 3,867 for a crop of
    // 2871 × 418. On a camera's "screen" the photo is drawn at its own box, K4's.
    // No threshold: both boxes are worked out of each document (displayed).
    id: "K4-fill", commit: "T2", witness: "edge/strip/camera-fill",
    applies: ({ camera, display }) => camera && !!display,
    explains: ({ kind, to, was, d }, { display }) => kind === "number" && to !== null
      && Math.abs(was - display.was[to]) < 1e-6 && Math.abs(d - (display.is[to] - display.was[to])) < 1e-6,
    why: "A photo that covers the display of a camera above it is drawn past its edges, of the box in whole pixels: what that rounds is as much larger as the photo is than the display.",
  },
  {
    // What the user put on the artboard is where it is from the photo, in the photo's px
    // (drawables.projectPlaced): of a photo held small in a large file, what its box is rounded
    // by is as many times that as it is photos away from the box's corner. On the photo it is
    // no more than the box itself is off (K4), and the camera's own place is K4's too.
    // No threshold: where the photo's own place now takes the point is worked out of each
    // document (`moved`).
    id: "K4-placed", commit: "T2", witness: "edge/strip/camera-far-text",
    applies: ({ camera, moved }) => camera && !!moved,
    explains: ({ kind, call, at, was, d }, { photo: { x, y, w, h }, moved }) => {
      if (kind !== "number" || call !== "translate" || (at ? was >= y && was <= y + h : was >= x && was <= x + w)) return false;
      return Math.abs(affine.apply(moved, at ? [0, was] : [was, 0])[at] - was - d) < 1e-6;
    },
    why: "A text or a sticker in a camera's margins goes with the photo's whole pixels: far from a small photo, a few pixels from where the save before had it.",
  },
  {
    // Seen once the saves with margins of composeArtboard.test.js were in the corpus (C10).
    // The canvas it is worked on is a blur's reach wider each way, and where that reach is a
    // whole number of pixels, the last bit of K4's short edge takes it a pixel further. No
    // threshold: the picture covers that canvas in both saves, whose size is a delta of its own,
    // and which part of the photo it is of is K4's.
    id: "K4-blur", commit: "C4", witness: "margins/blur/plain/stack/big",
    applies: ({ camera, blurred }) => camera && blurred,
    explains: (delta) => delta.kind === "number" && delta.covers,
    why: "Around a camera the photo blurred behind it covers a canvas (drawBlurredCover) that is as much bigger or smaller as the file is (K4): the photo drawn over it is that canvas's size, in the photo's shape.",
  },
  {
    // Most: a side `grown` px longer or shorter, which moves what is on it by up to that, and
    // a pixel for where the photo is (½ of the odd pixel of what the ratio adds, ½ of the
    // size's own rounding). Seen: 0.998 of 1 px, of a file the size it was.
    id: "K-ratio", commit: "C4", witness: "edge/4032x3024/1x1",
    applies: ({ ratio }) => !!ratio,
    explains: (delta, { ratio, grown }) => (delta.kind === "size"
      ? (!delta.saved || exactRatio(delta.saved, ratio)) && within(delta, grown)
      : delta.kind === "number" && within(delta, grown + 1)),
    most: ({ grown }) => grown + 1,
    why: "A ratio's canvas is exactly the ratio, of the photo's whole pixels: the side it pads a few pixels from the save before (10 for a panorama at 9:16), the ground filled as much bigger or smaller, the photo moved by about half that.",
  },
  {
    // The file can be the very size it was, and the photo still moved by more than a pixel.
    // Most: the roundings of MOST. Seen: 1.496 of 1.5 px.
    id: "K-ratio-margins", commit: "T2", witness: "edge/ratio-margins",
    applies: ({ ratio, margins, camera }) => !!ratio && margins && !camera,
    most: MOST["K-ratio-margins"],
    why: "A ratio around margins: the near margin is on whole pixels first, and half of what the ratio adds, in whole pixels, comes on top of it.",
  },
  {
    // As K4-blur: no threshold, the canvas's size and the part of the photo are deltas of
    // other rows (K-ratio's, K2's).
    id: "K-ratio-blur", commit: "T2", witness: "edge/strip/9x16-blur",
    applies: ({ ratio, blurred }) => !!ratio && blurred,
    explains: (delta) => delta.kind === "number" && delta.covers,
    why: "The photo blurred behind a ratio's margins covers a canvas as much bigger or smaller as the file is (K-ratio): drawn over it, a strip of a panorama is some 260 times as wide as that.",
  },
  {
    id: "K-quality", commit: "C5", witness: "layers/text-plain",
    applies: () => true,
    explains: (delta) => delta.kind === "quality" && delta.quality === 92,
    why: "The main process is told the quality it encodes a canvas's save at (saveImage's fourth argument, Overwrite's edit): the document's, 92, what it encoded at before.",
  },
  {
    id: "K-webp", commit: "C5", witness: "layers/text-webp",
    applies: ({ format, web, pixels }) => format === "webp" && !web && pixels <= MAIN_ENCODES_MAX_PIXELS,
    explains: (delta) => delta.kind === "webp",
    why: "A WebP is handed to the desktop's main process as a PNG, which it encodes once: not the page's WebP encoded again.",
  },
  {
    id: "K5", commit: "C7", witness: "agent/overlap",
    applies: ({ agent }) => agent,
    explains: (delta) => delta.kind === "order",
    why: "edit_asset's layers in a margin are drawn over every layer on the photo, whichever came first: the save is the frozen one of the recipe with its layers in that order.",
  },
  {
    // An agent's crop. The editor's tool holds its own inside the photo; a random edit's box
    // need not be (editOperations leaves crop-fits out), and is drawn the same.
    id: "K6", commit: "C7", witness: "agent/overflow-bare",
    applies: ({ uncut }) => uncut,
    explains: (delta, { asked }) => delta.kind === "overflow" && delta.route === "canvas" && delta.size.w === asked.w && delta.size.h === asked.h,
    why: "A crop out past the photo is drawn on a canvas at the size asked for, what no photo covers empty, where the main process cut it short.",
  },
  {
    id: "K7", commit: "C7", witness: "agent/half-turn",
    applies: ({ agent }) => agent,
    explains: (delta) => delta.kind === "refused" && /^quarter_turns must be a whole number/.test(delta.error),
    why: "Half a quarter turn is refused: a document has no word for it, and the save before drew the photo askew.",
  },
  {
    id: "K8", commit: "C6", witness: "layers/off-board-attached",
    applies: ({ offBoard }) => offBoard > 0,
    explains: (delta) => delta.kind === "off-board",
    why: "What the user moved wholly off the artboard is not drawn, nor keeps the save from the main process: the save is the frozen one of the document without it.",
  },
  {
    // Most: as large as it can be under the limit (canvasLimit.fitFactor), to the pixel its
    // sides are rounded to and the thousandth a try takes off (saveDocument's `fitted`).
    id: "K-limit", commit: "C5", witness: "edge/past-the-limit",
    applies: () => true,
    explains: ({ kind, drawn }, { limit, size: { w, h } = {} }) => {
      if (kind !== "limit" || !fitsCanvas(drawn, limit)) return false;
      const by = Math.min(Math.sqrt(limit.area / (w * h)), limit.edge / Math.max(w, h));
      const near = (is, full) => is <= full * by + 1 && is >= full * by * 0.998 - 1;
      return near(drawn.w, w) && near(drawn.h, h);
    },
    why: "A save past the most pixels a canvas draws, where the one before came out empty, is drawn smaller: the same calls, at a scale.",
  },
  {
    // Its witness is a crop of fractions of a px, with nothing else: K3 (margins) and K4 (a
    // camera) would take what is theirs of the others.
    // No threshold: how far each number of the mask's transform moved is worked out of each
    // document (maskedBy), up to 0.743 px in the corpus.
    id: "K-depth-lattice", commit: "R4-C7", witness: "layers/depth-behind-fractional",
    applies: ({ depth }) => depth,
    explains: ({ masking: mask, d, at }, { maskedBy: by }) => mask && Math.abs(d - by[at]) < 1e-6,
    why: "What the depth hides is taken away where the plan draws the photo's pixels (image.source.matrix), on their lattice, not by the crop's corner (depthMatrixForOutput), which put it up to a px and a quarter off them (depthProjection.test.js): the mask's transform moves by as much, and is stretched as the lattice stretches the photo.",
  },
];

// The nearest a row's numbers came to its most, for what is written beside it.
function read({ id, most }, delta, features, { name }) {
  const [d, allowed] = [Math.abs(delta.d), most(features, delta)];
  if (!(READINGS.get(id)?.d / READINGS.get(id)?.most >= d / allowed)) READINGS.set(id, { d, most: allowed, at: name });
}

/** The deltas of an entry no row of `known` explains, as words; the rows that explained
 *  one on their witness go into `seen`. */
function unknownOf(entry, deltas, features, { known = KNOWN, seen = witnessed } = {}) {
  const rows = known.filter((row) => row.applies(features));
  const explains = (row, delta) => (row.explains
    ? row.explains(delta, features)
    : !!row.most && delta.kind === "number" && (row.of?.(delta) ?? true) && within(delta, row.most(features, delta)));
  const explaining = (delta) => {
    const row = rows.find((one) => explains(one, delta));
    if (row || delta.kind !== "number") return row ? [row] : [];
    const found = [];
    for (const shifting of rows.filter((one) => one.shifts)) {
      for (const by of shifting.shifts(features, delta.d)) {
        if (!by) continue;
        const rest = { ...delta, d: delta.d - by };
        if (within(rest, 0)) return [shifting];
        const other = rows.find((one) => one !== shifting && explains(one, rest));
        if (other && !found.length) found.push(shifting, other);
      }
    }
    return found;
  };
  const left = deltas.filter((delta) => {
    const found = explaining(delta);
    if (READINGS && delta.kind === "number" && found[0]?.most) read(found[0], delta, features, entry);
    for (const row of found) if (row.witness === entry.name) seen.add(row.id);
    return !found.length;
  });
  return left.length ? [`${entry.name}: ${left.slice(0, 3).map(({ text }) => text).join("; ")}`] : [];
}
const witnessed = new Set();

// Without its numbers, those in px in a font or a filter too, and without the quality
// (K-quality): what is called, on what, with which words.
const wordsOf = ({ log }) => log.map((call) => call.filter((value) => value?.quality === undefined).map((value) => {
  if (typeof value === "number") return 0;
  return typeof value === "string" && call[1] !== "fillText" && call[1] !== "strokeText" ? value.replace(/-?[\d.]+px/g, "px") : value;
}));

/**
 * The deltas of the document's save against the frozen one (deltasOf's), where the two are
 * drawn the same way. Two ways they are not are a delta each, for a row of its own: a crop
 * out past the photo that the main process cut short, drawn on a canvas at its size
 * ("overflow", K6); and a save past the canvas's limit, drawn smaller ("limit", K-limit),
 * which is the same calls but for their numbers.
 */
function deltasTo(planned, frozen, features) {
  const { width: w, height: h } = planned.saved ?? {};
  if (routeOf(frozen) === "sharp" && routeOf(planned) === "canvas" && features.uncut) {
    return [{ kind: "overflow", route: planned.saved.route, size: { w, h }, text: `drawn ${w}×${h} on a canvas` }];
  }
  const size = encodedSize(frozen);
  const was = size && { w: size.width, h: size.height };
  if (was && !fitsCanvas(was, features.limit)) {
    const others = differences(wordsOf(planned), wordsOf(frozen)).map((text) => ({ kind: "other", text }));
    return [{ kind: "limit", drawn: { w, h }, text: `drawn ${w}×${h} for ${was.w}×${was.h}` }, ...others];
  }
  return deltasOf(planned, frozen);
}

/** The frozen save and the document's of a corpus entry: the same calls, of a save that
 *  drew what it had to. The frozen one's hash is kept. */
async function holdEditor(entry) {
  const transition = transitionOf(entry);
  const layers = transition.layers(entry.doc);
  const mockup = cameraOf(transition.layoutOf(entry.doc));
  const frozen = await recorded(entry, editorSave(entry, transition));
  const planned = await recorded(entry, documentSave(entry, transition));
  const { reference, layers: drawn, extra } = await referenceOf(entry, transition, frozen);
  expectDrawn(frozen, { layers, mockup, throws: entry.throws, camera: entry.camera });
  expectDrawn(planned, { layers: drawn, mockup, throws: entry.throws, camera: entry.camera });
  const features = featuresOf(entry, transition, encodedSize(reference));
  const deltas = [...extra, ...deltasTo(planned, reference, features)];
  return { route: routeOf(frozen), hash: hashOf(frozen), unknown: unknownOf(entry, deltas, features), planned };
}

function checkKept(name, hash) {
  seen[name] = hash;
  if (UPDATE) return null;
  if (!(name in kept)) return `${name}: not in saveCorpus.calls.json`;
  return kept[name] === hash ? null : `${name}: the frozen save makes other calls`;
}

/**
 * What of an agent's recipe the document's save does otherwise than the frozen one, which
 * no row explains (unknownOf). Three things are its own, each a delta for its row: it
 * refuses half a quarter turn ("refused", K7); it draws a crop out past the photo on a
 * canvas, at its size ("overflow", K6), not a call of the frozen one's the same; and what
 * is in a margin over what is on the photo ("order", K5), where its reference is the
 * frozen save of the recipe with the layers in that order.
 */
async function agentDeltas({ name, s1, recipe, payload, entry, frozen, planned, legacy, measure }) {
  if (planned.error && !frozen.error) {
    return unknownOf(entry, [{ kind: "refused", error: planned.error, text: `error: ${planned.error}` }], { agent: true });
  }
  const stickers = new Map((recipe.layers ?? []).filter(({ type }) => type === "sticker").map(({ path }) => [path, { naturalWidth: 900, naturalHeight: 600 }]));
  const { doc, transition } = recipeDocument(recipe, { s1, source: { assetId: "agent", path: payload.imagePath }, measure, stickers });
  const features = featuresOf({ ...entry, doc }, transition, encodedSize(frozen));
  // The layers, as the document draws them: on the photo (but its wash), then on the artboard.
  const photo = photoNodeOf(doc);
  const ids = [...photo.children, ...boardOf(doc).children.filter((node) => node !== photo)]
    .map(({ id }) => id).filter((id) => id !== "scrim");
  const order = ids.map((id) => Number(id.replace("layer-", "")));
  let reference = frozen;
  const extra = [];
  if (order.some((at, i) => at !== i)) {
    const inOrder = { ...payload, layers: order.map((at) => recipe.layers[at]) };
    reference = await recorded(entry, legacy(legacySaveEditedImage, inOrder));
    extra.push({ kind: "order", order, text: `${name}: drawn in the order ${order.join(", ")}` });
  }
  if (routeOf(reference) === "sharp" && routeOf(planned) === "canvas" && features.uncut) expectDrawn(planned, { layers: [], mockup: null });
  return unknownOf(entry, [...extra, ...deltasTo(planned, reference, features)], features);
}

// ── The corpus ───────────────────────────────────────────────────────────────

const GROUPS = { ...corpusGroups(), ...marginGroups() };
const routes = {};

describe("the frozen save and the document's, over the corpus", () => {
  // As the editor could have them: the built app's run of the corpus loads them whole
  // (loadDocument), which takes nothing less.
  it("are of documents the editor could have", () => {
    const unsound = Object.values(GROUPS).flatMap((make) => make())
      .map(({ name, doc }) => [name, validateDoc(doc)])
      .filter(([, problems]) => problems.length);
    expect(unsound).toEqual([]);
  });

  for (const [group, make] of Object.entries(GROUPS)) {
    it(`make the same calls, and so does the document's save: ${group}`, async () => {
      const drifted = [];
      const unknown = [];
      for (const entry of make()) {
        const { route, hash, unknown: found } = await holdEditor(entry);
        routes[entry.name] = route;
        const wrong = checkKept(entry.name, hash);
        if (wrong) drifted.push(wrong);
        unknown.push(...found);
      }
      expect(drifted).toEqual([]);
      expect(unknown).toEqual([]);
    });
  }

  // edit_asset's: the frozen save of what its handler gave saveEditedImage before R2's C7
  // (legacyEditArgs), and the document's (agent/editRecipe.js).
  it("make the same calls, and so does the document's save: the agent's recipes", async () => {
    const drifted = [];
    const unknown = [];
    const { measure } = corpusEnv();
    for (const { name, s1, recipe } of agentEntries()) {
      const payload = { imagePath: "/photos/agent.jpg", savePath: "/out/agent.png", ...recipe };
      const entry = { name, s1, source: "file", format: "png", agent: true };
      const loadImage = (r) => async (path) => Object.assign(r.picture(path, 900, 600), { src: path });
      const legacy = (save, given = payload) => async (r) => save(await legacyEditArgs(given, r.picture("photo", s1.w, s1.h), { loadImage: loadImage(r) }));
      const frozen = await recorded(entry, legacy(legacySaveEditedImage));
      const planned = await recorded(entry, (r) => saveRecipe(
        { pixelPath: payload.imagePath, originPath: payload.imagePath, assetId: "agent", savePath: payload.savePath, ...recipe },
        { picture: r.picture("photo", s1.w, s1.h), loadImage: loadImage(r), measure },
      ));
      const layers = (await legacyEditArgs(payload, { width: s1.w, height: s1.h }, { loadImage: async (path) => ({ src: path, naturalWidth: 900, naturalHeight: 600 }) })).layers;
      expectDrawn(frozen, { layers, mockup: null });
      routes[name] = routeOf(frozen);
      const wrong = checkKept(name, hashOf(frozen));
      if (wrong) drifted.push(wrong);
      unknown.push(...await agentDeltas({ name, s1, recipe, payload, entry, frozen, planned, legacy, measure }));
    }
    expect(drifted).toEqual([]);
    expect(unknown).toEqual([]);
  });

  // M2 of R2's plan: three documents the calls were first held on, each drawing what is
  // in it (expectDrawn holds every entry to that; these name what it is).
  it("draw a text, a template's logo, and a camera stacked with a sticker", async () => {
    const named = (group, name) => GROUPS[group]().find((entry) => entry.name === name);
    const drawn = async (entry) => {
      const { log } = await recorded(entry, documentSave(entry, transitionOf(entry)));
      return {
        pictures: [...new Set(log.filter(([, call]) => call === "drawImage").map(([, , picture]) => picture).filter((name) => !isCanvas(name)))].sort(),
        texts: log.filter(([, call]) => call === "fillText").map(([, , text]) => text),
      };
    };
    expect(await drawn(named("layers/photo", "layers/text-plain"))).toEqual({ pictures: ["photo"], texts: ["Afterframe"] });
    expect(await drawn(named("frames/bar-id", "frame/bar-id/3x2"))).toEqual({
      pictures: ["data:logo,canon:wordmark:#cc0011", "photo"],
      texts: ["Canon EOS R5", "RF50mm F1.2 L USM"],
    });
    const stacked = await drawn(named("layers/frame", "layers/camera-stack-sticker"));
    expect(stacked.pictures).toEqual(["/r2-corpus/stickers/cat.png", "camera", "photo"]);
    expect(stacked.texts.length).toBeGreaterThan(0);
  });

  // Two ways of today's save no test held before R2: a file the main process cannot read,
  // saved on a canvas instead, and a text on a smaller picture of the photo, saved at that
  // picture's size (useEditorImage).
  it("save on a canvas where the main process fails, and a smaller picture at its size", async () => {
    const named = (group, name) => GROUPS[group]().find((entry) => entry.name === name);
    const fails = await holdEditor(named("sources/read", "source/sharp-fails"));
    expect(fails.route).toBe("canvas");
    expect(fails.planned.log.filter(([what]) => what === "console.error").map(([, text]) => text))
      .toEqual(["[saveImage] Native sharp save failed, falling back to canvas:"]);
    expect(fails.planned.saved).toMatchObject({ route: "canvas", width: 840, height: 640 });
    const small = await holdEditor(named("sources/read", "source/downsampled-text"));
    expect(small.unknown).toEqual([]);
    expect(small.planned.saved).toMatchObject({ route: "canvas", width: 462, height: 352 });
  });

  // K-depth-lattice explains how far the depth's mask moved from the frozen save; where the
  // document's save puts it is held here, to the digit: the plan's own matrix for it
  // (masks.depth.matrix) after the field placed on the photo (depthPlacement), on every call
  // that draws the mask.
  it("draw the depth's mask where the plan has it, to the digit", async () => {
    let checked = 0;
    for (const entry of corpusGroups()["layers/depth"]()) {
      const transition = transitionOf(entry);
      const planned = await recorded(entry, documentSave(entry, transition));
      const { sid } = photoNodeOf(entry.doc).source;
      const image = imageOf(planDocument(entry.doc, transition.layoutOf(entry.doc), { kind: "export" }, { sources: { [sid]: entry.s1 } }));
      const masks = planned.log.filter(([, key], i) => key === "setTransform" && masking(planned.log, i));
      if (!image.masks?.depth) {
        expect(masks, entry.name).toEqual([]);
        continue;
      }
      const want = affine.toCanvas(affine.mul(image.masks.depth.matrix, depthPlacement(FIELD, image.s1)));
      expect(masks.length, entry.name).toBeGreaterThan(0);
      for (const [, , ...m] of masks) m.forEach((v, j) => expect(Math.abs(v - want[j]), `${entry.name} ${j}`).toBeLessThan(1e-9));
      checked += 1;
    }
    expect(checked).toBe(5);
  });

  // K3-text's (R5's C4b, audit R5H-8): a text's picture, through its glow's and shadow's
  // passes, is one; a photo's or a sticker's, or a canvas any of them was drawn on, is not.
  it("tell a text's picture from any other drawn", () => {
    const log = [
      ["c0.ctx", "fillText", "Words", 0, 10],
      ["c1.ctx", "drawImage", "c0", 0, 0],
      ["c2.ctx", "drawImage", "c1", 0, 0],
      ["c3.ctx", "drawImage", "sticker.png", 0, 0],
      ["c4.ctx", "drawImage", "c0", 0, 0],
      ["c4.ctx", "drawImage", "c3", 0, 0],
      ["c5.ctx", "drawImage", "photo", 0, 0],
      ["c5.ctx", "drawImage", "c2", 12, 7],
      ["c5.ctx", "drawImage", "c3", 30, 40],
      ["c5.ctx", "drawImage", "c4", 30, 40],
      ["c6.ctx", "drawImage", "c5", 0, 0],
    ];
    expect([7, 8, 9, 10].map((at) => textPicture(log, at))).toEqual([true, false, false, false]);
  });

  it("let through what a known row explains, on its witness, and nothing else", () => {
    const row = { id: "k", commit: "C0", witness: "a", applies: ({ name }) => name !== "c", explains: (delta) => delta.kind === "size", why: "" };
    const seen = new Set();
    const size = { kind: "size", d: 1, text: "size: 2 for 1" };
    const call = { kind: "other", text: "call 3: 1 for 2" };
    const of = (name, deltas) => unknownOf({ name }, deltas, { name }, { known: [row], seen });
    expect(of("b", [size])).toEqual([]);
    expect(seen.has("k")).toBe(false);
    expect(of("a", [size])).toEqual([]);
    expect(seen.has("k")).toBe(true);
    expect(of("a", [size, call])).toEqual(["a: call 3: 1 for 2"]);
    expect(of("c", [size])).toEqual(["c: size: 2 for 1"]);
    expect(of("c", [])).toEqual([]);
    // A row's whole pixels, and another's difference on top of them.
    const moved = { id: "m", witness: "d", applies: () => true, explains: (delta) => delta.d === 3, shifts: () => [3, -3] };
    const near = { id: "n", witness: "x", applies: () => true, explains: (delta) => Math.abs(delta.d) <= 0.5 };
    const by = (d) => unknownOf({ name: "d" }, [{ kind: "number", d, text: `${d}` }], {}, { known: [moved, near], seen });
    expect(by(3.4)).toEqual([]);
    expect(seen.has("m")).toBe(true);
    expect(by(-2.6)).toEqual([]);
    expect(by(3.6)).toEqual(["d: 3.6"]);
    expect(by(4)).toEqual(["d: 4"]);
  });

  it("show a difference on the witness of every known row", () => {
    expect(KNOWN.filter(({ id }) => !witnessed.has(id)).map(({ id }) => id)).toEqual([]);
  });

  it("keep every hash there is, and no other", () => {
    if (UPDATE) return;
    expect(Object.keys(kept).filter((name) => !(name in seen))).toEqual([]);
  });

  // Each way a save goes is in it, and so are the ways it goes for the depth and a LUT.
  it("go every way a save goes", () => {
    const count = (route) => Object.values(routes).filter((one) => one === route).length;
    expect(count("sharp")).toBeGreaterThan(50);
    expect(count("canvas")).toBeGreaterThan(150);
    expect(count("original")).toBe(1);
    expect(routes["source/sharp-fails"]).toBe("canvas");
    expect(routes["source/changed-bare"]).toBe("canvas");
    expect(routes["source/web-bare"]).toBe("canvas");
    expect(routes["source/downsampled-bare"]).toBe("sharp");
    expect(routes["overwrite/bare"]).toBe("sharp");
  });
});

// Long edits made at random, saved at steps along the way: not kept, as how many there
// are is the run's (R2_PARITY_RUNS).
async function holdEdit(run) {
  const { history, env: given, photo } = runEdit(run, newReport());
  const made = { blobs: history.blobs, env: given };
  // The frozen save has no export size, which U2's artboard section sets: each is compared at
  // the photo's own size, all else as it is. renderPlan.test.js and saveDocument.test.js have the size.
  const ownSize = (doc) => (isNativeScale(boardOf(doc).export.scale) ? doc : patchBoard(doc, { export: { ...boardOf(doc).export, scale: { mode: "native" } } }));
  const docs = history.steps.filter((_, i, all) => i % 16 === 15 || i === all.length - 1).map(({ doc }) => ownSize(doc));
  expect(docs.length).toBeGreaterThan(0);
  for (const [i, doc] of docs.entries()) {
    const entry = { name: `random/${run}/${i}`, doc, s1: photo.s1, source: "file", format: "png", overwrite: null };
    const transition = transitionOf(entry, made);
    const frozen = await recorded(entry, editorSave(entry, transition));
    const planned = await recorded(entry, documentSave(entry, transition, made));
    // What is held to, which where something is off the artboard is not the frozen save
    // itself: that one leaves out what is too far off to be seen.
    const { reference, layers, extra } = await referenceOf(entry, transition, frozen, made);
    const mockup = cameraOf(transition.layoutOf(doc));
    for (const save of [reference, planned]) expectDrawn(save, { layers, mockup });
    // What a known row explains, but on no witness: what a random edit shows is not seen.
    const features = featuresOf(entry, transition, encodedSize(reference));
    expect(unknownOf(entry, [...extra, ...deltasTo(planned, reference, features)], features, { seen: new Set() })).toEqual([]);
  }
}

// The edits that differed in a way no row explained when a run was longer than the default
// (docs/edit-document.md, T2), by what it was. What each comes to is a row's now, seen on a
// document of its own in the corpus, or a fix with a test of its own; a change to the edits
// (editOperations) makes others of the same numbers.
const FAILED = {
  "the turn's last digits (affine.turnOf)": [59, 129],
  "K1 to the digit, alone and with K3 or K-ratio-margins on top of it": [181, 185, 205],
  "K-ratio-margins": [52, 156, 179, 198],
  "K-ratio-blur": [65, 73, 148, 191],
  "K-limit": [225, 482],
  "K4-fill": [125, 174],
  "K4-placed": [909],
  "K6, not an agent's": [66],
  "the test's own (a logo of two shapes at one path, one with no path, a text left out far off)": [480, 513, 629, 915],
};
describe("the frozen save and the document's, over long random edits", () => {
  for (const [why, runs] of Object.entries(FAILED)) {
    it.each(runs.filter((run) => run > RUNS))(`make the same calls, where they did not: ${why}, edit %i`, holdEdit);
  }
  for (let run = 1; run <= RUNS; run += 1) {
    it(`make the same calls: edit ${run}`, () => holdEdit(run));
  }
});
