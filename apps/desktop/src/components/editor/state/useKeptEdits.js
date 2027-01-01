// The edits of the photos that were open since the editor was. Another photo can be opened in it
// and the first one come back to: its edit goes on as it was left, with every step to undo, and
// none of it is in a file unless it was saved. They are kept until the editor closes.
//
// What is kept is what the edit is made of, not what is drawn of it: its history
// (useEditDocument's putAway), which previews of the photo its crop was on (useCarriedCrop), and
// whether its depth was cleared. The copy of a file that was written over, and what the file
// holds since, are of the photo's stay (useHeldOriginal), which is the same one when it is back.
// The pictures are read again. One that was only looked at is not kept: it opens as it is by then.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ORIGINAL } from "../doc/photoSources";

/**
 * @param {object} options
 *   owner: which opening, null with the editor closed (useHeldOriginal's); output: the row of
 *     its file
 *   isUnsaved(), putAway, takeOut: useEditDocument's
 *   partsRef: { current: { originPath, outputPath, original, carriedCrop, depth } }, set further
 *     down in the same render: the files useOpening.filesOf's, then useHeldOriginal's,
 *     useCarriedCrop's and useSceneDepth's
 * @returns {object}
 *   kept: of the photo that is open, as it was left: { doc, rendition }, its document and which
 *     picture of the photo itself its steps are on (undefined where that was never shown); null
 *     where it is opened as it is
 *   keeps(owner): whether there is one of that opening
 *   resume(previewSource): its edit goes on, on the photo's preview (null where another picture
 *     of it is shown)
 *   unsaved(): of those whose edit is in no file by now, [{ owner, output, isOpen }], the one
 *     that is open at the end
 *   usedElsewhere(): the files that the edits of the other photos are of, or are drawn from
 */
export function useKeptEdits({ owner, output, isUnsaved, putAway, takeOut, partsRef }) {
  const [all] = useState(() => new Map()); // owner → { edits, doc, rendition, sizes, isDepthCleared, output, originPath, outputPath }
  // What there is of the photo beside its history, as of its own last render (below).
  const leftRef = useRef(null);

  // Before another photo is painted, so that none of this one's edit is ever on it.
  useLayoutEffect(() => () => {
    if (owner === null) return;
    const { carriedCrop, original } = partsRef.current;
    const sizes = carriedCrop.end();
    const edits = putAway();
    if (edits && (edits.steps.length > 1 || edits.isUnsaved)) {
      all.set(owner, { ...leftRef.current, edits, doc: edits.live.doc, sizes, rendition: edits.knownSources()[ORIGINAL]?.rendition });
    }
    if (!all.has(owner)) original.forget(owner);
  }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const { originPath, outputPath, depth } = partsRef.current;
    leftRef.current = { output, originPath, outputPath, isDepthCleared: depth.cleared };
  });
  const isOpen = owner !== null;
  useEffect(() => () => all.clear(), [isOpen, all]);

  const kept = all.get(owner) ?? null;
  const others = () => (isOpen ? [...all].filter(([of]) => of !== owner).map(([of, one]) => ({ ...one, owner: of })) : []);
  return {
    kept,
    keeps: (of) => all.has(of),
    resume(previewSource) {
      const { carriedCrop, depth } = partsRef.current;
      takeOut(kept.edits);
      carriedCrop.resume(kept.sizes, previewSource);
      if (kept.isDepthCleared) depth.clear();
    },
    unsaved: () => [
      ...others().filter(({ edits }) => edits.isUnsaved).map((one) => ({ owner: one.owner, output: one.output, isOpen: false })),
      ...(isOpen && isUnsaved() ? [{ owner, output, isOpen: true }] : []),
    ],
    usedElsewhere: () => others().flatMap(({ edits, originPath, outputPath }) => [originPath, outputPath, ...edits.sourceFiles()]).filter(Boolean),
  };
}
