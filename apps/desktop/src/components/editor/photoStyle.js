// The photo's style (canvas.photo; the photo layer's `style` in the document): its corners,
// its shadow and its inner border, a line around the photo drawn outward into the margins.
//
//   { radius, shadow }      0..100 each, as the sliders have them
//   innerBorderWidth        0..100 (render/frameBackdrop.js: of the photo's short edge), on
//                           every side
//   innerBorderWidths       { top, right, bottom, left }, 0..100 each: where they are not all
//                           one, and in place of innerBorderWidth
//   innerBorderSides        only read, as the app's templates write it: the sides, of
//                           PHOTO_SIDES, that innerBorderWidth is of, and the others have none
//   innerBorderColor        "#rrggbb"
//
// A field that is not there is its default, and the inner border's are only written where
// they are another: a photo whose border went back to what it was has the style it had
// before (null too), so nothing is left to compare as a change.

import { PHOTO_SIDES } from "../../../shared/editDocument.mjs";

export { PHOTO_SIDES };
export const DEFAULT_INNER_BORDER_COLOR = "#000000";

const areOne = (widths) => PHOTO_SIDES.every((side) => widths[side] === widths.top);

/** The inner border of a style, or of none, with nothing left out: { widths, color }, `widths`
 *  of each of PHOTO_SIDES. */
export function innerBorderOf(style) {
  const { innerBorderWidth: width = 0, innerBorderWidths: each, innerBorderSides: sides } = style ?? {};
  const widthOf = (side) => (each ? each[side] ?? 0 : !sides || sides.includes(side) ? width : 0);
  return {
    widths: Object.fromEntries(PHOTO_SIDES.map((side) => [side, widthOf(side)])),
    color: (style?.innerBorderColor ?? DEFAULT_INNER_BORDER_COLOR).toLowerCase(),
  };
}

/** `style` with the fields of `patch`, as the photo's panel changes it. Corners or a shadow
 *  make it a style with both, as they always have; the inner border adds only what is not its
 *  default, and takes away what is again.
 *  @param {object} patch  of { radius, shadow, innerBorderColor } and `innerBorderWidths`, the
 *    sides that change */
export function patchPhotoStyle(style, patch) {
  const corners = "radius" in patch || "shadow" in patch;
  const {
    innerBorderWidth: _width, innerBorderWidths: _widths, innerBorderSides: _sides, innerBorderColor: _color, ...next
  } = { ...(corners ? { radius: 0, shadow: 0 } : null), ...style, ...patch };
  const was = innerBorderOf(style);
  const widths = { ...was.widths, ...patch.innerBorderWidths };
  const { color } = innerBorderOf({ innerBorderColor: patch.innerBorderColor ?? was.color });
  if (!areOne(widths)) next.innerBorderWidths = widths;
  else if (widths.top > 0) next.innerBorderWidth = widths.top;
  if (color !== DEFAULT_INNER_BORDER_COLOR) next.innerBorderColor = color;
  return Object.keys(next).length ? next : null;
}

export function clonePhotoStyle(style) {
  if (!style) return null;
  const { innerBorderSides: sides, innerBorderWidths: widths } = style;
  return { ...style, ...(sides && { innerBorderSides: [...sides] }), ...(widths && { innerBorderWidths: { ...widths } }) };
}

/** Whether two styles are the same one: a field that is not there is its default. */
export function photoStyleEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  const [one, other] = [innerBorderOf(a), innerBorderOf(b)];
  return (a.radius ?? 0) === (b.radius ?? 0) && (a.shadow ?? 0) === (b.shadow ?? 0) &&
    one.color === other.color && PHOTO_SIDES.every((side) => one.widths[side] === other.widths[side]);
}
