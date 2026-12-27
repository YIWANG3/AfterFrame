// Which panel Properties shows for what is selected (docs/edit-document.md 8.3). A pure table, of
// the kinds layerCommands.kindOf gives: "artboard", "photo", "attached", "placed", "group",
// "instance", "element".

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { kindOf } from "../doc/layerCommands";

/** The kinds of these ids in `doc`, those that name nothing left out. */
export function kindsOf(doc, ids) {
  return [...ids].map((id) => kindOf(doc, id)).filter(Boolean);
}

// A layer of its own in the inspector: a template's element, one attached to the photo,
// one put on the artboard.
const LAYERS = new Set(["element", "attached", "placed"]);

/**
 * The panel of these kinds: "artboard" for the artboard, "frame" for the template on it, "layer"
 * for one layer, "group" for one group, "multi" for two or more of anything. Null, none, with
 * nothing selected or the photo: what is done to that is on the rail.
 */
export function panelFor(kinds) {
  if (kinds.length > 1) return "multi";
  const [kind] = kinds;
  if (kind === "instance") return "frame";
  if (kind === "artboard" || kind === "group") return kind;
  return LAYERS.has(kind) ? "layer" : null;
}

/** The panel Properties shows for `ids` (a Set or a list) of `doc`. The frame's is there to put a
 *  template on, too: its id has it with none on (useLayerSelection). */
export function panelOf(doc, ids) {
  const [id, ...others] = ids;
  return id === FRAME_ID && !others.length ? "frame" : panelFor(kindsOf(doc, ids));
}
