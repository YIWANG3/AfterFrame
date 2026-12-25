// What the editor makes of a frame template today, without a window, for the
// tests that hold a document against it. Only tests import this.

import logos from "../../../../../frame-logos/logos.json";
import {
  logoElementOf, logoRefOf, outputGeometry, templateFromLayers, tokenSourceOf,
} from "../../frameUserTemplates";
import { resolveCanvasPad } from "../../imageMath";
import { layerSize, scaledSizes, sizeFieldsOf } from "../../layerSizeFields";
import { fillOfBg } from "../frameCommands";
import { isOfFrame } from "../legacyLayers";
import { layerBoxes, readableLogoColor, readableTextColor } from "../../logoPlacement";
import { releaseCanvasImage } from "../../render/canvasHelpers";
import { buildLogoRegistry, logoHeightFactor } from "../../render/frameLogos";
import { collectLogoNeeds, geometry } from "../../render/frameRender";
import { withMockupFor } from "../../render/mockupRender";
import { isPersonalLogoRef } from "../../render/personalLogos";
import { marginLightness, photoLightness } from "../../render/sampleBase";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../../textState";
import { buildFrameLayers, onPhotoPixels } from "./frozenFrameRender";
import { layersFromTemplate } from "./layersFromTemplate";

export const registry = buildLogoRegistry(logos);

// A text's width: the same for the canvas buildFrameLayers measures on and for
// the DOM, 0.53 em a character and the tracking.
export const measure = (text, { fontPx, tracking }) => [...(text || " ")].length * (fontPx * 0.53 + (tracking || 0) * fontPx);

/** What to stub the global `document` with: a canvas that measures by it. */
export function stubbedDocument() {
  const ctx = {
    font: "", letterSpacing: "0px",
    measureText(text) {
      const fontPx = Number(/([\d.e+]+)px/.exec(this.font)[1]);
      return { width: measure(text, { fontPx, tracking: parseFloat(this.letterSpacing) / fontPx }) };
    },
  };
  return { createElement: () => ({ getContext: () => ctx }) };
}

// ── Photos ───────────────────────────────────────────────────────────────────

export const EXIF = {
  "Canon R5": { make: "Canon", camera_model: "Canon EOS R5", lens_model: "RF50mm F1.2 L USM", focal_length: 50, aperture: 1.2, shutter_speed: 0.002, iso: 100, capture_time: "2026-03-01T10:00:00" },
  "Sony α7C II": { make: "SONY", camera_model: "ILCE-7CM2", camera_label: "α7C II", lens_model: "FE 35mm F1.8", focal_length: 35, aperture: 1.8, shutter_speed: 0.01, iso: 640, capture_time: "2026-05-02T20:30:00" },
  "Ricoh GR": { make: "RICOH IMAGING COMPANY, LTD.", camera_model: "RICOH GR III", focal_length: 18.3, aperture: 2.8, shutter_speed: 0.004, iso: 200 },
  "Luna Ultra": { make: "Arashi Vision", camera_model: "Insta360 Luna Ultra", lens_model: "Main", focal_length: 6, aperture: 1.8, iso: 50 },
  iPhone: { make: "Apple", camera_model: "iPhone 15 Pro", lens_model: "iPhone 15 Pro back triple camera 6.765mm f/1.78", focal_length: 6.8, aperture: 1.8, shutter_speed: 0.008, iso: 80 },
  none: {},
};
const PROFILE = { author: "Y. Wang" };
export const LABEL = "The camera's logo";

const logoFake = (variant) => ({ naturalWidth: Math.round((variant.aspect || 1) * 400), naturalHeight: 400 });
export const logoOfNeed = (need) => ({ src: `data:logo,${need.key ?? `${need.id},${need.color}`}`, ...(need.variant ? logoFake(need.variant) : { naturalWidth: 300, naturalHeight: 100 }) });
/** resolveArtboard's env for a photo with this EXIF. */
export const envOf = (exif, more) => ({
  exif: { s1: exif }, profile: PROFILE, registry, measure, logoImage: logoOfNeed, label: { s1: LABEL }, ...more,
});

