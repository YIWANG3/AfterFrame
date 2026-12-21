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
// saves n long random edits more.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "./testing/recordingContext";

const io = vi.hoisted(() => ({ log: null, entry: null, camera: null, nameOf: null, qualities: null }));
vi.mock("../../../api", () => ({
  default: {
    has: (name) => !(io.entry.source === "web" && name === "processAndSave"),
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
const { legacyEditArgs, legacyEditorArgs, legacySaveArgs, legacySaveEditedImage } = await import("./testing/legacySave");
const { agentEntries, corpusEnv, corpusGroups, marginGroups } = await import("./testing/saveCorpus");
const { createTransition } = await import("../doc/transition");
const { validateDoc } = await import("../../../../shared/editDocument.mjs");
const { canvasMockupAsset } = await import("../imageMath");
const { cameraOf } = await import("../doc/layout");
const { applyTextCase, isStickerLayer } = await import("../textState");
const { isTextLayer } = await import("../layerStack");
const { runEdit, newReport } = await import("../doc/testing/editOperations");
const { imageOf, planDocument } = await import("./renderPlan");
const { contentRect } = await import("./renderContent");
const { MAIN_ENCODES_MAX_PIXELS } = await import("./encodeOutput");
const { boardOf, patchBoard } = await import("../doc/commands");
const { isNativeScale } = await import("../doc/layout");
const { affine, geometryFromLegacy, makeFrames, rasterize, sharpLattice } = await import("../../../../shared/editGeometry.mjs");
const { depthPlacement } = await import("./depthProjection");
const { recipeDocument, saveRecipe } = await import("../../../agent/editRecipe");

const CALLS = new URL("./testing/saveCorpus.calls.json", import.meta.url);
const UPDATE = env.R2_PARITY_UPDATE === "1";
const RUNS = Number(env.R2_PARITY_RUNS) || 1;
const kept = UPDATE ? {} : JSON.parse(readFileSync(CALLS, "utf8"));
const seen = {};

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
});

// ── One save, on canvases of its own ─────────────────────────────────────────

const PATHS = { savePath: "/out/saved.png", sourcePath: "/photos/photo.jpg", saveBasePath: "/photos/photo.jpg", sourceVersion: "as loaded" };
const pathsOf = (entry) => ({ ...PATHS, savePath: entry.overwrite ? PATHS.saveBasePath : `/out/saved.${entry.format}` });

// What the editor has of the photo, as pictures of this recorder's.
function photoOf(r, entry, layers) {
  const sourceImage = r.picture("photo", entry.s1.w, entry.s1.h);
  if (entry.source === "downsampled") sourceImage.downsampled = true;
  const stickerImageCache = new Map(layers.filter(isStickerLayer).map((layer) => [layer.stickerPath, r.picture(layer.stickerPath, layer.naturalWidth, layer.naturalHeight)]));
  let depthField = null;
  if (entry.depth) {
    const canvas = r.document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 32;
    depthField = { canvas, fw: 48, fh: 32 };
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
function documentSave(entry, transition, blobs = entry.blobs) {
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
      measure: corpusEnv(entry.exif).measure,
    };
    const overwrite = held && { id: held.id, restore: held.restore, tooLargeLabel: held.label };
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
  const without = { ...entry, doc: deleteNodes(entry.doc, offBoard) };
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
  const pictures = new Set(run.log.filter(([, call]) => call === "drawImage").map(([, , picture]) => picture).filter((name) => !isCanvas(name)));
  const camera = canvasMockupAsset({ mockup }) && picture === "loaded" ? ["camera"] : [];
  expect([...pictures].sort()).toEqual([...new Set(["photo", ...camera, ...layers.filter(isStickerLayer).map((l) => l.stickerPath)])].sort());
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

/**
 * Each way the document's save differs from the frozen one, [] for none: a `delta` each,
 * { kind, text, … }, for KNOWN's rows to explain one by one. Where both make the same calls
 * of the same canvases with the same words, a number of a call ("number") or a canvas's
 * size ("size") is a delta of its own, `d` the document's less the frozen one's, `masking`
 * whether the call draws the depth's mask (masking, above); the main
 * process given the plan's whole pixels besides ("lattice"), or the quality it is to encode
 * at ("quality"); a WebP handed to it as a PNG ("webp"); anything else ("other") no row
 * explains. What the user moved off the artboard is referenceOf's ("off-board").
 */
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
        const { lattice, ...rest } = args;
        const restCall = call[1] === "processAndSave" ? [...call.slice(0, 2), rest] : [...call.slice(0, 3), { ...call[3], transform: rest }];
        if (differences(restCall, was, { eps: 1e-6 }).length) other(text);
        else if (lattice && !given?.lattice) deltas.push({ kind: "lattice", lattice, transform: rest, text });
        continue;
      }
      for (let k = 2; k < call.length; k += 1) {
        if (typeof call[k] === "number" && typeof was[k] === "number") {
          if (!differences(call[k], was[k], { eps: 1e-6 }).length) continue;
          const size = (call[1] === "width" || call[1] === "height") && k === 2;
          const wholeText = call[1] === "drawImage" && [planned.log, frozen.log].every((log) => textPicture(log, i) && onWholePixels(log, i));
          deltas.push({ kind: size ? "size" : "number", call: call[1], d: call[k] - was[k], masking: masking(planned.log, i), wholeText, text });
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
    const size = route === "canvas" ? encodedSize(frozen) : { width: null, height: null };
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

/** What the rows ask of an entry's edit: its plan's photo and output, and the save before
 *  it's cut of the photo and the size it encoded (`before`, encodedSize's; none where the
 *  main process saved it). */
function featuresOf(entry, transition, before) {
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
  const angle = makeFrames(image.geometry, { s1: entry.s1 }).angle !== 0;
  return {
    s1: entry.s1,
    offBoard: offBoardOf(transition, entry.doc).length,
    format: entry.format,
    web: entry.source === "web",
    pixels: plan.size ? plan.size.w * plan.size.h : 0,
    downsampled,
    angle,
    camera: plan.ops.some(({ op }) => op === "camera"),
    blurred: boardOf(entry.doc).fill?.mode === "blur",
    margins: Object.values(layout.pad).some((side) => side > 0),
    // A depth field, with which what is behind the subject is masked.
    depth: !!entry.depth,
    ratio: ratioOf(boardOf(entry.doc).size.aspect),
    // How much the output grew or shrank, on the side it did most.
    grown: plan.size && before ? Math.max(Math.abs(plan.size.w - before.width), Math.abs(plan.size.h - before.height)) : 0,
    // How far the cut was moved back inside the photo, where it was cut past its edge.
    movedBack: !angle && cut && cut.width === was.width && cut.height === was.height ? Math.max(Math.abs(cut.x - was.x), Math.abs(cut.y - was.y)) : 0,
    // edit_asset's recipe; a cut of it the main process cannot make (out past the photo),
    // and the size it is then drawn at.
    agent: !!entry.agent,
    uncut: image.source.lattice === null,
    asked: rasterize(makeFrames(image.geometry, { s1: entry.s1 }), 1).size,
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
const exactRatio = ({ w, h }, { a, b }) => w === Math.round((h * a) / b) || h === Math.round((w * b) / a);

// What saveDocument is meant to do otherwise than the save before it, a row a commit adds
// (R2's plan, 17.2): { id, commit, witness, applies(features), explains(delta, features),
// shift?(features), why }. Each delta of an entry has to be explained by a row that
// applies to it, or be a row's `shift` (whole pixels, up to that many) and what another
// row explains of the rest.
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
    // A long random edit also makes a box further out than rounding does (the crop not
    // held inside the photo): it is moved back as far, as the preview shows it.
    id: "K2", commit: "C4", witness: "edge/odd-right/text",
    applies: ({ movedBack }) => movedBack > 0,
    explains: (delta, { movedBack }) => delta.kind === "number" && Math.abs(delta.d - Math.round(delta.d)) < 1e-6 && within(delta, movedBack),
    // Whole pixels the photo is moved by, which another row's difference may come on top of.
    shift: ({ movedBack }) => movedBack,
    why: "A box on a half pixel against the right or bottom edge is cut a pixel back inside, whole, where the canvas left its last column empty.",
  },
  {
    id: "K3", commit: "C4", witness: "edge/4032x3024/pad",
    applies: ({ margins, camera }) => margins && !camera,
    explains: (delta) => delta.kind === "number" && within(delta, 0.5),
    why: "The photo is on whole pixels in its margins: up to half a pixel from where it was.",
  },
  {
    // R5's C1 (ba651b6f, the owner's choice (a), widened K3 so); from C4b a row of its own,
    // of a text's picture only, and seen on the fixed corpus (audit R5H-8). A text's picture
    // goes on the whole pixel nearest its place (layerRaster.js): where its place moved with
    // the photo by a part of a pixel (K3), the two saves may round it to pixels next to each
    // other. Its witness has a text whose place does: 0.78 px.
    id: "K3-text", commit: "R5-C1", witness: "edge/4032x3024/pad-text",
    applies: ({ margins, camera }) => margins && !camera,
    explains: (delta) => delta.kind === "number" && delta.wholeText && within(delta, 1),
    why: "A text on the photo moved so (K3) is put on the whole pixel nearest its place (R5's C1): up to a pixel from where it was.",
  },
  {
    // R2's plan says up to a pixel; it is up to 1.15 in the corpus (layers/text-straight):
    // the save before turned about the centre of its rounded box, a pixel off the point
    // libvips turns the file about where both of their roundings go the same way.
    id: "K1", commit: "C4", witness: "edge/5472x3648/straight-7-text",
    applies: ({ angle }) => angle,
    explains: (delta) => delta.kind === "number" && within(delta, 1.5),
    why: "A straightened photo is turned about the point sharp samples the same pixels about (sharpLattice's centreS2).",
  },
  {
    id: "K4", commit: "C4", witness: "edge/3000x4500/camera-screen-stack",
    applies: ({ camera }) => camera,
    explains: (delta) => (delta.kind === "number" || delta.kind === "size") && within(delta, 2),
    why: "Around a camera the file is latticeOf's: up to 2 px each way from the save before, the photo moved with it.",
  },
  {
    // Seen once the saves with margins of composeArtboard.test.js were in the corpus (C10).
    id: "K4-blur", commit: "C4", witness: "margins/blur/plain/stack/big",
    applies: ({ camera, blurred }) => camera && blurred,
    explains: (delta) => delta.kind === "number" && delta.call === "drawImage" && within(delta, 3),
    why: "Around a camera the photo blurred behind it is worked on a canvas a blur's reach wider each way (drawBlurredCover); where that reach is a whole number of pixels, the last bit of K4's short edge takes it a pixel further: the photo drawn over it up to 3 px bigger, the file as K4 has it.",
  },
  {
    id: "K-ratio", commit: "C4", witness: "edge/4032x3024/1x1",
    applies: ({ ratio }) => !!ratio,
    explains: (delta, { ratio, grown }) => (delta.kind === "size"
      ? (!delta.saved || exactRatio(delta.saved, ratio)) && within(delta, grown)
      : delta.kind === "number" && within(delta, grown + 1)),
    why: "A ratio's canvas is exactly the ratio, of the photo's whole pixels: the side it pads a few pixels from the save before (10 for a panorama at 9:16), the ground filled as much bigger or smaller, the photo moved by about half that.",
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
    id: "K6", commit: "C7", witness: "agent/overflow-bare",
    applies: ({ agent, uncut }) => agent && uncut,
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
    // Its witness is a crop of fractions of a px, with nothing else: K3 (margins), K1
    // (straightened) and K4 (a camera) would take what is theirs of the others.
    id: "K-depth-lattice", commit: "R4-C7", witness: "layers/depth-behind-fractional",
    applies: ({ depth }) => depth,
    explains: (delta) => delta.kind === "number" && delta.masking && within(delta, DEPTH_OFF_MOST),
    why: "What the depth hides is taken away where the plan draws the photo's pixels (image.source.matrix), on their lattice, not by the crop's corner (depthMatrixForOutput), which put it up to a px and a quarter off them (depthProjection.test.js): the mask's transform moves by as much, and is stretched as the lattice stretches the photo.",
  },
];
// How far a number of the depth mask's transform moved over the corpus, rounded up to a
// tenth: 0.743, its translation on layers/depth-behind-fractional-margins (R4's C7). At the
// corners of the photo's box the depth was up to 1.159 px off (depthProjection.test.js),
// straightened, where the turn of a part of a px over the photo's size adds to it.
const DEPTH_OFF_MOST = 0.8;

/** The deltas of an entry no row of `known` explains, as words; the rows that explained
 *  one on their witness go into `seen`. */
function unknownOf(entry, deltas, features, { known = KNOWN, seen = witnessed } = {}) {
  const rows = known.filter((row) => row.applies(features));
  const explaining = (delta) => {
    const row = rows.find((one) => one.explains(delta, features));
    if (row || delta.kind !== "number") return row ? [row] : [];
    for (const shifting of rows.filter((one) => one.shift)) {
      const most = shifting.shift(features);
      const by = Math.max(-most, Math.min(most, Math.round(delta.d)));
      const rest = by && rows.find((one) => one !== shifting && one.explains({ ...delta, d: delta.d - by }, features));
      if (rest) return [shifting, rest];
    }
    return [];
  };
  const left = deltas.filter((delta) => {
    const found = explaining(delta);
    for (const row of found) if (row.witness === entry.name) seen.add(row.id);
    return !found.length;
  });
  return left.length ? [`${entry.name}: ${left.slice(0, 3).map(({ text }) => text).join("; ")}`] : [];
}
const witnessed = new Set();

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
  const deltas = [...extra, ...deltasOf(planned, reference)];
  const features = featuresOf(entry, transition, encodedSize(reference));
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
  if (routeOf(reference) === "sharp" && routeOf(planned) === "canvas" && features.uncut) {
    expectDrawn(planned, { layers: [], mockup: null });
    const { width: w, height: h } = planned.saved;
    return unknownOf(entry, [...extra, { kind: "overflow", route: planned.saved.route, size: { w, h }, text: `${name}: drawn ${w}×${h} on a canvas` }], features);
  }
  return unknownOf(entry, [...extra, ...deltasOf(planned, reference)], features);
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

  // K-depth-lattice explains how far the depth's mask moved from the frozen save, up to
  // DEPTH_OFF_MOST either way; where the document's save puts it is held here, to the digit:
  // the plan's own matrix for it (masks.depth.matrix) after the field placed on the photo
  // (depthPlacement), on every call that draws the mask. 48 × 32: photoOf's field.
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
      const want = affine.toCanvas(affine.mul(image.masks.depth.matrix, depthPlacement({ fw: 48, fh: 32 }, image.s1)));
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
    const moved = { id: "m", witness: "d", applies: () => true, explains: (delta) => delta.d === 3, shift: () => 3 };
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
describe("the frozen save and the document's, over long random edits", () => {
  for (let run = 1; run <= RUNS; run += 1) {
    it(`make the same calls: edit ${run}`, async () => {
      const { history, env: given, photo } = runEdit(run, newReport());
      // The frozen save has no export size, which U2's artboard section sets: each is compared at
      // the photo's own size, all else as it is. renderPlan.test.js and saveDocument.test.js have the size.
      const ownSize = (doc) => (isNativeScale(boardOf(doc).export.scale) ? doc : patchBoard(doc, { export: { ...boardOf(doc).export, scale: { mode: "native" } } }));
      const docs = history.steps.filter((_, i, all) => i % 16 === 15 || i === all.length - 1).map(({ doc }) => ownSize(doc));
      expect(docs.length).toBeGreaterThan(0);
      for (const [i, doc] of docs.entries()) {
        const entry = { name: `random/${run}/${i}`, doc, s1: photo.s1, source: "file", format: "png", overwrite: null };
        const transition = transitionOf(entry, { blobs: history.blobs, env: given });
        const layers = transition.layers(doc);
        const frozen = await recorded(entry, editorSave(entry, transition));
        const planned = await recorded(entry, documentSave(entry, transition, history.blobs));
        const { reference, extra } = await referenceOf(entry, transition, frozen, { blobs: history.blobs, env: given });
        expectDrawn(frozen, { layers, mockup: cameraOf(transition.layoutOf(doc)) });
        // What a known row explains, but on no witness: what a random edit shows is not seen.
        const features = featuresOf(entry, transition, encodedSize(reference));
        expect(unknownOf(entry, [...extra, ...deltasOf(planned, reference)], features, { seen: new Set() })).toEqual([]);
      }
    });
  }
});
