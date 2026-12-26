// A built-in template as render/frameRender.js laid it out and drew its canvas
// before R2 drew frames by the document's render plan, frozen for the tests that
// hold the document's frame against it (todaysFrame.js, composeArtboard.test.js,
// sampleBase.test.js): buildFrameLayers, drawFrameBase and what they call, copied
// as they were at 2ef72ef3. Only tests import this.
//
// The helpers it uses (formatExif, resolveTokens, fitLogoBounds, sampleLuminance,
// composeArtboard, the logo registry …) are the live ones.

import { drawScrim } from "../../render/canvasHelpers";
import { FRAME_FONTS } from "../../frameTemplates";
import { fillOfBg } from "../frameCommands";
import { brandIdForExif, logoHeightFor, pickVariant } from "../../render/frameLogos";
import { bgUsesPhoto } from "../../render/frameBackdrop";
import { composeArtboard } from "../../render/composeArtboard";
import { mockupById, mockupImageIfLoaded } from "../../mockups";
import { mockupHidesPhoto } from "../../render/mockupLayout";
import { textForFont } from "../../render/frameGlyphs";
import {
  coveredFieldsFromLogoVariants, fitLogoBounds, formatExif, resolveTokens, sampleLuminance,
} from "../../render/frameRender";

// drawLayers anchors a text layer's *box center* at x (align only shifts the
// glyph by ±tw/2 within that box). To make left/right-anchored frame text sit
// flush at the margin, we measure the rendered width and offset x accordingly.
let _measureCtx = null;
function measureTextWidth(text, { fontPx, weight, italic, family, tracking }) {
  if (!_measureCtx) _measureCtx = document.createElement("canvas").getContext("2d");
  _measureCtx.font = `${italic ? "italic " : ""}${weight} ${fontPx}px "${family}", sans-serif`;
  if ("letterSpacing" in _measureCtx) _measureCtx.letterSpacing = `${(tracking || 0) * fontPx}px`;
  return _measureCtx.measureText(text || " ").width;
}

// Resolve an anchor to a point on the OUTPUT canvas (fractional x/y) + text
// align. `region` selects which padding band; h/v place within it; inset is a
// margin from the edges; dy nudges vertically. All fractions are of WREF.
function resolveAnchor(anchor, geom, adjust) {
  const { outW, outH, wref } = geom;
  // Around a camera mockup the bands are the margins outside the camera, not
  // the camera's own body around the photo.
  const padPx = geom.bandPx || geom.padPx;
  const m = adjust?.margin ?? 1; // offsets scale with the band so layout stays proportional
  const inset = (anchor.inset ?? 0.05) * wref * m;
  const dy = (anchor.dy ?? 0) * wref * m;
  const dx = (anchor.dx ?? 0) * wref * m;

  // Side strips — a left/right padding band; content (usually rotated text) is
  // centered across the narrow strip and placed by v over the FULL height.
  if (anchor.region === "left" || anchor.region === "right") {
    const bandLeft = anchor.region === "left" ? 0 : outW - padPx.right;
    const bandW = anchor.region === "left" ? padPx.left : padPx.right;
    const hFrac = anchor.h === "left" ? 0.3 : anchor.h === "right" ? 0.7 : 0.5;
    const vF = typeof anchor.v === "number" ? anchor.v
      : anchor.v === "top" ? 0.12 : anchor.v === "bottom" ? 0.88 : 0.5;
    return { x: (bandLeft + bandW * hFrac + dx) / outW, y: (outH * vF + dy) / outH, align: "center" };
  }

  let bandTop, bandH;
  if (anchor.region === "top") { bandTop = 0; bandH = padPx.top; }
  else if (anchor.region === "bottom") { bandTop = outH - padPx.bottom; bandH = padPx.bottom; }
  else { bandTop = 0; bandH = outH; } // "full"

  const vFrac = typeof anchor.v === "number" ? anchor.v
    : anchor.v === "top" ? 0.32 : anchor.v === "bottom" ? 0.68 : 0.5;
  const yPx = bandTop + bandH * vFrac + dy;

  let xPx, align;
  if (anchor.h === "left") { xPx = inset; align = "left"; }
  else if (anchor.h === "right") { xPx = outW - inset; align = "right"; }
  else { xPx = outW / 2; align = "center"; }
  xPx += dx;

  return { x: xPx / outW, y: yPx / outH, align };
}

