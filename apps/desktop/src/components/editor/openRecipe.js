// What the editor opens of a file that was saved with its recipe: the original it was made
// of, with that edit on it, or the file as it is, like any other photo; and what is said of
// it (docs/edit-document.md, 9.3). It goes by api.getEditRecipe's answer alone
// (electron/editRecipes.js) and reads nothing itself, so that App, the editor and the
// Inspector's row never tell the user two things of one file.
//
// What only the open editor finds out is EditorOverlay's, and is said after what is said
// here:
//   a camera of the frame this build has no picture of (mockups.js mockupById): counted with
//     the pictures that are missing (overlay.reedit.pictures), and as they keep Overwrite back:
//     withCameraMissing puts it among them before openRecipe is asked
//   fonts that are not here (render/drawLayers.js missingFonts): overlay.reedit.fonts, no more
//   a depth the file was drawn with (recipe.render.maskKeys) that can't be worked out:
//     overlay.reedit.depth, and no save until it is cleared

import { SOURCE_ID, picturesToKeep, readOnlyKind, readRecipe } from "../../../shared/editRecipe.mjs";
import { frameOf } from "./doc/frameCommands";
import { sameShape } from "./state/sceneDepthModel";

/** What stands for an answer that did not come: the library was busy, say. */
export const UNREAD = /* @__PURE__ */ Object.freeze({ readOnly: { reason: "unreadable" } });

// With these the original can still be opened, by who asks for it. What is drawn is not what
// is in the file then, so it is not written over it.
const OPENS_IF_ASKED = ["sourceChanged", "outputChanged"];

// The saved file itself is not there.
const isGone = ({ output }) => output?.version === null;

// Why the file is opened and not its original: the first thing that is so, what is wrong with
// the original before what is with the file. Null where nothing is.
function whyNotOriginal({ recipe, readOnly, source, output }, capabilities) {
  // The main process read it without what this computer lacks.
  const unread = readOnly ?? readRecipe(recipe, { capabilities }).readOnly;
  if (unread) return readOnlyKind(unread);
  if (!source) return "notInLibrary";
  if (source.state === "missing") return "missing";
  if (source.state !== "present") return "offline"; // or its drive does not answer
  if (source.changed) return "sourceChanged";
  return output.changed ? "outputChanged" : null;
}

/**
 * What a file opens as.
 * @param {object|null} answer  api.getEditRecipe's; null for a file without a recipe
 * @param {object} [options]
 *   capabilities: this build's (api.capabilities)
 *   from: what was asked for: "original", "file", or undefined for the default, which is the
 *     original only where neither it nor the file has changed since
 *   size: { w, h }, the picture there is of the original, upright, as the answer does not have
 *     it. Without one the crop is taken to fit
 * @returns {{ opens, reason, says, overwriteReason, inSplit, resetsCrop }}
 *   opens: "original", "file", or null where the file is not there
 *   reason: why it is not the original, for an agent: "newer", "unsupported", "unreadable",
 *     "notInLibrary", "missing", "offline", "sourceChanged", "outputChanged"; "fileMissing"
 *     where nothing opens; else null, as for a file that was asked for or has no recipe
 *   says: [{ key, values }] of the editor's strings, in the order they are said
 *   overwriteReason: why Overwrite can't be pressed (a key of overlay.overwriteRefused), null
 *     where this has nothing against it. "missing" only holds while one of the answer's
 *     `missing` is in the document. A LUT that is missing keeps every save back, which is told
 *     by the document and not by this
 *   inSplit: whether it opens in the Split tool: a slice, whose set is what is made again
 *   resetsCrop: whether the turns and the crop go: the original has another shape by now
 */
