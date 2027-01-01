// What a version of the photo is called, wherever one is named: in the card under the photo's
// name, in the AI Repaint panel and over a comparison. And which of them can be compared.
import { fileName } from "../../../utils/format";

const MADE = { repaint: "image.versions.repaint", flatten: "image.versions.saved" };

/** `row`: one of photoSources.sourceRowsOf, its `via` null of the original, its `number` which
 *  one it is of those made the same way. A repaint that only the library has is none of those
 *  yet: it is called by when it was made (`at`), one of another year by its day alone, so that
 *  there is room for all of it, or as its file where nobody knows.
 *  `t` the editor's translation. */
export function versionNameOf({ via, number, at, path }, t) {
  if (!via) return t("image.versions.original");
  if (number) return t(MADE[via], { number });
  if (!at) return fileName(path);
  const made = new Date(at);
  const thisYear = made.getFullYear() === new Date().getFullYear();
  const more = thisYear ? { hour: "numeric", minute: "2-digit" } : { year: "numeric" };
  return t("image.versions.repaintAt", { at: made, formatParams: { at: { month: "short", day: "numeric", ...more } } });
}

/** Whether a version can be shown beside the original. It is of two files, this one's and the
 *  original's, which an edit on another version is opened without. */
export const canCompare = (row, original) => row.canUse && original.state !== "missing" && original.state !== "offline";

/** Why a version can't be put in use, where its state says what to do and not why: the RAW itself
 *  with a LUT on the edit, where a RAW takes none. Else undefined. */
export const whyNotUsed = ({ state }, t) => (state === "lut" ? t("image.versions.noLutOnRaw") : undefined);
