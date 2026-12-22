// The photo's style (canvas.photo; the photo layer's `style` in the document): its corners,
// its shadow and its inner border, a line around the photo drawn outward into the margins.
//
//   { radius, shadow }      0..100 each, as the sliders have them
//   innerBorderWidth        0..100 (render/frameBackdrop.js: of the photo's short edge)
//   innerBorderColor        "#rrggbb"
//   innerBorderSides        the sides that have the line, of PHOTO_SIDES and in its order
//
// A field that is not there is its default, and the inner border's are only written where
// they are another: a photo whose border went back to what it was has the style it had
// before (null too), so nothing is left to compare as a change.

import { PHOTO_SIDES } from "../../../shared/editDocument.mjs";

export { PHOTO_SIDES };
export const DEFAULT_INNER_BORDER_COLOR = "#000000";

const sidesOf = (sides) => (sides ? PHOTO_SIDES.filter((side) => sides.includes(side)) : [...PHOTO_SIDES]);

/** The inner border of a style, or of none, with nothing left out: { width, color, sides }. */
export function innerBorderOf(style) {
  return {
    width: style?.innerBorderWidth ?? 0,
    color: (style?.innerBorderColor ?? DEFAULT_INNER_BORDER_COLOR).toLowerCase(),
    sides: sidesOf(style?.innerBorderSides),
  };
}

/** `style` with the fields of `patch`, as the Frame panel's controls change it. Corners or
 *  a shadow make it a style with both, as they always have; the inner border adds only what
 *  is not its default, and takes away what is again. */
export function patchPhotoStyle(style, patch) {
  const corners = "radius" in patch || "shadow" in patch;
  const { innerBorderWidth: _width, innerBorderColor: _color, innerBorderSides: _sides, ...next } = {
    ...(corners ? { radius: 0, shadow: 0 } : null), ...style, ...patch,
  };
  const { width, color, sides } = innerBorderOf({ ...style, ...patch });
  if (width > 0) next.innerBorderWidth = width;
  if (color !== DEFAULT_INNER_BORDER_COLOR) next.innerBorderColor = color;
  if (sides.length < PHOTO_SIDES.length) next.innerBorderSides = sides;
  return Object.keys(next).length ? next : null;
}

export function clonePhotoStyle(style) {
  if (!style) return null;
  return { ...style, ...(style.innerBorderSides ? { innerBorderSides: [...style.innerBorderSides] } : null) };
}

/** Whether two styles are the same one: a field that is not there is its default. */
export function photoStyleEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  const [one, other] = [innerBorderOf(a), innerBorderOf(b)];
  return (a.radius ?? 0) === (b.radius ?? 0) && (a.shadow ?? 0) === (b.shadow ?? 0) &&
    one.width === other.width && one.color === other.color && one.sides.join() === other.sides.join();
}
