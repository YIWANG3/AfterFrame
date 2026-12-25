// What the artboard's background and the photo's grading are in a document.

const luts = new WeakMap(); // a photo's adjustments → its LUT, or null

/** The LUT the photo is graded with, { id, name, strength, hash? }, or null: the first of
 *  its adjustments that is one and is on. The same object for the same adjustments. */
export function lutOf(adjustments) {
  if (!luts.has(adjustments)) {
    const found = adjustments.find((item) => item.kind === "lut" && item.enabled && item.lut);
    const { id, name, hash } = found?.lut ?? {};
    luts.set(adjustments, found ? { id, name, strength: found.strength, ...(hash ? { hash } : null) } : null);
  }
  return luts.get(adjustments);
}

/** What a background is: "solid", "gradient", or of the photo "palette" (its colours) or
 *  "blur"; null for none. */
export function backgroundMode(fill) {
  if (!fill) return null;
  return fill.kind === "derived" ? fill.mode : fill.kind;
}

/** Is this background made of the photo? */
export const isOfPhoto = (fill) => ["palette", "blur"].includes(backgroundMode(fill));
