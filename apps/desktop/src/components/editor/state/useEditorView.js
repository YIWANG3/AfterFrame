// How the editor looks at the edit: none of it is saved, or makes the photo edited.
//   cropView      { zoom } of the crop tool. The history keeps the zoom a crop was
//                 made at beside it (doc/editHistory.js); a zoom alone is no step.
//   artboardView  the zoom and the pan of the composed output, as a transform of it
//                 fitted to the window
//
// The ref mirrors the crop view, for pointer and wheel handlers that read it in the
// tick it was written in.

import { useRef, useState } from "react";
import { IDENTITY_VIEW_TRANSFORM } from "../imageMath";

const CROP_VIEW = { zoom: 1 };

export function useEditorView() {
  const cropViewRef = useRef(CROP_VIEW);
  const [cropView, setCropViewState] = useState(CROP_VIEW);
  const [artboardView, setArtboardView] = useState(IDENTITY_VIEW_TRANSFORM);

  function setCropView(next) {
    cropViewRef.current = next;
    setCropViewState(next);
  }

  return { cropView, cropViewRef, setCropView, artboardView, setArtboardView };
}
