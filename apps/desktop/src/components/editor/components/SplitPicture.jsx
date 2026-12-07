// The split tool's picture of the artboard on the stage (useSplitPicture's), on the
// artboard's box; nothing while there is none of its shape, over the placeholder that
// EditorOverlay puts under it then. The status and the count of pictures drawn are on it
// for the e2e specs to wait by.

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
