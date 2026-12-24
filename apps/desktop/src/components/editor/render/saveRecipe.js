// The recipe a save stores beside its file (shared/editRecipe.mjs; docs/edit-document.md,
// section 9): the document, for the file to be edited again from its original. What has to be
// asked of files, the main process does while the picture is drawn (prepareEditRecipe); what
// the recipe says of the file itself is known once that is written.

import { version as APP_VERSION } from "../../../../package.json";
import { createRecipe, picturesToKeep } from "../../../../shared/editRecipe.mjs";

// The pictures only this session has: { [key]: data: URL }.
function picturesInMemory(doc, blobs) {
  const keys = picturesToKeep(doc).filter(({ ref }) => ref.kind === "blob").map(({ ref }) => ref.sha1);
  return Object.fromEntries(keys.map((key) => [key, blobs?.get(key)]));
}

/**
 * What a document is stored as: prepareEditRecipe's answer, { doc, reason }. Its pictures are
 * read out before anything is waited for, as the session lets go of those no step has any
 * more. It fails no save: that there is none is its answer.
 * @param {object} sources  { [sid]: what is known of it }, as prepareEditRecipe has them
 * @param {function} lutHash  () → Promise of the hash of the LUT it is graded by, where the
 *   grade knows (useLutTool's grader)
 */
export async function prepareRecipe(bridge, doc, { blobs, sources, lutHash = null }) {
  try {
    const request = { doc, blobs: picturesInMemory(doc, blobs), sources };
    return await bridge.prepareEditRecipe(lutHash ? { ...request, lutHash: await lutHash() } : request);
  } catch (error) {
    console.warn("[saveDocument] no recipe:", error?.message || error);
    return { doc: null, reason: "invalid" };
  }
}

/**
 * A file's recipe, or null where its document cannot be stored.
 * @param {object|null} doc  prepareRecipe's
 * @param {object} made  createRecipe's `file`, its `route` ("sharp", "canvas") and
 *   `maskKeys`, and its `provenance`
 */
export function recipeOf(doc, { file, route, maskKeys, provenance }) {
  return doc && createRecipe({ doc, file, render: { route, app: APP_VERSION, maskKeys }, provenance });
}
