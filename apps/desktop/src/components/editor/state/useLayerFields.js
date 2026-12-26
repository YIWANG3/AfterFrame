// The one layer Properties shows, in the numbers its panel shows, and what is written of a
// layer there and by the words typed on the canvas: always the document's own node of that id,
// or the template's element, as it is by then (doc/fieldCommands.js).

import { useMemo } from "react";
import { setLook, setWords } from "../doc/fieldCommands";
import { seenLeaves, shownNode } from "../doc/seenNodes";

/**
 * @param {object} edit
 *   doc: the edit's document as it is shown, laid out as `layout` has it
 *   editRef, contextOf, applyDoc, commandCoalesced, commitCurrent: useEditDocument's
 * @returns {{ shownOf, onPatchCoalesced, onWords }}
 *   shownOf(id): the node as a panel shows it, hidden or not (doc/seenNodes.js); null for what
 *     has no inspector
 *   onPatchCoalesced(id, patch, signature): the inspector's (text/LayerInspector.jsx)
 *   onWords(id, text): the canvas's (TextCanvas.jsx)
 */
export function useLayerFields({ doc, layout, editRef, contextOf, applyDoc, commandCoalesced, commitCurrent }) {
  // Read anew with `layout`, which is another where the same document is laid out otherwise: with
  // the photo's EXIF, a font or a logo that has come.
  const shownOf = useMemo(() => {
    const read = new Map();
    return (id) => {
      if (!read.has(id)) read.set(id, shownNode(doc, id, { ...contextOf(doc), layout }));
      return read.get(id);
    };
  }, [doc, layout, contextOf]);

  const isDrawn = (now, id) => seenLeaves(now, contextOf(now).layout).some((node) => node.id === id);

  return {
    shownOf,
    // A write of nothing is none of what is drawn: a run of edits goes on. Of what is hidden, or
    // is no layer by then, it ends the run of any other field.
    onPatchCoalesced(id, patch, signature) {
      commandCoalesced(signature, (now, head) => setLook(now, id, patch, { ctx: contextOf(now), head }), {
        ifChanged: isDrawn(editRef.current.doc, id),
      });
    },
    // One step, with a run of edits that waits. Of a text that was hidden or taken out while it
    // was typed in nothing is written.
    onWords(id, text) {
      applyDoc((now, { head }) => (isDrawn(now, id) ? setWords(now, id, text, { ctx: contextOf(now), head }) : now), { ifChanged: true });
      commitCurrent();
    },
  };
}
