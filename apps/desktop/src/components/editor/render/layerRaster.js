// A text or sticker layer drawn as the file draws it (drawLayers.js), in three steps
// (R5's C2), so that the stage can keep the middle one's picture and only place it:
//
//   beginLayer(ctx, layer, W, px, py)   on the target: its place and turn, a sticker's
//     opacity, a text's font and its background; what the next step needs of the target
//   rasterLayer(layer, W, head)         on canvases of its own only: the text's glyphs or
//     the sticker with its outline, and its glow and shadows pressed under it
//   finishLayer(ctx, raster, layer, px, py)   on the target: a text's opacity, the picture
//     drawn, the target put back
//
// The file's drawing (drawLayersOnCanvas, and canvas2d's paintLayers through it) calls the
// three in this order and lets go of what it drew from: the calls it makes, to the canvas
// and to every canvas it makes, are those it made in one go before (testing/
// layerRaster.calls.json, saveCorpus.calls.json, stickerOutline.calls.json). One thing
// keeps that order: a text's opacity is set on the target between its glyphs and the
// pressing of its shadows, so the file asks rasterLayer not to press (`press: false`) and
// finishLayer presses what is not pressed yet, after the opacity, as the file always did.
// The stage's compositor (layerCompositor.js) presses in rasterLayer, keeps what it gets,
// and draws it again with beginLayer and finishLayer alone: nothing is drawn on any other
// canvas then. The pixels are the same either way: pressing draws on its own canvases.
// A picture past what a canvas draws (layerCut.js) the file draws as the part of it that
// lands on the target: beginLayer works a text's out (`cutTo`) before its background, the
// file a sticker's (fileCutOf) before beginLayer, and finishLayer presses its shadows
// (`pressCut`). Every picture that fits is drawn whole, its calls as they were.
//
// Units are the target's px; a layer's places are fractions of the target, its sizes
// against a target 1920 px wide (drawables.js).

import { angledGradientAbout, drawScrim, hexToRgba, paintedAlpha, scratchCanvasWith } from "./canvasHelpers";
import { textBgRadius } from "./frameBackdrop";
import { GRADIENT_ANGLE, fontWeightOf, getBgPadding, applyTextCase, withDrawnFill } from "../textState";
import { drawPressed, pressShadows, pressedBox, shadowReach, stickerShadows, textShadows } from "./layerShadows";
import { layerCut } from "./layerCut";
import { drawOutlined, outlinePad, outlinePxAt } from "./stickerOutline";

// How a text is laid out and drawn: as the page does (the stage's text, TextCanvas; R5's
// plan, 甲1 = B). Without it a canvas lays some faces out otherwise (Playfair Display and
// Caveat up to 2 % wider) and, on a canvas not in the page, draws with macOS's font
// smoothing, 11 to 58 % more ink than the page's.
export const TEXT_RENDERING = "geometricPrecision";

/**
 * Where a block of `count` lines has its lines' alphabetic baselines, as the page puts
 * them: each line's box `lineH` tall, the font's box (its ascent `ascent`, descent
 * `descent`) in the middle of it, the half of the leading left over floored and the
 * baseline on a whole pixel. Px from the block's top, of the size the font was measured at:
 * the page does this in device px, with the font at its device size (R5's C0, W1: 0 of
 * 2016 lines a device px off on the Mac, where the same in css px put half the lines at
 * dpr 2 one or two off). `exact`: neither floored nor rounded, to scale (laidOut's).
 */
export function lineBaselines(count, lineH, ascent, descent, { exact = false } = {}) {
  const half = (lineH - (ascent + descent)) / 2;
  if (exact) return Array.from({ length: count }, (_, i) => i * lineH + half + ascent);
  return Array.from({ length: count }, (_, i) => Math.round(i * lineH + Math.floor(half) + ascent));
}

// A text's measures laid out as the page does (lineBaselines), or, `layout` "exact", to
// scale: its baselines neither floored nor rounded, so that the same text at another
// density is the same picture made larger (the stage's stand-in, R5's C6: its shadows put
// under the glyphs drawn at the stage's density). Nothing else of it changes.
function laidOut(measured, layout) {
  if (layout !== "exact") return measured;
  const { lines, lineH, ascent, descent } = measured;
  return { ...measured, baselines: lineBaselines(lines.length, lineH, ascent, descent, { exact: true }) };
}

