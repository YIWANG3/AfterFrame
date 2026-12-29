import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { galleryFrames } from "./photoMotion";

const ENTER_MS = 200;
const EXIT_MS = 160;
const SPRING_MS = 180;
// Pulled down this far, the photo has half the room behind it left.
const PULL_HALF = 260;
const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// The viewport itself must never move: fit, pointer zoom and the GPU painter
// measure it even as the preview is loading. Only its photo stack moves.
export default function usePhotoMotion({ open, enabled, assetId, catalogKey, showInfo, imageRef, closeRef, onLeave, onClose }) {
  const root = useRef(null);
  const stack = useRef(null);
  const wasOpen = useRef(false);
  const active = useRef(null);
  const finishDismissal = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const entering = open && !wasOpen.current;
    wasOpen.current = open;
    // A background refresh can replace the selected asset during dismissal.
    // Finish the dismissal, but never carry it into another catalog.
    const previous = active.current;
    active.current = null;
    if (open && previous?.closing && previous.catalogKey === catalogKey) {
      finishDismissal();
      return undefined;
    }
    const container = root.current;
    if (!open || !enabled || !container?.animate) return undefined;

    const held = stack.current;
    const run = { entering, catalogKey, closing: false, started: performance.now() };
    active.current = run;
    if (entering && !reduce()) {
      // Dim the room behind the photo. Only the first frames cross-fade
      // the photo itself, so the gallery does not show through it.
      container.dataset.photoMotion = "enter";
      run.fade = container.animate([
        { opacity: 0, backgroundColor: "transparent" },
        { opacity: 1, offset: 0.25 },
        { opacity: 1, backgroundColor: getComputedStyle(root.current).backgroundColor },
      ], { duration: ENTER_MS, easing: "ease-out" });
      run.fade.onfinish = () => {
        if (!run.closing) delete container.dataset.photoMotion;
      };
    }
    // Interaction takes over immediately. An old animation must never move
    // a new photo or close the next library's lightbox.
    const interrupt = (event) => {
      if (run.closing) return;
      // The click handler will reverse the move from the painted frame.
      if (event.type === "pointerdown" && (event.target === container || event.target.closest("[data-lightbox-dismiss]"))) return;
      if (container.dataset.photoMotion === "enter") delete container.dataset.photoMotion;
      run.entering = false;
      run.move?.cancel();
      run.fade?.cancel();
    };
    window.addEventListener("resize", interrupt);
    container.addEventListener("wheel", interrupt, { capture: true, passive: true });
    container.addEventListener("pointerdown", interrupt, true);
    return () => {
      if (run.finish) {
        window.removeEventListener("keydown", run.finish, true);
        window.removeEventListener("pointerdown", run.finish, true);
      }
      container.inert = false;
      delete container.dataset.photoMotion;
      if (run.fade) run.fade.onfinish = null;
      run.move?.cancel();
      run.fade?.cancel();
      run.spring?.forEach((animation) => animation.cancel());
      if (held) held.style.transform = "";
      container.style.backgroundColor = "";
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

  // A trackpad's fingers have the photo, y pixels down from where it fits, and
  // the gallery comes through behind it.
  function pull(y) {
    const run = active.current;
    if (!run || run.closing || !stack.current) return;
    run.spring?.forEach((animation) => animation.cancel());
    run.spring = null;
    root.current.dataset.photoMotion = "pull";
    root.current.style.backgroundColor = `color-mix(in srgb, #000 ${100 * PULL_HALF / (PULL_HALF + y)}%, transparent)`;
    stack.current.style.transform = `translate(0px, ${y}px) scale(1)`;
  }

  // They let go of it, and it goes back.
  function letGo() {
    const run = active.current;
    if (!run || run.closing || root.current.dataset.photoMotion !== "pull") return;
    const { transform } = stack.current.style;
    const { backgroundColor } = root.current.style;
    stack.current.style.transform = "";
    root.current.style.backgroundColor = "";
    const done = () => { delete root.current?.dataset.photoMotion; };
    if (reduce() || !transform) { done(); return; }
    const timing = { duration: SPRING_MS, easing: "cubic-bezier(.2,.75,.25,1)" };
    run.spring = [
      stack.current.animate([{ transform }, { transform: "translate(0px, 0px) scale(1)" }], timing),
      root.current.animate([{ backgroundColor }, { backgroundColor: getComputedStyle(root.current).backgroundColor }], timing),
    ];
    run.spring[0].onfinish = () => { run.spring = null; done(); };
  }

  function close() {
    const run = active.current;
    if (!run || reduce()) return onClose();
    if (run.closing) return;
    run.closing = true;
    onLeave?.();
    const { opacity, backgroundColor } = getComputedStyle(root.current);
    run.fade?.cancel();
    // Escape during the entrance: turn around from the current frame,
    // keeping its crop until the fade finishes. Measure the destination
    // again in case the gallery has scrolled, resized or lost the card.
    let from;
    // Out of a trackpad's fingers it goes from where they left it. The card's
    // place is measured with the photo back where it fits.
    const pulled = root.current.dataset.photoMotion === "pull" && getComputedStyle(stack.current).transform;
    run.spring?.forEach((animation) => animation.cancel());
    stack.current.style.transform = "";
    if (run.move?.playState === "running") {
      const { transform, clipPath } = getComputedStyle(stack.current);
      from = { transform, clipPath };
      run.move.cancel();
    }
    const frames = galleryFrames(stack.current, imageRef.current, assetId);
    const duration = from ? Math.max(60, EXIT_MS * Number(opacity)) : EXIT_MS;
    if (frames || from || pulled) {
      const start = from || (pulled ? { transform: pulled, clipPath: frames?.[1].clipPath || "none" } : frames[1]);
      run.move = stack.current.animate([start, frames?.[0] || start], {
        duration, easing: "cubic-bezier(.4,0,.3,1)", fill: "forwards",
      });
    }
    // Let the next click hit the gallery. Release the keyboard layer
    // before that same event reaches the gallery's handler.
    root.current.dataset.photoMotion = frames ? "return" : "fade";
    root.current.inert = true;
    run.finish = () => flushSync(onClose);
    window.addEventListener("keydown", run.finish, { capture: true, once: true });
    window.addEventListener("pointerdown", run.finish, { capture: true, once: true });
    const fade = frames ? [
      { opacity, backgroundColor },
      { opacity, offset: 0.75 },
      { opacity: 0, backgroundColor: "transparent" },
    ] : { opacity: [opacity, 0], backgroundColor: [backgroundColor, backgroundColor] };
    run.fade = root.current.animate(fade, { duration, easing: "ease-in", fill: "forwards" });
    run.fade.onfinish = () => { if (active.current === run) onClose(); };
  }
  useImperativeHandle(closeRef, () => close);
  return { root, stack, fitted, pull, letGo, close };
}
