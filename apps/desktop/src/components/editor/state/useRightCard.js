// What the right card shows (docs/edit-document.md 8.3). It has a mode: Properties, which is
// the panel of what is selected (inspect/panelOf.js), or Crop or Split, which have the stage
// to themselves. Over a panel of Properties a page can lie: the photo's LUTs, cut-out and
// repaint, the frames, the stickers. A page is of the selection it was opened over and goes
// with it: selected again, the photo shows the artboard's.
//
// The rail and the insert bar beside the card lead to all of these from any of them, and a row
// of the layers panel to the panel of what it is.

import { useRef, useState } from "react";

/** The pages of the photo: opening one selects it. */
export const PHOTO_PAGES = new Set(["lut", "cutout", "repaint"]);

/** The rail's button that is on (components/PhotoRail.jsx) with this panel shown (panelShown):
 *  null with a layer's, or a page of the insert bar's. */
const ON_RAIL = new Set(["artboard", "crop", "split", ...PHOTO_PAGES]);
export const railKeyOf = (panel) => (ON_RAIL.has(panel) ? panel : null);

// The button that opens a mode or a page, by its test id: the rail's, or the insert bar's.
const BAR_BUTTONS = { frames: "insert-frame", stickers: "insert-sticker" };
const buttonOf = (key) => BAR_BUTTONS[key] ?? `tool-${key}`;

/** Whether the layers are as they are in `mode`: nothing is put in, moved or deleted. */
export const locksLayers = (mode) => mode === "split";

/** The panel shown, by name (its data-editor-panel); ofSelection: panelOf's. */
export const panelShown = ({ mode, page }, ofSelection) => (mode !== "properties" ? mode : page ?? ofSelection);

const sameIds = (a, b) => a === b || (a.size === b.size && [...a].every((id) => b.has(id)));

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
 *   isEntered: the mode was gone into, not what the photo was opened in: Escape leaves it
 *   usedRepaint: the repaint page has been open in this opening
 *   pageRef: { current: { key, ids } | null }, the page that is open, to tell it by from the
 *     same one opened again
 *   The rest say whether they switched:
 *   toProperties(): the panel of what is selected
 *   openMode(mode), openPage(key)
 *   back({ button }): from a page to the panel under it, from a mode to Properties; given the
 *     button pressed where that goes with what it closes
 *   pick(ids | (selected) => ids): the layers panel's: selected, and their panel shown
 *   closePage(page, ids): `page` closed if it is still the one open, and `ids`, if given,
 *     selected
 *   begin(): what the opening opens in, once more; lands nothing
 */
export function useRightCard({ owner, opensIn, photoId, selectedIds, setSelectedIds, switchRef, hand }) {
  const opened = () => ({ owner, mode: opensIn.mode, isEntered: false, page: null, usedRepaint: false });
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
    set({ mode: "properties", isEntered: false, page: null });
    return true;
  }
  // The keys' focus stays on the button that opens: it is there still.
  function openMode(mode) {
    if (!lands(mode)) return false;
    if (cardRef.current.mode === mode) return true; // what it was opened in is not gone into
    set({ mode, isEntered: true, page: null });
    return true;
  }
  function openPage(key) {
    if (!lands(key)) return false;
    if (PHOTO_PAGES.has(key)) select(new Set([photoId]));
    set({
      mode: "properties", isEntered: false,
      page: { key, ids: selectedRef.current },
      usedRepaint: cardRef.current.usedRepaint || key === "repaint",
    });
    return true;
  }
  function back({ button } = {}) {
    const { mode, page } = cardRef.current;
    if ((mode === "properties" && !page) || !lands()) return false;
    if (mode === "crop" && selectedRef.current.size === 0) select(new Set([photoId]));
    set({ mode: "properties", isEntered: false, page: null });
    hand({ testId: buttonOf(page?.key ?? mode) }, { button });
    return true;
  }
  function pick(ids) {
    if (!toProperties()) return false;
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