export const SHAPES = { "3:2": [3, 2], "2:3": [2, 3], "1:1": [1, 1], "4:3": [4, 3], "16:9": [16, 9] };
export const SCREEN = { id: "auto", fit: "fill", rotation: "auto", layout: "screen", reflection: false };
export const MOCKUP_CHOICES = { own: (own) => own, none: () => null, screen: () => SCREEN, stack: () => ({ ...SCREEN, layout: "stack", fit: "contain" }) };
export const withMockup = (tpl, choice) => ({ ...tpl, canvas: { ...tpl.canvas, mockup: MOCKUP_CHOICES[choice](tpl.canvas.mockup ?? null) } });

const BIG = 1e5; // what the old way rounds to whole px is then nothing
export const s1Of = ([w, h], scale = 1000 * BIG) => ({ w: w * scale, h: h * scale });

// ── What the editor makes of it today ────────────────────────────────────────

// How today's Frame tool put a template on, kept here since the editor puts it on as an
// instance of it: what the documents are held against.

// A frame's generated layers, laid out on the OUTPUT (the cropped photo plus `pad`, the
// margin they were laid out in), → STORED layers, in full-photo coords: as the editor's
// display conversion did it then, on the preview's pixels (imageMath's layersFromDisplay,
// which doc/shownBasis.js took the place of in R4's C2). Kept as it was, the documents are
// held to what it gave.
function placeOnPhoto(layers, preview, crop, pad) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) };
  const fullW = preview.width;
  const fullH = preview.height;
  const contentW = crop ? crop.width * fullW : fullW;
  const contentH = crop ? crop.height * fullH : fullH;
  const cropX = crop ? crop.x * fullW : 0;
  const cropY = crop ? crop.y * fullH : 0;
  const short = Math.min(contentW, contentH);
  const outW = contentW + (p.left + p.right) * short;
  const outH = contentH + (p.top + p.bottom) * short;
  const toPhoto = (fx, fy) => [(cropX + fx * outW - p.left * short) / fullW, (cropY + fy * outH - p.top * short) / fullH];
  // The output covers the photo, as it is: nothing to do.
  const same = [0, 1].every((f) => toPhoto(f, f).every((v) => Math.abs(v - f) < 1e-9));
  if (!layers?.length || same) return layers;
  const k = outW > 0 ? outW / fullW : 1;
  return layers.map((layer) => {
    if (layer.type === "overlay") return { ...layer };
    const [px, py] = toPhoto(layer.x, layer.y);
    // (By way of the photo's pixels and back, to the last digit as it was.)
    return { ...(k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) }), x: (px * fullW) / fullW, y: (py * fullH) / fullH };
  });
}

/**
 * A built-in template's canvas as the editor keeps it. `g` is the template's
 * geometry() on the photo, `short` the photo's short edge.
 */
function builtinCanvas(tpl, g, short) {
  // Convert layout-ref-based template pad → the editor's short-edge basis so
  // the same pixel margin lands whatever the editor uses (g.wref is the
  // renderer's layout reference; see frameRender.layoutRef).
  const tp = tpl.canvas?.pad || {};
  const k = g.wref / short;
  const pad = {
    top: (tp.top || 0) * k, right: (tp.right || 0) * k,
    bottom: (tp.bottom || 0) * k, left: (tp.left || 0) * k,
  };
  // The margins the layers were laid out in: the template's own, widened
  // when it has a canvas ratio.
  const layoutPad = {
    top: g.padPx.top / short, right: g.padPx.right / short,
    bottom: g.padPx.bottom / short, left: g.padPx.left / short,
  };
  // A flat colour, or one of the editor's own backgrounds (the photo's
  // colours, the photo blurred) as the editor stores it.
  const bg = tpl.canvas?.bg?.mode ? { ...tpl.canvas.bg } : { color: tpl.canvas?.bg?.color || "#ffffff" };
  // Most built-ins say nothing about the ratio or the photo's corners and
  // shadow (undefined: the editor keeps its own); a few set them.
  const aspect = tpl.canvas && "aspect" in tpl.canvas ? tpl.canvas.aspect ?? null : undefined;
  const photo = tpl.canvas && "photo" in tpl.canvas ? (tpl.canvas.photo ? { ...tpl.canvas.photo } : null) : undefined;
  const scrim = tpl.canvas?.scrim ? { ...tpl.canvas.scrim } : null;
  // A preset with no camera takes the camera away.
  const mockup = tpl.canvas?.mockup ? { ...tpl.canvas.mockup } : null;
  return { pad, layoutPad, bg, aspect, photo, scrim, mockup };
}

