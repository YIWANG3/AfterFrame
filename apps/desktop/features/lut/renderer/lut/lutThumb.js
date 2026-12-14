// The picture a LUT's thumbnail is made from: the photo's layer before its LUT (renderPlan's
// before-lut stage), turned, straightened and cut to the crop, 280 px long, drawn from the
// preview. Its plan and what it is; useLutTool draws it.

import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { photoDoc } from "../../../../src/components/editor/doc/photoDoc";
import { contentKey0 } from "../../../../src/components/editor/render/contentKeys";
import { planDocument } from "../../../../src/components/editor/render/renderPlan";
import { sourceId } from "../../../../src/components/editor/render/roiRaster";

export const THUMB_EDGE = 280; // px, long edge: a ~140 px cell (two columns) at 2× density

// The preview stands for the photo here: its px are the plan's S1.
const s1Of = (source) => ({ w: source.width, h: source.height });

// `source`: the preview's { width, height }, not turned. `geometry`: the editor's
// { quarterTurns, flipX, flipY, freeAngle, normalizedCrop }.
// → the layer's plan: its size, whole pixels, and its image op's matrix, the preview's px →
// its own. The content fills the pixels: rounding the size stretches it by less than one.
export function lutThumbPlan(source, geometry) {
  const s1 = s1Of(source);
  const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy(geometry) } });
  return planDocument(doc, null, { kind: "layer", stage: "before-lut", maxEdge: THUMB_EDGE }, { sources: { s1 } });
}

// What it is (contentKey0): the photo with that geometry, of that preview.
export function lutThumbKey(source, geometry) {
  return contentKey0({ geometry: geometryFromLegacy(geometry), rendition: `preview|${sourceId(source)}`, s1: s1Of(source) });
}
