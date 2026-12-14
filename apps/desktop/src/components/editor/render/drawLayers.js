// Layer renderer — turns layer state (text + sticker) into pixels on a canvas
// context. Pure: takes everything it needs as args, no React, no globals
// (loadLayerFonts, which a caller awaits before drawing, reads document.fonts,
// and layerDrawer's loadLayerPictures loads pictures).
// The render plan's canvas executor draws a document's nodes with it (drawables.js,
// executors/canvas2d.js): the saves and the Frame panel's thumbnails.

import { drawScrim, hexToRgba, scratchCanvas } from "./canvasHelpers";
import { textBgRadius } from "./frameBackdrop";
import { getBgPadding, applyTextCase } from "../textState";
import { drawWithShadows, stickerShadows, textShadows } from "./layerShadows";
import { drawOutlined, outlinePad, outlinePxAt } from "./stickerOutline";
import { loadStickers } from "./stickerPictures";

/**
 * Draw a list of text + sticker layers onto a canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} canvasWidth - in destination pixels
 * @param {number} canvasHeight - in destination pixels
 * @param {Array} layersToRender
 * @param {Map<string, HTMLImageElement>} stickerImageCache - pre-loaded sticker images keyed by path
 */
export function drawLayersOnCanvas(ctx, canvasWidth, canvasHeight, layersToRender, stickerImageCache) {
  const scale = canvasWidth / 1920;
  for (const layer of layersToRender) {
    if (layer.type === "overlay") {
      drawWash(ctx, layer, canvasWidth, canvasHeight);
      continue;
    }
    const px = layer.x * canvasWidth;
    const py = layer.y * canvasHeight;

    if (layer.type === "sticker") {
      drawStickerLayer(ctx, scale, px, py, canvasWidth, layer, stickerImageCache);
      continue;
    }

    drawTextLayer(ctx, scale, px, py, layer);
  }
}

// A wash over its box (overlayRect), turned about the box's centre by its rotation: a
// document's wash has one, 0 while the photo cannot be turned as a layer (docs/edit-
// document.md 13.3, item 24).
function drawWash(ctx, layer, canvasWidth, canvasHeight) {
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

/** drawLayersOnCanvas for a save that may be drawn later: with the stickers'
 *  pictures as they are now. One leaves the cache with the last layer that
 *  shows it (useStickerImageCache), and the save may still have that layer. One
 *  that was just added, or whose layer an undo brought back, may not be in the
 *  cache yet, or not loaded: what is drawn is waited for (loadLayerPictures). */
export function layerDrawer(stickerImageCache) {
  const pictures = new Map(stickerImageCache);
  return {
    loadLayerPictures: (layers) => loadStickers(layers, pictures),
    drawLayersToCtx: (ctx, width, height, layers) => drawLayersOnCanvas(ctx, width, height, layers, pictures),
  };
}

function drawStickerLayer(ctx, scale, px, py, canvasWidth, layer, stickerImageCache) {
  const img = stickerImageCache?.get(layer.stickerPath);
  if (!img || !img.complete || img.naturalWidth === 0) return;

  const widthPx = (layer.scale ?? 0.4) * canvasWidth;
  const aspect = img.naturalHeight / img.naturalWidth;
  const heightPx = widthPx * aspect;
  // outlineWidth is "px at sticker natural resolution"; scale to display.
  const outlinePx = outlinePxAt(layer.outlineWidth || 0, widthPx, img.naturalWidth);

  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.globalAlpha = (layer.opacity ?? 100) / 100;

  // Composite outline + sticker onto an offscreen canvas first, so the glow
  // and the shadow are those of the COMBINED silhouette (not separate halos).
  const pad = outlinePad(outlinePx);
  const offW = Math.ceil(widthPx + pad * 2);
  const offH = Math.ceil(heightPx + pad * 2);
  const off = scratchCanvas(ctx, offW, offH);
  const offCtx = off.getContext("2d");
  drawOutlined(offCtx, img, { x: pad, y: pad, width: widthPx, height: heightPx }, {
    px: outlinePx,
    color: hexToRgba(layer.outlineColor || "#ffffff", (layer.outlineOpacity ?? 100) / 100),
    scratch: (width, height) => scratchCanvas(ctx, width, height),
  });

  drawWithShadows(ctx, off, -widthPx / 2 - pad, -heightPx / 2 - pad, stickerShadows(layer, scale));
  ctx.restore();
}

// What drawLayersOnCanvas draws as text: every layer but overlays and stickers.
const isDrawnAsText = (layer) => layer?.type !== "overlay" && layer?.type !== "sticker";

// The canvas font a text layer is drawn with, at `fontSize` px.
function layerFont(layer, fontSize) {
  const fontStyle = layer.italic ? "italic" : "normal";
  const fontWeight = layer.fontWeight ?? (layer.bold ? 700 : 400);
  return `${fontStyle} ${fontWeight} ${fontSize}px "${layer.fontFamily}", sans-serif`;
}

/**
 * Load the font faces the text layers need, for their own characters, before
 * they are drawn. A canvas draws text whose face has not loaded in a system
 * fallback and only starts the load: a save straight after adding text on the
 * Crop tool (no layer on screen to load the font) or an agent's edit_asset
 * render came out in the fallback font (2026-11-29). Settles even when a face
 * fails to load; gives up after `timeoutMs` (a font on a network that hangs)
 * and the text is drawn with what has loaded, as before.
 * @param {Array} layers
 * @param {{ timeoutMs?: number }} [opts]
 */
export async function loadLayerFonts(layers, { timeoutMs = 5000 } = {}) {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.load) return;
  const jobs = [];
  for (const layer of layers || []) {
    if (!isDrawnAsText(layer)) continue;
    const text = applyTextCase(layer.text, layer.textCase) || " ";
    try {
      jobs.push(fonts.load(layerFont(layer, 16), text).catch(() => {}));
    } catch { /* a family name the font syntax can't take: drawn as before */ }
  }
  if (jobs.length === 0) return;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([Promise.all(jobs), timeout]);
  clearTimeout(timer);
}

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
 * dpr 2 one or two off).
 */
