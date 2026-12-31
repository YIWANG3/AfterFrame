import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, RotateCcw, Shuffle, X } from "lucide-react";
import ColorPickerPopover from "./ColorPickerPopover";
import { ASPECTS, aspectRatioOf } from "../../../shared/aspectRatios.mjs";
import AspectChoice, { RatioInputs } from "../AspectChoice";
import { Checkbox, Chip, SliderRow, cx } from "../../ui";
import { fileName, localFileUrl } from "../../utils/format";

// Shared building blocks for CollagePanel (single mode) and BatchPanel
// (batch mode): section chrome, template thumbnails, and the canvas/export
// settings that are identical in both modes.

const ASPECT_OPTIONS = [
  ...ASPECTS.map((key) => ({ value: aspectRatioOf(key), label: key })),
  // A phone screen's shape: named, not numbered (collage.json ratioFull).
  { value: 9 / 19.5, label: "Full", labelKey: "ratioFull" },
];

const BG_PRESETS = [
  "#000000", "#2c2c2c", "#555555",
  "#ffffff", "#f5f0e8", "#0a1628",
  "#1e3a2f", "#3b1a1a", "#2d1b30",
];

export const EXPORT_WIDTHS = [1080, 2048, 3000, 4096];
// Gap, padding and corner radius are export pixels; this caps what the
// number fields accept and what a remembered value may be.
export const MAX_SPACING_PX = 2000;

/**
 * The "Images" section: every image in the collage (thumb + name, hover to
 * remove) plus an add button. The list caps its height and scrolls inside so
 * a long selection doesn't push the rest of the panel out of reach.
 */