// The whole pixel nearest a place, the place settled to a millionth of a px first. A
// centred line whose picture is an odd number of px wide, on a whole pixel, is on a half
// one: a place come to a last bit short of it (356.99999999999994 for 357) must round to
// the same pixel as the place itself, not the one next to it.
const wholePixel = (v) => Math.round(Math.round(v * 1e6) / 1e6);

/** The canvas font a text layer is drawn with, at `fontSize` px. */
export function layerFont(layer, fontSize) {
  const fontStyle = layer.italic ? "italic" : "normal";
  const fontWeight = fontWeightOf(layer);
  return `${fontStyle} ${fontWeight} ${fontSize}px "${layer.fontFamily}", sans-serif`;
}

/** What a text layer is drawn in on a target `W` px wide: its size, the canvas's font and
 *  its letter spacing (tracking is an em fraction). */
export function textFont(layer, W) {
  const fontSize = layer.fontSize * (W / 1920);
  return { fontSize, font: layerFont(layer, fontSize), letterSpacing: `${(layer.tracking ?? 0) * fontSize}px` };
}

/**
 * How a text's lines measure on `ctx`, whose font, letter spacing and text rendering are
 * the text's (beginLayer's, or a canvas of the compositor's set as it sets them): its lines
 * as drawn (the case applied), each one's width, the block's (its widest line × the line
 * height × the lines), where its lines start against its middle, and its baselines.
 */
export function measureText(ctx, layer, fontSize) {
  // Multi-line: the layer's box is its widest line × (lineHeight × line count),
  // mirroring the DOM preview (white-space: pre, textAlign per line).
  const displayText = applyTextCase(layer.text, layer.textCase) || " ";
  const lines = displayText.split("\n");
  const lineH = fontSize * (layer.lineHeight ?? 1.2);
  const lineWidths = lines.map((ln) => (ln ? ctx.measureText(ln).width : 0));
  const tw = Math.max(...lineWidths);
  const th = lineH * lines.length;
  // The block is tw wide about the layer's x; a left-aligned line starts at its left
  // edge, a right-aligned one ends at its right (R5's C1: the two were the other way
  // round since c2fa1caa, the file's lines a whole block off the stage's).
  let alignOffsetX = 0;
  if (layer.align === "left") alignOffsetX = -tw / 2;
  else if (layer.align === "right") alignOffsetX = tw / 2;
  // The font's box, whatever the words: the page lays each line out by it. A browser that
  // does not give it (Firefox before 116) gets an em's, 0.8 up and 0.2 down: its lines a
  // little off the page's rather than none drawn.
  const metrics = ctx.measureText(lines.find(Boolean) ?? " ");
  const ascent = metrics.fontBoundingBoxAscent ?? fontSize * 0.8;
  const descent = metrics.fontBoundingBoxDescent ?? fontSize * 0.2;
  return { lines, lineH, lineWidths, tw, th, alignOffsetX, ascent, descent, baselines: lineBaselines(lines.length, lineH, ascent, descent) };
}

/** A sticker's picture where it can be drawn (loaded, of a size), or null: a layer without
 *  one is not drawn at all. */
export function pictureOf(layer, pictures) {
  const img = pictures?.get(layer.stickerPath);
  return img && img.complete && img.naturalWidth !== 0 ? img : null;
}

/**
 * A wash over its box (overlayRect), turned about the box's centre by its rotation: a
 * document's wash has one, 0 while the photo cannot be turned as a layer (docs/edit-
 * document.md 13.3, item 24). Drawn straight on the target, whole: not a picture kept.
 */
export function drawWash(ctx, layer, canvasWidth, canvasHeight) {
  const r = layer.overlayRect || { x: 0, y: 0, width: 1, height: 1 };
  const rect = { x: r.x * canvasWidth, y: r.y * canvasHeight, width: r.width * canvasWidth, height: r.height * canvasHeight };
  if (!layer.rotation) {
    drawScrim(ctx, layer, rect);
    return;
  }
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  drawScrim(ctx, layer, rect);
  ctx.restore();
}

