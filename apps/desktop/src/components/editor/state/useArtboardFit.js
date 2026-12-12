// When the artboard's view is fitted to the stage anew without being asked to: what it
// shows is another thing, or another size, than the view left behind is for. `fit(state)`
// fits it.

import { useLayoutEffect, useState } from "react";

export function useArtboardFit({ kind, hasPicture, viewportSize, turned, editorState, editorStateRef, fit }) {
  // Another tool's kind of view, and the picture come back (a RAW's other rendering).
  // While rendering: the artboard is drawn in effects that run before this component's,
  // and the size the view left behind gives it can be many times the stage's.
  const fitKey = `${kind}|${hasPicture}`;
  const [fittedFor, setFittedFor] = useState(fitKey);
  if (fittedFor !== fitKey) {
    setFittedFor(fitKey);
    fit(editorState);
  }

  // The stage made another size (a window resize, the layers panel opened or closed) or
  // the photo laid on its side (review F5). Before the paint: the picture is in its new place already, and would be seen
  // there moved and scaled as for the old one. After useCarriedCrop's effect, whose crop
  // it goes by when the picture comes back.
  useLayoutEffect(() => {
    fit(editorStateRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportSize.width, viewportSize.height, viewportSize.left, turned, hasPicture]);
}
