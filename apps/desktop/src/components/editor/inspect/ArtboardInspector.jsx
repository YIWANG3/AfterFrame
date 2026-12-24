// The artboard's panel, which is the Frame tool's and Properties' with nothing selected
// (docs/edit-document.md 8.6 and 13.3): the templates, the artboard (its ratio and turning
// it, margins, background, the photo's corners and shadow, the export size, Split), the
// camera when a template plays the photo back on one, and what to add to the frame. Under them
// the inspector of the layer selected, or what a group and several have (SelectionSection);
// with none, nothing: no other layer stands in.

import { useTranslation } from "react-i18next";
import { Undo2, Redo2, RotateCcw } from "lucide-react";
import FooterButton from "../components/FooterButton";
import MockupControls from "../components/MockupControls";
import AddToFrame from "../components/frame/AddToFrame";
import ArtboardSection from "../components/frame/ArtboardSection";
import TemplateSection from "../components/frame/TemplateSection";
import { mockupHidesPhoto } from "../render/mockupLayout";
import { isOverlayLayer, isStickerLayer, isTextLayer } from "../layerStack";
import { Section } from "../text/controls";
import LayerInspector from "../text/LayerInspector";
import { useRememberTextStyle } from "../text/textStyleMemory";
import SelectionSection from "./SelectionSection";

