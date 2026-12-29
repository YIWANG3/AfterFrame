import { useEffect, useRef, useState } from "react";
import { isMinted } from "../render/editedPicture";
import { createStickerPictures, loadSticker } from "../render/stickerPictures";

// Pre-decoded sticker images, by the `src` they are drawn by (render/drawables.js). The export pipeline
// (drawLayersOnCanvas) needs the HTMLImageElement to be `.complete` before it
// can draw, so we kick off loads as soon as a layer references a new sticker.
// The layout has a sticker's shape of the same images (useFrameResources'
// `pictures`).
//
// Returns the underlying Map directly (createStickerPictures) so callers can
// `cache.get(path)` from inside a render function without re-running this
// hook's setup.
export function useStickerImageCache(layers) {
  const [cache] = useState(createStickerPictures);
  const heldRef = useRef(new Set());
  useEffect(() => {
    const referenced = new Set();
    for (const layer of layers) {
      if (layer.type === "image" && layer.src) {
        referenced.add(layer.src);
        if (!cache.has(layer.src)) cache.set(layer.src, loadSticker(layer.src));
      }
    }
    // data: URLs are multi-MB (handwriting recolors mint a new one per edit) —
    // drop entries no layer references anymore, or the map retains every
    // intermediate recolor for the session; and so with an edited picture's. File-path keys are cheap and shared
    // across layers, so those stay.
    for (const key of cache.keys()) {
      if (isMinted(key) && !referenced.has(key)) cache.delete(key);
    }
    // The LUT of each that a layer has is kept applied (editedPicture.js). The new ones are held
    // before those they come after are let go of: another strength of a LUT is another picture.
    const held = new Set([...referenced].map((src) => cache.get(src)).filter((picture) => picture.hold));
    for (const picture of held) picture.hold();
    for (const picture of heldRef.current) if (!held.has(picture)) picture.letGo();
    heldRef.current = held;
  }, [layers, cache]);
  return cache;
}
