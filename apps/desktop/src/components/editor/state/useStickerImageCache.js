import { useEffect, useRef, useState } from "react";
import { createStickerPictures, loadSticker } from "../render/stickerPictures";

// Pre-decoded sticker images, keyed by absolute PNG path. The export pipeline
// (drawLayersOnCanvas) needs the HTMLImageElement to be `.complete` before it
// can draw, so we kick off loads as soon as a layer references a new sticker.
// The layout has a sticker's shape of the same images (useFrameResources'
// `pictures`).
//
// Returns the underlying Map directly (createStickerPictures) so callers can
// `cache.get(path)` from inside a render function without re-running this
// hook's setup.
export function useStickerImageCache(layers) {
  const shownRef = useRef(new Set()); // the paths the layers have
  const [cache] = useState(() => createStickerPictures({ isShown: (path) => shownRef.current.has(path) }));
  useEffect(() => {
    const referenced = new Set();
    shownRef.current = referenced;
    for (const layer of layers) {
      if (layer.type === "sticker" && layer.stickerPath) {
        referenced.add(layer.stickerPath);
        if (!cache.has(layer.stickerPath)) {
          cache.set(layer.stickerPath, loadSticker(layer.stickerPath));
        }
      }
    }
    // data: URLs are multi-MB (handwriting recolors mint a new one per edit) —
    // drop entries no layer references anymore, or the map retains every
    // intermediate recolor for the session. File-path keys are cheap and shared
    // across layers, so those stay.
    for (const key of cache.keys()) {
      if (key.startsWith("data:") && !referenced.has(key)) cache.delete(key);
    }
  }, [layers, cache]);
  return cache;
}
