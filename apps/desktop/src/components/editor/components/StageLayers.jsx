// The layers on the stage: drawn on one canvas, their boxes and handles over it, and the
// outline of what the pointer is on in the layers panel. Over the photo, whatever its view of
// the output (StagePhoto.jsx's StageWindow).

import TextCanvas from "../TextCanvas";
import { boardOf, photoOf } from "../doc/commands";
import { frameOf } from "../doc/frameCommands";
import { LayerCanvas } from "./PlanCanvas";

/**
 * @param {object} props
 *   openingKey: what tells one opening of a photo from the next
 *   doc, shownNodes: the document there is, and all that is shown over the photo of it
 *   canvas: useLayerCanvas's; drawn: useStageLayers'; selection: useStageSelection's;
 *   gestures: useLayerGestures'; insert: useInsert's
 *   rect: the output's box on the stage; size: the stage's; framed, settled: LayerCanvas's
 *     `wholePx` and `settled`
 *   onSelect(ids), onWords(id, words), onPressBeside(event): TextCanvas's
 *   onPan, onFit, onPhoto: a drag, a double click and a click on the photo between the layers
 */
export default function StageLayers({
  openingKey, doc, shownNodes, canvas, drawn, selection, gestures, insert, rect, size, framed, settled,
  onSelect, onWords, onPressBeside, onPan, onFit, onPhoto,
}) {
  // The photo, the frame and the artboard have no box of their own on the canvas: with the pointer on their
  // row they are outlined there (8.4), and not for being selected, which a line round the picture
  // that is judged would say for as long.
  const { hover } = selection;
  const outline = !hover || hover.onStage ? null
    : hover.id === photoOf(doc).id ? { kind: "photo", rect: drawn.photoBox }
      : [frameOf(doc)?.id, boardOf(doc).id].includes(hover.id) ? { kind: "frame", rect } : null;
  return (
    <div className="absolute inset-0 isolate">
      {/* The layers, drawn (R5's 丙1): over the photo and its depth map, under
          the hit boxes and handles and the outlines. */}
      <LayerCanvas
        ref={canvas.layerCanvasRef}
        compositor={canvas.layerCompositor}
        nodes={drawn.layerNodes}
        rect={rect}
        size={size}
        depth={drawn.layerDepth}
        wholePx={framed}
        settled={settled}
        typed={canvas.typedLayerId}
        typedBox={canvas.typedBoxRef}
        resizing={canvas.resizedLayers}
        pictures={canvas.pictures}
      />
      {/* Of one opening: the same id is another text in the next one's document. */}
      <TextCanvas
        key={openingKey}
        layers={shownNodes}
        selection={selection.stageSelection}
        imageRect={rect}
        placed={drawn.placed}
        onPick={selection.pressOnStage}
        onSelect={onSelect}
        onPressBeside={onPressBeside}
        onOpen={selection.openOnStage}
        onWords={onWords}
        onGestureStart={gestures.start}
        onGesture={gestures.move}
        onGestureEnd={gestures.end}
        onEditingChange={canvas.setTypedLayerId}
        onDraft={canvas.draftTyped}
        editBoxRef={canvas.typedBoxRef}
        onResizingChange={canvas.setResizedLayers}
        pinnedSide={selection.pinnedSide}
        typeIn={insert.typeIn}
        onTypeInTaken={insert.onTypeInTaken}
        onTypingEnded={insert.onTypingEnded}
        backgroundPanRect={drawn.photoBox}
        onBackgroundPointerDown={onPan}
        onBackgroundClick={onPhoto}
        onBackgroundDoubleClick={onFit}
        lockedIds={selection.lockedLayerIds}
        hovered={selection.hovered()}
        onHover={selection.hoverOnStage}
        stickerPicture={canvas.stickerPicture}
      />
      {outline?.rect && (
        <div
          data-stage-outline={outline.kind}
          className="pointer-events-none absolute"
          style={{
            left: outline.rect.x, top: outline.rect.y, width: outline.rect.width, height: outline.rect.height,
            zIndex: 16, outline: "1px solid rgba(210, 160, 90, 0.5)",
          }}
        />
      )}
    </div>
  );
}
