// The one stack in the window's lower right corner: running jobs over transient toasts, so
// that neither lies on the other. The editor has a card of its own in that corner, with its
// Undo, Done and Export at the bottom: while it is open the stack stands where the editor
// says (useEditorCorner), over none of those.

import { useLayoutEffect } from "react";
import { Z } from "../ui";
import { LAYERS_PANEL_EDGE, PANEL_WIDTH } from "./editor/imageMath";

const RIGHT = "--editor-toast-right";
const BOTTOM = "--editor-toast-bottom";
const WIDTH = "--editor-toast-width";

export default function CornerCards({ children }) {
  return (
    <div
      data-testid="corner-cards"
      className="fixed flex flex-col items-end gap-2"
      style={{ right: `var(${RIGHT}, 16px)`, bottom: `var(${BOTTOM}, 16px)`, maxWidth: `var(${WIDTH}, none)`, zIndex: Z.toast }}
    >
      {children}
    </div>
  );
}

// Left of the card, over the stage.
const BESIDE = { [RIGHT]: PANEL_WIDTH + 2 * LAYERS_PANEL_EDGE };
// On the card, over its footer (49 high) and as wide as what is in it. Crop and Split have a
// box on the stage, up to its lower right corner, and a handle there: the "Saved" of one crop
// would lie on it for 20 s while the next is drawn.
const INSET = 8;
const ON_CARD = {
  [RIGHT]: LAYERS_PANEL_EDGE + INSET,
  [BOTTOM]: LAYERS_PANEL_EDGE + 49 + INSET,
  [WIDTH]: PANEL_WIDTH - 2 * INSET,
};

/** The editor's: moves the stack while it is `isOpen`; `mode`: the card's (useRightCard). */
export function useEditorCorner({ isOpen, mode }) {
  const place = mode === "properties" ? BESIDE : ON_CARD;
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const { style } = document.documentElement;
    for (const [name, px] of Object.entries(place)) style.setProperty(name, `${px}px`);
    return () => {
      for (const name of Object.keys(place)) style.removeProperty(name);
    };
  }, [isOpen, place]);
}
