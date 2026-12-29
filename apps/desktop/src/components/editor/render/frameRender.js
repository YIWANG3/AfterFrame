// A frame template's numbers: its EXIF line and tokens, the logos it needs, its
// layout reference and margins. The document lays a template out with them
// (doc/resolveInstance.js) and the render plan draws it (R2); the way this file
// once drew a frame itself is frozen for tests in doc/testing/frozenFrameRender.js.
//
// All template sizes/insets are fractions of one LAYOUT REFERENCE length
// (WREF, see layoutRef()), so output is resolution-independent.

import { brandIdForExif, lockupGrowth, logoHeightFor, pickVariant } from "./frameLogos";
import { resolveCanvasPad } from "../imageMath";
import { mockupById } from "../mockups";
import { mockupBodyPad, mockupLayout } from "./mockupLayout";
import {
  formatAperture, formatShutterSpeed, formatFocalLength, formatISO,
} from "../../../utils/format";

const EXIF_FORMATTERS = {
  focal: (e) => formatFocalLength(e.focal_length),
  aperture: (e) => formatAperture(e.aperture),
  shutter: (e) => formatShutterSpeed(e.shutter_speed),
  iso: (e) => formatISO(e.iso),
};

// Labeled mode (Phocus "Aperture | f/13"): a word label + bare value. ISO drops
// its baked-in "ISO " prefix since the label already says it.
const EXIF_LABELS = { focal: "Focal", aperture: "Aperture", shutter: "Shutter", iso: "ISO" };
const EXIF_VALUES = {
  focal: (e) => formatFocalLength(e.focal_length),
  aperture: (e) => formatAperture(e.aperture),
  shutter: (e) => formatShutterSpeed(e.shutter_speed),
  iso: (e) => (Number(e?.iso) ? String(Math.round(Number(e.iso))) : null),
};

export function formatExif(fields, exif, { labeled = false, sep } = {}) {
  const parts = (fields || [])
    .map((f) => {
      if (labeled) {
        const v = EXIF_VALUES[f] ? EXIF_VALUES[f](exif) : null;
        return v ? `${EXIF_LABELS[f] || ""} | ${v}` : null;
      }
      return EXIF_FORMATTERS[f] ? EXIF_FORMATTERS[f](exif) : null;
    })
    .filter(Boolean);
  // Hasselblad's separator is the pipe, never a middot. Labeled groups sit apart
  // with wide space (the pipe lives inside each "Label | value"); a value-only
  // line falls back to a spaced pipe. Override per-template via `sep`.
  return parts.join(sep || (labeled ? "       " : "   |   "));
}

function captureDate(exif) {
  const t = exif?.capture_time;
  if (!t) return "";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}

export function resolveTokens(str, exif, profile, coveredFields = new Set()) {
  if (str == null) return "";
  return String(str).replace(/\{(\w+)\}/g, (_, key) => {
    if (coveredFields.has(key)) return "";
    switch (key) {
      // The camera's display name (the user's, or Canon's R6m2 as R6 Mark II).
      case "camera_model": return exif?.camera_label || exif?.camera_model || "";
      case "lens_model": return exif?.lens_model || "";
      case "date": return captureDate(exif);
      case "author": return profile?.author || "";
      default: return "";
    }
  }).trim();
}

export function coveredFieldsFromLogoVariants(variants) {
  return new Set((variants || []).flatMap((variant) => variant?.covers || []));
}

