import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { waveformPath } from "./audioWaveform";

// The edge and its shadow borrow the same measured path as the bright core.
// Skip them on the filmstrip and the player thumbnail to keep tiny gaps clear.
function CoverBars({ path, compact }) {
  const id = useId();
  if (compact) return <path {...path} vectorEffect="non-scaling-stroke" />;
  return (
    <>
      <defs>
        <linearGradient id={id + "-tone"} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="6" y2="66">
          <stop stopColor="currentColor" />
          <stop offset="0.45" stopColor="currentColor" stopOpacity="0.94" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.66" />
        </linearGradient>
      </defs>
      <g strokeWidth={path.strokeWidth + 2}>
        <use href={"#" + id} y="1.5" className="sound-artwork-shadow" />
        <use href={"#" + id} strokeOpacity="0.26" />
      </g>
      <g stroke={`url(#${id}-tone)`} strokeWidth={path.strokeWidth}>
        <path id={id} d={path.d} vectorEffect="non-scaling-stroke" />
      </g>
    </>
  );
}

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
      className={artwork ? undefined : "h-full w-full"} strokeLinecap="round">
      {path && (artwork ? (
        <CoverBars path={path} compact={size.width < 56 * size.scale} />
      ) : (
        <>
          <path {...path} vectorEffect="non-scaling-stroke" className="text-muted2/45" />
          <path {...path} vectorEffect="non-scaling-stroke" className="text-accent"
            style={{ clipPath: `inset(0 ${100 - progress * 100}% 0 0)` }} />
        </>
      ))}
    </svg>
  );
}
