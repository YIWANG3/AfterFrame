// A sticker's outline, one way for all who draw it: the save and the stage's layer canvas
// (layerRaster, by drawLayers' calls), the sticker library's bake
// (features/sticker/renderer/bakeOutline) and the cut-out panel's preview (StickerPanel).
// The picture is drawn 24 times about a circle as wide as the outline, and where any of
// them has ink is the outline's colour; the picture goes over it (docs/edit-document.md,
// 6.7).

export const OUTLINE_STAMPS = 24;

/** The directions the picture is drawn in, one a 15°, as unit offsets { dx, dy }. */
export const OFFSETS = Object.freeze(Array.from({ length: OUTLINE_STAMPS }, (_, i) => {
  const ang = (i / OUTLINE_STAMPS) * Math.PI * 2;
  return Object.freeze({ dx: Math.cos(ang), dy: Math.sin(ang) });
}));

/** How much room an outline of `px` needs on each side of the picture, px. */
export const outlinePad = (px) => Math.ceil(px) + 4;

/** An outline of `outlineWidth` of the picture's own pixels, in px of the picture drawn
 *  `drawnWidth` wide; 0 for none. */
export const outlinePxAt = (outlineWidth, drawnWidth, pictureWidth) =>
  outlineWidth > 0 ? outlineWidth * (drawnWidth / pictureWidth) : 0;

// The picture in `box`: at its own size where the box has none. One that is edited draws itself
// (editedPicture.js).
function drawPicture(ctx, image, { x, y, width, height }, options) {
  if (image.draw) image.draw(ctx, { x, y, width: width ?? image.naturalWidth, height: height ?? image.naturalHeight }, options);
  else if (width === undefined) ctx.drawImage(image, x, y);
  else ctx.drawImage(image, x, y, width, height);
}

// The outline's shape, in the colour, on all of ctx's canvas.
function stampAndTint(ctx, image, box, px, color) {
  for (const { dx, dy } of OFFSETS) drawPicture(ctx, image, { ...box, x: box.x + dx * px, y: box.y + dy * px }, { silhouette: true });
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/**
 * The picture with its outline under it, on ctx, whose canvas has room for the outline
 * around `box` (outlinePad).
 * @param {object} box  { x, y, width, height } where the picture goes; without a width
 *   and a height, at its own size
 * @param {object} options
 *   px: the outline's width, px; none at 0
 *   color: a CSS colour, as given (fillStyle)
 *   scratch(width, height) → canvas: one to draw the outline on, as large as ctx's
 */
export function drawOutlined(ctx, image, box, { px, color, scratch }) {
  if (px > 0) {
    const mask = scratch(ctx.canvas.width, ctx.canvas.height);
    stampAndTint(mask.getContext("2d"), image, box, px, color);
    ctx.drawImage(mask, 0, 0);
  }
  drawPicture(ctx, image, box);
}
