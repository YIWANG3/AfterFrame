// The one stack in the window's lower right corner: running jobs over transient toasts, so
// that neither lies on the other. The editor has a card of its own in that corner, with its
// Undo, Done and Export at the bottom: while it is open the stack stands where the editor
// says (useEditorCorner), over none of those.

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Z } from "../ui";
import { INSERT_BAR_EDGE, INSERT_BAR_HEIGHT, LAYERS_PANEL_EDGE, PANEL_WIDTH, RAIL_WIDTH, RIGHT_CARDS_WIDTH } from "./editor/imageMath";

const IN_CORNER = { right: 16, bottom: 16 };
// Left of the card, over the stage and above the add bar at its foot.
const BESIDE = { right: RIGHT_CARDS_WIDTH + 2 * LAYERS_PANEL_EDGE, bottom: 2 * INSERT_BAR_EDGE + INSERT_BAR_HEIGHT };
// On the card, over its footer (49 high) and as wide as what is in it. Crop and Split have a
// box on the stage, up to its lower right corner, and a handle there: the "Saved" of one crop
// would lie on it for 20 s while the next is drawn.
const INSET = 8;
const ON_CARD = {
  right: 2 * LAYERS_PANEL_EDGE + RAIL_WIDTH + INSET,
  bottom: LAYERS_PANEL_EDGE + 49 + INSET,
  maxWidth: PANEL_WIDTH - 2 * INSET,
};

// A toast's and a job's card, with the gap to the window's edge.
const STACK_WIDTH = 340 + IN_CORNER.right;
const TOOLBAR = 44;

// Where the stack stands and how high it is. Kept here and not as variables of the page's
// root, a change of which has every element there is styled again: with each Done.
// `lift`: what it stands above in the gallery's corner (useCornerAbove).
let stack = { place: IN_CORNER, height: 0, lift: 0 };
const listeners = new Set();
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function setStack(patch) {
  stack = { ...stack, ...patch };
  for (const listener of listeners) listener();
}
const useStack = (key) => useSyncExternalStore(subscribe, () => stack[key], () => stack[key]);

export default function CornerCards({ children }) {
  const place = useStack("place");
  const lift = useStack("lift");
  const height = useStack("height");
  const ref = useRef(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setStack({ height: ref.current.offsetHeight }));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-testid="corner-cards"
      className="fixed flex flex-col items-end gap-2"
      // With no room left above the card, over the top of it, not out of the window.
      style={{ ...place, ...(place === IN_CORNER && lift ? { bottom: Math.min(lift, window.innerHeight - height - TOOLBAR) } : null), zIndex: Z.toast }}
    >
      {children}
    </div>
  );
}

/** Between the list and the footer of a panel the stack stands on: the list ends over the
 *  stack, and what is under that in a low window can be scrolled to. */
export function CornerRoom() {
  const height = useStack("height");
  return height > 0 && <div style={{ height: height + 2 * INSET }} />;
}

/** The editor's: moves the stack while it is `isOpen`; `mode`: the card's (useRightCard). */
export function useEditorCorner({ isOpen, mode }) {
  const place = mode === "properties" ? BESIDE : ON_CARD;
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    setStack({ place });
    return () => setStack({ place: IN_CORNER });
  }, [isOpen, place]);
}

/** A card at the gallery's foot, with its buttons at the right: where it reaches under the
 *  stack, that stands above it. */
export function useCornerAbove(ref, shown) {
  useLayoutEffect(() => {
    const card = shown && ref.current;
    if (!card) return undefined;
    const place = () => {
      const { top, right, width } = card.getBoundingClientRect();
      setStack({ lift: width && right > window.innerWidth - STACK_WIDTH ? Math.round(window.innerHeight - top) + 8 : 0 });
    };
    // The pane's width changes with a sidebar beside it, the card's own may not.
    const observer = new ResizeObserver(place);
    observer.observe(card);
    observer.observe(card.parentElement);
    place();
    return () => {
      observer.disconnect();
      setStack({ lift: 0 });
    };
  }, [ref, shown]);
}
