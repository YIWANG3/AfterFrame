// What a save of the edit puts in the file, so that Overwrite can tell whether
// the file already holds it. Not the editor's state: a photo turned twice and
// mirrored both ways is the photo as it was, and the split region, the crop's
// ratio or a margin's colour without a margin change nothing in the file. (They do in the
// recipe, which an edit made again from its original is kept by: saveArgs.savedGroups.)
// `outputOf` takes what of the edit goes into the file (saveArgs.savedEdit, by the names
// the save before the document had for it), with the depth field: what is drawn, not the
// document, so a logo or an author's name that is another is another output. And so is
// another picture of the photo (`rendition`): one that was made of it, by its name in the
// document, or another rendition of the photo itself, where the file has the one it was saved on.

import { d4FromLegacy } from "../../../../shared/editGeometry.mjs";
import { isNativeScale } from "../doc/layout";
import { aspectWords, canvasActive } from "../imageMath";

// A crop moved by less than this, in fractions of the photo, is the same one:
// turned there and back, its centre and size can come out rounded differently.
const CROP_TOLERANCE = 1e-5;
// And the numbers of a layer, read off its place on the photo, can end in another digit.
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

const unnamed = ({ sourceLabel: _name, ...layer }) => layer;

export function outputOf({
  quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0, normalizedCrop = null,
  canvasPad = null, canvasBg = null, canvasAspect = null, canvasPhoto = null, canvasMockup = null,
  layers = [], groups = [], isLayerRenderable = () => true, offBoard = [], depthField = null, depthFeather = null, lut = null, lutRevision = null,
  exportScale = null, rendition = null,
} = {}) {
  // A template is on the artboard whether or not it draws anything: what counts is what does,
  // a margin, a ratio, a camera, or one of its elements.
  const framed = canvasActive({ pad: canvasPad, aspect: canvasAspect, mockup: canvasMockup });
  // What is wholly off the artboard is not seen (saveArgs.savedEdit), and a layer's name
  // is the panel's alone: no renderer reads it.
  const drawn = layers.filter((layer) => isLayerRenderable(layer) && !offBoard.includes(layer.id)).map(unnamed);
  const behind = depthField && drawn.some((layer) => layer.zPosition != null && layer.zPosition < 1);
  return {
    turn: d4FromLegacy({ quarterTurns, flipX, flipY }),
    freeAngle,
    crop: normalizedCrop || FULL_CROP,
    frame: framed ? { pad: canvasPad, bg: canvasBg, aspect: aspectWords(canvasAspect), photo: canvasPhoto, mockup: canvasMockup } : null,
    // A LUT's file replaced since is another grade.
    lut: lut && lut.strength > 0 ? { id: lut.id, strength: lut.strength, revision: lutRevision } : null,
    layers: drawn,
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

// By value. A sticker's picture can be a data URL of megabytes: the same string
// is compared at once, where stringifying it on every frame of a drag is not.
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
