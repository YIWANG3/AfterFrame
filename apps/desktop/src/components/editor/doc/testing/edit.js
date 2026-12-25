// An edit for a test that is about something else: a photo opened, and what is on it before
// the test begins, each a step made as the editor's own are. These add, and take nothing away:
// a test of a change makes it by the command it is a test of. Only tests import this.

import { boardOf, isTaken, patchBoard, photoOf } from "../commands";
import { createEditHistory } from "../editHistory";
import { putNodes } from "./givenNodes";
import { EXIF, envOf } from "./todaysFrame";

export const S1 = Object.freeze({ w: 6000, h: 4000 });
/** What it is laid out with: a camera there is a logo of, and the tests' own measure of a text. */
export const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });

// The history's, or that of useEditDocument, which has it in a ref.
const docOf = (h) => (h.live ?? h.editRef.current).doc;

/**
 * The history (editHistory.js) of a photo nothing is done to, at its first step.
 * @param {object} options
 *   s1, source, slices: the photo's, as setPhoto takes them
 *   env: what it is laid out with, or a function that gives it
 *   view: the crop tool's, { get, set }; its own by default
 */
export function opened({ s1 = S1, env = ENV, view = viewOf({ zoom: 1 }), ...photo } = {}) {
  const h = createEditHistory(view, { env: typeof env === "function" ? env : () => env });
  const { zoom } = view.get();
  h.seed({ s1, source: { assetId: 1, path: "/a.jpg" }, ...photo });
  // The view is the test's: a photo that is opened is seen whole.
  view.set({ zoom });
  return h;
}

function viewOf(view) {
  let now = view;
  return { get: () => now, set: (next) => { now = next; } };
}

/** `nodes` over what there is on the photo and on the artboard, as one step: the document's
 *  own, as givenNodes.js takes them (`anchor` on the photo, `at` or `place` on the artboard,
 *  a picture's `src`). None is there already: that would be a change. */
export function put(h, nodes) {
  const there = nodes.find(({ id }) => isTaken(docOf(h), id));
  if (there) throw new RangeError(`put: ${there.id} is there already, and this only adds`);
  h.command((doc) => putNodes(doc, nodes, { ...h.contextOf(doc), add: true }));
}

/** The photo's geometry with this of it otherwise, as a step: a camera's margins go with it. */
export function geometry(h, patch) {
  h.recordGeometry({ ...photoOf(docOf(h)).geometry, ...patch });
}

/** These of the four margins, in R, as a step. */
export function margins(h, pad) {
  h.command((doc) => {
    const { size } = boardOf(doc);
    return patchBoard(doc, { size: { ...size, pad: { ...size.pad, ...pad } } });
  });
}
