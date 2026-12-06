// The inspector of one layer: a text's, a sticker's or a wash's controls. The Text and the
// Frame panels show it for the layer they edit.

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { TextArea, Toggle, SliderRow } from "../../../ui";
import { isTextLayer, isStickerLayer, isOverlayLayer } from "../layerStack";
import { getBgPadding } from "../textState";
import { Section, FieldCell, SegGroup, PairedFields } from "./controls";
import FontSelect, { WeightSelect } from "./FontSelect";
import { PaintRow, StrokeFieldRow, ShadowFieldRow } from "./PaintRow";
import OverlayLayerInspector from "./OverlayLayerInspector";
import StickerLayerInspector from "./StickerLayerInspector";
import GlowSection from "./GlowSection";
import { paintFromFields, paintToFields } from "./textPanelLogic";

/**
 * Style edits (sliders, scrubbers, toggles, typing) apply live and coalesce
 * into ONE undo step per gesture — a run of same-target/same-field edits is
 * debounced together, keyed by this signature. Discrete structural ops
 * (add/delete/reorder/align) are an immediate step each. `patch`: the fields, or what
 * gives them for the layer as it is when it is written, with `keys` to name them.
 */
export function useLayerUpdate(onPatchCoalesced) {
  return useCallback((id, patch, keys = Object.keys(patch)) => {
    onPatchCoalesced({ [id]: patch }, `${id}|${[...keys].sort().join(",")}`);
  }, [onPatchCoalesced]);
}

/**
 * @param {object} props
 *   layer: the layer shown, in the numbers the panel shows (layersToDisplay), or null: none
 *   onPatchCoalesced(patches, signature): what is changed of it, a step with what follows of
 *     the same signature
 *   hasSceneDepth: whether a sticker can be set in the photo's depth (one on the photo, with
 *     a depth map)
 */
