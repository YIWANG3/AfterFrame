// The eight resize handles a rectangle on the stage wears (the crop box, the
// split region): where each sits, what cursor it shows, and the white L /
// bar drawn inside it, with a dark hairline that keeps it seen on a white frame.

export const HANDLE_LENGTH = 24;
const HANDLE_THICKNESS = 3;
const HAIRLINE = "0 0 0 1px rgba(0,0,0,0.35)";
const CORNER = `M0 0H${HANDLE_LENGTH}V${HANDLE_THICKNESS}H${HANDLE_THICKNESS}V${HANDLE_LENGTH}H0Z`;

export const HANDLE_SPECS = [
  { key: "nw", type: "corner", style: { left: -1, top: -1 }, cursor: "nwse-resize" },
  { key: "ne", type: "corner", style: { right: -1, top: -1, transform: "scaleX(-1)" }, cursor: "nesw-resize" },
  { key: "sw", type: "corner", style: { left: -1, bottom: -1, transform: "scaleY(-1)" }, cursor: "nesw-resize" },
  { key: "se", type: "corner", style: { right: -1, bottom: -1, transform: "scale(-1,-1)" }, cursor: "nwse-resize" },
  { key: "n", type: "edge-x", style: { left: "50%", top: -1, transform: "translateX(-50%)" }, cursor: "ns-resize" },
  { key: "s", type: "edge-x", style: { left: "50%", bottom: -1, transform: "translateX(-50%) scaleY(-1)" }, cursor: "ns-resize" },
  { key: "w", type: "edge-y", style: { left: -1, top: "50%", transform: "translateY(-50%)" }, cursor: "ew-resize" },
  { key: "e", type: "edge-y", style: { right: -1, top: "50%", transform: "translateY(-50%) scaleX(-1)" }, cursor: "ew-resize" },
];

export function HandleVisual({ type }) {
  if (type === "corner") {
    // One shape: of two bars, the hairline of the one would cut through the other.
    return (
      <svg className="absolute left-0 top-0 overflow-visible" width={HANDLE_LENGTH} height={HANDLE_LENGTH} aria-hidden="true">
        <path d={CORNER} fill="#fff" stroke="rgba(0,0,0,0.35)" strokeWidth="2" style={{ paintOrder: "stroke" }} />
      </svg>
    );
  }
  if (type === "edge-x") {
    return <div className="absolute left-1/2 top-0 -translate-x-1/2 bg-white" style={{ width: `${HANDLE_LENGTH}px`, height: `${HANDLE_THICKNESS}px`, boxShadow: HAIRLINE }} />;
  }
  return <div className="absolute left-0 top-1/2 -translate-y-1/2 bg-white" style={{ width: `${HANDLE_THICKNESS}px`, height: `${HANDLE_LENGTH}px`, boxShadow: HAIRLINE }} />;
}
