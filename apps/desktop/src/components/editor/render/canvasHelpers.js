// Pure canvas / image helpers used by the editor render + export pipeline.
// No React, no closures — all inputs are passed explicitly.

import { fileName } from "../../../utils/format";
import { affine, d4FromLegacy, d4Matrix, rotatedBounds } from "../../../../shared/editGeometry.mjs";
import { exportExtension, mimeForExport } from "../../../../shared/formats.mjs";
import { DEFAULT_QUALITY } from "../../../../shared/saveQuality.mjs";

// The longest edge of the picture the editor works on (perf): the photo itself is read for what
// is saved, and for the sharp raster of a tight crop.
export const PREVIEW_MAX_EDGE = 2200;

// The most a canvas the editor keeps for a while is given, on a side and in all (R5's C4b,
// audit R5D-16): the artboard's backing on screen (artboardBacking.js) and each layer's
// picture (layerCompositor.js, R5's plan 丙13); past them it is drawn stretched. The layer
// canvas's own (stageLattice.js LAYER_CANVAS_PIXELS, of the viewport) is a budget of its own.
export const MAX_CANVAS_EDGE = 4096;
export const MAX_CANVAS_PIXELS = 16e6;

/** The alpha hexToRgba paints `color` at when asked for `alpha`, on the scale it is given
 *  in (0 to 1, or a layer's 0 to 100): none for "transparent", else `alpha`. What decides
 *  by how clear a colour is drawn reads it here (layerRaster's textFill, R5), so that it
 *  and the paint agree. */
export function paintedAlpha(color, alpha) {
  return color === "transparent" ? 0 : alpha;
}

