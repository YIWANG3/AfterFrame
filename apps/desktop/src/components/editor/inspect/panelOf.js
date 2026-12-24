// Which panel Properties shows for what is selected (docs/edit-document.md 8.3), and what is in
// each. Pure tables, of the kinds layerCommands.kindOf gives: "artboard", "photo", "attached",
// "placed", "group", "instance", "element".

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

/**
 * The sections of each of Properties' panels, in order, by what there is:
 *   camera: the template has a camera the photo plays back on
 *   element: the layer is a template's element
 *   lut: this version has LUTs
 *   versions: the photo has some, or can be saved as one
 *   style: the photo's corners, shadow and border are its own (not a display's)
 *   align: there are two or more that can be aligned, layers and groups
 *   opacity: there are two or more that have an opacity
 */
export function sectionsOf(panel, { camera = false, element = false, lut = false, versions = false, style = false, align = false, opacity = false } = {}) {
  switch (panel) {
    case "artboard": return ["templates", "artboard", ...(camera ? ["camera"] : []), "add"];
    case "instance": return ["templates", ...(camera ? ["camera"] : [])];
    case "image":
      return ["crop", ...(lut ? ["lut"] : []), "cutout", "repaint", ...(versions ? ["versions"] : []), ...(style ? ["style"] : []), "depth"];
    case "layer": return [...(element ? ["template", "element"] : []), "inspector"];
    case "group": return ["opacity"];
    case "multi": return [...(align ? ["align"] : []), ...(opacity ? ["opacity"] : [])];
    default: return [];
  }
}
