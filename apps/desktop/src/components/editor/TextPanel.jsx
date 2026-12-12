// The Text tool's panel: presets, a row to the photo's scene depth, what can be added to the
// photo, the align bar for two texts or more, and the inspector of the layer selected (with
// none, of the top text on the photo).

import api from "../../api";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { Type, ChevronDown, Undo2, Redo2, RotateCcw, Brush, Blend } from "lucide-react";
import HandwritingModal from "./handwriting/HandwritingModal";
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
import { canMakeDepth } from "./inspect/DepthSection";
import ToolRow from "./inspect/ToolRow";
import { layerSources } from "../../../features/index.js";

/** The word the Text tool's row to the scene depth says of it, as its section in Properties
 *  has it: being made, failed, made, not to be made in this version, or not made yet. */
export function depthStateKey({ hasSceneDepth = false, depthGenerating = false, depthError = null }) {
  if (depthGenerating) return "text.depth.stateGenerating";
  if (depthError) return "text.depth.stateError";
  if (hasSceneDepth) return "text.depth.stateReady";
  if (!canMakeDepth()) return "text.depth.stateLocked";
  return "text.depth.stateNone";
}

export default function TextPanel({
  layers = [],
  selectedIds = new Set(),
  // A layer by its id as the inspector shows it, read of the document, hidden too
  // (inspect/inspected.js); null for what is no layer. By default one of `layers`.
  layerOf = (id) => layers.find((l) => l.id === id) ?? null,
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
  // The photo's scene depth, as it is (made, being made, failed), and the row to its section
  // in Properties: onDepthSignpost(button), given the button pressed.
  hasSceneDepth = false,
  depthGenerating = false,
  depthError = null,
  onDepthSignpost,
  // Whether a layer, by id, is on the photo: one on the artboard around it goes behind
  // nothing, so it has no depth to set.
  isAttached = () => true,
  // Where a layer on the photo is in its depth (LayerInspector).
  onDepthPosition,
  onDepthCommit,
  // What the sizes on this panel are shown against (EditorOverlay's styleBasis).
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
  const selectedText = layers.filter((l) => selectedIds.has(l.id) && isTextLayer(l));
  // The one layer selected, if one is: a hidden one too, which the inspector edits hidden.
  const selected = [...selectedIds].map(layerOf).filter(Boolean);
  const current = selected.length === 1 ? selected[0] : null;
  const currentIsText = isTextLayer(current);
  const currentIsSticker = isStickerLayer(current);
  const currentIsOverlay = isOverlayLayer(current);
  // Something selected that is no layer of this list (the photo, the artboard, the
  // frame's instance, a hidden layer with another, all rows of the layers panel): no other
  // text stands in for it, which typing here would change instead. One hidden layer alone
  // is `current`, inspected itself.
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

        {/* Scene depth is the photo's, in Properties' panel of it: a row that says how it
            is and takes the user there, the photo selected. */}
        <div className="border-b border-border/60 px-4 py-3">
          <ToolRow testId="text-depth-signpost" label={t("text.depth.title")} value={t(depthStateKey({ hasSceneDepth, depthGenerating, depthError }))} onOpen={onDepthSignpost} />
        </div>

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
          onDepthPosition={onDepthPosition}
          onDepthCommit={onDepthCommit}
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
