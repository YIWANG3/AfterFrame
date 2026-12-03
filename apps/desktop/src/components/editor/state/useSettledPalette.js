// The photo's colours, for the Frame panel's swatch of them.

import { useEffect, useRef, useState } from "react";

const SETTLE_MS = 150;

// `plain` is usePlainPreview's. Its colours are read back from the GPU, on the main
// thread, so not with every step of a zoom but once the photo has been still, and not
// while rendering, where a cut made of a new picture would be let go of at once. Null
// while they are not `wanted`.
export function useSettledPalette(wanted, { key, palette }) {
  const of = wanted ? key : null;
  const [colors, setColors] = useState(null);
  const shownRef = useRef(false); // there are some to go on showing meanwhile
  useEffect(() => {
    if (!of) {
      shownRef.current = false;
      setColors(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      shownRef.current = true;
      setColors(palette());
    }, shownRef.current ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  }, [of, palette]);
  return colors;
}