export function lineBaselines(count, lineH, ascent, descent) {
  const half = Math.floor((lineH - (ascent + descent)) / 2);
  return Array.from({ length: count }, (_, i) => Math.round(i * lineH + half + ascent));
}

// The whole pixel nearest a place, the place settled to a millionth of a px first. A
// centred line whose picture is an odd number of px wide, on a whole pixel, is on a half
// one: a place come to a last bit short of it (356.99999999999994 for 357) must round to
// the same pixel as the place itself, not the one next to it.
const wholePixel = (v) => Math.round(Math.round(v * 1e6) / 1e6);

function drawTextLayer(ctx, scale, px, py, layer) {
  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);

  const fontSize = layer.fontSize * scale;
  ctx.font = layerFont(layer, fontSize);
  ctx.textAlign = layer.align;
  ctx.textBaseline = "alphabetic";
  if ("textRendering" in ctx) ctx.textRendering = TEXT_RENDERING;
  // Optional tracking (em fraction). Chromium canvas supports letterSpacing;
  // measureText accounts for it, so width math below stays correct.
  const letterSpacing = (layer.tracking ?? 0) * fontSize;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${letterSpacing}px`;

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
  const baselines = lineBaselines(lines.length, lineH, ascent, descent);

  // Background
  if (layer.bgMode === "solid" || layer.bgMode === "gradient") {
    const pad = getBgPadding(layer);
    const padT = (fontSize * pad.top) / 100;
    const padR = (fontSize * pad.right) / 100;
    const padB = (fontSize * pad.bottom) / 100;
    const padL = (fontSize * pad.left) / 100;
    const bgOp = (layer.bgOpacity ?? 100) / 100;
    if (layer.bgMode === "gradient") {
      // CSS linear-gradient angle convention: 0deg = up, 90deg = right.
      // Direction vector for CSS angle θ is (sin θ, -cos θ).
      const angleRad = ((layer.bgGradAngle ?? 90) * Math.PI) / 180;
      const dx = Math.sin(angleRad);
      const dy = -Math.cos(angleRad);
      const halfDiag = (Math.abs(dx) * (tw + padL + padR) + Math.abs(dy) * (th + padT + padB)) / 2;
      const gx = dx * halfDiag;
      const gy = dy * halfDiag;
      const grad = ctx.createLinearGradient(-gx, -gy, gx, gy);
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

  // Stroke + fill on an offscreen canvas, whose glow and shadow are drawn from
  // the merged glyph silhouette (matches CSS text-shadow + paint-order), not
  // from the stroke ring alone (a hollow shape).
  const strokeLW = (layer.strokeEnabled && layer.strokeWidth > 0) ? layer.strokeWidth * scale * 2 : 0;
  const padX = Math.ceil(strokeLW + 4);
  // Above the block's top and below its foot: the stroke, and the font's box where it
  // reaches past the lines' boxes (a line height less than the font's box is tall). The
  // block's top is on a whole pixel of the offscreen, `padTop` down.
  const padTop = Math.ceil(strokeLW + 4 + Math.max(0, ascent - baselines[0]));
  const foot = Math.max(th, baselines.at(-1) + descent);
  const offW = Math.ceil(tw + padX * 2);
  const offH = padTop + Math.ceil(foot + strokeLW + 4);

  const off = scratchCanvas(ctx, offW, offH);
  const offCtx = off.getContext("2d");
  offCtx.font = ctx.font;
  offCtx.textAlign = layer.align;
  offCtx.textBaseline = "alphabetic";
  if ("textRendering" in offCtx) offCtx.textRendering = TEXT_RENDERING;
  offCtx.imageSmoothingQuality = "high";
  if ("letterSpacing" in offCtx) offCtx.letterSpacing = `${letterSpacing}px`;

  let offX;
  if (layer.align === "left") offX = padX;
  else if (layer.align === "right") offX = offW - padX;
  else offX = offW / 2;
  const lineY = (i) => padTop + baselines[i];
  // The block's middle, where a gradient is centred, as the page's is on its box.
  const midX = offX - alignOffsetX;
  const midY = padTop + th / 2;

  if (strokeLW > 0) {
    if (layer.strokeMode === "gradient") {
      const angleRad = ((layer.strokeGradAngle ?? 90) * Math.PI) / 180;
      const dx = Math.sin(angleRad);
      const dy = -Math.cos(angleRad);
      const halfDiag = (Math.abs(dx) * tw + Math.abs(dy) * th) / 2;
      const gx = dx * halfDiag;
      const gy = dy * halfDiag;
      const grad = offCtx.createLinearGradient(midX - gx, midY - gy, midX + gx, midY + gy);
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

  if (layer.fillMode === "gradient") {
    const angleRad = (layer.gradientAngle * Math.PI) / 180;
    const dx = Math.sin(angleRad);
    const dy = -Math.cos(angleRad);
    const halfDiag = (Math.abs(dx) * tw + Math.abs(dy) * th) / 2;
    const gx = dx * halfDiag;
    const gy = dy * halfDiag;
    const grad = offCtx.createLinearGradient(midX - gx, midY - gy, midX + gx, midY + gy);
    grad.addColorStop(0, hexToRgba(layer.gradientFrom, (layer.gradientFromOpacity ?? 100) / 100));
    grad.addColorStop(1, hexToRgba(layer.gradientTo, (layer.gradientToOpacity ?? 100) / 100));
    offCtx.fillStyle = grad;
  } else {
    offCtx.fillStyle = hexToRgba(layer.fillColor, (layer.fillOpacity ?? 100) / 100);
  }
  lines.forEach((ln, i) => { if (ln) offCtx.fillText(ln, offX, lineY(i)); });

  // Underline / strikethrough — canvas has no text-decoration, so draw the
  // rules by hand with the same fillStyle (solid or gradient) as the glyphs.
  // Offsets near the CSS the preview uses (text-underline-offset, TextCanvas):
  // the underline hangs 0.06em below the line's baseline, the line-through
  // crosses ~0.3em above it.
  if (layer.underline || layer.strikethrough) {
    const thick = Math.max(2, fontSize * 0.04);
    lines.forEach((ln, i) => {
      const w = lineWidths[i];
      if (!w) return;
      const yi = lineY(i);
      const xs = layer.align === "left" ? offX : layer.align === "right" ? offX - w : offX - w / 2;
      if (layer.underline) offCtx.fillRect(xs, yi + Math.max(2, fontSize * 0.06), w, thick);
      if (layer.strikethrough) offCtx.fillRect(xs, yi - fontSize * 0.3 - thick / 2, w, thick);
    });
  }

  // Where the offscreen goes: the block's middle on the layer's place. Not turned, on a
  // whole pixel of the target (as the page's text is on the screen's), so that it is not
  // drawn between two and blurred: round(x + origin) − origin, the target's origin 0
  // (wholePixel: the same pixel whatever the last bits of the place).
  let atX = alignOffsetX - offX;
  let atY = -th / 2 - padTop;
  if (!layer.rotation) {
    atX = wholePixel(px + atX) - px;
    atY = wholePixel(py + atY) - py;
  }
  ctx.globalAlpha = layer.opacity / 100;
  drawWithShadows(ctx, off, atX, atY, textShadows(layer, scale));

  ctx.restore();
}
