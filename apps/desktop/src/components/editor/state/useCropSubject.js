// The one added picture that is selected, as Crop and the LUT's page have it in the photo's place.

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { DEFAULT_GEOMETRY, valueEquals } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { geometryOfPicture, lutOfPicture, pictureIn, setPictureCrop } from "../doc/pictureEdits";
import { drawnPath } from "../doc/pictures";
import { editedSrc } from "../render/editedPicture";
import { loadSticker, originalAt } from "../render/stickerPictures";
import { turnedSize } from "./cropGestures";

/** A node's picture as it was put there, once it is loaded; null until then, and without one. */
export function useUneditedPicture(node, blobs) {
  const path = node ? drawnPath(node, blobs) : null;
  const picture = useMemo(() => (path ? originalAt(path) : null), [path]);
  const [, comes] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!picture || picture.complete) return undefined;
    let isLive = true;
    picture.decode().then(() => { if (isLive) comes(); }, () => {});
    return () => { isLive = false; };
  }, [picture]);
  return picture?.complete && picture.naturalWidth > 0 ? picture : null;
}

/**
 * What the crop tool goes by where Crop is of a picture and not of the photo.
 * @param {object} options
 *   picture: the node (doc/pictureEdits.pictureOfSelection), or null: Crop is of the photo
 *   original: useUneditedPicture's of it; blobs: the document's pixels
 *   editRef, contextOf, apply, record: useEditDocument's
 * @returns {object|null}
 *   id, geometry; kept: what the crop keeps of it, { w, h } in its px
 *   source: its { width, height }, px; turned: the same as it is turned
 *   geometryRef: its geometry as it is by then
 *   view, viewRef, setView: Crop's zoom of it, whole as Crop opens. The history has the photo's
 *   crops: how a crop of it is written and compared; apply, record: how that is shown, and made
 *     a step (useCropTool)
 *   shown: the whole picture, turned and graded, as it is drawn under the box
 */
export function useCropSubject({ picture, original, blobs, editRef, contextOf, apply, record }) {
  const id = picture?.id ?? null;
  const idRef = useRef(id);
  idRef.current = id;

  const [state, setState] = useState({ id: null, view: { zoom: 1 } });
  let { view } = state;
  if (state.id !== id) {
    view = { zoom: 1 };
    setState({ id, view });
  }
  const viewRef = useRef(view);
  viewRef.current = view;

  const width = original?.naturalWidth || picture?.natural?.w || 0;
  const height = original?.naturalHeight || picture?.natural?.h || 0;
  const geometry = picture ? geometryOfPicture(picture) : DEFAULT_GEOMETRY;
  const { q, flop } = geometry.orient;
  const source = useMemo(() => ({ width, height }), [width, height]);
  const turned = useMemo(() => turnedSize({ orient: { q, flop } }, source), [q, flop, source]);

  const lut = picture ? lutOfPicture(picture) : null;
  const graded = lut?.strength > 0 ? lut : null;
  const isTurned = q !== 0 || flop;
  const base = picture ? drawnPath(picture, blobs) : null;
  const shownSrc = editedSrc(base, isTurned || graded ? {
    geometry: isTurned ? { ...DEFAULT_GEOMETRY, orient: { q, flop } } : null, lut: graded, radius: 0,
  } : null);
  const shown = useMemo(() => (!shownSrc ? null : shownSrc === base ? originalAt(base) : loadSticker(shownSrc)), [shownSrc, base]);

  const latest = useRef(null);
  latest.current = { contextOf, apply, record };
  const tools = useMemo(() => {
    const geometryOf = (doc) => {
      const node = pictureIn(doc, idRef.current);
      return node ? geometryOfPicture(node) : DEFAULT_GEOMETRY;
    };
    const setView = (next) => {
      viewRef.current = next;
      setState({ id: idRef.current, view: next });
    };
    const zoomed = (write) => (make, { zoom, stash } = {}) => {
      if (zoom !== undefined) setView({ zoom });
      latest.current[write](make, stash === undefined ? undefined : { stash });
    };
    const crop = (doc, next, { head = null, from = null } = {}) => {
      const { contextOf: at } = latest.current;
      return setPictureCrop(doc, idRef.current, next, { ctx: at(doc), head, from: from && { doc: from, ctx: at(from) } });
    };
    const recordIt = zoomed("record");
    return {
      setView, apply: zoomed("apply"), record: recordIt,
      geometryRef: { get current() { return geometryOf(editRef.current.doc); } },
      crops: {
        geometryOf, crop,
        isSame: (a, b) => valueEquals(geometryOf(a), geometryOf(b)),
        record: (next, how) => recordIt((doc, { head }) => crop(doc, next, { head }), how),
      },
    };
  }, [editRef]);

  if (!picture || !width || !height) return null;
  const kept = makeFrames(geometry, { s1: { w: width, h: height } }).s3;
  return { ...tools, id, geometry, kept, source, turned, view, viewRef, shown };
}