/**
 * What buildFrameLayers made of a built-in template → the layers the editor had.
 * @param {object} args
 * @param {Array}  args.built    buildFrameLayers' layers
 * @param {object} args.tpl      the template they were built from (after prepareMockup)
 * @param {object} args.g        its geometry() on the photo
 * @param {Function} args.measure  as in frameUserTemplates.templateFromLayers
 * @param {Map}    args.images   logo key → its image
 * @param {string} [args.label]  a camera logo layer's name in the layer list
 * @returns {{ layers: Array, stickerImages: Map }} stickerImages: the logos' images by the src their layers have
 */
function builtinPresetLayers({ built, tpl, g, measure, images, label }) {
  // Convert generated elements to real editable layers. TextCanvas centers
  // layers at x/y (ignores align), so anchor everything at the element's
  // VISUAL center (box.cx/cy). Logos become sticker layers whose stickerPath
  // is the tinted logo's data URL (prepareLogo returns an Image already backed
  // by a data URL) so they load in TextCanvas + the save path.
  const stickerImages = new Map();
  const layers = built.map((l) => {
    const { ei, box, ...rest } = l;
    const cx = box?.cx ?? l.x;
    const cy = box?.cy ?? l.y;
    const el = tpl.elements[ei];
    // Which of the template's elements this is (frameTemplates).
    const presetKey = el.key;
    if (l.type === "text") {
      // box.cx was derived from a canvas measureText width. In the editor the
      // text is a DOM element, and canvas vs DOM widths can differ (e.g. a web
      // font that canvas measures as a fallback) —
      // which shifts a left/right-anchored line by an amount proportional to
      // its width, breaking the shared edge (the wider EXIF row drifts more
      // than the model row). Re-derive the visual center from a DOM measure,
      // which is by construction identical to how the line is rendered. The
      // true edge anchor is recovered as `cx − dir·box.w/2` (both terms share
      // the same measurement, so its error cancels); center-anchored text is
      // width-independent and left as-is.
      const dir = l.align === "left" ? 1 : l.align === "right" ? -1 : 0;
      let x = cx;
      if (dir !== 0 && box) {
        const anchorX = cx - dir * (box.w / 2);
        const fontPxRender = ((l.fontSize || 0) * g.outW) / 1920; // px basis box.w was measured at
        const domWFrac = measure(l.text, {
          fontPx: fontPxRender, weight: l.fontWeight, italic: l.italic, family: l.fontFamily, tracking: l.tracking,
        }) / g.outW;
        x = anchorX + dir * (domWFrac / 2);
      }
      // Where the words came from ({camera_model}, an EXIF row), so "save as
      // template" can resolve them again for another photo.
      const tokenSource = tokenSourceOf(el);
      return { ...createDefaultLayer({}), ...rest, x, y: cy, align: "center", fromPreset: true, presetKey, ...(tokenSource ? { tokenSource } : {}) };
    }
    if (l.type === "sticker") {
      const img = images.get(l.stickerPath);
      if (!img?.src) return null;
      stickerImages.set(img.src, img);
      return createStickerLayer(
        { stickerPath: img.src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, sourceLabel: label },
        {
          x: cx, y: cy, scale: l.scale, rotation: l.rotation ?? 0, opacity: l.opacity ?? 100, fromPreset: true, presetKey,
          // Which mark this is, not its pixels: a saved template finds the
          // matching logo for the next photo's camera.
          logoRef: logoRefOf(el),
        },
      );
    }
    return null;
  }).filter(Boolean);
  return { layers, stickerImages };
}

/**
 * A user template's layers on a photo (layersFromTemplate) → real editable
 * layers. `label`: a camera logo layer's name in the layer list; a logo of
 * the user's own and a library sticker keep theirs.
 */
