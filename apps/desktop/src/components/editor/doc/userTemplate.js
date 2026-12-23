// "Save as template" of a document (docs/edit-document.md, 7.1): what is on its
// artboard as it is seen, kept as the user's templates are (frameUserTemplates.js).
// Whose a thing is goes by where it is: a template's elements and whatever else is on
// the artboard are the template's, what is attached to the photo stays with the photo.
// What is not shown (an element the user deleted) is not in it, and there are no groups in
// one: what is in a group is in it by itself, as it is seen (legacyFromDoc).

import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { pickMockupId } from "../mockups";
import { PX_PER_R } from "./boxes";
import { legacyFromDoc } from "./legacy";
import { leavesOn, shownLeaves } from "./nodeTree";

// Pixels that are only in the document cannot travel in a template: it says how
// many it left out.
const PIXELS_LEFT_OUT = { get: () => "data:" };

/**
 * @param {object} doc     of one photo (legacyFromDoc)
 * @param {object} layout  resolveArtboard's with the colours the app gives
 *   (frameColors.withColors), as the editor has it: the template keeps the colours its
 *   words and logos are drawn in, which are in no document
 * @param {object} options
 *   id, name: the template's
 *   measure: as resolveArtboard's env has it
 *   exif: the photo's. Its own camera is saved as "auto": the next photo gets its own
 *   stickers: the sticker library, as templateFromLayers has it
 * @returns {{ template: object, skipped: number, leftOnPhoto: number }} as templateFromLayers,
 *   and how many layers that are seen are not in it because they are attached to the photo: of
 *   what could be on the artboard, so no wash
 */
export function userTemplateFromArtboard(doc, layout, { id, name, measure, exif = {}, stickers = [] }) {
  const [board] = doc.artboards;
  const photo = board.children.find((node) => node.id === board.driver);
  const { geometry, source } = photo;
  // A text is measured at the size the layout measures it at.
  const shape = { w: doc.sources[source.sid].s1Aspect, h: 1 };
  const { s3 } = makeFrames(geometry, { s1: shape });
  const k = PX_PER_R / Math.min(s3.w, s3.h);
  const s1 = { w: shape.w * k, h: shape.h * k };

  const { state: { canvas }, normalizedCrop, layers } = legacyFromDoc(doc, { s1, layout, blobs: PIXELS_LEFT_OUT });
  const attached = new Set(leavesOn(doc, "photo").map((node) => node.id));
  const { s2 } = makeFrames(geometry, { s1 });
  const geom = outputGeometry({ fullW: s2.w, fullH: s2.h, crop: normalizedCrop, pad: layout.pad });
  const own = canvas.mockup && pickMockupId(exif, { portrait: s3.h > s3.w * 1.02 });
  const mockup = canvas.mockup && { ...canvas.mockup, id: canvas.mockup.id === own ? "auto" : canvas.mockup.id };
  const saved = templateFromLayers({ id, name, layers: layers.filter((layer) => !attached.has(layer.id)), geom, ...canvas, mockup, measure, stickers });
  return { ...saved, leftOnPhoto: shownLeaves(photo.children).filter(({ type }) => type !== "shape").length };
}
