// A layer's glow and shadow in the saved file, drawn as the editor shows them
// (TextCanvas): a CSS filter chain, each drop-shadow() falling from everything
// before it in the chain, in the layer's own space (a turned layer's shadow
// turns with it), and the layer's opacity over the lot. Built from the
// canvas's own shadow, which every browser has (Safari has no ctx.filter).
//
// Blur radii: drop-shadow() takes the standard deviation itself, text-shadow
// and the canvas's shadowBlur twice that. `std` here is the deviation, in px.

import { hexToRgba, releaseCanvasImage, scratchCanvasWith } from "./canvasHelpers";

const glowShadows = (layer, scale) => {
  if (!layer.glow) return [];
  const glow = {
    x: 0, y: 0, std: (layer.glowBlur ?? 24) * scale,
    color: hexToRgba(layer.glowColor || "#ffd76a", (layer.glowOpacity ?? 80) / 100),
  };
  return Array.from({ length: layer.glowIntensity ?? 2 }, () => glow);
};

const ownShadow = (layer, scale, stdPerBlur) => ({
  x: (layer.shadowX || 0) * scale,
  y: (layer.shadowY || 0) * scale,
  std: (layer.shadowBlur || 0) * scale * stdPerBlur,
  color: hexToRgba(layer.shadowColor, (layer.shadowOpacity ?? 60) / 100),
});

/** A sticker's, in the order they are stacked: `filter: glow… shadow`. */
export function stickerShadows(layer, scale) {
  return [...glowShadows(layer, scale), ...(layer.shadow ? [ownShadow(layer, scale, 1)] : [])];
}

/** A text's: its text-shadow is part of what glows; a gradient fill, which is
 *  see-through to a text-shadow, has a drop-shadow() instead, after the glow. */
export function textShadows(layer, scale) {
  const glows = glowShadows(layer, scale);
  if (!layer.shadow) return glows;
  return layer.fillMode === "gradient"
    ? [...glows, ownShadow(layer, scale, 1)]
    : [ownShadow(layer, scale, 0.5), ...glows];
}

/** How far the shadows reach past the picture they fall from, px: four
 *  standard deviations of the blurs together, plus their offsets. */
export function shadowReach(shadows) {
  const std = Math.hypot(...shadows.map((s) => s.std));
  const offset = shadows.reduce((sum, s) => sum + Math.max(Math.abs(s.x), Math.abs(s.y)), 0);
  return Math.ceil(4 * std + offset) + 1;
}

// The canvases the shadows are stacked on are no bigger than this: a huge
// layer with a wide glow would get one the browser can't make, which draws
// nothing. Past it they are made smaller, blur being all they are for.
const MAX_SIDE = 12000;
const MAX_PIXELS = 64e6;

/** The scale the shadows of a w×h picture are stacked at: 1, or less for a
 *  picture too big for a canvas. */
export function shadowScale(w, h) {
  return Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
}

/**
 * The canvas pressShadows makes of a picture `width` × `height` with `shadows`: `pad` px
 * larger all round, `k` times as large (shadowScale), W × H px. Where what it makes draws,
 * without making it (layerRaster's layerBox; R5's C4b, audit R5D-13).
 * @returns {{ pad: number, k: number, W: number, H: number }}
 */
export function pressedBox(width, height, shadows) {
  const pad = shadowReach(shadows);
  const w = width + 2 * pad, h = height + 2 * pad;
  const k = shadowScale(w, h);
  return { pad, k, W: Math.max(1, Math.ceil(w * k)), H: Math.max(1, Math.ceil(h * k)) };
}

/**
 * `picture` (a canvas) with its shadows under it, on a canvas of its own (`below`), `pad`
 * px larger all round and `k` times as large (shadowScale). Draws on nothing but canvases
 * it makes, kept where a context of `attrs` (getContextAttributes()'s) is: one in memory,
 * or not. The first half of drawing a picture with its shadows; drawPressed is the other
 * (R5's C2: the stage keeps what is pressed and only draws it; layerRaster.js).
 * @param {Array<{ x: number, y: number, std: number, color: string }>} shadows
 * @returns {{ below: HTMLCanvasElement, pad: number, k: number }}
 */
export function pressShadows(picture, shadows, attrs) {
  const { pad, k, W, H } = pressedBox(picture.width, picture.height, shadows);
  const blank = () => {
    const c = scratchCanvasWith(attrs, W, H);
    const cx = c.getContext("2d");
    cx.imageSmoothingQuality = "high";
    return c;
  };
  let below = blank();
  below.getContext("2d").drawImage(picture, pad * k, pad * k, picture.width * k, picture.height * k);
  for (const s of shadows) {
    const next = blank();
    const nx = next.getContext("2d");
    nx.shadowColor = s.color;
    nx.shadowBlur = 2 * s.std * k;
    nx.shadowOffsetX = s.x * k;
    nx.shadowOffsetY = s.y * k;
    nx.drawImage(below, 0, 0);
    releaseCanvasImage(below);
    below = next;
  }
  return { below, pad, k };
}

/**
 * What pressShadows made of `picture`, drawn at (x, y) of ctx: `picture` over it, sharp,
 * where it was made smaller and is drawn opaque. ctx's transform and globalAlpha apply to
 * the whole. `release`: `below` let go of after.
 */
export function drawPressed(ctx, picture, { below, pad, k }, x, y, { release = false } = {}) {
  ctx.drawImage(below, 0, 0, below.width, below.height, x - pad, y - pad, below.width / k, below.height / k);
  // Made smaller, the picture itself went soft with its shadows: over it, sharp.
  if (k < 1 && ctx.globalAlpha === 1) ctx.drawImage(picture, x, y);
  if (release) releaseCanvasImage(below);
}
