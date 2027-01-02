// What the editor opens of a file that was saved with its recipe: the original it was made
// of, with that edit on it, or the file as it is, like any other photo; and what is said of
// it (docs/edit-document.md, 9.3). It goes by api.getEditRecipe's answer alone
// (electron/editRecipes.js) and reads nothing itself, so that App, the editor and the
// Inspector's row never tell the user two things of one file.
//
// An edit may be on a picture that was made of the original, a repaint or the edit flattened:
// what is asked of the original is asked of that one then, and it is named. The original has
// only to be in the library, as the file is a version of it.
//
// What only the open editor finds out is EditorOverlay's, and is said after what is said
// here:
//   a camera of the frame this build has no picture of (mockups.js mockupById): counted with
//     the pictures that are missing (overlay.reedit.pictures), and as they keep Overwrite back:
//     withCameraMissing puts it among them before openRecipe is asked
//   fonts that are not here (render/drawLayers.js missingFonts): overlay.reedit.fonts, no more
//   a depth the file was drawn with (recipe.render.maskKeys) that can't be worked out:
//     overlay.reedit.depth, and no save until it is cleared

import { SOURCE_ID, picturesToKeep, readOnlyKind, readRecipe, sourceIdOf, viaOf } from "../../../shared/editRecipe.mjs";
import { frameOf } from "./doc/frameCommands";
import { sameShape } from "./state/sceneDepthModel";

/** What stands for an answer that did not come: the library was busy, say. */
export const UNREAD = /* @__PURE__ */ Object.freeze({ readOnly: { reason: "unreadable" } });

// With these the original can still be opened, by who asks for it. What is drawn is not what
// is in the file then, so it is not written over it.
const OPENS_IF_ASKED = ["sourceChanged", "outputChanged"];

// The saved file itself is not there.
const isGone = ({ output }) => output?.version === null;

// Of the picture the edit is on: which source that is, what became of it (the answer's), and
// how it was made (viaOf), null for the original.
function inUse({ recipe: { doc }, source, sources }) {
  const sid = sourceIdOf(doc);
  return { sid, source: sid === SOURCE_ID ? source : sources[sid], via: viaOf(doc, sid) };
}

// Why the file is opened and not its original: the first thing that is so, what is wrong with
// the picture the edit is on before what is with the file. `via`: of which picture that is so.
// Null where nothing is.
function whyNotOriginal(answer, capabilities) {
  // The main process read it without what this computer lacks.
  const unread = answer.readOnly ?? readRecipe(answer.recipe, { capabilities }).readOnly;
  if (unread) return { reason: readOnlyKind(unread), via: null };
  if (!answer.source) return { reason: "notInLibrary", via: null };
  const { source, via } = inUse(answer);
  if (["notInLibrary", "missing"].includes(source.state)) return { reason: source.state, via };
  if (source.state !== "present") return { reason: "offline", via }; // or its drive does not answer
  if (source.changed) return { reason: "sourceChanged", via };
  return answer.output.changed ? { reason: "outputChanged", via: null } : null;
}

/**
 * Which system an edit on a RAW's neutral render was saved on, "mac" or "windows", where that is
 * the other one and the render it has here is not the one it had there: the same edit can look
 * brighter or darker then. Null where that is not so.
 * @param {object} source  the recipe's entry of the photo itself
 * @param {string|null} base  what there is of it here: useLutSource's `base`
 * @param {string} platform  this computer's (api.platform)
 */
export function savedOnOther({ rendition, renderer = "image-io" }, base, platform) {
  const was = renderer === "libraw" ? "libraw" : "apple";
  if (rendition !== "raw-neutral" || !["apple", "libraw"].includes(base) || was === base) return null;
  // Image I/O can't read every RAW, and a Mac has LibRaw for those: no edit came from elsewhere.
  const system = was === "apple" ? "mac" : "windows";
  return system === (platform === "darwin" ? "mac" : "windows") ? null : system;
}

// A string there is one of for the original and one for each way a picture is made of it, which
// i18next tells by `context`; or one for each system.
const named = (key, context) => ({ key, ...(context && { values: { context } }) });

/**
 * What a file opens as.
 * @param {object|null} answer  api.getEditRecipe's; null for a file without a recipe
 * @param {object} [options]
 *   capabilities: this build's (api.capabilities)
 *   from: what was asked for: "original", "file", or undefined for the default, which is the
 *     original only where neither the picture the edit is on nor the file has changed since
 *   size: { w, h }, what there is of the picture the edit is on, upright, as the answer does
 *     not have it. Without one the crop is taken to fit
 *   rendition: of the photo itself, which picture of it there is, where the edit is on that;
 *     savedOn: savedOnOther's of it
 * @returns {{ opens, reason, via, says, inSplit, resetsCrop }}
 *   opens: "original", with the edit on it, on the picture made of it the edit is on; "file",
 *     or null where the file is not there
 *   reason: why it is not the original, for an agent: "newer", "unsupported", "unreadable",
 *     "notInLibrary", "missing", "offline", "sourceChanged", "outputChanged"; "fileMissing"
 *     where nothing opens; else null, as for a file that was asked for or has no recipe
 *   via: where that is so of a picture made of the original, how it was made ("repaint",
 *     "flatten"); else null
 *   says: [{ key, values }] of the editor's strings, in the order they are said
 *   inSplit: whether it opens in Split: a slice, whose set is what is made again
 *   resetsCrop: whether the turns and the crop go: the picture has another shape by now
 */
