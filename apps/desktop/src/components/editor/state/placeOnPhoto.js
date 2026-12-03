import { layersFromDisplay } from "../imageMath";

// A frame's generated layers, laid out on the OUTPUT (the cropped photo plus
// `pad`, the margin they were laid out in), → STORED layers, in full-photo coords.
// The layers it is given are left alone.
export function placeOnPhoto(layers, preview, crop, pad) {
  return layersFromDisplay(layers, preview, crop, pad);
}
