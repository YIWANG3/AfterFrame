// The Frame panel's thumbnails: each template put on the edit (framedDocument) as the
// panel puts it on, on a small picture of the photo as it is seen (doc/thumbnailDoc.js),
// laid out with an env of their own (frameEnv) and drawn by the render plan
// (planDocument's thumbnail, the canvas executor) in memory: nothing of them is read back
// from the GPU, and between two of them whatever is waiting gets to run. With the photo's
// depth field, what is behind the subject is behind it on them too (R4's 乙 15); without
// one (no depth engine: Windows, the macOS 12 builds) it is in front, as on the stage.
//
// No React: useFrameTool says when.

import { nextTask } from "../../../utils/nextTask";
import { photoOf } from "../doc/commands";
import { withColors } from "../doc/frameColors";
import { framedDocument } from "../doc/frameDocument";
import { resolveArtboard } from "../doc/layout";
import { thumbnailBase, thumbnailDepth } from "../doc/thumbnailDoc";
import { loadMockupImage } from "../mockups";
import { IN_MEMORY, releaseCanvasImage } from "../render/canvasHelpers";
import { drawLayersOnCanvas } from "../render/drawLayers";
import { canvas2d } from "../render/executors";
import { planDocument } from "../render/renderPlan";
import { loadStickers } from "../render/stickerPictures";
import { SETTLE_LIMIT_MS, envFor } from "./frameEnv";

/** The longest edge a thumbnail is drawn at, in px: a template of wide margins on a
 *  panorama is drawn smaller. */
export const THUMB_MAX_EDGE = 1040;

/**
 * Draws a thumbnail of each template, one task each.
 * @param {object} options
 *   doc: the edit's document; small: the photo as it is seen, a small canvas in memory
 *   photoKey: what tells its pixels from another's
 *   templates: built-ins and the user's, in the order they are drawn
 *   exif, profile, logos, blobs: frameEnv's
 *   resources: createFrameResources's, what is loaded kept from one set to the next
 *   pictures: a Map of the pictures drawn by their src (the edit's stickers), to which the
 *     logos laid out with are added
 *   depth: the photo's depth field ({ canvas, fw, fh }, in memory), or null
 *   limit: how long all of them wait for what they are drawn with, in ms: after that each
 *     is drawn with what has come
 *   isAlive() → false where they are not wanted any more: then nothing more is drawn
 * @returns {Promise<{ thumbs, aspect } | null>} the thumbnails, as JPEG data URLs by the
 *   template's id, and the width to the height of the first; null where given up
 */
export async function drawThumbnails({
  doc, small, photoKey, templates, exif, profile, logos, blobs, resources, pictures, depth = null, limit = SETTLE_LIMIT_MS,
  isAlive = () => true,
}) {
  const base = thumbnailBase(doc, small);
  const seenDepth = depth ? thumbnailDepth(doc, small) : null;
  const { sid } = photoOf(base).source;
  const frame = envFor({ sid, source: small, cut: () => copied(small), photoKey, exif, profile, logos, blobs, resources });
  const sources = { [sid]: { w: small.width, h: small.height } };
  const target = { kind: "thumbnail", maxEdge: THUMB_MAX_EDGE };
  const drawer = {
    loadLayerPictures: (layers) => loadStickers(layers, pictures),
    drawLayersToCtx: (ctx, width, height, layers) => drawLayersOnCanvas(ctx, width, height, layers, pictures),
  };
  const deadline = performance.now() + limit;
  const thumbs = new Map();
  let aspect = null;
  for (const template of templates) {
    await nextTask();
    if (!isAlive()) return null;
    try {
      const framed = framedDocument(base, template, { exif: frame.exif });
      let layout;
      try {
        layout = await frame.settle(framed, { limit: Math.max(0, deadline - performance.now()) });
      } catch {
        // Drawn with what has come: a thumbnail is no file.
        layout = withColors(framed, resolveArtboard(framed, frame.env), frame.env);
      }
      if (!isAlive()) return null;
      for (const [src, image] of frame.pictures) pictures.set(src, image);
      const plan = planDocument(framed, layout, target, { sources, depth: seenDepth });
      const { canvas } = await canvas2d.run(plan, {
        picture: small, depth, pictures: drawer, mockupImage: loadMockupImage, blobs, inMemory: true,
      }, { kind: "raster" });
      if (!isAlive()) {
        releaseCanvasImage(canvas);
        return null;
      }
      aspect ??= canvas.width / canvas.height;
      thumbs.set(template.id, canvas.toDataURL("image/jpeg", plan.encode.quality / 100));
      releaseCanvasImage(canvas);
    } catch (error) {
      console.warn(`[frame thumbnails] ${template.id} could not be drawn:`, error?.message || error);
    }
  }
  return { thumbs, aspect };
}

// A copy of a canvas in memory, on one: what the env reads its colours from, and lets go of.
function copied(canvas) {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext("2d", IN_MEMORY).drawImage(canvas, 0, 0);
  return copy;
}
