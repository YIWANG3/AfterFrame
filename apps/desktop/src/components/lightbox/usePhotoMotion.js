import { useImperativeHandle, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { galleryFrames } from "./photoMotion";

const ENTER_MS = 200;
const EXIT_MS = 160;
const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// The viewport itself must never move: fit, pointer zoom and the GPU painter
// measure it even as the preview is loading. Only its photo stack moves.
export default function usePhotoMotion({ open, enabled, assetId, catalogKey, showInfo, imageRef, closeRef, onClose }) {
  const root = useRef(null);
  const stack = useRef(null);
  const wasOpen = useRef(false);
  const active = useRef(null);

  useLayoutEffect(() => {
    const entering = open && !wasOpen.current;
    wasOpen.current = open;
    if (!open || !enabled || !root.current?.animate) return undefined;

    const run = { entering, closing: false, started: performance.now() };
    active.current = run;
    if (entering && !reduce()) {
      // Dim the room behind the photo. Only the first frames cross-fade
      // the photo itself, so the gallery does not show through it.
      run.fade = root.current.animate([
        { opacity: 0, backgroundColor: "transparent" },
        { opacity: 1, offset: 0.25 },
        { opacity: 1, backgroundColor: getComputedStyle(root.current).backgroundColor },
      ], { duration: ENTER_MS, easing: "ease-out" });
    }
    // Interaction takes over immediately. An old animation must never move
    // a new photo or close the next library's lightbox.
    const interrupt = () => {
      if (run.closing) return;
      run.entering = false;
      run.move?.cancel();
      run.fade?.cancel();
    };
    window.addEventListener("resize", interrupt);
    const container = root.current;
    container.addEventListener("wheel", interrupt, { capture: true, passive: true });
    container.addEventListener("pointerdown", interrupt, true);
    return () => {
      active.current = null;
      if (run.finish) window.removeEventListener("keydown", run.finish, true);
      run.move?.cancel();
      run.fade?.cancel();
      container.removeEventListener("pointerdown", interrupt, true);
      container.removeEventListener("wheel", interrupt, true);
      window.removeEventListener("resize", interrupt);
    };
  }, [open, enabled, assetId, catalogKey, showInfo]);

  function fitted() {
    const run = active.current;
    if (!run?.entering || run.closing) return;
    run.entering = false;
    // Never replay the entrance on a late preview, repair or HD upgrade.
    const duration = ENTER_MS - (performance.now() - run.started);
    if (duration < 100 || reduce()) return;
    const frames = galleryFrames(stack.current, imageRef.current, assetId);
    if (frames) run.move = stack.current.animate(frames, { duration, easing: "cubic-bezier(.2,.75,.25,1)" });
  }

  function close() {
    const run = active.current;
    if (!run || reduce()) return onClose();
    if (run.closing) return;
    run.closing = true;
    const { opacity, backgroundColor } = getComputedStyle(root.current);
    run.fade?.cancel();
    // Escape during the entrance: turn around from the current frame,
    // keeping its crop until the fade finishes. Measure the destination
    // again in case the gallery has scrolled, resized or lost the card.
    let from;
    if (run.move?.playState === "running") {
      const { transform, clipPath } = getComputedStyle(stack.current);
      from = { transform, clipPath };
      run.move.cancel();
    }
    const frames = galleryFrames(stack.current, imageRef.current, assetId);
    const duration = from ? Math.max(60, EXIT_MS * Number(opacity)) : EXIT_MS;
    if (frames || from) {
      const start = from || frames[1];
      run.move = stack.current.animate([start, frames?.[0] || start], {
        duration, easing: "cubic-bezier(.4,0,.3,1)", fill: "forwards",
      });
    }
    // A second shortcut (Space to reopen, ⌘K to jump) belongs to the
    // gallery. Release the layer before that same key reaches its handler.
    run.finish = () => flushSync(onClose);
    window.addEventListener("keydown", run.finish, { capture: true, once: true });
    const fade = frames ? [
      { opacity, backgroundColor },
      { opacity, offset: 0.75 },
      { opacity: 0, backgroundColor: "transparent" },
    ] : { opacity: [opacity, 0] };
    run.fade = root.current.animate(fade, { duration, easing: "ease-in", fill: "forwards" });
    run.fade.onfinish = () => { if (active.current === run) onClose(); };
  }
  useImperativeHandle(closeRef, () => close);
  return { root, stack, fitted, close };
}
