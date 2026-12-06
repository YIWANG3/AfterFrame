// The Text tool's panel: presets, what can be added to the photo, scene depth, the align
// bar for two texts or more, and the inspector of the layer selected (with none, of the
// top text on the photo).

import api from "../../api";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";

import {
  Type, ChevronDown, Undo2, Redo2, RotateCcw, Layers, Sparkles, FolderOpen, Brush, Blend,
} from "lucide-react";
import HandwritingModal from "./handwriting/HandwritingModal";
import { SliderRow } from "../../ui";
import FooterButton from "./components/FooterButton";
import { isTextLayer, isStickerLayer, isOverlayLayer } from "./layerStack";
import {
  FONT_OPTIONS, PRESETS,
  createDefaultLayer, createStickerLayer, createOverlayLayer, applyPreset, pickTextStyle,
} from "./textState";
import { loadSystemFontFamilies } from "./fontFamilies";
import { readPref } from "../../utils/prefs";
import { LOCKED_HINT_KEY } from "../DesktopOnly";

import { Section, IconBtn, PresetPreview, AlignBar } from "./text/controls";
import LayerInspector, { useLayerUpdate } from "./text/LayerInspector";
import StickerPickerModal from "./text/StickerPickerModal";
import { TEXT_STYLE_PREF, rememberedTextStyle, useRememberTextStyle } from "./text/textStyleMemory";
import { layerSources } from "../../../features/index.js";

