// What a panel of Properties is called in the row over it: what is selected, as its kind, not by
// its words, which the panel has. What the frame says of the photo is called as the frame's own
// panel lists it.

import { isWash } from "../../../../shared/editDocument.mjs";
import { kindOf } from "../doc/layerCommands";
import { tokenOfNode } from "../doc/frameInfo";
import { isLogo } from "../layers/layerLabels";

/**
 * @param {Set<string>} ids  what is selected in `doc`
 * @param {object | null} layer  the one layer that is, as its panel shows it
 */
export function titleOf(doc, ids, layer, t) {
  if (ids.size > 1) return t("layers.selected", { count: ids.size });
  if (!layer) return t(kindOf(doc, [...ids][0]) === "group" ? "layers.names.group" : "layers.mainPhoto");
  if (layer.type === "text") {
    const token = tokenOfNode(doc, layer.id, layer);
    return t(token ? `text.tokens.${token}` : "insert.text");
  }
  if (layer.type === "shape") return t(isWash(layer) ? "layers.names.overlay" : `shape.${layer.shape}`);
  return t(layer.element || isLogo(layer) ? "layers.names.logo" : "layers.names.image");
}
