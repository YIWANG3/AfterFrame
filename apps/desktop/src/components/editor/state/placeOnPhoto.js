import { hasPad, layersFromDisplay } from "../imageMath";
import { scaledSizes } from "../layerSizeFields";

// A frame's generated layers, laid out on the OUTPUT (the cropped photo plus
// `pad`, the margin they were laid out in), → STORED layers, in full-photo coords:
//  • pad=0 → they're in CONTENT (crop) fractions; map content → full photo.
//  • pad>0 → they're in composed-output fractions; layersFromDisplay converts
//    those → full photo (and is an identity no-op for pad=0).
// The layers it is given are left alone.
export function placeOnPhoto(layers, preview, crop, pad) {
  const padZero = !hasPad(pad);
  if (padZero && crop && (crop.x || crop.y || crop.width !== 1 || crop.height !== 1)) {
    // An overlay has no position or size of its own: it covers the content.
    layers = layers.map((l) => (l.type === "overlay" ? l : {
      ...l,
      x: crop.x + l.x * crop.width,
      y: crop.y + l.y * crop.height,
      // Width-fraction / 1920-ref props: content basis → full-photo basis.
      ...scaledSizes(l, crop.width),
    }));
  }
  return layersFromDisplay(layers, preview, crop, pad);
}
