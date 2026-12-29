import { useEffect, useRef, useState } from "react";
import { useLayer } from "./layers";
import { Z } from "./zIndex";

// Closes a menu or popover from outside: a pointer press or a right-click
// anywhere `refs` (one ref or several — a panel and the button that toggles
// it) does not contain, and Escape unless `escape` is false. Listens only
// while `enabled`.
//
// While enabled the popover is a layer (ui/layers.js): Escape closes it and
// nothing under it, and the views below leave the keys alone until it
// closes. Returns the layer, for a popover that opens others inside it.
//
// The click or contextmenu event that opened the popover is still bubbling
// towards `document` when it mounts (React flushes the discrete update and
// this effect synchronously), so a listener attached now would receive it and
// close the popover 0.2 ms after opening it (#70). Events older than the
// listener are ignored.
//
// `isOwn`: the popover is a part of the view it is opened in (ui/layerStack.js).
//
// `onClose` and `refs` are read through refs: callers pass an inline closure
// or an inline `[panelRef, buttonRef]` array and the listeners are not
// re-attached (nor the opened-at stamp reset) on every render.
export default function useDismiss(refs, onClose, { escape = true, enabled = true, isOwn = false, z = Z.popover } = {}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const refsRef = useRef(refs);
  refsRef.current = refs;
  const [inside] = useState(() => (target) => {
    const list = Array.isArray(refsRef.current) ? refsRef.current : [refsRef.current];
    return list.some((ref) => ref?.current?.contains(target));
  });
  const layer = useLayer(enabled, {
    kind: "popover",
    isOwn,
    z,
    onEscape: escape ? (e) => onCloseRef.current?.(e) : null,
    contains: inside,
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const openedAt = performance.now();
    const outside = (e) => {
      if (e.timeStamp <= openedAt) return;
      if (!inside(e.target)) onCloseRef.current?.(e);
    };
    // In the capture phase: a press a React handler stops (a canvas layer
    // being dragged) still closes the popover, which would otherwise stay
    // open and keep the keyboard from the view under it.
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("contextmenu", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("contextmenu", outside, true);
    };
  }, [enabled, inside]);
  return layer;
}
