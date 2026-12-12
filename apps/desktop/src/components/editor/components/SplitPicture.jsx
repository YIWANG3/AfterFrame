// The split tool's picture of the artboard on the stage (useSplitPicture's), on the
// artboard's box; nothing while there is none of its shape, over the placeholder that
// EditorOverlay puts under it then. The status and the count of pictures drawn are on it
// for the e2e specs to wait by. SplitSoft is the soft one of the preview that stands in
// the placeholder while the sharp one is on its way (定10).

import { useLayoutEffect, useRef } from "react";

export default function SplitPicture({ picture, box }) {
  const ref = useRef(null);
  const { canvas: source, status, generation } = picture;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!source?.width || !source?.height) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext("2d").drawImage(source, 0, 0);
  }, [source]);
  return (
    <canvas
      ref={ref}
      data-split-picture={status ?? "drawing"}
      data-split-picture-gen={generation}
      className="pointer-events-none absolute block select-none"
      style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
    />
  );
}

// The soft picture's own canvas, put on the stage as it is (not copied: it is as large as
// the stage), with its count for the e2e specs and the bench.
export function SplitSoft({ soft, box }) {
  const ref = useRef(null);
  const { canvas, generation } = soft;
  useLayoutEffect(() => {
    const holder = ref.current;
    if (!holder || !canvas) return undefined;
    canvas.setAttribute("data-split-soft-gen", String(generation));
    canvas.className = "pointer-events-none absolute block select-none";
    Object.assign(canvas.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
    holder.replaceChildren(canvas);
    return () => {
      if (canvas.parentNode === holder) holder.removeChild(canvas);
    };
  }, [canvas, generation, box.x, box.y, box.width, box.height]);
  return <div ref={ref} />;
}
