import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X, Crosshair, RotateCcw, Minus } from "lucide-react";
import { Button, SliderRow } from "../../ui";
import { getTemplatesForCount } from "./collageTemplates";
import { MAX_TEMPLATE_COUNT } from "./collageBatch";
import { PanelLabel, Section, TemplateGrid, CanvasSection, CoverageCheck, ExportWidthChips, ImagesSection } from "./PanelControls";

export default function CollagePanel({
  images,
  onImagesChange,
  template,
  onTemplateChange,
  canvas,
  coverage,
  exportWidth,
  onExportWidthChange,
  onAddImages,
  onShuffle,
  selectedCellIdx = -1,
  selectedCellZoom = 1,
  onSelectedZoomChange,
  onCenterSelected,
  onResetSelected,
  onDeselect,
  // Photos past the largest layout's cells: not drawn, not exported.
  leftOut = 0,
  onSwitchToBatch,
}) {
  const { t } = useTranslation("collage");
  const templates = useMemo(() => getTemplatesForCount(images.length), [images.length]);

  function removeImage(index) {
    const next = images.filter((_, i) => i !== index);
    onImagesChange(next);
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <ImagesSection
        images={images}
        onRemove={(_item, i) => removeImage(i)}
        onAdd={onAddImages}
        onShuffle={onShuffle}
        drawnCount={images.length - leftOut}
      >
        {leftOut > 0 && (
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-warn" data-testid="collage-single-limit">
            <span className="min-w-0">{t("singleLimit", { max: MAX_TEMPLATE_COUNT })}</span>
            <button
              type="button"
              className="shrink-0 rounded px-1.5 py-0.5 text-text transition-colors hover:bg-hover"
              onClick={onSwitchToBatch}
            >
              {t("switchToBatch")}
            </button>
          </div>
        )}
      </ImagesSection>

      {selectedCellIdx >= 0 && (
        <div className="border-b border-border/60 bg-app/40 px-4 py-3">
          <div className="flex items-center justify-between">
            <PanelLabel>{t("cell", { n: selectedCellIdx + 1 })}</PanelLabel>
            <button
              type="button"
              className="rounded p-0.5 text-muted2 hover:bg-hover hover:text-text"
              onClick={onDeselect}
              title={t("deselect")}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between">
              <div className="text-[11px] text-muted">{t("zoom")}</div>
              <div className="text-[11px] tabular-nums text-muted2">{selectedCellZoom.toFixed(2)}×</div>
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <Button
                variant="icon"
                size="xs"
                className="shrink-0"
                title={t("zoomOut")}
                onClick={() => onSelectedZoomChange?.(Math.max(0.5, selectedCellZoom / 1.05))}
              >
                <Minus className="h-3 w-3" />
              </Button>
              <SliderRow
                compact valueMode="none" className="min-w-0 flex-1"
                min={0.5} max={5} step={0.01}
                value={selectedCellZoom}
                onChange={(v) => onSelectedZoomChange?.(v)}
              />
              <Button
                variant="icon"
                size="xs"
                className="shrink-0"
                title={t("zoomIn")}
                onClick={() => onSelectedZoomChange?.(Math.min(5, selectedCellZoom * 1.05))}
              >
                <Plus className="h-3 w-3" />
              </Button>
            </div>
          </div>
          <div className="mt-3 flex gap-1.5">
            <button
              type="button"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-app py-1.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text"
              onClick={onCenterSelected}
              title={t("centerInCell")}
            >
              <Crosshair className="h-3 w-3" />
              {t("center")}
            </button>
            <button
              type="button"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-app py-1.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text"
              onClick={onResetSelected}
              title={t("resetPosZoom")}
            >
              <RotateCcw className="h-3 w-3" />
              {t("reset")}
            </button>
          </div>
          <div className="mt-2 text-[10px] leading-relaxed text-muted2">
            {t("panHint")}
          </div>
        </div>
      )}

      <Section label={t("layout")}>
        <TemplateGrid
          templates={templates}
          activeId={template?.id}
          ratio={canvas.ratio || 1}
          onSelect={onTemplateChange}
        />
      </Section>

      <CanvasSection canvas={canvas} exportWidth={exportWidth} />

      <Section label={t("export")}>
        <div className="space-y-3">
          <CoverageCheck coverage={coverage} />
          <ExportWidthChips exportWidth={exportWidth} onExportWidthChange={onExportWidthChange} />
        </div>
      </Section>
    </div>
  );
}
