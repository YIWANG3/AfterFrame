// The one stack in the window's lower right corner: running jobs over transient toasts, so
// that neither lies on the other. The editor has a card of its own in that corner, with its
// Undo, Done and Export at the bottom: while it is open the stack stands left of that card,
// where the editor says (useEditorCorner).

import { useLayoutEffect } from "react";
import { Z } from "../ui";
import { LAYERS_PANEL_EDGE, PANEL_WIDTH } from "./editor/imageMath";

const RIGHT = "--editor-toast-right";
const BOTTOM = "--editor-toast-bottom";

export default function CornerCards({ children }) {
  return (
    <div
      data-testid="corner-cards"
      className="fixed flex flex-col items-end gap-2"
      style={{ right: `var(${RIGHT}, 16px)`, bottom: `var(${BOTTOM}, 16px)`, zIndex: Z.toast }}
    >
      {children}
    </div>
  );
}

// The card and the gap on either side of it.
const LEFT_OF_CARD = PANEL_WIDTH + 2 * LAYERS_PANEL_EDGE;
// The top of Crop's ruler (AngleRuler: 88 above the window's bottom) and a gap: the stack
// would lie on the angles it is turned to.
const OVER_RULER = 88 + 16;

/** The editor's: moves the stack while it is `isOpen`; `mode`: the card's, crop or another. */
export function useEditorCorner({ isOpen, mode }) {
  const inCrop = mode === "crop";
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const { style } = document.documentElement;
    style.setProperty(RIGHT, `${LEFT_OF_CARD}px`);
    if (inCrop) style.setProperty(BOTTOM, `${OVER_RULER}px`);
    return () => {
      style.removeProperty(RIGHT);
      style.removeProperty(BOTTOM);
    };
  }, [isOpen, inCrop]);
}
