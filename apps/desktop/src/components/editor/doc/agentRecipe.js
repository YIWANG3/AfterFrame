// The MCP edit_asset shorthand (electron/mcp/tools/render.js) as a document,
// which src/agent/editRecipe.js saves (R2's C7). The output is the one the save
// before drew of it: positions are fractions of the turned photo, text sizes of
// its width. But for the order: what is on the artboard is over everything on the
// photo, whichever came first, where it drew all layers in the order they came;
// and half a quarter turn is refused. agentRecipe.test.js keeps the layers the
// same.

import { createShapeLayer } from "../../../../shared/editDocument.mjs";
import { cropFits, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { layerError, turnsError } from "../../../../shared/saveQuality.mjs";
import { hasPad } from "../imageMath";
import { normalizeScrim, parseCssColor } from "../render/canvasHelpers";
import { FONT_OPTIONS } from "../textState";
import { attachedAt, contentPoint, newPicture, newText, placedAt } from "./newNodes";
import { scaledNodeSizes } from "./nodeSizes";
import { photoDoc } from "./photoDoc";
import { pictureRef } from "./pictures";

/**
 * @param {object} payload  { geometry, canvas, layers } as the bridge gets them
 * @param {object} options
 *   s1: the photo's size { w, h }, upright
 *   source: what else is known of the document's source
 *   measure: rendered text width in px (measureTextWidthDOM)
 *   stickerSize(path): { width, height } of a sticker's picture, or null
 *   blobs: createBlobStore(); only for a sticker given as a data: URL
 */
export function docFromAgentRecipe({ geometry = {}, canvas = {}, layers = [] }, { s1, source = null, measure, stickerSize, blobs }) {
  const quarterTurns = Number(geometry.quarter_turns) || 0;
  const refused = turnsError(quarterTurns);
  if (refused) throw new RangeError(refused);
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
    checkLayer(spec);
    const node = spec.type === "text" ? textOf(spec, idOf(i)) : pictureOf(spec, idOf(i), { stickerSize, blobs });
    const at = { x: Number(spec.x ?? 0.5), y: Number(spec.y ?? 0.5) };
    const onPhoto = attachedAt(node, at, frames);
    const point = contentPoint(at, frames);
    if (belongsToPhoto(point, onPhoto.anchor, { frames, hasMargins })) attached.push(onPhoto);
    else placed.push(besideContent(node, point, { frames, pad, measure }));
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
 * The texts among a recipe's layers, as the document's nodes but for where they are: what a save
 * loads the fonts of before the document is made, whose margin texts are measured. Every layer
 * is checked as the document's are: throws what docFromAgentRecipe throws of one.
 * @param {object} payload  { layers }
 */
export function recipeLayers({ layers = [] }) {
  layers.forEach(checkLayer);
  return layers.flatMap((spec, i) => (spec.type === "text" ? [textOf(spec, idOf(i))] : []));
}

function checkLayer(spec) {
  const refused = layerError(spec);
  if (refused) throw new Error(refused);
}

// A layer is called by its place in the list.
const idOf = (i) => `layer-${i}`;

// Under every layer, as the save draws it.
const scrimFrom = (scrim) => createShapeLayer({ id: "scrim", ...normalizeScrim(scrim) });

// Whether a layer is on the photo, or on the artboard around it: it belongs to what its centre
// is on, that point of the content and of the photo. Without margins there is no "around": it is
// the photo's, cut off by its edge, unless its centre is not on the photo at all.
function belongsToPhoto([x, y], { u, v }, { frames: { s3 }, hasMargins }) {
  if (x >= 0 && x <= s3.w && y >= 0 && y <= s3.h) return true;
  return !hasMargins && [u, v].every((value) => value >= 0 && value <= 1);
}

// Around it: at a point of the content, on the artboard that has these margins. All of that is
// in R, the content's short edge.
function besideContent(node, [x, y], { frames: { s2, s3 }, pad, measure }) {
  const short = Math.min(s3.w, s3.h);
  const board = { w: s3.w / short + pad.left + pad.right, h: s3.h / short + pad.top + pad.bottom };
  const sized = { ...node, ...scaledNodeSizes(node, s2.w / short) };
  return placedAt(sized, { x: pad.left + x / short, y: pad.top + y / short }, board, { width: sized.scale, measure });
}

// What both kinds say of how they look.
const lookOf = (spec) => ({ rotation: Number(spec.rotation ?? 0), opacity: percent(spec.opacity, 100) });

function pictureOf(spec, id, { stickerSize, blobs }) {
  const size = stickerSize?.(spec.path);
  return newPicture(
    { source: pictureRef(spec.path, blobs), natural: { w: size?.width || 0, h: size?.height || 0 } },
    { ...lookOf(spec), scale: Number(spec.scale ?? 0.4) },
    { id },
  );
}

// The text handleEdit builds.
function textOf(spec, id) {
  const look = { ...lookOf(spec), fontSize: (spec.size ?? 0.06) * 1920, align: spec.align || "center" };
  if (spec.font) {
    const known = FONT_OPTIONS.find((font) => font.family === spec.font || font.label === spec.font);
    look.fontFamily = known ? known.family : String(spec.font);
  }
  if (spec.color) {
    // add_text also takes short hex and hex with alpha. The editor
    // stores the fill's alpha independently of the whole layer's.
    const color = String(spec.color);
    if (/^#[0-9a-f]{3,4}$|^#[0-9a-f]{8}$/i.test(color)) {
      const { hex, opacity } = parseCssColor(color.length === 5 ? color.replace(/[0-9a-f]/gi, "$&$&") : color);
      Object.assign(look, { fillColor: hex, fillOpacity: opacity * 100 });
    } else look.fillColor = color;
  }
  if (spec.bold != null) Object.assign(look, { bold: !!spec.bold, fontWeight: spec.bold ? 700 : 400 });
  if (spec.italic != null) look.italic = !!spec.italic;
  if (spec.outline) Object.assign(look, { strokeEnabled: true, strokeColor: spec.outline.color || "#000000", strokeWidth: Number(spec.outline.width ?? 2) });
  if (spec.glow) {
    Object.assign(look, {
      glow: true, glowColor: spec.glow.color || "#ffd76a", glowBlur: Number(spec.glow.radius ?? 24), glowOpacity: percent(spec.glow.opacity, 80),
    });
  }
  if (spec.shadow) {
    Object.assign(look, {
      shadow: true, shadowX: Number(spec.shadow.x ?? 0), shadowY: Number(spec.shadow.y ?? 4), shadowBlur: Number(spec.shadow.blur ?? 8),
      shadowColor: spec.shadow.color || "#000000", shadowOpacity: percent(spec.shadow.opacity, 60),
    });
  }
  return newText({ ...look, text: String(spec.text) }, { id });
}

const percent = (fraction, otherwise) => (fraction != null ? Math.round(fraction * 100) : otherwise);
