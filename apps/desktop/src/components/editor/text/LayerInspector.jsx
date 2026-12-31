// The inspector of one layer: a text's, a sticker's, a shape's or a wash's controls, which
// Properties shows for the layer that is selected. Over a template's element, a row to restore
// it as its template has it and to detach it, a node of the user's own (docs/edit-document.md
// 3.9, U2), and beside each control a dot that puts back what it changed. A text, a sticker or
// a shape on a photo with its depth has where it is in that depth (8.7).

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw, Unlink } from "lucide-react";
import { isWash } from "../../../../shared/editDocument.mjs";
import { TextArea, Toggle, SliderRow } from "../../../ui";
import { pressedByKeys } from "../../../ui/layers";
import { fontWeightOf, getBgPadding, hasFill, toggledFill, toggledStroke } from "../textState";
import { dottedRow, Section, FieldCell, SegGroup, PairedFields } from "./controls";
import FontSelect, { WeightSelect } from "./FontSelect";
import { PaintRow, StrokeFieldRow, ShadowFieldRow } from "./PaintRow";
import OverlayLayerInspector from "./OverlayLayerInspector";
import ShapeLayerInspector from "./ShapeLayerInspector";
import StickerLayerInspector from "./StickerLayerInspector";
import DepthSection from "./DepthSection";
import GlowSection from "./GlowSection";
import RestoreDot from "./RestoreDot";
import { paintFromFields, paintToFields } from "./textPanelLogic";

/**
 * Style edits (sliders, scrubbers, toggles, typing) apply live and coalesce
 * into ONE undo step per gesture — a run of same-target/same-field edits is
 * debounced together, keyed by this signature. Discrete structural ops
 * (add/delete/reorder/align) are an immediate step each. `patch`: the fields, or what
 * gives them for the layer as it is when it is written (doc/fieldCommands.js setLook), with
 * `keys` to name them.
 */
export function useLayerUpdate(onPatchCoalesced) {
  return useCallback((id, patch, keys = Object.keys(patch)) => {
    onPatchCoalesced(id, patch, `${id}|${[...keys].sort().join(",")}`);
  }, [onPatchCoalesced]);
}

// Why an element can't be detached (frameCommands.detachableOf), as its button's title says.
const CANT_DETACH = { scrim: "instance.detachScrim", "logo-on-photo": "instance.detachLogo", "not-laid-out": "instance.detachNotReady" };

const ROW_BUTTON = "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] transition-colors";
const rowButton = (disabled) => `${ROW_BUTTON} ${disabled ? "cursor-default text-muted2/50" : "text-muted hover:bg-hover hover:text-text"}`;

// What the keyboard can be on, enabled, in the inspector's order.
const FOCUSABLE = ":is(textarea, input, select, button):not(:disabled)";

/**
 * @param {object} props
 *   layer: the node shown, in the numbers the panel shows (doc/seenNodes.js shownNode), or
 *     null: none
 *   onPatchCoalesced(id, patch, signature): what is changed of it, a step with what follows of
 *     the same signature
 *   depth: DepthSection's props but the layer, of a text, a sticker or a shape on the photo, which can be
 *     set behind something in it; null of any other
 *   logoColor: a logo's colour (StickerLayerInspector)
 *   elementOf(id): of a template's element, { restorable, changed, detach: { ok, reason } },
 *     `changed` the groups of its fields that are (doc/overrides.js); null of any other layer
 *   onRestoreElement(id), onDetachElement(id): each one step; the latter says whether it was
 *     detached, the node it is now then selected
 *   onRestoreField(id, group): one of those groups as its template has it, a step; without it
 *     the controls have no dots
 */
