// What the editor is open on, and how a photo comes to be: with the edit it was saved with,
// on its original, or as the file it is (openRecipe.js). That is known before the editor
// opens, so it never opens on the one and goes over to the other. A photo that is known to
// have no recipe is opened at once, with nothing asked of the library. Nor is anything of one
// whose edit is kept since the editor was opened (useKeptEdits): it goes on as it was opened,
// whatever the library has of it since.

import { useCallback, useRef, useState } from "react";
import api from "../../../api";
import { whenOverwritten } from "../../../utils/replacedFiles";
import { editsSettled, isEditKept, whyNotKept } from "../openEdits";
import { UNREAD, openRecipe } from "../openRecipe";
import { openingOf } from "./useOpening";

const NOT_OPENED = (reason) => ({ opened: false, editing: null, reason, via: null });
const nameOf = ({ item, source = item }) => openingOf({ output: item, source });

// Whether a photo was saved with a recipe, undefined where only the library can tell. Its
// detail says it: its own row, where that is one (the Inspector's), or the one the Inspector
// shows.
function hasRecipe(item, shownDetail) {
  if (!item.asset_id || !api.has("getEditRecipe")) return false;
  const detail = Object.hasOwn(item, "edit_source") ? item : shownDetail?.asset_id === item.asset_id ? shownDetail : null;
  return detail ? !!detail.edit_source : undefined;
}

