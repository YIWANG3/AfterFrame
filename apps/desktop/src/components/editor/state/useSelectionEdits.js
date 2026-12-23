// What the panels do to what is selected as one thing, a group or two and more, in Text, Frame
// and Properties alike (inspect/SelectionSection.jsx): line them up by their edges, and make
// them all as opaque. Each is a step of the document's; what else a layer has is its own
// inspector's.

import { useMemo } from "react";
import { affine } from "../../../../shared/editGeometry.mjs";
import { frameOf } from "../doc/frameCommands";
import { kindOf, setOpacity } from "../doc/layerCommands";
import { placeIn, topmost } from "../doc/nodeTree";
import { perLeaf, startGesture, transformed } from "../doc/transformNodes";

/**
 * Those of these that can be lined up, each with the upright box around it in shares of the
 * artboard: [{ id, box }]. A group is one, as large as what is seen in it, or as all of it
 * where none is. The photo, the artboard, a template's instance and a wash have no place of
 * their own to be moved from.
 * @param {object} ctx  the history's (editHistory.contextOf), of `doc`
 */
export function boxesOf(doc, ids, ctx) {
  const { units, items } = startGesture(doc, ids, ctx);
  const { size } = ctx.layout;
  return units.map(({ id }, i) => {
    const all = items.filter(({ unit }) => unit === i);
    const shown = all.filter(({ isShown }) => isShown);
    const { x, y, w, h } = affine.bbox((shown.length ? shown : all).flatMap(({ quad }) => quad));
    return { id, box: { x: x / size.w, y: y / size.h, w: w / size.w, h: h / size.h } };
  });
}

/**
 * How opaque each of these is that can be made more or less so, in percent: [{ id, opacity }].
 * A layer, a wash and a group by their own; an element of the template by what it is seen
 * with, which its template can give it by the photo.
 * @param {object} layout  resolveArtboard's, of `doc`
 */
export function opacitiesOf(doc, ids, layout) {
  const elements = layout.resolved[frameOf(doc)?.id] ?? [];
  return topmost(doc, ids).flatMap((id) => {
    const kind = kindOf(doc, id);
    if (kind === "element") {
      const part = elements.find((element) => element.id === id);
      return part ? [{ id, opacity: part.opacity ?? 100 }] : [];
    }
    return ["attached", "placed", "group"].includes(kind) ? [{ id, opacity: placeIn(doc, id).node.opacity ?? 100 }] : [];
  });
}

/**
 * @param {object} edit
 *   doc: the edit's document as it is shown, laid out as `layout` has it; ids: what is selected
 *   editRef, contextOf, crossings, command, commandCoalesced, flushLayerCommit: useEditDocument's
 * @returns {{ align, opacity }}  SelectionSection's: `align` where two and more can be lined up,
 *   `opacity` where two and more have one, or one group is selected; else null
 */
export function useSelectionEdits({ doc, layout, ids, editRef, contextOf, crossings, command, commandCoalesced, flushLayerCommit }) {
  // Read anew with `layout`, which is another where the same document is laid out otherwise.
  const { items, opacities } = useMemo(() => {
    const chosen = [...ids];
    const isGroup = chosen.length === 1 && kindOf(doc, chosen[0]) === "group";
    if (chosen.length < 2 && !isGroup) return { items: [], opacities: [] };
    const of = opacitiesOf(doc, chosen, layout);
    return { items: isGroup ? [] : boxesOf(doc, chosen, contextOf(doc)), opacities: isGroup || of.length > 1 ? of : [] };
  }, [doc, layout, ids, contextOf]);

  // As a drag of them all would take them there, each its own way; one off the photo into a
  // margin is the artboard's from then on.
  function onAlign(moves) {
    if (!Object.keys(moves).length) return;
    const before = editRef.current.doc;
    command((now) => transformed(now, startGesture(now, items.map(({ id }) => id), contextOf(now)), perLeaf(now, moves), { judges: "panel" }));
    crossings.note(before, editRef.current.doc, { dragged: true });
  }

  // Those that are that opaque already are left as they are: an element is changed by it, and
  // its row says so, though it looks as it did.
  function onOpacity(value) {
    const all = opacities.map(({ id }) => id);
    commandCoalesced(`${all.join()}|opacity`, (now) => (
      setOpacity(now, opacitiesOf(now, all, contextOf(now).layout).filter(({ opacity }) => opacity !== value).map(({ id }) => id), value)
    ));
  }

  const isOne = opacities.every(({ opacity }) => opacity === opacities[0].opacity);
  return {
    align: items.length > 1 ? { items, onAlign } : null,
    opacity: opacities.length ? { value: isOne ? opacities[0].opacity : null, onChange: onOpacity, onCommit: flushLayerCommit } : null,
  };
}
