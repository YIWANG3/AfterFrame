// A photo's other rendition (the LUT tool's own render of a RAW, in place of the
// camera's JPEG) can be of another shape, and fractions of the one are not those of
// the other: the crop of the state, of every step and of Reset's baseline goes on
// over the same of the picture (cropGestures.carryCrop), and so does what is attached
// to the photo (carriedNodes). No step of its own.

import { useLayoutEffect, useRef } from "react";
import { carriedNodes, carryCrop } from "./cropGestures";

const sizeOf = ({ width, height }) => ({ width, height });
const sameSize = (a, b) => a.width === b.width && a.height === b.height;

// → { begin, end }
//   begin  the edit starts, on the preview there is: from now on, until the end
//   end    the edit is over
export function useCarriedCrop({ previewSource, editorStateRef, apply, mapHistory }) {
  const sizesRef = useRef(null); // { first, last } of the previews it has been on

  // Before the paint: the crop would be seen on the wrong part of the picture.
  useLayoutEffect(() => {
    if (!sizesRef.current || !previewSource) return;
    const { first, last } = sizesRef.current;
    const to = sizeOf(previewSource);
    if (sameSize(last, to)) return;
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
      sizesRef.current = { first: sizeOf(source), last: sizeOf(source) };
    },
    end() {
      sizesRef.current = null;
    },
  };
}
