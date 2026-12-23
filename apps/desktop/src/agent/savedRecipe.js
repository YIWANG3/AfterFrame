import { renditionOf, sourceIdOf } from "../../shared/editRecipe.mjs";

/**
 * What saveDocument stores an agent's edit by (its `recipe`).
 * @param {object} doc  the edit's, which says of the source it is on whose file that is
 * @param {object} payload  the bridge's, of what was read of that file: { pixelPath, source,
 *   version, neutral, derivedFrom }: which picture of it (electron/rawEditSource.js
 *   editSourceFor's word), and which version of the file that is of; neutral: whether that is
 *   a RAW's neutral render; derivedFrom: the file whose edit this one is made from, where the
 *   agent named that and not its original
 */
export function recipeOfAgent(doc, { pixelPath, source, version = null, neutral = false, derivedFrom = null }) {
  const sid = sourceIdOf(doc);
  const { assetId, path } = doc.sources[sid];
  return {
    sources: { [sid]: { assetId, path, rendition: renditionOf({ source, neutral, path }), version, pixelPath } },
    provenance: { via: "agent", ...(derivedFrom ? { derivedFrom } : null) },
  };
}
