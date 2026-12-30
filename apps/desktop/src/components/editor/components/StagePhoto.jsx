// The photo on the stage, under its layers: in the window of what is saved (Properties), or all
// of it, to be taken hold of (Crop, the cut-out and repaint pages).

import CropPicture from "./CropPicture";
import PlanCanvas, { PlanDepthMap } from "./PlanCanvas";
import { photoRadiusPx } from "../render/frameBackdrop";

const placeOf = ({ x, y, width, height }) => ({ left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });

/**
 * The output. In a frame the artboard, drawn as saveImage renders it, and over it a window as
 * large as the photo, to take hold of it by; without one, the CROPPED photo in that window,
 * which clips it.
 * @param {object} props
 *   graphics: the canvases are put up anew for another (useGraphicsBack)
 *   canvasRef, view, onDraw: PlanCanvas's ref, `view` and `onDraw`; palette, size, settled,
 *     onItsWay: its too, of the artboard
 *   framed: whether there is a frame; rect: the output's box on the stage
 *   photoBox, wholeBox: where the photo is there, what the crop keeps of it and all of it
 *   photoStyle: its corners; angle: how far it is straightened, in degrees
 *   hit: { onPointerDown, onDoubleClick, cursor }, what takes hold of the photo
 *   depthMap: PlanDepthMap's { field, preview, orient } and `isHidden`, or null
 */
export function StageWindow({
  graphics, canvasRef, view, palette, onDraw, framed, rect, size, settled, onItsWay, photoBox, wholeBox, photoStyle, angle, hit, depthMap,
}) {
  // The whole photo, and its depth map, in the photo's window: by the window's corner.
  const wholeInWindow = { ...wholeBox, x: wholeBox.x - photoBox.x, y: wholeBox.y - photoBox.y };
  return (
    <>
      {framed && (
        <PlanCanvas
          key={graphics}
          mode="artboard"
          ref={canvasRef}
          rect={rect}
          contentRect={photoBox}
          view={view}
          palette={palette}
          stage
          size={size}
          settled={settled}
          onItsWay={onItsWay}
          onDraw={onDraw}
        />
      )}
      <div
        className="absolute overflow-hidden"
        data-frame-photo={framed ? "true" : undefined}
        style={{
          ...placeOf(photoBox),
          // What the depth map is clipped to.
          borderRadius: framed ? `${photoRadiusPx(photoStyle, Math.min(photoBox.width, photoBox.height))}px` : undefined,
          cursor: hit.cursor,
        }}
        // The layers' canvas is over it, with its own.
        onPointerDown={hit.onPointerDown}
        onDoubleClick={hit.onDoubleClick}
      >
        <div
          className="absolute inset-0"
          style={angle ? { transform: `rotate(${angle}deg)` } : undefined}
        >
          {/* The whole photo, turned, in this window: the preview, or the sharp
              raster of the crop where it serves, each in its own part of it. */}
          {!framed && (
            <PlanCanvas
              key={graphics}
              mode="photo"
              ref={canvasRef}
              rect={wholeInWindow}
              view={view}
              onPx={angle ? "window" : "photo"}
              stage
              onDraw={onDraw}
            />
          )}
          {/* On a camera's "screen" the photo is not there to lie over. */}
          {depthMap && <DepthMap key={graphics} {...depthMap} rect={wholeInWindow} />}
        </div>
      </div>
    </>
  );
}

/**
 * The whole photo. Only the image rotates.
 * @param {object} props
 *   graphics, canvasRef, view, onDraw, photoBox, wholeBox, hit: as StageWindow's
 *   angle: how far what is cropped is straightened, in degrees
 *   added: the added picture that is cropped in the photo's place (useCropSubject's), or null
 *   isHidden: Split's. It shows the artboard drawn (SplitPicture), and this is kept, and drawn
 *     too: a canvas mounted anew is drawn before it is seen all the same (PlanCanvas)
 *   depthMap: PlanDepthMap's { field, preview, orient }, or null
 */
export function StageWhole({ graphics, canvasRef, view, onDraw, photoBox, wholeBox, angle, hit, added, isHidden, depthMap }) {
  return (
    <div
      className="absolute inset-0"
      style={{
        // About the middle of what the crop keeps.
        transform: `rotate(${angle}deg)`,
        transformOrigin: `${photoBox.x + photoBox.width / 2}px ${photoBox.y + photoBox.height / 2}px`,
        ...(isHidden ? { visibility: "hidden" } : null),
      }}
    >
      {added ? <CropPicture key={graphics} picture={added.shown} rect={wholeBox} hit={hit} /> : (
        <PlanCanvas
          key={graphics}
          mode="photo"
          ref={canvasRef}
          rect={wholeBox}
          view={view}
          hit={isHidden ? null : hit}
          stage={!isHidden}
          onDraw={onDraw}
        />
      )}
      {depthMap && <DepthMap key={graphics} {...depthMap} rect={wholeBox} />}
    </div>
  );
}

// The depth map (debug overlay), in the photo's box, under the same turn: pixel-aligned with it
// at any zoom.
const DepthMap = ({ field, preview, orient, isHidden = false, rect }) => (
  <PlanDepthMap
    field={field}
    preview={preview}
    orient={orient}
    style={{ ...placeOf(rect), opacity: 0.7, visibility: isHidden ? "hidden" : undefined }}
  />
);