export default function LayerInspector({ layer, onPatchCoalesced, hasSceneDepth = false }) {
  const { t } = useTranslation("editor");
  const update = useLayerUpdate(onPatchCoalesced);

  const [vPadLinked, setVPadLinked] = useState(true);
  const [hPadLinked, setHPadLinked] = useState(true);
  // Re-derive the link toggles only when another layer is shown; editing this
  // layer's padding must not flip them back.
  const syncPadLinks = useEffectEvent(() => {
    if (!layer) return;
    const pad = getBgPadding(layer);
    setVPadLinked(pad.top === pad.bottom);
    setHPadLinked(pad.left === pad.right);
  });
  const layerId = layer?.id;
  useEffect(() => { syncPadLinks(); }, [layerId]);

  if (isStickerLayer(layer)) return <StickerLayerInspector layer={layer} update={update} hasSceneDepth={hasSceneDepth} />;
  if (isOverlayLayer(layer)) return <OverlayLayerInspector layer={layer} update={update} />;
  if (!isTextLayer(layer)) return null;
  const current = layer;
  return (
    <>
      {/* Content */}
      <Section label={t("text.content")}>
        <TextArea
          rows={2}
          value={current.text}
          onChange={(text) => update(current.id, { text })}
          placeholder={t("text.enterText")}
        />
      </Section>

      {/* Font */}
      <Section label={t("text.font")}>
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <FontSelect value={current.fontFamily} onChange={(f) => update(current.id, { fontFamily: f })} />
          </div>
          <div className="flex w-24 flex-none">
            <WeightSelect value={current.fontWeight ?? (current.bold ? 700 : 400)} onChange={(w) => update(current.id, { fontWeight: w, bold: w >= 600 })} />
          </div>
        </div>
        {/* Decoration + case toggles — one segmented row; case cells
            toggle off when the active one is clicked again. */}
        <SegGroup
          className="mt-1.5"
          options={[
            { key: "italic", label: <span className="italic">I</span>, active: current.italic, onClick: () => update(current.id, { italic: !current.italic }) },
            { key: "underline", label: <span className="underline">U</span>, title: t("text.underline"), active: current.underline, onClick: () => update(current.id, { underline: !current.underline }) },
            { key: "strike", label: <span className="line-through">S</span>, title: t("text.strikethrough"), active: current.strikethrough, onClick: () => update(current.id, { strikethrough: !current.strikethrough }) },
            ...[["upper", "AA", t("text.caseUpper")], ["lower", "aa", t("text.caseLower")], ["title", "Aa", t("text.caseTitle")]].map(([mode, label, title]) => ({
              key: mode, label, title,
              active: (current.textCase ?? "none") === mode,
              onClick: () => update(current.id, { textCase: (current.textCase ?? "none") === mode ? "none" : mode }),
            })),
          ]}
        />
        {/* Numeric fields, Sketch-style: drag horizontally to scrub,
            click to type. Label sits under the value. The size's range
            reaches as far as the size (PaintRow.jsx, StrokeFieldRow). */}
        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          <FieldCell label={t("text.size")} value={current.fontSize} min={Math.min(8, current.fontSize)} max={Math.max(2000, current.fontSize)} onChange={(v) => update(current.id, { fontSize: v })} />
          <FieldCell label={t("text.letterSpacing")} value={Math.round((current.tracking ?? 0) * 100)} min={-10} max={200} onChange={(v) => update(current.id, { tracking: v / 100 })} />
          <FieldCell label={t("text.lineHeight")} value={Math.round((current.lineHeight ?? 1.2) * 100)} min={80} max={250} onChange={(v) => update(current.id, { lineHeight: v / 100 })} />
        </div>
      </Section>

      {/* Fill */}
      <Section label={t("text.fill")}>
        <PaintRow
          paint={paintFromFields(current, "fill")}
          availableModes={["solid", "gradient"]}
          onUpdate={(patch) => update(current.id, paintToFields(patch, "fill"))}
          opacityValue={current.opacity}
          onOpacityChange={(v) => update(current.id, { opacity: v })}
        />
      </Section>

      {/* Stroke */}
      <Section label={t("text.stroke")} right={<Toggle on={current.strokeEnabled} onChange={() => update(current.id, { strokeEnabled: !current.strokeEnabled })} />}>
        {current.strokeEnabled && (
          <StrokeFieldRow
            paint={paintFromFields(current, "stroke")}
            availableModes={["solid", "gradient"]}
            onPaintUpdate={(patch) => update(current.id, paintToFields(patch, "stroke"))}
            width={current.strokeWidth}
            maxWidth={50}
            onWidthChange={(v) => update(current.id, { strokeWidth: v })}
          />
        )}
      </Section>

      {/* Background */}
      <Section label={t("text.background")} right={<Toggle on={current.bgMode !== "none"} onChange={() => update(current.id, { bgMode: current.bgMode !== "none" ? "none" : "solid" })} />}>
        {current.bgMode !== "none" && (
          <>
            <PaintRow
              paint={paintFromFields(current, "bg")}
              availableModes={["solid", "gradient"]}
              onUpdate={(patch) => update(current.id, paintToFields(patch, "bg"))}
              opacityValue={current.bgOpacity}
              onOpacityChange={(v) => update(current.id, { bgOpacity: v })}
            />
            <SliderRow
              label={t("text.corner")}
              min={0} max={100}
              value={current.bgRadius ?? 0}
              onChange={(v) => update(current.id, { bgRadius: v })}
              testId="text-bg-radius"
            />
            {(() => {
              const pad = getBgPadding(current);
              const setTop = (v) => update(current.id, vPadLinked ? { bgPadTop: v, bgPadBottom: v } : { bgPadTop: v });
              const setBottom = (v) => update(current.id, vPadLinked ? { bgPadTop: v, bgPadBottom: v } : { bgPadBottom: v });
              const setLeft = (v) => update(current.id, hPadLinked ? { bgPadLeft: v, bgPadRight: v } : { bgPadLeft: v });
              const setRight = (v) => update(current.id, hPadLinked ? { bgPadLeft: v, bgPadRight: v } : { bgPadRight: v });
              const toggleV = () => {
                const next = !vPadLinked;
                setVPadLinked(next);
                if (next && pad.top !== pad.bottom) update(current.id, { bgPadBottom: pad.top });
              };
              const toggleH = () => {
                const next = !hPadLinked;
                setHPadLinked(next);
                if (next && pad.left !== pad.right) update(current.id, { bgPadRight: pad.left });
              };
              return (
                <div className="mt-2">
                  <div className="mb-1 text-[10px] text-muted2">{t("text.padding")}</div>
                  <div className="flex items-stretch gap-3">
                    <PairedFields
                      leftLabel="T" leftValue={pad.top} onLeftChange={setTop}
                      rightLabel="B" rightValue={pad.bottom} onRightChange={setBottom}
                      min={-50} max={80}
                      linked={vPadLinked} onToggleLink={toggleV}
                      linkTitle={vPadLinked ? t("text.unlinkTopBottom") : t("text.linkTopBottom")}
                    />
                    <PairedFields
                      leftLabel="L" leftValue={pad.left} onLeftChange={setLeft}
                      rightLabel="R" rightValue={pad.right} onRightChange={setRight}
                      min={-50} max={80}
                      linked={hPadLinked} onToggleLink={toggleH}
                      linkTitle={hPadLinked ? t("text.unlinkLeftRight") : t("text.linkLeftRight")}
                    />
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </Section>

      {/* Shadow */}
      <Section label={t("text.shadow")} right={<Toggle on={current.shadow} onChange={() => update(current.id, { shadow: !current.shadow })} />}>
        {current.shadow && (
          <ShadowFieldRow layer={current} onChange={(patch) => update(current.id, patch)} />
        )}
      </Section>

      <GlowSection layer={current} update={update} />
    </>
  );
}
