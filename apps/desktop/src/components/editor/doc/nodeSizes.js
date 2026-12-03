import { LAYER_SIZE_FIELDS } from "../../../../shared/editDocument.mjs";
import { layerSize } from "../layerSizeFields";

/** A node's sizes times k, as a patch for it: for moving it to a basis 1/k as
 *  wide, where it looks the same (scaledSizes, for a layer of the document). */
export function scaledNodeSizes(node, k) {
  const patch = {};
  for (const field of LAYER_SIZE_FIELDS[node.type] || []) patch[field] = layerSize(node, field) * k;
  if (node.scale !== undefined) patch.scale = node.scale * k;
  return patch;
}
