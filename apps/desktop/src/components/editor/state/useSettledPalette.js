// The photo's colours, for the swatch of them among the backgrounds (ArtboardSection).

import { useEffect, useRef, useState } from "react";

const SETTLE_MS = 150;

// `palette` is usePlainLayer's: its colours are read in a worker, once for a picture, a cut
// and a LUT, and a strength mixes them (nothing is read for it). The swatch follows them
// once they have been still for a moment, not with every step of a slider, and goes on
// showing the last ones meanwhile. Null while they are not `wanted`, and until there are
// any.
export function useSettledPalette(wanted, palette) {
  const of = wanted && palette?.ready ? palette.key : null;
  const [colors, setColors] = useState(null);
  const shownRef = useRef(false); // there are some to go on showing meanwhile
  const latest = useRef(palette);
  latest.current = palette;
  useEffect(() => {
    if (!wanted) {
      shownRef.current = false;
      setColors(null);
      return undefined;
    }
    if (!of) return undefined;
    const timer = setTimeout(() => {
      shownRef.current = true;
      setColors(latest.current.get());
    }, shownRef.current ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  }, [wanted, of]);
  return colors;
}
