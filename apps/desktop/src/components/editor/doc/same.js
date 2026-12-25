// Whether two things of an edit say the same, and which number one of an edit was meant to
// be. What is set goes by it: what is given again, or is what the step before had, changes
// nothing and is no step.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { backgroundMode } from "./canvasCommands";

/** The same, but for the last digits, which a number loses on its way to the artboard and
 *  back. One that is left out is the same as none. */
export function near(a, b) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return valueEquals(a ?? null, b ?? null);
  return Object.keys({ ...a, ...b }).every((key) => near(a[key], b[key]));
}

/** A size or an angle that is a whole number but for its last digits is that number: it was
 *  asked for as one, and came as so many times what it was. */
export function whole(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) <= 1e-9 * Math.max(1, Math.abs(value)) ? nearest + 0 : value;
}

/** To the bit: a gesture that changes nothing gives back the crop it had
 *  (state/cropGestures.js). */
export function sameCrop(a, b) {
  return a.cx === b.cx && a.cy === b.cy && a.w === b.w && a.h === b.h;
}

/** Of two LUTs as the photo is graded by them (canvasCommands.lutOf), or none: a name makes
 *  no difference, and neither does the hash of its file. */
export function sameLut(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.id === b.id && a.strength === b.strength;
}

// Field by field, with no JSON made of them: what is dragged is compared on every move.
function sameStops(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  if (a.length !== b.length) return false;
  return a.every((stop, i) => stop.pos === b[i].pos && stop.color === b[i].color && stop.opacity === b[i].opacity);
}

export function sameGradient(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.from === b.from && a.to === b.to && a.fromOpacity === b.fromOpacity &&
    a.toOpacity === b.toOpacity && a.angle === b.angle && sameStops(a.stops, b.stops);
}

/** Of two backgrounds, or none: what they are, and what they keep of what they were before.
 *  One made of the photo is of the one photo there is, whichever it says (`from`). */
export function sameFill(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return backgroundMode(a) === backgroundMode(b) && a.color === b.color && a.blur === b.blur && a.angle === b.angle &&
    sameGradient(a.gradient, b.gradient);
}
