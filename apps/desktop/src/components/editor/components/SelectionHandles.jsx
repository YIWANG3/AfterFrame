// Shared selection chrome for on-canvas editing: a dashed bounding box, the handles on it,
// and a rotate handle. Presentational only: the parent wires onHandle to its own drag math.
// A layer's own have 8 (all of them do the same: it grows about its middle); the one box
// about several layers has its corners (SelectionBox).

const HANDLE_SIZE = 7;
const ROT_HANDLE_DIST = 28;
const ROT_HANDLE_RADIUS = 5;
const ACCENT = "rgb(210, 160, 90)";
// The box is on the very edges of what is selected, and never so small that its handles are all there is of it.
const LEAST = 16;
const START = `min(0px, calc((100% - ${LEAST}px) / 2))`;
const END = `max(100%, calc((100% + ${LEAST}px) / 2))`;

// [name, x, y, cursor]
const ALL_ROUND = [
  ["resize", "0%", "0%", "nwse"], ["resize", "50%", "0%", "ns"], ["resize", "100%", "0%", "nesw"],
  ["resize", "0%", "50%", "ew"], ["resize", "100%", "50%", "ew"],
  ["resize", "0%", "100%", "nesw"], ["resize", "50%", "100%", "ns"], ["resize", "100%", "100%", "nwse"],
];

const mapPos = (pct) => ({ "0%": START, "100%": END }[pct] ?? pct);
const handleStyle = (x, y, cursor) => ({
  position: "absolute",
  left: `calc(${mapPos(x)} - ${HANDLE_SIZE / 2}px)`,
  top: `calc(${mapPos(y)} - ${HANDLE_SIZE / 2}px)`,
  width: HANDLE_SIZE,
  height: HANDLE_SIZE,
  backgroundColor: ACCENT,
  border: "1.5px solid #fff",
  cursor: `${cursor}-resize`,
  zIndex: 3,
  pointerEvents: "auto",
});

/** A line's: one at each end of it, "start" and "end", by which it is as long and lies as it does. */
export function EndHandles({ onHandle, attribute = "data-selection-handle" }) {
  return ["start", "end"].map((name) => (
    <div
      key={name}
      {...{ [attribute]: name }}
      style={{ ...handleStyle("50%", "50%", "move"), cursor: "crosshair", borderRadius: "50%", left: `calc(${name === "end" ? "100%" : "0%"} - ${HANDLE_SIZE / 2}px)` }}
      onPointerDown={(e) => onHandle(e, name)}
    />
  ));
}

/** `onHandle(e, name)`: one was pressed, one of `places` or "rotate". `attribute`: what each
 *  says its name by. */
export default function SelectionHandles({ onHandle, places = ALL_ROUND, attribute = "data-selection-handle" }) {
  return (
    <>
      <div style={{ position: "absolute", inset: START, border: `1.5px dashed ${ACCENT}`, pointerEvents: "none" }} />
      {places.map(([name, x, y, cursor]) => (
        <div key={`${x} ${y}`} {...{ [attribute]: name }} style={handleStyle(x, y, cursor)} onPointerDown={(e) => onHandle(e, name)} />
      ))}
      <div style={{ position: "absolute", left: "50%", top: START, width: 1.5, height: ROT_HANDLE_DIST, backgroundColor: ACCENT, opacity: 0.5, transform: "translate(-50%, -100%)", pointerEvents: "none" }} />
      <div
        {...{ [attribute]: "rotate" }}
        style={{ position: "absolute", left: "50%", top: `calc(${START} - ${ROT_HANDLE_DIST}px)`, width: ROT_HANDLE_RADIUS * 2, height: ROT_HANDLE_RADIUS * 2, borderRadius: "50%", backgroundColor: ACCENT, border: "1.5px solid #fff", transform: "translate(-50%, -50%)", cursor: "grab", pointerEvents: "auto" }}
        onPointerDown={(e) => onHandle(e, "rotate")}
      />
    </>
  );
}
