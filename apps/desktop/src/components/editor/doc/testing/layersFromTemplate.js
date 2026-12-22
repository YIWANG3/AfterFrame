// A user template laid out on a photo as it was before a template was an instance on the
// artboard. Today's is resolveUser (resolveInstance.js), a port of this, which the tests hold
// to it. Only tests import this.

import { extent, placeAxis, resolveSource, textBox } from "../../frameUserTemplates";
import { sizeFieldsOf } from "../../layerSizeFields";
import { textForFont } from "../../render/frameGlyphs";

// The sizes a template keeps in short edges (templateFromLayers), against the output width.
// A template saved before its sizeS had a field keeps the value in its style, as it has been
// drawn all along.
function sizesFromShorts(saved, g) {
  const sizes = {};
  for (const field of sizeFieldsOf(saved)) {
    const inShorts = saved.sizeS?.[field];
    if (inShorts != null) sizes[field] = (inShorts * g.short * 1920) / g.outW;
    else if (saved[field] == null && field !== "glowBlur") sizes[field] = 0;
  }
  return sizes;
}

/**
 * A user template on a photo → layers in the OUTPUT basis (positions as output
 * fractions, sizes relative to the output width). Each carries its saved layer's
 * place in the template ("l0", "l1", …) as its presetKey, as a built-in's carry
 * their element's key: one that resolves to nothing is left out, the others keep
 * theirs.
 * @param {object} tpl  a user template
 * @param {object} args
 * @param {object} args.geom     outputGeometry() of the photo with the template's pad
 * @param {object} args.exif     the photo's EXIF (useFrameResources exifFromItem)
 * @param {object} args.profile  { author }
 * @param {Function} args.measure  as in templateFromLayers
 * @param {(ref: object, heightPx: number) => ({ src, naturalWidth, naturalHeight } | null)} args.logoFor
 *   the brand logo for this photo, or null when its camera has none: the layer is left out
 */
export function layersFromTemplate(tpl, { geom, exif, profile, measure, logoFor }) {
  const g = geom;
  const layers = [];
  for (const [index, saved] of (tpl?.layers || []).entries()) {
    const presetKey = `l${index}`;
    if (saved.type === "overlay") {
      layers.push({ ...saved, presetKey });
      continue;
    }
    const { pin, heightS, sizeS, ...style } = saved;
    if (saved.type === "sticker") {
      const heightPx = (heightS || 0) * g.short;
      const image = saved.logoRef ? logoFor?.(saved.logoRef, heightPx) : null;
      if (saved.logoRef && !image) continue;
      const naturalWidth = image?.naturalWidth ?? saved.naturalWidth;
      const naturalHeight = image?.naturalHeight ?? saved.naturalHeight;
      const widthPx = heightPx * (naturalWidth && naturalHeight ? naturalWidth / naturalHeight : 1);
      const { ew, eh } = extent(widthPx, heightPx, saved.rotation);
      layers.push({
        ...style,
        presetKey,
        ...sizesFromShorts(saved, g),
        ...(image ? { stickerPath: image.src, naturalWidth, naturalHeight } : {}),
        x: placeAxis(pin?.h, ew / 2, g.outW, g.short) / g.outW,
        y: placeAxis(pin?.v, eh / 2, g.outH, g.short) / g.outH,
        scale: widthPx / g.outW,
      });
      continue;
    }
    // A camera name's α in a font without one: its own a (frameGlyphs).
    const text = saved.tokenSource ? textForFont(resolveSource(saved.tokenSource, exif, profile), style.fontFamily) : saved.text;
    if (!text) continue; // a token this photo has no value for: hidden, as built-ins do
    const layer = { ...style, presetKey, ...sizesFromShorts(saved, g), text };
    const { w, h } = textBox(layer, (sizeS?.fontSize ?? 0) * g.short, measure);
    const { ew, eh } = extent(w, h, saved.rotation);
    layer.x = placeAxis(pin?.h, ew / 2, g.outW, g.short) / g.outW;
    layer.y = placeAxis(pin?.v, eh / 2, g.outH, g.short) / g.outH;
    layers.push(layer);
  }
  return layers;
}
