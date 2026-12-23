// The pictures of the photo that is open (photoPictures.js), and the one of them that is on
// the stage.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPhotoPictures } from "./photoPictures";

/**
 * @param {object} options
 *   stay: this opening of the editor (useHeldOriginal's). Each has pictures of its own, also
 *     one of the photo that was open just before: a file may have been written over since
 *   describes: whether it is asked what the main process says of the files
 *   onLetGo(preview): one was let go of
 * @returns photoPictures.js's { hold, heldOf, stateOf, using, trim }, of this opening
 */
export function usePhotoPictures({ stay, describes, onLetGo }) {
  const latest = useRef(onLetGo);
  latest.current = onLetGo;
  const make = () => ({ stay, pictures: createPhotoPictures({ describes, onLetGo: (preview) => latest.current?.(preview) }) });
  const [last, setLast] = useState(make);
  let now = last;
  if (last.stay !== stay) {
    now = make();
    setLast(now);
  }
  const { pictures } = now;
  const [, setTold] = useState(0);
  useLayoutEffect(() => pictures.subscribe(() => setTold((n) => n + 1)), [pictures]);
  useEffect(() => () => pictures.clear(), [pictures]);
  return pictures;
}

const NOTHING = { sourceImage: null, previewSource: null, loadError: null, rendition: null, version: null };

/**
 * The picture on the stage: the one of `path`, in the very render that is asked for where it is
 * held, else once it is read.
 * @param {object} options
 *   pictures: usePhotoPictures's; open: whether the editor is
 *   path: its file, null while there is none
 *   waiting: that file is still being made (a RAW's HD preview): it is loading, not missing. No
 *     file and nothing being made (a RAW whose HD failed and that has no thumbnail either) is
 *     an error, not a load that never ends
 *   needed, known(): of the others, the files that stay held whatever there is, and all those
 *     the edit can come back to (photoPictures.js, trim)
 *   decodeErrorLabel, missingSourceLabel: the words for the two errors
 * @returns {object}
 *   sourceImage, previewSource: `image` and `preview`; loadState: "loading", "ready" or
 *   "error"; loadError; rendition, known before the picture is or after it;
 *   sourceImageRef: the picture as of the latest render, for pointer and save code
 */
export function useShownPicture({
  pictures, open, path, waiting = false, needed = [], known = () => [],
  decodeErrorLabel = "Failed to load image", missingSourceLabel = "No preview is available to edit.",
}) {
  useEffect(() => {
    if (open && path) pictures.hold(path).catch(() => {}); // what became of it is read below
  }, [pictures, open, path]);
  // After every commit, and never before one: what is let go of is in no frame by then.
  useEffect(() => {
    if (open) pictures.trim({ needed: [...needed, path].filter(Boolean), known: known() });
  });

  const shown = shownOf();
  const sourceImageRef = useRef(null);
  sourceImageRef.current = shown.sourceImage;
  return { ...shown, sourceImageRef };

  function shownOf() {
    if (!open || (!path && waiting)) return { ...NOTHING, loadState: "loading" };
    if (!path) return { ...NOTHING, loadState: "error", loadError: missingSourceLabel };
    const { status = "loading", picture = null, error = null, rendition = null } = pictures.stateOf(path) ?? {};
    if (status === "failed") return { ...NOTHING, rendition, loadState: "error", loadError: error instanceof Error ? error.message : decodeErrorLabel };
    return { ...NOTHING, rendition, loadState: status, ...(picture && { sourceImage: picture.image, previewSource: picture.preview, version: picture.version }) };
  }
}