function userPresetLayers(layers, { label }) {
  return layers.map((l) => {
    if (l.type === "overlay") {
      const { presetId, presetKey } = l;
      return { ...createOverlayLayer(l), fromPreset: true, ...(presetId != null ? { presetId } : null), ...(presetKey != null ? { presetKey } : null) };
    }
    if (l.type === "sticker") {
      const { stickerPath, naturalWidth, naturalHeight, sourceLabel, ...rest } = l;
      const name = l.logoRef && !isPersonalLogoRef(l.logoRef) ? label : sourceLabel;
      return createStickerLayer({ stickerPath, naturalWidth, naturalHeight, sourceLabel: name }, { ...rest, fromPreset: true });
    }
    return { ...createDefaultLayer({}), ...l, fromPreset: true };
  });
}


const ADJUST = { text: 1, margin: 1 };

/**
 * A built-in template as today's Frame tool put it on (its generatePresetLayers), without
 * loading anything.
 * @param {object} options
 *   view: the turned photo { width, height }, and the crop on it
 *   base: { width, height } of the cropped photo
 *   luminance: how light it is behind the words over it
 */
export function todaysBuiltin(tpl, { view, base, exif, luminance = null, logoImage = logoOfNeed }) {
  const ready = withMockupFor(tpl, exif, base.width, base.height);
  const g = geometry(base, ready, ADJUST);
  const isOverlay = onPhotoPixels(ready);
  const images = new Map(collectLogoNeeds(ready, exif, registry, g, null).map((need) => [need.key, logoImage(need)]));
  const samples = [];
  const ctx = luminance == null ? null : {
    canvas: { width: g.outW, height: g.outH },
    getImageData(x, y, w, h) {
      samples.push({ x, y, w, h });
      return { data: new Uint8ClampedArray(64).fill(Math.round(luminance * 255)) };
    },
  };
  const built = buildFrameLayers(ctx, {
    template: ready, exif, profile: PROFILE, geom: g, adjust: ADJUST, factor: g.wref / g.outW, registry, logoImages: images, logoColor: null, isOverlay,
  });
  const { layers } = builtinPresetLayers({ built, tpl: ready, g, measure, images, label: LABEL });
  const canvas = builtinCanvas(ready, g, Math.min(base.width, base.height));
  const scrim = canvas.scrim ? [{ ...createOverlayLayer(canvas.scrim), fromPreset: true, presetId: tpl.id, presetKey: "scrim" }] : [];
  return { canvas, isOverlay, samples, layers: [...scrim, ...named(placeOnPhoto(layers, view, view.crop, canvas.layoutPad), tpl)] };
}

const named = (layers, tpl) => layers.map((layer) => ({ ...layer, presetId: tpl.id }));

const PAD_OF = { top: 0.05, right: 0.05, bottom: 0.25, left: 0.05 };
/** The sticker library, as api.stickerList gives it. */
export const LIBRARY = Object.freeze([
  { id: "0123456789012345678901234567890123456789", path: "/s/0123456789012345678901234567890123456789.png" },
]);
/** A template of the user's with a bit of everything, saved of a 3:2 photo. */
export const savedTemplate = (canvas = {}) => templateFromLayers({
  id: "user:1", name: "Mine",
  layers: [
    createOverlayLayer({ overlayType: "gradient", sourceLabel: "Shade" }),
    createDefaultLayer({ text: "Canon EOS R5", x: 0.1, y: 1.12, fontSize: 60, rotation: 10, align: "left", tokenSource: { content: "{camera_model}" }, fillColor: "#333333" }),
    createDefaultLayer({ text: "typed α", x: 0.5, y: 1.12, fontSize: 24, glow: true, glowBlur: 11, strokeEnabled: true, strokeWidth: 2 }),
    createDefaultLayer({ text: "Fujinon", x: 0.5, y: 1.2, fontSize: 24, tokenSource: { content: "{lens_model}" } }),
    createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Canon" }, { x: 0.9, y: 1.12, scale: 0.1, rotation: 90, logoRef: { variant: "wordmark", kind: null, strict: false, color: "#141414" } }),
    createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 300, naturalHeight: 100, sourceLabel: "Me" }, { x: 0.7, y: 1.12, scale: 0.05, logoRef: { source: "personal", id: "me", color: "#ffffff" } }),
    createStickerLayer({ stickerPath: "/s/0123456789012345678901234567890123456789.png", naturalWidth: 200, naturalHeight: 400, sourceLabel: "Cat" }, { x: 0.3, y: 0.2, scale: 0.15, rotation: -8, shadow: true }),
    createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Canon" }, { x: 0.5, y: -0.02, scale: 0.08, logoRef: { variant: "wordmark", kind: null, strict: false, color: null, scope: "brand" } }),
  ],
  geom: outputGeometry({ fullW: 6000, fullH: 4000, pad: PAD_OF }), pad: PAD_OF, bg: { color: "#ffffff" }, measure, stickers: LIBRARY, ...canvas,
}).template;