// How a file that has a recipe, or may have one (`isKnown`), opens: openRecipe's answer, with
// the `recipe` and the `source` the editor is given where it is the original that opens. With
// no answer, nothing is said of an edit the photo is not known to have.
async function lookUp(item, { from, isKnown }) {
  const options = { capabilities: api.capabilities, from };
  // The editor can be closed while it still writes over the file, and until that is done the
  // library has the edit before.
  await whenOverwritten(item.image_path);
  const recipe = await api.getEditRecipe(item.asset_id).catch(() => (isKnown ? UNREAD : null));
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
  const latest = useRef(null);
  latest.current = editing;
  const asked = useRef(0);
  // All that was opened since the editor was, the last one at the end: openingOf → what it was
  // opened with.
  const round = useRef(new Map());
  const drop = useCallback(() => { asked.current += 1; }, []);
  const edit = useCallback((next) => {
    if (next) {
      // Those that were only looked at are not come back to.
      for (const [name, was] of round.current) if (was !== latest.current && !isEditKept(name)) round.current.delete(name);
      round.current.delete(nameOf(next));
      round.current.set(nameOf(next), next);
    } else round.current.clear();
    setEditing(next);
  }, []);
  const setItem = useCallback((item) => {
    drop();
    edit(item && (keptOf(item, "file") ?? { item }));
  }, [drop, edit]);

  // What another edit than the one that is open was opened with, if it is kept: of that photo, and
  // opened that way, or any where `from` says none.
  function keptOf(item, from) {
    const now = latest.current;
    const found = [...round.current.values()].findLast((was) => was !== now && nameOf({ item: was.item }) === nameOf({ item })
      && (!from || !was.recipe === (from === "file")) && isEditKept(nameOf(was)));
    // Its file can have been moved meanwhile.
    return found && (found.item.image_path === item.image_path ? found : { ...found, item });
  }

  const whyNot = (was) => whyNotKept(nameOf(was), (was.source ?? was.item).image_path);

  return {
    /** What the editor is given: item, the row of the file; source and recipe, of its
     *  original where that is what is edited, else undefined. Null while it is closed. */
    editing,
    /** Opened on a row as it is, or closed with null. What is still being looked up opens no
     *  more: the photo it is of may be of another library by then. */
    setItem,
    /** What is still being looked up opens no more, and what is open stays. */
    drop,
    /** Another of the edits that are kept is opened, the first of these, by their names (openingOf),
     *  that can go on. `onMissing`, `onChanged`: as open's, of the first where none can. */
    async show(names, { onMissing, onChanged } = {}) {
      drop();
      const nth = asked.current;
      const isStill = () => asked.current === nth;
      await editsSettled(isStill);
      let first = null;
      for (const was of names.map((name) => round.current.get(name)).filter(Boolean)) {
        const why = await whyNot(was);
        if (!why) await editsSettled(isStill); // what was begun meanwhile
        if (!isStill()) return;
        if (!why) return void edit(was);
        first ??= { item: was.item, tell: why === "missing" ? onMissing : onChanged };
      }
      first?.tell?.(first.item);
    },
    /**
     * @param {object} photo
     *   find(): the row of the photo, or a promise of it where that is to be read
     *   from: "original", "file", or undefined for what is open of it already, else for what
     *     openRecipe takes by default
     *   shownDetail: the detail the Inspector shows
     *   isWanted(): false once the user has gone elsewhere: what is still being looked up then
     *     opens no more
     *   onOpen(isAnother): as it opens, in the same render, false where the same edit is open
     *     by then, which goes on; onMissing(item): its file is not there; onChanged(item): it is
     *     another by now than the edit that is kept was made on
     *   onSay(says): what openRecipe has to say of a file that opens as it is
     * @returns {Promise<{ opened: boolean, editing: "original"|"file"|null, reason: string|null, via: string|null }>}
     *   once the editor is asked to open. Not opened: reason "notFound", "notAPhoto",
     *   "fileMissing", "changedSince" (onChanged's), or "superseded" where another was asked for
     *   meanwhile, or this one is not wanted any more. Opened: why it is not the original, by openRecipe, or null, and
     *   `via` which of its pictures that is about, as openRecipe says it: null of the photo itself
     */
    async open({ find, from, shownDetail = null, isWanted = () => true, onOpen, onMissing, onChanged, onSay }) {
      asked.current += 1;
      const nth = asked.current;
      const isStill = () => asked.current === nth && isWanted();
      const found = find();
      const item = found instanceof Promise ? await found : found;
      if (!isStill()) return NOT_OPENED("superseded");
      if (!item) return NOT_OPENED("notFound");
      // The image editor (crop/text/stickers/repaint) doesn't apply to video.
      if (item.asset_type === "video" || item.asset_type === "audio") return NOT_OPENED("notAPhoto");
      // Decision (a): no full-quality editing on a missing original — the editor
      // would have only the downscaled preview to work from. Send them to relink.
      const isMissing = item.exists_on_disk === false;
      const isOpen = latest.current && nameOf({ item: latest.current.item }) === nameOf({ item });
      const kept = isMissing || (isOpen && !from) ? undefined : keptOf(item, from);
      const recipe = isMissing || kept || from === "file" ? false : hasRecipe(item, shownDetail);
      const how = recipe === false ? null : await lookUp(item, { from, isKnown: recipe === true });
      if (!isStill()) return NOT_OPENED("superseded");
      const missing = () => {
        onMissing?.(item);
        return NOT_OPENED("fileMissing");
      };
      if (isMissing || how?.opens === null) return missing();
      const next = kept ?? { item, source: how?.source, recipe: how?.recipe };
      const now = latest.current;
      const isAnother = !now || nameOf(now) !== nameOf(next);
      // Open already, the other way, and nothing says which it is to be (show_in_app): that
      // edit goes on, with what is not saved of it.
      if (isAnother && from === undefined && item.asset_id && now?.item.asset_id === item.asset_id) {
        onOpen?.(false);
        return { opened: true, editing: now.recipe ? "original" : "file", reason: null, via: null };
      }
      // What is being done to the photo that is open comes to its end first.
      const isLeft = isAnother && now;
      if (isLeft) await editsSettled(isStill);
      if (!isStill()) return NOT_OPENED("superseded");
      // An edit is not put on another picture than it was made on, nor dropped: it stays kept.
      // Asked last, as the file can be another by the time the one that is open can be left.
      const why = kept ? await whyNot(kept) : null;
      if (kept && isLeft && !why) await editsSettled(isStill); // what was begun meanwhile
      if (!isStill()) return NOT_OPENED("superseded");
      if (why === "missing") return missing();
      if (why) {
        onChanged?.(item);
        return NOT_OPENED("changedSince");
      }
      onOpen?.(isAnother);
      edit(next);
      const { opens: editing = next.recipe ? "original" : "file", reason = null, via = null, says = [] } = how ?? {};
      if (editing === "file" && says.length) onSay?.(says);
      return { opened: true, editing, reason, via };
    },
  };
}