export function hexToRgba(hex, alpha = 1) {
  // "transparent" is a fill that is off (textState.js's withDrawnFill): no colour at any
  // alpha (paintedAlpha). Parsed as hex it would be rgba(NaN,…), which the browser drops;
  // black at `alpha`, as it was until 2026-12-18, filled the Ghost preset's hollow letters
  // black on the stage and in the saved file.
  const a = paintedAlpha(hex, alpha);
  if (!hex || hex === "transparent") return `rgba(0,0,0,${a})`;
  const h = String(hex).replace("#", "");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// Parse a CSS color (#rgb / #rrggbb / #rrggbbaa / rgb() / rgba()) into
// { hex, opacity }. Frame templates declare their scrim stops as
// "rgba(0,0,0,0.5)" strings; the editor model wants hex + a separate 0-1 alpha.
export function parseCssColor(value, fallbackOpacity = 1) {
  const s = String(value ?? "").trim();
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (m) {
    const c = (n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0");
    return {
      hex: `#${c(m[1])}${c(m[2])}${c(m[3])}`,
      opacity: m[4] === undefined ? fallbackOpacity : Math.max(0, Math.min(1, Number(m[4]))),
    };
  }
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    const [, r, g, b] = s;
    return { hex: `#${r}${r}${g}${g}${b}${b}`.toLowerCase(), opacity: fallbackOpacity };
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return { hex: s.toLowerCase(), opacity: fallbackOpacity };
  if (/^#[0-9a-f]{8}$/i.test(s)) return { hex: s.slice(0, 7).toLowerCase(), opacity: parseInt(s.slice(7, 9), 16) / 255 };
  return { hex: "#000000", opacity: fallbackOpacity };
}

// ── Multi-stop gradients ────────────────────────────────────────────────────
// A gradient is { angle, stops: [{ pos: 0..1, color: "#hex", opacity: 0..1 }] }.
// The older two-stop shape { from, fromOpacity, to, toOpacity, angle } is still
// accepted everywhere (text layers only ever write that shape); when both are
// present `stops` wins. gradientStops() is the ONE place that resolves it, so
// canvas and CSS renderers can't disagree about what a gradient means.
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export function gradientStops(g, opts = {}) {
  const {
    fromDefault = "#ffffff", toDefault = "#000000",
    fromOpacityDefault = 1, toOpacityDefault = 1,
  } = opts;
  if (Array.isArray(g?.stops) && g.stops.length >= 2) {
    return g.stops
      .map((s, i) => ({
        pos: clamp01(s.pos ?? (i / (g.stops.length - 1))),
        color: s.color || "#000000",
        opacity: s.opacity == null ? 1 : clamp01(s.opacity),
      }))
      .sort((a, b) => a.pos - b.pos);
  }
  return [
    { pos: 0, color: g?.from || fromDefault, opacity: g?.fromOpacity ?? fromOpacityDefault },
    { pos: 1, color: g?.to || toDefault, opacity: g?.toOpacity ?? toOpacityDefault },
  ];
}

// Build a gradient value from an explicit stops array. Keeps the two-stop
// fields (from/to) in sync with the outermost stops so consumers that only
// read the legacy shape (text-layer field mapping, equality checks) still see
// a coherent value.
export function gradientWithStops(g, stops) {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    ...(g || {}),
    stops: sorted,
    from: first?.color, fromOpacity: first?.opacity,
    to: last?.color, toOpacity: last?.opacity,
  };
}

// Color at position `t` along the stops (linear interpolation) — used when the
// user inserts a stop mid-bar so it starts visually invisible.
export function gradientColorAt(stops, t) {
  const s = [...stops].sort((a, b) => a.pos - b.pos);
  if (!s.length) return { color: "#000000", opacity: 1 };
  if (t <= s[0].pos) return { color: s[0].color, opacity: s[0].opacity };
  if (t >= s[s.length - 1].pos) return { color: s[s.length - 1].color, opacity: s[s.length - 1].opacity };
  let i = 0;
  while (i < s.length - 1 && s[i + 1].pos < t) i++;
  const a = s[i], b = s[i + 1];
  const span = b.pos - a.pos || 1;
  const k = (t - a.pos) / span;
  const ca = parseCssColor(a.color).hex, cb = parseCssColor(b.color).hex;
  const ch = (h, o) => parseInt(h.slice(o, o + 2), 16);
  const mix = (o) => Math.round(ch(ca, o) + (ch(cb, o) - ch(ca, o)) * k).toString(16).padStart(2, "0");
  return { color: `#${mix(1)}${mix(3)}${mix(5)}`, opacity: a.opacity + (b.opacity - a.opacity) * k };
}

export function gradientToCss(g, opts) {
  const stops = gradientStops(g, opts);
  const list = stops.map((s) => `${hexToRgba(s.color, s.opacity)} ${Math.round(s.pos * 10000) / 100}%`).join(", ");
  return `linear-gradient(${g?.angle ?? 180}deg, ${list})`;
}

// A canvas linear gradient at a CSS angle (0deg = up, 90deg = right: along (sin θ,
// -cos θ)) across a W×H box centred on (cx, cy), edge to edge as CSS draws one, no
// stops yet: the one home for the angle→vector math, shared by the border background,
// overlay layers and a text's fill, stroke and background (layerRaster.js; R5's C4b,
// audit CR-2), on the stage and in the save.
export function angledGradientAbout(ctx, angle, W, H, cx, cy) {
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad), dy = -Math.cos(rad);
  const half = (Math.abs(dx) * W + Math.abs(dy) * H) / 2;
  return ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
}

// Canvas fillStyle for an angled linear gradient across a WxH box (angledGradientAbout,
// centred on it), 180deg by default. Accepts either gradient shape (see gradientStops).
export function angledLinearGradient(ctx, g, W, H, opts) {
  const grad = angledGradientAbout(ctx, g?.angle ?? 180, W, H, W / 2, H / 2);
  for (const s of gradientStops(g, opts)) grad.addColorStop(s.pos, hexToRgba(s.color, s.opacity));
  return grad;
}

// Canvas background (the border area) → a CSS value, for the border controls'
// swatch. Solid color or a linear gradient (same angle convention as text
// gradients: 0deg = up).
export function bgToCss(bg) {
  if (bg?.mode === "gradient" && bg.gradient) {
    return gradientToCss(bg.gradient, { fromDefault: "#ffffff", toDefault: "#000000" });
  }
  return bg?.color || "#ffffff";
}

// ── Overlay / scrim ─────────────────────────────────────────────────────────
// ONE model for "a wash over the photo", whether it came from a frame template
// (edge scrim: { edge, from, to, height } with rgba strings) or from the user's
// own overlay layer. Normalized shape:
//   { mode: "solid"|"gradient", color, opacity: 0-100,
//     gradient: { angle, stops },
//     edge: "bottom"|"top"|"left"|"right",
//     coverage: 0..1 }   // fraction of the photo the wash covers, measured
//                        // from `edge`; 1 = the whole photo
export const OVERLAY_EDGES = ["bottom", "top", "left", "right"];
// A template edge scrim's stops run inner (from) → the edge it hugs (to).
const OVERLAY_EDGE_ANGLE = { bottom: 180, top: 0, left: 270, right: 90 };
const OVERLAY_GRADIENT_DEFAULTS = {
  fromDefault: "#000000", toDefault: "#000000", fromOpacityDefault: 0, toOpacityDefault: 0.7,
};

function isLegacyEdgeScrim(scrim) {
  if (!scrim) return false;
  if (scrim.kind === "edge") return true;
  if (scrim.kind === "fill" || scrim.mode != null || scrim.coverage != null) return false;
  return scrim.height != null || typeof scrim.from === "string" || typeof scrim.to === "string";
}

export function normalizeScrim(scrim) {
  if (!scrim) return null;
  if (isLegacyEdgeScrim(scrim)) {
    const edge = OVERLAY_EDGES.includes(scrim.edge) ? scrim.edge : "bottom";
    const from = parseCssColor(scrim.from ?? "rgba(0,0,0,0)", 0);
    const to = parseCssColor(scrim.to ?? "rgba(0,0,0,0.5)", 0.5);
    return {
      mode: "gradient",
      color: to.hex,
      opacity: 100,
      gradient: gradientWithStops({ angle: OVERLAY_EDGE_ANGLE[edge] }, [
        { pos: 0, color: from.hex, opacity: from.opacity },
        { pos: 1, color: to.hex, opacity: to.opacity },
      ]),
      edge,
      coverage: Math.max(0.01, clamp01(scrim.height ?? 0.3)),
    };
  }
  const edge = OVERLAY_EDGES.includes(scrim.edge) ? scrim.edge : "bottom";
  const coverage = scrim.coverage == null ? 1 : Math.max(0.01, clamp01(scrim.coverage));
  const g = scrim.gradient || {};
  return {
    mode: scrim.mode === "solid" ? "solid" : "gradient",
    color: scrim.color ?? "#000000",
    opacity: scrim.opacity ?? 100,
    gradient: gradientWithStops({ angle: g.angle ?? 180 }, gradientStops(g, OVERLAY_GRADIENT_DEFAULTS)),
    edge,
    coverage,
  };
}

// The sub-rectangle of `rect` an overlay actually covers.
export function scrimCoverageRect(scrim, rect) {
  const s = normalizeScrim(scrim);
  if (!s || s.coverage >= 1) return { ...rect };
  const { x, y, width, height } = rect;
  switch (s.edge) {
    case "top": return { x, y, width, height: height * s.coverage };
    case "left": return { x, y, width: width * s.coverage, height };
    case "right": { const w = width * s.coverage; return { x: x + width - w, y, width: w, height }; }
    default: { const h = height * s.coverage; return { x, y: y + height - h, width, height: h }; }
  }
}

// Wash over the photo — keeps on-photo (overlay preset) text legible
// regardless of how bright the photo is at the edge, or dims the whole image.
// `rect` is the photo's rect on the target canvas. Shared by the frame engine,
// the unified save path and preset generation. Must stay pixel-identical to
// the live preview (scrimToCss + element opacity/geometry in TextCanvas).
export function drawScrim(ctx, scrim, rect) {
  const s = normalizeScrim(scrim);
  if (!s) return;
  const r = scrimCoverageRect(s, rect);
  ctx.save();
  ctx.globalAlpha = (s.opacity ?? 100) / 100;
  ctx.translate(r.x, r.y);
  ctx.fillStyle = s.mode === "gradient"
    ? angledLinearGradient(ctx, s.gradient, r.width, r.height, OVERLAY_GRADIENT_DEFAULTS)
    : s.color;
  ctx.fillRect(0, 0, r.width, r.height);
  ctx.restore();
}

// Scrim → CSS background for the live preview (must match drawScrim's canvas
// output). Pair with `opacity: (scrim.opacity ?? 100)/100` on the element and
// size/position it by scrimCoverageRect().
export function scrimToCss(scrim) {
  const s = normalizeScrim(scrim);
  if (!s) return "transparent";
  return s.mode === "gradient" ? gradientToCss(s.gradient, OVERLAY_GRADIENT_DEFAULTS) : s.color;
}

export function getSourceDimensions(source) {
  return {
    width: Number(source?.naturalWidth || source?.width || 0),
    height: Number(source?.naturalHeight || source?.height || 0),
  };
}

// Reading a canvas's pixels (toDataURL, getImageData, drawing it on a canvas
// kept in memory) waits for the GPU process, on the thread that asks. These
// context options keep a canvas in memory instead, and its pixels are just
// there, so long as what was drawn on it is in memory too: an image, or another
// canvas made with them.
export const IN_MEMORY = { willReadFrequently: true };

/** A canvas to draw on `ctx` from, kept where ctx's own canvas is: one on the
 *  GPU drawn on one in memory would have to be read back first. */
export function scratchCanvas(ctx, width, height) {
  return scratchCanvasWith(ctx.getContextAttributes?.(), width, height);
}

/** The same, for a context whose options are `attrs` (getContextAttributes()'s), by one
 *  that has not got the context itself (layerRaster.rasterLayer). */
export function scratchCanvasWith(attrs, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d", attrs?.willReadFrequently ? IN_MEMORY : undefined);
  return canvas;
}

/** Whether a picture is a canvas kept in memory (IN_MEMORY): its pixels are read
 *  without the GPU. Of a canvas drawn on: one without a context is given one. */
export function isInMemory(picture) {
  return typeof picture?.getContext === "function" && !!picture.getContext("2d")?.getContextAttributes?.()?.willReadFrequently;
}

export function releaseCanvasImage(source) {
  if (!source || typeof source.width !== "number") return;
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) return;
  source.width = 0;
  source.height = 0;
}

