// When the artboard's view is fitted to the stage anew without being asked to: what it
// shows is another thing, or another size, than the view left behind is for. `fit()`
// fits it to the edit as it is by then.

import { useLayoutEffect, useRef, useState } from "react";

/**
 * @param {object} o
 *   kind, viewportSize; turned: whether the photo lies on its side
 *   picture: { sid, preview }: which of the photo's pictures is shown, and its preview, null
 *     while there is none
 *   rect: what the view moves (baseViewFor's rect), or null
 *   fit()
 *   onPicture(before, after): another of the photo's pictures is shown in the place of one, and
 *     these are that rect on each: the view is made right for it (editorView.viewOnPicture)
 */
export function useArtboardFit({ kind, picture: { sid, preview }, rect, viewportSize, turned, fit, onPicture }) {
  const hasPicture = !!preview;
  // Another tool's kind of view, and the picture come back (a RAW's other rendering).
  // While rendering: the artboard is drawn in effects that run before this component's,
  // and the size the view left behind gives it can be many times the stage's.
  const fitKey = `${kind}|${hasPicture}`;
  const [fittedFor, setFittedFor] = useState(fitKey);
  // Another picture of the photo, in the commit that shows it, for the same reason.
  const [shownOf, setShownOf] = useState(sid);
  const rectRef = useRef(null); // what the last commit had
  if (fittedFor !== fitKey) {
    setFittedFor(fitKey);
    setShownOf(sid);
    fit();
  } else if (shownOf !== sid && hasPicture) {
    setShownOf(sid);
    if (rectRef.current && rect) onPicture(rectRef.current, rect);
  }
  useLayoutEffect(() => { rectRef.current = rect; });

  // The stage made another size (a window resize, the layers panel opened or closed) or
  // the photo laid on its side (review F5). Before the paint: the picture is in its new
  // place already, and would be seen there moved and scaled as for the old one. After
  // useCarriedCrop's effect, whose crop it goes by when the picture comes back.
  useLayoutEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportSize.width, viewportSize.height, viewportSize.left, turned, hasPicture]);

  // A rendition of another size in the place of the one there was, with none in between (a
  // RAW's, held until it was ready): as the picture come back, by the crop carried over to it.
  const sizeRef = useRef({});
  useLayoutEffect(() => {
    const was = sizeRef.current;
    const now = { sid, w: preview?.width, h: preview?.height };
    sizeRef.current = now;
    if (was.sid === sid && was.w && now.w && (was.w !== now.w || was.h !== now.h)) fit();
  }, [sid, preview]); // eslint-disable-line react-hooks/exhaustive-deps
}
