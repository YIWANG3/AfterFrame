// Crop's panel: aspect-ratio presets, quarter-turn + flip buttons, the image-scale slider,
// and at its foot Reset and Done. Presentational — the parent (EditorOverlay) owns all
// state and passes the commit handlers + current values, and says whether there is a picture
// (`ready`): without one nothing of it does anything but Done, the way out,
// which is there once the edit has begun (`canDone`), whatever became of the picture.

import {
  RotateCcw, RotateCw, FlipHorizontal2, FlipVertical2,
} from "lucide-react";
import AspectChoice, { inOrder } from "../../AspectChoice";
import { ASPECT_PRESETS } from "../cropMath";
import { MAX_IMAGE_ZOOM } from "../imageMath";
import PanelFooter from "./PanelFooter";
import { SliderRow } from "../../../ui";
import { CornerRoom } from "../../CornerCards";

const RATIOS = inOrder(ASPECT_PRESETS.map(({ key }) => key).filter((key) => key.includes(":")));

// The turns and the mirrors: each press does it once more, so none of them is "on".
const ACTION_BUTTON = "flex items-center justify-center gap-2 rounded-md bg-app px-3 py-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text";

export default function CropPanel({
  t,
  aspectKey, onCommitAspect,
  onTurn, onMirror,
  imageZoom, minZoom, onZoomChange, onZoomCommit,
  onReset,
  onDone,
  ready, canDone,
}) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <fieldset disabled={!ready} className="min-w-0 disabled:pointer-events-none disabled:opacity-35">
          <div className="border-b border-border/60 px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("overlay.aspectRatio")}</div>
            <div className="mt-3">
              <AspectChoice
                label={t("overlay.aspectRatio")}
                // Ratios read the same in every language; the two named ones don't.
                options={[
                  { key: "free", label: t("overlay.aspectFree") },
                  { key: "original", label: t("overlay.aspectOriginal") },
                  ...RATIOS.map((key) => ({ key })),
                ]}
                value={aspectKey}
                onPick={onCommitAspect}
              />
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

      <PanelFooter onReset={onReset} canReset={ready} onDone={onDone} canDone={canDone} doneTestId="crop-done" />
    </>
  );
}
