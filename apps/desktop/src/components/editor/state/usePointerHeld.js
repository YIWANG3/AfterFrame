// Whether a pointer is held down on something of `rootRef`'s element: a slider that was not
// moved yet, a layer, the crop's edge. What is put into the edit by itself waits until it is
// let go of.

import { useCallback, useEffect, useRef } from "react";

/** @returns {() => boolean} whether one is, now */
export function usePointerHeld(rootRef) {
  const heldRef = useRef(false);
  useEffect(() => {
    const down = ({ target }) => { heldRef.current = !!rootRef.current?.contains(target); };
    const up = () => { heldRef.current = false; };
    // Where nothing told of its end: a system menu was open over it.
    const move = ({ buttons }) => { if (buttons === 0) up(); };
    // Before anything that keeps the event to itself.
    const listeners = { pointerdown: down, pointerup: up, pointercancel: up, pointermove: move };
    for (const [type, listener] of Object.entries(listeners)) window.addEventListener(type, listener, { capture: true });
    window.addEventListener("blur", up); // the window's own: a control's does not come here
    return () => {
      for (const [type, listener] of Object.entries(listeners)) window.removeEventListener(type, listener, { capture: true });
      window.removeEventListener("blur", up);
    };
  }, [rootRef]);
  return useCallback(() => heldRef.current, []);
}
