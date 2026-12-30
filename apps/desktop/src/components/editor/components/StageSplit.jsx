// The stage in Split: the whole artboard, still, as the panels are cut of it, and over it where.

import { splitPhotoRectOf } from "../state/editorView";
import PlanCanvas from "./PlanCanvas";
import SplitOverlay from "./SplitOverlay";
import SplitPicture, { SplitSoft } from "./SplitPicture";

/**
 * @param {object} props
 *   graphics: the canvases are put up anew for another (useGraphicsBack)
 *   tool: useSplitTool's; picture: useSplitPicture's
 *   box: the artboard's on the stage, or null; layout; size: the stage's
 *   view, palette: PlanCanvas's, of the stand-in; hasPhoto: there is one to draw it of
 */
export default function StageSplit({ graphics, tool, picture, box, layout, size, view, palette, hasPhoto }) {
  return (
    <>
      {/* Until the picture of the artboard is drawn (a font on its way, a picture of
          another shape): the photo where the layout puts it, on the artboard's
          background and camera, as Properties draws them. The picture covers it. */}
      {box && !picture.canvas && hasPhoto && (
        <div data-split-placeholder="true">
          {picture.soft ? (
            <SplitSoft soft={picture.soft} box={box} />
          ) : (
            <PlanCanvas
              key={graphics}
              mode="artboard"
              rect={box}
              contentRect={splitPhotoRectOf(layout, box)}
              view={view}
              palette={palette}
              size={size}
            />
          )}
        </div>
      )}
      {box && <SplitPicture key={graphics} picture={picture} box={box} />}
      {tool.rectPx && (
        <SplitOverlay
          rect={tool.rectPx}
          count={tool.count}
          windows={tool.windows}
          board={tool.board}
          box={box}
          viewportSize={size}
          onBeginResize={tool.beginResize}
          onBeginMove={tool.beginMove}
        />
      )}
    </>
  );
}
