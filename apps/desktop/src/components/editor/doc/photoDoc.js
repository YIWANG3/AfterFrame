import { createArtboard, createDoc, createImageLayer } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { PHOTO_ID, SOURCE_ID } from "../../../../shared/editRecipe.mjs";
import { fileName } from "../../../utils/format";

// Fixed, so the same edit always makes the same document.
const ARTBOARD_ID = "artboard";
export { PHOTO_ID };

/** All of the photo, the way up it is. */
export const UPRIGHT = geometryFromLegacy({});
const NO_MARGINS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/**
 * A document of one photo, on an artboard that hugs it.
 * @param {object} options
 *   s1: the photo's size { w, h }, upright
 *   source: what else is known of the document's source (3.2), or null
 *   photo: what is set of the photo's layer: its geometry, what is attached …
 *   artboard: what is set of the artboard; its `children` go over the photo
 *   size: what is set of its size (pad, aspect)
 *   components: the templates the document has
 */
export function photoDoc({ s1, source = null, photo, artboard: { children = [], ...artboard } = {}, size = {}, components = {} }) {
  return createDoc({
    sources: {
      [SOURCE_ID]: { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, ...source, s1Aspect: s1.w / s1.h },
    },
    components,
    artboards: [createArtboard({
      id: ARTBOARD_ID,
      name: fileName(source?.path) || null,
      driver: PHOTO_ID,
      ...artboard,
      size: { mode: "hug", target: PHOTO_ID, ...size },
      children: [createImageLayer({ id: PHOTO_ID, source: { kind: "source", sid: SOURCE_ID }, ...photo }), ...children],
    })],
  });
}

/**
 * The document of a photo nothing is done to.
 * @param {object} options  s1 and source, as in photoDoc
 *   slices: the artboard's (doc/slices.js), or null: those a photo opens with when they are read
 */
export function blankDoc({ s1, source = null, slices = null }) {
  return photoDoc({
    s1,
    source,
    photo: { geometry: UPRIGHT, adjustments: [], masks: [], style: null, children: [] },
    size: { pad: NO_MARGINS, aspect: null },
    artboard: { fill: null, slices },
  });
}
