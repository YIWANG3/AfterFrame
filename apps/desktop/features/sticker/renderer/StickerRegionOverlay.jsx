import { clampDrag, DIM, dragQuad, overlayLayout, overlayPoint, selectionFromDrag } from "./selection";

// What lies over the photo while the Sticker tool is active (the manifest's
// `editorTool.overlay`; EditorOverlay mounts it with the photo's place on the
// stage and the tool's state from useStickerTool). A drag on it selects the part
// of the photo detection looks at; without a selection that is what the crop
// keeps, and the rest is darkened the same.
//
// Two elements on one box, the one the turned photo reaches. The first is cut to
// the photo: the box's empty corners are neither darkened nor taken for the photo
// by the pointer. The second has the outline and the handles, which may stick out
// over the photo's edge. Neither says pointer-events: auto: EditorOverlay lets
// the pointer through to the photo while Space is held, which is inherited.

const px = (value) => `${value}px`;
const place = ({ x, y, w, h }) => ({ left: px(x), top: px(y), width: px(w), height: px(h) });
const HANDLE = 8;

export default function StickerRegionOverlay({ imageRect, tool: { frames, region, drag, cropped, setDrag, commit } }) {
  if (!frames) return null;
  const { box, photo, lit, outlined, dim } = overlayLayout(frames, imageRect, { region, drag, cropped });

  // The drag with its other end where the pointer is, as far as the photo goes.
  function dragTo(event, start) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const point = overlayPoint(frames, imageRect, [(event.clientX - left) / width, (event.clientY - top) / height]);
    return clampDrag(dragQuad(frames), start ?? point, point);
  }

  function handlePointerDown(event) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag(dragTo(event));
  }
  function handlePointerMove(event) {
    if (!drag) return;
    // With no button down its end went elsewhere (the tool was left during it):
    // it ended where it was.
    if (event.buttons) setDrag(dragTo(event, drag.start));
    else commit(selectionFromDrag(frames, drag));
  }
  function handlePointerUp(event) {
    if (!drag) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    commit(selectionFromDrag(frames, dragTo(event, drag.start)));
  }
  // It does not say where the pointer was.
  function handlePointerCancel() {
    if (drag) commit(selectionFromDrag(frames, drag));
  }

  const handles = outlined ? [
    [lit.x, lit.y], [lit.x + lit.w, lit.y], [lit.x, lit.y + lit.h], [lit.x + lit.w, lit.y + lit.h],
  ] : [];

  return (
    <>
      <div
        className="absolute"
        style={{
          ...place(box),
          clipPath: `polygon(${photo.map(([x, y]) => `${px(x)} ${px(y)}`).join(", ")})`,
          zIndex: 9,
          cursor: "crosshair",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        {dim.map((rect, i) => (
          <div key={i} className="pointer-events-none absolute" style={{ ...place(rect), backgroundColor: DIM }} />
        ))}
      </div>
      {outlined && (
        <div className="pointer-events-none absolute" style={{ ...place(box), zIndex: 9 }}>
          <div className="absolute" style={{ ...place(lit), border: "1.5px dashed rgb(var(--accent-color))" }} />
          {handles.map(([x, y], i) => (
            <div
              key={i}
              className="absolute"
              style={{
                left: px(x - HANDLE / 2),
                top: px(y - HANDLE / 2),
                width: HANDLE, height: HANDLE,
                background: "rgb(var(--accent-color))",
                border: "1.5px solid #fff",
                borderRadius: 2,
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
