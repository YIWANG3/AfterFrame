import { renditionOf, sourceIdOf } from "../../shared/editRecipe.mjs";

/**
 * What saveDocument stores an agent's edit by (its `recipe`).
 * @param {object} doc  the edit's
 * @param {object} payload  the bridge's: { assetId, originPath, pixelPath, source, version,
 *   neutral, derivedFrom }: the asset and its own file, which picture of it was read
 *   (electron/rawEditSource.js editSourceFor's word), and which version of the file that is
 *   of; neutral: whether that is a RAW's neutral render; derivedFrom: the file whose edit
 *   this one is made from, where the agent named that and not its original
 */
export function recipeOfAgent(doc, { pixelPath, originPath = pixelPath, assetId = null, source, version = null, neutral = false, derivedFrom = null }) {
  return {
    sources: { [sourceIdOf(doc)]: { assetId, path: originPath, rendition: renditionOf({ source, neutral, path: originPath }), version, pixelPath } },
    provenance: { via: "agent", ...(derivedFrom ? { derivedFrom } : null) },
  };
}
