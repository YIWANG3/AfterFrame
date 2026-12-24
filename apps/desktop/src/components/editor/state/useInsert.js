// What the insert bar and the stickers page put into the edit. A layer lands in the middle of
// what the crop keeps, selected, and so its panel shows; from Crop, that is left first, what
// it had waiting a step of its own before the layer's. A new text's words are typed at once.

import { useEffect, useRef, useState } from "react";
import { pressedByKeys } from "../../../ui/layers";
import { readPref } from "../../../utils/prefs";
import { loadSystemFontFamilies } from "../fontFamilies";
import { TEXT_STYLE_PREF, rememberedTextStyle } from "../text/textStyleMemory";
import { FONT_OPTIONS, createDefaultLayer, createOverlayLayer, createStickerLayer, pickTextStyle } from "../textState";

// Once the window has nothing else to do, or 2 s on: one that is covered or drawing all the
// while may never say so. → what calls it off. (Safari has no idle callback.)
function whenIdle(run) {
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(run, 200);
  return () => clearTimeout(id);
}

/**
 * @param {object} options
 *   owner: what tells this opening of a photo from the next, null while the editor is closed
 *   card: useRightCard's
 *   canInsert, canSwitch: the edit can take something now; nothing is dragged
 *   addLayer(layer): useTextTool's; addShownLayers(layers), setSelectedIds: the editor's
 *   insertImage(): useImageInsert's
 *   hand(target, press): usePanelFocus's
 * @returns {object}
 *   onText, onFrame, onSticker, onImage, onShape: the insert bar's, given the button pressed
 *   placeSticker(sticker), placeHandwriting(result): one of the library's, and what
 *     HandwritingModal makes, on the photo
 *   handwriting: { isOpen, open(button), close() }, whether that is open
 *   typeIn, onTypeInTaken, onTypingEnded: TextCanvas's, of a text the bar put there
 */
export function useInsert({ owner, card, canInsert, canSwitch, addLayer, addShownLayers, setSelectedIds, insertImage, hand, t }) {
  // Of one opening: with another photo there is no text to type in and no handwriting to make.
  const [state, setState] = useState({ owner, isWriting: false, typeIn: null });
  let now = state;
  if (now.owner !== owner) {
    now = { owner, isWriting: false, typeIn: null };
    setState(now);
  }
  const patch = (changes) => setState((was) => ({ ...was, ...changes }));

  // The font a new text starts in may have been uninstalled since it was last used: what is
  // installed is listed once an opening, only for one that is not the app's own, and not for
  // somebody who only crops.
  const openingRef = useRef({ owner, hasListed: false });
  if (openingRef.current.owner !== owner) openingRef.current = { owner, hasListed: false };
  const isDue = canInsert && card.mode === "properties";
  useEffect(() => {
    const opening = openingRef.current;
    if (!isDue || opening.hasListed) return undefined;
    const { fontFamily } = readPref(TEXT_STYLE_PREF, {}, pickTextStyle);
    if (!fontFamily || FONT_OPTIONS.some(({ family }) => family === fontFamily)) return undefined;
    return whenIdle(() => {
      opening.hasListed = true;
      void loadSystemFontFamilies();
    });
  }, [owner, isDue]);

  // → whether something can be put in: out of Crop, and off the page there is.
  const comesOut = () => canInsert && card.toProperties();

  const isTextOfKeysRef = useRef(false);
  function onText(button) {
    if (!comesOut()) return;
    const layer = createDefaultLayer({ text: t("frame.newText"), ...rememberedTextStyle() });
    addLayer(layer);
    isTextOfKeysRef.current = pressedByKeys(button);
    patch({ typeIn: layer.id });
  }
  function onShape() {
    if (!comesOut()) return;
    const layer = createOverlayLayer({ sourceLabel: t("text.overlayLayer") });
    addShownLayers([layer]);
    setSelectedIds(new Set([layer.id]));
  }
  function onImage() {
    if (canInsert && canSwitch) void insertImage();
  }
  // A page of the bar's own, over what is selected; pressed again, it closes.
  const togglePage = (page) => (button) => {
    if (!canInsert) return;
    if (card.page === page) card.back({ button });
    else if (card.mode !== "crop" || card.back()) card.openPage(page, { button });
  };

  function placeSticker({ path, width, height, name, sourceLabel }) {
    if (!comesOut()) return;
    addLayer(createStickerLayer({ stickerPath: path, naturalWidth: width, naturalHeight: height, sourceLabel: name || sourceLabel }));
  }
  function placeHandwriting({ handwriting, ...sticker }) {
    if (!comesOut()) return;
    addLayer(createStickerLayer(sticker, { handwriting }));
    patch({ isWriting: false });
    if (pressedByKeys(document.activeElement)) hand({ panel: "layer" }, { byKeys: true });
  }

  // Handwriting's dialog lies over the card, not in it: the keys' focus goes with it, and the
  // card's own rule knows nothing of that. Asked for by the keys and closed by them, back to its
  // row, also where nothing had the focus (Generate gives it up); one left in the panel behind
  // the dialog stays there.
  const isWritingOfKeysRef = useRef(false);
  function openWriting(button) {
    isWritingOfKeysRef.current = pressedByKeys(button);
    patch({ isWriting: true });
  }
  function closeWriting() {
    patch({ isWriting: false });
    const focused = document.activeElement;
    if (!isWritingOfKeysRef.current || !pressedByKeys(focused) || focused.closest("[data-editor-panel]")) return;
    hand({ testId: "sticker-handwriting" }, { byKeys: true });
  }

  return {
    onText, onFrame: togglePage("frames"), onSticker: togglePage("stickers"), onImage, onShape,
    placeSticker, placeHandwriting,
    handwriting: { isOpen: now.isWriting, open: openWriting, close: closeWriting },
    typeIn: now.typeIn,
    onTypeInTaken: () => patch({ typeIn: null }),
    // Asked for by the keys and done with by them: back to the button. (Its words had the focus.)
    onTypingEnded: ({ byKey }) => {
      if (byKey && isTextOfKeysRef.current) hand({ testId: "insert-text" }, { byKeys: true });
    },
  };
}
