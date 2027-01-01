// User frame templates: "save as template" (docs/next-features-plan.md §E).
//
// A built-in template (frameTemplates.js) is a set of anchors resolved for each
// photo. A user template is the LAYERS the user ended up with, plus the canvas
// margins and background. To land on a photo of another shape, each layer is
// pinned to the output edge it sits nearest (left / centre / right, top /
// centre / bottom) at a distance measured in the content's SHORT edge: the unit
// the canvas margins already use, and what built-in templates scale by
// (frameRender.layoutRef). Its size is kept in that unit too, so a bottom bar
// saved on a landscape photo keeps its proportions on a portrait one.
//
// Text that came from a template token ({camera_model}, an EXIF row) keeps its
// `tokenSource` and is resolved again for the photo it lands on; text the user
// retyped has lost it (doc/fieldCommands.js) and stays as typed. A brand logo
// keeps its `logoRef` (symbol / wordmark, colour) and is matched to the new
// photo's camera. Its pixels, a data: URL, are never stored.

import { makeFrames } from "../../../shared/editGeometry.mjs";
import { refOfText } from "../../../shared/editRecipe.mjs";
import { formatExif, resolveTokens } from "./render/frameRender";
import { layerSize, sizeFieldsOf } from "./layerSizeFields";
import { clonePhotoStyle } from "./photoStyle";
import { shapeSize } from "./shapes";
import { fontWeightOf } from "./textState";

export const USER_TEMPLATE_PREFIX = "user:";
const USER_TEMPLATE_VERSION = 1;
export const isUserTemplate = (tpl) => tpl?.kind === "layers";

// Nearer than this (a fraction of the output side) to the middle is "centred".
const CENTERED = 0.02;

/** The composed output of a photo in px: the (cropped) content plus margins,
 *  which are fractions of the content's short edge. */
export function outputGeometry({ fullW, fullH, crop = null, pad = null }) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) };
  const contentW = crop ? crop.width * fullW : fullW;
  const contentH = crop ? crop.height * fullH : fullH;
  const short = Math.min(contentW, contentH);
  return {
    fullW, fullH, contentW, contentH, short,
    cropX: crop ? crop.x * fullW : 0,
    cropY: crop ? crop.y * fullH : 0,
    left: p.left * short,
    top: p.top * short,
    outW: contentW + (p.left + p.right) * short,
    outH: contentH + (p.top + p.bottom) * short,
  };
}

// A built-in template element → what its layer came from, stamped on the
// layers made of it so a save can keep it.
export function tokenSourceOf(el) {
  if (el?.type === "exif") return { exif: { fields: [...(el.fields || [])], labeled: !!el.labeled, ...(el.sep ? { sep: el.sep } : {}) } };
  if (el?.type === "text" && /\{\w+\}/.test(String(el.content || ""))) return { content: el.content };
  return null;
}
export function logoRefOf(el) {
  return { variant: el?.variant ?? null, kind: el?.kind ?? null, strict: !!el?.strict, color: el?.color ?? null };
}
// A logoRef as a one-element template, for collectLogoNeeds / prepareLogo.
export function logoElementOf(ref) {
  return {
    type: "logo", variant: ref.variant ?? undefined, kind: ref.kind ?? undefined, strict: !!ref.strict, color: ref.color ?? undefined,
    // The colour is one the user chose, not the template's.
    own: !!ref.own,
    // scope "brand": one of the brand's marks, placed from the brand row, not
    // the model's own logo (templates give the model's when it has one).
    brandOnly: ref.scope === "brand",
    style: { size: 0.05 },
  };
}

export function resolveSource(source, exif, profile) {
  if (source?.exif) return formatExif(source.exif.fields, exif, { labeled: source.exif.labeled, sep: source.exif.sep });
  return resolveTokens(source?.content, exif, profile);
}

