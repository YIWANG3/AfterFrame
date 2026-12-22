import { renditionOf } from "../../shared/editRecipe.mjs";

/**
 * What saveDocument stores an agent's edit by (its `recipe`).
 * @param {object} payload  the bridge's: { assetId, originPath, source, version }: the asset
 *   and its own file, which picture of it was read (electron/rawEditSource.js
 *   editSourceFor's word), and which version of the file that is of
 */
export function recipeOfAgent({ pixelPath, originPath = pixelPath, assetId = null, source, version = null }) {
  return {
    source: { assetId, path: originPath, rendition: renditionOf({ source, path: originPath }), version },
    provenance: { via: "agent" },
  };
}
