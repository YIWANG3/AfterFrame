// Whether the layers panel is open: as it was left, which is remembered (utils/prefs.js), read
// as the editor opens on a photo, as it stays mounted. Where the window is too narrow for it
// (a large UI scale) it shows collapsed, and its button opens it for this photo only; neither
// is remembered.

import { useCallback, useState } from "react";
import { oneOf, readPref, writePref } from "../../../utils/prefs";
import { layersInsetFor } from "../imageMath";

const PREF = "editor.layersPanel";
const wasLeft = () => readPref(PREF, "open", oneOf(["open", "collapsed"])) === "open";

/**
 * @param {string|null} owner  what tells this opening of a photo from the next, null while the
 *   editor is closed
 * @returns {object}
 *   isOpen: as it is remembered, whatever the window has room for
 *   insetOf(viewport): what the stage gives up to it there, none where it shows collapsed
 *   open(viewport), collapse(viewport): its buttons'
 *   set(isOpen): as if it was left so
 */
export function useLayersPanel(owner) {
  const [state, setState] = useState(() => ({ owner, isOpen: wasLeft(), isForced: false }));
  let now = state;
  if (now.owner !== owner) {
    now = { owner, isOpen: wasLeft(), isForced: false };
    setState(now);
  }
  const { isOpen, isForced } = now;
  const insetOf = useCallback((viewport) => layersInsetFor(viewport, { open: isOpen, forced: isForced }), [isOpen, isForced]);
  const hasRoom = (viewport) => layersInsetFor(viewport, { open: true }) > 0;

  function set(next) {
    setState({ owner, isOpen: next, isForced: false });
    writePref(PREF, next ? "open" : "collapsed");
  }
  function open(viewport) {
    if (!hasRoom(viewport)) setState({ ...now, isForced: true });
    else if (!isOpen) set(true);
  }
  function collapse(viewport) {
    // Opened for this photo only: back to how a narrow window shows it.
    if (isForced && !hasRoom(viewport)) setState({ ...now, isForced: false });
    else set(false);
  }

  return { isOpen, insetOf, open, collapse, set };
}