// A logo's color is normally template-driven (dark on light frames, white on
// dark). But brands with an ICONIC color (Canon red, Sony α orange) carry a
// `color` in the manifest and should keep it — except when a template forces a
// specific non-neutral color (e.g. the gold preset). colorLocked brands (Leica)
// keep their SVG colors regardless.
const NEUTRAL_LOGO_COLORS = new Set([undefined, "#141414", "#f4f4f4", "#ffffff"]);
function logoColorFor(el, variant, override) {
  // One the user chose for this logo is over a mark's own.
  if (el.own && el.color && canTint(variant)) return el.color;
  // User override (黑/白/灰/金) wins — except color-locked marks (Leica) that
  // can't be cleanly re-tinted; those keep their original.
  if (override && !variant?.colorLocked) return override;
  const base = el.color || "#141414";
  // Per-VARIANT iconic color: Canon's wordmark is red, Sony's α symbol is orange,
  // but Sony's corporate SONY wordmark stays mono — so the color lives on the
  // variant, not the brand.
  if (!variant?.colorLocked && variant?.color && NEUTRAL_LOGO_COLORS.has(el.color)) return variant.color;
  return base;
}

/** Whether a mark can be drawn in a colour that is chosen for it. */
export const canTint = (variant) => !!variant && (!variant.colorLocked || !!variant.oneColor);

/** Return the rotated visual bounds of a logo and optionally keep them inside
 *  the canvas vertically. `scale` and width are output-width fractions; height
 *  is converted to an output-height fraction. */
export function fitLogoBounds({
  x, y, scale, aspect, rotation, outW, outH, clampY = false, edgeInsetY = 0,
}) {
  const normalizedRotation = ((rotation % 180) + 180) % 180;
  const quarterTurn = Math.abs(normalizedRotation - 90) < 0.001;
  const boundsFor = (nextScale) => ({
    w: quarterTurn ? nextScale / aspect : nextScale,
    h: quarterTurn
      ? nextScale * (outW / outH)
      : (nextScale / aspect) * (outW / outH),
  });

  let fittedScale = scale;
  let bounds = boundsFor(fittedScale);
  let fittedY = y;
  if (clampY) {
    const availableH = Math.max(0.01, 1 - edgeInsetY * 2);
    if (bounds.h > availableH) {
      fittedScale *= availableH / bounds.h;
      bounds = boundsFor(fittedScale);
    }
    const minY = edgeInsetY + bounds.h / 2;
    const maxY = 1 - edgeInsetY - bounds.h / 2;
    fittedY = minY <= maxY ? Math.min(maxY, Math.max(minY, fittedY)) : 0.5;
  }

  return { x, y: fittedY, scale: fittedScale, ...bounds };
}

/** Logos a template needs for this photo: [{ brandId, variant, color, colorLocked, key, heightPx }]. */
export function collectLogoNeeds(template, exif, registry, geom, logoColor) {
  const brandId = brandIdForExif(exif, registry);
  const brand = brandId ? registry.byId.get(brandId) : null;
  const needs = [];
  for (const el of template.elements) {
    if (el.type !== "logo" || !brand) continue;
    const variant = pickVariant(brand, {
      variantId: el.variant, kind: el.kind, strict: el.strict,
      // A brand mark placed as such skips the model's own logo.
      model: el.brandOnly ? undefined : exif?.camera_model,
    });
    if (!variant) continue;
    const color = logoColorFor(el, variant, logoColor);
    const colorLocked = !!variant.colorLocked && !(el.own && el.color && canTint(variant));
    const key = `${brandId}:${variant.id}:${colorLocked ? "orig" : color}`;
    // Prepare at a generous size so the same cached logo stays crisp in both the
    // small thumbnails and the big preview (cache is keyed by color, not size).
    const heightPx = Math.min(1400, Math.max(Math.round(320 * lockupGrowth(variant)),
      Math.round((el.style?.size || 0.05) * logoHeightFor(variant, el) * (geom?.outH || 1600) * 2.5)));
    needs.push({
      brandId, variant, color, colorLocked, tintableColors: variant.tintableColors,
      key, heightPx, file: variant.file, own: !colorLocked && !!el.own,
      // One of my logos standing in for the brand's (withBrandLogos): its id.
      personal: variant.personal || null,
    });
  }
  return needs;
}

