// The state of the Inspector's row "Edited from …" and of the lightbox's pencil: what opens of
// the photo shown, by what is on the disk now of the file and of its original.

import { useEffect, useState } from "react";
import api from "../api";
import { UNREAD, editedFromRow } from "../components/editor/openRecipe";

// A photo paged past is not asked about: its file and its original would be read for nothing.
const SETTLE_MS = 150;

// Until the answer is there nothing speaks against the original, and App asks again as it opens.
const UNASKED = { word: null, via: null, primary: "original", canEditOriginal: true, relinks: null };
const NO_FILE = { ...UNASKED, primary: null, canEditOriginal: false };

/**
 * @param {object|null} detail  the photo shown, as the catalog has it (asset-detail)
 * @returns {null | { assetId, word, via, primary, canEditOriginal, relinks }} openRecipe.js's
 *   editedFromRow of that photo, never of the one before; null for one without a recipe
 */
export default function useEditedFrom(detail) {
  const { asset_id: assetId, edit_source: source } = detail ?? {};
  const isGone = detail?.exists_on_disk === false;
  const [known, setKnown] = useState(null);

  // A detail that is read again has a new `edit_source`: after an overwrite, a relink, a refresh.
  useEffect(() => {
    if (!source || isGone) return undefined;
    let isShown = true;
    const timer = setTimeout(async () => {
      const answer = await api.getEditRecipe(assetId).catch(() => UNREAD);
      if (isShown) setKnown({ assetId, row: editedFromRow(answer, { capabilities: api.capabilities }) });
    }, SETTLE_MS);
    return () => {
      isShown = false;
      clearTimeout(timer);
    };
  }, [assetId, source, isGone]);

  if (!source) return null;
  const row = isGone ? NO_FILE : known?.assetId === assetId ? known.row : UNASKED;
  return row && { assetId, ...row };
}
