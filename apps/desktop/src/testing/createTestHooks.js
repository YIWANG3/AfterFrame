// The object the product's code asks what a test turned on, and tells what a test counts
// (testHooks.js). Loaded with the flag only, with the test api (testApi.js), or by a unit
// test. A method here is the product's side, or the test api's; which is said of each.

import { RESOURCE_KINDS } from "../components/editor/doc/frameResources";

/** The most composes a trace of the layer canvas keeps: one past it and the trace says it
 *  was cut short, and keeps no more. */
export const LAYER_TRACE_MOST = 512;

/** What the test api encodes a canvas for (`by`): no save, and none of what is counted. */
export const TEST_ENCODE = "test-api";

const NO_ENCODE = Object.freeze({ count: 0, path: null, format: null });
const NO_DRAWS = Object.freeze({ draws: 0, lastDrawMs: null, windowDraws: 0, lastWindowMs: null });

const isArea = (area) => Number.isInteger(area) && area > 0;

export function createTestHooks() {
  // ── What a test turns on ──────────────────────────────────────────────────
  let nextArea = null; // the canvas limit of the next save, px
  let layerArea = null; // the limit of a layer's picture, px, until set back
  let failDecode = false;
  let depthEngine = false;
  let blockDecode = false;
  let nextSaveLog = null;
  const holds = {}; // a frame resource's kind → ms | "fail" | "wait"
  const waiting = {}; // a kind → what lets go of those that wait

  // ── What a test counts ────────────────────────────────────────────────────
  const workerReads = new Map(); // who asked → how many
  const encodes = new Map(); // who asked → { count, path, format }
  let encoded = NO_ENCODE; // of all of them
  let frameThumbs = 0;
  let layerThumbs = 0;
  let planDraws = NO_DRAWS;
  let splitExport = null;
  let layerTrace = null; // { canvas, composes, cut }

  return {
    // The area a save takes for a canvas's limit (render/canvasLimit.js), so that a spec
    // need not make a photo of 268 million pixels: the next save's, once.
    setCanvasAreaLimit(area) {
      if (!isArea(area)) throw new RangeError(`setCanvasAreaLimit: ${area} is no number of pixels`);
      nextArea = area;
    },
    /** The product's (takeCanvasLimit): that area, once, or null. */
    takeCanvasArea() {
      const area = nextArea;
      nextArea = null;
      return area;
    },

    // The area a text's or a sticker's picture is held to (render/layerCut.js), until it is
    // set back with null, so that a spec need not make a target of 268 million pixels to
    // see a cut that does not fit.
    setLayerCanvasLimit(area) {
      if (area !== null && !isArea(area)) throw new RangeError(`setLayerCanvasLimit: ${area} is no number of pixels`);
      layerArea = area;
    },
    /** The product's (layerCanvasLimit): that area, or null. */
    layerCanvasArea: () => layerArea,

    // The next photo loaded is taken for one the full decode fails on, once, so that a spec
    // reaches the picture made smaller (state/loadPicture.js) without a photo Chromium
    // cannot decode (Electron 43 decodes 300 MP).
    failNextDecode() {
      failDecode = true;
    },
    /** The product's: whether this decode is the one that fails. */
    takeDecodeFailure() {
      const fails = failDecode;
      failDecode = false;
      return fails;
    },

    // A depth field of the test's own (loadTestDepth) stands in for the depth engine, so a
    // build without one (Windows, the macOS 12 builds) draws the depth it was given, as a
    // build with one does; until the editor closes (testApi.js, installEditor).
    setDepthEngine(on) {
      depthEngine = !!on;
    },
    /** The product's (saveDocument): this build's flags, or with the engine those of a build
     *  that has one. */
    capabilitiesFor: (capabilities) => (depthEngine && capabilities?.depth === false ? { ...capabilities, depth: true } : capabilities),

    // What a frame's resource of `kind` is asked for from now on comes `how` ms late, fails
    // ("fail"), or comes at the next call of this ("wait"); null, as it comes again
    // (state/useFrameResources.js).
    hold(kind, how) {
      if (!RESOURCE_KINDS.includes(kind)) throw new RangeError(`No such resource: ${kind}`);
      if (how !== null && how !== "fail" && how !== "wait" && !(Number.isFinite(how) && how >= 0)) throw new RangeError(`Hold ${kind} for ms, "fail", "wait" or null`);
      holds[kind] = how;
      waiting[kind]?.splice(0).forEach((come) => come());
    },
    /** The product's: a promise to wait for before a resource of `kind` is loaded, which
     *  rejects where it is to fail; null where nothing holds it. */
    heldBack(kind) {
      const how = holds[kind];
      if (how === "fail") return Promise.reject(new Error(`The test held ${kind} back`));
      if (how === "wait") return new Promise((resolve) => { (waiting[kind] ??= []).push(resolve); });
      return how ? new Promise((resolve) => { setTimeout(resolve, how); }) : null;
    },

    // Split's first block of a tight crop decoded off the main thread, whatever the platform
    // (EditorOverlay's splitBlockDecoder).
    setSplitBlockDecode(on) {
      blockDecode = !!on;
    },
    /** The product's. */
    splitBlockDecode: () => blockDecode,

    // Each step of the next save goes to `log` (null: of none), so a save that hangs says
    // where (render/saveDocument.js).
    traceNextSave(log) {
      nextSaveLog = log;
    },
    /** The product's: that log, once, or null. */
    takeSaveLog() {
      const log = nextSaveLog;
      nextSaveLog = null;
      return log;
    },

    // A canvas read by a worker (render/inMemoryCopy.js), of whoever asked (`by`).
    /** The product's. */
    readInWorker(by) {
      workerReads.set(by, (workerReads.get(by) ?? 0) + 1);
    },
    /** How many of them, or of those `by` asked for. */
    workerReads: (by = null) => (by === null ? [...workerReads.values()].reduce((sum, n) => sum + n, 0) : workerReads.get(by) ?? 0),

    // A canvas encoded to a file (render/encodeCanvas.js), of whoever asked (`by`), in the
    // "worker" or on the "main" thread, as "jpeg", "png" or "webp".
    /** The product's. */
    encoded({ by, path, format }) {
      if (by === TEST_ENCODE) return;
      encoded = { count: encoded.count + 1, path, format };
      encodes.set(by, { count: (encodes.get(by)?.count ?? 0) + 1, path, format });
    },
    /** How many, and how the last one was, or of those `by` asked for: { count, path, format }. */
    lastEncode: (by = null) => ({ ...(by === null ? encoded : encodes.get(by) ?? NO_ENCODE) }),

    // The sets of the templates' thumbnails made (state/useFrameTool.js), and the pictures
    // the photo's row in the layers panel was drawn with (layers/PhotoThumb.jsx).
    /** The product's. */
    frameThumbsMade() {
      frameThumbs += 1;
    },
    /** The product's. */
    layerThumbMade() {
      layerThumbs += 1;
    },
    thumbs: () => ({ frame: frameThumbs, layer: layerThumbs }),

    /** The product's, every PlanCanvas's onDraw on the stage: how long a draw of the photo's
     *  picture took, ms, or of a framed artboard's window past its caps (`which` "window"). */
    planDrawn(ms, which) {
      planDraws = which === "window"
        ? { ...planDraws, windowDraws: planDraws.windowDraws + 1, lastWindowMs: ms }
        : { ...planDraws, draws: planDraws.draws + 1, lastDrawMs: ms };
    },
    planDraws: () => planDraws,

    /** The product's: what the last split export wrote (state/useSplitExport.js), null as one
     *  begins. */
    splitExported(made) {
      splitExport = made;
    },
    lastSplitExport: () => splitExport,

    /** The product's, for each layer compositor it makes (render/layerCompositor.js,
     *  `counts`): how many nodes it drew, how many pictures it made, of them pieces and
     *  stand-ins, how many pictures of a layer behind the subject, and how many times it
     *  composed what is in a group. */
    layerCounts: () => ({ draws: 0, rasters: 0, occlusionBuilds: 0, pieceRasters: 0, standInRasters: 0, groupComposes: 0 }),

    // The composes of a layer canvas (components/PlanCanvas.jsx), written down while it is
    // traced: { composes, cut } (cut: there were more than LAYER_TRACE_MOST).
    traceLayers(canvas) {
      layerTrace = { canvas, composes: [], cut: false };
    },
    /** What was written down of `canvas`, which is not traced any more: nothing of a canvas
     *  that was not (one put up anew in between). */
    layersTraced(canvas) {
      const { composes, cut } = layerTrace?.canvas === canvas ? layerTrace : { composes: [], cut: false };
      layerTrace = null;
      return { composes, cut };
    },
    /** The product's: `canvas` composed; `made()`, what is written down of it. */
    layersComposed(canvas, made) {
      if (layerTrace?.canvas !== canvas) return;
      if (layerTrace.composes.length >= LAYER_TRACE_MOST) layerTrace.cut = true;
      else layerTrace.composes.push(made());
    },
  };
}