export function buildPreviewSource(image) {
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(image);
  const maxEdge = Math.max(sourceWidth, sourceHeight);
  const scale = maxEdge > PREVIEW_MAX_EDGE ? PREVIEW_MAX_EDGE / maxEdge : 1;
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.naturalWidth = width;
  canvas.naturalHeight = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

// The photo with the user's flips and quarter turns: S1 → S2 in
// shared/editGeometry.mjs. The matrix is whole numbers, so every pixel is
// copied, none resampled. `attrs`: the canvas's context options (IN_MEMORY).
export function buildTransformedCanvas(source, width, height, rotationDeg, flipX, flipY, attrs) {
  const orient = d4FromLegacy({ quarterTurns: rotationDeg / 90, flipX, flipY });
  const bounds = rotatedBounds(width, height, rotationDeg);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, bounds.width);
  canvas.height = Math.max(1, bounds.height);
  const context = canvas.getContext("2d", attrs);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  if (Number.isInteger(orient.q)) {
    context.setTransform(...affine.toCanvas(d4Matrix(orient, width, height)));
    context.drawImage(source, 0, 0, width, height);
    return canvas;
  }
  // Not a quarter turn, so not in D4: only an agent's unchecked quarter_turns
  // (agent/renderBridge.js) gets here. Turned by the angle it comes to, as
  // ipc/saveFile.js does with the same number.
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((rotationDeg * Math.PI) / 180);
  context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  context.drawImage(source, -width / 2, -height / 2, width, height);
  return canvas;
}

