import { useMemo, useState } from "react";
import { makeFrames } from "../../../shared/editGeometry.mjs";
import { photoRegionPng } from "../../../src/components/editor/render/renderPhotoRegion";
import { isCropped, selectionKey } from "./selection";

// A selection smaller than this much of the photo, either way, is a click: it
// clears.
const MIN_SELECTION = 0.02;

// The Sticker tool's state (EditorOverlay calls it like the core tools' hooks):
// the selection that limits detection to a part of the photo, the drag that is
// making one, and the picture detection looks at. The decoded sticker images
// the layer renderer needs are the editor core's (useStickerImageCache): layers
// carry stickers whether or not this feature is present.
//
//   itemKey        the photo
//   source         it decoded, at its own size; null while it loads
//   previewSource  its preview, the size the overlay draws in
//   geometry       how it is turned, mirrored, straightened and cropped
//                  (shared/editGeometry.mjs)
//
// A selection ({ cx, cy, w, h }, selection.js) is of one picture held one way:
// another photo, the same one loaded again (a RAW's other render, the editor
// reopened) and a turn, a mirror or another angle each end it and the drag
// under way. The crop box does not: what is in the selection stays the same. It is
// compared while rendering, so that no frame shows the old box on the new picture.
// An undo does not bring it back. `picture` is another number for each: what was
// found in one is not in the next (StickerPanel).
export function useStickerTool({ itemKey = null, source = null, previewSource = null, geometry = null }) {
  const turned = useMemo(() => geometry && selectionKey(geometry), [geometry]);
  const [held, setHeld] = useState({ itemKey, source, turned, region: null, drag: null, picture: 0 });
  let now = held;
  if (held.itemKey !== itemKey || held.source !== source || held.turned !== turned) {
    now = { itemKey, source, turned, region: null, drag: null, picture: held.picture + 1 };
    setHeld(now);
  }
  const { region, drag } = now;

  function setDrag(next) {
    setHeld((was) => ({ ...was, drag: next }));
  }
  function commit(selection) {
    const large = selection && selection.w > MIN_SELECTION && selection.h > MIN_SELECTION;
    setHeld((was) => ({ ...was, drag: null, region: large ? selection : null }));
  }
  function clear() {
    setHeld((was) => ({ ...was, region: null }));
  }

  // For the overlay: the spaces of the preview.
  const frames = geometry && previewSource
    ? makeFrames(geometry, { s1: { w: previewSource.width, h: previewSource.height } })
    : null;

  // The picture to detect in, drawn from the photo as it is now, and what it is of: where
  // in the photo what is found there is (cutoutLayer.placementOf).
  async function renderInput() {
    return { ...await photoRegionPng(source, { geometry, region }), source, geometry };
  }

  return {
    frames,
    region, drag, setDrag, commit, clear,
    cropped: !!geometry && isCropped(geometry),
    ready: !!geometry && !!source,
    picture: now.picture,
    renderInput,
  };
}
