// What the editor is open on, and how a photo comes to be: with the edit it was saved with,
// on its original, or as the file it is (openRecipe.js). That is known before the editor
// opens, so it never opens on the one and goes over to the other. A photo that is known to
// have no recipe is opened at once, with nothing asked of the library.

import { useCallback, useRef, useState } from "react";
import api from "../../../api";
import { UNREAD, openRecipe } from "../openRecipe";

const NOT_OPENED = (reason) => ({ opened: false, editing: null, reason });

// Whether to ask the library what a photo was saved with. Its detail says whether it has
// anything: its own row, where that is one (the Inspector's), or the one the Inspector shows.
function mayHaveRecipe(item, shownDetail) {
  if (!item.asset_id || !api.has("getEditRecipe")) return false;
  const detail = Object.hasOwn(item, "edit_source") ? item : shownDetail?.asset_id === item.asset_id ? shownDetail : null;
  return !detail || !!detail.edit_source;
}

// How a file with a recipe opens: openRecipe's answer, with the `recipe` and the `source` the
// editor is given where it is the original that opens.
async function lookUp(assetId, from) {
  const options = { capabilities: api.capabilities, from };
  const recipe = await api.getEditRecipe(assetId).catch(() => UNREAD);
  const how = openRecipe(recipe, options);
  if (how.opens !== "original") return how;
  try {
    const source = await api.getAssetDetailById(recipe.source.assetId);
    // Taken out of the library since it was looked for.
    return source ? { ...how, recipe, source } : openRecipe({ ...recipe, source: null }, options);
  } catch {
    return openRecipe(UNREAD, options);
  }
}

export function useEditorOpening() {
  const [editing, setEditing] = useState(null); // { item, source, recipe }
  const asked = useRef(0);
  const setItem = useCallback((item) => {
    asked.current += 1;
    setEditing(item && { item });
  }, []);

  return {
    /** What the editor is given: item, the row of the file; source and recipe, of its
     *  original where that is what is edited, else undefined. Null while it is closed. */
    editing,
    /** Opened on a row as it is, or closed with null. What is still being looked up opens no
     *  more: the photo it is of may be of another library by then. */
    setItem,
    /**
     * @param {object} photo
     *   find(): the row of the photo, or a promise of it where that is to be read
     *   from: "original", "file", or undefined for what openRecipe takes by default
     *   shownDetail: the detail the Inspector shows
     *   onOpen(): as it opens, in the same render; onMissing(): its file is not there;
     *   onSay(says): what openRecipe has to say of a file that opens as it is
     * @returns {Promise<{ opened: boolean, editing: "original"|"file"|null, reason: string|null }>}
     *   once the editor is asked to open. Not opened: reason "notFound", "notAPhoto",
     *   "fileMissing", or "superseded" where another was asked for meanwhile. Opened: why it
     *   is not the original, by openRecipe, or null
     */
    async open({ find, from, shownDetail = null, onOpen, onMissing, onSay }) {
      asked.current += 1;
      const nth = asked.current;
      const isLast = () => asked.current === nth;
      const found = find();
      const item = found instanceof Promise ? await found : found;
      if (!isLast()) return NOT_OPENED("superseded");
      if (!item) return NOT_OPENED("notFound");
      // The image editor (crop/text/stickers/repaint) doesn't apply to video.
      if (item.asset_type === "video" || item.asset_type === "audio") return NOT_OPENED("notAPhoto");
      // Decision (a): no full-quality editing on a missing original — the editor
      // would have only the downscaled preview to work from. Send them to relink.
      const isMissing = item.exists_on_disk === false;
      const how = isMissing || from === "file" || !mayHaveRecipe(item, shownDetail) ? null : await lookUp(item.asset_id, from);
      if (!isLast()) return NOT_OPENED("superseded");
      if (isMissing || how?.opens === null) {
        onMissing?.();
        return NOT_OPENED("fileMissing");
      }
      onOpen?.();
      setEditing({ item, source: how?.source, recipe: how?.recipe });
      const { opens: editing = "file", reason = null, says = [] } = how ?? {};
      if (editing === "file" && says.length) onSay?.(says);
      return { opened: true, editing, reason };
    },
  };
}
