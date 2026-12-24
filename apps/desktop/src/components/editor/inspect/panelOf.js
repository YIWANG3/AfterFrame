// Which panel Properties shows for what is selected, and whether a tool that is open can edit
// a selection or the right card goes to Properties for it (docs/edit-document.md 8.3, U2's
// question 1). Pure tables, of the kinds layerCommands.kindOf gives: "artboard", "photo",
// "attached", "placed", "group", "instance", "element".

import { kindOf } from "../doc/layerCommands";

/** The kinds of these ids in `doc`, those that name nothing left out. */
export function kindsOf(doc, ids) {
  return [...ids].map((id) => kindOf(doc, id)).filter(Boolean);
}

// A layer of its own in the inspector: a template's element, one attached to the photo,
// one put on the artboard.
const LAYERS = new Set(["element", "attached", "placed"]);

/**
 * The panel of these kinds: "artboard" with nothing (or the artboard), "image" for the
 * photo, "instance" for the template's instance, "layer" for one layer, "group" for one
 * group, "multi" for two or more of anything.
 */
export function panelFor(kinds) {
  if (kinds.length > 1) return "multi";
  const [kind] = kinds;
  if (kind === "photo") return "image";
  if (kind === "instance" || kind === "group") return kind;
  if (LAYERS.has(kind)) return "layer";
  return "artboard";
}

/** The panel Properties shows for `ids` (a Set or a list) of `doc`. */
export const panelOf = (doc, ids) => panelFor(kindsOf(doc, ids));

// What each tool edits of a selection, by kind; the photo's own tools (LUT, Sticker, AI) edit
// the photo alone, Crop and Split are modes with a Done of their own and keep whatever is
// selected. Text edits layers and groups of them; Frame the artboard, the photo's corners and
// the template too.
const EDITS = {
  text: new Set(["attached", "placed", "group", "element"]),
  frame: new Set(["artboard", "photo", "attached", "placed", "group", "instance", "element"]),
  lut: new Set(["photo"]),
  sticker: new Set(["photo"]),
  ai: new Set(["photo"]),
};
const KEEPS_ANY = new Set(["inspect", "crop", "split"]);

/**
 * Whether `tool` can edit a selection of these kinds, so that it stays open for it. Nothing
 * selected it always can. Two or more: each one, and Frame not where the photo, the artboard
 * or the instance is among layers and groups (that is Properties' "multi").
 */
export function canEdit(tool, kinds) {
  if (KEEPS_ANY.has(tool) || kinds.length === 0) return true;
  const edits = EDITS[tool];
  if (!edits) return true;
  if (kinds.length > 1 && tool === "frame") return kinds.every((kind) => LAYERS.has(kind) || kind === "group");
  return kinds.every((kind) => edits.has(kind));
}

/** The tool the right card is in once these kinds are selected in the layers panel: the
 *  tool open where it can edit them, else Properties. */
export const followTool = (tool, kinds) => (canEdit(tool, kinds) ? tool : "inspect");

/**
 * The sections of each of Properties' panels, in order, by what there is:
 *   camera: the template has a camera the photo plays back on
 *   element: the layer is a template's element
 *   lut: this version has the LUT tool
 *   versions: the photo has some, or can be saved as one
 *   align: there are two or more that can be aligned, layers and groups
 *   opacity: there are two or more that have an opacity
 */
export function sectionsOf(panel, { camera = false, element = false, lut = false, versions = false, align = false, opacity = false } = {}) {
  switch (panel) {
    case "artboard": return ["templates", "artboard", ...(camera ? ["camera"] : []), "add"];
    case "instance": return ["templates", ...(camera ? ["camera"] : [])];
    case "image": return ["crop", ...(lut ? ["lut"] : []), "cutout", "repaint", ...(versions ? ["versions"] : []), "depth"];
    case "layer": return [...(element ? ["template", "element"] : []), "inspector"];
    case "group": return ["opacity"];
    case "multi": return [...(align ? ["align"] : []), ...(opacity ? ["opacity"] : [])];
    default: return [];
  }
}
