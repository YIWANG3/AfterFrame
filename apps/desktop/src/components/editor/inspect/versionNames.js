// What a version of the photo is called, wherever one is named: in the photo's panel, in the
// AI Repaint panel's list, over a comparison, and where a reopened edit says which one it is of.

const MADE = { repaint: "image.versions.repaint", flatten: "image.versions.saved" };

/** `row`: one of photoSources.sourceRowsOf, its `via` null of the original, its `number` which
 *  one it is of those made the same way; `t` the editor's translation. */
export const versionNameOf = ({ via, number }, t) => (via ? t(MADE[via], { number }) : t("image.versions.original"));
