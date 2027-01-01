// The pictures of the photo that is open (photoPictures.js), and the one of them that is on
// the stage.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onGraphicsBack } from "../../../graphicsLoss";
import { NotWanted } from "./loadPicture";
import { createPhotoPictures } from "./photoPictures";

/**
 * @param {object} options
 *   stay: this opening of the editor (useHeldOriginal's). Each has pictures of its own, also
 *     one of the photo that was open just before: a file may have been written over since
 *   describes: whether it is asked what the main process says of the files
 *   onLetGo(preview): one was let go of
 *   copyOf(path): loadPicture's
 * @returns photoPictures.js's { hold, heldOf, stateOf, dressed, using, trim }, of this opening
 */
export function usePhotoPictures({ stay, describes, onLetGo, copyOf = () => null }) {
  const latest = useRef(null);
  latest.current = { onLetGo, copyOf };
  const make = () => ({
    stay,
    pictures: createPhotoPictures({
      describes, onLetGo: (preview) => latest.current.onLetGo(preview), copyOf: (path) => latest.current.copyOf(path),
    }),
  });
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
  useLayoutEffect(() => onGraphicsBack(() => pictures.drawAgain()), [pictures]);
  return pictures;
}

const NOTHING = { sourceImage: null, previewSource: null, loadError: null, rendition: null };

// The stage says it in the app's words.
const logged = (error) => {
  if (!(error instanceof NotWanted)) console.warn("[editor] a picture could not be read:", error?.message || error);
};

/**
 * The picture on the stage: the one of `path`, in the very render that is asked for where it is
 * held, else once it is read. One that takes the place of another is "loading" until all it is
 * seen with is made too, so that no frame has it without: only the first time, and what can't be
 * made it goes without.
 * @param {object} options
 *   pictures: usePhotoPictures's; open: whether the editor is
 *   path: its file, null while there is none
 *   waiting: that file is still being made (a RAW's HD preview): it is loading, not missing. No
 *     file and nothing being made (a RAW whose HD failed and that has no thumbnail either) is
 *     an error, not a load that never ends
 *   doc, dress(picture): until all that this document needs of a picture is made (photoLook.js);
 *     `dress` null where the one of `path` takes no other's place: a photo that is opened
 *   needed, known(): of the others, the files that stay held whatever there is, and all those
 *     the edit can come back to (photoPictures.js, trim)
 *   decodeErrorLabel, missingFileLabel, missingSourceLabel: the words for the errors: a file that
 *     can't be read as a picture, one that is not there, and none
 * @returns {object}
 *   sourceImage, previewSource: `image` and `preview`; loadState: "loading", "ready" or
 *   "error"; loadError; rendition, known before the picture is or after it;
 *   sourceImageRef: the picture as of the latest render, for pointer and save code
 */
export function useShownPicture({
  pictures, open, path, waiting, doc, dress, needed, known, decodeErrorLabel, missingFileLabel, missingSourceLabel,
}) {
  useEffect(() => {
    if (open && path) pictures.hold(path).catch(logged); // what became of it is read below
  }, [pictures, open, path]);
  const dressRef = useRef(null);
  dressRef.current = dress;
  const takesPlace = !!dress;
  // For the document there is by then: a change of it begins this anew.
  useEffect(() => {
    if (!open || !path || pictures.stateOf(path)?.isDressed) return undefined;
    if (!takesPlace) {
      pictures.dressed(path);
      return undefined;
    }
    let isWanted = true;
    const done = () => { if (isWanted) pictures.dressed(path); };
    pictures.using(path, pictures.hold(path).then((picture) => isWanted && dressRef.current(picture))).then(done, done);
    return () => { isWanted = false; };
  }, [pictures, open, path, doc, takesPlace]);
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
    const { status, picture, error, rendition, isDressed } = pictures.stateOf(path) ?? { status: "loading", rendition: null };
    if (status === "failed") return { ...NOTHING, rendition, loadState: "error", loadError: error?.isGone ? missingFileLabel : decodeErrorLabel };
    if (status === "loading" || (dress && !isDressed)) return { ...NOTHING, rendition, loadState: "loading" };
    return { ...NOTHING, rendition, loadState: "ready", sourceImage: picture.image, previewSource: picture.preview };
  }
}