// Template fractions (pad bands, insets, text size, logo height) are all
// relative to ONE reference length so the frame chrome scales as a unit. That
// reference is the photo's SHORT edge × 1.5 — i.e. exactly the width of a 3:2
// landscape frame (the aspect the templates were tuned on), so 3:2 renders as
// before while portrait, square and panoramic photos get the same visual weight
// of logo/text/margins relative to the picture. Sizing by raw width made a
// 16:9/pano logo ~2× the height-relative size of the same logo on a 4:5.
const LAYOUT_REF_PER_SHORT_EDGE = 1.5;
export function layoutRef(width, height) {
  return Math.min(width, height) * LAYOUT_REF_PER_SHORT_EDGE;
}

export function geometry(photo, template, adjust) {
  const photoW = photo.width || photo.naturalWidth;
  const href = photo.height || photo.naturalHeight;
  // A camera mockup: the template's text and margins go with the bigger of
  // the camera and the photo, so they read the same on every camera.
  const mockup = template.canvas?.mockup;
  const asset = mockup ? mockupById(mockup.id) : null;
  let wref = layoutRef(photoW, href);
  if (asset) {
    const { camera } = mockupLayout(asset, mockup, { x: 0, y: 0, width: photoW, height: href });
    wref = Math.max(wref, layoutRef(camera.width, camera.height));
  }
  const pad = template.canvas?.pad || {};
  const m = adjust?.margin ?? 1; // "blank area" knob scales the padding bands
  let padPx = {
    top: (pad.top || 0) * wref * m,
    right: (pad.right || 0) * wref * m,
    bottom: (pad.bottom || 0) * wref * m,
    left: (pad.left || 0) * wref * m,
  };
  // The template's margins go around the camera, whose body reaches out from
  // the photo by its own margins (the same ones the editor adds in
  // resolveCanvasPad).
  const body = asset ? mockupBodyPad(asset, mockup, photoW, href) : null;
  if (body) {
    padPx = {
      top: padPx.top + body.top, right: padPx.right + body.right,
      bottom: padPx.bottom + body.bottom, left: padPx.left + body.left,
    };
  }
  // A template with a canvas ratio (a 9:16 story): the margins widen on the
  // narrow axis, the same way the editor lays a ratio out (resolveCanvasPad),
  // and the elements anchor in the widened bands.
  if (template.canvas?.aspect) {
    const short = Math.min(photoW, href);
    const wide = resolveCanvasPad({
      pad: { top: padPx.top / short, right: padPx.right / short, bottom: padPx.bottom / short, left: padPx.left / short },
      aspect: template.canvas.aspect,
    }, photoW, href);
    padPx = { top: wide.top * short, right: wide.right * short, bottom: wide.bottom * short, left: wide.left * short };
  }
  const outW = Math.round(photoW + padPx.left + padPx.right);
  const outH = Math.round(href + padPx.top + padPx.bottom);
  const bandPx = body ? {
    top: padPx.top - body.top, right: padPx.right - body.right,
    bottom: padPx.bottom - body.bottom, left: padPx.left - body.left,
  } : null;
  return { wref, photoW, href, padPx, outW, outH, bandPx };
}

/** Average luminance (0..1) of a canvas region — for picking legible text color
 *  on a photo. Sampled AFTER the photo + scrim are drawn, so the scrim counts. */
export function sampleLuminance(ctx, cx, cy, w, h) {
  const x = Math.max(0, Math.round(cx - w / 2));
  const y = Math.max(0, Math.round(cy - h / 2));
  const ww = Math.max(1, Math.min(ctx.canvas.width - x, Math.round(w)));
  const hh = Math.max(1, Math.min(ctx.canvas.height - y, Math.round(h)));
  let data;
  try { data = ctx.getImageData(x, y, ww, hh).data; } catch { return 0.3; }
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 16) { // every 4th pixel
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    n++;
  }
  return n ? sum / n / 255 : 0.3;
}

/** The template's layout reference per short edge of a photo w×h: how its
 *  margin fractions turn into the editor's (short-edge) margins. */
export function templateLayoutUnit(template, w, h) {
  return geometry({ width: w, height: h }, template, { text: 1, margin: 1 }).wref / Math.min(w, h);
}
