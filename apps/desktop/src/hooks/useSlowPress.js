// The button whose work takes a while after it was pressed. Most is done before the eye could
// follow, so none is busy at first.

import { useRef, useState } from "react";

const SLOW_MS = 150;

/** → [slow, press]: `press(key, work)` runs what a button does, and `slow` is its key once that
 *  takes longer, until it is done or another was pressed. */
export default function useSlowPress() {
  const [slow, setSlow] = useState(null);
  const lastRef = useRef(null);

  async function press(key, work) {
    clearTimeout(lastRef.current);
    const timer = setTimeout(() => setSlow(key), SLOW_MS);
    lastRef.current = timer;
    setSlow(null);
    try {
      return await work();
    } finally {
      clearTimeout(timer);
      if (lastRef.current === timer) setSlow(null);
    }
  }

  return [slow, press];
}
