// A photo on its artboard: the background, the camera it plays back on, its
// shadow, its rounded corners, its inner border and the photo. One function for the editor's
// preview (components/ArtboardCanvas.jsx), the saved file, the template
// thumbnails and the agent's apply_frame, so they can't drift apart. It works
// out no sizes and draws no layers; a scrim on the photo is the caller's, who
// knows whether it has one to draw on.

import { clipToPhoto, drawCanvasBackground, drawPhotoInnerBorder, drawPhotoShadow } from "./frameBackdrop";
import { drawMockup, mockupHidesPhoto } from "./mockupRender";

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 * @param {number} o.W            the artboard, ctx px
 * @param {number} o.H
 * @param {object} o.contentRect  where the photo goes, ctx px: { x, y, width, height }
 * @param {number} o.short        the photo's short edge there: what the blur,
 *   the corners and the shadow are fractions of
 * @param {object} [o.pad]        laid-out margins as fractions of the photo's short edge
 * @param {CanvasImageSource} o.photo  the content, already cut and graded
 * @param {object} [o.bg]         canvas.bg
 * @param {object|null} [o.photoStyle]  canvas.photo
 * @param {object|null} [o.mockup]  { asset, spec, image }, as drawMockup takes them
 * @param {object} [o.palette]    the photo's colours, as drawCanvasBackground takes them
 */
export function composeArtboard(ctx, { W, H, contentRect, short, pad, photo, bg, photoStyle, mockup = null, palette }) {
  drawCanvasBackground(ctx, bg, { W, H, source: photo, short, palette });
  if (mockup) {
    drawMockup(ctx, { asset: mockup.asset, spec: mockup.spec, contentRect, photo, image: mockup.image });
    // On a camera's "screen" the photo plays back on its display instead.
    if (mockupHidesPhoto(mockup.spec)) return;
  }
  drawPhotoShadow(ctx, contentRect, photoStyle, short);
  drawPhotoInnerBorder(ctx, contentRect, photoStyle, short, pad);
  ctx.save();
  clipToPhoto(ctx, contentRect, photoStyle, short);
  ctx.drawImage(
    photo,
    0, 0, photo.naturalWidth || photo.width, photo.naturalHeight || photo.height,
    contentRect.x, contentRect.y, contentRect.width, contentRect.height,
  );
  ctx.restore();
}