/** And one of the user's (its userTemplateLayers), placed. */
export function todaysUser(asGiven, { view, exif }) {
  const tpl = withMockupFor(asGiven, exif, view.width, view.height);
  const layoutPad = resolveCanvasPad(tpl.canvas, view.width, view.height);
  const geom = outputGeometry({ fullW: view.width, fullH: view.height, pad: layoutPad });
  const layers = userPresetLayers(layersFromTemplate(tpl, {
    geom, exif, profile: PROFILE, measure,
    logoFor(ref) {
      if (ref.source === "personal") return logoOfNeed(ref);
      const [need] = collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, registry, { outH: 1600 });
      return need ? logoOfNeed(need) : null;
    },
  }), { label: LABEL });
  return { layoutPad, layers: named(placeOnPhoto(layers, view, null, layoutPad), tpl) };
}

/**
 * How today's Frame panel recoloured the frame's text and camera logos in a margin where
 * they would not read on it (its useFramePlacement.adaptFrameColors), on the photo `view`
 * as it is seen, uncut: what changes of the layers, id → fields, or null. The colours of a
 * document are held against it.
 * @param {object} options
 *   view: { width, height }; layoutPlain(), palette(): as usePlainPreview's
 *   brandLogoFor(logoRef): the camera's logo in that colour, as the Frame tool's
 */
export async function todaysFrameColors(layers, canvas, { view, layoutPlain, palette, brandLogoFor }) {
  const geom = outputGeometry({ fullW: view.width, fullH: view.height, pad: canvas?.pad || {} });
  const layout = outputGeometry({ fullW: view.width, fullH: view.height, pad: resolveCanvasPad(canvas, view.width, view.height) });
  let content = null;
  const photoLight = (spot) => {
    content ??= layoutPlain(view, null, 0);
    return photoLightness(content, geom, spot);
  };
  const marginLight = (spot) => marginLightness({ geom, layout, fill: fillOfBg(canvas?.bg), palette, photoLight }, spot);
  // A sticker's box is that of the picture it is.
  const asPicture = ({ naturalWidth: w, naturalHeight: h, ...layer }) => ({ ...layer, type: "image", natural: { w, h } });
  const lightBehind = (layer) => {
    const box = layerBoxes([layer.type === "sticker" ? asPicture(layer) : layer], geom, measure)[0];
    if (!box) return null;
    const spot = { cx: box.x + box.w / 2, cy: box.y + box.h / 2, width: Math.max(4, box.w), height: Math.max(4, box.h) };
    const onPhoto = spot.cx >= geom.left && spot.cx <= geom.left + geom.contentW
      && spot.cy >= geom.top && spot.cy <= geom.top + geom.contentH;
    return onPhoto ? null : marginLight(spot);
  };
  const changes = new Map();
  for (const layer of layers.filter(isOfFrame)) {
    if (layer.type === "text") {
      const light = lightBehind(layer);
      const color = light == null ? null : readableTextColor(layer.fillColor, light);
      if (color) changes.set(layer.id, { fillColor: color, ...(layer.shadow ? { shadowColor: light < 0.55 ? "#000000" : "#ffffff" } : {}) });
    } else if (layer.type === "sticker" && layer.logoRef && !isPersonalLogoRef(layer.logoRef)) {
      const light = lightBehind(layer);
      const color = light == null ? null : readableLogoColor(layer.logoRef.color, light);
      const img = color ? await brandLogoFor({ ...layer.logoRef, color }) : null;
      if (img) {
        changes.set(layer.id, {
          logoRef: { ...layer.logoRef, color }, stickerPath: img.src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight,
        });
      }
    }
  }
  releaseCanvasImage(content);
  return changes.size ? changes : null;
}