export default function LayerInspector({
  layer, onPatchCoalesced, depth = null, logoColor = null,
  elementOf = () => null, onRestoreElement, onDetachElement, onRestoreField,
}) {
  const { t } = useTranslation("editor");
  const update = useLayerUpdate(onPatchCoalesced);

  // Restore, Detach or a dot pressed from the keys: once what it did is drawn, a button gone or
  // greyed with it has let go of the focus, which goes on to what came after the dot, or to what
  // is first in the inspector now (the node detached is selected), not to the page
  // (docs/focus-design.md, rule 1).
  const rootRef = useRef(null);
  const handOnRef = useRef(null); // the controls to go on to, in their order, or null: nothing to do
  useLayoutEffect(() => {
    const next = handOnRef.current;
    if (!next) return;
    handOnRef.current = null;
    const root = rootRef.current;
    if (!root || root.contains(document.activeElement)) return;
    (next.find((control) => root.contains(control) && !control.disabled) ?? root.querySelector(FOCUSABLE))?.focus();
  });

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

  if (!layer) return null;
  const element = elementOf(layer.id);
  const restoreField = (group, button) => {
    if (pressedByKeys(button)) {
      const controls = [...rootRef.current.querySelectorAll(FOCUSABLE)];
      handOnRef.current = controls.slice(controls.indexOf(button) + 1);
    }
    onRestoreField(layer.id, group);
  };
  // The dot of a control of a template's element, shown or not; of any other layer's, none.
  const dotOf = (group, field) => (element && onRestoreField
    ? <RestoreDot group={group} field={field} isShown={element.changed.includes(group)} onRestore={restoreField} />
    : null);
  // A text's, beside its number with the fill on, at the end of its slider with it off.
  const opacityDot = dotOf("opacity", t("text.opacity"));
  // A text's sections.
  const textSections = (current) => (
    <>
      {/* Content */}
      <Section label={t("text.content")} dot={dotOf("words", t("text.content"))}>
        <TextArea
          rows={2}
          value={current.text}
          onChange={(text) => update(current.id, { text })}
          placeholder={t("text.enterText")}
        />
      </Section>

      {/* Depth: after the words, where it is seen without scrolling. */}
      {depth && <DepthSection layer={current} {...depth} />}

      {/* Font */}
      <Section label={t("text.font")} dot={dotOf("font", t("text.font"))}>
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <FontSelect key={current.id} value={current.fontFamily} onChange={(f) => update(current.id, { fontFamily: f })} />
          </div>
          <div className="flex w-24 flex-none">
            <WeightSelect value={fontWeightOf(current)} onChange={(w) => update(current.id, { fontWeight: w, bold: w >= 600 })} />
            {dotOf("weight", t("text.weight"))}
          </div>
        </div>
        {/* Decoration + case toggles — one segmented row; case cells
            toggle off when the active one is clicked again. */}
        {dottedRow(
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
          />,
          dotOf("decoration", t("text.decoration")),
          "mt-1.5",
        )}
        {/* Numeric fields, Sketch-style: drag horizontally to scrub,
            click to type. Label sits under the value. The size's range
            reaches as far as the size (PaintRow.jsx, StrokeFieldRow). */}
        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          <FieldCell label={t("text.size")} dot={dotOf("size", t("text.size"))} value={current.fontSize} min={Math.min(8, current.fontSize)} max={Math.max(2000, current.fontSize)} onChange={(v) => update(current.id, { fontSize: v })} />
          <FieldCell label={t("text.letterSpacing")} dot={dotOf("tracking", t("text.letterSpacing"))} value={Math.round((current.tracking ?? 0) * 100)} min={-10} max={200} onChange={(v) => update(current.id, { tracking: v / 100 })} />
          <FieldCell label={t("text.lineHeight")} dot={dotOf("lineHeight", t("text.lineHeight"))} value={Math.round((current.lineHeight ?? 1.2) * 100)} min={80} max={250} onChange={(v) => update(current.id, { lineHeight: v / 100 })} />
        </div>
      </Section>

      {/* Fill, off for hollow letters. The number in its row is the whole text's opacity,
          stroke and all, so it stays with the fill off. */}
      <Section label={t("text.fill")} dot={dotOf("fill", t("text.fill"))} right={<Toggle on={hasFill(current)} label={t("text.fill")} onChange={() => update(current.id, toggledFill(current))} />}>
        {hasFill(current) ? (
          <PaintRow
            label={t("text.fill")}
            paint={paintFromFields(current, "fill")}
            availableModes={["solid", "gradient"]}
            onUpdate={(patch) => update(current.id, paintToFields(patch, "fill"))}
            opacityValue={current.opacity}
            onOpacityChange={(v) => update(current.id, { opacity: v })}
            trailing={opacityDot && <span className="-ml-2 flex flex-none">{opacityDot}</span>}
          />
        ) : dottedRow(
          <SliderRow label={t("text.opacity")} min={0} max={100} value={current.opacity ?? 100} onChange={(v) => update(current.id, { opacity: v })} suffix="%" />,
          opacityDot,
        )}
      </Section>

      {/* Stroke */}
      <Section label={t("text.stroke")} dot={dotOf("stroke", t("text.stroke"))} right={<Toggle on={current.strokeEnabled} label={t("text.stroke")} onChange={() => update(current.id, toggledStroke(current))} />}>
        {current.strokeEnabled && (
          <StrokeFieldRow
            label={t("text.stroke")}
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
      <Section label={t("text.background")} dot={dotOf("background", t("text.background"))} right={<Toggle on={current.bgMode !== "none"} label={t("text.background")} onChange={() => update(current.id, { bgMode: current.bgMode !== "none" ? "none" : "solid" })} />}>
        {current.bgMode !== "none" && (
          <>
            <PaintRow
              label={t("text.background")}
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
                  <div role="group" aria-label={t("text.padding")} className="flex items-stretch gap-3">
                    <PairedFields
                      leftLabel="T" leftName={t("border.top")} leftValue={pad.top} onLeftChange={setTop}
                      rightLabel="B" rightName={t("border.bottom")} rightValue={pad.bottom} onRightChange={setBottom}
                      min={-50} max={80}
                      linked={vPadLinked} onToggleLink={toggleV}
                      linkTitle={vPadLinked ? t("text.unlinkTopBottom") : t("text.linkTopBottom")}
                    />
                    <PairedFields
                      leftLabel="L" leftName={t("border.left")} leftValue={pad.left} onLeftChange={setLeft}
                      rightLabel="R" rightName={t("border.right")} rightValue={pad.right} onRightChange={setRight}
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
      <Section label={t("text.shadow")} dot={dotOf("shadow", t("text.shadow"))} right={<Toggle on={current.shadow} label={t("text.shadow")} onChange={() => update(current.id, { shadow: !current.shadow })} />}>
        {current.shadow && (
          <ShadowFieldRow layer={current} onChange={(patch) => update(current.id, patch)} />
        )}
      </Section>

      <GlowSection layer={current} update={update} dot={dotOf("glow", t("text.glow"))} />
    </>
  );

  return (
    <div ref={rootRef} data-layer-inspector={layer.id}>
      {element && (
        <div className="flex items-center gap-1 border-b border-border/60 px-4 py-2">
          {/* Greyed, each says why in its title, which a greyed button still shows. */}
          <button
            type="button"
            data-testid="instance-restore"
            disabled={!element.restorable}
            title={element.restorable ? undefined : t("instance.restoreNone")}
            onClick={(event) => {
              handOnRef.current = pressedByKeys(event.currentTarget) ? [] : null;
              onRestoreElement?.(layer.id);
            }}
            className={rowButton(!element.restorable)}
          >
            <RotateCcw className="h-3 w-3" />
            {t("instance.restore")}
          </button>
          <button
            type="button"
            data-testid="instance-detach"
            disabled={!element.detach.ok}
            title={element.detach.ok ? undefined : t(CANT_DETACH[element.detach.reason])}
            onClick={(event) => {
              const keys = pressedByKeys(event.currentTarget);
              handOnRef.current = onDetachElement?.(layer.id) && keys ? [] : null;
            }}
            className={rowButton(!element.detach.ok)}
          >
            <Unlink className="h-3 w-3" />
            {t("instance.detach")}
          </button>
        </div>
      )}
      {layer.type === "image" ? (
        <StickerLayerInspector layer={layer} update={update} depth={depth} dotOf={dotOf} logoColor={logoColor} />
      )
        : isWash(layer) ? <OverlayLayerInspector layer={layer} update={update} />
          : layer.type === "shape" ? <ShapeLayerInspector layer={layer} update={update} depth={depth} dotOf={dotOf} />
            : textSections(layer)}
    </div>
  );
}
