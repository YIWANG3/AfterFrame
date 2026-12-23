// A photo's other rendition (the LUT tool's own render of a RAW, in place of the
// camera's JPEG) can be of another shape, and fractions of the one are not those of
// the other: the crop of the state, of every step and of Reset's baseline goes on
// over the same of the picture (cropGestures.carryCrop), and so does what is attached
// to the photo (carriedNodes). No step of its own.
//
// Only from one rendition of the photo itself to another. To a picture made of it (a
// repaint) the edit goes by a step (doc/photoSources.js), and what is edited on one is none
// of this: the history leaves those steps alone (editHistory.mapHistory). What is shown
// between two of the photo's own makes no difference, however long: it is the last of them
// that its steps are on.

import { useLayoutEffect, useRef } from "react";
import { carriedNodes, carryCrop } from "./cropGestures";

const sizeOf = ({ width, height }) => ({ width, height });
const sameSize = (a, b) => a.width === b.width && a.height === b.height;

// `previewSource`: of the photo itself; null while another picture is in its place.
// → { begin, end }
//   begin  the edit starts, on the photo's preview: from now on, until the end. Null where
//          the photo itself is not shown yet (an edit opened again on a picture made of it):
//          its first preview is then the one its steps are on, and has to be the history's
//          (setPhoto) before there is a step on the photo
//   end    the edit is over
export function useCarriedCrop({ previewSource, editorStateRef, apply, mapHistory }) {
  const sizesRef = useRef(null); // { first, last } of the previews it has been on

  // Before the paint: the crop would be seen on the wrong part of the picture.
  useLayoutEffect(() => {
    if (!sizesRef.current || !previewSource) return;
    const { first, last } = sizesRef.current;
    const to = sizeOf(previewSource);
    if (!last) sizesRef.current = { first: to, last: to };
    if (!last || sameSize(last, to)) return;
    sizesRef.current = { first, last: to };
    const isFirst = sameSize(last, first);
    // Every state by its own turns, which are none of the preview's.
    const carry = (state) => carryCrop(state, last, to, isFirst);
    mapHistory(carry, carriedNodes(last, to, isFirst));
    const state = editorStateRef.current;
    const carried = carry(state);
    if (carried !== state) apply(carried, { carried: true });
  }, [previewSource]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    begin(source) {
      const size = source && sizeOf(source);
      sizesRef.current = { first: size, last: size };
    },
    end() {
      sizesRef.current = null;
    },
  };
}
