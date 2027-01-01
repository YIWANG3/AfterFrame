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
import api from "../../../api";
import { ORIGINAL, sourceIdOf } from "../doc/photoSources";

/**
 * @param {object} options
 *   owner: which opening, null with the editor closed (useHeldOriginal's); output: the row of
 *     its file
 *   isUnsaved(), putAway, takeOut: useEditDocument's
 *   partsRef: { current: { originPath, outputPath, sourcePath, versionPaths, isNeutral, original,
 *     carriedCrop, depth } }, set further down in the same render: the files useOpening.filesOf's,
 *     the one the photo is drawn from and where the library has those that were made of it; whether
 *     a RAW is, or is about to be, on the LUTs' render of it (useLutSource); useHeldOriginal's,
 *     useCarriedCrop's and useSceneDepth's
 * @returns {object}
 *   kept: of the photo that is open, as it was left: { doc, isNeutral }; null where it is opened
 *     as it is
 *   keeps(owner): whether there is one of that opening
 *   resume(previewSource): its edit goes on, on the photo's preview (null where another picture
 *     of it is shown)
 *   whyNot(owner, path): Promise of why that edit can't go on, "missing" or "changed": the file it
 *     is drawn from is not there, or is another by now, or one that a step of it was
 *     made on is. Else null. `path`: where the photo is
 *   unsaved(): of those whose edit is in no file by now, [{ owner, output, isOpen }], the one
 *     that is open at the end
 *   usedElsewhere(): the files that the edits of the other photos are of, or are drawn from
 *   copiesElsewhere(): the files of the last copy that was saved of each, { path, forget() }
 */
export function useKeptEdits({ owner, output, isUnsaved, putAway, takeOut, partsRef }) {
  const [all] = useState(() => new Map()); // owner → { edits, doc, sizes, and what leftRef has }
  // What there is of the photo beside its history, as of its own last render (below).
  const leftRef = useRef(null);

  // Before another photo is painted, so that none of this one's edit is ever on it.
  useLayoutEffect(() => () => {
    if (owner === null) return;
    const { carriedCrop, original } = partsRef.current;
    const sizes = carriedCrop.end();
    const edits = putAway();
    // The depth that was cleared is no step, and would be made again.
    if (edits && (edits.steps.length > 1 || edits.isUnsaved || leftRef.current.isDepthCleared)) {
      all.set(owner, { ...leftRef.current, edits, doc: edits.live.doc, sizes });
    }
    if (!all.has(owner)) original.forget(owner);
  }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const { originPath, outputPath, sourcePath, versionPaths, isNeutral, depth, original } = partsRef.current;
    leftRef.current = {
      output, originPath, outputPath, sourcePath, versionPaths, isNeutral, isDepthCleared: depth.cleared,
      isCopied: originPath === outputPath && !!original.copyNow(),
    };
  });
  const isOpen = owner !== null;
  useEffect(() => () => all.clear(), [isOpen, all]);

  const kept = all.get(owner) ?? null;
  const others = () => (isOpen ? [...all].filter(([of]) => of !== owner).map(([of, one]) => ({ ...one, owner: of })) : []);
  // Until it goes on, the history there is has none of it.
  const isOpenUnsaved = () => (kept ? kept.edits.isUnsaved : isUnsaved());
  return {
    kept,
    keeps: (of) => all.has(of),
    resume(previewSource) {
      const { carriedCrop, depth } = partsRef.current;
      takeOut(kept.edits);
      carriedCrop.resume(kept.sizes, previewSource);
      if (kept.isDepthCleared) depth.clear();
    },
    async whyNot(of, path) {
      const { edits, doc, sourcePath, isCopied } = all.get(of) ?? {};
      if (!edits || !api.has("fileVersion")) return null;
      const whyNotOn = async (sid, file) => {
        const known = edits.knownSources()[sid]?.version;
        // A photo that was written over here is read from the copy.
        if (!known || !file || (isCopied && sid === ORIGINAL)) return null;
        const version = await api.fileVersion(file).catch(() => known);
        if (!version) return "missing";
        return version === known ? null : "changed";
      };
      const sid = sourceIdOf(doc);
      const why = await whyNotOn(sid, sid === ORIGINAL ? path : sourcePath);
      if (why) return why;
      // An undo or a redo goes to another picture of it, and would be put on the one that is there
      // now. Where there is none that is said then.
      const others = new Map(edits.steps.map((step) => [sourceIdOf(step.doc), step.doc]));
      others.delete(sid);
      for (const [other, { sources }] of others) {
        if (await whyNotOn(other, other === ORIGINAL ? path : sources[other]?.path) === "changed") return "changed";
      }
      return null;
    },
    unsaved: () => [
      ...others().filter(({ edits }) => edits.isUnsaved).map((one) => ({ owner: one.owner, output: one.output, isOpen: false })),
      ...(isOpen && isOpenUnsaved() ? [{ owner, output, isOpen: true }] : []),
    ],
    usedElsewhere: () => others()
      .flatMap(({ edits, originPath, outputPath, versionPaths }) => [originPath, outputPath, ...versionPaths, ...edits.sourceFiles()]).filter(Boolean),
    copiesElsewhere: () => others().flatMap(({ edits }) => edits.copyPaths.map((path) => ({ path, forget: edits.forgetCopy }))),
  };
}