// A text's background, on the target about the layer's place: not part of the picture
// kept, a fill each time it is drawn (R5's plan, 丙14).
function drawTextBackground(ctx, layer, fontSize, { tw, th }) {
  if (layer.bgMode !== "solid" && layer.bgMode !== "gradient") return;
  const pad = getBgPadding(layer);
  const padT = (fontSize * pad.top) / 100;
  const padR = (fontSize * pad.right) / 100;
  const padB = (fontSize * pad.bottom) / 100;
  const padL = (fontSize * pad.left) / 100;
  const bgOp = (layer.bgOpacity ?? 100) / 100;
  if (layer.bgMode === "gradient") {
    // Centred on the box's middle, ctx's (0, 0).
    const grad = angledGradientAbout(ctx, layer.bgGradAngle ?? GRADIENT_ANGLE, tw + padL + padR, th + padT + padB, 0, 0);
    grad.addColorStop(0, hexToRgba(layer.bgGradFrom ?? layer.bgColor ?? "#000", ((layer.bgGradFromOpacity ?? 100) / 100) * bgOp));
    grad.addColorStop(1, hexToRgba(layer.bgGradTo ?? "#fff", ((layer.bgGradToOpacity ?? 100) / 100) * bgOp));
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = hexToRgba(layer.bgColor, bgOp);
  }
  const bw = tw + padL + padR, bh = th + padT + padB;
  const r = textBgRadius(layer, bw, bh);
  ctx.beginPath();
  if (r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(-tw / 2 - padL, -th / 2 - padT, bw, bh, r);
  else ctx.rect(-tw / 2 - padL, -th / 2 - padT, bw, bh);
  ctx.fill();
}

/** Where a text's background reaches about its place, in the layer's own px (the box
 *  drawTextBackground fills), or null where it has none. */
export function textBackgroundBox(layer, fontSize, { tw, th }) {
  if (layer.bgMode !== "solid" && layer.bgMode !== "gradient") return null;
  const pad = getBgPadding(layer);
  const [padT, padR, padB, padL] = [pad.top, pad.right, pad.bottom, pad.left].map((p) => (fontSize * p) / 100);
  return { x: -tw / 2 - padL, y: -th / 2 - padT, width: tw + padL + padR, height: th + padT + padB };
}

/**
 * A text's head on `ctx`, as it is drawn on a target `W` px wide: its font, alignment,
 * baseline, text rendering and letter spacing, in that order. beginLayer's on the target;
 * the stage's compositor measures a text on a canvas of its own set by it (audit R5D-5: one
 * setting of the two). Returns textFont's { fontSize, font, letterSpacing }.
 */
export function setTextHead(ctx, layer, W) {
  const head = textFont(layer, W);
  ctx.font = head.font;
  ctx.textAlign = layer.align;
  ctx.textBaseline = "alphabetic";
  if ("textRendering" in ctx) ctx.textRendering = TEXT_RENDERING;
  if ("letterSpacing" in ctx) ctx.letterSpacing = head.letterSpacing;
  return head;
}

/**
 * The first step, on the target: save, the layer's place (`px`, `py`, target px) and turn;
 * a sticker's opacity; a text's font, alignment, baseline, text rendering and letter
 * spacing, its lines measured (unless `measured` is given: a picture kept has its own),
 * and its background. A sticker must have its picture (pictureOf): one without is not
 * begun. Gives what rasterLayer takes of the target: its font as it reads back, the
 * letter spacing, its context's options (`attrs`), and the measures. `cutTo` (the file's
 * target, { width, height }): a text's `cut` too, fileCutOf's, worked out before its
 * background; where it throws (LayerTooLarge) the target is restored first.
 */
export function beginLayer(ctx, layer, W, px, py, { measured = null, cutTo = null } = {}) {
  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
  const attrs = ctx.getContextAttributes?.();
  if (layer.type === "sticker") {
    ctx.globalAlpha = (layer.opacity ?? 100) / 100;
    return { attrs };
  }
  const { fontSize, letterSpacing } = setTextHead(ctx, layer, W);
  const text = measured ?? measureText(ctx, layer, fontSize);
  // The file's (`cutTo`, its target): worked out before anything is drawn, so that where
  // even the part on the target is too large the target is put back as it was.
  let cut = null;
  if (cutTo) {
    try {
      cut = fileCutOf(layer, W, px, py, cutTo, { measured: text });
    } catch (error) {
      ctx.restore();
      throw error;
    }
  }
  drawTextBackground(ctx, layer, fontSize, text);
  return { attrs, font: ctx.font, letterSpacing, measured: text, cut };
}

/**
 * The part of a layer's picture (pictureBox's canvas) that the file's target `target`
 * { width, height } gets, the layer at (`px`, `py`) on it, where the whole picture is past
 * what a canvas draws (layerCut.js): null where it fits, drawn whole; else whole px of the
 * picture's canvas, grown by how far its shadows reach, empty where none of it lands on the
 * target. Of `measured` (a text's, measureText's) or `picture` (a sticker's, pictureOf's).
 * @throws {LayerTooLarge} where that part does not fit either
 */
export function fileCutOf(layer, W, px, py, target, { measured, picture } = {}) {
  const { at, width, height } = pictureBox(layer, W, { measured, picture });
  const shadows = shadowsOf(layer, W);
  return layerCut({ x: at.x, y: at.y, width, height }, { x: px, y: py, rotation: layer.rotation }, target,
    { reach: shadows.length ? shadowReach(shadows) : 0 });
}

// A raster's shadows pressed under its picture (pressShadows), unless `press` is false or
// it is a cut (a stage piece's shadows are the compositor's to put under it, R5's C6; the
// file's part of a picture past what a canvas draws has them pressed by finishLayer,
// `pressCut`).
function pressed(raster, attrs, press) {
  if (!raster.shadows.length || !press || raster.cut) return { ...raster, below: null, pad: 0, k: 1, attrs };
  return { ...raster, ...pressShadows(raster.picture, raster.shadows, attrs), attrs };
}

// A text's offscreen: its size, where its lines start on it, and where it goes against the
// layer's place (the block's middle on the place), in the target's px.
function textGeometry(layer, W, measured) {
  const scale = W / 1920;
  const { tw, th, alignOffsetX, ascent, descent, baselines } = measured;
  const strokeLW = (layer.strokeEnabled && layer.strokeWidth > 0) ? layer.strokeWidth * scale * 2 : 0;
  const padX = Math.ceil(strokeLW + 4);
  // Above the block's top and below its foot: the stroke, and the font's box where it
  // reaches past the lines' boxes (a line height less than the font's box is tall). The
  // block's top is on a whole pixel of the offscreen, `padTop` down.
  const padTop = Math.ceil(strokeLW + 4 + Math.max(0, ascent - baselines[0]));
  const foot = Math.max(th, baselines.at(-1) + descent);
  const offW = Math.ceil(tw + padX * 2);
  const offH = padTop + Math.ceil(foot + strokeLW + 4);
  let offX;
  if (layer.align === "left") offX = padX;
  else if (layer.align === "right") offX = offW - padX;
  else offX = offW / 2;
  return { strokeLW, padTop, offW, offH, offX, at: { x: alignOffsetX - offX, y: -th / 2 - padTop } };
}

// A sticker's offscreen: the sticker `widthPx` wide with its outline round it, `rim` px.
function stickerGeometry(layer, W, img) {
  const widthPx = (layer.scale ?? 0.4) * W;
  const heightPx = widthPx * (img.naturalHeight / img.naturalWidth);
  // outlineWidth is "px at sticker natural resolution"; scale to display.
  const outlinePx = outlinePxAt(layer.outlineWidth || 0, widthPx, img.naturalWidth);
  const rim = outlinePad(outlinePx);
  return {
    widthPx, heightPx, outlinePx, rim, offW: Math.ceil(widthPx + rim * 2), offH: Math.ceil(heightPx + rim * 2),
    at: { x: -widthPx / 2 - rim, y: -heightPx / 2 - rim },
  };
}

// Where a picture `width` × `height` at `at` draws with its shadows pressed under it, as
// pressShadows makes them and drawPressed draws them.
function boxWith(at, width, height, shadows) {
  if (!shadows.length) return { x: at.x, y: at.y, width, height };
  const { pad, k, W, H } = pressedBox(width, height, shadows);
  return { x: at.x - pad, y: at.y - pad, width: W / k, height: H / k };
}

/**
 * The canvas rasterLayer draws a layer's glyphs (or a sticker with its outline) on, without
 * drawing it: `width` × `height`, `at` its corner about the layer's place, in the layer's
 * own px before it is turned (an unturned text's is put on a whole pixel: up to half a px off
 * it); and a text's first baseline about its place, `baseline` (null for a sticker). Of
 * `measured` (a text's, measureText's) or `picture` (a sticker's, pictureOf's), laid out as
 * `layout` says (rasterLayer's). The stage's compositor cuts a node past its cap out of it
 * (R5's C6): its shadows' box (layerBox) is larger, and this is not to be had back of that.
 */
export function pictureBox(layer, W, { measured, picture, layout } = {}) {
  if (layer.type === "sticker") {
    const { at, offW, offH } = stickerGeometry(layer, W, picture);
    return { width: offW, height: offH, at, baseline: null };
  }
  const laid = laidOut(measured, layout);
  const { at, offW, offH } = textGeometry(layer, W, laid);
  return { width: offW, height: offH, at, baseline: -laid.th / 2 + laid.baselines[0] };
}

/**
 * Where what rasterLayer makes of a layer draws, about its place, in the layer's own px
 * before it is turned (an unturned text's is put on a whole pixel: up to half a px off
 * it): its picture with its shadows. Not a text's background (textBackgroundBox): that is
 * not of the picture. Without drawing it: `measured` (a text's, measureText's) or
 * `picture` (a sticker's, pictureOf's).
 */
export function layerBox(layer, W, { measured, picture } = {}) {
  const { at, width, height } = pictureBox(layer, W, { measured, picture });
  return boxWith(at, width, height, shadowsOf(layer, W));
}

/** A layer's glow and shadows, as rasterLayer presses them, at a target `W` wide; or a node's of
 *  the document, whose picture is an "image", its sizes against that width. */
export function shadowsOf(layer, W) {
  const scale = W / 1920;
  return layer.type === "sticker" || layer.type === "image" ? stickerShadows(layer, scale) : textShadows(layer, scale);
}

/**
 * A text's fill as rasterText paints it: a gradient's two ends (`gradient`) or its one
 * colour, each `{ color, opacity }`, its opacity 0 to 100 as it is painted: the layer's (100
 * where it has none), and none for a fill that is off (the Ghost preset's: withDrawnFill's
 * "transparent", which hexToRgba paints clear at any alpha: its paintedAlpha). The one reading
 * of it: editedLook's fillNearlyClear reads how clear it is drawn here.
 */
export function textFill(layer) {
  const stop = (color, opacity) => ({ color, opacity: paintedAlpha(color, opacity ?? 100) });
  const { fillMode, fillColor } = withDrawnFill(layer);
  if (fillMode === "gradient") {
    return { gradient: true, stops: [stop(layer.gradientFrom, layer.gradientFromOpacity), stop(layer.gradientTo, layer.gradientToOpacity)] };
  }
  return { gradient: false, stops: [stop(fillColor, layer.fillOpacity)] };
}

// Stroke + fill on an offscreen canvas, whose glow and shadow are drawn from
// the merged glyph silhouette (matches CSS text-shadow + paint-order), not
// from the stroke ring alone (a hollow shape).
function rasterText(layer, W, { font, letterSpacing, attrs, measured: given, press, cut, layout }) {
  const scale = W / 1920;
  const fontSize = layer.fontSize * scale;
  const measured = laidOut(given, layout);
  const { lines, lineWidths, tw, th, alignOffsetX, baselines } = measured;
  const { strokeLW, padTop, offW, offH, offX, at } = textGeometry(layer, W, measured);

  // A cut (R5's C6): a canvas its size, the whole's px moved onto it by whole px; every
  // other call the whole's.
  const off = scratchCanvasWith(attrs, cut?.width ?? offW, cut?.height ?? offH);
  const offCtx = off.getContext("2d");
  if (cut) offCtx.translate(-cut.x, -cut.y);
  offCtx.font = font;
  offCtx.textAlign = layer.align;
  offCtx.textBaseline = "alphabetic";
  if ("textRendering" in offCtx) offCtx.textRendering = TEXT_RENDERING;
  offCtx.imageSmoothingQuality = "high";
  if ("letterSpacing" in offCtx) offCtx.letterSpacing = letterSpacing;

  const lineY = (i) => padTop + baselines[i];
  // The block's middle, where a gradient is centred, as the page's is on its box.
  const midX = offX - alignOffsetX;
  const midY = padTop + th / 2;

  if (strokeLW > 0) {
    if (layer.strokeMode === "gradient") {
      const grad = angledGradientAbout(offCtx, layer.strokeGradAngle ?? GRADIENT_ANGLE, tw, th, midX, midY);
      grad.addColorStop(0, hexToRgba(layer.strokeGradFrom ?? layer.strokeColor, (layer.strokeGradFromOpacity ?? 100) / 100));
      grad.addColorStop(1, hexToRgba(layer.strokeGradTo ?? "#000", (layer.strokeGradToOpacity ?? 100) / 100));
      offCtx.strokeStyle = grad;
    } else {
      offCtx.strokeStyle = layer.strokeColor;
    }
    offCtx.lineWidth = strokeLW;
    offCtx.lineJoin = "round";
    lines.forEach((ln, i) => { if (ln) offCtx.strokeText(ln, offX, lineY(i)); });
  }

  const fill = textFill(layer);
  if (fill.gradient) {
    const grad = angledGradientAbout(offCtx, layer.gradientAngle ?? GRADIENT_ANGLE, tw, th, midX, midY);
    fill.stops.forEach(({ color, opacity }, i) => grad.addColorStop(i, hexToRgba(color, opacity / 100)));
    offCtx.fillStyle = grad;
  } else {
    const [{ color, opacity }] = fill.stops;
    offCtx.fillStyle = hexToRgba(color, opacity / 100);
  }
  lines.forEach((ln, i) => { if (ln) offCtx.fillText(ln, offX, lineY(i)); });

  // Underline / strikethrough — canvas has no text-decoration, so draw the
  // rules by hand with the same fillStyle (solid or gradient) as the glyphs.
  // Offsets near the CSS the preview uses (text-underline-offset, TextCanvas):
  // the underline hangs 0.06em below the line's baseline, the line-through
  // crosses ~0.3em above it. Under hollow letters with a stroke they are drawn
  // in the stroke's: the fill's would show nothing of them.
  if (layer.underline || layer.strikethrough) {
    const thick = Math.max(2, fontSize * 0.04);
    if (strokeLW > 0 && fill.stops.every(({ opacity }) => !opacity)) offCtx.fillStyle = offCtx.strokeStyle;
    lines.forEach((ln, i) => {
      const w = lineWidths[i];
      if (!w) return;
      const yi = lineY(i);
      const xs = layer.align === "left" ? offX : layer.align === "right" ? offX - w : offX - w / 2;
      if (layer.underline) offCtx.fillRect(xs, yi + Math.max(2, fontSize * 0.06), w, thick);
      if (layer.strikethrough) offCtx.fillRect(xs, yi - fontSize * 0.3 - thick / 2, w, thick);
    });
  }

  // The offscreen goes at `at`: the block's middle on the layer's place (finishLayer puts
  // an unturned one on a whole pixel of the target).
  const shadows = shadowsOf(layer, W);
  return pressed({ kind: "text", picture: off, at, shadows, box: boxWith(at, offW, offH, shadows), W, measured: given, ...(cut && { cut }) }, attrs, press);
}

// Composite outline + sticker onto an offscreen canvas first, so the glow
// and the shadow are those of the COMBINED silhouette (not separate halos).
function rasterSticker(layer, W, { attrs, pictures, press, scratches, cut }) {
  const img = pictureOf(layer, pictures);
  if (!img) return null;
  const { widthPx, heightPx, outlinePx, rim, offW, offH, at } = stickerGeometry(layer, W, img);
  // A cut (R5's C6): a canvas its size, the picture moved onto it; not by a transform, the
  // outline's mask being as large as the canvas.
  const off = scratchCanvasWith(attrs, cut?.width ?? offW, cut?.height ?? offH);
  const offCtx = off.getContext("2d");
  drawOutlined(offCtx, img, { x: rim - (cut?.x ?? 0), y: rim - (cut?.y ?? 0), width: widthPx, height: heightPx }, {
    px: outlinePx,
    color: hexToRgba(layer.outlineColor || "#ffffff", (layer.outlineOpacity ?? 100) / 100),
    scratch: (width, height) => {
      const canvas = scratchCanvasWith(attrs, width, height);
      scratches?.push(canvas);
      return canvas;
    },
  });
  const shadows = shadowsOf(layer, W);
  return pressed({ kind: "sticker", picture: off, at, shadows, box: boxWith(at, offW, offH, shadows), W, ...(cut && { cut }) }, attrs, press);
}

/**
 * The second step, on canvases of its own only (it never reads the target: what it takes
 * of it comes in `head`, beginLayer's). A text's glyphs (or a sticker with its outline) on
 * a canvas the size of the block, `picture`, `at` its corner against the layer's place in
 * the layer's own px; and, where it has a glow or shadows and `press` is not false, the
 * lot pressed under it (pressShadows): `below`, `pad`, `k`; `box`, layerBox's. Null for a
 * sticker whose picture can't be drawn.
 * @param {object} head  { font, letterSpacing, attrs, measured } (a text's), { attrs };
 *   and `pictures`, path → picture, for a sticker; `press`; `scratches`, an array: the
 *   canvases a sticker's outline was drawn on are put in it, for the caller to let go of
 *   (the stage's compositor: each as large as the picture, kept till a GC otherwise).
 *   `cut` { x, y, width, height }, whole px of the picture's canvas (pictureBox's), past it
 *   too: only that part of it, on a canvas its size, never pressed (`cut` in what it gives;
 *   the stage's compositor's piece, R5's C6, or the file's part of a picture past what a
 *   canvas draws, fileCutOf's). The stage's compositor's alone: `layout` "exact", a text laid
 *   out to scale (laidOut)
 */
export function rasterLayer(layer, W, { font, letterSpacing, attrs, measured, pictures, press = true, scratches = null, cut = null, layout = null } = {}) {
  if (layer.type === "sticker") return rasterSticker(layer, W, { attrs, pictures, press, scratches, cut });
  return rasterText(layer, W, { font, letterSpacing, attrs, measured, press, cut, layout });
}

/**
 * The third step, on the target: a text's opacity, the shadows pressed if they are not yet
 * (the file's), the picture drawn with them under it, and the target restored. An unturned
 * text's picture on a whole pixel of the target: `px`, `py` are beginLayer's. `release`:
 * what was pressed let go of after (the file's: nothing is drawn from it again; one pressed
 * here is let go of whatever it says). `stretch`: a picture made for a target of another
 * width (raster.W), drawn that much larger about the layer's place, not on a whole pixel
 * (a picture kept, until one at this size is made). Returns where the picture's corner went
 * about the layer's place, in its own px before it is stretched: raster.at, an unturned
 * text's moved to the whole pixel (the stage's layer canvas reports the box drawn by it).
 * A cut (raster.cut, rasterLayer's) is drawn where that part of the whole picture would be:
 * the stage's piece with its shadows in it; with `pressCut` (the file's, fileCutOf's part)
 * its shadows pressed under it here, as a whole picture's are. The stage's compositor's
 * alone (R5's C6): `under` { raster, stretch }, a picture of the whole drawn first where the
 * cut is not (an even-odd clip), `stretch` as large about the place.
 */
export function finishLayer(ctx, raster, layer, px, py, { release = false, stretch = 1, under = null, pressCut = false } = {}) {
  if (raster.kind === "text") ctx.globalAlpha = layer.opacity / 100;
  let { x, y } = raster.at;
  if (stretch !== 1) {
    ctx.scale(stretch, stretch);
  } else if (raster.kind === "text" && !layer.rotation) {
    x = wholePixel(px + x) - px;
    y = wholePixel(py + y) - py;
  }
  if (raster.cut) {
    const at = { x: x + raster.cut.x, y: y + raster.cut.y, width: raster.cut.width, height: raster.cut.height };
    if (under) drawAround(ctx, under.raster, under.stretch / stretch, at);
    if (pressCut && raster.shadows.length) drawPressed(ctx, raster.picture, pressShadows(raster.picture, raster.shadows, raster.attrs), at.x, at.y, { release: true });
    else ctx.drawImage(raster.picture, at.x, at.y);
  } else if (!raster.shadows.length) {
    ctx.drawImage(raster.picture, x, y);
  } else if (raster.below) {
    drawPressed(ctx, raster.picture, raster, x, y, { release });
  } else {
    drawPressed(ctx, raster.picture, pressShadows(raster.picture, raster.shadows, raster.attrs), x, y, { release: true });
  }
  ctx.restore();
  return { x, y };
}

// `raster` drawn `k` times as large about the place (ctx's px those of the cut drawn after
// it), where `rect` (the cut, there) is not: nothing drawn twice, so that the layer's
// opacity is right on both.
function drawAround(ctx, raster, k, rect) {
  const { x, y } = raster.at;
  const { width, height } = raster.picture;
  const x0 = Math.min(x * k, rect.x) - 1, y0 = Math.min(y * k, rect.y) - 1;
  const x1 = Math.max((x + width) * k, rect.x + rect.width) + 1, y1 = Math.max((y + height) * k, rect.y + rect.height) + 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip("evenodd");
  ctx.scale(k, k);
  ctx.drawImage(raster.picture, x, y);
  ctx.restore();
}
