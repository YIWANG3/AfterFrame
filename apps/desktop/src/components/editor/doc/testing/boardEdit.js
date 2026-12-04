// One photo's edit as far as the artboard goes, for the tests of what is on it: the
// document, the steps there are of it, and what the tools read and write
// (boardTransition.js). Only tests import this.

import { deepFreeze, docEquals, validateDoc } from "../../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../../shared/editGeometry.mjs";
import { BASE_STATE } from "../../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../../textState";
import { createBlobStore } from "../blobStore";
import { createBoardLayers } from "../boardTransition";
import { addAttached, boardOf, patchBoard, photoOf, setGeometry } from "../commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../components";
import { applyTemplate, withCameraPad } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { docFromLegacy } from "../legacy";
import { attachedFromLegacy } from "../legacyLayers";
import { EXIF, envOf, savedTemplate } from "./todaysFrame";

const S1 = { w: 6000, h: 4000 };

/**
 * @param {object} options
 *   s1, exif: the photo's
 *   env: what else resolveArtboard's has
 *   layOut: as in createBoardLayers
 */
export function openBoard({ s1 = S1, exif = EXIF["Canon R5"], env: more, layOut = resolveArtboard } = {}) {
  const env = { ...envOf(exif), version: 1, ...more };
  const blobs = createBlobStore();
  let laidOut = 0;
  const board = createBoardLayers({
    s1, blobs, env: () => env,
    layOut(doc, now) {
      laidOut += 1;
      return layOut(doc, now);
    },
  });
  // Every document is sound, and frozen through and through: what wrote in one would throw.
  function checked(doc) {
    const wrong = validateDoc(doc, { transition: true });
    if (wrong.length) throw new Error(JSON.stringify(wrong));
    return deepFreeze(doc);
  }
  let live = checked(docFromLegacy({ editorState: BASE_STATE, layers: [] }, { s1, blobs, frame: "instance", env }));
  let steps = [live];
  const head = () => steps[steps.length - 1];
  const layersOf = ({ onPhoto, onBoard }) => [...onPhoto, ...onBoard];

  const edit = {
    blobs, board,
    get doc() { return live; },
    get head() { return head(); },
    /** How many steps there are, and how often anything was laid out. */
    get steps() { return steps.length; },
    get layouts() { return laidOut; },
    get layers() { return layersOf(board.read(live)); },
    get texts() { return edit.layers.filter(({ type }) => type === "text"); },
    layer: (id) => edit.layers.find((layer) => layer.id === id),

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
    run: (command) => edit.set(command(live)).commit(),
    write: (layers) => edit.set(board.write(live, layers, head())),
    /** The layer `id`, with this of it otherwise. */
    put: (id, patch) => edit.write(edit.layers.map((layer) => (layer.id === id ? { ...layer, ...(typeof patch === "function" ? patch(layer) : patch) } : layer))),
    change: (id, patch) => edit.put(id, patch).commit(),
    add: (...layers) => edit.write([...edit.layers, ...layers]).commit(),
    remove: (...ids) => edit.write(edit.layers.filter(({ id }) => !ids.includes(id))).commit(),

    template: (component) => edit.run((doc) => applyTemplate(doc, component, { exif: env.exif.s1 })),
    geometry: (geometry) => edit.run((doc) => withCameraPad(setGeometry(doc, geometry), doc, { head: head(), exif: env.exif.s1 })),
    /** Live, as a drag of the crop tool's has it. */
    crop: (crop) => edit.set(withCameraPad(setGeometry(live, { ...photoOf(live).geometry, crop }), live, { head: head(), exif: env.exif.s1 })),
    margins: (pad) => edit.run((doc) => patchBoard(doc, { size: { ...boardOf(doc).size, pad: { ...boardOf(doc).size.pad, ...pad } } })),
    fill: (fill) => edit.run((doc) => patchBoard(doc, { fill })),
    /** What the user attaches to the photo. */
    attach: (layer) => edit.run((doc) => addAttached(doc, {
      layerId: photoOf(doc).id, node: attachedFromLegacy(layer, makeFrames(photoOf(doc).geometry, { s1 }), { blobs }),
    })),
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
  };
  return edit;
}

export const builtin = (id) => componentFromBuiltin({ id });
/** One of the user's, with this of its canvas. */
export const userTemplate = (canvas) => componentFromUserTemplate(savedTemplate(canvas));

/** An edit with one of the app's on. */
export const framed = (id, options) => openBoard(options).template(builtin(id));

// ── What the user puts on the artboard ───────────────────────────────────────

export const ownText = (more) => createDefaultLayer({ id: "mine", text: "Mine", x: 0.5, y: 1.06, fontSize: 20, fillColor: "#1a1a1a", fromPreset: true, ...more });

export const CANON = Object.freeze({ src: "data:canon", naturalWidth: 480, naturalHeight: 400 });
const PICTURE = { stickerPath: CANON.src, naturalWidth: CANON.naturalWidth, naturalHeight: CANON.naturalHeight, sourceLabel: "Canon" };

/** The camera's logo. */
export const ownLogo = (more) => createStickerLayer(PICTURE, {
  id: "cam", x: 0.9, y: 1.08, scale: 0.05, logoRef: { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" }, fromPreset: true, ...more,
});

export const ownSticker = (more) => createStickerLayer(
  { stickerPath: "data:cat", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Cat" }, { id: "cat", x: 0.2, y: 1.06, scale: 0.05, fromPreset: true, ...more },
);

/** A camera the logos have nothing of. */
export const UNKNOWN_CAMERA = Object.freeze({ ...EXIF["Canon R5"], make: "Acme Optics", camera_model: "Acme One" });