export function openRecipe(answer, { capabilities = null, from, size = null, rendition = null, savedOn = null } = {}) {
  const asFile = { opens: "file", reason: null, via: null, says: [], inSplit: false, resetsCrop: false };
  if (!answer) return asFile;
  if (isGone(answer)) return { ...asFile, opens: null, reason: "fileMissing" };
  if (from === "file") return asFile;
  const why = whyNotOriginal(answer, capabilities);
  if (why && !(from === "original" && OPENS_IF_ASKED.includes(why.reason))) {
    // A file that was changed since is a photo like any other: nothing is said.
    return { ...asFile, ...why, says: why.reason === "outputChanged" ? [] : [named(`overlay.openedFile.${why.reason}`, why.via)] };
  }

  const { recipe, output, missing, lut } = answer;
  const { sid, source, via } = inUse(answer);
  const resetsCrop = source.changed && !sameShape({ w: recipe.doc.sources[sid].s1Aspect, h: 1 }, size);
  // Saved on a RAW's render, which this computer can't make: "raw-render" is that one too.
  const lacksRender = rendition === "raw-hd" && recipe.doc.sources[sid].rendition === "raw-neutral";
  return {
    opens: "original",
    reason: null,
    via: null,
    says: [
      source.changed && named("overlay.reedit.sourceChanged", via),
      resetsCrop && named("overlay.reedit.cropReset", via),
      lacksRender && { key: "overlay.reedit.rawRender" },
      savedOn && named("overlay.reedit.savedOn", savedOn),
      output.changed && { key: "overlay.reedit.outputChanged" },
      missing.length > 0 && { key: "overlay.reedit.pictures", values: { count: missing.length } },
      lut?.state === "missing" && { key: "overlay.reedit.lutMissing" },
      lut?.state === "changed" && { key: "overlay.reedit.lutChanged" },
    ].filter(Boolean),
    inSplit: recipe.file.slice !== null,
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
 * @returns {null | { word, via, primary, canEditOriginal, relinks }}
 *   word: of the state, a key of the Inspector's editedFrom strings, or null; via: openRecipe's,
 *     of what that is so
 *   primary: the button that stands out: what the default opens, "original" or "file";
 *     "original" where it can't be pressed either, "relink" in its place where the picture the
 *     edit is on is missing; null for no buttons, the file itself not being there
 *   canEditOriginal: whether Edit from Original can be pressed
 *   relinks: the photo "relink" is of (its asset's id), else null
 */
export function editedFromRow(answer, { capabilities = null } = {}) {
  if (!answer) return null;
  if (isGone(answer)) return { word: null, via: null, primary: null, canEditOriginal: false, relinks: null };
  const { reason = null, via = null } = whyNotOriginal(answer, capabilities) ?? {};
  const isAskedFor = OPENS_IF_ASKED.includes(reason);
  const isMissing = reason === "missing";
  return {
    word: WORDS[reason] ?? null,
    via,
    primary: isAskedFor ? "file" : isMissing ? "relink" : "original",
    canEditOriginal: !reason || isAskedFor,
    relinks: isMissing ? inUse(answer).source.assetId : null,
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

// Whether any of what was missing (the answer's `missing`) is in the document by now: not once
// the last layer drawn of it was deleted, or drawn of another picture.
function isLacking(doc, missing) {
  if (!missing.length) return false;
  const camera = cameraIn(doc);
  const there = new Set([...picturesToKeep(doc).map(({ ref }) => keyOf(ref)), ...(camera ? [keyOf({ kind: "camera", key: camera })] : [])]);
  return missing.some(({ ref }) => there.has(keyOf(ref)));
}

/** Why the file of an edit that is opened again can't be written over with the document there
 *  is by now (a key of overlay.overwriteRefused), or null: what stays so for as long as it is
 *  open before what the user can put right. A LUT that is missing keeps every save back, not
 *  this one alone (useReopenedEdit's keptBack). */
export function overwriteReasonOf({ recipe, sources, output, missing }, doc) {
  if (recipe.file.slice !== null) return "slice";
  // A picture made since it was opened is none of the answer's.
  if (sources[sourceIdOf(doc)]?.changed) return "sourceChanged";
  if (output.changed) return "outputChanged";
  return isLacking(doc, missing) ? "missing" : null;
}
