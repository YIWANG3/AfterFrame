// A photo's other rendition (the LUT tool's own render of a RAW, in place of the
// camera's JPEG) can be of another shape, and fractions of the one are not those of
// the other: the crop of the edit there is, of every step and of Reset's baseline goes on
// over the same of the picture (cropGestures.carryCrop), and so does what is attached
// to the photo (carriedNodes). No step of its own.
//
// Only from one rendition of the photo itself to another. To a picture made of it (a
// repaint) the edit goes by a step (doc/photoSources.js), and what is edited on one is none
// of this: the history leaves those steps alone (editHistory.mapHistory). What is shown
// between two of the photo's own makes no difference, however long: it is the last of them
// that its steps are on.

import { useLayoutEffect, useRef } from "react";
import { setCrop } from "../doc/canvasCommands";
import { shapeChange } from "../doc/carriedCrop";
import { photoOf } from "../doc/commands";
import { ORIGINAL, previewSize, sourceEntry } from "../doc/photoSources";
import { carriedNodes, carryCrop } from "./cropGestures";

const sizeOf = ({ width, height }) => ({ width, height });
const sameSize = (a, b) => a.width === b.width && a.height === b.height;
// Whether a preview is of this shape: its sides are whole px.
const isOfShape = ({ width, height }, aspect) => Math.abs(aspect >= 1 ? height - width / aspect : width - height * aspect) <= 1;

// `previewSource`: of the photo itself; null while another picture is in its place.
// `editRef`: useEditDocument's. What its documents say of the photo's shape is what its steps
// are on: they hear of the new one (setPhoto) in the commit that shows it, after this. If they
// have heard of it before, which is right only while no step is on the photo, nothing is left
// to carry.
// → { begin, end, resume }
//   begin   the edit starts, on the photo's preview: from now on, until the end. Null where
//           the photo itself is not shown yet (an edit opened again on a picture made of it)
//   end     the edit is over, or its photo is left: gives what resume is given, or null
//   resume  the edit there is goes on, on the photo's preview as it is by now (or null)
export function useCarriedCrop({ previewSource, editRef, apply, mapHistory }) {
  const sizesRef = useRef(null); // { first, last } of the previews it has been on; null: none yet

  function carryTo(source) {
    if (!sizesRef.current || !source) return;
    const { last } = sizesRef.current;
    const to = sizeOf(source);
    const { s1Aspect } = sourceEntry(editRef.current.doc, ORIGINAL);
    const { w, h } = previewSize(s1Aspect);
    const from = [last, to].find((size) => size && isOfShape(size, s1Aspect)) ?? { width: w, height: h };
    const first = sizesRef.current.first ?? from;
    sizesRef.current = { first, last: to };
    if (sameSize(from, to)) return;
    const isFirst = sameSize(from, first);
    // Every geometry by its own turns, which are none of the preview's.
    const mapGeometry = (geometry) => carryCrop(geometry, from, to, isFirst);
    mapHistory({ mapGeometry, mapNode: carriedNodes(from, to, isFirst), by: shapeChange(from, to, isFirst) ?? [1, 1] });
    const { geometry } = photoOf(editRef.current.doc);
    const carried = mapGeometry(geometry);
    if (carried !== geometry) apply((doc, { head }) => setCrop(doc, carried, { head, carried: true }), { carried: true });
  }

  // Before the paint: the crop would be seen on the wrong part of the picture.
  useLayoutEffect(() => carryTo(previewSource), [previewSource]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    begin(source) {
      const size = source && sizeOf(source);
      sizesRef.current = { first: size, last: size };
    },
    end() {
      const sizes = sizesRef.current;
      sizesRef.current = null;
      return sizes;
    },
    resume(sizes, source) {
      sizesRef.current = sizes;
      carryTo(source);
    },
  };
}
