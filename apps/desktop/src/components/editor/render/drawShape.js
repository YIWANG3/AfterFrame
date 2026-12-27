// A shape (a rectangle, an ellipse, a line, …: ../shapes.js) drawn on a canvas: the file's
// (drawLayers.js) and the stage's (layerCompositor.js), both straight on the target and at its
// density, so that its edges are sharp at any zoom. Nothing of one is kept.
//
// Its stroke is inside its outline, and what is over the outline's edge is one colour there: a
// shape filled and stroked is drawn on a canvas of its own first, both past the outline, and cut
// to it, or the fill would show as a thin line round the stroke. So is one that casts a shadow,
// which falls from the two together, and one of both that is seen through.
//
// Units are layerRaster.js's: the target's px, and sizes against a target 1920 px wide.

import { isLine } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { cornerRadii, cornersOf, lineStrokes, shapeSize, strokeOf } from "../shapes";
import { GRADIENT_ANGLE } from "../textState";
import { angledGradientAbout, hexToRgba, releaseCanvasImage, scratchCanvasWith } from "./canvasHelpers";
import { shadowReach, stickerShadows } from "./layerShadows";
import { textFill } from "./layerRaster";

// The sharpest corner of a star or a triangle keeps its point.
const MITER = 40;

/** How large it is on a target `W` px wide, before it is turned, about its place. */
export function shapeBox(layer, W) {
  const { w, h } = shapeSize(layer);
  const [width, height] = [w, h].map((v) => (v * W) / 1920);
  return { x: -width / 2, y: -height / 2, width, height };
}

/** The box round all that it draws at (px, py), turned, with its shadow and a px more. */
export function shapeReach(layer, W, px, py) {
  const { x, y, width, height } = shapeBox(layer, W);
  const m = affine.mul(affine.translate(px, py), affine.rotateDeg(layer.rotation || 0));
  const box = affine.bbox(affine.quad(m, { x, y, w: width, h: height }));
  const shadows = stickerShadows(layer, W / 1920);
  const by = 1 + (shadows.length ? shadowReach(shadows) : 0);
  return { x: box.x - by, y: box.y - by, width: box.w + 2 * by, height: box.h + 2 * by };
}

// Its outline as the context's path, w × h about 0, 0.
function trace(ctx, layer, w, h, scale) {
  ctx.beginPath();
  const corners = cornersOf(layer, w, h);
  if (!corners) {
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    return;
  }
  const radii = cornerRadii(corners, (layer.cornerRadius ?? 0) * scale);
  const last = corners.at(-1);
  ctx.moveTo((last[0] + corners[0][0]) / 2, (last[1] + corners[0][1]) / 2);
  corners.forEach(([x, y], i) => {
    if (!radii[i]) ctx.lineTo(x, y);
    else ctx.arcTo(x, y, ...corners[(i + 1) % corners.length], radii[i]);
  });
  ctx.closePath();
}

function fillPaint(ctx, layer, w, h) {
  const { gradient, stops } = textFill(layer);
  const [from, to] = stops.map(({ color, opacity }) => hexToRgba(color, opacity / 100));
  if (!gradient) return from;
  const paint = angledGradientAbout(ctx, layer.gradientAngle ?? GRADIENT_ANGLE, w, h, 0, 0);
  paint.addColorStop(0, from);
  paint.addColorStop(1, to);
  return paint;
}
const strokePaint = (layer) => hexToRgba(layer.strokeColor || "#ffffff", (layer.strokeOpacity ?? 100) / 100);

// What of it there is to draw: a stroke as wide as it is on the target, 0 for none, and a fill.
const partsOf = (layer, scale) => ({ stroke: strokeOf(layer) * scale, isFilled: !isLine(layer) && layer.fillEnabled !== false });

// It alone at (px, py), opaque: neither its shadow nor its opacity.
function paint(ctx, layer, W, px, py) {
  const scale = W / 1920;
  const { width: w, height: h } = shapeBox(layer, W);
  const { stroke, isFilled } = partsOf(layer, scale);
  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.miterLimit = MITER;
  if (isLine(layer)) {
    // One path of the line and its head: where they meet it is no less clear than elsewhere.
    const { from, to, head } = lineStrokes(layer, w, stroke);
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.lineTo(...to);
    if (head) {
      ctx.moveTo(...head[0]);
      ctx.lineTo(...head[1]);
      ctx.lineTo(...head[2]);
    }
    ctx.strokeStyle = strokePaint(layer);
    ctx.lineWidth = stroke;
    ctx.stroke();
  } else if (isFilled && stroke) {
    // On its own canvas (drawShape): past its outline, and cut to it.
    ctx.fillStyle = fillPaint(ctx, layer, w, h);
    ctx.fillRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4);
    trace(ctx, layer, w, h, scale);
    ctx.strokeStyle = strokePaint(layer);
    ctx.lineWidth = 2 * stroke;
    ctx.stroke();
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "#000000";
    ctx.fill();
  } else if (isFilled) {
    ctx.fillStyle = fillPaint(ctx, layer, w, h);
    trace(ctx, layer, w, h, scale);
    ctx.fill();
  } else {
    trace(ctx, layer, w, h, scale);
    ctx.clip();
    ctx.strokeStyle = strokePaint(layer);
    ctx.lineWidth = 2 * stroke;
    ctx.stroke();
  }
  ctx.restore();
}