// ── Holding one against the other ────────────────────────────────────────────

// What the document does otherwise than today's editor, on purpose (R2's C8, question
// 1 b): a template's logo on the photo has the soft shadow the frame renderer drew it
// with, which today's editor did not give it. Its blur is in 1/1920 of the artboard's
// width, as the renderer's was of the frame's.
const LOGO_ON_PHOTO_SHADOW = { shadow: true, shadowColor: "#000000", shadowOpacity: 45, shadowX: 0, shadowY: 0 };
const MARGINS = ["top", "right", "bottom", "left"];

/** Today's layer, as the document has it: with that shadow where it is a logo of `tpl` on
 *  the photo. `width`: the artboard's, in what the layer's sizes are 1/1920 of (R for
 *  one in the artboard's lengths, inR's; the photo's width for a v1 layer). */
export function withLogoShadow(layer, tpl, width) {
  const key = layer.element ?? layer.presetKey;
  const element = layer.type === "sticker" && tpl.elements?.find((el) => el.key === key);
  if (!element || MARGINS.includes(element.anchor?.region)) return layer;
  return { ...layer, ...LOGO_ON_PHOTO_SHADOW, shadowBlur: 10 * width };
}

/** A v1 layer of a frame on the photo `view`, in the artboard's lengths. */
export function inR(layer, { view, pad }) {
  const { id: _id, type, x, y, scale, fromPreset: _preset, presetId: _tpl, presetKey, zPosition: _z, sourceLabel, ...rest } = layer;
  if (type === "overlay") return { type, element: presetKey, ...rest };
  const crop = view.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const short = Math.min(crop.width * view.width, crop.height * view.height);
  const k = view.width / short;
  return {
    ...rest, type, element: presetKey,
    x: (x - crop.x) * k + pad.left,
    y: ((y - crop.y) * view.height) / short + pad.top,
    ...Object.fromEntries(sizeFieldsOf(layer).map((field) => [field, layerSize(layer, field) * k])),
    ...(type === "sticker" ? { width: scale * k, name: sourceLabel } : null),
  };
}

const TOLERANCE = 1e-6;
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/** Every difference between two values, as "path: a, not b". */
export function differences(actual, expected, path = "") {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= TOLERANCE * Math.max(1, Math.abs(expected)) ? [] : [`${path}: ${actual}, not ${expected}`];
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    const [a, b] = Array.isArray(actual) ? [actual, expected] : [defined(actual), defined(expected)];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  return Object.is(actual, expected) ? [] : [`${path}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`];
}

/**
 * Where today's Frame panel put a camera logo given another picture (its brand's logo was
 * changed): as heavy (heights scaled by logoHeightFactor of each shape, as templates size
 * marks), holding the end nearer its side of the output, else its centre.
 * @param {object} args
 *   layer: the stored sticker layer; geom: outputGeometry() of the photo; aspect: the new
 *   picture's width / height
 * @returns {{ x: number, scale: number }} stored x and scale
 */
export function swapLogo({ layer, geom, aspect }) {
  const g = geom;
  const oldW = (layer.scale ?? 0.4) * g.fullW;
  const oldAspect = layer.naturalWidth && layer.naturalHeight ? layer.naturalWidth / layer.naturalHeight : 1;
  const height = (oldW / oldAspect) * (logoHeightFactor(aspect) / logoHeightFactor(oldAspect));
  const width = height * aspect;
  const cx = layer.x * g.fullW - g.cropX + g.left;
  let nextCx = cx;
  if (cx < g.outW * 0.4) nextCx = cx - oldW / 2 + width / 2;
  else if (cx > g.outW * 0.6) nextCx = cx + oldW / 2 - width / 2;
  return { x: (nextCx - g.left + g.cropX) / g.fullW, scale: width / g.fullW };
}

/** Stored layers with the fields `changes` (id → fields; null takes the layer out) gives
 *  them, as today's Frame panel wrote todaysFrameColors' answer. */
export function changeLayers(stored, changes) {
  if (!stored.some(({ id }) => changes.has(id))) return stored;
  return stored.flatMap((layer) => {
    if (!changes.has(layer.id)) return [layer];
    const fields = changes.get(layer.id);
    return fields ? [{ ...layer, ...fields }] : [];
  });
}
