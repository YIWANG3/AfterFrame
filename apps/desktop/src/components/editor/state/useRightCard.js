// What the right card shows (docs/edit-document.md 8.3). It has a mode: Properties, which is
// the panel of what is selected (inspect/panelOf.js), or Crop or Split, which have the stage
// to themselves and are left by a way back. Over a panel of Properties a page can lie: the
// photo's LUTs, cut-out and repaint, the frames, the stickers. A page is of the selection it
// was opened over and goes with it: selected again, the photo shows its panel.

import { useRef, useState } from "react";

/** The pages of the photo: opening one selects it. */
export const PHOTO_PAGES = new Set(["lut", "cutout", "repaint"]);

/** Whether the layers are as they are in `mode`: nothing is put in, moved or deleted. */
export const locksLayers = (mode) => mode === "split";

/** The panel shown, by name (its data-editor-panel); ofSelection: panelOf's. */
export const panelShown = ({ mode, page }, ofSelection) => (mode !== "properties" ? mode : page ?? ofSelection);

const sameIds = (a, b) => a === b || (a.size === b.size && [...a].every((id) => b.has(id)));
const testIdOf = (button) => button?.dataset.testid ?? null;

/**
 * @param {object} options
 *   owner: what tells this opening of a photo from the next, null while the editor is closed.
 *     With another the card begins anew, while rendering
 *   opensIn: { mode, selected } of this opening, `selected` a Set of ids
 *   photoId: the photo's id in every document
 *   selectedIds, setSelectedIds: the editor's selection (useLayerSelection)
 *   switchRef: { current: { canSwitch, land } }, this render's. What says so comes after the
 *     card in a render, so the editor sets it there. canSwitch: this opening's edit has begun
 *     and nothing is dragged; nothing switches without. land({ to }): what waits becomes steps
 *     before anything switches; `to` the mode or page that opens, else null
 *   hand(target, press): the keys' focus, to where it goes on (usePanelFocus)
 * @returns {object}
 *   mode, page: "properties", "crop" or "split"; the page's name, or null
 *   isEntered: the mode was gone into from a panel, not what the photo was opened in
 *   usedRepaint: the repaint page has been open in this opening
 *   pageRef: { current: { key, ids, from } | null }, the page that is open, to tell it by
 *     from the same one opened again
 *   The rest say whether they switched:
 *   toProperties(): the panel of what is selected
 *   openMode(mode, { button }), openPage(key, { button }), given the button pressed
 *   back({ button }): from a page to the panel under it, from a mode to Properties
 *   pick(ids | (selected) => ids): the layers panel's
 *   closePage(page, ids): `page` closed if it is still the one open, and `ids`, if given,
 *     selected
 *   begin(): what the opening opens in, once more; lands nothing
 */
export function useRightCard({ owner, opensIn, photoId, selectedIds, setSelectedIds, switchRef, hand }) {
  const opened = () => ({ owner, mode: opensIn.mode, isEntered: false, from: null, page: null, usedRepaint: false });
  const [state, setState] = useState({ owner: undefined }); // no opening's yet
  let card = state;
  let selected = selectedIds;
  if (card.owner !== owner) {
    card = opened();
    selected = opensIn.selected;
    setSelectedIds(selected);
  } else if (card.page && !sameIds(card.page.ids, selected)) {
    card = { ...card, page: null };
  }
  if (card !== state) setState(card);

  // As the calls of this event have left them: a button can leave Crop and open a page.
  const cardRef = useRef(card);
  const selectedRef = useRef(selected);
  const pageRef = useRef(null);
  cardRef.current = card;
  selectedRef.current = selected;
  pageRef.current = card.page;

  function set(patch) {
    cardRef.current = { ...cardRef.current, ...patch };
    pageRef.current = cardRef.current.page;
    setState(cardRef.current);
  }
  function select(ids) {
    selectedRef.current = ids;
    setSelectedIds(ids);
  }
  // → whether to go on: what waits has been landed.
  function lands(to = null) {
    const { canSwitch, land } = switchRef.current;
    if (canSwitch) land({ to });
    return canSwitch;
  }

  function toProperties() {
    if (!lands()) return false;
    set({ mode: "properties", isEntered: false, from: null, page: null });
    return true;
  }
  function openMode(mode, { button } = {}) {
    if (!lands(mode)) return false;
    if (cardRef.current.mode === mode) return true; // what it was opened in is not gone into
    set({ mode, isEntered: true, from: testIdOf(button), page: null });
    hand({ panel: mode, testId: mode === "split" ? "panel-back" : null }, { button });
    return true;
  }
  function openPage(key, { button } = {}) {
    if (!lands(key)) return false;
    if (PHOTO_PAGES.has(key)) select(new Set([photoId]));
    set({
      mode: "properties", isEntered: false, from: null,
      page: { key, ids: selectedRef.current, from: testIdOf(button) },
      usedRepaint: cardRef.current.usedRepaint || key === "repaint",
    });
    hand({ panel: key, testId: "panel-back" }, { button });
    return true;
  }
  function back({ button } = {}) {
    const { mode, from, page } = cardRef.current;
    if ((mode === "properties" && !page) || !lands()) return false;
    if (mode === "crop" && selectedRef.current.size === 0) select(new Set([photoId]));
    set({ mode: "properties", isEntered: false, from: null, page: null });
    hand({ testId: page ? page.from : from }, { button });
    return true;
  }
  function pick(ids) {
    if (!lands()) return false;
    select(typeof ids === "function" ? ids(selectedRef.current) : ids);
    return true;
  }
  function closePage(page, ids = null) {
    if (!page || pageRef.current !== page || !lands()) return false;
    set({ page: null });
    if (ids) select(ids);
    return true;
  }
  function begin() {
    set(opened());
    select(opensIn.selected);
  }

  const { mode, isEntered, page, usedRepaint } = card;
  return {
    mode, page: page?.key ?? null, isEntered, usedRepaint, pageRef,
    toProperties, openMode, openPage, back, pick, closePage, begin,
  };
}
