import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { waveformPath } from "./audioWaveform";

// Both the static cover and the two layers of the seek bar use the same
// pixel grid. Only a resize or a new recording changes the geometry.
export default function WaveformBars({ data, progress }) {
  const artwork = progress === undefined;
  const ref = useRef(null);
  const [size, setSize] = useState(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const scale = window.devicePixelRatio;
      // Match the full fractional SVG viewport. Rounding its width here
      // would rescale the already snapped strokes near the right edge.
      const width = entry.contentRect.width * scale;
      setSize({ width, scale });
    });
    observer.observe(ref.current, { box: "device-pixel-content-box" });
    return () => observer.disconnect();
  }, []);
  const path = useMemo(() => size?.width ? waveformPath(data, size.width, size.scale, artwork) : null,
    [data, size, artwork]);

  return (
    <svg ref={ref} aria-hidden="true" fill="none" stroke="currentColor" preserveAspectRatio="none"
      viewBox={path ? `0 0 ${size.width} ${artwork ? 72 : 32}` : undefined}
      data-audio-envelope={artwork ? "" : undefined} data-waveform={artwork ? undefined : ""}
      className={artwork ? undefined : "h-full w-full"} strokeLinecap={artwork ? "round" : "butt"}>
      {path && <path {...path} vectorEffect="non-scaling-stroke" className={artwork ? undefined : "text-muted2/45"} />}
      {path && !artwork && (
        <path {...path} vectorEffect="non-scaling-stroke" className="text-accent"
          style={{ clipPath: `inset(0 ${100 - progress * 100}% 0 0)` }} />
      )}
    </svg>
  );
}
