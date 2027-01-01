// What the stage's layer canvas (components/PlanCanvas.jsx's LayerCanvas) is drawn with from one
// view to the next: its compositor, and the text and the layers in the pointer's or the
// keyboard's hand, whose words and size are no part of the document yet.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { testHooks } from "../../../testHooks";
import { pinnedShift } from "../doc/boxes";
import { frameOf } from "../doc/frameCommands";
import { placeIn } from "../doc/nodeTree";
import { createLayerCompositor } from "../render/layerCompositor";
import { loadSticker } from "../render/stickerPictures";

/**
 * @param {object} options
 *   open; pictures: useStickerImageCache's
 *   editRef, layoutRef: useEditDocument's; measureRef: a text's width (useLayoutEnv's measure)
 * @returns {object}
 *   layerCompositor; layerCanvasRef: LayerCanvas's; pictures, stickerPicture(path): what it
 *     draws from, and one of a sticker
 *   typedLayerId, setTypedLayerId, typedBoxRef, resizedLayers, setResizedLayers, draftTyped(id,
 *     text): what TextCanvas says and LayerCanvas draws, each described where it is
 */
export function useLayerCanvas({ open, pictures, editRef, layoutRef, measureRef }) {
  // A sticker's picture as the save draws it, for the stage's outline and shape: loading
  // where it was not asked for yet.
  const stickerPicture = useCallback((path) => {
    if (!path) return null;
    if (!pictures.has(path)) pictures.set(path, loadSticker(path));
    return pictures.get(path);
  }, [pictures]);

  // The pictures the stage's layers are drawn from (R5's plan 4.1, 4.2): the editor's,
  // kept from one view to the next (G17) as LayerCanvas comes and goes, the stickers' from
  // the same cache as the hit boxes' (丙16). Let go of once the editor is closed, or
  // unmounted: in the next task, so that StrictMode's mounting it again keeps them. And
  // once another opening has begun (EditorOverlay).
  // A node past its cap is a piece of the view over its stand-in (R5's C6): sharp at any
  // zoom.
  const layerCompositorRef = useRef(null);
  layerCompositorRef.current ??= createLayerCompositor({ pictures, pieces: true, counts: testHooks()?.layerCounts() });
  const layerCompositor = layerCompositorRef.current;
  useEffect(() => {
    if (!open) layerCompositor.release();
  }, [open, layerCompositor]);
  useLayoutEffect(() => () => layerCompositor.release(), [layerCompositor]);
  // The text typed in on the stage (TextCanvas's editor): the layer canvas draws its words as
  // they are typed (its draft, R5's C5) and moves the editor (typedBoxRef's element) to where
  // it draws them; once the text is no longer typed in, from the document again.
  const [typedLayerId, setTypedLayerId] = useState(null);
  const typedBoxRef = useRef(null);
  const hasDraftRef = useRef(false); // words were typed that are no step yet
  useEffect(() => { hasDraftRef.current = false; }, [typedLayerId]);
  // The layers resized by a handle on the stage (TextCanvas), their ids: a text with effects is
  // held while it is, and each of several.
  const [resizedLayers, setResizedLayers] = useState(null);
  const layerCanvasRef = useRef(null);
  // The words typed drawn where the layout will put the text with them: one pinned to its
  // left or right across the artboard (a frame's) keeps that edge, moved as the layout moves
  // it, by its measure (pinnedShift), so that nothing moves as they go in.
  const draftTyped = useCallback((id, text) => {
    hasDraftRef.current = true;
    const doc = editRef.current.doc;
    const layout = layoutRef.current;
    const frame = frameOf(doc);
    const node = (frame && layout?.resolved?.[frame.id]?.find((part) => part.id === id)) ?? placeIn(doc, id)?.node;
    const shift = node && layout?.size?.w > 0 ? pinnedShift(node, text, { measure: measureRef.current }) : 0;
    layerCanvasRef.current?.draft(id, text, shift ? { dx: shift / layout.size.w } : null);
  }, [editRef, layoutRef, measureRef]);

  return {
    layerCompositor, layerCanvasRef, pictures, stickerPicture,
    typedLayerId, setTypedLayerId, typedBoxRef, resizedLayers, setResizedLayers, draftTyped,
    hasDraft: () => hasDraftRef.current,
  };
}
