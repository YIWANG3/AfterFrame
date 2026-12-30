// The layers as the stage takes hold of them: which the pointer is over, which have a box
// there, which let it through, and what is chosen by a press or a double click on one.

import { useCallback, useMemo, useState } from "react";
import { isWash } from "../../../../shared/editDocument.mjs";
import { frameOf } from "../doc/frameCommands";
import { leavesOn, placeIn } from "../doc/nodeTree";
import { lockedIds } from "../layers/layerTree";
import { entered, press } from "../layers/picking";
import { hoveredOf, movedOf, stageSelectionOf } from "../layers/stageSelection";

/**
 * @param {object} options
 *   doc, layout: the document there is, and how it is laid out
 *   shownNodes: all that is shown over the photo (render/drawables.outputNodes)
 *   selectedIds, setSelectedIds: useLayerSelection's
 * @returns {object}
 *   hover: what the pointer is over, { id, onStage }, or null; setHover; hoverRow(id, isOver) of
 *     a row, hoverOnStage(id, isOver) of a layer on the canvas; hovered(): what TextCanvas
 *     outlines for it
 *   attachedIds: the layers on the photo; lockedLayerIds: those the pointer goes through
 *   stageSelection: what of the selected is on the canvas (layers/stageSelection.js)
 *   pressOnStage(id, how), openOnStage(id), pinnedSide(id): TextCanvas's
 */
export function useStageSelection({ doc, layout, shownNodes, selectedIds, setSelectedIds }) {
  // What the pointer is over, a layer on the canvas (`onStage`) or a row: outlined on the canvas.
  const [hover, setHover] = useState(null);
  const hoverRow = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: false } : now?.id === id ? null : now)), []);
  const hoverOnStage = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: true } : now?.id === id ? null : now)), []);

  // What of the layers is attached to the photo, by id: the rest is on the artboard
  // around it, where no depth goes over it.
  const attachedIds = useMemo(() => new Set(leavesOn(doc, "photo").map(({ id }) => id)), [doc]);
  // What the canvas lets the pointer through: what is locked, and a locked template's elements.
  const lockedLayerIds = useMemo(() => lockedIds(doc, layout), [doc, layout]);
  // The layers that have a box on the canvas: a wash has none.
  const boxedIds = useMemo(() => new Set(shownNodes.filter((node) => !isWash(node)).map(({ id }) => id)), [shownNodes]);
  const stageSelection = useMemo(() => stageSelectionOf(doc, selectedIds, boxedIds), [doc, selectedIds, boxedIds]);

  // A layer pressed on the canvas, and double-clicked: what is chosen then (TextCanvas).
  function pressOnStage(id, how) {
    const { next, drags, released } = press(doc, selectedIds, id, how);
    setSelectedIds(next);
    return { drags, released, moved: movedOf(doc, next, boxedIds) };
  }
  function openOnStage(id) {
    const { select, edit: isTyped } = entered(doc, selectedIds, id);
    if (select) setSelectedIds(select);
    return isTyped;
  }
  // The edge a layer on the artboard is pinned to across, as laid out: what its box grows
  // from as it is edited (TextCanvas). Null for one on the photo.
  function pinnedSide(id) {
    const frame = frameOf(doc);
    const node = (frame && layout.resolved?.[frame.id]?.find((part) => part.id === id)) ?? placeIn(doc, id)?.node;
    return node?.place?.h?.edge ?? null;
  }

  return {
    hover, setHover, hoverRow, hoverOnStage, hovered: () => hoveredOf(doc, selectedIds, hover, boxedIds),
    attachedIds, lockedLayerIds, stageSelection, pressOnStage, openOnStage, pinnedSide,
  };
}
