// What the editor does to the template's instance, of its elements (docs/edit-document.md 3.9,
// 7.4 and U2): what of them is changed and deleted, for the Frame panel's row; one shown in an
// inspector, whether it can be restored and detached; and those commands, each one step. A
// detached one is a node of the user's own, and selected.

import { useMemo } from "react";
import { isTaken } from "../doc/commands";
import {
  componentOf, deletedElementsOf, detachableOf, detachElement, frameOf, restoreAll, restoreElement,
} from "../doc/frameCommands";
import { kindOf } from "../doc/layerCommands";
import { resolveArtboard } from "../doc/layout";
import { FRAME_ID } from "../doc/legacy";
import { changesOf, isChanged } from "../doc/overrides";
import { elementKeys } from "../doc/resolveInstance";

const ELEMENT = `${FRAME_ID}/`;

/** The key of an element's id: "frame/model" → "model". */
export const keyOfElement = (id) => id.slice(ELEMENT.length);

/** The id a detached element is given: one of its own, after its key. */
export function detachedIdOf(doc, key) {
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? `detached-${key}` : `detached-${key}-${n}`;
    if (!isTaken(doc, id)) return id;
  }
}

/**
 * @param {object} options
 *   doc, layout: the edit's document and its layout, with the app's colours (useEditDocument)
 *   editRef: the edit as it is now, for what a click does
 *   envRef: what the artboard is laid out with (useLayoutEnv's env), null till it is known
 *   blobs: the edit's pixels (doc/blobStore.js), for a logo of the user's detached
 *   command(make): a step of the document's (useEditDocument.command)
 *   changeFrame(run): runs a command of the frame's, the view fitted where the output has
 *     another shape (EditorOverlay)
 *   setSelectedIds, t: the editor's
 * @returns {{ changed, removed, elementOf, restore, restoreAll, detach }}
 *   changed: how many of the elements shown are changed; removed: those deleted, as
 *     deletedElementsOf has them
 *   elementOf(id): of a template's element, { restorable, detach: detachableOf's }; else null
 *   restore(key), restoreAll(), detach(key): one step each; detach says whether it was done
 */
export function useInstanceEdits({ doc, layout, editRef, envRef, blobs, command, changeFrame, setSelectedIds, t }) {
  const frame = frameOf(doc);
  const { changed, removed } = useMemo(() => {
    if (!frame) return { changed: 0, removed: [] };
    const keys = elementKeys(componentOf(doc, frame));
    // Called as their rows were, by the words they have on this photo.
    return { changed: changesOf(frame, keys).changed.length, removed: deletedElementsOf(doc, { layout, env: envRef.current ?? {}, t }) };
  }, [doc, frame, layout, envRef, t]);

  function elementOf(id) {
    if (!frame || kindOf(doc, id) !== "element") return null;
    const key = keyOfElement(id);
    return { restorable: isChanged(frame, key) || frame.hidden.includes(key), detach: detachableOf(doc, layout, key) };
  }

  // A command of the instance's, while there is one.
  function framed(make) {
    if (!frameOf(editRef.current.doc)) return;
    changeFrame(() => command(make));
  }

  function detach(key) {
    const now = editRef.current.doc;
    const env = envRef.current;
    // Laid out without the colours the app gives it on this background: the node starts
    // from the template's own.
    const laidOut = env && resolveArtboard(now, env);
    if (!laidOut || !detachableOf(now, laidOut, key).ok) return false;
    const id = detachedIdOf(now, key);
    framed((live) => {
      const at = live === now ? laidOut : resolveArtboard(live, env);
      return detachableOf(live, at, key).ok && !isTaken(live, id) ? detachElement(live, key, { layout: at, id, blobs }) : live;
    });
    setSelectedIds(new Set([id]));
    return true;
  }

  return {
    changed,
    removed,
    elementOf,
    restore: (key) => framed((live) => restoreElement(live, key)),
    restoreAll: () => framed(restoreAll),
    detach,
  };
}
