// The artboard's panel, which the rail leads to, and the photo's too (docs/edit-document.md 8.6
// and 13.3): the photo's versions once there are two, the artboard (its ratio and turning it,
// margins, background, the photo's corners in it, the export size), the templates, the camera
// when a template plays the photo back on one, and what to add to the frame.

import { useTranslation } from "react-i18next";
import { Undo2, Redo2, RotateCcw } from "lucide-react";
import FooterButton from "../components/FooterButton";
import MockupControls from "../components/MockupControls";
import AddToFrame from "../components/frame/AddToFrame";
import ArtboardSection from "../components/frame/ArtboardSection";
import TemplateSection from "../components/frame/TemplateSection";
import { Section } from "../text/controls";
import VersionsSection from "./VersionsSection";

export default function ArtboardInspector({
  onReset,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  // VersionsSection's props, or null: the photo has one version.
  versions = null,
  // The photo's corners, shadow and border (ArtboardSection's photoStyle).
  photoStyle = null,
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
  // The artboard's size (its margins and its ratio, null = the photo's) and its background,
  // the document's own.
  canvasSize,
  onCanvasPad,
  onCanvasPadCommit,
  onCanvasAspect,
  canvasFill,
  onCanvasFill,
  onCanvasFillCommit,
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
  return (
    <>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {versions && <VersionsSection {...versions} />}
        <Section label={t("frame.canvas")}>
          <ArtboardSection
            size={canvasSize} onPad={onCanvasPad} onPadCommit={onCanvasPadCommit} onAspect={onCanvasAspect}
            fill={canvasFill} onFill={onCanvasFill} onFillCommit={onCanvasFillCommit}
            orientation={canvasOrientation} landscape={canvasLandscape} onRotate={onCanvasRotate} rotateLocked={canvasRotateLocked}
            exportScale={exportScale} exportSize={exportSize} exportEdge={exportEdge} exportLimit={exportLimit} onExportScale={onExportScale}
            palette={bgPalette} paletteNow={bgPaletteNow} photoStyle={photoStyle}
          />
        </Section>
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
      </div>

      {/* Footer: Reset takes the template off, as Clear does. */}
      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        <FooterButton icon={RotateCcw} label={t("text.reset")} onClick={onReset} />
        <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} title={t("overlay.undo")} />
        <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} title={t("overlay.redo")} />
      </div>
    </>
  );
}
