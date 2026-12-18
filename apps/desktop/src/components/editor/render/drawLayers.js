// Layer renderer — turns layer state (text + sticker) into pixels on a canvas
// context. Pure: takes everything it needs as args, no React, no globals
// (loadLayerFonts, which a caller awaits before drawing, reads document.fonts,
// and layerDrawer's loadLayerPictures loads pictures).
// The render plan's canvas executor draws a document's nodes with it (drawables.js,
// executors/canvas2d.js): the saves and the Frame panel's thumbnails. A text's or a
// sticker's picture past what a canvas draws is drawn as the part of it that lands on the
// canvas, or not at all (layerCut.js): never as a canvas that draws nothing.

import { drawScrim, hexToRgba, scratchCanvas } from "./canvasHelpers";
import { textBgRadius } from "./frameBackdrop";
import { getBgPadding, applyTextCase } from "../textState";
import { drawWithShadows, shadowReach, stickerShadows, textShadows } from "./layerShadows";
import { drawOutlined, outlinePad, outlinePxAt } from "./stickerOutline";
import { isEmptyCut, layerCut } from "./layerCut";
import { loadStickers } from "./stickerPictures";

/**
 * Draw a list of text + sticker layers onto a canvas context.
 * Throws LayerTooLarge (layerCut.js) for a layer whose part on the canvas is itself past
 * what a canvas draws.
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
      drawStickerLayer(ctx, scale, px, py, canvasWidth, canvasHeight, layer, stickerImageCache);
      continue;
    }

    drawTextLayer(ctx, scale, px, py, { width: canvasWidth, height: canvasHeight }, layer);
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

function drawStickerLayer(ctx, scale, px, py, canvasWidth, canvasHeight, layer, stickerImageCache) {
  const img = stickerImageCache?.get(layer.stickerPath);
  if (!img || !img.complete || img.naturalWidth === 0) return;

  const widthPx = (layer.scale ?? 0.4) * canvasWidth;
  const aspect = img.naturalHeight / img.naturalWidth;
  const heightPx = widthPx * aspect;
  // outlineWidth is "px at sticker natural resolution"; scale to display.
  const outlinePx = outlinePxAt(layer.outlineWidth || 0, widthPx, img.naturalWidth);
  const pad = outlinePad(outlinePx);
  const offW = Math.ceil(widthPx + pad * 2);
  const offH = Math.ceil(heightPx + pad * 2);
  const shadows = stickerShadows(layer, scale);
  // Past what a canvas draws, the part that lands on the target; none of it there, nothing.
  const cut = layerCut(
    { x: -widthPx / 2 - pad, y: -heightPx / 2 - pad, width: offW, height: offH },
    { x: px, y: py, rotation: layer.rotation }, { width: canvasWidth, height: canvasHeight },
    { reach: shadows.length ? shadowReach(shadows) : 0 },
  );
  if (isEmptyCut(cut)) return;

  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.globalAlpha = (layer.opacity ?? 100) / 100;

  // Composite outline + sticker onto an offscreen canvas first, so the glow
  // and the shadow are those of the COMBINED silhouette (not separate halos).
  // A cut: a canvas its size, the sticker moved onto it (the outline's mask is as large).
  const off = scratchCanvas(ctx, cut ? cut.width : offW, cut ? cut.height : offH);
  const offCtx = off.getContext("2d");
  drawOutlined(offCtx, img, { x: cut ? pad - cut.x : pad, y: cut ? pad - cut.y : pad, width: widthPx, height: heightPx }, {
    px: outlinePx,
    color: hexToRgba(layer.outlineColor || "#ffffff", (layer.outlineOpacity ?? 100) / 100),
    scratch: (width, height) => scratchCanvas(ctx, width, height),
  });

  const x = -widthPx / 2 - pad, y = -heightPx / 2 - pad;
  drawWithShadows(ctx, off, cut ? x + cut.x : x, cut ? y + cut.y : y, shadows);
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

function drawTextLayer(ctx, scale, px, py, target, layer) {
  ctx.save();
  ctx.translate(px, py);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);

  const fontSize = layer.fontSize * scale;
  ctx.font = layerFont(layer, fontSize);
  ctx.textAlign = layer.align;
  ctx.textBaseline = "middle";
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
  let alignOffsetX = 0;
  if (layer.align === "left") alignOffsetX = tw / 2;
  else if (layer.align === "right") alignOffsetX = -tw / 2;

  // Stroke + fill on an offscreen canvas, whose glow and shadow are drawn from
  // the merged glyph silhouette (matches CSS text-shadow + paint-order), not
  // from the stroke ring alone (a hollow shape).
  const strokeLW = (layer.strokeEnabled && layer.strokeWidth > 0) ? layer.strokeWidth * scale * 2 : 0;
  const padX = Math.ceil(strokeLW + 4);
  // Each line's glyphs can extend ~0.6em above/below the line's vertical
  // center (ascent 0.85 / descent 0.35 around the middle baseline), which can
  // overflow the line box when lineHeight < 1.2 — pad by glyph extent, not
  // line box. For one line at lineHeight 1.2 this matches the old constant.
  const padY = Math.ceil(strokeLW + 4 + fontSize * 0.6);
  const offW = Math.ceil(tw + padX * 2);
  const offH = Math.ceil((lines.length - 1) * lineH + padY * 2);
  let offX;
  if (layer.align === "left") offX = padX;
  else if (layer.align === "right") offX = offW - padX;
  else offX = offW / 2;
  const offY = offH / 2;
  const shadows = textShadows(layer, scale);
  // Past what a canvas draws, the part that lands on the target; none of it there, the
  // background alone. Worked out before anything is drawn: where even that is too large,
  // the target is left as it was.
  let cut;
  try {
    cut = layerCut(
      { x: alignOffsetX - offX, y: -offY, width: offW, height: offH },
      { x: px, y: py, rotation: layer.rotation }, target,
      { reach: shadows.length ? shadowReach(shadows) : 0 },
    );
  } catch (error) {
    ctx.restore();
    throw error;
  }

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

  if (isEmptyCut(cut)) {
    ctx.restore();
    return;
  }

  // A cut: a canvas its size, the whole block's px moved onto it by whole px.
  const off = scratchCanvas(ctx, cut ? cut.width : offW, cut ? cut.height : offH);
  const offCtx = off.getContext("2d");
  offCtx.font = ctx.font;
  offCtx.textAlign = layer.align;
  offCtx.textBaseline = "middle";
  offCtx.imageSmoothingQuality = "high";
  if ("letterSpacing" in offCtx) offCtx.letterSpacing = `${letterSpacing}px`;
  if (cut) offCtx.translate(-cut.x, -cut.y);

  const lineY = (i) => offY + (i - (lines.length - 1) / 2) * lineH;

  if (strokeLW > 0) {
    if (layer.strokeMode === "gradient") {
      const angleRad = ((layer.strokeGradAngle ?? 90) * Math.PI) / 180;
      const dx = Math.sin(angleRad);
      const dy = -Math.cos(angleRad);
      const halfDiag = (Math.abs(dx) * tw + Math.abs(dy) * th) / 2;
      const gx = dx * halfDiag;
      const gy = dy * halfDiag;
      const grad = offCtx.createLinearGradient(offX - gx, offY - gy, offX + gx, offY + gy);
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
    const grad = offCtx.createLinearGradient(offX - gx, offY - gy, offX + gx, offY + gy);
    grad.addColorStop(0, hexToRgba(layer.gradientFrom, (layer.gradientFromOpacity ?? 100) / 100));
    grad.addColorStop(1, hexToRgba(layer.gradientTo, (layer.gradientToOpacity ?? 100) / 100));
    offCtx.fillStyle = grad;
  } else {
    offCtx.fillStyle = hexToRgba(layer.fillColor, (layer.fillOpacity ?? 100) / 100);
  }
  lines.forEach((ln, i) => { if (ln) offCtx.fillText(ln, offX, lineY(i)); });

  // Underline / strikethrough — canvas has no text-decoration, so draw the
  // rules by hand with the same fillStyle (solid or gradient) as the glyphs.
  // Offsets mirror the CSS the preview uses: middle baseline sits ~0.25em
  // below the line's vertical center; underline hangs 0.06em below the
  // baseline, line-through crosses ~0.3em above it.
  if (layer.underline || layer.strikethrough) {
    const thick = Math.max(2, fontSize * 0.04);
    lines.forEach((ln, i) => {
      const w = lineWidths[i];
      if (!w) return;
      const yi = lineY(i);
      const xs = layer.align === "left" ? offX : layer.align === "right" ? offX - w : offX - w / 2;
      if (layer.underline) offCtx.fillRect(xs, yi + fontSize * 0.25 + Math.max(2, fontSize * 0.06), w, thick);
      if (layer.strikethrough) offCtx.fillRect(xs, yi - fontSize * 0.05 - thick / 2, w, thick);
    });
  }

  ctx.globalAlpha = layer.opacity / 100;
  const x = alignOffsetX - offX, y = -offY;
  drawWithShadows(ctx, off, cut ? x + cut.x : x, cut ? y + cut.y : y, shadows);

  ctx.restore();
}
