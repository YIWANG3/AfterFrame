// What draws a render plan (docs/edit-document.md, 6.4). An executor says which plans it
// can draw, by what they need (DocPlan.need): the version of the photo's process and the
// kinds of its adjustments and masks. Today there is one, on a 2D canvas.
//
// Executor: { id, supports(need, { capabilities }) → null | reason, prepare(plan, res, { layers })
// → Promise of assets, paint(plan, assets, ctx, { layers, picture, palette }) → { fallback },
// run(plan, res, sink) } (canvas2d.js has what each is given and gives back: run is prepare,
// a canvas of its own and paint). A reason is what
// normalizeDoc says of the same document (shared/editDocument.mjs, adjustmentProblem): a
// document no executor of this build can draw is the one that opens read-only (3.11).

import { adjustmentProblem, MASK_KINDS, PROCESS_VERSION } from "../../../../../shared/editDocument.mjs";
import { paint as paintOnCanvas, prepare as prepareForCanvas, run as runOnCanvas } from "./canvas2d";

// A version this app has not made: a later one, or one that is no number.
const isNewer = (version, known) => version != null && !(typeof version === "number" && version <= known);

// What a plan has that no executor draws, or null: the version of its process, then its
// adjustments and masks, each as normalizeDoc has it.
function problemOf(need, capabilities) {
  if (isNewer(need.process, PROCESS_VERSION)) return "newer-process";
  for (const adjustment of need.adjustments) {
    const reason = adjustmentProblem(adjustment, capabilities);
    if (reason) return reason;
  }
  for (const name of need.masks) {
    const kind = Object.hasOwn(MASK_KINDS, name) ? MASK_KINDS[name] : null;
    if (!kind?.implemented) return "unimplemented-mask";
    if (kind.capability && capabilities?.[kind.capability] === false) return "mask-unavailable";
  }
  return null;
}

/** The canvas executor: the LUT (slot 5), the depth mask, process 1. */
export const canvas2d = {
  id: "canvas2d",
  supports(need, { capabilities = null } = {}) {
    return problemOf(need, capabilities);
  },
  prepare: prepareForCanvas,
  paint: paintOnCanvas,
  run: runOnCanvas,
};

export const EXECUTORS = [canvas2d];

// The e2e backdoor's (loadTestDepth): a depth field of the test's own stands in for the
// depth engine, so a build without one (Windows, the macOS 12 builds) draws the depth it
// was given, as a build with one does. Nothing in the app sets it.
let testDepthEngine = false;

export function adoptTestDepthEngine(on = true) {
  testDepthEngine = on;
}

/**
 * The executor that draws what a plan needs, whatever it is drawn for (a file, the
 * preview): { executor } or, where none can, { reason } (normalizeDoc's for the same).
 * @param {object} need  DocPlan.need
 * @param {object} [options]  capabilities: this build's flags (capabilities.mjs)
 */
export function selectExecutor(need, { capabilities = null, executors = EXECUTORS } = {}) {
  if (testDepthEngine && capabilities?.depth === false) capabilities = { ...capabilities, depth: true };
  let reason = null;
  for (const executor of executors) {
    const problem = executor.supports(need, { capabilities });
    if (!problem) return { executor };
    reason ??= problem;
  }
  return { reason: reason ?? "no-executor" };
}
