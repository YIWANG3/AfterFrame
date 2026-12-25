// One photo's edit as far as the artboard goes, for the tests of what is on it: the document,
// the steps there are of it, and the commands of the tools and the panels. Only tests import this.

import { deepFreeze, docEquals, validateDoc } from "../../../../../shared/editDocument.mjs";
import { createBlobStore } from "../blobStore";
import { createBoardLayout } from "../boardLayout";
import { createBoardLayers } from "../boardTransition";
import { setCrop, setFill, setMargins } from "../canvasCommands";
import { DEPTH_MASK_ID, boardOf, photoOf } from "../commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../components";
import { createCrossings } from "../crossings";
import { setLook, setWords } from "../fieldCommands";
import { applyTemplate, withCameraPad } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { attachNode, attachedAt, contentPoint, newText, placeNew, placedAt } from "../newNodes";
import { scaledNodeSizes } from "../nodeSizes";
import { blankDoc } from "../photoDoc";
import { seenLeaves } from "../seenNodes";
import { pictured } from "./givenNodes";
import { dragOf, pictureOf } from "./overPhoto";
import { EXIF, envOf, savedTemplate } from "./todaysFrame";

const S1 = { w: 6000, h: 4000 };

/**
 * @param {object} options
 *   s1, exif: the photo's
 *   env: what else resolveArtboard's has
 *   layOut: as in createBoardLayout
 */
export function openBoard({ s1 = S1, exif = EXIF["Canon R5"], env: more, layOut = resolveArtboard } = {}) {
  const env = { ...envOf(exif), version: 1, ...more };
  const blobs = createBlobStore();
  let laidOut = 0;
  const board = createBoardLayout({
    s1, blobs, env: () => env,
    layOut(doc, now) {
      laidOut += 1;
      return layOut(doc, now);
    },
  });
  // Every document is sound, and frozen through and through: what wrote in one would throw.
  function checked(doc) {
    const wrong = validateDoc(doc);
    if (wrong.length) throw new Error(JSON.stringify(wrong));
    return deepFreeze(doc);
  }
  let live = checked(blankDoc({ s1 }));
  let steps = [live];
  const head = () => steps[steps.length - 1];
  const crossings = createCrossings();
  const contextOf = (doc) => ({ ...board.contextOf(doc), env, layoutOf: board.layoutOf, crossings });
  // What overPhoto.js moves things by.
  const history = {
    get live() { return { doc: live }; },
    contextOf, crossings,
    applyDoc: (command) => edit.set(command(live)),
  };

  const edit = {
    blobs, board, env,
    get doc() { return live; },
    get head() { return head(); },
    /** How many steps there are, and how often anything was laid out. */
    get steps() { return steps.length; },
    get layouts() { return laidOut; },
    /** What there is to see, as it is seen (seenNodes.js), the lowest first; and of it the texts. */
    get seen() { return seenLeaves(live, board.layoutOf(live)); },
    get texts() { return edit.seen.filter(({ type }) => type === "text"); },

    /** What a drag shows on its way is no step until it is committed; no edit is none. */
    set(doc) {
      live = checked(doc);
      return edit;
    },
    commit() {
      if (!docEquals(live, head())) steps = [...steps, live];
      return edit;
    },
    undo() {
      steps = steps.slice(0, -1);
      live = head();
      return edit;
    },
    /** A command, as a step. */
    run: (command) => edit.set(command(live, head())).commit(),

    template: (component) => edit.run((doc) => applyTemplate(doc, component, { exif: env.exif.s1 })),
    geometry: (geometry) => edit.run((doc) => cropped(doc, geometry)),
    /** Live, as a drag of the crop tool's has it. */
    crop: (crop) => edit.set(cropped(live, { ...photoOf(live).geometry, crop })),
    margins: (pad) => edit.run((doc) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head())),
    fill: (fill) => edit.run((doc) => setFill(doc, fill, head())),

    /** A new one (ownText and those below it) attached to the photo. */
    attach: (thing) => edit.run((doc) => attachNode(doc, attachedOf(thing, contextOf(doc)))),
    /** Some put on the artboard, as one step. */
    add: (...things) => edit.run((doc) => things.reduce((out, thing) => placeNew(out, placedOf(thing, contextOf(doc))), doc)),
    /** What a panel makes of one: its place, `x` and `y` as below, its words and its look, in the
     *  numbers it is shown with (setLook). */
    change(id, { x, y, text, ...look }) {
      if (x !== undefined || y !== undefined) dragOf(history, id, { judges: "panel" }).to({ x, y });
      if (text !== undefined) edit.set(setWords(live, id, text, { ctx: contextOf(live), head: head() }));
      return edit.set(setLook(live, id, look, { ctx: contextOf(live), head: head() })).commit();
    },

    /** A font, a logo, the photo's EXIF: what is not in the document is otherwise. */
    surroundings(patch) {
      Object.assign(env, patch, { version: env.version + 1 });
      return edit;
    },
    /** The photo's EXIF, the profile, what a logo is called, the renditions: data, which is
     *  given anew and is no other `version` (that is for the logos and the functions). */
    data(patch) {
      Object.assign(env, patch);
      return edit;
    },

    // The v1 layers the logo tools read until they read nodes, for their tests
    // (state/useFramePlacement.test.jsx), with which these go.
    get layers() {
      const { onPhoto, onBoard } = createBoardLayers({ s1, blobs, env: () => env }).read(live);
      return [...onPhoto, ...onBoard];
    },
    layer: (id) => edit.layers.find((layer) => layer.id === id),
  };
  // As the history has it: a camera's margins go with the photo.
  const cropped = (doc, geometry) => withCameraPad(setCrop(doc, geometry, { head: head() }), doc, { head: head(), exif: env.exif.s1 });
  return edit;
}

