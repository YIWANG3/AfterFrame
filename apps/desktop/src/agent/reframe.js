// apply_frame on a file that was saved with its edit: another frame on its original, or on the
// picture made of that the edit is on, with the edit's own layers, in place of the one it has.
// A frame put on the file itself would go around the old one.

import { openRecipe } from "../components/editor/openRecipe";
import { boardOf, setNodeFields } from "../components/editor/doc/commands";
import { framedDocument } from "../components/editor/doc/frameDocument";
import { frameOf, removeFrame } from "../components/editor/doc/frameCommands";
import { leavesOn } from "../components/editor/doc/nodeTree";
import { hasPad } from "../components/editor/imageMath";

// The margins of a template are taken away with it. Those an agent or the user made
// themselves, and what they placed in them, are the picture: nobody could say what of it a
// frame is to go in place of.
function hasOwnMargins(doc) {
  const { size } = boardOf(doc);
  return !frameOf(doc) && (hasPad(size.pad) || size.aspect !== null || leavesOn(doc, "board").length > 0);
}

/**
 * Why a file's frame is not replaced, or null where it can be.
 * @param {object} answer  electron/editRecipes.js getEditRecipe's, of the file
 * @returns {null | { reason, via }}  reason: one of openRecipe's, "pictures" or "lut" (what the
 *   file was drawn with is not here, or is another one), or "ownMargins"; via: openRecipe's, of
 *   which picture that is so. electron/mcp/editAgain.js (whyOf) has the sentence of each
 */
export function reframeRefusal(answer, { capabilities = null } = {}) {
  const { opens, reason, via } = openRecipe(answer, { capabilities });
  if (opens !== "original") return { reason, via };
  const word = answer.missing.length ? "pictures"
    : answer.lut && answer.lut.state !== "same" ? "lut"
      : hasOwnMargins(answer.doc) ? "ownMargins" : null;
  return word && { reason: word, via: null };
}

/**
 * A stored document with another template in place of the one it has: as the template is,
 * but for the options given. What the user put on the artboard stays.
 * @param {object} context  options, exif: framedDocument's
 */
export function reframed(doc, template, { options, exif }) {
  const old = frameOf(doc);
  const next = framedDocument(removeFrame(doc, { keepPlaced: true }), template, { options, exif });
  const frame = frameOf(next);
  // The elements of the same template the user took out of it are on the artboard as their
  // own: it goes on without them, or they would be there twice (applyTemplate's rule).
  return old?.detached && old.component === frame.component ? setNodeFields(next, frame.id, { detached: old.detached }) : next;
}
