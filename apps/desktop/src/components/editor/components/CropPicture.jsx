// The added picture that Crop is of, under the crop box: all of it, turned and graded. It is held
// and moved as the photo is.

import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { onLutsReplaced } from "../render/editedPicture";
import { useDevicePixelRatio } from "../state/useDevicePixelRatio";

// Zoomed in it is drawn no larger than this, px: the browser makes it as large as it is seen.
const MAX_EDGE = 4096;

/**
 * @param {object} props
 *   picture: as the layers are drawn of it (render/stickerPictures.js), loading or loaded
 *   rect: where all of it is on the stage, css px
 *   hit: { onPointerDown, onDoubleClick, cursor }
 */
export default function CropPicture({ picture, rect, hit }) {
  const canvasRef = useRef(null);
  const [came, comes] = useReducer((n) => n + 1, 0);
  // Its LUT's file replaced: it is asked for again, and drawn as it is until that has come.
  const [replaced, isReplaced] = useReducer((n) => n + 1, 0);
  useEffect(() => onLutsReplaced(isReplaced), []);
  const dpr = useDevicePixelRatio();
  const k = Math.min(dpr, MAX_EDGE / Math.max(rect.width, rect.height));
  const width = Math.max(1, Math.round(rect.width * k));
  const height = Math.max(1, Math.round(rect.height * k));

  useEffect(() => {
    if (picture.complete && !picture.isPending) return undefined;
    let isLive = true;
    picture.decode().then(() => { if (isLive) comes(); }, () => {});
    return () => { isLive = false; };
  }, [picture, replaced]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    canvas.width = width;
    canvas.height = height;
    if (!picture.complete || !picture.naturalWidth) return;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    if (picture.draw) picture.draw(ctx, { x: 0, y: 0, width, height });
    else ctx.drawImage(picture, 0, 0, width, height);
  }, [picture, width, height, came]);

  const { cursor, ...handlers } = hit;
  return (
    <canvas
      ref={canvasRef}
      data-testid="crop-picture"
      className="absolute"
      style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, cursor }}
      {...handlers}
    />
  );
}
