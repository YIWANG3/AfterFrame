// "Save as template" of a document (docs/edit-document.md, 7.1): what is on its
// artboard, as the user's templates are kept today. It goes by the layers the
// artboard would be today and templateFromLayers, so a template saved of a
// document is the one the editor saves of the same frame.

import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { isFrameLayer } from "../layerStack";
import { pickMockupId } from "../mockups";
import { PX_PER_R } from "./boxes";
import { legacyFromDoc } from "./legacy";

// Pixels that are only in the document cannot travel in a template: it says how
// many it left out.
const PIXELS_LEFT_OUT = { get: () => "data:" };

/**
 * @param {object} doc     of one photo (legacyFromDoc)
 * @param {object} layout  resolveArtboard's
 * @param {object} options
 *   id, name: the template's
 *   measure: as resolveArtboard's env has it
 *   exif: the photo's. Its own camera is saved as "auto": the next photo gets its own
 * @returns {{ template: object, skipped: number }} as templateFromLayers
 */
export function userTemplateFromArtboard(doc, layout, { id, name, measure, exif = {} }) {
  const [board] = doc.artboards;
  const { geometry, source } = board.children.find((node) => node.id === board.driver);
  // A text is measured at the size the layout measures it at.
  const shape = { w: doc.sources[source.sid].s1Aspect, h: 1 };
  const { s3 } = makeFrames(geometry, { s1: shape });
  const k = PX_PER_R / Math.min(s3.w, s3.h);
  const s1 = { w: shape.w * k, h: shape.h * k };

  const { state: { canvas }, normalizedCrop, layers } = legacyFromDoc(doc, { s1, layout, blobs: PIXELS_LEFT_OUT });
  const { s2 } = makeFrames(geometry, { s1 });
  const geom = outputGeometry({ fullW: s2.w, fullH: s2.h, crop: normalizedCrop, pad: layout.pad });
  const own = canvas.mockup && pickMockupId(exif, { portrait: s3.h > s3.w * 1.02 });
  const mockup = canvas.mockup && { ...canvas.mockup, id: canvas.mockup.id === own ? "auto" : canvas.mockup.id };
  return templateFromLayers({ id, name, layers: layers.filter(isFrameLayer), geom, ...canvas, mockup, measure });
}