export default function TextPanel({
  layers = [],
  selectedIds = new Set(),
  // What is changed of the layers, by id, in the numbers they are given in: onPatch
  // makes a step of it, onPatchCoalesced one with what follows of the same signature.
  onPatch,
  onPatchCoalesced,
  // A new text, which the editor finds the place of and selects; the rest go where they say.
  onAddText,
  onAdd,
  onSelectionChange,
  onReset,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  // Scene depth (single ML inference per image)
  hasSceneDepth = false,
  // Whether a layer, by id, is on the photo: one on the artboard around it goes behind
  // nothing, so it has no depth to set.
  isAttached = () => true,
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
  // What the sizes on this panel are shown against (imageMath.styleBasisOf).
  styleBasis = "",
  // A template's element in the inspector: whether it can be restored and detached, and
  // those (LayerInspector).
  elementOf,
  onRestoreElement,
  onDetachElement,
}) {
  const { t } = useTranslation("editor");
  // What the Text tool adds to is what is on the photo. Its top text is what the
  // inspector shows when nothing is selected.
  const ownLayers = layers.filter((l) => isAttached(l.id));
  const selected = layers.filter((l) => selectedIds.has(l.id));
  const selectedText = selected.filter(isTextLayer);
  const current = selected.length === 1 ? selected[0] : null;
  const currentIsText = isTextLayer(current);
  const currentIsSticker = isStickerLayer(current);
  const currentIsOverlay = isOverlayLayer(current);
  // Something selected that is no layer of this list (the photo, the artboard, the
  // frame's instance, a hidden layer, all rows of the layers panel): no other text stands
  // in for it, which typing here would change instead.
  const foreign = [...selectedIds].some((id) => !layers.some((l) => l.id === id));
  // Inspector always shows text controls when applicable. If no text is selected
  // and no sticker is selected, fall back to the topmost text layer so the panel
  // layout never collapses (avoids jumpy UX).
  const editTarget = currentIsText
    ? current
    : ((currentIsSticker || currentIsOverlay || foreign) ? null : (ownLayers.filter(isTextLayer).slice(-1)[0] || null));
  // The layer the inspector is of: a sticker or a wash selected, else the text.
  const inspected = currentIsSticker || currentIsOverlay ? current : editTarget;

  const update = useLayerUpdate(onPatchCoalesced);

  useRememberTextStyle(current, isAttached, styleBasis);
  // A remembered system font may have been uninstalled since: list what is
  // installed now, so "+ Text" can tell.
  useEffect(() => {
    const family = readPref(TEXT_STYLE_PREF, {}, pickTextStyle).fontFamily;
    if (family && !FONT_OPTIONS.some((f) => f.family === family)) void loadSystemFontFamilies();
  }, []);

  const addLayer = () => onAddText(createDefaultLayer(rememberedTextStyle()));

  // The layer source whose picker is open (features/index.js `layerSources`), or null.
  const [pickerSource, setPickerSource] = useState(null);
  const [handwritingOpen, setHandwritingOpen] = useState(false);
  const [presetsExpanded, setPresetsExpanded] = useState(false);
  const addOverlayLayer = () => {
    const nl = createOverlayLayer({ sourceLabel: t("text.overlayLayer") });
    onAdd([nl]);
    onSelectionChange(new Set([nl.id]));
  };
  const handleAddHandwriting = ({ stickerPath, naturalWidth, naturalHeight, sourceLabel, handwriting }) => {
    const nl = createStickerLayer(
      { stickerPath, naturalWidth, naturalHeight, sourceLabel },
      { handwriting }
    );
    onAdd([nl]);
    onSelectionChange(new Set([nl.id]));
    setHandwritingOpen(false);
  };
  const handleAddSticker = (sticker) => {
    const nl = createStickerLayer({
      stickerPath: sticker.path,
      naturalWidth: sticker.width,
      naturalHeight: sticker.height,
      sourceLabel: sticker.name || sticker.sourceLabel,
    });
    onAdd([nl]);
    onSelectionChange(new Set([nl.id]));
    setPickerSource(null);
  };

  return (
    <>
      <div className="relative h-[calc(100vh-10rem)]">
      <div className="h-full overflow-y-auto">
        {/* Presets — compact horizontal strip like the frame presets; the
            chevron expands to the full grid. */}
        <Section label={t("text.presets")} action={
          <button
            type="button"
            title={presetsExpanded ? t("border.collapse") : t("border.expand")}
            onClick={() => setPresetsExpanded((v) => !v)}
            className="flex h-5 w-5 items-center justify-center rounded text-muted2 hover:bg-hover hover:text-text"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${presetsExpanded ? "rotate-180" : ""}`} />
          </button>
        }>
          {(() => {
            const chip = (p) => (
              <button
                key={p.name}
                type="button"
                className={[
                  "flex w-full flex-col items-center gap-1 rounded-md border px-1 py-2 transition-colors",
                  current?.preset === p.name
                    ? "border-[rgb(var(--accent-color))] bg-[rgb(var(--accent-color)/0.08)]"
                    : "border-border/60 bg-app hover:border-border hover:bg-hover",
                ].join(" ")}
                onClick={() => {
                  if (current) {
                    // Apply preset to selected layer
                    update(current.id, { ...p.style, preset: p.name });
                  } else {
                    // No selection — create new layer
                    onAddText(applyPreset(createDefaultLayer({ text: "New Title" }), p));
                  }
                }}
              >
                <PresetPreview preset={p} />
                <span className={[
                  "text-[9px] whitespace-nowrap",
                  current?.preset === p.name ? "text-[rgb(var(--accent-color))]" : "text-muted2",
                ].join(" ")}>{p.name}</span>
              </button>
            );
            return presetsExpanded ? (
              <div className="grid grid-cols-4 gap-1.5">{PRESETS.map(chip)}</div>
            ) : (
              // Compact strip: scroll horizontally; scrollbar hidden (drag/wheel to scroll).
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {PRESETS.map((p) => (
                  <div key={p.name} className="w-[23%] shrink-0">{chip(p)}</div>
                ))}
              </div>
            );
          })()}
        </Section>

        {/* Scene depth — image-level metadata. One ML inference per image; results
            cached and shared by every text layer's z position slider. Without a
            depth engine (the web build; Windows for now, api.can("depth")) the
            section says where it is available instead. */}
        {!(api.has("computeDepth") && api.can("depth")) && (
          <Section label={t("text.depth.title")}>
            <div className="w-full rounded-md border border-border/40 bg-app px-3 py-2 text-left text-[11px] leading-snug text-muted2">
              {t(LOCKED_HINT_KEY, { ns: "common" })}
            </div>
          </Section>
        )}
        {api.has("computeDepth") && api.can("depth") && <Section label={t("text.depth.title")} action={
          hasSceneDepth ? (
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
              {editTarget && isAttached(editTarget.id) && (
                <SliderRow
                  label={t("text.position")}
                  min={0}
                  max={100}
                  value={Math.round(((editTarget.zPosition ?? 1) * 100))}
                  onChange={(v) => update(editTarget.id, { zPosition: v / 100 })}
                  suffix="%"
                />
              )}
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
          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-[10px] text-muted2">
              <span className="uppercase tracking-wide">{t("text.depth.model")}</span>
              {depthModel?.isCustom && (
                <button
                  type="button"
                  onClick={() => onResetDepthModel?.()}
                  className="text-[10px] text-muted2 hover:text-text"
                  title={t("text.depth.useBundled")}
                >
                  {t("text.reset")}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onPickDepthModel?.()}
              className="flex h-7 w-full items-center gap-2 rounded-md border border-border/60 bg-app px-2 text-[11px] text-text transition-colors hover:border-border hover:bg-hover"
              title={depthModel?.path || t("text.depth.selectModel")}
            >
              <FolderOpen className="h-3.5 w-3.5 flex-shrink-0 text-muted2" />
              <span className="truncate flex-1 text-left">
                {depthModel?.name || t("text.depth.default")}
              </span>
              <span className="text-[9px] text-muted2 flex-shrink-0">
                {depthModel?.isCustom ? t("text.depth.custom") : t("text.depth.bundled")}
              </span>
            </button>
          </div>
        </Section>}

        {/* What is written on the photo, added: a wash, handwriting, a sticker, a text. The
            layers panel lists them; the frame's own are added in the Frame tool. */}
        <Section label={t("text.add")} action={
          <div className="flex items-center gap-0.5">
            <IconBtn
              icon={Blend}
              title={t("text.addOverlayLayer")}
              onClick={addOverlayLayer}
            />
            <IconBtn
              icon={Brush}
              title={api.has("startTextImage") ? t("text.addHandwriting") : `${t("text.addHandwriting")} · ${t(LOCKED_HINT_KEY, { ns: "common" })}`}
              disabled={!api.has("startTextImage")}
              onClick={() => setHandwritingOpen(true)}
            />
            {/* The feature modules' layer sources (today the sticker
                library), each locked where its feature is off. */}
            {layerSources.map((source) => (
              <IconBtn
                key={source.id}
                icon={source.icon}
                title={api.can(source.cap)
                  ? (pickerSource?.id === source.id ? t(source.hideLabelKey) : t(source.labelKey))
                  : `${t(source.labelKey)} · ${t(LOCKED_HINT_KEY, { ns: "common" })}`}
                disabled={!api.can(source.cap)}
                onClick={() => setPickerSource((current) => (current?.id === source.id ? null : source))}
              />
            ))}
            <IconBtn icon={Type} title={t("text.addTextLayer")} onClick={addLayer} />
          </div>
        } />

        {/* Two texts or more selected: the align bar, at the top of the inspector. */}
        {selectedText.length >= 2 && (
          <div className="border-b border-border/60 px-4 py-3">
            <AlignBar layers={selectedText} onPatch={onPatch} />
          </div>
        )}

        <LayerInspector
          layer={inspected}
          onPatchCoalesced={onPatchCoalesced}
          hasSceneDepth={hasSceneDepth && !!inspected && isAttached(inspected.id)}
          elementOf={elementOf}
          onRestoreElement={onRestoreElement}
          onDetachElement={onDetachElement}
        />
      </div>
      {pickerSource && (
        <StickerPickerModal
          source={pickerSource}
          onPick={(s) => handleAddSticker(s)}
          onClose={() => setPickerSource(null)}
        />
      )}
      {handwritingOpen && (
        <HandwritingModal
          onAdd={handleAddHandwriting}
          onClose={() => setHandwritingOpen(false)}
        />
      )}
      </div>

      {/* Footer */}
      <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
        <FooterButton icon={RotateCcw} label={t("text.reset")} onClick={onReset} />
        <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} />
        <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} />
      </div>
    </>
  );
}
