// A sticker's outline, one way for all who draw it: the save (drawLayers), the sticker
// library's bake (features/sticker/renderer/bakeOutline), the cut-out panel's preview
// (StickerPanel) and the stage (components/StickerOutlineCanvas). The picture is drawn
// 24 times about a circle as wide as the outline, and where any of them has ink is the
// outline's colour; the picture goes over it (docs/edit-document.md, 6.7).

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

// The picture in `box`: at its own size where the box has none.
function drawPicture(ctx, image, { x, y, width, height }) {
  if (width === undefined) ctx.drawImage(image, x, y);
  else ctx.drawImage(image, x, y, width, height);
}

// The outline's shape, in the colour, on all of ctx's canvas.
function stampAndTint(ctx, image, box, px, color) {
  for (const { dx, dy } of OFFSETS) drawPicture(ctx, image, { ...box, x: box.x + dx * px, y: box.y + dy * px });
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

/** The outline alone, as drawOutlined has it, on all of ctx's canvas, which has nothing
 *  else: the stage, where the picture over it is an <img>. */
export function drawOutline(ctx, image, box, { px, color }) {
  if (!(px > 0)) return;
  stampAndTint(ctx, image, box, px, color);
  ctx.globalCompositeOperation = "source-over";
}

// As artboardBacking's: the stage has no more than this to show. Past it the canvas is
// stretched.
const MAX_EDGE = 4096;
const MAX_PIXELS = 16e6;

/**
 * The canvas for the outline of a picture shown `width` × `height` px on screen: as many
 * pixels as the screen has there (dpr), up to MAX_EDGE on a side and MAX_PIXELS in all.
 * { W, H, scale, pad, px, box }: its size, its pixels a px on screen, how far it reaches
 * past the picture, the outline's width and where the picture is on it, in its pixels.
 */
export function outlineBacking({ width, height, outlineWidth, pictureWidth, dpr = 1, maxEdge = MAX_EDGE, maxPixels = MAX_PIXELS }) {
  const at = (scale) => {
    const px = outlinePxAt(outlineWidth, width * scale, pictureWidth);
    const pad = outlinePad(px);
    const W = Math.max(1, Math.ceil(width * scale + 2 * pad));
    const H = Math.max(1, Math.ceil(height * scale + 2 * pad));
    return { W, H, scale, pad, px, box: { x: pad, y: pad, width: width * scale, height: height * scale } };
  };
  const within = ({ W, H }) => Math.min(1, maxEdge / Math.max(W, H), Math.sqrt(maxPixels / (W * H)));
  let made = at(dpr);
  // The room for the outline is not all in proportion: another try, a little under.
  for (let tries = 0; tries < 4 && within(made) < 1; tries++) made = at(made.scale * within(made) * 0.999);
  return made;
}
