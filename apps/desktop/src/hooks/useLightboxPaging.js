import { useEffect, useRef, useState } from "react";

// The first step stays immediate. A held key repeats after the OS delay,
// while quick individual taps arrive as separate, non-repeating keydowns.
const PAGE_GAP_MS = 120;

export default function useLightboxPaging(enabled, catalog, currentId) {
  const timer = useRef(null);
  const held = useRef(null);
  const [from, setFrom] = useState(null);

  function finish() {
    clearTimeout(timer.current);
    timer.current = null;
    held.current = null;
    setFrom(null);
  }

  useEffect(() => {
    if (!enabled) return undefined;
    function release(event) {
      if (event.key === held.current) finish();
    }
    window.addEventListener("keyup", release);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", finish);
      finish();
    };
  }, [enabled, catalog]);

  function step(event) {
    if (!enabled) return;
    // If we hit the end of the view, keep the detail that's already there.
    if (event.repeat || timer.current !== null) setFrom(currentId);
    held.current = event.repeat ? event.key : null;
    clearTimeout(timer.current);
    timer.current = setTimeout(finish, PAGE_GAP_MS);
  }

  return { step, deferDetail: enabled && from != null && from !== currentId };
}