export function extent(w, h, rotation) {
  const r = ((rotation || 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  return { ew: c * w + s * h, eh: s * w + c * h };
}

// Which edge a span sits nearest, and how far from it in short edges.
export function pinAxis(center, half, length, short, [start, end]) {
  if (Math.abs(center - length / 2) <= CENTERED * length) return { edge: "center", d: (center - length / 2) / short };
  const fromStart = center - half;
  const fromEnd = length - (center + half);
  return fromStart <= fromEnd ? { edge: start, d: fromStart / short } : { edge: end, d: fromEnd / short };
}
export function placeAxis(pin, half, length, short) {
  if (!pin || pin.edge === "center") return length / 2 + (pin?.d || 0) * short;
  if (pin.edge === "left" || pin.edge === "top") return pin.d * short + half;
  return length - pin.d * short - half;
}

// A layer's sizes (layerSizeFields) as a template keeps them, in short edges:
// the unit of a sticker's heightS. The layer's own values stay in its style
// beside them, for app versions that don't read a field from here (the glow,
// a sticker's shadow) and take it from there.
function sizesInShorts(layer, g) {
  const sizeS = {};
  for (const field of sizeFieldsOf(layer)) sizeS[field] = ((layerSize(layer, field) * g.fullW) / 1920) / g.short;
  return sizeS;
}

export function textBox(layer, fontPx, measure) {
  const text = String(layer.text ?? "");
  const lines = Math.max(1, text.split("\n").length);
  const w = measure(text, {
    fontPx, weight: fontWeightOf(layer), italic: !!layer.italic,
    family: layer.fontFamily, tracking: layer.tracking || 0,
  });
  return { w, h: fontPx * (layer.lineHeight || 1.2) * lines };
}

const pinOf = (cx, cy, ew, eh, g) => ({ h: pinAxis(cx, ew / 2, g.outW, g.short, ["left", "right"]), v: pinAxis(cy, eh / 2, g.outH, g.short, ["top", "bottom"]) });

// Where a template has a sticker's picture, or null where it cannot have it: only the
// library keeps its files for as long as the templates are there. Not pixels in a data: URL,
// not a picture from a file, which may be moved, and not a file of edit-assets, which is
// cleared of what no recipe names: for that, the library's sticker of the same bytes, whose
// id is their sha1, is what it was made of.
function lastingPath(stickerPath, stickers) {
  const { kind, sha1 } = refOfText(stickerPath);
  return stickers.find(({ id, path }) => (kind === "asset" ? id === sha1 : path === stickerPath))?.path ?? null;
}

// A logo is found again for each photo, by the user's own logos too: what a recipe kept of
// one of those is the recipe's.
function lastingLogo({ asset: _asset, tintable: _tintable, ...logoRef }) {
  return logoRef;
}

/**
 * The editor's current look → a user template.
 * @param {object} args
 * @param {Array}  args.layers   STORED layers (full-photo basis)
 * @param {object} args.geom     outputGeometry() of the photo being edited, with its crop and pad
 * @param {object} args.pad      canvas margins (short-edge fractions)
 * @param {object} args.bg       canvas background
 * @param {(text: string, font: object) => number} args.measure  rendered text width in px
 * @param {Array}  args.stickers the sticker library (api.stickerList): the pictures that are
 *   no logo and that a template can have
 * @returns {{ template: object, skipped: number, fromFiles: number, ungraded: number }} skipped: the
 *   pictures that cannot travel in a template, being none of the library's (a handwriting sticker, a
 *   picture from a file); fromFiles: those of them that are files, as the library's are; ungraded:
 *   those that are in it without their LUT
 */
export function templateFromLayers({ id, name, layers, geom, pad, bg, aspect = null, photo = null, mockup = null, measure, stickers = [] }) {
  const g = geom;
  const saved = [];
  let skipped = 0;
  let fromFiles = 0;
  let ungraded = 0;
  for (const layer of layers || []) {
    // Where a layer came from is of this photo, not of the template it makes
    // (whose own layers are keyed when it is applied, doc/resolveInstance.js).
    const { id: _id, x, y, fromPreset: _preset, presetId: _presetId, presetKey: _presetKey, ...rest } = layer;
    if (layer.type === "overlay") {
      saved.push(rest);
      continue;
    }
    const cx = x * g.fullW - g.cropX + g.left;
    const cy = y * g.fullH - g.cropY + g.top;
    if (layer.type === "sticker") {
      const { scale, stickerPath: path, naturalWidth, naturalHeight, isGraded, ...style } = rest;
      const stickerPath = lastingPath(path, stickers);
      if (!layer.logoRef && stickerPath === null) {
        skipped += 1;
        if (path && !path.startsWith("data:")) fromFiles += 1;
        continue;
      }
      if (isGraded) ungraded += 1;
      const widthPx = (scale ?? 0.4) * g.fullW;
      const seen = style.geometry && naturalWidth && naturalHeight
        ? makeFrames(style.geometry, { s1: { w: naturalWidth, h: naturalHeight } }).s3 : { w: naturalWidth, h: naturalHeight };
      const aspect = seen.w && seen.h ? seen.w / seen.h : 1;
      const heightPx = widthPx / aspect;
      const { ew, eh } = extent(widthPx, heightPx, layer.rotation);
      saved.push({
        ...style,
        // A library sticker is a file.
        ...(layer.logoRef ? { logoRef: lastingLogo(layer.logoRef) } : { stickerPath, naturalWidth, naturalHeight }),
        heightS: heightPx / g.short,
        sizeS: sizesInShorts(layer, g),
        pin: pinOf(cx, cy, ew, eh, g),
      });
      continue;
    }
    const sizeS = sizesInShorts(layer, g);
    if (layer.type === "shape") {
      const { w, h } = shapeSize({ ...layer, ...sizeS });
      const { ew, eh } = extent(w * g.short, h * g.short, layer.rotation);
      saved.push({ ...rest, sizeS, pin: pinOf(cx, cy, ew, eh, g) });
      continue;
    }
    const { w, h } = textBox(layer, sizeS.fontSize * g.short, measure);
    const { ew, eh } = extent(w, h, layer.rotation);
    saved.push({
      ...rest,
      sizeS,
      pin: pinOf(cx, cy, ew, eh, g),
    });
  }
  return {
    template: {
      id, name, kind: "layers", version: USER_TEMPLATE_VERSION,
      canvas: {
        pad: { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) },
        bg: bg ? JSON.parse(JSON.stringify(bg)) : null,
        aspect: aspect ?? null,
        photo: clonePhotoStyle(photo),
        ...(mockup ? { mockup: { ...mockup } } : {}),
      },
      layers: saved,
    },
    skipped,
    fromFiles,
    ungraded,
  };
}