// Cut `rect` (pixels, in `source` space) out of `source` with the photo rotated
// by `angleDeg` about the rect's centre — the editor's free-rotation model: the
// crop box stays axis-aligned while the photo turns underneath it around the
// box's centre. angle 0 is an exact integer blit (no resampling).
//
// That is S2 → S3 in shared/editGeometry.mjs, on a whole-pixel raster: with an
// angle, what rasterize() gives as photoMatrix for the very rect passed in. What
// is passed is the render plan's cut (renderPlan.js: cutOf, or pictureCutOf for a
// preview or a sharp raster), a whole number of pixels wide and high. Without an
// angle it starts on whole pixels; with one its centre is the point the main
// process turns the photo about, up to about 2 px off the crop box's, or the crop
// box's own where that goes out past the photo. It is issued as calls, not as that
// matrix: ctx.rotate works in float32, so setTransform with Math.cos / Math.sin, or
// with the box's origin folded into the translation, resamples a straightened
// photo to slightly different pixels. `attrs`: the canvas's context options (IN_MEMORY).
export function cutRotatedCrop(source, rect, angleDeg = 0, attrs) {
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", attrs);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (!angleDeg) {
    ctx.drawImage(source, Math.round(rect.x), Math.round(rect.y), w, h, 0, 0, w, h);
    return canvas;
  }
  ctx.translate(w / 2, h / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(source, -(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  return canvas;
}

/** A name that says already that it is an edited copy's, with its number or without. */
export const EDITED_STEM = /_edited(?: \d+)?$/;

export function deriveEditedFileName(sourcePath, preferredExt = null) {
  const originalName = fileName(sourcePath || "image.jpg");
  const dotIndex = originalName.lastIndexOf(".");
  const stem = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
  const ext = preferredExt || exportExtension(originalName);
  return `${stem.replace(EDITED_STEM, "")}_edited.${ext}`;
}

export function replaceFileName(targetPath, nextFileName) {
  if (!targetPath) return nextFileName;
  const slashIndex = Math.max(targetPath.lastIndexOf("/"), targetPath.lastIndexOf("\\"));
  if (slashIndex < 0) return nextFileName;
  return `${targetPath.slice(0, slashIndex + 1)}${nextFileName}`;
}

export function inferMimeType(filePath) {
  return mimeForExport(filePath);
}

// The quality the editor encodes at, as toBlob takes it: none for PNG (lossless).
// One place for toBlob here and the worker encode (encodeCanvas.js).
export function encodeQuality(mimeType) {
  return mimeType === "image/png" ? undefined : DEFAULT_QUALITY / 100;
}

// Decodes `image` ahead of a draw, waiting no longer than `ms`: the decode
// only moves work off the main thread, and the draw decodes the photo itself
// if it has to. Resolves true once decoded, false when the decode failed or
// is still going. On CI a save twice waited until the test gave up, stuck
// before it wrote anything (2026-11-30, 12-01): a save must end. `label` says
// in the log whose draw it is ahead of.
export const DECODE_DEADLINE_MS = 3000;
export function decodeWithin(image, label, ms = DECODE_DEADLINE_MS) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.warn(`[${label}] the picture had not decoded after ${ms} ms; not waiting for it any more`);
      resolve(false);
    }, ms);
    image.decode().then(() => true, () => false).then((decoded) => {
      clearTimeout(timer);
      resolve(decoded);
    });
  });
}

// `quality`: 0..1, the editor's where it is not given (encodeQuality).
export function canvasToBlob(canvas, mimeType, quality = encodeQuality(mimeType)) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error("Failed to encode canvas"));
    }, mimeType, quality);
  });
}
