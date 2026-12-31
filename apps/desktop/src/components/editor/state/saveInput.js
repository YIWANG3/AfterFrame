// What a save is given: the document as it is when the save asks for it, with the photo's
// pixels and what it is drawn with (render/saveDocument.js); and what of an edit goes into the
// file, which Overwrite tells a change by (savedOutput.js).

import { holdBlobs } from "../doc/blobStore";
import { boardOf } from "../doc/commands";
import { ORIGINAL, isOnOriginal, sourceIdOf } from "../doc/photoSources";
import { layerDrawer } from "../render/drawLayers";
import { savedEdit, savedGroups } from "../render/saveArgs";

/**
 * The document laid out as the preview has it, and the photo, its depth and the pictures it is
 * drawn with as they are rendered, its pixels held for as long as the save has them.
 * The picture of the photo is the document's, of those that are held: for a turn after a step
 * to another the one that is rendered is the one before.
 * @param {object} options
 *   doc, layout: the edit there is, and how it is laid out; blobs: useEditDocument's
 *   photo: { original: useOriginalPicture's, sources: usePhotoSources', pictures:
 *     usePhotoPictures', pixelPathOf(sid, path): the file the pixels of one are read from }
 *   drawnWith: { depth: the photo's by the name of its picture, stickers: useStickerImageCache's,
 *     grade: the LUT's, colorsOf(doc, picture): the photo's colours as it is seen in this
 *     document, measure, pictureSize, logoError: useLayoutEnv's }
 * @returns {object} { doc, env, photo }, useEditorSave's buildSave's
 */
export function saveInputOf({ doc, layout, blobs, photo, drawnWith }) {
  const inUse = sourceIdOf(doc);
  const path = photo.sources.pathOf(inUse, doc);
  const held = photo.pictures.heldOf(path);
  return {
    doc,
    env: {
      layout,
      depth: drawnWith.depth,
      blobs: holdBlobs(blobs, boardOf(doc).children),
      pictures: layerDrawer(drawnWith.stickers),
      grade: drawnWith.grade,
      // The colours the stage has a background of the photo's colours in: of this edit's cut,
      // turn and LUT, where they are read by now.
      palette: held && drawnWith.colorsOf(doc, held),
      measure: drawnWith.measure,
      // A sticker's picture's shape, which the stage draws it in (handwriting by its ink,
      // layout.pictureShapeOf): what is off the artboard by it.
      pictureSize: drawnWith.pictureSize,
      logoError: drawnWith.logoError,
    },
    photo: {
      sid: inUse, picture: held?.image ?? null, pixelPath: photo.pixelPathOf(inUse, path),
      ...(inUse === ORIGINAL
        ? { rendition: photo.original.rendition, version: photo.original.version }
        : { rendition: "original", version: held?.version ?? null }),
    },
  };
}

/**
 * What of an edit goes into the file.
 * @param {object} parts  { doc, layout, offBoard, depthFeather }, useEditDocument's partsNow's
 * @param {object} options
 *   exportScale: the size it is saved at (renderPlan.savedScaleOf); contextOf:
 *     useEditDocument's; versionOf: the LUT tool's
 *   isAgain: the edit is made again from its original
 *   depthField: useSceneDepth's; rendition: of the photo itself, in an edit that is made again
 *     from it, which rendition; else null
 */
export function savedOf({ doc, ...parts }, { exportScale, contextOf, versionOf, isAgain, depthField, rendition }) {
  return {
    ...savedEdit({
      ...contextOf(doc), ...parts, doc, groups: savedGroups(doc, { offBoard: parts.offBoard, isAgain }),
      exportScale, versionOf,
    }),
    // Which picture of the photo the file is of.
    depthField, rendition: isOnOriginal(doc) ? rendition : sourceIdOf(doc),
  };
}
