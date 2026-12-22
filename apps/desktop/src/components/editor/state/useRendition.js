// Which picture of the photo the editor decodes (workspace:rendition-info,
// electron/ipc/renditionInfo.js): a key that changes with its pixels, for what
// is worked out from them, and its upright size.

import api from "../../../api";
import { useEffect, useState } from "react";
import { d4Dims, d4FromExif } from "../../../../shared/editGeometry.mjs";

/** What workspace:rendition-info answered, as the renderer uses it:
 *  { renditionKey, s1 }, s1 null when it is not known. Of a picture it could
 *  not describe (the web build, a file that is gone) the path has to do. */
export function renditionOf(info, sourcePath) {
  if (!info?.renditionKey) return { renditionKey: `path:${sourcePath}`, s1: null };
  const { renditionKey, orientation, W0, H0 } = info;
  return { renditionKey, s1: W0 > 0 && H0 > 0 ? d4Dims(d4FromExif(orientation), W0, H0) : null };
}

async function askRendition(sourcePath) {
  const info = api.has("renditionInfo") ? await api.renditionInfo({ path: sourcePath }) : null;
  return renditionOf(info, sourcePath);
}

/** { renditionKey, s1 } of `sourcePath`, null until it is known, or with the
 *  editor closed. Asked again for each opening (`opening`: which one), one over
 *  another of the same photo too: the file may have changed since. */
export function useRendition({ open, opening, sourcePath }) {
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    if (!open || !sourcePath) return undefined;
    let active = true;
    askRendition(sourcePath)
      .catch(() => renditionOf(null, sourcePath))
      .then((rendition) => { if (active) setAnswer({ opening, sourcePath, rendition }); });
    return () => {
      active = false;
      setAnswer(null);
    };
  }, [open, opening, sourcePath]);

  // The answer is dropped a render after what it is of changes.
  return open && answer?.sourcePath === sourcePath && answer.opening === opening ? answer.rendition : null;
}