export function openRecipe(answer, { capabilities = null, from, size = null } = {}) {
  const asFile = { opens: "file", reason: null, says: [], overwriteReason: null, inSplit: false, resetsCrop: false };
  if (!answer) return asFile;
  if (isGone(answer)) return { ...asFile, opens: null, reason: "fileMissing" };
  if (from === "file") return asFile;
  const reason = whyNotOriginal(answer, capabilities);
  if (reason && !(from === "original" && OPENS_IF_ASKED.includes(reason))) {
    // A file that was changed since is a photo like any other: nothing is said.
    return { ...asFile, reason, says: reason === "outputChanged" ? [] : [{ key: `overlay.openedFile.${reason}` }] };
  }

  const { recipe, source, output, missing, lut } = answer;
  const isSlice = recipe.file.slice !== null;
  const resetsCrop = source.changed && !sameShape({ w: recipe.doc.sources[SOURCE_ID].s1Aspect, h: 1 }, size);
  return {
    opens: "original",
    reason: null,
    says: [
      source.changed && { key: "overlay.reedit.sourceChanged" },
      resetsCrop && { key: "overlay.reedit.cropReset" },
      output.changed && { key: "overlay.reedit.outputChanged" },
      missing.length > 0 && { key: "overlay.reedit.pictures", values: { count: missing.length } },
      lut?.state === "missing" && { key: "overlay.reedit.lutMissing" },
      lut?.state === "changed" && { key: "overlay.reedit.lutChanged" },
    ].filter(Boolean),
    // What stays so for as long as it is open before what the user can put right.
    overwriteReason: isSlice ? "slice"
      : source.changed ? "sourceChanged"
        : output.changed ? "outputChanged"
          : missing.length > 0 ? "missing" : null,
    inSplit: isSlice,
    resetsCrop,
  };
}

// The Inspector's word for each reason: the three of a recipe that can't be opened are one.
const WORDS = {
  newer: "unreadable", unsupported: "unreadable", unreadable: "unreadable",
  notInLibrary: "notInLibrary", missing: "missing", offline: "offline",
  sourceChanged: "sourceChanged", outputChanged: "changed",
};

/**
 * The Inspector's row "Edited from …" by the same answer, null where that is.
 * @returns {null | { word, primary, canEditOriginal }}
 *   word: of the state, a key of the Inspector's editedFrom strings, or null
 *   primary: the button that stands out: what the default opens, "original" or "file";
 *     "original" where it can't be pressed either, "relink" in its place where the original
 *     is missing; null for no buttons, the file itself not being there
 *   canEditOriginal: whether Edit from Original can be pressed
 */
export function editedFromRow(answer, { capabilities = null } = {}) {
  if (!answer) return null;
  if (isGone(answer)) return { word: null, primary: null, canEditOriginal: false };
  const reason = whyNotOriginal(answer, capabilities);
  const isAskedFor = OPENS_IF_ASKED.includes(reason);
  return {
    word: WORDS[reason] ?? null,
    primary: isAskedFor ? "file" : reason === "missing" ? "relink" : "original",
    canEditOriginal: !reason || isAskedFor,
  };
}

/** The keys of the toasts that are about one opening (Toast.jsx): one card of each at most, and
 *  App takes them down as that opening is over, the next one's photo not being what they say.
 *    says: what is said of it as it opens
 *    keptBack: why nothing of it can be saved, said as it turns out and at each save
 *    fonts: those that are not here */
export const OPENING_TOASTS = Object.freeze({ says: "opening", keptBack: "opening-kept-back", fonts: "opening-fonts" });

/** What is said of an opening as one toast, or null where it says nothing.
 *  @param {function} say  (key, values) → the editor's string */
export function toastOf(says, say) {
  const [title, ...rest] = says.map(({ key, values }) => say(key, values));
  return title ? { key: OPENING_TOASTS.says, title, ...(rest.length > 0 && { message: rest.join(" ") }), ttl: 20_000 } : null;
}

const cameraIn = (doc) => frameOf(doc)?.params?.mockup?.id ?? null;

/** The answer with the frame's camera among what is `missing`, where this build has none by
 *  its name. Another is not put in its place. */
export function withCameraMissing(answer, hasCamera) {
  const camera = answer.doc && cameraIn(answer.doc);
  return !camera || hasCamera(camera) ? answer : { ...answer, missing: [...answer.missing, { ref: { kind: "camera", key: camera }, at: null }] };
}

const keyOf = ({ kind, key, sha1 }) => `${kind}|${key ?? sha1}`;

/** Whether any of what was missing (the answer's `missing`) is in the document by now: not
 *  once the last layer drawn of it was deleted, or drawn of another picture. */
export function isLacking(doc, missing) {
  if (!missing.length) return false;
  const camera = cameraIn(doc);
  const there = new Set([...picturesToKeep(doc).map(({ ref }) => keyOf(ref)), ...(camera ? [keyOf({ kind: "camera", key: camera })] : [])]);
  return missing.some(({ ref }) => there.has(keyOf(ref)));
}
