// What the editor makes of a frame template today, without a window, for the
// tests that hold a document against it. Only tests import this.

import logos from "../../../../../frame-logos/logos.json";
import { layersFromTemplate, logoElementOf, outputGeometry, templateFromLayers } from "../../frameUserTemplates";
import { resolveCanvasPad } from "../../imageMath";
import { layerSize, sizeFieldsOf } from "../../layerSizeFields";
import { buildLogoRegistry } from "../../render/frameLogos";
import { buildFrameLayers, collectLogoNeeds, geometry, onPhotoPixels } from "../../render/frameRender";
import { withMockupFor } from "../../render/mockupRender";
import { placeOnPhoto } from "../../state/placeOnPhoto";
import { builtinCanvas, builtinPresetLayers, userPresetLayers } from "../../state/presetLayers";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../../textState";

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

const ADJUST = { text: 1, margin: 1 };

/**
 * generatePresetLayers (state/useFrameTool.js), without loading anything.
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
  const scrim = canvas.scrim ? [createOverlayLayer({ ...canvas.scrim, fromPreset: true, presetId: tpl.id, presetKey: "scrim" })] : [];
  return { canvas, isOverlay, samples, layers: [...scrim, ...named(placeOnPhoto(layers, view, view.crop, canvas.layoutPad), tpl)] };
}

const named = (layers, tpl) => layers.map((layer) => ({ ...layer, presetId: tpl.id }));

const PAD_OF = { top: 0.05, right: 0.05, bottom: 0.25, left: 0.05 };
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
  geom: outputGeometry({ fullW: 6000, fullH: 4000, pad: PAD_OF }), pad: PAD_OF, bg: { color: "#ffffff" }, measure, ...canvas,
}).template;

/** userTemplateLayers (state/useFrameTool.js), placed. */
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

// ── Holding one against the other ────────────────────────────────────────────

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
