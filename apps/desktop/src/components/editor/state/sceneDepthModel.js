// Which depth field the photo on screen has, out of all the store holds
// (derived/derivedStore.js). Pure; useSceneDepth is the state around it.
//
// A field is { canvas, fw, fh,          the field's own px, R = G = B = depth
//              srcW, srcH,              the upright photo it was worked out from
//              renditionKey, modelKey } which picture of it, and by which model
// with null for what is not known. A field loaded again is a new object.
// srcW × srcH is only ever compared by its shape.

/** The field of one picture of a photo by one model. */
export function depthStoreKey({ renditionKey, modelKey }) {
  return `depth|${renditionKey}|${modelKey}`;
}

/** The field a version of a photo was last shown with, whichever picture of it that
 *  was, in one visit: while the photo stays open (useSceneDepth). `sid`: the version,
 *  one of the document's sources. */
export function depthLastKey(visit, sid) {
  return `depth-last|${visit}|${sid}`;
}

/** A field out of its picture, decoded, and what workspace:compute-depth
 *  answered (nothing for a test's). */
export function depthFieldOf(canvas, answer = null) {
  return {
    canvas,
    fw: canvas.width,
    fh: canvas.height,
    srcW: answer?.srcW ?? null,
    srcH: answer?.srcH ?? null,
    renditionKey: answer?.renditionKey ?? null,
    modelKey: answer?.modelKey ?? null,
  };
}

const SHAPE_TOLERANCE = 0.005;

/** Are two sizes ({ w, h }) the same picture at two resolutions, going by their
 *  ratio? A size that is not known could be. */
export function sameShape(a, b) {
  if (!(a?.w > 0 && a?.h > 0 && b?.w > 0 && b?.h > 0)) return true;
  return Math.abs((a.w * b.h) / (a.h * b.w) - 1) < SHAPE_TOLERANCE;
}

/**
 * The field to show, or null:
 *   1. the one worked out from the picture on screen, by the model in use;
 *   2. else the one this version of the photo was last shown with since it was
 *      opened, if the picture on screen is of the same part of it: a RAW's neutral render in
 *      place of its preview (review F25), a key that is still being looked up, a
 *      model that is working or has failed, an inference that ended after the
 *      picture was swapped. Not one of before another photo was open: the file
 *      may have been replaced since, or the model. Nor another version's (a repaint has
 *      the original's shape, and its subject somewhere else);
 *   3. none for a photo whose field the user cleared, until they make one again.
 * Another photo's is under another key in both (review F24).
 * @param get   the store's
 * @param visit this stay on the photo, null with none open
 * @param sid   the version of it that is on screen
 * @param s1    the size of the picture on screen, upright; null: not known
 */
export function pickDepthField({ get, visit, sid, renditionKey, modelKey, s1 = null, dismissed = false }) {
  if (dismissed || visit == null) return null;
  // While it is worked out again the store still has the one there was.
  const own = renditionKey && modelKey ? get(depthStoreKey({ renditionKey, modelKey })).value : null;
  if (own) return own;
  const last = get(depthLastKey(visit, sid)).value;
  return last && sameShape({ w: last.srcW, h: last.srcH }, s1) ? last : null;
}

/** What the panel says about the key on screen, from its entry in the store. */
export function depthStatus(entry) {
  const { status, error } = entry;
  return {
    generating: status === "pending",
    error: status === "error" ? error?.message || String(error) : null,
  };
}

/** Is the main process's answer about the picture on screen? It looks at the
 *  file when it is asked: one replaced while it is edited has another key, and
 *  its field would not fit the photo still on screen. */
export function isAnswerFor(answer, renditionKey) {
  return !answer?.renditionKey || answer.renditionKey === renditionKey;
}
