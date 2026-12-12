// The main process's save of a plan (docs/edit-document.md, 6.5): the photo's file read by
// sharp, turned, mirrored, straightened and cut there, at its own pixels and with its own
// colours and metadata, which a canvas has less of. Only where the plan is that and
// nothing else.

import { isNativeScale } from "../doc/layout";
import { drawOrder, imageOf } from "./renderPlan";

/**
 * What processAndSave (and Overwrite's main-process save) is given for a plan, or null
 * where the plan is more than the photo's file turned and cut:
 *   - the main process cannot (the web build) or there is no file;
 *   - something is drawn over the photo, even a wash no one can see (opacity 0);
 *   - the photo is in a larger output (margins, a ratio, a camera) or graded (a LUT);
 *   - the export is not at the photo's own pixels (nor drawn smaller than it, plan.shrink),
 *     or is around a camera.
 *   - the main process cannot cut it at the size asked for: a crop out past the photo (an
 *     agent's), which it would move inside or cut short (K6 of R2's plan). On a canvas it
 *     keeps its size, what no photo covers empty.
 * Whether the file is still the one the editor loaded is for the caller to ask (it is
 * asked of the main process).
 * @param {object} plan  planDocument's
 * @param {object} env
 *   api: the bridge (src/api); pixelPath: the file whose pixels are the photo's
 *   metadataPath: where its EXIF is read from, the pixels' own file where it is not given;
 *     given only where it is another file (a RAW's rendition saves the RAW's EXIF)
 *   grade: the LUT's step, or null; quality: 1..100, the plan's where not given
 *   method: the main process's save it is for, which it must have: "processAndSave" (the
 *     one file), or "processAndSavePanels" (the slices, saveDocument: cut into panels
 *     after, at the plan's size, which is the photo's own)
 * @returns {null | { transform, quality, metadataPath? }} transform: the normalized
 *   geometry { quarterTurns, freeAngle, flipX, flipY, crop } the main process takes, and
 *   `lattice: { expected }`, the pixels the plan has it cut (renderPlan.fileLattice), which
 *   it works out of the file and holds to these where they are given.
 */
export function sharpArgsOf(plan, { api, pixelPath, metadataPath = pixelPath, grade = null, quality = plan.encode.quality, method = "processAndSave" }) {
  if (!api.has(method) || !pixelPath) return null;
  if (drawOrder(plan).length || plan.fill.drawn || grade) return null;
  if (!isNativeScale(plan.exportScale) || plan.shrink !== 1 || plan.ops.some(({ op }) => op === "camera")) return null;
  const { sharp, lattice } = imageOf(plan).source;
  if (!lattice) return null;
  return {
    transform: { ...sharp, lattice: { expected: lattice.expected } },
    quality,
    ...(metadataPath && metadataPath !== pixelPath ? { metadataPath } : null),
  };
}
