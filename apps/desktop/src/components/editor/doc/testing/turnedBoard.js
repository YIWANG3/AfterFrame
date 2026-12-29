// An artboard that was turned the other way round, as an edit has it that was made in an app
// with a button for that: the ratio is the photo's own, with its margins and its camera, the
// other way round and in numbers, and it follows the photo (artboardCommands.followTurn). The
// document itself where that is square. Only tests import this.

import { valueEquals } from "../../../../../shared/editDocument.mjs";
import { boardOf, patchBoard } from "../commands";

/** @param {function} layoutOf  a document → its layout (resolveArtboard's) */
export function turnedBoard(doc, layoutOf) {
  const { size } = boardOf(doc);
  const bare = layoutOf(patchBoard(doc, { size: { ...size, aspect: null } })).size;
  if (Math.abs(bare.w - bare.h) < 0.001) return doc;
  const aspect = { w: bare.h, h: bare.w };
  return valueEquals(aspect, size.aspect) ? doc : patchBoard(doc, { size: { ...size, aspect } });
}