// A logo's color is normally template-driven (dark on light frames, white on
// dark). But brands with an ICONIC color (Canon red, Sony α orange) carry a
// `color` in the manifest and should keep it — except when a template forces a
// specific non-neutral color (e.g. the gold preset). colorLocked brands (Leica)
// keep their SVG colors regardless.
const NEUTRAL_LOGO_COLORS = new Set([undefined, "#141414", "#f4f4f4", "#ffffff"]);
function logoColorFor(el, variant, override) {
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

/** Is the template's text drawn over photo pixels: on the photo itself (the
 *  overlay family), or in margins filled with the photo's colours or the photo
 *  blurred? Such text picks black or white by what is behind it, and gets a
 *  soft shadow, as no fixed colour reads on every photo. */
export function onPhotoPixels(template) {
  return template.family === "overlay" || bgUsesPhoto(template.canvas?.bg);
}

/** The template's canvas without its layers: background (a flat colour, a
 *  gradient, the photo's colours or the photo blurred), the photo with its
 *  corners and shadow, and the scrim on the photo. */
export function drawFrameBase(ctx, template, photo, g) {
  const short = Math.min(g.photoW, g.href);
  const rect = { x: g.padPx.left, y: g.padPx.top, width: g.photoW, height: g.href };
  const mockup = template.canvas?.mockup;
  const asset = mockup ? mockupById(mockup.id) : null;
  composeArtboard(ctx, {
    W: g.outW, H: g.outH, contentRect: rect, short, photo,
    fill: fillOfBg(template.canvas?.bg), photoStyle: template.canvas?.photo,
    mockup: asset && { asset, spec: mockup, image: mockupImageIfLoaded(mockup.id) },
  });
  // On a camera's "screen" the photo is on its display: no scrim.
  if (asset && mockupHidesPhoto(mockup)) return;
  // Optional edge scrim — keeps on-photo (overlay) text legible regardless of
  // how bright the photo is at the edge.
  drawScrim(ctx, template.canvas?.scrim, rect);
}

// Turn a template's declarative elements into concrete drawable layers
// (text + sticker/logo) at anchor-resolved positions. Extracted from
// renderFrame so the same "template → layers" conversion can feed both the
// baked export and (later) the editable layer stack. Takes `ctx` because
// overlay (on-photo) text picks its color from the luminance already drawn.
// doc/resolveInstance.js lays a template out the same way for the document; a
// change here is one there too (doc/layout.test.js holds the two together).
export function buildFrameLayers(ctx, { template, exif, profile, geom, adjust, factor, registry, logoImages, logoColor, isOverlay }) {
  const g = geom;
  const adj = adjust;
  const { wref, outW, outH } = geom;
  // Resolve which brand applies, for logo lookup.
  const brandId = brandIdForExif(exif, registry);
  const brand = brandId ? registry.byId.get(brandId) : null;

  // Resolve logo slots once. A product lockup can declare that it already
  // contains an EXIF field (e.g. Luna Ultra includes the camera model). Only
  // suppress that text when the matching logo image is actually available.
  const resolvedLogoElements = new Map();
  if (brand) {
    template.elements.forEach((el, index) => {
      if (el.type !== "logo") return;
      const variant = pickVariant(brand, {
        variantId: el.variant, kind: el.kind, strict: el.strict,
      // A brand mark placed as such skips the model's own logo.
      model: el.brandOnly ? undefined : exif?.camera_model,
      });
      if (!variant) return;
      const color = logoColorFor(el, variant, logoColor);
      const key = `${brandId}:${variant.id}:${variant.colorLocked ? "orig" : color}`;
      const img = logoImages.get(key);
      if (img) resolvedLogoElements.set(index, { variant, color, key, img });
    });
  }
  const coveredFields = coveredFieldsFromLogoVariants(
    [...resolvedLogoElements.values()].map(({ variant }) => variant),
  );

  // Dual-logo templates degrade gracefully on single-mark brands: if only one
  // of the two logo slots resolves, center it via each element's `soloAnchor`.
  const resolvedLogos = resolvedLogoElements.size;
  const solo = template.family === "dual" && resolvedLogos === 1;

  // Vertical auto-centering for text stacks: elements sharing a `group` are
  // centered as a unit around their shared anchor. So when a line is empty —
  // e.g. a fixed-lens camera (Ricoh GR, Fuji X100) has no lens_model — the
  // remaining line(s) stay centered instead of hanging off to one side. The
  // computed offset is ADDED to the group's shared base `dy`.
  const groupDy = new Map();
  const groupStyle = new Map();
  const groupMembers = new Map();
  const stacks = new Map();
  template.elements.forEach((el, i) => {
    if (!el.group || el.type === "logo") return;
    if (!groupMembers.has(el.group)) groupMembers.set(el.group, []);
    groupMembers.get(el.group).push(i);
    const t = el.type === "exif"
      ? formatExif(el.fields, exif, { labeled: el.labeled, sep: el.sep })
      : resolveTokens(el.content, exif, profile, coveredFields);
    if (!t) return; // empty line — excluded from the stack
    if (!stacks.has(el.group)) stacks.set(el.group, []);
    stacks.get(el.group).push(i);
  });
  for (const [group, idxs] of stacks) {
    const members = groupMembers.get(group) || [];
    // If the primary line is absent (for Luna Ultra it is already present in
    // the product lockup), promote the remaining lens line into the primary
    // line's visual role instead of leaving a tiny gray orphan.
    if (idxs.length === 1 && members[0] !== idxs[0]) {
      groupStyle.set(idxs[0], {
        ...(template.elements[idxs[0]].style || {}),
        ...(template.elements[members[0]]?.style || {}),
      });
    }
    const lh = idxs.map((i) => ((groupStyle.get(i) || template.elements[i].style)?.size || 0.02) * adj.text * 1.6);
    const total = lh.reduce((s, h) => s + h, 0);
    let cur = -total / 2;
    idxs.forEach((i, k) => { groupDy.set(i, cur + lh[k] / 2); cur += lh[k]; });
  }

  const layers = [];
  for (let ei = 0; ei < template.elements.length; ei++) {
    const el = template.elements[ei];
    let anchorDef = solo && el.soloAnchor ? { ...el.anchor, ...el.soloAnchor } : el.anchor;
    if (groupDy.has(ei)) anchorDef = { ...anchorDef, dy: (anchorDef.dy || 0) + groupDy.get(ei) };
    const a = resolveAnchor(anchorDef, g, adj);

    if (el.type === "logo") {
      const resolved = resolvedLogoElements.get(ei);
      if (!resolved) continue;
      const { variant, key, img } = resolved;
      // Size logos by HEIGHT (× a per-variant multiplier that normalizes tall
      // square symbols vs short wide wordmarks), so ONE template renders any
      // brand's mark at a consistent visual weight. drawLayers wants the sticker
      // scale as a WIDTH fraction of the output, so convert via the real aspect.
      const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : (variant.aspect || 1);
      const heightFrac = (el.style?.size || 0.05) * logoHeightFor(variant, el) * adj.text;
      const scale = heightFrac * aspect * factor;
      // In a narrow side strip a wide wordmark won't fit horizontally — rotate it
      // to read vertically. Square-ish marks (symbols/roundels) stay upright.
      const inStrip = anchorDef.region === "left" || anchorDef.region === "right";
      const rotation = (inStrip && aspect > 1.6) ? 90 : (el.style?.rotation ?? 0);
      // A wide wordmark becomes tall after the automatic 90° rotation. Clamp
      // that ROTATED box inside the canvas; otherwise a top anchor such as 0.1
      // can place its first letters above the frame and crop them off.
      const bounds = fitLogoBounds({
        x: a.x,
        y: a.y,
        scale,
        aspect,
        rotation,
        outW,
        outH,
        clampY: inStrip,
        edgeInsetY: inStrip ? Math.max(2 / outH, 0.015 * wref / outH) : 0,
      });
      // Stickers are CENTER-anchored. Shift by half the ROTATED visual width so
      // its edge (not its center) sits flush at the margin.
      let lx = a.x;
      if (a.align === "left") lx = a.x + bounds.w / 2;
      else if (a.align === "right") lx = a.x - bounds.w / 2;
      layers.push({
        type: "sticker", stickerPath: key, ei,
        x: lx, y: bounds.y, scale: bounds.scale,
        // Bounding box for editor hit-testing: size (output fractions) + the
        // element's ROTATED visual center (cx/cy). Stickers are center-anchored,
        // so cx/cy are also the draw position.
        box: { w: bounds.w, h: bounds.h, cx: lx, cy: bounds.y },
        rotation, opacity: el.style?.opacity ?? 100,
        outlineWidth: 0, outlineColor: "#fff",
        // On a photo, give the mark a soft shadow so a light logo survives a
        // bright background (we can't re-tint the cached image per-region).
        shadow: isOverlay, shadowColor: "#000000", shadowOpacity: 45,
        shadowBlur: 10, shadowX: 0, shadowY: 0,
      });
      continue;
    }

    // text / exif -> a text layer
    let text;
    if (el.type === "exif") text = formatExif(el.fields, exif, { labeled: el.labeled, sep: el.sep });
    else text = resolveTokens(el.content, exif, profile, coveredFields);
    if (!text) continue; // hide elements with no value

    const style = groupStyle.get(ei) || el.style || {};
    const family = FRAME_FONTS[style.font] || FRAME_FONTS.grotesk;
    // A camera name's α in a font without one: its own a (frameGlyphs).
    text = textForFont(text, family);
    const weight = style.weight ?? 400;
    const italic = !!style.italic;
    const tracking = style.tracking ?? 0;
    const sizeFrac = (style.size || 0.02) * adj.text;
    const fontPx = sizeFrac * wref; // rendered px
    const tw = measureTextWidth(text, { fontPx, weight, italic, family, tracking });
    let x = a.x;
    if (a.align === "left") x = a.x - (tw / 2) / outW;
    else if (a.align === "right") x = a.x + (tw / 2) / outW;

    // On-photo text: choose black/white by the luminance behind it (scrim
    // included) and add an opposite-color soft shadow, so it's legible on any
    // photo — solving "dark text vanishes on a dark photo" and vice versa.
    let fillColor = style.color || "#141414";
    let shadow = false, shadowColor = "#000000";
    if (isOverlay && ctx) {
      // On-photo text: pick black/white by the luminance behind it (needs the
      // photo already drawn — i.e. a real ctx).
      const lum = sampleLuminance(ctx, a.x * outW, a.y * outH, outW * 0.34, fontPx * 1.6);
      const dark = lum < 0.55;
      fillColor = dark ? "#ffffff" : "#141414";
      shadowColor = dark ? "#000000" : "#ffffff";
      shadow = true;
    } else if (isOverlay) {
      // No ctx (generating layers for the editor / hit-testing, before any
      // render): can't sample — assume a light mark on the photo.
      fillColor = "#ffffff";
      shadowColor = "#000000";
      shadow = true;
    }

    layers.push({
      type: "text", text, ei,
      x, y: a.y, align: a.align,
      // Bounding box for editor hit-testing: size (output fractions) + the text's
      // VISUAL center (cx/cy). drawLayers positions by align, so the center sits
      // ±half-width off the anchor a.x depending on alignment.
      box: {
        w: tw / outW, h: (fontPx * 1.2) / outH,
        cx: a.x + (a.align === "left" ? (tw / 2) / outW : a.align === "right" ? -(tw / 2) / outW : 0),
        cy: a.y,
      },
      fontFamily: family,
      fontSize: sizeFrac * 1920 * factor,
      fontWeight: weight,
      bold: false,
      italic,
      tracking,
      fillMode: "solid",
      fillColor,
      fillOpacity: 100,
      opacity: style.opacity ?? 100,
      bgMode: "none",
      strokeEnabled: false,
      shadow,
      shadowColor,
      shadowOpacity: 38,
      shadowBlur: sizeFrac * 1920 * factor * 0.4,
      shadowX: 0,
      shadowY: 0,
      rotation: style.rotation ?? 0,
    });
  }
  return layers;
}
