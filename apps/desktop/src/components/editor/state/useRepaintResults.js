// What becomes of the repaints the AI Repaint panel asks for and lists.
//
// One asked for there is what the photo is drawn from once it is done. Where the edit was made
// into a new file meanwhile, that is what it goes on as: the repaint has none of it. Then the
// edit stays as it is, it is said that the repaint is ready, and it can be used from there or
// from the panel, which has it from the library.

import { useRef } from "react";
import { sourceRowsOf, takeSource } from "../doc/photoSources";

// How many times a photo was made into a new file it goes on as.
const flattensOf = (doc) => sourceRowsOf(doc).filter(({ via }) => via === "flatten").length;

// The document with the photo drawn from a repaint, by the job that made it (usePhotoSources,
// `make`).
const withRepaint = (job) => (doc, made) => takeSource(doc, { ...made, via: "repaint", job });

/**
 * @param {object} o
 *   photoSources: usePhotoSources's; editRef: useEditDocument's; original: useHeldOriginal's
 *   onStarted({ jobId }): told of each that is asked for; onSaved(path): of each file that came
 * @returns {object} for the panel
 *   pickVersion({ sid } | { jobId, assetId, path, at }) → Promise: its list is pressed on one of
 *     the edit's pictures, or on a repaint of the photo that only the library has
 *   repaintStarted({ jobId }); takeRepaint({ jobId, assetId, path }) → Promise: one was asked for,
 *     and is done
 */
export function useRepaintResults({ photoSources, editRef, original, onStarted, onSaved, pushToast, t }) {
  const flattenedRef = useRef(new Map()); // jobId → how many times it had been as that was asked for

  const pickVersion = ({ sid, jobId, assetId, path, at }) => photoSources.use(sid ?? { path, assetId, at, make: withRepaint(jobId) });

  function repaintStarted({ jobId }) {
    flattenedRef.current.set(jobId, flattensOf(editRef.current.doc));
    onStarted({ jobId });
  }

  async function takeRepaint({ jobId, assetId, path }) {
    onSaved?.(path);
    const { stay } = original;
    const repaint = { path, assetId, at: new Date().toISOString(), make: withRepaint(jobId) };
    const before = flattenedRef.current.get(jobId);
    const became = await photoSources.take({
      ...repaint, make: (doc, made) => (flattensOf(doc) > before ? doc : repaint.make(doc, made)),
    });
    if (became !== "offered") return;
    pushToast?.({
      title: t("overlay.version.repaintReady"),
      message: t("overlay.version.repaintReadyMsg"),
      ttl: 20_000,
      actions: [{
        label: t("overlay.version.useRepaint"),
        primary: true,
        onClick: () => {
          if (original.isOpen(stay)) void photoSources.use(repaint);
        },
      }],
    });
  }

  return { pickVersion, repaintStarted, takeRepaint };
}
