// The MCP edit_asset shorthand (electron/mcp/tools/render.js) as a document,
// which src/agent/editRecipe.js saves (R2's C7). The output is the one the save
// before drew of it (render/testing/legacySave.js legacyEditArgs): positions are
// fractions of the turned photo, text sizes of its width. But for the order:
// what is on the artboard is over everything on the photo, whichever came first,
// where it drew all layers in the order they came (K5); and half a quarter turn
// is refused (K7). agentRecipe.test.js keeps the layers the same.

import { createShapeLayer } from "../../../../shared/editDocument.mjs";
import { cropFits, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { hasPad } from "../imageMath";
import { normalizeScrim, parseCssColor } from "../render/canvasHelpers";
import { createDefaultLayer, createStickerLayer, FONT_OPTIONS } from "../textState";
import { attachedFromLegacy, isOnPhoto, placedFromLegacy } from "./legacyLayers";
import { photoDoc } from "./photoDoc";

/**
 * @param {object} payload  { geometry, canvas, layers } as the bridge gets them
 * @param {object} options
 *   s1: the photo's size { w, h }, upright
 *   source: what else is known of the document's source
 *   measure: rendered text width in px (measureTextWidthDOM)
 *   stickerSize(path): { width, height } of a sticker's picture, or null
 *   blobs: as in attachedFromLegacy; only for a sticker given as a data: URL
 */
export function docFromAgentRecipe({ geometry = {}, canvas = {}, layers = [] }, { s1, source = null, measure, stickerSize, blobs }) {
  const quarterTurns = Number(geometry.quarter_turns) || 0;
  if (!Number.isInteger(quarterTurns)) throw new RangeError(`quarter_turns must be a whole number: ${quarterTurns}`);
  const rect = geometry.crop;
  const normalizedCrop = rect
    ? { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.w), height: Number(rect.h) }
    : null;
  const given = geometryFromLegacy({
    quarterTurns,
    flipX: !!geometry.flip_x,
    flipY: !!geometry.flip_y,
    freeAngle: Number(geometry.free_angle) || 0,
    normalizedCrop,
  });
  const frames = makeFrames(given, { s1 });
  const margin = (edge) => Number(canvas.pad?.[edge]) || 0;
  const pad = { top: margin("top"), right: margin("right"), bottom: margin("bottom"), left: margin("left") };
  const hasMargins = hasPad(pad);

  const attached = [];
  const placed = [];
  layers.forEach((spec, i) => {
    const layer = layerFromSpec(spec, `layer-${i}`, stickerSize);
    if (isOnPhoto(layer, frames, { hasMargins })) attached.push(attachedFromLegacy(layer, frames, { blobs }));
    else placed.push(placedFromLegacy(layer, frames, boardAround(frames, pad), { measure, blobs }));
  });

  return photoDoc({
    s1,
    source,
    photo: {
      // An agent's crop may leave the photo, and a free angle with no crop does
      // (the photo's own size, its corners empty).
      geometry: { ...given, overflow: !cropFits(given, frames.s2) },
      children: canvas.scrim ? [scrimFrom(canvas.scrim), ...attached] : attached,
    },
    size: { pad },
    artboard: {
      // Only margins have a background: without them, what the photo does not
      // cover (a free angle's corners, a transparent picture) is empty.
      fill: hasMargins ? { kind: "solid", color: canvas.bg ? String(canvas.bg) : "#ffffff" } : null,
      children: placed,
    },
  });
}

/**
 * The recipe's layers as the editor's layers (v1), each checked as the document's are:
 * what a save loads the fonts of before the document is made, whose margin texts are
 * measured. Throws what docFromAgentRecipe throws of a layer.
 * @param {object} payload  { layers }
 * @param {Function} [stickerSize]  as in docFromAgentRecipe
 */
export function recipeLayers({ layers = [] }, stickerSize = null) {
  return layers.map((spec, i) => layerFromSpec(spec, `layer-${i}`, stickerSize));
}

// Under every layer, as the save draws it.
const scrimFrom = (scrim) => createShapeLayer({ id: "scrim", ...normalizeScrim(scrim) });

// The artboard a photo has with its margins, and the content on it, in R.
function boardAround({ s3 }, pad) {
  const short = Math.min(s3.w, s3.h);
  return { w: s3.w / short + pad.left + pad.right, h: s3.h / short + pad.top + pad.bottom, left: pad.left, top: pad.top };
}

// The v1 layer handleEdit builds, with an id of its own place in the list.
function layerFromSpec(spec, id, stickerSize) {
  const common = {
    id,
    x: Number(spec.x ?? 0.5),
    y: Number(spec.y ?? 0.5),
    rotation: Number(spec.rotation ?? 0),
    opacity: percent(spec.opacity, 100),
  };
  if (spec.type === "text") {
    if (!spec.text) throw new Error("text layer requires text");
    const layer = { ...common, text: String(spec.text), fontSize: (spec.size ?? 0.06) * 1920, align: spec.align || "center" };
    if (spec.font) {
      const known = FONT_OPTIONS.find((font) => font.family === spec.font || font.label === spec.font);
      layer.fontFamily = known ? known.family : String(spec.font);
    }
    if (spec.color) {
      // add_text also takes short hex and hex with alpha. The editor
      // stores the fill's alpha independently of the whole layer's.
      const color = String(spec.color);
      if (/^#[0-9a-f]{3,4}$|^#[0-9a-f]{8}$/i.test(color)) {
        const { hex, opacity } = parseCssColor(color.length === 5 ? color.replace(/[0-9a-f]/gi, "$&$&") : color);
        Object.assign(layer, { fillColor: hex, fillOpacity: opacity * 100 });
      } else layer.fillColor = color;
    }
    if (spec.bold != null) Object.assign(layer, { bold: !!spec.bold, fontWeight: spec.bold ? 700 : 400 });
    if (spec.italic != null) layer.italic = !!spec.italic;
    if (spec.outline) Object.assign(layer, { strokeEnabled: true, strokeColor: spec.outline.color || "#000000", strokeWidth: Number(spec.outline.width ?? 2) });
    if (spec.glow) {
      Object.assign(layer, {
        glow: true, glowColor: spec.glow.color || "#ffd76a", glowBlur: Number(spec.glow.radius ?? 24), glowOpacity: percent(spec.glow.opacity, 80),
      });
    }
    if (spec.shadow) {
      Object.assign(layer, {
        shadow: true, shadowX: Number(spec.shadow.x ?? 0), shadowY: Number(spec.shadow.y ?? 4), shadowBlur: Number(spec.shadow.blur ?? 8),
        shadowColor: spec.shadow.color || "#000000", shadowOpacity: percent(spec.shadow.opacity, 60),
      });
    }
    return createDefaultLayer(layer);
  }
  if (spec.type === "sticker") {
    if (!spec.path) throw new Error("sticker layer requires path (absolute file path of a PNG)");
    const size = stickerSize?.(spec.path);
    return createStickerLayer(
      { stickerPath: spec.path, naturalWidth: size?.width, naturalHeight: size?.height },
      { ...common, scale: Number(spec.scale ?? 0.4) },
    );
  }
  throw new Error(`unsupported layer type: ${spec.type} (supported: text, sticker)`);
}

const percent = (fraction, otherwise) => (fraction != null ? Math.round(fraction * 100) : otherwise);
