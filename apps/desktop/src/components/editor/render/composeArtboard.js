// A photo on its artboard: the background, the camera it plays back on, its
// shadow, its rounded corners and the photo. One drawing for the editor's
// preview (components/ArtboardCanvas.jsx), the saved file, the template
// thumbnails and the agent's apply_frame, so they can't drift apart. It works
// out no sizes and draws no layers; a scrim on the photo is the caller's, who
// knows whether it has one to draw on.
//
// Three nodes' drawings (R4's 丙 11): the artboard's fill, the camera, the photo
// with its style. composeArtboard draws the three in their order.

import { clipToPhoto, drawCanvasBackground, drawPhotoShadow } from "./frameBackdrop";
import { drawMockup, mockupHidesPhoto } from "./mockupRender";

/**
 * The artboard's background, W × H ctx px: a colour, a gradient, the photo's colours or
 * the photo blurred (`photo` and `short`, as composeArtboard has them).
 */
export function drawFill(ctx, { W, H, short, photo, bg, palette, limit }) {
  drawCanvasBackground(ctx, bg, { W, H, source: photo, short, palette, limit });
}

/**
 * The camera around the photo at `contentRect`, and on a camera's "screen" the photo on
 * its display.
 * @returns {boolean} whether the camera shows the photo itself, and nothing more is drawn
 *   of it (drawImageNode)
 */
export function drawCamera(ctx, { contentRect, photo, mockup }) {
  drawMockup(ctx, { asset: mockup.asset, spec: mockup.spec, contentRect, photo, image: mockup.image });
  return mockupHidesPhoto(mockup.spec);
}

/** The photo at `contentRect`: its shadow, its rounded corners, the photo. */
export function drawImageNode(ctx, { contentRect, short, photo, photoStyle }) {
  drawPhotoShadow(ctx, contentRect, photoStyle, short);
  ctx.save();
  clipToPhoto(ctx, contentRect, photoStyle, short);
  ctx.drawImage(
    photo,
    0, 0, photo.naturalWidth || photo.width, photo.naturalHeight || photo.height,
    contentRect.x, contentRect.y, contentRect.width, contentRect.height,
  );
  ctx.restore();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 * @param {number} o.W            the artboard, ctx px
 * @param {number} o.H
 * @param {object} o.contentRect  where the photo goes, ctx px: { x, y, width, height }
 * @param {number} o.short        the photo's short edge there: what the blur,
 *   the corners and the shadow are fractions of
 * @param {CanvasImageSource} o.photo  the content, already cut and graded
 * @param {object} [o.bg]         canvas.bg
 * @param {object|null} [o.photoStyle]  canvas.photo
 * @param {object|null} [o.mockup]  { asset, spec, image }, as drawMockup takes them
 * @param {object} [o.palette]    the photo's colours, as drawCanvasBackground takes them
 * @param {object} [o.limit]      how large a canvas draws (canvasLimit.js), as drawCanvasBackground
 *   takes it
 */
export function composeArtboard(ctx, { W, H, contentRect, short, photo, bg, photoStyle, mockup = null, palette, limit }) {
  drawFill(ctx, { W, H, short, photo, bg, palette, limit });
  // On a camera's "screen" the photo plays back on its display instead.
  if (mockup && drawCamera(ctx, { contentRect, photo, mockup })) return;
  drawImageNode(ctx, { contentRect, short, photo, photoStyle });
}
