// What the editor does to the template's instance, of its elements (docs/edit-document.md 3.9,
// 7.4 and U2): what of them is changed and deleted, for the artboard's panel; one shown in an
// inspector, whether it can be restored and detached; and those commands, each one step. A
// detached one is a node of the user's own, and selected; so is everything of the template at
// once (detachAll).

import { useMemo } from "react";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { layOutColoured } from "../doc/boardLayout";
import { isTaken } from "../doc/commands";
import {
  componentOf, deletedElementsOf, detachableOf, detachedIn, detachElement, detachFrame, frameOf, restoreAll, restoreElement, restoreFields,
  whyFrameStays,
} from "../doc/frameCommands";
import { kindOf } from "../doc/layerCommands";
import { resolveArtboard } from "../doc/layout";
import { changedFieldsOf, changedGroupsOf, changesOf, isChanged } from "../doc/overrides";
import { elementKeys } from "../doc/resolveInstance";
import { templateName } from "../layers/layerLabels";
import { newGroupId } from "../textState";

const ELEMENT = `${FRAME_ID}/`;

/** The key of an element's id: "frame/model" → "model". */
export const keyOfElement = (id) => id.slice(ELEMENT.length);

/** The id a detached element is given: one of its own, after its key. `taken`: a Set of others
 *  it cannot have. */
export function detachedIdOf(doc, key, taken = null) {
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? `detached-${key}` : `detached-${key}-${n}`;
    if (!isTaken(doc, id) && !taken?.has(id)) return id;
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
 * @returns {{ changed, removed, elementOf, restore, restoreField, restoreAll, detach, detachAll }}
 *   changed: how many of the elements shown are changed; removed: those deleted, as
 *     deletedElementsOf has them
 *   elementOf(id): of a template's element, { restorable, changed: the groups of its fields
 *     that are (overrides.changedGroupsOf), detach: detachableOf's }; else null
 *   restore(key), restoreField(key, group), restoreAll(), detach(key): one step each; detach
 *     says whether it was done
 *   detachAll(): the whole template, once what is made of it can be drawn whole
 *     (useLayoutEnv.prepare, which waits for a logo in the colour it is given then): null
 *     where it cannot be detached (whyFrameStays), else
 *     made(doc): the document that would be, to be asked what it needs
 *     command(env): the step, laid out with prepare's `env`, and what it made selected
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
    return {
      restorable: isChanged(frame, key) || frame.hidden.includes(key), changed: changedGroupsOf(frame, key), detach: detachableOf(doc, layout, key),
    };
  }

  // A command of the instance's, while there is one.
  function framed(make) {
    if (!frameOf(editRef.current.doc)) return;
    changeFrame(() => command(make));
  }

  function detach(key) {
    const now = editRef.current.doc;
    const env = envRef.current;
    const seen = env && layOutColoured(now, env);
    if (!seen || !detachableOf(now, seen, key).ok) return false;
    const id = detachedIdOf(now, key);
    framed((live) => {
      const at = live === now ? seen : layOutColoured(live, env);
      return detachableOf(live, at, key).ok && !isTaken(live, id) ? detachElement(live, key, { env, seen: at, id, blobs }) : live;
    });
    setSelectedIds(new Set([id]));
    return true;
  }

  function detachAll() {
    const now = editRef.current.doc;
    const env = envRef.current;
    if (!env || whyFrameStays(now, resolveArtboard(now, env))) return null;
    // One group, however often it is made.
    const groupId = newGroupId();
    const detached = (live, laidWith) => detachFrame(live, {
      env: laidWith, seen: layOutColoured(live, laidWith), blobs, groupId,
      idOf: (key, taken) => detachedIdOf(live, key, taken), name: templateName(componentOf(live), t),
    });
    return {
      made: (live) => detached(live, envRef.current ?? env),
      command(laidWith) {
        const before = editRef.current.doc;
        command((live) => detached(live, laidWith));
        const after = editRef.current.doc;
        if (after !== before) setSelectedIds(new Set(detachedIn(before, after)));
      },
    };
  }

  return {
    changed,
    removed,
    elementOf,
    restore: (key) => framed((live) => restoreElement(live, key)),
    restoreField: (key, group) => framed((live) => restoreFields(live, key, changedFieldsOf(frameOf(live), key, group))),
    restoreAll: () => framed(restoreAll),
    detach,
    detachAll,
  };
}