export default function ArtboardInspector({
  layers = [],
  selectedIds = new Set(),
  // A layer by its id as the inspector shows it, read of the document, hidden too
  // (inspect/inspected.js); null for what is no layer. By default one of `layers`.
  layerOf = (id) => layers.find((l) => l.id === id) ?? null,
  // What is changed of the layers, by id, in the numbers they are given in: a step with
  // what follows of the same signature.
  onPatchCoalesced,
  // Whether a layer, by id, is on the photo (one there can be set in its depth, where the
  // photo has it), and where it is set in it (LayerInspector).
  isAttached = () => true,
  hasSceneDepth = false,
  onDepthPosition,
  onDepthCommit,
  // What the sizes on this panel are shown against (EditorOverlay's styleBasis).
  styleBasis = "",
  // Of a group or of two and more selected: SelectionSection's.
  align = null,
  opacity = null,
  onReset,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  // The templates, theirs and the user's, and the one that is on (its id, or null).
  framePresets = [],
  frameThumbs,
  frameCellAspect,
  currentTemplate = null,
  onApplyPreset,
  onClearPreset,
  onSaveTemplate,
  onRenameTemplate,
  onDuplicateTemplate,
  onDeleteTemplate,
  // What of the one that is on is changed and deleted (TemplateSection's changed, removed),
  // and putting it back: all of it, or one deleted, by its key.
  changedElements = 0,
  removedElements = [],
  onRestoreAll,
  onRestoreRemoved,
  // A template's element in the inspector: whether it can be restored and detached, and
  // those, by its id (LayerInspector).
  elementOf,
  onRestoreElement,
  onDetachElement,
  // Add to the frame; the editor picks the spot and the colour.
  onAddFrameInfo,
  onAddFrameText,
  onPlaceLogo,
  // This photo's camera logo (useFrameTool.cameraLogo): place it, or give
  // the brand one of my logos (null: its own back). Shown first among the logos.
  cameraLogo,
  onPlaceCameraLogo,
  onChooseCameraLogo,
  canAdd,
  canvasPad,
  onCanvasPad,
  onCanvasPadCommit,
  canvasBg,
  onCanvasBg,
  onCanvasBgCommit,
  // The canvas ratio (null = the photo's), the photo's corners and shadow,
  // and the two colours the photo-colour background would use.
  canvasAspect,
  onCanvasAspect,
  // The artboard turned the other way round (ArtboardSection's orientation, landscape,
  // rotateLocked), and the size it is exported at (its exportScale, exportSize, exportEdge,
  // exportLimit and onExportScale).
  canvasOrientation = null,
  canvasLandscape = false,
  onCanvasRotate,
  canvasRotateLocked = false,
  exportScale = null,
  exportSize = null,
  exportEdge = null,
  exportLimit = null,
  onExportScale,
  // Split opened from the artboard's section, given the button pressed.
  onSplit,
  canvasPhoto,
  onCanvasPhoto,
  onCanvasPhotoCommit,
  // The colours the photo lends a background, as the swatch shows them, and a
  // function that gives them as they are at that moment.
  bgPalette,
  bgPaletteNow,
  // The camera the photo plays back on (null: none), the quarter turn it has
  // on this photo, and a change to it.
  canvasMockup = null,
  mockupRotation = 0,
  mockupMissing = null,
  onCanvasMockup,
}) {
  const { t } = useTranslation("editor");
  // The one layer selected, if one is: a hidden one too, which the inspector edits hidden. A
  // group is no layer here, but one selected with it is not alone: they have what several have.
  const selected = [...selectedIds].map(layerOf).filter(Boolean);
  const current = selected.length === 1 && !align && !opacity ? selected[0] : null;
  const inspected = isTextLayer(current) || isStickerLayer(current) || isOverlayLayer(current) ? current : null;
  useRememberTextStyle(current, isAttached, styleBasis);

  return (
    <>
      <div className="relative h-[calc(100vh-10rem)]">
        <div className="h-full overflow-y-auto">
          <Section label={t("frame.templates")}>
            <TemplateSection
              templates={framePresets}
              thumbs={frameThumbs}
              cellAspect={frameCellAspect}
              current={currentTemplate}
              onApplyPreset={onApplyPreset}
              onClearPreset={onClearPreset}
              onSaveTemplate={onSaveTemplate}
              onRenameTemplate={onRenameTemplate}
              onDuplicateTemplate={onDuplicateTemplate}
              onDeleteTemplate={onDeleteTemplate}
              changed={changedElements}
              removed={removedElements}
              onRestoreAll={onRestoreAll}
              onRestoreRemoved={onRestoreRemoved}
            />
          </Section>
          <Section label={t("frame.canvas")}>
            <ArtboardSection
              pad={canvasPad} onPad={onCanvasPad} onPadCommit={onCanvasPadCommit} bg={canvasBg} onBg={onCanvasBg} onBgCommit={onCanvasBgCommit}
              aspect={canvasAspect} onAspect={onCanvasAspect}
              orientation={canvasOrientation} landscape={canvasLandscape} onRotate={onCanvasRotate} rotateLocked={canvasRotateLocked}
              exportScale={exportScale} exportSize={exportSize} exportEdge={exportEdge} exportLimit={exportLimit} onExportScale={onExportScale}
              onSplit={onSplit}
              // On a camera's display the photo has the display's corners.
              photo={canvasPhoto} onPhoto={canvasMockup && mockupHidesPhoto(canvasMockup) ? undefined : onCanvasPhoto} onPhotoCommit={onCanvasPhotoCommit}
              palette={bgPalette} paletteNow={bgPaletteNow}
            />
          </Section>
          {canvasMockup && (
            <Section label={t("border.mockup.title")}>
              <MockupControls mockup={canvasMockup} rotation={mockupRotation} missing={mockupMissing} onChange={onCanvasMockup} />
            </Section>
          )}
          <Section label={t("frame.add")}>
            <AddToFrame
              onAddFrameInfo={onAddFrameInfo}
              onAddFrameText={onAddFrameText}
              onPlaceLogo={onPlaceLogo}
              cameraLogo={cameraLogo}
              onPlaceCameraLogo={onPlaceCameraLogo}
              onChooseCameraLogo={onChooseCameraLogo}
              ready={canAdd}
            />
          </Section>
          <SelectionSection t={t} align={align} opacity={opacity} />
          <LayerInspector
            layer={inspected}
            onPatchCoalesced={onPatchCoalesced}
            hasSceneDepth={hasSceneDepth && !!inspected && isAttached(inspected.id)}
            onDepthPosition={onDepthPosition}
            onDepthCommit={onDepthCommit}
            elementOf={elementOf}
            onRestoreElement={onRestoreElement}
            onDetachElement={onDetachElement}
          />
        </div>
      </div>

      {/* Footer: Reset takes the template off, as Clear does. */}
      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        <FooterButton icon={RotateCcw} label={t("text.reset")} onClick={onReset} />
        <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} />
        <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} />
      </div>
    </>
  );
}
