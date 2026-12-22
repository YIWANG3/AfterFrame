// The photo's scene depth, in Properties' panel of the photo (docs/edit-document.md 8.7, U2):
// made once per photo by a model (Depth Anything V2 unless the user picks one of theirs),
// how softly what is behind the subject goes behind it, and the depth map shown over the
// photo. Where a layer is in the depth is set in that layer's own inspector. Without a depth
// engine (the web build; Windows for now, api.can("depth")) the section says where it is.

import { useTranslation } from "react-i18next";
import { Layers, Sparkles } from "lucide-react";
import api from "../../../api";
import { AdvancedOptions, Chip, SliderRow } from "../../../ui";
import { LOCKED_HINT_KEY } from "../../DesktopOnly";
import { Section } from "../text/controls";

/** Whether this version can make a photo's depth. */
export const canMakeDepth = () => api.has("computeDepth") && api.can("depth");

/**
 * @param {object} props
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
  if (!canMakeDepth()) {
    return (
      <Section label={t("text.depth.title")}>
        <div className="w-full rounded-md border border-border/40 bg-app px-3 py-2 text-left text-[11px] leading-snug text-muted2">
          {t(LOCKED_HINT_KEY, { ns: "common" })}
        </div>
      </Section>
    );
  }
  const custom = !!depthModel?.isCustom;
  return (
    <Section label={t("text.depth.title")} action={
      hasSceneDepth || depthDue ? (
        <button
          type="button"
          onClick={onClearDepth}
          className="text-[10px] text-muted2 hover:text-text"
        >
          {t("text.clear")}
        </button>
      ) : null
    }>
      {depthError && (
        <div className="mb-2 rounded-md bg-[rgb(var(--error-color)/0.08)] px-2 py-1 text-[10px] text-[rgb(var(--error-color))]">
          {depthError}
        </div>
      )}
      <button
        type="button"
        onClick={() => onComputeDepth?.({ force: hasSceneDepth })}
        disabled={depthGenerating || !onComputeDepth}
        className={[
          "flex w-full items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] transition-colors",
          hasSceneDepth
            ? "border-[rgb(var(--accent-color)/0.4)] bg-[rgb(var(--accent-color)/0.08)] text-[rgb(var(--accent-color))]"
            : "border-border/60 bg-app text-text hover:border-border hover:bg-hover",
          "disabled:opacity-60 disabled:pointer-events-none",
        ].join(" ")}
      >
        {depthGenerating ? (
          <><Layers className="h-3.5 w-3.5 animate-pulse" /> {t("text.depth.inferring")}</>
        ) : hasSceneDepth ? (
          <><Layers className="h-3.5 w-3.5" /> {t("text.depth.ready")}</>
        ) : (
          <><Sparkles className="h-3.5 w-3.5" /> {t("text.depth.generate")}</>
        )}
      </button>
      {hasSceneDepth && (
        <>
          <SliderRow
            label={t("text.soft")}
            min={0}
            max={30}
            value={Math.round(depthFeather * 100)}
            onChange={(v) => onDepthFeatherChange?.(v / 100)}
            onCommit={onDepthFeatherCommit}
            suffix="%"
          />
          <label className="mt-1.5 flex items-center gap-2 text-[10px] text-muted cursor-pointer">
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
      <AdvancedOptions
        label={t("text.depth.model")}
        status={depthModel && t(custom ? "text.depth.customModel" : "text.depth.modelBundled")}
      >
        <div className="flex min-w-0 gap-1.5">
          <Chip
            variant="option"
            on={!custom}
            aria-pressed={!custom}
            data-depth-model="bundled"
            onClick={() => { if (custom) onResetDepthModel?.(); }}
          >
            {t("text.depth.modelBundled")}
          </Chip>
          <Chip
            variant="option"
            on={custom}
            aria-pressed={custom}
            data-depth-model="custom"
            title={custom ? depthModel.path : t("text.depth.selectModel")}
            onClick={() => onPickDepthModel?.()}
            style={{ minWidth: 0 }}
          >
            <span className="block truncate">{custom ? depthModel.name : t("text.depth.modelCustom")}</span>
          </Chip>
        </div>
      </AdvancedOptions>
    </Section>
  );
}
