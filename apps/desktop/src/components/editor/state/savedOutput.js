// What a save of the edit puts in the file, so that Overwrite can tell whether
// the file already holds it. Not the editor's state: a photo turned twice and
// mirrored both ways is the photo as it was, and the split region, the crop's
// ratio or a margin's colour without a margin change nothing in the file. (They do in the
// recipe, which an edit made again from its original is kept by: saveArgs.savedGroups.)
// `outputOf` takes what of the edit goes into the file (saveArgs.savedEdit), with the depth
// field: what is drawn, not the document, so a logo or an author's name that is another is
// another output. And so is another picture of the photo (`rendition`): one that was made of
// it, by its name in the document, or another rendition of the photo itself, where the file
// has the one it was saved on.

import { aspectWords } from "../../../../shared/aspectRatios.mjs";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { backgroundMode } from "../doc/canvasCommands";
import { isNativeScale } from "../doc/layout";
import { isFramed } from "../imageMath";

// A crop moved by less than this, in fractions of the photo, is the same one:
// turned there and back, its centre and size can come out rounded differently.
const CROP_TOLERANCE = 1e-5;
// And the numbers of a leaf, worked out from its place on the photo, can end in another digit.
const TOLERANCE = 1e-9;
const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };

function sameCrop(a, b) {
  return ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) <= CROP_TOLERANCE);
}

// A depth field is a picture: which one it is counts.
const fieldIds = new WeakMap();
let fields = 0;
function fieldId(field) {
  if (!fieldIds.has(field)) fieldIds.set(field, (fields += 1));
  return fieldIds.get(field);
}

// A background as the file has it: what it is, and not whose photo it is made of (`from`).
function drawnFill(fill) {
  if (!fill) return null;
  const { from: _from, mode: _mode, ...rest } = fill;
  return { ...rest, kind: backgroundMode(fill) };
}

export function outputOf({
  orient = DEFAULT_GEOMETRY.orient, angle = 0, crop = null, pad = null, aspect = null, fill = null, style = null, camera = null,
  leaves = [], groups = [], depthField = null, depthFeather = null, lut = null, lutRevision = null, exportScale = null, rendition = null,
} = {}) {
  // A template is on the artboard whether or not it draws anything: what counts is what does,
  // a margin, a ratio, a camera, the photo's round corners, or one of its elements.
  const framed = isFramed({ pad, aspect, mockup: camera }, style);
  const behind = depthField && leaves.some(({ z }) => z < 1);
  return {
    orient,
    angle,
    crop: crop || FULL_CROP,
    frame: framed ? { pad, fill: drawnFill(fill), aspect: aspectWords(aspect), style, camera } : null,
    // A LUT's file replaced since is another grade: an added picture's too, whose leaf says it.
    lut: lut && lut.strength > 0 ? { id: lut.id, strength: lut.strength, revision: lutRevision } : null,
    leaves,
    // One at full opacity draws what is in it as it would be by itself (saveArgs.savedGroups).
    groups: groups.length ? groups : null,
    depth: behind ? { field: fieldId(depthField), feather: depthFeather } : null,
    // The size it is saved at, as it is saved (renderPlan.savedScaleOf): none at the photo's own.
    scale: exportScale && !isNativeScale(exportScale) ? exportScale : null,
    rendition,
  };
}

/** The photo as it was opened. */
export const UNEDITED = outputOf();

// By value. A picture's `src` can be a data URL of megabytes: the same string is compared at
// once, where stringifying it on every frame of a drag is not. So is a leaf that is the same
// object (saveArgs.savedEdit keeps them).
function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= TOLERANCE * Math.max(1, Math.abs(a));
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return (a ?? null) === (b ?? null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => sameValue(a[key], b[key]));
}

export function sameOutput(a, b) {
  const { crop: cropA, ...restA } = a;
  const { crop: cropB, ...restB } = b;
  return sameCrop(cropA, cropB) && sameValue(restA, restB);
}
