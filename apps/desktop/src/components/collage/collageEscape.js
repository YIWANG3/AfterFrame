import { createContext, useContext, useEffect, useEffectEvent } from "react";

// Esc in the collage takes one step back at a time: it closes what is on top
// (a menu, a popover, the image picker), then leaves a text field, then
// deselects the cell, and only then closes the collage. The overlay owns the
// key: it listens in the capture phase and stops it there, so nothing behind
// the overlay hears it, and neither do the handlers of what is open inside
// it. Those register here instead, how to close themselves. A layer is
// pushed when it opens and taken out when it closes, so the last one is the
// one on top.
export function createEscapeStack() {
  const layers = [];
  return {
    // Returns the function that takes this layer out again.
    push(close) {
      const layer = { close };
      layers.push(layer);
      return () => {
        const index = layers.indexOf(layer);
        if (index >= 0) layers.splice(index, 1);
      };
    },
    // Closes the layer on top; false when nothing is open.
    closeTop() {
      const top = layers.at(-1);
      if (!top) return false;
      top.close();
      return true;
    },
  };
}

export const CollageEscapeContext = createContext(null);

// While `open`, Esc calls `close` before anything opened earlier. Outside a
// collage (no stack above) it does nothing.
export function useCollageEscape(open, close) {
  const stack = useContext(CollageEscapeContext);
  const onEscape = useEffectEvent(() => close());
  useEffect(() => {
    if (!open || !stack) return undefined;
    return stack.push(() => onEscape());
  }, [open, stack]);
}
