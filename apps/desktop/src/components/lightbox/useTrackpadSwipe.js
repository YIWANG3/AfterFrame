// Two fingers scrolling on a Mac's trackpad, over the lightbox's photo. All of
// it in view: down closes the lightbox, with the photo following the fingers,
// up is the caller's, and sideways the photos go along with them (`strip`).
// Zoomed past the edges: they move the photo. Which of these it is is settled
// when they start, until they lift, and the momentum after a swipe does
// nothing.
//
// The scrolling comes as wheel events, like a mouse wheel's. When the fingers
// touch down and lift comes from the main process (electron/trackpad.js), which
// is silent on Windows and in a browser: there every scroll is a wheel's.

import { useEffect, useEffectEvent, useRef } from "react";
import api from "../../api";
import { swipeAxis } from "./touchGesture";
import { SWIPE_FAR, fingersMoved, swipeEnd } from "./trackpadSwipe";

// Longer than any momentum runs, should its end never be told.
const MOMENTUM_MS = 3000;

export default function useTrackpadSwipe({ open, canMove, pan, pull, letGo, onDown, onUp, canTurn, strip }) {
  // The fingers' scroll, or the momentum after it; null for a mouse wheel.
  const gesture = useRef(null);
  const quiet = useRef(null);

  // The gallery is under the pointer once the lightbox has gone. What is left
  // of the swipe's momentum must not scroll it.
  function silenceMomentum() {
    quiet.current?.();
    const stop = (event) => { event.preventDefault(); event.stopPropagation(); };
    const timer = setTimeout(() => quiet.current?.(), MOMENTUM_MS);
    window.addEventListener("wheel", stop, { capture: true, passive: false });
    quiet.current = () => {
      clearTimeout(timer);
      window.removeEventListener("wheel", stop, { capture: true });
      quiet.current = null;
    };
  }

  // Over: which way it went, or null for one that comes to nothing.
  function swiped(way) {
    const now = gesture.current;
    now.mode = "done";
    if (now.axis === "x") { strip.letGo(performance.now(), way === null); return; }
    if (way !== "down") letGo();
    if (way === "up") onUp();
    if (way === "down") {
      silenceMomentum();
      onDown();
    }
  }

  const heard = useEffectEvent((phase, natural) => {
    const now = gesture.current;
    if (phase === "rested") { quiet.current?.(); return; }
    if (phase === "ended") {
      if (!now) return;
      now.lifted = true;
      if (now.mode === "swipe") swiped(now.axis === "x" ? "aside" : now.axis && swipeEnd(now.y, now.last - now.since));
      return;
    }
    // "began", "cancelled" or "wheel".
    quiet.current?.();
    if (now?.mode === "swipe") swiped(null);
    gesture.current = phase === "began" ? { natural, mode: null, axis: null, x: 0, y: 0, since: 0, last: 0, lifted: false } : null;
  });

  useEffect(() => {
    if (!api.has("onTrackpad")) return undefined;
    const stop = api.onTrackpad((phase, natural) => heard(phase, natural));
    return () => { stop?.(); quiet.current?.(); };
  }, []);

  // A scroll begun in the gallery is not the photo's.
  useEffect(() => {
    if (gesture.current) gesture.current.mode = "done";
  }, [open]);

  return {
    // A pinch takes over from a swipe.
    pinched() {
      if (gesture.current?.mode === "swipe") swiped(null);
    },
    // Whether the wheel event was the trackpad's, and so has been dealt with.
    scrolled(event) {
      const now = gesture.current;
      if (!now) return false;
      if (!now.mode) now.mode = now.lifted ? "done" : canMove() ? "pan" : "swipe";
      if (now.mode === "pan") pan(event);
      if (now.mode !== "swipe") return true;
      const by = fingersMoved(event, now.natural);
      now.x += by.x;
      now.y += by.y;
      now.since ||= event.timeStamp;
      now.last = event.timeStamp;
      now.axis ||= swipeAxis(now.x, now.y);
      if (now.axis === "x" && canTurn()) strip.carry(by.x, event.timeStamp);
      if (now.axis !== "y") return true;
      // Nothing follows the fingers up, so it needn't wait for them to lift.
      if (now.y <= -SWIPE_FAR) swiped("up");
      else pull(Math.max(0, now.y));
      return true;
    },
  };
}
