// How a text, a sticker or a shape on the photo is set behind what is nearer in it (docs/edit-document.md
// 8.7), in its own inspector. The photo's scene depth, made once per photo by a model (Depth
// Anything V2 unless the user picks one of theirs), is made from here, and with it where this
// layer is in it. The rest is the photo's, the same for every layer in it: how softly what is
// behind goes behind, the depth map shown over the photo, and the model. Without a depth engine
// (the web build; Windows for now, api.can("depth")) the button is greyed and says what it takes.

import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Layers, Sparkles } from "lucide-react";
import api from "../../../api";
import { AdvancedOptions, Chip, SliderRow } from "../../../ui";
import { pressedByKeys } from "../../../ui/layers";
import { LOCKED_HINT_KEY } from "../../DesktopOnly";
import { Section } from "./controls";

/** Whether this version can make a photo's depth. */
const canMakeDepth = () => api.has("computeDepth") && api.can("depth");

/**
 * @param {object} props
 *   layer: the text, the sticker or the shape; onDepthPosition(id, z): where it is in the depth, 1 in
 *     front of everything, less behind what is nearer, a drag one step that onDepthCommit() ends
 *   hasSceneDepth: whether the photo has its depth; depthGenerating, depthError: as it is made
 *   depthDue: whether the edit was saved with one that is not there (yet), without which it is
 *     not saved again: that can be cleared too
 *   onComputeDepth({ force }), or null where there is nothing to make it of; onClearDepth()
 *   depthFeather (0–0.3), onDepthFeatherChange(feather), onDepthFeatherCommit(): its softness,
 *     a drag of it one step its release ends
 *   depthMapVisible, onToggleDepthMap(visible)
 *   depthModel: { name, path, isCustom } or null; onPickDepthModel(): a file of the user's,
 *     from a dialog; onResetDepthModel(): the one the app comes with
 */
export default function DepthSection({
  layer,
  onDepthPosition,
  onDepthCommit,
  hasSceneDepth = false,
  depthDue = false,
  depthGenerating = false,
  depthError = null,
  onComputeDepth,
  onClearDepth,
  depthFeather = 0.08,
  onDepthFeatherChange,
  onDepthFeatherCommit,
  depthMapVisible = false,
  onToggleDepthMap,
  depthModel = null,
  onPickDepthModel,
  onResetDepthModel,
}) {
  const { t } = useTranslation("editor");
  const makeRef = useRef(null);
  const canMake = canMakeDepth();
  const isOff = !canMake || depthGenerating || !onComputeDepth;
  const isCustom = !!depthModel?.isCustom;
  const Icon = depthGenerating ? Layers : Sparkles;
  const action = (
    <div className="-my-1 flex items-center gap-1">
      {(hasSceneDepth || depthDue) && (
        <button
          type="button"
          data-testid="depth-clear"
          // Gone with what it did: from the keys the focus goes on to its neighbour.
          onClick={(event) => {
            if (pressedByKeys(event.currentTarget)) makeRef.current?.focus();
            onClearDepth?.();
          }}
          className="h-6 rounded-md px-1.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text"
        >
          {t("text.clear")}
        </button>
      )}
      {/* The same button before, while and after: the keys stay on it. */}
      <button
        ref={makeRef}
        type="button"
        data-testid="depth-make"
        aria-disabled={isOff || undefined}
        aria-busy={depthGenerating || undefined}
        title={canMake ? undefined : t(LOCKED_HINT_KEY, { ns: "common" })}
        onClick={() => {
          if (!isOff) onComputeDepth({ force: hasSceneDepth });
        }}
        className={[
          "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium transition-colors",
          isOff ? "cursor-default bg-[var(--fill)] text-muted2" : "bg-[var(--fill)] text-text hover:bg-[var(--fill-2)]",
        ].join(" ")}
      >
        <Icon className={`h-3 w-3 ${depthGenerating ? "animate-pulse" : ""}`} />
        {t(depthGenerating ? "text.depth.inferring" : hasSceneDepth ? "text.depth.again" : "text.depth.generate")}
      </button>
    </div>
  );
  return (
    <Section label={t("text.depth.title")} action={action}>
      {depthError && (
        <div className="rounded-md bg-[rgb(var(--error-color)/0.08)] px-2 py-1 text-[10px] text-[rgb(var(--error-color))]">
          {depthError}
        </div>
      )}
      {hasSceneDepth && (
        <>
          <SliderRow
            label={t("text.depth.position")}
            min={0}
            max={100}
            value={Math.round((layer.occlusion?.z ?? 1) * 100)}
            onChange={(v) => onDepthPosition?.(layer.id, v / 100)}
            onCommit={onDepthCommit}
            suffix="%"
            compact
            testId="depth-position"
            ariaLabel={t("text.depthPosition")}
          />
          <SliderRow
            className="mt-1.5"
            label={t("text.soft")}
            min={0}
            max={30}
            value={Math.round(depthFeather * 100)}
            onChange={(v) => onDepthFeatherChange?.(v / 100)}
            onCommit={onDepthFeatherCommit}
            suffix="%"
            compact
            testId="depth-feather"
          />
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[10px] text-muted">
            <input
              type="checkbox"
              checked={depthMapVisible}
              onChange={(e) => onToggleDepthMap?.(e.target.checked)}
              className="accent-[rgb(var(--accent-color))]"
            />
            {t("text.depth.showMap")}
          </label>
        </>
      )}
      {canMake && (hasSceneDepth || depthError || isCustom) && (
        <AdvancedOptions
          label={t("text.depth.model")}
          status={depthModel && t(isCustom ? "text.depth.customModel" : "text.depth.modelBundled")}
        >
          <div className="flex min-w-0 gap-1.5">
            <Chip
              variant="option"
              on={!isCustom}
              aria-pressed={!isCustom}
              data-depth-model="bundled"
              onClick={() => { if (isCustom) onResetDepthModel?.(); }}
            >
              {t("text.depth.modelBundled")}
            </Chip>
            <Chip
              variant="option"
              on={isCustom}
              aria-pressed={isCustom}
              data-depth-model="custom"
              title={isCustom ? depthModel.path : t("text.depth.selectModel")}
              onClick={() => onPickDepthModel?.()}
              style={{ minWidth: 0 }}
            >
              <span className="block truncate">{isCustom ? depthModel.name : t("text.depth.modelCustom")}</span>
            </Chip>
          </div>
        </AdvancedOptions>
      )}
    </Section>
  );
}
