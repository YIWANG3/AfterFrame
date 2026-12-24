// Crop's panel: aspect-ratio presets, quarter-turn + flip buttons, the image-scale slider,
// and the reset/undo/redo/done footer. Presentational — the parent (EditorOverlay) owns all
// state and passes the commit handlers + current values, and says whether there is a picture
// (`ready`): without one nothing of it does anything but undo, redo and Done, the way out,
// which is there once the edit has begun (`canDone`), whatever became of the picture.

import { useTranslation } from "react-i18next";
import {
  RotateCcw, RotateCw, FlipHorizontal2, FlipVertical2, Undo2, Redo2,
} from "lucide-react";
import { ASPECT_PRESETS, getAspectRatio } from "../cropMath";
import { MAX_IMAGE_ZOOM } from "../imageMath";
import FooterButton from "./FooterButton";
import { SliderRow } from "../../../ui";
import { CornerRoom } from "../../CornerCards";

// The turns and the mirrors: each press does it once more, so none of them is "on".
const ACTION_BUTTON = "flex items-center justify-center gap-2 rounded-md bg-app px-3 py-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text";

function getAspectPreviewBox(aspectKey) {
  const aspect = getAspectRatio(aspectKey, 1);
  if (!aspect) {
    return { width: 14, height: 10, dashed: true };
  }
  const max = 14;
  if (aspect >= 1) {
    return { width: max, height: Math.max(6, Math.round(max / aspect)), dashed: false };
  }
  return { width: Math.max(6, Math.round(max * aspect)), height: max, dashed: false };
}

export function AspectButton({ preset, active, onClick }) {
  const { t } = useTranslation("editor");
  const preview = getAspectPreviewBox(preset.key);
  // Ratios read the same in every language; the two named presets don't.
  const label = { free: t("overlay.aspectFree"), original: t("overlay.aspectOriginal") }[preset.key] ?? preset.label;

  return (
    <button
      type="button"
      aria-pressed={active}
      className={[
        "flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-[11px] transition-colors",
        active ? "bg-selected text-accent" : "text-muted hover:bg-hover hover:text-text",
      ].join(" ")}
      onClick={onClick}
    >
      <span className="flex h-4 w-4 items-center justify-center shrink-0">
        <span
          className="block border border-current opacity-70"
          style={{
            width: `${preview.width}px`,
            height: `${preview.height}px`,
            borderStyle: preview.dashed ? "dashed" : "solid",
            borderRadius: "1.5px",
          }}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}

export default function CropPanel({
  t,
  aspectKey, onCommitAspect,
  onTurn, onMirror,
  imageZoom, minZoom, onZoomChange, onZoomCommit,
  onReset,
  onUndo, canUndo,
  onRedo, canRedo,
  onDone,
  ready, canDone,
}) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <fieldset disabled={!ready} className="min-w-0 disabled:pointer-events-none disabled:opacity-35">
          <div className="border-b border-border/60 px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("overlay.aspectRatio")}</div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              {ASPECT_PRESETS.map((preset) => (
                <AspectButton
                  key={preset.key}
                  preset={preset}
                  active={aspectKey === preset.key}
                  onClick={() => onCommitAspect(preset.key)}
                />
              ))}
            </div>
          </div>

          <div className="border-b border-border/60 px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("overlay.tools.transform")}</div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onTurn(-1)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("overlay.rotateLeft")}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onTurn(1)}
              >
                <RotateCw className="h-3.5 w-3.5" />
                {t("overlay.rotateRight")}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onMirror("h")}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
                {t("overlay.flipH")}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onMirror("v")}
              >
                <FlipVertical2 className="h-3.5 w-3.5" />
                {t("overlay.flipV")}
              </button>
            </div>
          </div>

          <div className="border-b border-border/60 px-4 py-3">
            <div className="flex items-center justify-between">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("overlay.scale")}</div>
              <div className="text-[11px] text-muted">{imageZoom.toFixed(2)}×</div>
            </div>
            <SliderRow
              compact valueMode="none" className="mt-3"
              min={minZoom} max={MAX_IMAGE_ZOOM} step={0.01}
              value={imageZoom}
              onChange={onZoomChange}
              onCommit={onZoomCommit}
              ariaLabel={t("overlay.imageScale")}
            />
          </div>
        </fieldset>
      </div>
      <CornerRoom />

      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        <FooterButton icon={RotateCcw} label={t("overlay.reset")} onClick={onReset} disabled={!ready} />
        <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} title={t("overlay.undo")} />
        <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} title={t("overlay.redo")} />
        <div className="flex-1" />
        <FooterButton label={t("overlay.done")} onClick={onDone} disabled={!canDone} primary testId="crop-done" />
      </div>
    </>
  );
}
