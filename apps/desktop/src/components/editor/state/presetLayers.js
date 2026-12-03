// A frame template laid out on a photo → the editor's own canvas settings and
// layers, before they are placed (useFrameTool.placeLayers). Pure: what is
// measured, loaded or looked up comes in as an argument.

import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { logoRefOf, tokenSourceOf } from "../frameUserTemplates";
import { isPersonalLogoRef } from "../render/personalLogos";

/**
 * A built-in template's canvas as the editor keeps it. `g` is the template's
 * geometry() on the photo, `short` the photo's short edge.
 */
export function builtinCanvas(tpl, g, short) {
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
 * What buildFrameLayers made of a built-in template → real editable layers.
 * @param {object} args
 * @param {Array}  args.built    buildFrameLayers' layers
 * @param {object} args.tpl      the template they were built from (after prepareMockup)
 * @param {object} args.g        its geometry() on the photo
 * @param {Function} args.measure  as in frameUserTemplates.templateFromLayers
 * @param {Map}    args.images   logo key → its image
 * @param {string} [args.label]  a camera logo layer's name in the layer list
 * @returns {{ layers: Array, stickerImages: Map }} stickerImages: the logos' images by the src their layers have
 */
export function builtinPresetLayers({ built, tpl, g, measure, images, label }) {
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
export function userPresetLayers(layers, { label }) {
  return layers.map((l) => {
    if (l.type === "overlay") return createOverlayLayer({ ...l, fromPreset: true });
    if (l.type === "sticker") {
      const { stickerPath, naturalWidth, naturalHeight, sourceLabel, ...rest } = l;
      const name = l.logoRef && !isPersonalLogoRef(l.logoRef) ? label : sourceLabel;
      return createStickerLayer({ stickerPath, naturalWidth, naturalHeight, sourceLabel: name }, { ...rest, fromPreset: true });
    }
    return { ...createDefaultLayer({}), ...l, fromPreset: true };
  });
}
