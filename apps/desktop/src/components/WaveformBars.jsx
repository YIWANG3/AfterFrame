import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { waveformPath } from "./audioWaveform";

// On a 3 px pitch a wider edge or shadow would fill the gaps, so the shadow
// is the same one-pixel path, dropped a little. While the track plays, the
// bars dim and the played part lights up as the seek bar's does.
function CoverBars({ path, progress }) {
  const id = useId();
  return (
    <>
      <defs>
        <linearGradient id={id + "-tone"} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="6" y2="66">
          <stop stopColor="currentColor" />
          <stop offset="0.45" stopColor="currentColor" stopOpacity="0.94" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.66" />
        </linearGradient>
      </defs>
      <use href={"#" + id} y="1.5" strokeWidth={path.strokeWidth} className="sound-artwork-shadow" />
      <g stroke={`url(#${id}-tone)`} strokeWidth={path.strokeWidth}>
        <g strokeOpacity={progress ? 0.36 : undefined}>
          <path id={id} d={path.d} vectorEffect="non-scaling-stroke" />
        </g>
        {progress ? <path d={path.d} vectorEffect="non-scaling-stroke" className="audio-played" data-cover-played="" /> : null}
      </g>
    </>
  );
}

// Both the static cover and the two layers of the seek bar use the same
// pixel grid. Only a resize or a new recording changes the geometry.
export default function WaveformBars({ data, artwork = true, progress = false }) {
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
        <CoverBars path={path} progress={progress} />
      ) : (
        <>
          <path {...path} vectorEffect="non-scaling-stroke" className="audio-unplayed" />
          <path {...path} vectorEffect="non-scaling-stroke" className="audio-played" />
        </>
      ))}
    </svg>
  );
}
