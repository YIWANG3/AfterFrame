// The one box about several layers, or about a group, by which all of it is scaled and turned.
// It looks as a layer's own handles do, but for those at its sides: it keeps its shape. Only its
// handles take the pointer: what is in it is pressed, and what is under it, as if it were not there.

import SelectionHandles from "./SelectionHandles";

const CORNERS = [["nw", "0%", "0%", "nwse"], ["ne", "100%", "0%", "nesw"], ["sw", "0%", "100%", "nesw"], ["se", "100%", "100%", "nwse"]];

/**
 * @param {object} props
 *   box: where it is on the stage, { x, y, width, height } px
 *   turn: the angle it is turned to, about its middle, while it is
 *   onHandle(e, name): a handle was pressed, "nw", "ne", "sw", "se" or "rotate"
 */
export default function SelectionBox({ box, turn = 0, onHandle }) {
  return (
    <div
      data-selection-box="true"
      style={{
        // Over every layer, whose boxes are one over another at 1, and the snap lines.
        position: "absolute", zIndex: 3, left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
        transform: turn ? `rotate(${turn}deg)` : undefined, pointerEvents: "none",
      }}
    >
      <SelectionHandles places={CORNERS} attribute="data-selection-box-handle" onHandle={onHandle} />
    </div>
  );
}
