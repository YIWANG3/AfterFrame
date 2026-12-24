// The stage while a picture of the photo is read again: one that was let go of, for an undo or
// a redo to it. It stays as it was drawn last until that is there with all it is seen with, to
// be looked at only: blank, it would flash for a picture that takes a few frames.

import { useEffect, useRef, useState } from "react";
import EditorLoading from "./EditorLoading";

// What is waited for is said once it takes a moment, not for a few frames.
const SAID_AFTER_MS = 200;

/**
 * @param {object} props
 *   held: whether such a picture is on its way
 *   over: where the photo is on the stage, { x, y, width, height }; label: what is said there
 *   children: the stage. While it is held what is given is not looked at
 */
export default function HeldStage({ held, over, label, children }) {
  // Given the same elements again, React leaves what is drawn of them as it is.
  const last = useRef({ stage: null, over: null });
  if (!held) last.current = { stage: children, over };
  return (
    <>
      {last.current.stage}
      {held && <Wait over={last.current.over} label={label} />}
    </>
  );
}

// Over the stage, whose layers and handles are of the edit that was, and under the panels.
function Wait({ over, label }) {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), SAID_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="absolute inset-0" style={{ zIndex: 19 }}>
      {isLong && <EditorLoading over={over} label={label} />}
    </div>
  );
}