export const builtin = (id) => componentFromBuiltin({ id });
/** One of the user's, with this of its canvas. */
export const userTemplate = (canvas) => componentFromUserTemplate(savedTemplate(canvas));

/** An edit with one of the app's on. */
export const framed = (id, options) => openBoard(options).template(builtin(id));

// ── What the user puts on it ─────────────────────────────────────────────────
// A new node, and where its middle is over the photo as it is turned, `x` and `y` in fractions of
// that, past 0 and 1 where it is beside it; its sizes are of the photo's width (overPhoto.js).
// `depth`: how far behind the subject it is, 1 in front.

export const textAt = (id, { x = 0.5, y = 0.5, depth = 1, ...look } = {}) => ({ ...newText(look, { id }), x, y, depth });
/** `of`: what it is a picture of, overPhoto.js pictureOf's. */
export const pictureAt = (id, of, { x = 0.5, y = 0.5, depth = 1, ...look } = {}) => ({ ...pictureOf(of, look, { id }), x, y, depth });

/** On the artboard, in the margin a template or `margins` makes under the photo. */
export const ownText = ({ id = "mine", ...more } = {}) => textAt(id, { text: "Mine", x: 0.5, y: 1.06, fontSize: 20, fillColor: "#1a1a1a", ...more });

export const CANON = Object.freeze({ src: "data:canon", naturalWidth: 480, naturalHeight: 400 });
const WORDMARK = { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" };

/** The camera's logo. */
export const ownLogo = ({ id = "cam", ...more } = {}) => pictureAt(
  id, { src: CANON.src, natural: { w: CANON.naturalWidth, h: CANON.naturalHeight }, name: "Canon", logo: WORDMARK }, { x: 0.9, y: 1.08, scale: 0.05, ...more },
);

export const ownSticker = ({ id = "cat", ...more } = {}) => pictureAt(
  id, { src: "data:cat", natural: { w: 900, h: 300 }, name: "Cat" }, { x: 0.2, y: 1.06, scale: 0.05, ...more },
);

/** A camera the logos have nothing of. */
export const UNKNOWN_CAMERA = Object.freeze({ ...EXIF["Canon R5"], make: "Acme Optics", camera_model: "Acme One" });

// ── The node it is there ─────────────────────────────────────────────────────

function attachedOf(thing, { frames, blobs }) {
  const { x, y, depth, ...node } = pictured(inNewWords(thing), blobs);
  const occlusion = depth < 1 ? { mask: DEPTH_MASK_ID, invert: false, z: depth } : null;
  return node.type === "shape" ? { ...node, ...(occlusion && { occlusion }) } : attachedAt({ ...node, occlusion }, { x, y }, frames);
}

// Its colour goes by what is behind it (placeNew).
function placedOf(thing, { frames, layout: { size, photo: { box } }, measure, pictureSize, blobs }) {
  const { x, y, depth: _depth, ...node } = pictured(inNewWords(thing), blobs);
  const R = Math.min(frames.s3.w, frames.s3.h);
  const [cx, cy] = contentPoint({ x, y }, frames);
  const k = frames.s2.w / R; // the turned photo's width, in R
  return placedAt({ ...node, ...scaledNodeSizes(node, k) }, { x: box.x + cx / R, y: box.y + cy / R }, size, { width: node.scale * k, measure, pictureSize });
}

// Some tests of the save, the renderers and the state give v1's own layers still (textState's
// createDefaultLayer and createStickerLayer, or its `zPosition`), with which this goes.
function inNewWords({ zPosition, stickerPath, naturalWidth, naturalHeight, sourceLabel, ...thing }) {
  const given = { ...thing, depth: zPosition ?? thing.depth ?? 1 };
  if (given.type !== "sticker") return given;
  const { id, type: _type, ...look } = given;
  return pictureAt(id, { src: stickerPath, natural: { w: naturalWidth, h: naturalHeight }, name: sourceLabel }, look);
}