// `onShuffle`: a random order of the pool; the button shows from two images.
// `drawnCount`: rows past it are photos the layout leaves out, shown dimmed.
export function ImagesSection({ images, onRemove, onAdd, onShuffle = null, drawnCount = Infinity, maxListHeight = 264, children = null }) {
  const { t } = useTranslation("collage");
  const shuffle = onShuffle && images.length > 1 ? (
    <button
      type="button"
      data-testid="collage-shuffle"
      className="rounded p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
      title={t("shuffleOrder")}
      aria-label={t("shuffleOrder")}
      onClick={onShuffle}
    >
      <Shuffle className="h-4 w-4" />
    </button>
  ) : null;
  return (
    <Section label={t("images")} action={shuffle}>
      <div className="-mx-1.5 space-y-0.5 overflow-y-auto pr-0.5" style={{ maxHeight: `${maxListHeight}px` }} data-testid="collage-image-list">
        {images.map((item, i) => {
          const src = item.preview_path || item.image_preview_path || item.image_path;
          const name = fileName(item.image_path || item.stem || "");
          const leftOut = i >= drawnCount;
          return (
            <div
              key={item.asset_id || i}
              data-left-out={leftOut || undefined}
              className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-hover/60"
            >
              {src && (
                <img
                  src={localFileUrl(src)}
                  alt=""
                  className={cx("h-8 w-8 shrink-0 rounded object-cover", leftOut && "opacity-40")}
                />
              )}
              <span className={cx("min-w-0 flex-1 truncate text-[11px]", leftOut ? "text-muted2" : "text-muted")}>{name}</span>
              <button
                type="button"
                className="rounded p-0.5 text-muted2 opacity-0 transition-opacity group-hover:opacity-100 hover:text-text"
                onClick={() => onRemove(item, i)}
                title={t("remove")}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
      {children}
      <button
        type="button"
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border/60 py-2 text-[11px] text-muted transition-colors hover:border-border hover:text-text"
        onClick={onAdd}
      >
        <Plus className="h-3 w-3" />
        {t("addImages")}
      </button>
    </Section>
  );
}

export function PanelLabel({ children }) {
  return <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{children}</div>;
}

export function Section({ label, action = null, children }) {
  return (
    <div className="border-b border-border/60 px-4 py-3">
      {action ? (
        <div className="flex items-center justify-between">
          <PanelLabel>{label}</PanelLabel>
          {action}
        </div>
      ) : <PanelLabel>{label}</PanelLabel>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

// A remembered ratio that is none of the presets came from the W:H inputs:
// show it there again (as the smallest whole pair, or its number to 1) rather than leave them empty.
const presetOf = (ratio) => ASPECT_OPTIONS.find((opt) => Math.abs(ratio - opt.value) < 0.01) ?? null;
export function customRatio(ratio) {
  if (presetOf(ratio)) return null;
  for (let h = 1; h <= 50; h++) {
    const w = Math.round(ratio * h);
    if (w > 0 && Math.abs(w / h - ratio) < 0.0005) return { width: w, height: h };
  }
  return { width: Number(ratio.toFixed(4)), height: 1 };
}

// Template thumbnail SVG — solid fill style like Meitu
function TemplateThumb({ tmpl, ratio = 1, isActive }) {
  const viewSize = 36;
  const iconSize = 20;
  const innerW = ratio >= 1 ? iconSize : Math.round(iconSize * ratio);
  const innerH = ratio >= 1 ? Math.round(iconSize / ratio) : iconSize;
  const ox = (viewSize - innerW) / 2;
  const oy = (viewSize - innerH) / 2;
  const gap = 2;
  const color = isActive
    ? "rgb(var(--accent-color))"
    : "rgb(var(--muted-text-2) / 0.55)";
  return (
    <svg viewBox={`0 0 ${viewSize} ${viewSize}`} className="h-full w-full">
      {tmpl.cells.map((cell, ci) => {
        const x = ox + cell.x * innerW + gap / 2;
        const y = oy + cell.y * innerH + gap / 2;
        const w = cell.w * innerW - gap;
        const h = cell.h * innerH - gap;
        return (
          <rect
            key={ci}
            x={x} y={y}
            width={Math.max(w, 1)} height={Math.max(h, 1)}
            rx={0.8}
            fill={color}
          />
        );
      })}
    </svg>
  );
}

export function TemplateGrid({ templates, activeId, ratio, onSelect }) {
  const { t } = useTranslation("collage");
  return (
    <div className="grid grid-cols-5 gap-0.5">
      {templates.map((tmpl) => (
        <button
          key={tmpl.id}
          type="button"
          className="flex items-center justify-center h-10 w-10 hover:opacity-70 transition-opacity"
          onClick={() => onSelect(tmpl)}
          title={t(`templates.${tmpl.id}`, { defaultValue: tmpl.name })}
        >
          <TemplateThumb tmpl={tmpl} ratio={ratio} isActive={tmpl.id === activeId} />
        </button>
      ))}
    </div>
  );
}

/**
 * The "Canvas" section: aspect ratio, gap, padding, border radius, background.
 * Identical between single and batch modes. `canvas` is the overlay's canvas
 * settings object: { ratio, gap, padding, radius, edgeBlend, bg, setRatio, setGap,
 * setPadding, setRadius, setEdgeBlend, setBg, onReset } (onReset null: nothing to reset).
 */
export function CanvasSection({ canvas, exportWidth }) {
  const {
    ratio: canvasRatio, setRatio: onCanvasRatioChange,
    gap, setGap: onGapChange,
    padding, setPadding: onPaddingChange,
    radius: borderRadius, setRadius: onBorderRadiusChange,
    edgeBlend, setEdgeBlend,
    bg: bgColor, setBg: onBgColorChange,
    onReset,
  } = canvas;
  const { t } = useTranslation("collage");
  const custom = customRatio(canvasRatio);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const customColorBtnRef = useRef(null);

  // These are remembered for the next collage; shown only when something
  // differs from the defaults, so there is a way back from an odd setup.
  const resetButton = onReset ? (
    <button
      type="button"
      data-testid="collage-canvas-reset"
      className="-my-0.5 flex h-4 items-center gap-1 rounded px-1 text-[10px] text-muted2 transition-colors hover:bg-hover hover:text-text"
      title={t("resetCanvasHint")}
      onClick={() => { onReset(); setShowColorPicker(false); }}
    >
      <RotateCcw className="h-3 w-3" />
      {t("resetCanvas")}
    </button>
  ) : null;

  return (
    <Section label={t("canvas")} action={resetButton}>
      <div className="space-y-3">
        <div>
          <div className="text-[11px] text-muted">{t("aspectRatio")}</div>
          <div className="mt-1.5">
            <AspectChoice
              label={t("aspectRatio")}
              options={ASPECT_OPTIONS.map(({ label, labelKey }) => ({ key: label, label: labelKey ? t(labelKey) : label }))}
              value={presetOf(canvasRatio)?.label ?? null}
              onPick={(key) => onCanvasRatioChange(ASPECT_OPTIONS.find(({ label }) => label === key).value)}
            />
            <RatioInputs
              value={custom}
              isOn={!!custom}
              isValid={({ width, height }) => width > 0 && height > 0}
              onCommit={({ width, height }) => onCanvasRatioChange(width / height)}
              labels={{ width: t("editor:split.customWidth"), height: t("editor:split.customHeight") }}
              testId="collage-ratio"
            />
          </div>
        </div>

        {/* The slider covers the useful range for this export width; the field
            takes any whole number up to MAX_SPACING_PX, applied as it is typed
            and clamped when the field is left. */}
        <SliderRow layout="stacked" label={t("gap")} min={0} max={Math.round(exportWidth * 0.1)} inputMax={MAX_SPACING_PX} suffix="px" inputClassName="w-14" value={gap} onChange={onGapChange} inputTestId="collage-gap-input" />
        <SliderRow layout="stacked" label={t("padding")} min={0} max={Math.round(exportWidth * 0.1)} inputMax={MAX_SPACING_PX} suffix="px" inputClassName="w-14" value={padding} onChange={onPaddingChange} inputTestId="collage-padding-input" />
        <SliderRow layout="stacked" label={t("borderRadius")} min={0} max={Math.round(exportWidth * 0.15)} inputMax={MAX_SPACING_PX} suffix="px" inputClassName="w-14" value={borderRadius} onChange={onBorderRadiusChange} inputTestId="collage-radius-input" />
        <SliderRow layout="stacked" label={t("edgeBlend")} min={0} max={Math.round(exportWidth * 0.1)} inputMax={MAX_SPACING_PX} suffix="px" inputClassName="w-14" value={edgeBlend} onChange={setEdgeBlend} inputTestId="collage-edge-blend-input" />

        <div>
          <div className="text-[11px] text-muted">{t("background")}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {BG_PRESETS.map((color) => {
              const isActive = bgColor.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  className={[
                    "h-6 w-6 rounded-full border-2 transition-colors",
                    isActive
                      ? "border-[rgb(var(--accent-color))] ring-1 ring-[rgb(var(--accent-color)/0.3)]"
                      : "border-transparent hover:border-border",
                  ].join(" ")}
                  onClick={() => { onBgColorChange(color); setShowColorPicker(false); }}
                  title={color}
                >
                  <div
                    className="h-full w-full rounded-full"
                    style={{ backgroundColor: color, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}
                  />
                </button>
              );
            })}
            {/* Custom color button */}
            <button
              ref={customColorBtnRef}
              type="button"
              className="swatch-custom ml-0.5 h-6 w-6 rounded-full border-2 border-transparent transition-colors"
              style={{ "--swatch-r": "999px" }}
              onClick={() => setShowColorPicker((v) => !v)}
              title={t("customColor")}
            >
              <div
                className="h-full w-full rounded-full"
                style={{ backgroundColor: bgColor, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}
              />
            </button>
          </div>
          {showColorPicker && (
            // The background is drawn opaque (the export is a JPEG, or a PNG
            // with no alpha), so the picker has no opacity to offer.
            <ColorPickerPopover
              color={bgColor}
              onChange={onBgColorChange}
              onClose={() => setShowColorPicker(false)}
              anchorEl={customColorBtnRef.current}
              showOpacity={false}
            />
          )}
        </div>
      </div>
    </Section>
  );
}

/**
 * The coverage check in the Export section: a box that highlights the parts
 * of a cell its photo does not reach, and while it is on, how many cells
 * are short. `coverage` is { show, setShow, gapCells }.
 */
export function CoverageCheck({ coverage }) {
  const { t } = useTranslation("collage");
  const { show, setShow, gapCells } = coverage;
  return (
    <div>
      <Checkbox label={t("showGaps")} checked={show} onChange={setShow} testId="collage-show-gaps" />
      {show && (
        <div
          data-testid="collage-gap-count"
          className={cx("mt-1 pl-5 text-[10px]", gapCells > 0 ? "text-warn" : "text-muted2")}
        >
          {gapCells > 0 ? t("gapCells", { count: gapCells }) : t("allCovered")}
        </div>
      )}
    </div>
  );
}

export function ExportWidthChips({ exportWidth, onExportWidthChange }) {
  return (
    <div className="flex flex-wrap gap-1">
      {EXPORT_WIDTHS.map((w) => (
        <Chip key={w} variant="option" on={exportWidth === w} onClick={() => onExportWidthChange(w)}>
          {w}px
        </Chip>
      ))}
    </div>
  );
}
