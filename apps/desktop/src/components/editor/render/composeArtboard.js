// A photo on its artboard: the background, the camera it plays back on, its
// shadow, its inner border, its rounded corners and the photo. One drawing for the editor's
// preview (components/PlanCanvas.jsx), the saved file, the template
// thumbnails and the agent's apply_frame, so they can't drift apart. It works
// out no sizes and draws no layers; a scrim on the photo is the caller's, who
// knows whether it has one to draw on.
//
// Three nodes' drawings (R4's 丙 11): the artboard's fill, the camera, the photo
// with its style. composeArtboard draws the three in their order.

import { clipToPhoto, drawCanvasBackground, drawInnerBorder, drawPhotoShadow, innerBorderPx } from "./frameBackdrop";
import { drawMockup, mockupHidesPhoto } from "./mockupRender";

/**
 * The artboard's background, W × H ctx px: a colour, a gradient, the photo's colours or
 * the photo blurred (`photo`, `photoRect` and `short`, as composeArtboard has them).
 */
export function drawFill(ctx, { W, H, short, photo, photoRect = null, fill, palette, limit }) {
  drawCanvasBackground(ctx, fill, { W, H, source: photo, sourceRect: photoRect, short, palette, limit });
}

/**
 * The camera around the photo at `contentRect`, and on a camera's "screen" the photo on
 * its display.
 * @returns {boolean} whether the camera shows the photo itself, and nothing more is drawn
 *   of it (drawImageNode)
 */
export function drawCamera(ctx, { contentRect, photo, photoRect = null, mockup }) {
  drawMockup(ctx, { asset: mockup.asset, spec: mockup.spec, contentRect, photo, photoRect, image: mockup.image });
  return mockupHidesPhoto(mockup.spec);
}

/** The photo at `contentRect` of the artboard's W × H: its shadow, its inner border (no wider
 *  than the margin of its side), its rounded corners, the photo. */
export function drawImageNode(ctx, { W, H, contentRect, short, photo, photoRect = null, photoStyle }) {
  const { x, y, width, height } = contentRect;
  const border = innerBorderPx(photoStyle, short, { top: y, right: W - x - width, bottom: H - y - height, left: x });
  drawPhotoShadow(ctx, contentRect, photoStyle, short, border);
  drawInnerBorder(ctx, contentRect, photoStyle, short, border);
  ctx.save();
  clipToPhoto(ctx, contentRect, photoStyle, short);
  const r = photoRect ?? { x: 0, y: 0, width: photo.naturalWidth || photo.width, height: photo.naturalHeight || photo.height };
  ctx.drawImage(
    photo,
    r.x, r.y, r.width, r.height,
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
 * @param {number} o.short        the photo's short edge there: what the blur, the
 *   corners, the shadow and the inner border are fractions of
 * @param {CanvasImageSource} o.photo  the content, already cut and graded
 * @param {object|null} [o.photoRect]  the part of `photo` that is the photo, its px
 *   ({ x, y, width, height }): all of it where not given. The split tool's under a LUT is
 *   graded of the whole pixels around a cut at fractions of them (canvas2d.cutPicture)
 * @param {object|null} o.fill    the artboard's (shared/editDocument.mjs), null for none, as
 *   drawCanvasBackground takes it
 * @param {object|null} [o.photoStyle]  the photo's
 * @param {object|null} [o.mockup]  { asset, spec, image }, as drawMockup takes them
 * @param {object} [o.palette]    the photo's colours, as drawCanvasBackground takes them
 * @param {object} [o.limit]      how large a canvas draws (canvasLimit.js), as drawCanvasBackground
 *   takes it
 */
export function composeArtboard(ctx, { W, H, contentRect, short, photo, photoRect = null, fill, photoStyle, mockup = null, palette, limit }) {
  drawFill(ctx, { W, H, short, photo, photoRect, fill, palette, limit });
  // On a camera's "screen" the photo plays back on its display instead.
  if (mockup && drawCamera(ctx, { contentRect, photo, photoRect, mockup })) return;
  drawImageNode(ctx, { W, H, contentRect, short, photo, photoRect, photoStyle });
}
