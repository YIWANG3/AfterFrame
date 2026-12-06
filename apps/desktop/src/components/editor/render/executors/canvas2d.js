// The canvas executor's drawing of a plan (renderPlan.js), as the save before the plan drew
// an edit (saveImage.js): the photo cut and graded (renderContent), the background, the
// camera, the photo's style and the photo (composeArtboard, which the preview and the
// sampling draw with too, until R4 makes them nodes of their own), then each node over the
// photo, one that is behind the subject on a canvas of its own first. Every number is the
// plan's; what it is given are the pictures, decoded.

import { applyDepthOcclusion, buildDepthOcclusion, depthPlacement } from "../depthProjection";
import { IN_MEMORY, decodeWithin, releaseCanvasImage } from "../canvasHelpers";
import { composeArtboard } from "../composeArtboard";
import { drawablesOf } from "../drawables";
import { loadLayerFonts } from "../drawLayers";
import { encodeOutput } from "../encodeOutput";
import { renderContent } from "../renderContent";
import { imageOf } from "../renderPlan";

// `attrs`: its context's options, made at once where there are any (IN_MEMORY).
function canvasOf({ w, h }, attrs) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  if (attrs) canvas.getContext("2d", attrs);
  return canvas;
}

function smooth(ctx) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
}

/**
 * Draws a plan, and hands on what was drawn.
 * @param {object} plan  planDocument's, of a photo whose picture is known
 * @param {object} res  the pictures it is drawn with, and how to load what is not yet
 *   picture: the photo's (sourceImage), of the size the plan was made for
 *   grade: the LUT's step, async (canvas) => graded canvas, or null
 *   depth: the photo's depth field { canvas, fw, fh }, or null
 *   pictures: { loadLayerPictures, drawLayersToCtx } (drawLayers.layerDrawer)
 *   mockupImage: (id) => Promise of a camera's picture
 *   blobs: the document's pixels; trace: (step) => void, or null
 *   inMemory: every canvas it makes kept in memory (IN_MEMORY), for pictures that are
 *     (a template's thumbnail): nothing of it is read back from the GPU
 * @param {object} sink  { kind: "encoded", format, quality, mainEncodes }: the file's
 *   bytes (encodeOutput), every canvas released; or { kind: "raster" }: the canvas, the
 *   caller's to release
 * @returns {Promise<{ bytes } | { canvas }>}
 */
export async function run(plan, res, sink) {
  const { picture, grade = null, depth = null, pictures, mockupImage, blobs, trace = null, inMemory = false } = res;
  const attrs = inMemory ? IN_MEMORY : undefined;
  const image = imageOf(plan);
  // The background, the camera and the photo are drawn at once (composeArtboard): what a
  // document that is not sound (driver-order) has under the photo has nowhere to go.
  if (plan.ops.slice(0, plan.ops.indexOf(image)).some(({ op }) => op === "node")) {
    throw new RangeError("canvas2d: nothing is drawn under the photo");
  }
  const camera = plan.ops.find(({ op }) => op === "camera") ?? null;

  // Text in its own font, not the fallback a canvas draws while the font loads, and every
  // picture there is to draw: nothing on screen may have loaded them.
  const layers = drawablesOf(plan, { blobs }).map(({ layer }) => layer);
  const [, , cameraImage] = await Promise.all([
    loadLayerFonts(layers),
    pictures.loadLayerPictures?.(layers),
    camera && mockupImage(camera.spec.id),
  ]);
  trace?.("fonts loaded");

  // By a save the browser has usually dropped the full-size photo's decoded pixels, which
  // the first draw would decode again on the main thread; decode() does it off it.
  if (typeof HTMLImageElement !== "undefined" && picture instanceof HTMLImageElement) {
    await decodeWithin(picture, "saveImage");
  }
  trace?.("decoded");
  const { quarterTurns, flipX, flipY, freeAngle, normalizedCrop } = image.source.edit;
  const { canvas: content } = await renderContent({
    sourceImage: picture, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, cut: image.source.cut, gradeContent: grade, trace, inMemory,
  });

  // The photo in a larger output (margins, a ratio, a camera); the cut itself, its
  // context still turned as it was cut; or, graded or of another size, a copy of it on a
  // canvas as an ungraded one would be, on which the layers come out the same.
  const { size } = plan;
  const { place } = image;
  const contentRect = { x: place.x, y: place.y, width: place.w, height: place.h };
  const asCut = content.width === size.w && content.height === size.h;
  let output, ctx;
  if (plan.fill.drawn) {
    output = canvasOf(size, attrs);
    ctx = output.getContext("2d");
    smooth(ctx);
    composeArtboard(ctx, {
      W: size.w, H: size.h, contentRect, short: image.short, photo: content,
      bg: plan.fill.bg, photoStyle: image.style,
      mockup: camera ? { asset: camera.asset, spec: camera.spec, image: cameraImage } : null,
    });
    releaseCanvasImage(content);
  } else if (!grade && asCut) {
    output = content;
    ctx = output.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    smooth(ctx);
  } else {
    output = canvasOf(size, attrs);
    ctx = output.getContext("2d");
    smooth(ctx);
    ctx.drawImage(content, 0, 0, content.width, content.height, 0, 0, size.w, size.h);
    releaseCanvasImage(content);
  }

  // In the order they are drawn. One behind the subject is drawn alone first, and what the
  // photo's nearer parts hide of it taken away there; the margins are in front of it.
  const behind = image.masks?.depth;
  let placement = null;
  for (const layer of layers) {
    if (!(depth && behind && layer.zPosition != null && layer.zPosition < 1)) {
      pictures.drawLayersToCtx(ctx, size.w, size.h, [layer]);
      continue;
    }
    const alone = canvasOf(size, attrs);
    const aloneCtx = alone.getContext("2d");
    pictures.drawLayersToCtx(aloneCtx, size.w, size.h, [layer]);
    placement ??= depthPlacement(depth, image.s1);
    applyDepthOcclusion(aloneCtx, buildDepthOcclusion(depth, layer.zPosition, behind.feather), placement, behind.matrix, behind.clip);
    ctx.drawImage(alone, 0, 0);
    releaseCanvasImage(alone);
  }
  trace?.("composed");

  // The cut is the output, or released already.
  if (sink.kind === "raster") return { canvas: output };
  // Encoded off the main thread (encodeCanvas.js); the canvases go as soon as the file's
  // bytes exist, not after the write.
  const bytes = await encodeOutput(output, sink);
  trace?.("encoded");
  releaseCanvasImage(content);
  releaseCanvasImage(output);
  return { bytes };
}
