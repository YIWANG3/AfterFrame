// How the editor looks at the edit: none of it is saved, or makes the photo edited.
//   cropView      { zoom } of the crop tool. The history keeps the zoom a crop was
//                 made at beside it (doc/editHistory.js); a zoom alone is no step.
//   artboardView  the zoom and the pan of the composed output, as a transform of it
//                 fitted to the window
//
// The ref mirrors the crop view, for pointer and wheel handlers that read it in the
// tick it was written in.

import { useRef, useState } from "react";
import { sameEditState } from "../doc/canvasCommands";
import { IDENTITY_VIEW_TRANSFORM } from "../imageMath";
import { viewAfterStep } from "./editorView";

const CROP_VIEW = { zoom: 1 };

export function useEditorView() {
  const cropViewRef = useRef(CROP_VIEW);
  const [cropView, setCropViewState] = useState(CROP_VIEW);
  const [artboardView, setArtboardView] = useState(IDENTITY_VIEW_TRANSFORM);

  function setCropView(next) {
    cropViewRef.current = next;
    setCropViewState(next);
  }

  // `step`, an undo or redo of the edit in `editRef` (useEditDocument's), and the artboard's
  // view after it; `fit()` is the one that fits what there is then, laid out as the step has
  // it; null where the step has another picture of the photo, by which it is found once that
  // is shown (useArtboardFit).
  // A step of nothing, or of the layers alone, does not set the view, to itself: React can keep
  // such an update for a later render, where a fit made while rendering (useArtboardFit) would
  // be lost to it.
  function stepWithView(step, editRef, fit) {
    const { doc: before } = editRef.current;
    step();
    const { doc: after } = editRef.current;
    if (sameEditState(before, after)) return;
    const fitted = fit();
    if (!fitted) return;
    setArtboardView((current) => viewAfterStep(current, before, after, fitted));
  }

  return { cropView, cropViewRef, setCropView, artboardView, setArtboardView, stepWithView };
}
