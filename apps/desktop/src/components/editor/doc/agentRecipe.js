// The MCP edit_asset shorthand (electron/mcp/tools/render.js) as a document.
// The output is the one src/agent/renderBridge.js handleEdit draws from it
// today: positions are fractions of the turned photo, text sizes of its width.
// But for the order: what is on the artboard is over everything on the photo,
// whichever came first, where today all layers are drawn in the order they came.
// The layers are built there and here alike, until handleEdit draws a document
// (agentRecipe.test.js keeps the two the same).

import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { cropFits, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { hasPad } from "../imageMath";
import { normalizeScrim } from "../render/canvasHelpers";
import { createDefaultLayer, createStickerLayer, FONT_OPTIONS } from "../textState";
import { attachedFromLegacy, contentPoint } from "./legacy";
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
  const { s2, s3 } = frames;
  const margin = (edge) => Number(canvas.pad?.[edge]) || 0;
  const pad = { top: margin("top"), right: margin("right"), bottom: margin("bottom"), left: margin("left") };
  const geom = outputGeometry({ fullW: s2.w, fullH: s2.h, crop: normalizedCrop, pad });

  // On the photo, or on the artboard around it: a layer belongs to what its
  // centre is on. Without margins there is no "around": it is the photo's, cut
  // off by its edge, unless its centre is not on the photo at all.
  const attached = [];
  const placed = [];
  layers.forEach((spec, i) => {
    const layer = layerFromSpec(spec, `layer-${i}`, stickerSize);
    const [x, y] = contentPoint(layer, frames);
    const inContent = x >= 0 && x <= s3.w && y >= 0 && y <= s3.h;
    const node = attachedFromLegacy(layer, frames, { blobs });
    const onPhoto = [node.anchor.u, node.anchor.v].every((value) => value >= 0 && value <= 1);
    if (inContent || (!hasPad(pad) && onPhoto)) attached.push(node);
    else placed.push(placedFrom(node, layer, { geom, measure }));
  });

  return photoDoc({
    s1,
    source,
    photo: {
      // An agent's crop may leave the photo, and a free angle with no crop does
      // (the photo's own size, its corners empty).
      geometry: { ...given, overflow: !cropFits(given, s2) },
      children: canvas.scrim ? [scrimFrom(canvas.scrim), ...attached] : attached,
    },
    size: { pad },
    artboard: {
      // Only margins have a background: without them, what the photo does not
      // cover (a free angle's corners, a transparent picture) is empty.
      fill: hasPad(pad) ? { kind: "solid", color: canvas.bg ? String(canvas.bg) : "#ffffff" } : null,
      children: placed,
    },
  });
}

// Under every layer, as the save draws it.
const scrimFrom = (scrim) => createShapeLayer({ id: "scrim", ...normalizeScrim(scrim) });

// On the artboard: pinned to the edges it is nearest, its sizes in short edges
// (R), by the rule a saved template pins its layers by.
function placedFrom({ anchor: _anchor, occlusion: _occlusion, scale: _scale, ...node }, layer, { geom, measure }) {
  // A template only keeps a sticker it can find again; where it is does not matter here.
  const { template } = templateFromLayers({ layers: [{ ...layer, stickerPath: null }], geom, measure });
  const [{ pin, sizeS, heightS }] = template.layers;
  const sizes = Object.fromEntries(Object.entries(sizeS).map(([field, inShorts]) => [field, inShorts * 1920]));
  const place = { ...pin, of: "parent" };
  return node.type === "image"
    ? createImageLayer({ ...node, ...sizes, place, height: heightS })
    : createTextLayer({ ...node, ...sizes, place });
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
    if (spec.color) layer.fillColor = String(spec.color);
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