// What of the context's own px there are, in the px it is drawn in now: a group's canvas is
// drawn on in the stage's (moved, and nothing else).
function areaOf(ctx) {
  const { e = 0, f = 0 } = ctx.getTransform?.() ?? {};
  return [-e, -f, ctx.canvas.width - e, ctx.canvas.height - f];
}
const grown = ([x0, y0, x1, y1], by) => [x0 - by, y0 - by, x1 + by, y1 + by];
const wholePx = ([x0, y0, x1, y1]) => [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)];
const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const isEmpty = ([x0, y0, x1, y1]) => !(x1 > x0 && y1 > y0);

// `draw(c, x, y)` on a canvas of its own as large as `cut` (whole px of ctx), its corner at x, y.
function apart(ctx, cut, draw) {
  const canvas = scratchCanvasWith(ctx.getContextAttributes?.(), cut[2] - cut[0], cut[3] - cut[1]);
  draw(canvas.getContext("2d"), cut[0], cut[1]);
  return canvas;
}

// `canvas` at (x, y) with the shadow it casts under it. A canvas's shadow is cast in its own px,
// whatever it is turned by: the shape's shadow turns with it.
function drawCast(ctx, canvas, x, y, { x: dx, y: dy, std, color }, rotation) {
  const [ox, oy] = affine.apply(affine.rotateDeg(rotation || 0), [dx, dy]);
  ctx.save();
  Object.assign(ctx, { shadowColor: color, shadowBlur: 2 * std, shadowOffsetX: ox, shadowOffsetY: oy });
  ctx.drawImage(canvas, x, y);
  ctx.restore();
}

/**
 * A shape drawn on `ctx` with its middle at (px, py), for a target `W` px wide.
 * @param {object} layer  a drawn node (drawables.js)
 * @returns {{ x, y, width, height }} its box on ctx before it is turned
 */
export function drawShape(ctx, layer, W, px, py) {
  const own = shapeBox(layer, W);
  const box = { x: px + own.x, y: py + own.y, width: own.width, height: own.height };
  const { stroke, isFilled } = partsOf(layer, W / 1920);
  const opacity = Math.min(1, Math.max(0, (layer.opacity ?? 100) / 100));
  if (!(own.width > 0 && own.height > 0) || !(stroke || isFilled) || !opacity) return box;

  const [shadow] = stickerShadows(layer, W / 1920);
  if (!shadow && !(stroke && isFilled)) {
    ctx.save();
    ctx.globalAlpha = opacity;
    paint(ctx, layer, W, px, py);
    ctx.restore();
    return box;
  }

  const area = areaOf(ctx);
  // As far as what is past the target casts a shadow into it.
  const by = shadow ? shadowReach([shadow]) : 0;
  const reach = shapeReach({ ...layer, shadow: false }, W, px, py);
  const all = [reach.x, reach.y, reach.x + reach.width, reach.y + reach.height];
  const cut = wholePx(meet(all, grown(area, by)));
  if (isEmpty(cut)) return box;
  const alone = apart(ctx, cut, (c, x, y) => paint(c, layer, W, px - x, py - y));
  if (shadow && opacity < 1) {
    // Seen through as one: the shadow is not seen through the shape.
    const both = wholePx(meet(grown(all, by), area));
    if (!isEmpty(both)) {
      const cast = apart(ctx, both, (c, x, y) => drawCast(c, alone, cut[0] - x, cut[1] - y, shadow, layer.rotation));
      drawFaint(ctx, cast, both, opacity);
      releaseCanvasImage(cast);
    }
  } else if (shadow) drawCast(ctx, alone, cut[0], cut[1], shadow, layer.rotation);
  else drawFaint(ctx, alone, cut, opacity);
  releaseCanvasImage(alone);
  return box;
}

function drawFaint(ctx, canvas, [x, y], opacity) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.drawImage(canvas, x, y);
  ctx.restore();
}
